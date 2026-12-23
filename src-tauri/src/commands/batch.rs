use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

use rayon::prelude::*;
use tauri::{AppHandle, Emitter, State};

use crate::ai::classic::remove_background_classic;
use crate::ai::gemini::{segment_with_gemini, DEFAULT_GEMINI_PROMPT};
use crate::ai::preprocess::{
    composite_and_transform, encode_and_save, load_image_oriented, postprocess_mask,
    preprocess_to_nchw,
};
use crate::ai::session::AiState;
use crate::commands::ai_config::load_stored_config;
use crate::commands::model_path;
use crate::models::{BatchProgress, BatchSummary, ClassicCvOptions, EditSettings, ModelProfile};

const CHUNK_SIZE: usize = 4;

/// Managed state holding the cooperative cancellation flag for batch jobs.
pub struct BatchState {
    pub cancel_flag: Arc<AtomicBool>,
}

impl Default for BatchState {
    fn default() -> Self {
        Self {
            cancel_flag: Arc::new(AtomicBool::new(false)),
        }
    }
}

fn build_output_path(output_dir: &Path, input_path: &Path, ext: &str) -> PathBuf {
    let stem = input_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "image".to_string());

    let candidate = output_dir.join(format!("{stem}_nobg.{ext}"));
    if !candidate.exists() {
        return candidate;
    }

    let mut idx = 1u32;
    loop {
        let next = output_dir.join(format!("{stem}_nobg_{idx}.{ext}"));
        if !next.exists() {
            return next;
        }
        idx += 1;
    }
}

#[tauri::command]
pub async fn cancel_batch(batch_state: State<'_, BatchState>) -> Result<(), String> {
    batch_state.cancel_flag.store(true, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
pub async fn run_batch_remove_bg(
    app: AppHandle,
    ai_state: State<'_, AiState>,
    batch_state: State<'_, BatchState>,
    paths: Vec<String>,
    output_dir: String,
    profile: ModelProfile,
    settings: EditSettings,
    classic_options: Option<ClassicCvOptions>,
    gemini_prompt: Option<String>,
) -> Result<BatchSummary, String> {
    if paths.is_empty() {
        return Err("No images queued for batch processing.".to_string());
    }

    let out_dir = PathBuf::from(&output_dir);
    std::fs::create_dir_all(&out_dir)
        .map_err(|e| format!("Failed to create output directory '{}': {e}", out_dir.display()))?;

    let cancel_flag = Arc::clone(&batch_state.cancel_flag);
    cancel_flag.store(false, Ordering::SeqCst);
    let total = paths.len();
    let start = Instant::now();

    // Branch 1: Classic CV (No AI, zero download, parallel via rayon)
    if profile == ModelProfile::ClassicCv {
        let opts = classic_options.unwrap_or_default();
        return tokio::task::spawn_blocking(move || {
            let mut completed: usize = 0;
            let mut succeeded: usize = 0;
            let mut failed_files: Vec<String> = Vec::new();
            let mut cancelled = false;

            for chunk in paths.chunks(CHUNK_SIZE) {
                if cancel_flag.load(Ordering::SeqCst) {
                    cancelled = true;
                    break;
                }

                let results: Vec<(String, Result<(), String>)> = chunk
                    .par_iter()
                    .map(|path_str| {
                        let path = Path::new(path_str);
                        let file_name = path
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_else(|| path_str.clone());
                        let res = load_image_oriented(path).and_then(|img| {
                            let mask = remove_background_classic(&img, &opts);
                            let composited = composite_and_transform(&img, &mask, &settings)?;
                            let target_path = build_output_path(
                                &out_dir,
                                path,
                                settings.output_format.extension(),
                            );
                            encode_and_save(
                                &composited,
                                &target_path,
                                settings.output_format,
                                settings.quality,
                            )?;
                            Ok(())
                        });
                        (file_name, res)
                    })
                    .collect();

                for (file_name, res) in results {
                    completed += 1;
                    match res {
                        Ok(()) => succeeded += 1,
                        Err(err) => failed_files.push(format!("{file_name}: {err}")),
                    }
                }

                let _ = app.emit(
                    "batch-progress",
                    BatchProgress {
                        completed,
                        total,
                        current_file: if cancelled {
                            "Cancelled".to_string()
                        } else if completed >= total {
                            "Done".to_string()
                        } else {
                            "Classic CV...".to_string()
                        },
                        failed_files: failed_files.clone(),
                    },
                );
            }

            Ok(BatchSummary {
                total,
                succeeded,
                failed: failed_files.len(),
                cancelled,
                failed_files,
                output_dir,
                elapsed_ms: start.elapsed().as_millis() as u64,
            })
        })
        .await
        .map_err(|e| format!("Task join error in classic CV batch: {e}"))?;
    }

    // Branch 2: Gemini Cloud API (BYOK, sequential async with cooperative cancel)
    if profile == ModelProfile::GeminiApi {
        let stored = load_stored_config(&app)?;
        let api_key = stored
            .gemini_api_key
            .as_deref()
            .map(str::trim)
            .filter(|k| !k.is_empty())
            .ok_or_else(|| {
                "API Key Gemini belum diatur. Buka tab 'Panduan & AI' untuk memasukkan API Key."
                    .to_string()
            })?
            .to_string();
        let model = stored.gemini_model.clone();
        let prompt = gemini_prompt
            .as_deref()
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .map(String::from)
            .unwrap_or_else(|| {
                if stored.gemini_target_prompt.trim().is_empty() {
                    DEFAULT_GEMINI_PROMPT.to_string()
                } else {
                    stored.gemini_target_prompt.trim().to_string()
                }
            });

        let mut completed: usize = 0;
        let mut succeeded: usize = 0;
        let mut failed_files: Vec<String> = Vec::new();
        let mut cancelled = false;

        for path_str in paths {
            if cancel_flag.load(Ordering::SeqCst) {
                cancelled = true;
                break;
            }

            let path = PathBuf::from(&path_str);
            let file_name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| path_str.clone());

            let _ = app.emit(
                "batch-progress",
                BatchProgress {
                    completed,
                    total,
                    current_file: file_name.clone(),
                    failed_files: failed_files.clone(),
                },
            );

            let path_for_load = path.clone();
            let load_res = tokio::task::spawn_blocking(move || load_image_oriented(&path_for_load))
                .await
                .map_err(|e| format!("Task join error: {e}"))
                .and_then(|r| r);

            let step_res = match load_res {
                Ok(img) => match segment_with_gemini(&img, &api_key, &model, &prompt).await {
                    Ok(mask) => {
                        let out_dir_clone = out_dir.clone();
                        let settings_clone = settings.clone();
                        let path_clone = path.clone();
                        tokio::task::spawn_blocking(move || {
                            let composited =
                                composite_and_transform(&img, &mask, &settings_clone)?;
                            let target_path = build_output_path(
                                &out_dir_clone,
                                &path_clone,
                                settings_clone.output_format.extension(),
                            );
                            encode_and_save(
                                &composited,
                                &target_path,
                                settings_clone.output_format,
                                settings_clone.quality,
                            )?;
                            Ok::<(), String>(())
                        })
                        .await
                        .map_err(|e| format!("Task join error: {e}"))
                        .and_then(|r| r)
                    }
                    Err(e) => Err(e),
                },
                Err(e) => Err(e),
            };

            completed += 1;
            match step_res {
                Ok(()) => succeeded += 1,
                Err(err) => failed_files.push(format!("{file_name}: {err}")),
            }
        }

        let _ = app.emit(
            "batch-progress",
            BatchProgress {
                completed,
                total,
                current_file: if cancelled {
                    "Cancelled".to_string()
                } else {
                    "Done".to_string()
                },
                failed_files: failed_files.clone(),
            },
        );

        return Ok(BatchSummary {
            total,
            succeeded,
            failed: failed_files.len(),
            cancelled,
            failed_files,
            output_dir,
            elapsed_ms: start.elapsed().as_millis() as u64,
        });
    }

    // Branch 3: Local ONNX AI (Fast / HighQuality with cached session)
    let model_file = model_path(&app, profile)?;
    if !model_file.is_file() {
        return Err(format!(
            "Model '{}' is not installed yet. Please download it in the Model Manager.",
            profile.display_name()
        ));
    }

    let ai_ref = ai_state.inner() as *const AiState as usize;

    tokio::task::block_in_place(|| {
        let mut completed: usize = 0;
        let mut succeeded: usize = 0;
        let mut failed_files: Vec<String> = Vec::new();
        let mut cancelled = false;

        // SAFETY: AiState is owned by Tauri for the entire app lifetime and outlives this command.
        let ai = unsafe { &*(ai_ref as *const AiState) };

        for chunk in paths.chunks(CHUNK_SIZE) {
            if cancel_flag.load(Ordering::SeqCst) {
                cancelled = true;
                break;
            }

            let prepared: Vec<(String, Result<(image::DynamicImage, Vec<f32>), String>)> = chunk
                .par_iter()
                .map(|p| {
                    let path = Path::new(p);
                    let res = load_image_oriented(path).and_then(|img| {
                        let tensor = preprocess_to_nchw(&img, profile)?;
                        Ok((img, tensor))
                    });
                    (p.clone(), res)
                })
                .collect();

            let mut inferred = Vec::with_capacity(prepared.len());
            for (path_str, prep_res) in prepared {
                if cancel_flag.load(Ordering::SeqCst) {
                    cancelled = true;
                    break;
                }

                let file_name = Path::new(&path_str)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| path_str.clone());

                let _ = app.emit(
                    "batch-progress",
                    BatchProgress {
                        completed,
                        total,
                        current_file: file_name.clone(),
                        failed_files: failed_files.clone(),
                    },
                );

                match prep_res {
                    Ok((img, input_nchw)) => {
                        match ai.run_inference(profile, &model_file, input_nchw) {
                            Ok((raw, mw, mh, _provider)) => {
                                inferred.push((path_str, file_name, Ok((img, raw, mw, mh))));
                            }
                            Err(err) => {
                                inferred.push((path_str, file_name, Err(err)));
                            }
                        }
                    }
                    Err(err) => {
                        inferred.push((path_str, file_name, Err(err)));
                    }
                }
            }

            let save_results: Vec<(String, Result<(), String>)> = inferred
                .into_par_iter()
                .map(|(path_str, file_name, infer_res)| {
                    let res = infer_res.and_then(|(img, raw, mw, mh)| {
                        let mask = postprocess_mask(&raw, mw, mh, img.width(), img.height())?;
                        let composited = composite_and_transform(&img, &mask, &settings)?;
                        let target_path = build_output_path(
                            &out_dir,
                            Path::new(&path_str),
                            settings.output_format.extension(),
                        );
                        encode_and_save(
                            &composited,
                            &target_path,
                            settings.output_format,
                            settings.quality,
                        )?;
                        Ok(())
                    });
                    (file_name, res)
                })
                .collect();

            for (file_name, res) in save_results {
                completed += 1;
                match res {
                    Ok(()) => succeeded += 1,
                    Err(err) => failed_files.push(format!("{file_name}: {err}")),
                }
            }

            let _ = app.emit(
                "batch-progress",
                BatchProgress {
                    completed,
                    total,
                    current_file: if cancelled {
                        "Cancelled".to_string()
                    } else if completed >= total {
                        "Done".to_string()
                    } else {
                        String::new()
                    },
                    failed_files: failed_files.clone(),
                },
            );

            if cancelled {
                break;
            }
        }

        let _ = app.emit(
            "batch-progress",
            BatchProgress {
                completed,
                total,
                current_file: if cancelled {
                    "Cancelled".to_string()
                } else {
                    "Done".to_string()
                },
                failed_files: failed_files.clone(),
            },
        );

        Ok(BatchSummary {
            total,
            succeeded,
            failed: failed_files.len(),
            cancelled,
            failed_files,
            output_dir,
            elapsed_ms: start.elapsed().as_millis() as u64,
        })
    })
}

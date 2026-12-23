use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use image::ImageFormat;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use uuid::Uuid;

use crate::ai::classic::remove_background_classic;
use crate::ai::gemini::{segment_with_gemini, DEFAULT_GEMINI_PROMPT};
use crate::ai::preprocess::{
    composite_and_transform, encode_and_save, load_image_oriented, postprocess_mask,
    preprocess_to_nchw, read_oriented_dimensions,
};
use crate::ai::session::AiState;
use crate::commands::ai_config::load_stored_config;
use crate::commands::{ensure_temp_masks_dir, model_path, temp_masks_dir};
use crate::models::{
    ClassicCvOptions, EditSettings, ExportResult, ImageMeta, MaskResult, ModelProfile,
};

const SUPPORTED_EXTENSIONS: [&str; 4] = ["png", "jpg", "jpeg", "webp"];

/// Tracks ephemeral mask files created during the current session.
pub struct TempFilesState(pub Mutex<Vec<PathBuf>>);

impl Default for TempFilesState {
    fn default() -> Self {
        Self(Mutex::new(Vec::new()))
    }
}

fn is_supported_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| SUPPORTED_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn build_image_meta(path: &Path) -> Result<ImageMeta, String> {
    let (original_width, original_height) = read_oriented_dimensions(path)?;
    let file_size_bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "image".to_string());

    Ok(ImageMeta {
        id: Uuid::new_v4().to_string(),
        source_path: path.to_string_lossy().to_string(),
        file_name,
        original_width,
        original_height,
        file_size_bytes,
    })
}

fn to_path_buf(fp: FilePath) -> Option<PathBuf> {
    fp.into_path().ok()
}

#[tauri::command]
pub async fn open_images(app: AppHandle, multiple: bool) -> Result<Vec<ImageMeta>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Vec<PathBuf>>();

    let builder = app
        .dialog()
        .file()
        .add_filter("Images", &SUPPORTED_EXTENSIONS);

    if multiple {
        builder.pick_files(move |files| {
            let paths = files
                .unwrap_or_default()
                .into_iter()
                .filter_map(to_path_buf)
                .collect();
            let _ = tx.send(paths);
        });
    } else {
        builder.pick_file(move |file| {
            let paths = file.into_iter().filter_map(to_path_buf).collect();
            let _ = tx.send(paths);
        });
    }

    let paths = rx.await.unwrap_or_default();
    if paths.is_empty() {
        return Ok(Vec::new());
    }

    // Grant scoped asset protocol access only to user-selected images.
    let scope = app.asset_protocol_scope();
    for path in &paths {
        let _ = scope.allow_file(path);
    }

    tokio::task::spawn_blocking(move || {
        let mut results = Vec::with_capacity(paths.len());
        for path in paths {
            if let Ok(meta) = build_image_meta(&path) {
                results.push(meta);
            }
        }
        Ok(results)
    })
    .await
    .map_err(|e| format!("Task join error while reading images: {e}"))?
}

#[tauri::command]
pub async fn open_folder_images(app: AppHandle) -> Result<Vec<ImageMeta>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<PathBuf>>();

    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder.and_then(to_path_buf));
    });

    let Some(folder) = rx.await.unwrap_or(None) else {
        return Ok(Vec::new());
    };

    let scope = app.asset_protocol_scope();

    let entries = tokio::task::spawn_blocking(move || {
        let mut paths = Vec::new();
        let read_dir = std::fs::read_dir(&folder)
            .map_err(|e| format!("Failed to read folder '{}': {e}", folder.display()))?;

        for entry in read_dir.flatten() {
            let p = entry.path();
            if p.is_file() && is_supported_image(&p) {
                paths.push(p);
            }
        }
        paths.sort();

        let mut metas = Vec::with_capacity(paths.len());
        for path in paths {
            if let Ok(meta) = build_image_meta(&path) {
                metas.push(meta);
            }
        }
        Ok::<Vec<ImageMeta>, String>(metas)
    })
    .await
    .map_err(|e| format!("Task join error while scanning folder: {e}"))??;

    for meta in &entries {
        let _ = scope.allow_file(Path::new(&meta.source_path));
    }

    Ok(entries)
}

#[tauri::command]
pub async fn pick_background_image(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<PathBuf>>();

    app.dialog()
        .file()
        .add_filter("Images", &SUPPORTED_EXTENSIONS)
        .pick_file(move |file| {
            let _ = tx.send(file.and_then(to_path_buf));
        });

    let selected = rx.await.unwrap_or(None);
    if let Some(path) = selected {
        let _ = app.asset_protocol_scope().allow_file(&path);
        return Ok(Some(path.to_string_lossy().to_string()));
    }
    Ok(None)
}

#[tauri::command]
pub async fn pick_save_path(
    app: AppHandle,
    default_name: String,
    format: String,
) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<PathBuf>>();
    let ext = format.to_ascii_lowercase();
    let label = match ext.as_str() {
        "jpg" | "jpeg" => "JPEG Image",
        "webp" => "WebP Image",
        _ => "PNG Image",
    };

    app.dialog()
        .file()
        .set_file_name(&default_name)
        .add_filter(label, &[ext.as_str()])
        .save_file(move |file| {
            let _ = tx.send(file.and_then(to_path_buf));
        });

    let selected = rx.await.unwrap_or(None);
    Ok(selected.map(|mut p| {
        if p.extension().is_none() {
            p.set_extension(&ext);
        }
        p.to_string_lossy().to_string()
    }))
}

#[tauri::command]
pub async fn pick_output_dir(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Option<PathBuf>>();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder.and_then(to_path_buf));
    });
    Ok(rx
        .await
        .unwrap_or(None)
        .map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn remove_background(
    app: AppHandle,
    ai_state: State<'_, AiState>,
    temp_state: State<'_, TempFilesState>,
    image_path: String,
    profile: ModelProfile,
    classic_options: Option<ClassicCvOptions>,
    gemini_prompt: Option<String>,
) -> Result<MaskResult, String> {
    let img_path = PathBuf::from(&image_path);
    if !img_path.is_file() {
        return Err(format!("Source image not found: '{image_path}'"));
    }

    let (mask_temp_path, orig_w, orig_h, inference_ms, execution_provider) = match profile {
        ModelProfile::ClassicCv => {
            let opts = classic_options.unwrap_or_default();
            tokio::task::spawn_blocking(move || -> Result<(PathBuf, u32, u32, u64, String), String> {
                let start = Instant::now();
                let img = load_image_oriented(&img_path)?;
                let orig_w = img.width();
                let orig_h = img.height();

                let mask = remove_background_classic(&img, &opts);
                let temp_dir = ensure_temp_masks_dir()?;
                let mask_path = temp_dir.join(format!("{}_mask.png", Uuid::new_v4()));
                mask.save_with_format(&mask_path, ImageFormat::Png)
                    .map_err(|e| format!("Failed to save temporary alpha mask: {e}"))?;

                let elapsed = start.elapsed().as_millis() as u64;
                let mode_label = match opts.mode {
                    crate::models::ClassicCvMode::FloodFill => "Classic CV · Flood Fill",
                    crate::models::ClassicCvMode::ChromaKey => "Classic CV · Chroma Key",
                };
                Ok((mask_path, orig_w, orig_h, elapsed, mode_label.to_string()))
            })
            .await
            .map_err(|e| format!("Task join error during classic CV removal: {e}"))??
        }
        ModelProfile::GeminiApi => {
            let stored = load_stored_config(&app)?;
            let api_key = stored
                .gemini_api_key
                .as_deref()
                .map(str::trim)
                .filter(|k| !k.is_empty())
                .ok_or_else(|| {
                    "API Key Gemini belum diatur. Buka tab 'Panduan & AI' untuk memasukkan API Key Anda."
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

            let start = Instant::now();
            let img = tokio::task::spawn_blocking(move || load_image_oriented(&img_path))
                .await
                .map_err(|e| format!("Task join error loading image: {e}"))??;
            let orig_w = img.width();
            let orig_h = img.height();

            let mask = segment_with_gemini(&img, &api_key, &model, &prompt).await?;

            let mask_path = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
                let temp_dir = ensure_temp_masks_dir()?;
                let p = temp_dir.join(format!("{}_mask.png", Uuid::new_v4()));
                mask.save_with_format(&p, ImageFormat::Png)
                    .map_err(|e| format!("Failed to save temporary alpha mask: {e}"))?;
                Ok(p)
            })
            .await
            .map_err(|e| format!("Task join error saving mask: {e}"))??;

            let elapsed = start.elapsed().as_millis() as u64;
            (mask_path, orig_w, orig_h, elapsed, format!("Gemini ({model})"))
        }
        ModelProfile::Fast | ModelProfile::HighQuality => {
            let model_file = model_path(&app, profile)?;
            if !model_file.is_file() {
                return Err(format!(
                    "Model '{}' belum terpasang. Unduh melalui Model Manager atau gunakan Mode Tanpa AI.",
                    profile.display_name()
                ));
            }

            let ai_ref = ai_state.inner() as *const AiState as usize;
            // Use block_in_place so we can borrow managed AiState safely while running CPU/GPU work.
            tokio::task::block_in_place(|| -> Result<(PathBuf, u32, u32, u64, String), String> {
                let start = Instant::now();
                let img = load_image_oriented(&img_path)?;
                let orig_w = img.width();
                let orig_h = img.height();

                let input_nchw = preprocess_to_nchw(&img, profile)?;
                // SAFETY: AiState is owned by Tauri for the entire app lifetime and outlives this command.
                let ai = unsafe { &*(ai_ref as *const AiState) };
                let (raw_output, mask_w, mask_h, provider) =
                    ai.run_inference(profile, &model_file, input_nchw)?;

                let mask = postprocess_mask(&raw_output, mask_w, mask_h, orig_w, orig_h)?;

                let temp_dir = ensure_temp_masks_dir()?;
                let mask_path = temp_dir.join(format!("{}_mask.png", Uuid::new_v4()));
                mask.save_with_format(&mask_path, ImageFormat::Png)
                    .map_err(|e| format!("Failed to save temporary alpha mask: {e}"))?;

                let elapsed = start.elapsed().as_millis() as u64;
                Ok((mask_path, orig_w, orig_h, elapsed, provider))
            })?
        }
    };

    let _ = app.asset_protocol_scope().allow_file(&mask_temp_path);
    if let Ok(mut list) = temp_state.0.lock() {
        list.push(mask_temp_path.clone());
    }

    Ok(MaskResult {
        mask_temp_path: mask_temp_path.to_string_lossy().to_string(),
        original_width: orig_w,
        original_height: orig_h,
        inference_ms,
        execution_provider,
    })
}

#[tauri::command]
pub async fn export_edited_image(
    source: String,
    mask_bytes: Option<Vec<u8>>,
    mask_temp_path: Option<String>,
    settings: EditSettings,
    output: String,
) -> Result<ExportResult, String> {
    tokio::task::spawn_blocking(move || {
        let src_path = PathBuf::from(&source);
        let out_path = PathBuf::from(&output);

        let src_img = load_image_oriented(&src_path)?;

        let mask = match mask_bytes {
            Some(bytes) if !bytes.is_empty() => image::load_from_memory(&bytes)
                .map_err(|e| format!("Failed to decode edited mask bytes: {e}"))?
                .to_luma8(),
            _ => {
                let Some(path) = mask_temp_path else {
                    return Err("No alpha mask provided for export.".to_string());
                };
                image::open(&path)
                    .map_err(|e| format!("Failed to open temporary alpha mask: {e}"))?
                    .to_luma8()
            }
        };

        let composited = composite_and_transform(&src_img, &mask, &settings)?;
        let width = composited.width();
        let height = composited.height();
        let file_size_bytes =
            encode_and_save(&composited, &out_path, settings.output_format, settings.quality)?;

        Ok(ExportResult {
            output_path: output,
            file_size_bytes,
            width,
            height,
        })
    })
    .await
    .map_err(|e| format!("Task join error during export: {e}"))?
}

#[tauri::command]
pub async fn cleanup_temp_masks(
    temp_state: State<'_, TempFilesState>,
    paths: Vec<String>,
) -> Result<(), String> {
    let base_dir = temp_masks_dir();
    let canonical_base = base_dir.canonicalize().unwrap_or(base_dir);

    for p_str in paths {
        let p = PathBuf::from(p_str);
        if let Ok(canon) = p.canonicalize() {
            // Security guard: only allow deleting files strictly inside our app's temp mask directory.
            if canon.starts_with(&canonical_base) {
                let _ = std::fs::remove_file(&canon);
                if let Ok(mut list) = temp_state.0.lock() {
                    list.retain(|item| item != &p && item != &canon);
                }
            }
        }
    }
    Ok(())
}

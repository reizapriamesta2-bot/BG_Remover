use std::time::{Duration, Instant};

use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, State};
use tokio::io::AsyncWriteExt;

use crate::ai::session::AiState;
use crate::commands::{compute_sha256, model_path, models_dir};
use crate::models::{ModelDownloadProgress, ModelProfile, ModelStatus};

#[tauri::command]
pub async fn check_model_status(
    app: AppHandle,
    ai_state: State<'_, AiState>,
) -> Result<Vec<ModelStatus>, String> {
    let dir = models_dir(&app)?;
    let providers: Vec<(ModelProfile, Option<String>)> = ModelProfile::local_onnx_models()
        .into_iter()
        .map(|p| (p, ai_state.active_provider(p)))
        .collect();

    tokio::task::spawn_blocking(move || {
        let mut statuses = Vec::with_capacity(2);
        for (profile, active_provider) in providers {
            let path = dir.join(profile.filename());
            let installed = path.is_file();
            let size_bytes = if installed {
                std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0)
            } else {
                0
            };

            // Verify SHA-256 checksum only when file size matches expected size (fast & safe).
            let verified = if installed && size_bytes == profile.expected_size_bytes() {
                compute_sha256(&path)
                    .map(|hash| hash.eq_ignore_ascii_case(profile.expected_sha256()))
                    .unwrap_or(false)
            } else {
                false
            };

            statuses.push(ModelStatus {
                profile,
                name: profile.display_name().to_string(),
                filename: profile.filename().to_string(),
                installed,
                verified,
                size_bytes,
                expected_size_bytes: profile.expected_size_bytes(),
                path: path.to_string_lossy().to_string(),
                active_provider,
            });
        }
        Ok(statuses)
    })
    .await
    .map_err(|e| format!("Task join error while checking models: {e}"))?
}

#[tauri::command]
pub async fn download_model(
    app: AppHandle,
    ai_state: State<'_, AiState>,
    profile: ModelProfile,
) -> Result<(), String> {
    if !profile.is_local_onnx() {
        return Err("Hanya model ONNX lokal (Fast / High Quality) yang perlu diunduh.".to_string());
    }
    let final_path = model_path(&app, profile)?;
    let part_path = final_path.with_extension("onnx.part");

    let client = reqwest::Client::builder()
        .user_agent("BG-Remover-Studio/1.0")
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let response = client
        .get(profile.download_url())
        .send()
        .await
        .map_err(|e| format!("Failed to start model download: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Model server returned HTTP {}",
            response.status().as_u16()
        ));
    }

    let total_bytes = response
        .content_length()
        .unwrap_or_else(|| profile.expected_size_bytes());

    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("Failed to create temporary model file: {e}"))?;

    let mut stream = response.bytes_stream();
    let mut hasher = Sha256::new();
    let mut downloaded_bytes: u64 = 0;
    let mut last_emit = Instant::now();
    let mut bytes_since_emit: u64 = 0;

    let _ = app.emit(
        "model-download-progress",
        ModelDownloadProgress {
            profile,
            downloaded_bytes: 0,
            total_bytes,
            percent: 0.0,
            stage: "downloading".to_string(),
        },
    );

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(format!("Download interrupted: {e}"));
            }
        };

        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(format!("Failed writing model data to disk: {e}"));
        }

        hasher.update(&chunk);
        let len = chunk.len() as u64;
        downloaded_bytes += len;
        bytes_since_emit += len;

        if last_emit.elapsed() >= Duration::from_millis(120) || bytes_since_emit >= 256 * 1024 {
            let percent = if total_bytes > 0 {
                (downloaded_bytes as f32 / total_bytes as f32 * 100.0).min(99.9)
            } else {
                0.0
            };
            let _ = app.emit(
                "model-download-progress",
                ModelDownloadProgress {
                    profile,
                    downloaded_bytes,
                    total_bytes,
                    percent,
                    stage: "downloading".to_string(),
                },
            );
            last_emit = Instant::now();
            bytes_since_emit = 0;
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed flushing model file: {e}"))?;
    drop(file);

    let _ = app.emit(
        "model-download-progress",
        ModelDownloadProgress {
            profile,
            downloaded_bytes,
            total_bytes,
            percent: 99.9,
            stage: "verifying".to_string(),
        },
    );

    let digest = hex::encode(hasher.finalize());
    if !digest.eq_ignore_ascii_case(profile.expected_sha256()) {
        let _ = tokio::fs::remove_file(&part_path).await;
        return Err(format!(
            "SHA-256 verification failed for {}. Expected {}, got {}. Corrupted file removed.",
            profile.filename(),
            profile.expected_sha256(),
            digest
        ));
    }

    if final_path.exists() {
        let _ = tokio::fs::remove_file(&final_path).await;
    }

    tokio::fs::rename(&part_path, &final_path)
        .await
        .map_err(|e| format!("Failed finalizing model file: {e}"))?;

    // Evict any previously cached session so the newly verified model is loaded cleanly.
    ai_state.evict_profile(profile);

    let _ = app.emit(
        "model-download-progress",
        ModelDownloadProgress {
            profile,
            downloaded_bytes,
            total_bytes: downloaded_bytes,
            percent: 100.0,
            stage: "done".to_string(),
        },
    );

    Ok(())
}

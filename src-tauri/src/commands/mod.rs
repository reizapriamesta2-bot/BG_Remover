pub mod ai_config;
pub mod batch;
pub mod models;
pub mod single;

use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::models::ModelProfile;

/// Directory inside OS app_data_dir where ONNX model weights are cached.
pub fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?
        .join("models");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create models directory: {e}"))?;
    Ok(dir)
}

/// Full path to a specific model profile ONNX file.
pub fn model_path(app: &AppHandle, profile: ModelProfile) -> Result<PathBuf, String> {
    Ok(models_dir(app)?.join(profile.filename()))
}

/// Dedicated temporary directory for ephemeral grayscale alpha masks.
pub fn temp_masks_dir() -> PathBuf {
    std::env::temp_dir().join("bg-remover-studio")
}

/// Ensure the temporary masks directory exists and return its path.
pub fn ensure_temp_masks_dir() -> Result<PathBuf, String> {
    let dir = temp_masks_dir();
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create temp masks directory: {e}"))?;
    Ok(dir)
}

/// Remove the entire temporary masks directory on application shutdown.
pub fn cleanup_all_temp_masks() {
    let dir = temp_masks_dir();
    if dir.exists() {
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Compute lowercase hex SHA-256 digest of a file using streaming reads.
pub fn compute_sha256(path: &Path) -> Result<String, String> {
    let file = File::open(path)
        .map_err(|e| format!("Failed to open '{}' for hashing: {e}", path.display()))?;
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];

    loop {
        let read = reader
            .read(&mut buf)
            .map_err(|e| format!("Failed reading '{}' during hashing: {e}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }

    Ok(hex::encode(hasher.finalize()))
}

use std::path::PathBuf;
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

use crate::ai::gemini::{
    list_available_gemini_models, mask_api_key, sanitize_model_id, test_gemini_api_key,
    DEFAULT_GEMINI_MODEL, DEFAULT_GEMINI_PROMPT,
};
use crate::ai::session::AiState;
use crate::commands::{compute_sha256, models_dir};
use crate::models::{AiProviderConfig, ApiKeyTestResult, ModelProfile, ModelStatus};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredAiConfig {
    pub gemini_api_key: Option<String>,
    pub gemini_model: String,
    pub gemini_target_prompt: String,
}

impl Default for StoredAiConfig {
    fn default() -> Self {
        Self {
            gemini_api_key: None,
            gemini_model: DEFAULT_GEMINI_MODEL.to_string(),
            gemini_target_prompt: DEFAULT_GEMINI_PROMPT.to_string(),
        }
    }
}

fn config_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Gagal menemukan app_data_dir: {e}"))?
        .join("config");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Gagal membuat folder config: {e}"))?;
    Ok(dir.join("ai_settings.json"))
}

pub fn load_stored_config(app: &AppHandle) -> Result<StoredAiConfig, String> {
    let path = config_file_path(app)?;
    if !path.is_file() {
        return Ok(StoredAiConfig::default());
    }
    let content = std::fs::read_to_string(&path)
        .map_err(|e| format!("Gagal membaca konfigurasi AI: {e}"))?;
    serde_json::from_str::<StoredAiConfig>(&content)
        .map_err(|e| format!("Format konfigurasi AI tidak valid: {e}"))
}

pub fn save_stored_config(app: &AppHandle, cfg: &StoredAiConfig) -> Result<(), String> {
    let path = config_file_path(app)?;
    let content = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Gagal menyusun JSON konfigurasi AI: {e}"))?;
    std::fs::write(&path, content)
        .map_err(|e| format!("Gagal menyimpan konfigurasi AI: {e}"))
}

fn to_public_config(app: &AppHandle, cfg: &StoredAiConfig) -> Result<AiProviderConfig, String> {
    let clean_key = cfg
        .gemini_api_key
        .as_deref()
        .map(str::trim)
        .filter(|k| !k.is_empty());
    let models_path = models_dir(app)?.to_string_lossy().to_string();

    Ok(AiProviderConfig {
        gemini_model: sanitize_model_id(&cfg.gemini_model),
        gemini_target_prompt: if cfg.gemini_target_prompt.trim().is_empty() {
            DEFAULT_GEMINI_PROMPT.to_string()
        } else {
            cfg.gemini_target_prompt.trim().to_string()
        },
        has_gemini_key: clean_key.is_some(),
        masked_gemini_key: clean_key.map(mask_api_key),
        models_dir: models_path,
    })
}

#[tauri::command]
pub async fn get_ai_config(app: AppHandle) -> Result<AiProviderConfig, String> {
    let stored = load_stored_config(&app).unwrap_or_default();
    to_public_config(&app, &stored)
}

#[tauri::command]
pub async fn save_gemini_config(
    app: AppHandle,
    api_key: Option<String>,
    model: String,
    target_prompt: String,
) -> Result<AiProviderConfig, String> {
    let mut stored = load_stored_config(&app).unwrap_or_default();
    if let Some(new_key) = api_key {
        let trimmed = new_key.trim();
        if !trimmed.is_empty() {
            stored.gemini_api_key = Some(trimmed.to_string());
        }
    }
    stored.gemini_model = sanitize_model_id(&model);
    stored.gemini_target_prompt = if target_prompt.trim().is_empty() {
        DEFAULT_GEMINI_PROMPT.to_string()
    } else {
        target_prompt.trim().to_string()
    };

    save_stored_config(&app, &stored)?;
    to_public_config(&app, &stored)
}

#[tauri::command]
pub async fn clear_gemini_api_key(app: AppHandle) -> Result<AiProviderConfig, String> {
    let mut stored = load_stored_config(&app).unwrap_or_default();
    stored.gemini_api_key = None;
    save_stored_config(&app, &stored)?;
    to_public_config(&app, &stored)
}

#[tauri::command]
pub async fn test_gemini_connection(
    app: AppHandle,
    api_key: Option<String>,
    model: Option<String>,
) -> Result<ApiKeyTestResult, String> {
    let stored = load_stored_config(&app).unwrap_or_default();
    let key_to_test = api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| stored.gemini_api_key.as_deref().map(str::trim))
        .unwrap_or("");
    let model_to_test = model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&stored.gemini_model);

    test_gemini_api_key(key_to_test, model_to_test).await
}

#[tauri::command]
pub async fn list_gemini_models(
    app: AppHandle,
    api_key: Option<String>,
) -> Result<Vec<String>, String> {
    let stored = load_stored_config(&app).unwrap_or_default();
    let key = api_key
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| stored.gemini_api_key.as_deref().map(str::trim))
        .unwrap_or("");
    list_available_gemini_models(key).await
}

#[tauri::command]
pub async fn import_local_model(
    app: AppHandle,
    ai_state: State<'_, AiState>,
    profile: ModelProfile,
) -> Result<Option<ModelStatus>, String> {
    if !profile.is_local_onnx() {
        return Err("Import manual hanya berlaku untuk model ONNX lokal (Fast / High Quality).".to_string());
    }

    let (tx, rx) = tokio::sync::oneshot::channel::<Option<PathBuf>>();
    app.dialog()
        .file()
        .add_filter("ONNX Model", &["onnx"])
        .pick_file(move |file| {
            let path = file.and_then(|fp: FilePath| fp.into_path().ok());
            let _ = tx.send(path);
        });

    let Some(src_path) = rx.await.unwrap_or(None) else {
        return Ok(None);
    };

    let dest_dir = models_dir(&app)?;
    let dest_path = dest_dir.join(profile.filename());
    let expected_hash = profile.expected_sha256().to_string();
    let expected_size = profile.expected_size_bytes();

    let status = tokio::task::spawn_blocking(move || -> Result<ModelStatus, String> {
        let size_bytes = std::fs::metadata(&src_path)
            .map_err(|e| format!("Gagal membaca ukuran file model: {e}"))?
            .len();

        let digest = compute_sha256(&src_path)?;
        if !digest.eq_ignore_ascii_case(&expected_hash) {
            return Err(format!(
                "File tidak cocok dengan {} (SHA-256 tidak sesuai).\nDiharapkan: {}\nDitemukan: {}",
                profile.filename(),
                expected_hash,
                digest
            ));
        }

        std::fs::copy(&src_path, &dest_path)
            .map_err(|e| format!("Gagal menyalin model ke folder lokal: {e}"))?;

        Ok(ModelStatus {
            profile,
            name: profile.display_name().to_string(),
            filename: profile.filename().to_string(),
            installed: true,
            verified: size_bytes == expected_size,
            size_bytes,
            expected_size_bytes: expected_size,
            path: dest_path.to_string_lossy().to_string(),
            active_provider: None,
        })
    })
    .await
    .map_err(|e| format!("Task join error saat import model: {e}"))??;

    ai_state.evict_profile(profile);
    Ok(Some(status))
}

#[tauri::command]
pub async fn open_models_folder(app: AppHandle) -> Result<String, String> {
    let dir = models_dir(&app)?;
    let dir_str = dir.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    let spawn_res = Command::new("explorer").arg(&dir).spawn();

    #[cfg(target_os = "macos")]
    let spawn_res = Command::new("open").arg(&dir).spawn();

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let spawn_res = Command::new("xdg-open").arg(&dir).spawn();

    spawn_res.map_err(|e| format!("Gagal membuka folder model '{dir_str}': {e}"))?;
    Ok(dir_str)
}

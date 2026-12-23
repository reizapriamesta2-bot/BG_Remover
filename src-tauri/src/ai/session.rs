use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;

use crate::models::ModelProfile;

static ORT_ENV: OnceLock<Result<Environment, String>> = OnceLock::new();

fn get_ort_env() -> Result<&'static Environment, String> {
    ORT_ENV
        .get_or_init(|| {
            ort::init()
                .with_name("bg-remover-studio")
                .build()
                .map_err(|e| format!("Failed to initialize ONNX Runtime environment: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

struct CachedSession {
    session: Session,
    provider: String,
}

/// Managed Tauri state that caches ONNX Runtime sessions in memory so models
/// are not reloaded from disk for every single image or batch run.
pub struct AiState {
    sessions: Mutex<HashMap<ModelProfile, CachedSession>>,
}

impl Default for AiState {
    fn default() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
        }
    }
}

impl AiState {
    pub fn active_provider(&self, profile: ModelProfile) -> Option<String> {
        self.sessions
            .lock()
            .ok()
            .and_then(|map| map.get(&profile).map(|entry| entry.provider.clone()))
    }

    pub fn evict_profile(&self, profile: ModelProfile) {
        if let Ok(mut map) = self.sessions.lock() {
            map.remove(&profile);
        }
    }

    pub fn run_inference(
        &self,
        profile: ModelProfile,
        model_path: &Path,
        input_nchw: Vec<f32>,
    ) -> Result<(Vec<f32>, u32, u32, String), String> {
        let env = get_ort_env()?;

        let mut guard = self
            .sessions
            .lock()
            .map_err(|_| "Failed to lock ONNX session cache".to_string())?;

        if !guard.contains_key(&profile) {
            let (session, provider) = load_session(env, model_path)?;
            guard.insert(profile, CachedSession { session, provider });
        }

        let cached = guard
            .get_mut(&profile)
            .ok_or_else(|| "Cached ONNX session unexpectedly missing".to_string())?;

        let (in_w, in_h) = profile.input_size();
        let input_tensor =
            Tensor::from_array(([1usize, 3, in_h as usize, in_w as usize], input_nchw))
                .map_err(|e| format!("Failed to build input tensor: {e}"))?;

        let input_name = cached
            .session
            .inputs()
            .first()
            .map(|i| i.name().to_string())
            .unwrap_or_else(|| "input.1".to_string());

        let outputs = cached
            .session
            .run(ort::inputs![input_name.as_str() => input_tensor])
            .map_err(|e| format!("ONNX inference failed: {e}"))?;

        let (shape, data) = outputs[0]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("Failed to extract output tensor: {e}"))?;

        let dims: Vec<i64> = shape.iter().copied().collect();
        let (mask_h, mask_w) = match dims.as_slice() {
            [_, _, h, w] if *h > 0 && *w > 0 => (*h as u32, *w as u32),
            [_, h, w] if *h > 0 && *w > 0 => (*h as u32, *w as u32),
            [h, w] if *h > 0 && *w > 0 => (*h as u32, *w as u32),
            _ => (in_h, in_w),
        };

        Ok((data.to_vec(), mask_w, mask_h, cached.provider.clone()))
    }
}

fn build_cpu_session(env: &Environment, model_path: &Path) -> Result<(Session, String), String> {
    let session = Session::builder(env)
        .map_err(|e| format!("Failed to create ORT session builder: {e}"))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| format!("Failed to set ORT optimization level: {e}"))?
        .with_execution_providers([ort::ep::CPU::default().build()])
        .map_err(|e| format!("Failed to configure CPU execution provider: {e}"))?
        .commit_from_file(model_path)
        .map_err(|e| format!("Failed to load ONNX model '{}': {e}", model_path.display()))?;
    Ok((session, "CPU".to_string()))
}

#[cfg(target_os = "windows")]
fn load_session(env: &Environment, model_path: &Path) -> Result<(Session, String), String> {
    // Prefer DirectML GPU acceleration on Windows, automatically falling back to CPU.
    let gpu_attempt = (|| -> Result<Session, String> {
        Session::builder(env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_execution_providers([
                ort::ep::DirectML::default().build(),
                ort::ep::CPU::default().build(),
            ])
            .map_err(|e| e.to_string())?
            .commit_from_file(model_path)
            .map_err(|e| e.to_string())
    })();

    match gpu_attempt {
        Ok(session) => Ok((session, "DirectML (GPU)".to_string())),
        Err(_) => build_cpu_session(env, model_path),
    }
}

#[cfg(target_os = "macos")]
fn load_session(env: &Environment, model_path: &Path) -> Result<(Session, String), String> {
    // Prefer CoreML acceleration on macOS, automatically falling back to CPU.
    let gpu_attempt = (|| -> Result<Session, String> {
        Session::builder(env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_execution_providers([
                ort::ep::CoreML::default().build(),
                ort::ep::CPU::default().build(),
            ])
            .map_err(|e| e.to_string())?
            .commit_from_file(model_path)
            .map_err(|e| e.to_string())
    })();

    match gpu_attempt {
        Ok(session) => Ok((session, "CoreML (Apple Silicon)".to_string())),
        Err(_) => build_cpu_session(env, model_path),
    }
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos"), feature = "cuda"))]
fn load_session(env: &Environment, model_path: &Path) -> Result<(Session, String), String> {
    // Prefer CUDA on Linux when built with `--features cuda`, falling back to CPU.
    let gpu_attempt = (|| -> Result<Session, String> {
        Session::builder(env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_execution_providers([
                ort::ep::CUDA::default().build(),
                ort::ep::CPU::default().build(),
            ])
            .map_err(|e| e.to_string())?
            .commit_from_file(model_path)
            .map_err(|e| e.to_string())
    })();

    match gpu_attempt {
        Ok(session) => Ok((session, "CUDA (GPU)".to_string())),
        Err(_) => build_cpu_session(env, model_path),
    }
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos"), not(feature = "cuda")))]
fn load_session(env: &Environment, model_path: &Path) -> Result<(Session, String), String> {
    build_cpu_session(env, model_path)
}

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelProfile {
    ClassicCv,
    Fast,
    HighQuality,
    GeminiApi,
}

impl ModelProfile {
    pub fn local_onnx_models() -> [ModelProfile; 2] {
        [ModelProfile::Fast, ModelProfile::HighQuality]
    }

    pub fn is_local_onnx(self) -> bool {
        matches!(self, ModelProfile::Fast | ModelProfile::HighQuality)
    }

    pub fn filename(self) -> &'static str {
        match self {
            ModelProfile::Fast => "u2netp.onnx",
            ModelProfile::HighQuality => "rmbg-1.4.onnx",
            ModelProfile::ClassicCv | ModelProfile::GeminiApi => "",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            ModelProfile::ClassicCv => "Tanpa AI (Classic CV)",
            ModelProfile::Fast => "Fast Mode (U²-Netp)",
            ModelProfile::HighQuality => "High Quality (RMBG-1.4)",
            ModelProfile::GeminiApi => "Gemini AI (API Key)",
        }
    }

    pub fn download_url(self) -> &'static str {
        match self {
            ModelProfile::Fast => {
                "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx"
            }
            ModelProfile::HighQuality => {
                "https://huggingface.co/briaai/RMBG-1.4/resolve/main/onnx/model.onnx"
            }
            ModelProfile::ClassicCv | ModelProfile::GeminiApi => "",
        }
    }

    pub fn expected_sha256(self) -> &'static str {
        match self {
            ModelProfile::Fast => {
                "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8"
            }
            ModelProfile::HighQuality => {
                "8cafcf770b06757c4eaced21b1a88e57fd2b66de01b8045f35f01535ba742e0f"
            }
            ModelProfile::ClassicCv | ModelProfile::GeminiApi => "",
        }
    }

    pub fn expected_size_bytes(self) -> u64 {
        match self {
            ModelProfile::Fast => 4_574_861,
            ModelProfile::HighQuality => 176_153_355,
            ModelProfile::ClassicCv | ModelProfile::GeminiApi => 0,
        }
    }

    pub fn input_size(self) -> (u32, u32) {
        match self {
            ModelProfile::Fast => (320, 320),
            ModelProfile::HighQuality => (1024, 1024),
            ModelProfile::ClassicCv | ModelProfile::GeminiApi => (0, 0),
        }
    }

    pub fn mean(self) -> [f32; 3] {
        match self {
            ModelProfile::Fast => [0.485, 0.456, 0.406],
            ModelProfile::HighQuality => [0.5, 0.5, 0.5],
            ModelProfile::ClassicCv | ModelProfile::GeminiApi => [0.0, 0.0, 0.0],
        }
    }

    pub fn std(self) -> [f32; 3] {
        match self {
            ModelProfile::Fast => [0.229, 0.224, 0.225],
            ModelProfile::HighQuality => [1.0, 1.0, 1.0],
            ModelProfile::ClassicCv | ModelProfile::GeminiApi => [1.0, 1.0, 1.0],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ClassicCvMode {
    FloodFill,
    ChromaKey,
}

impl Default for ClassicCvMode {
    fn default() -> Self {
        Self::FloodFill
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassicCvOptions {
    pub mode: ClassicCvMode,
    pub target_color: Option<String>,
    pub tolerance: f32,
    pub softness: f32,
    #[serde(default)]
    pub erode_px: u8,
}

impl Default for ClassicCvOptions {
    fn default() -> Self {
        Self {
            mode: ClassicCvMode::FloodFill,
            target_color: None,
            tolerance: 24.0,
            softness: 18.0,
            erode_px: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderConfig {
    pub gemini_model: String,
    pub gemini_target_prompt: String,
    pub has_gemini_key: bool,
    pub masked_gemini_key: Option<String>,
    pub models_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiKeyTestResult {
    pub ok: bool,
    pub model_name: String,
    pub message: String,
    pub latency_ms: u64,
    #[serde(default)]
    pub available_models: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackgroundType {
    Transparent,
    Solid,
    Gradient,
    Image,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OutputFormat {
    Png,
    Webp,
    Jpg,
}

impl OutputFormat {
    pub fn extension(self) -> &'static str {
        match self {
            OutputFormat::Png => "png",
            OutputFormat::Webp => "webp",
            OutputFormat::Jpg => "jpg",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CropRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResizeDimensions {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditSettings {
    pub background_type: BackgroundType,
    pub background_color: Option<String>,
    pub gradient_start: Option<String>,
    pub gradient_end: Option<String>,
    pub gradient_angle: Option<f32>,
    pub background_image_path: Option<String>,
    pub feather_radius: f32,
    pub crop: Option<CropRect>,
    pub resize: Option<ResizeDimensions>,
    pub output_format: OutputFormat,
    pub quality: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageMeta {
    pub id: String,
    pub source_path: String,
    pub file_name: String,
    pub original_width: u32,
    pub original_height: u32,
    pub file_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub profile: ModelProfile,
    pub name: String,
    pub filename: String,
    pub installed: bool,
    pub verified: bool,
    pub size_bytes: u64,
    pub expected_size_bytes: u64,
    pub path: String,
    pub active_provider: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDownloadProgress {
    pub profile: ModelProfile,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f32,
    pub stage: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaskResult {
    pub mask_temp_path: String,
    pub original_width: u32,
    pub original_height: u32,
    pub inference_ms: u64,
    pub execution_provider: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub output_path: String,
    pub file_size_bytes: u64,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProgress {
    pub completed: usize,
    pub total: usize,
    pub current_file: String,
    pub failed_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSummary {
    pub total: usize,
    pub succeeded: usize,
    pub failed: usize,
    pub cancelled: bool,
    pub failed_files: Vec<String>,
    pub output_dir: String,
    pub elapsed_ms: u64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_profile_serializes_snake_case() {
        assert_eq!(
            serde_json::to_string(&ModelProfile::ClassicCv).unwrap(),
            "\"classic_cv\""
        );
        assert_eq!(
            serde_json::to_string(&ModelProfile::Fast).unwrap(),
            "\"fast\""
        );
        assert_eq!(
            serde_json::to_string(&ModelProfile::HighQuality).unwrap(),
            "\"high_quality\""
        );
        assert_eq!(
            serde_json::to_string(&ModelProfile::GeminiApi).unwrap(),
            "\"gemini_api\""
        );
    }

    #[test]
    fn classic_cv_options_roundtrip() {
        let json = r##"{
            "mode": "chroma_key",
            "targetColor": "#00FF00",
            "tolerance": 30,
            "softness": 20
        }"##;
        let opts: ClassicCvOptions = serde_json::from_str(json).unwrap();
        assert_eq!(opts.mode, ClassicCvMode::ChromaKey);
        assert_eq!(opts.target_color.as_deref(), Some("#00FF00"));
        assert!((opts.tolerance - 30.0).abs() < f32::EPSILON);
    }

    #[test]
    fn edit_settings_roundtrip_camel_case() {
        let json = r##"{
            "backgroundType": "gradient",
            "backgroundColor": "#FFFFFF",
            "gradientStart": "#6366F1",
            "gradientEnd": "#EC4899",
            "gradientAngle": 135,
            "featherRadius": 2.5,
            "outputFormat": "webp",
            "quality": 90
        }"##;
        let parsed: EditSettings = serde_json::from_str(json).unwrap();
        assert_eq!(parsed.background_type, BackgroundType::Gradient);
        assert_eq!(parsed.output_format, OutputFormat::Webp);
        assert_eq!(parsed.quality, 90);
        assert!((parsed.feather_radius - 2.5).abs() < f32::EPSILON);
    }
}

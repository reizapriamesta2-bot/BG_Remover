use std::io::Cursor;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64_STD;
use base64::Engine;
use fast_image_resize::FilterType;
use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, GrayImage, Luma};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::ai::preprocess::resize_gray8;
use crate::models::ApiKeyTestResult;

pub const DEFAULT_GEMINI_MODEL: &str = "gemini-3.5-flash-lite";
pub const DEFAULT_GEMINI_PROMPT: &str = "the main foreground subject";

/// Strip optional `models/` prefix and whitespace; fall back to default model if empty.
pub fn sanitize_model_id(model: &str) -> String {
    let cleaned = model.trim().trim_start_matches("models/").trim();
    if cleaned.is_empty() {
        DEFAULT_GEMINI_MODEL.to_string()
    } else {
        cleaned.to_string()
    }
}

/// Mask middle characters of an API key for safe display in the UI.
pub fn mask_api_key(key: &str) -> String {
    let trimmed = key.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() >= 10 {
        let prefix: String = chars[..4].iter().collect();
        let suffix: String = chars[chars.len() - 4..].iter().collect();
        format!("{prefix}••••••••{suffix}")
    } else {
        "••••••••".to_string()
    }
}

fn extract_google_error_message(body: &str) -> Option<String> {
    serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| {
            v.pointer("/error/message")
                .and_then(Value::as_str)
                .map(|s| s.trim().to_string())
        })
        .filter(|s| !s.is_empty())
}

#[derive(Debug, Deserialize)]
struct GeminiMaskEntry {
    box_2d: [f32; 4],
    #[allow(dead_code)]
    label: Option<String>,
    mask: String,
}

fn strip_code_fences(raw: &str) -> &str {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let after_lang = rest.find('\n').map(|idx| &rest[idx + 1..]).unwrap_or(rest);
        return after_lang
            .trim_end()
            .strip_suffix("```")
            .unwrap_or(after_lang)
            .trim();
    }
    trimmed
}

fn parse_gemini_mask_entries(text: &str) -> Result<Vec<GeminiMaskEntry>, String> {
    let cleaned = strip_code_fences(text);
    if let Ok(entries) = serde_json::from_str::<Vec<GeminiMaskEntry>>(cleaned) {
        return Ok(entries);
    }

    if let (Some(start), Some(end)) = (cleaned.find('['), cleaned.rfind(']')) {
        if start < end {
            let slice = &cleaned[start..=end];
            if let Ok(entries) = serde_json::from_str::<Vec<GeminiMaskEntry>>(slice) {
                return Ok(entries);
            }
        }
    }

    Err("Gemini tidak mengembalikan JSON segmentation mask yang valid. Pilih model Flash yang aktif di akun Anda atau ubah prompt target objek.".to_string())
}

fn reconstruct_masks(
    entries: &[GeminiMaskEntry],
    orig_w: u32,
    orig_h: u32,
) -> Result<GrayImage, String> {
    if entries.is_empty() {
        return Err(
            "Gemini tidak menemukan objek sesuai prompt. Coba ubah prompt atau gunakan Mode Lokal/Tanpa AI."
                .to_string(),
        );
    }

    let mut full_mask = GrayImage::from_pixel(orig_w, orig_h, Luma([0]));
    let mut valid_count = 0usize;

    for entry in entries {
        let [ny0, nx0, ny1, nx1] = entry.box_2d;
        let x0 = ((nx0.clamp(0.0, 1000.0) / 1000.0) * orig_w as f32).floor() as u32;
        let y0 = ((ny0.clamp(0.0, 1000.0) / 1000.0) * orig_h as f32).floor() as u32;
        let x1 = ((nx1.clamp(0.0, 1000.0) / 1000.0) * orig_w as f32).ceil() as u32;
        let y1 = ((ny1.clamp(0.0, 1000.0) / 1000.0) * orig_h as f32).ceil() as u32;

        let bx0 = x0.min(orig_w.saturating_sub(1));
        let by0 = y0.min(orig_h.saturating_sub(1));
        let bx1 = x1.min(orig_w).max(bx0 + 1);
        let by1 = y1.min(orig_h).max(by0 + 1);
        let bw = bx1 - bx0;
        let bh = by1 - by0;

        let b64_payload = entry
            .mask
            .split_once("base64,")
            .map(|(_, data)| data)
            .unwrap_or(entry.mask.as_str())
            .trim();

        let Ok(mask_bytes) = BASE64_STD.decode(b64_payload) else {
            continue;
        };
        let Ok(decoded_img) = image::load_from_memory(&mask_bytes) else {
            continue;
        };

        let box_mask = decoded_img.to_luma8();
        let resized = resize_gray8(&box_mask, bw, bh, FilterType::Bilinear)?;

        for dy in 0..bh {
            for dx in 0..bw {
                let v = resized.get_pixel(dx, dy)[0];
                let dst = full_mask.get_pixel_mut(bx0 + dx, by0 + dy);
                if v > dst[0] {
                    dst[0] = v;
                }
            }
        }
        valid_count += 1;
    }

    if valid_count == 0 {
        return Err("Semua data mask dari Gemini gagal di-decode.".to_string());
    }

    Ok(full_mask)
}

/// Fetch all Gemini models that support `generateContent` for the user's API key.
pub async fn list_available_gemini_models(api_key: &str) -> Result<Vec<String>, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err("API Key Gemini belum diisi.".to_string());
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("BG-Remover-Studio/1.0")
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    let res = client
        .get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100")
        .header("x-goog-api-key", key)
        .send()
        .await
        .map_err(|e| format!("Gagal mengambil daftar model dari Google AI Studio: {e}"))?;

    let status = res.status();
    let body = res.text().await.unwrap_or_default();
    if !status.is_success() {
        let detail = extract_google_error_message(&body)
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!("Gagal mengambil daftar model Gemini: {detail}"));
    }

    let parsed: Value =
        serde_json::from_str(&body).map_err(|e| format!("Respons daftar model tidak valid: {e}"))?;

    let mut models: Vec<String> = parsed
        .get("models")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let methods = m.get("supportedGenerationMethods")?.as_array()?;
                    let supports_gen = methods
                        .iter()
                        .any(|v| v.as_str() == Some("generateContent"));
                    if !supports_gen {
                        return None;
                    }
                    let raw_name = m.get("name")?.as_str()?;
                    let id = raw_name.trim_start_matches("models/").to_string();
                    let lower = id.to_ascii_lowercase();
                    if !lower.starts_with("gemini-") {
                        return None;
                    }
                    // Exclude non-vision / specialized models unlikely to return image masks
                    if lower.contains("embedding")
                        || lower.contains("tts")
                        || lower.contains("audio")
                        || lower.contains("imagen")
                        || lower.contains("veo")
                        || lower.contains("aqa")
                        || lower.contains("robotics")
                    {
                        return None;
                    }
                    Some(id)
                })
                .collect()
        })
        .unwrap_or_default();

    // Prioritize newer Flash models at the top for quick selection.
    models.sort_by(|a, b| {
        let score = |s: &str| -> i32 {
            let mut v = 0;
            if s.contains("flash") {
                v += 20;
            }
            if s.contains("gemini-3") || s.contains("gemini-4") {
                v += 15;
            } else if s.contains("gemini-2.5") {
                v += 10;
            }
            if !s.contains("lite") && !s.contains("image") && !s.contains("exp") {
                v += 5;
            }
            v
        };
        score(b).cmp(&score(a)).then_with(|| b.cmp(a))
    });
    models.dedup();

    Ok(models)
}

/// Verify a Google Gemini (AI Studio) API key AND confirm `generateContent` works on the chosen model.
pub async fn test_gemini_api_key(api_key: &str, model: &str) -> Result<ApiKeyTestResult, String> {
    let key = api_key.trim();
    let clean_model = sanitize_model_id(model);

    if key.is_empty() {
        return Ok(ApiKeyTestResult {
            ok: false,
            model_name: clean_model,
            message: "API Key Gemini belum diisi.".to_string(),
            latency_ms: 0,
            available_models: Vec::new(),
        });
    }

    let available_models = list_available_gemini_models(key).await.unwrap_or_default();

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{clean_model}:generateContent"
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .user_agent("BG-Remover-Studio/1.0")
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    let ping_body = serde_json::to_vec(&json!({
        "contents": [{ "parts": [{ "text": "ok" }] }],
        "generationConfig": { "maxOutputTokens": 1 }
    }))
    .map_err(|e| format!("Gagal menyusun request test: {e}"))?;

    let start = Instant::now();
    let res = match client
        .post(&url)
        .header("x-goog-api-key", key)
        .header("Content-Type", "application/json")
        .body(ping_body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Ok(ApiKeyTestResult {
                ok: false,
                model_name: clean_model,
                message: format!("Gagal terhubung ke server Google AI Studio: {e}"),
                latency_ms: start.elapsed().as_millis() as u64,
                available_models,
            });
        }
    };

    let latency_ms = start.elapsed().as_millis() as u64;
    let status = res.status();
    let body = res.text().await.unwrap_or_default();

    if status.is_success() {
        return Ok(ApiKeyTestResult {
            ok: true,
            model_name: clean_model.clone(),
            message: format!(
                "Terhubung & generateContent aktif pada '{clean_model}' ({latency_ms} ms)."
            ),
            latency_ms,
            available_models,
        });
    }

    let detail = extract_google_error_message(&body);
    let msg = match status.as_u16() {
        401 | 403 => format!(
            "API Key ditolak atau tidak valid (HTTP {}). {}",
            status.as_u16(),
            detail.unwrap_or_else(|| "Periksa kembali key Anda di Google AI Studio.".to_string())
        ),
        404 => {
            let hint = if available_models.is_empty() {
                "Coba klik 'Muat Model Aktif' untuk memilih model yang tersedia di akun Anda."
                    .to_string()
            } else {
                let top: Vec<&str> = available_models.iter().take(3).map(String::as_str).collect();
                format!("Model aktif yang tersedia: {}", top.join(", "))
            };
            format!(
                "Model '{clean_model}' tidak tersedia untuk generateContent pada API Key ini (HTTP 404). {} {hint}",
                detail.unwrap_or_default()
            )
            .trim()
            .to_string()
        }
        429 => format!(
            "Kuota / rate limit API Key penuh (HTTP 429). {}",
            detail.unwrap_or_default()
        )
        .trim()
        .to_string(),
        code => format!(
            "Server Gemini mengembalikan HTTP {code}. {}",
            detail.unwrap_or_default()
        )
        .trim()
        .to_string(),
    };

    Ok(ApiKeyTestResult {
        ok: false,
        model_name: clean_model,
        message: msg,
        latency_ms,
        available_models,
    })
}

async fn post_generate_content(
    client: &reqwest::Client,
    url: &str,
    api_key: &str,
    payload: &Value,
) -> Result<(reqwest::StatusCode, String), String> {
    let body_bytes = serde_json::to_vec(payload)
        .map_err(|e| format!("Gagal menyusun payload JSON Gemini: {e}"))?;

    let res = client
        .post(url)
        .header("x-goog-api-key", api_key)
        .header("Content-Type", "application/json")
        .body(body_bytes)
        .send()
        .await
        .map_err(|e| format!("Koneksi ke Gemini API gagal: {e}"))?;

    let status = res.status();
    let body = res
        .text()
        .await
        .map_err(|e| format!("Gagal membaca respons Gemini API: {e}"))?;
    Ok((status, body))
}

/// Request non-destructive segmentation masks from Google Gemini and reconstruct them at full resolution.
pub async fn segment_with_gemini(
    img: &DynamicImage,
    api_key: &str,
    model: &str,
    target_prompt: &str,
) -> Result<GrayImage, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err(
            "API Key Gemini belum diatur. Buka tab 'Panduan & AI' untuk memasukkan API Key."
                .to_string(),
        );
    }

    let clean_model = sanitize_model_id(model);
    let orig_w = img.width();
    let orig_h = img.height();

    // Downscale preview copy to <=1024px to reduce upload size and latency while keeping full-res export.
    let preview = if orig_w.max(orig_h) > 1024 {
        img.thumbnail(1024, 1024)
    } else {
        img.clone()
    };

    let rgb = preview.to_rgb8();
    let mut jpeg_buf = Vec::new();
    let mut cursor = Cursor::new(&mut jpeg_buf);
    JpegEncoder::new_with_quality(&mut cursor, 90)
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| format!("Gagal mengompres gambar untuk Gemini: {e}"))?;

    let b64_img = BASE64_STD.encode(&jpeg_buf);
    let subject = if target_prompt.trim().is_empty() {
        DEFAULT_GEMINI_PROMPT
    } else {
        target_prompt.trim()
    };

    let instruction = format!(
        "Give the segmentation masks for: {subject}. Output a JSON list where each entry contains the 2D bounding box in the key \"box_2d\" [y0, x0, y1, x1] normalized from 0 to 1000, the text label in \"label\", and the pixel-level segmentation mask inside the bounding box as a base64-encoded PNG probability map in \"mask\"."
    );

    let build_payload = |include_thinking_zero: bool| -> Value {
        let mut generation_config = serde_json::Map::new();
        generation_config.insert("temperature".to_string(), json!(0.2));
        generation_config.insert("responseMimeType".to_string(), json!("application/json"));
        if include_thinking_zero {
            generation_config.insert("thinkingConfig".to_string(), json!({ "thinkingBudget": 0 }));
        }
        json!({
            "contents": [{
                "parts": [
                    {
                        "inlineData": {
                            "mimeType": "image/jpeg",
                            "data": b64_img
                        }
                    },
                    {
                        "text": instruction
                    }
                ]
            }],
            "generationConfig": Value::Object(generation_config)
        })
    };

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{clean_model}:generateContent"
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(90))
        .user_agent("BG-Remover-Studio/1.0")
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    let try_thinking_zero =
        clean_model.starts_with("gemini-2.5") || clean_model.starts_with("gemini-3");
    let (mut status, mut body) =
        post_generate_content(&client, &url, key, &build_payload(try_thinking_zero)).await?;

    // If model rejects thinkingConfig (HTTP 400), automatically retry cleanly without thinkingConfig.
    if status.as_u16() == 400
        && try_thinking_zero
        && body.to_ascii_lowercase().contains("thinking")
    {
        let retry = post_generate_content(&client, &url, key, &build_payload(false)).await?;
        status = retry.0;
        body = retry.1;
    }

    if !status.is_success() {
        let detail = extract_google_error_message(&body);
        return Err(match status.as_u16() {
            400 => format!(
                "Permintaan ditolak Gemini API (HTTP 400). {}",
                detail.unwrap_or_else(|| {
                    "Pastikan model yang dipilih mendukung multimodal segmentation.".to_string()
                })
            ),
            401 | 403 => format!(
                "API Key Gemini tidak valid atau akses ditolak (HTTP {}). {}",
                status.as_u16(),
                detail.unwrap_or_else(|| "Periksa kembali di tab 'Panduan & AI'.".to_string())
            ),
            404 => {
                let active = list_available_gemini_models(key).await.unwrap_or_default();
                let suggestion = if active.is_empty() {
                    "Buka tab 'Panduan & AI' lalu klik 'Muat Model Aktif' untuk memilih model yang tersedia.".to_string()
                } else {
                    let top: Vec<&str> = active.iter().take(4).map(String::as_str).collect();
                    format!(
                        "Buka tab 'Panduan & AI' dan ganti model ke salah satu yang aktif di akun Anda: {}",
                        top.join(", ")
                    )
                };
                format!(
                    "Model '{clean_model}' tidak tersedia pada API Key ini (HTTP 404). {} {suggestion}",
                    detail.unwrap_or_default()
                )
                .trim()
                .to_string()
            }
            429 => format!(
                "Kuota / rate limit API Key Gemini tercapai (HTTP 429). {}",
                detail.unwrap_or_else(|| {
                    "Tunggu sebentar atau beralih ke Mode Lokal / Tanpa AI.".to_string()
                })
            ),
            code => format!(
                "Gemini API error (HTTP {code}). {}",
                detail.unwrap_or_default()
            )
            .trim()
            .to_string(),
        });
    }

    let json_val: Value = serde_json::from_str(&body)
        .map_err(|e| format!("Respons JSON Gemini tidak valid: {e}"))?;

    let text = json_val
        .pointer("/candidates/0/content/parts")
        .and_then(Value::as_array)
        .and_then(|parts| {
            parts
                .iter()
                .find_map(|p| p.get("text").and_then(Value::as_str))
        })
        .ok_or_else(|| "Gemini tidak mengembalikan teks segmentation mask.".to_string())?;

    let entries = parse_gemini_mask_entries(text)?;
    reconstruct_masks(&entries, orig_w, orig_h)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::ImageFormat;

    #[test]
    fn mask_api_key_hides_middle() {
        assert_eq!(mask_api_key("TESTKEY1234567890"), "TEST••••••••7890");
        assert_eq!(mask_api_key("short"), "••••••••");
    }

    #[test]
    fn sanitize_model_id_strips_prefix_and_defaults() {
        assert_eq!(
            sanitize_model_id("models/gemini-2.5-flash"),
            "gemini-2.5-flash"
        );
        assert_eq!(sanitize_model_id("   "), DEFAULT_GEMINI_MODEL);
    }

    #[test]
    fn parse_and_reconstruct_gemini_mask_maps_to_full_res() {
        let box_img = GrayImage::from_pixel(4, 4, Luma([255]));
        let mut png_bytes = Vec::new();
        DynamicImage::ImageLuma8(box_img)
            .write_to(&mut Cursor::new(&mut png_bytes), ImageFormat::Png)
            .unwrap();
        let data_url = format!("data:image/png;base64,{}", BASE64_STD.encode(&png_bytes));

        let wrapped = format!(
            "```json\n[{{\"box_2d\":[250,250,750,750],\"label\":\"subject\",\"mask\":\"{data_url}\"}}]\n```"
        );

        let entries = parse_gemini_mask_entries(&wrapped).unwrap();
        let full = reconstruct_masks(&entries, 100, 100).unwrap();
        assert_eq!(full.dimensions(), (100, 100));
        assert_eq!(full.get_pixel(50, 50)[0], 255);
        assert_eq!(full.get_pixel(10, 10)[0], 0);
        assert_eq!(full.get_pixel(90, 90)[0], 0);
    }
}

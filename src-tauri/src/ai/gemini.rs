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

pub const DEFAULT_GEMINI_MODEL: &str = "gemini-2.5-flash";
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
        // Skip optional language tag on first line (e.g., ```json)
        let after_lang = rest
            .find('\n')
            .map(|idx| &rest[idx + 1..])
            .unwrap_or(rest);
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

    // Attempt to slice the outermost JSON array if Gemini added surrounding prose.
    if let (Some(start), Some(end)) = (cleaned.find('['), cleaned.rfind(']')) {
        if start < end {
            let slice = &cleaned[start..=end];
            if let Ok(entries) = serde_json::from_str::<Vec<GeminiMaskEntry>>(slice) {
                return Ok(entries);
            }
        }
    }

    Err("Gemini tidak mengembalikan JSON segmentation mask yang valid. Coba gunakan model gemini-2.5-flash atau perjelas prompt target objek.".to_string())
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

/// Verify a Google Gemini (AI Studio) API key without spending generation tokens.
pub async fn test_gemini_api_key(api_key: &str, model: &str) -> Result<ApiKeyTestResult, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Ok(ApiKeyTestResult {
            ok: false,
            model_name: sanitize_model_id(model),
            message: "API Key Gemini belum diisi.".to_string(),
            latency_ms: 0,
        });
    }

    let clean_model = sanitize_model_id(model);
    let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{clean_model}");

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("BG-Remover-Studio/1.0")
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    let start = Instant::now();
    let res = match client.get(&url).header("x-goog-api-key", key).send().await {
        Ok(r) => r,
        Err(e) => {
            return Ok(ApiKeyTestResult {
                ok: false,
                model_name: clean_model,
                message: format!("Gagal terhubung ke server Google AI Studio: {e}"),
                latency_ms: start.elapsed().as_millis() as u64,
            });
        }
    };

    let latency_ms = start.elapsed().as_millis() as u64;
    let status = res.status();
    let body = res.text().await.unwrap_or_default();

    if status.is_success() {
        let display_name = serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|v| v.get("displayName").and_then(Value::as_str).map(String::from))
            .unwrap_or_else(|| clean_model.clone());
        return Ok(ApiKeyTestResult {
            ok: true,
            model_name: display_name.clone(),
            message: format!("Terhubung ke {display_name} ({latency_ms} ms, 0 token terpakai)."),
            latency_ms,
        });
    }

    let msg = match status.as_u16() {
        400 | 401 | 403 => {
            "API Key ditolak atau tidak valid. Periksa kembali key Anda di Google AI Studio."
                .to_string()
        }
        404 => format!(
            "Model '{clean_model}' tidak ditemukan. Coba gunakan '{DEFAULT_GEMINI_MODEL}'."
        ),
        429 => "Kuota / rate limit API Key Gemini sedang penuh (HTTP 429). Coba beberapa saat lagi."
            .to_string(),
        code => format!("Server Gemini mengembalikan HTTP {code}."),
    };

    Ok(ApiKeyTestResult {
        ok: false,
        model_name: clean_model,
        message: msg,
        latency_ms,
    })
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

    let mut generation_config = serde_json::Map::new();
    generation_config.insert("temperature".to_string(), json!(0.2));
    generation_config.insert("responseMimeType".to_string(), json!("application/json"));
    if clean_model.starts_with("gemini-2.5") || clean_model.starts_with("gemini-3") {
        generation_config.insert("thinkingConfig".to_string(), json!({ "thinkingBudget": 0 }));
    }

    let payload = json!({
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
    });

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{clean_model}:generateContent"
    );

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(90))
        .user_agent("BG-Remover-Studio/1.0")
        .build()
        .map_err(|e| format!("Gagal membuat HTTP client: {e}"))?;

    let body_bytes = serde_json::to_vec(&payload)
        .map_err(|e| format!("Gagal menyusun payload JSON Gemini: {e}"))?;

    let res = client
        .post(&url)
        .header("x-goog-api-key", key)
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

    if !status.is_success() {
        return Err(match status.as_u16() {
            400 => "Permintaan ditolak Gemini API (HTTP 400). Pastikan model mendukung segmentation mask (disarankan gemini-2.5-flash).".to_string(),
            401 | 403 => "API Key Gemini tidak valid atau akses ditolak (HTTP 401/403). Periksa di tab 'Panduan & AI'.".to_string(),
            404 => format!("Model '{clean_model}' tidak ditemukan (HTTP 404). Gunakan '{DEFAULT_GEMINI_MODEL}'."),
            429 => "Kuota / rate limit API Key Gemini tercapai (HTTP 429). Tunggu sebentar atau beralih ke Mode Lokal/Tanpa AI.".to_string(),
            code => format!("Gemini API error (HTTP {code})."),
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
        assert_eq!(sanitize_model_id("models/gemini-2.5-flash"), "gemini-2.5-flash");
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

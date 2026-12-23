use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

use fast_image_resize::images::Image as FirImage;
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::codecs::jpeg::JpegEncoder;
use image::metadata::Orientation;
use image::{
    DynamicImage, GrayImage, ImageDecoder, ImageFormat, ImageReader, RgbImage, Rgba, RgbaImage,
};

use crate::models::{BackgroundType, EditSettings, ModelProfile, OutputFormat};

/// Read image dimensions while accounting for EXIF orientation rotation without decoding full pixels.
pub fn read_oriented_dimensions(path: &Path) -> Result<(u32, u32), String> {
    let reader = ImageReader::open(path)
        .map_err(|e| format!("Failed to open image '{}': {e}", path.display()))?
        .with_guessed_format()
        .map_err(|e| format!("Failed to detect format for '{}': {e}", path.display()))?;

    let mut decoder = reader
        .into_decoder()
        .map_err(|e| format!("Failed to decode header for '{}': {e}", path.display()))?;

    let orientation = decoder
        .orientation()
        .unwrap_or(Orientation::NoTransforms);
    let (w, h) = decoder.dimensions();

    let swapped = matches!(
        orientation,
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    );

    if swapped {
        Ok((h, w))
    } else {
        Ok((w, h))
    }
}

/// Decode an image file and apply EXIF orientation so photos from cameras/phones are upright.
pub fn load_image_oriented(path: &Path) -> Result<DynamicImage, String> {
    let reader = ImageReader::open(path)
        .map_err(|e| format!("Failed to open image '{}': {e}", path.display()))?
        .with_guessed_format()
        .map_err(|e| format!("Failed to detect format for '{}': {e}", path.display()))?;

    let mut decoder = reader
        .into_decoder()
        .map_err(|e| format!("Failed to create decoder for '{}': {e}", path.display()))?;

    let orientation = decoder
        .orientation()
        .unwrap_or(Orientation::NoTransforms);

    let mut img = DynamicImage::from_decoder(decoder)
        .map_err(|e| format!("Failed to decode image '{}': {e}", path.display()))?;

    img.apply_orientation(orientation);
    Ok(img)
}

/// Resize an RGB8 image using fast_image_resize with the selected convolution filter.
fn resize_rgb8(
    rgb: &RgbImage,
    dst_w: u32,
    dst_h: u32,
    filter: FilterType,
) -> Result<RgbImage, String> {
    if rgb.width() == dst_w && rgb.height() == dst_h {
        return Ok(rgb.clone());
    }

    let src = FirImage::from_vec_u8(rgb.width(), rgb.height(), rgb.as_raw().clone(), PixelType::U8x3)
        .map_err(|e| format!("Failed to wrap RGB image for resize: {e}"))?;
    let mut dst = FirImage::new(dst_w, dst_h, PixelType::U8x3);
    let mut resizer = Resizer::new();
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(filter));

    resizer
        .resize(&src, &mut dst, &options)
        .map_err(|e| format!("RGB resize failed: {e}"))?;

    RgbImage::from_raw(dst_w, dst_h, dst.into_vec())
        .ok_or_else(|| "Failed to construct resized RgbImage".to_string())
}

/// Resize an RGBA8 image using fast_image_resize with the selected convolution filter.
fn resize_rgba8(
    rgba: &RgbaImage,
    dst_w: u32,
    dst_h: u32,
    filter: FilterType,
) -> Result<RgbaImage, String> {
    if rgba.width() == dst_w && rgba.height() == dst_h {
        return Ok(rgba.clone());
    }

    let src = FirImage::from_vec_u8(
        rgba.width(),
        rgba.height(),
        rgba.as_raw().clone(),
        PixelType::U8x4,
    )
    .map_err(|e| format!("Failed to wrap RGBA image for resize: {e}"))?;
    let mut dst = FirImage::new(dst_w, dst_h, PixelType::U8x4);
    let mut resizer = Resizer::new();
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(filter));

    resizer
        .resize(&src, &mut dst, &options)
        .map_err(|e| format!("RGBA resize failed: {e}"))?;

    RgbaImage::from_raw(dst_w, dst_h, dst.into_vec())
        .ok_or_else(|| "Failed to construct resized RgbaImage".to_string())
}

/// Resize a grayscale Luma8 alpha mask using fast_image_resize.
pub fn resize_gray8(
    gray: &GrayImage,
    dst_w: u32,
    dst_h: u32,
    filter: FilterType,
) -> Result<GrayImage, String> {
    if gray.width() == dst_w && gray.height() == dst_h {
        return Ok(gray.clone());
    }

    let src = FirImage::from_vec_u8(
        gray.width(),
        gray.height(),
        gray.as_raw().clone(),
        PixelType::U8,
    )
    .map_err(|e| format!("Failed to wrap grayscale mask for resize: {e}"))?;
    let mut dst = FirImage::new(dst_w, dst_h, PixelType::U8);
    let mut resizer = Resizer::new();
    let options = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(filter));

    resizer
        .resize(&src, &mut dst, &options)
        .map_err(|e| format!("Mask resize failed: {e}"))?;

    GrayImage::from_raw(dst_w, dst_h, dst.into_vec())
        .ok_or_else(|| "Failed to construct resized GrayImage".to_string())
}

/// Convert an image to an NCHW `[1, 3, H, W]` f32 tensor normalized for the target model profile.
pub fn preprocess_to_nchw(img: &DynamicImage, profile: ModelProfile) -> Result<Vec<f32>, String> {
    let (dst_w, dst_h) = profile.input_size();
    let mean = profile.mean();
    let std = profile.std();

    let rgb = img.to_rgb8();
    let resized = resize_rgb8(&rgb, dst_w, dst_h, FilterType::Bilinear)?;

    let plane_size = (dst_w as usize) * (dst_h as usize);
    let mut nchw = vec![0.0_f32; 3 * plane_size];

    let raw = resized.as_raw();
    for i in 0..plane_size {
        let r = raw[i * 3] as f32 / 255.0;
        let g = raw[i * 3 + 1] as f32 / 255.0;
        let b = raw[i * 3 + 2] as f32 / 255.0;

        nchw[i] = (r - mean[0]) / std[0];
        nchw[plane_size + i] = (g - mean[1]) / std[1];
        nchw[2 * plane_size + i] = (b - mean[2]) / std[2];
    }

    Ok(nchw)
}

/// Min-max normalize model probability output and resize back to the original image dimensions.
pub fn postprocess_mask(
    raw: &[f32],
    mask_w: u32,
    mask_h: u32,
    orig_w: u32,
    orig_h: u32,
) -> Result<GrayImage, String> {
    let expected = (mask_w as usize) * (mask_h as usize);
    if raw.len() < expected {
        return Err(format!(
            "Model output length {} is smaller than expected {expected} ({mask_w}x{mask_h})",
            raw.len()
        ));
    }

    let slice = &raw[..expected];
    let mut min_val = f32::INFINITY;
    let mut max_val = f32::NEG_INFINITY;
    for &v in slice {
        if v.is_finite() {
            if v < min_val {
                min_val = v;
            }
            if v > max_val {
                max_val = v;
            }
        }
    }

    let range = (max_val - min_val).max(1e-8);
    let mask_bytes: Vec<u8> = slice
        .iter()
        .map(|&v| {
            let safe = if v.is_finite() { v } else { min_val };
            let norm = ((safe - min_val) / range).clamp(0.0, 1.0);
            (norm * 255.0).round() as u8
        })
        .collect();

    let small_mask = GrayImage::from_raw(mask_w, mask_h, mask_bytes)
        .ok_or_else(|| "Failed to construct grayscale mask from model output".to_string())?;

    resize_gray8(&small_mask, orig_w, orig_h, FilterType::Bilinear)
}

/// Apply optional Gaussian edge feathering to the alpha mask.
pub fn apply_feathering(mask: &GrayImage, radius: f32) -> GrayImage {
    let clamped = radius.clamp(0.0, 10.0);
    if clamped <= 0.05 {
        return mask.clone();
    }
    image::imageops::blur(mask, clamped)
}

/// Parse `#RGB` or `#RRGGBB` hex colors, falling back to solid white on invalid input.
pub fn parse_hex_color(hex: &str) -> [u8; 3] {
    let cleaned = hex.trim().trim_start_matches('#');
    if cleaned.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&cleaned[0..2], 16),
            u8::from_str_radix(&cleaned[2..4], 16),
            u8::from_str_radix(&cleaned[4..6], 16),
        ) {
            return [r, g, b];
        }
    } else if cleaned.len() == 3 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&cleaned[0..1], 16),
            u8::from_str_radix(&cleaned[1..2], 16),
            u8::from_str_radix(&cleaned[2..3], 16),
        ) {
            return [r * 17, g * 17, b * 17];
        }
    }
    [255, 255, 255]
}

/// Cover-fit a custom background image to fill `(target_w, target_h)` without distortion.
fn build_cover_background(bg_path: &Path, target_w: u32, target_h: u32) -> Result<RgbaImage, String> {
    let bg_img = load_image_oriented(bg_path)?.to_rgba8();
    let (bw, bh) = bg_img.dimensions();
    if bw == 0 || bh == 0 {
        return Err("Background image has zero dimensions".to_string());
    }

    let scale_x = target_w as f64 / bw as f64;
    let scale_y = target_h as f64 / bh as f64;
    let scale = scale_x.max(scale_y);

    let scaled_w = ((bw as f64) * scale).ceil().max(target_w as f64) as u32;
    let scaled_h = ((bh as f64) * scale).ceil().max(target_h as f64) as u32;
    let resized = resize_rgba8(&bg_img, scaled_w, scaled_h, FilterType::Lanczos3)?;

    let offset_x = (scaled_w.saturating_sub(target_w)) / 2;
    let offset_y = (scaled_h.saturating_sub(target_h)) / 2;
    Ok(image::imageops::crop_imm(&resized, offset_x, offset_y, target_w, target_h).to_image())
}

/// Composite original image with alpha mask and background, then apply optional crop and resize.
pub fn composite_and_transform(
    src: &DynamicImage,
    mask: &GrayImage,
    settings: &EditSettings,
) -> Result<DynamicImage, String> {
    let src_rgba = src.to_rgba8();
    let (w, h) = src_rgba.dimensions();

    // Scale proxy mask from canvas preview back up to full original resolution if needed.
    let aligned_mask = if mask.width() != w || mask.height() != h {
        resize_gray8(mask, w, h, FilterType::Bilinear)?
    } else {
        mask.clone()
    };

    let feathered = apply_feathering(&aligned_mask, settings.feather_radius);

    let mut out = RgbaImage::new(w, h);

    match settings.background_type {
        BackgroundType::Transparent => {
            if settings.output_format == OutputFormat::Jpg {
                // JPG does not support alpha; flatten transparent areas onto white.
                let bg = [255u8, 255u8, 255u8];
                blend_solid(&src_rgba, &feathered, bg, &mut out);
            } else {
                let src_raw = src_rgba.as_raw();
                let mask_raw = feathered.as_raw();
                let out_raw = out.as_mut();
                for i in 0..((w as usize) * (h as usize)) {
                    let fg_a = src_raw[i * 4 + 3] as f32 / 255.0;
                    let m_a = mask_raw[i] as f32 / 255.0;
                    out_raw[i * 4] = src_raw[i * 4];
                    out_raw[i * 4 + 1] = src_raw[i * 4 + 1];
                    out_raw[i * 4 + 2] = src_raw[i * 4 + 2];
                    out_raw[i * 4 + 3] = (fg_a * m_a * 255.0).round().clamp(0.0, 255.0) as u8;
                }
            }
        }
        BackgroundType::Solid => {
            let color = settings
                .background_color
                .as_deref()
                .map(parse_hex_color)
                .unwrap_or([255, 255, 255]);
            blend_solid(&src_rgba, &feathered, color, &mut out);
        }
        BackgroundType::Gradient => {
            let c1 = settings
                .gradient_start
                .as_deref()
                .map(parse_hex_color)
                .unwrap_or([99, 102, 241]);
            let c2 = settings
                .gradient_end
                .as_deref()
                .map(parse_hex_color)
                .unwrap_or([236, 72, 153]);
            // Match CSS linear-gradient angle convention (0deg = bottom-to-top, 90deg = left-to-right).
            let angle_rad = settings.gradient_angle.unwrap_or(135.0).to_radians();
            let dir_x = angle_rad.sin();
            let dir_y = -angle_rad.cos();

            let cx = w as f32 / 2.0;
            let cy = h as f32 / 2.0;
            let half_proj = (dir_x.abs() * w as f32 + dir_y.abs() * h as f32) / 2.0;
            let denom = (half_proj * 2.0).max(1.0);

            for y in 0..h {
                for x in 0..w {
                    let px = x as f32 + 0.5 - cx;
                    let py = y as f32 + 0.5 - cy;
                    let t = ((px * dir_x + py * dir_y + half_proj) / denom).clamp(0.0, 1.0);

                    let br = c1[0] as f32 * (1.0 - t) + c2[0] as f32 * t;
                    let bg = c1[1] as f32 * (1.0 - t) + c2[1] as f32 * t;
                    let bb = c1[2] as f32 * (1.0 - t) + c2[2] as f32 * t;

                    let fg = src_rgba.get_pixel(x, y);
                    let m_a = feathered.get_pixel(x, y)[0] as f32 / 255.0;
                    let alpha = (fg[3] as f32 / 255.0) * m_a;

                    let r = (fg[0] as f32 * alpha + br * (1.0 - alpha)).round().clamp(0.0, 255.0) as u8;
                    let g = (fg[1] as f32 * alpha + bg * (1.0 - alpha)).round().clamp(0.0, 255.0) as u8;
                    let b = (fg[2] as f32 * alpha + bb * (1.0 - alpha)).round().clamp(0.0, 255.0) as u8;
                    out.put_pixel(x, y, Rgba([r, g, b, 255]));
                }
            }
        }
        BackgroundType::Image => {
            let bg_rgba = match settings.background_image_path.as_deref() {
                Some(path) if !path.trim().is_empty() => {
                    build_cover_background(Path::new(path), w, h)?
                }
                _ => RgbaImage::from_pixel(w, h, Rgba([255, 255, 255, 255])),
            };

            let src_raw = src_rgba.as_raw();
            let bg_raw = bg_rgba.as_raw();
            let mask_raw = feathered.as_raw();
            let out_raw = out.as_mut();
            for i in 0..((w as usize) * (h as usize)) {
                let fg_a = src_raw[i * 4 + 3] as f32 / 255.0;
                let m_a = mask_raw[i] as f32 / 255.0;
                let alpha = fg_a * m_a;
                let inv = 1.0 - alpha;

                out_raw[i * 4] = (src_raw[i * 4] as f32 * alpha + bg_raw[i * 4] as f32 * inv)
                    .round()
                    .clamp(0.0, 255.0) as u8;
                out_raw[i * 4 + 1] =
                    (src_raw[i * 4 + 1] as f32 * alpha + bg_raw[i * 4 + 1] as f32 * inv)
                        .round()
                        .clamp(0.0, 255.0) as u8;
                out_raw[i * 4 + 2] =
                    (src_raw[i * 4 + 2] as f32 * alpha + bg_raw[i * 4 + 2] as f32 * inv)
                        .round()
                        .clamp(0.0, 255.0) as u8;
                out_raw[i * 4 + 3] = 255;
            }
        }
    }

    // Apply optional crop clamped safely inside image boundaries.
    if let Some(crop) = settings.crop {
        if crop.width > 0 && crop.height > 0 && w > 0 && h > 0 {
            let cx = crop.x.min(w.saturating_sub(1));
            let cy = crop.y.min(h.saturating_sub(1));
            let cw = crop.width.min(w - cx).max(1);
            let ch = crop.height.min(h - cy).max(1);
            out = image::imageops::crop_imm(&out, cx, cy, cw, ch).to_image();
        }
    }

    // Apply optional resize using Lanczos3 for crisp high-resolution output.
    if let Some(resize) = settings.resize {
        if resize.width > 0 && resize.height > 0 {
            out = resize_rgba8(&out, resize.width, resize.height, FilterType::Lanczos3)?;
        }
    }

    Ok(DynamicImage::ImageRgba8(out))
}

fn blend_solid(src: &RgbaImage, mask: &GrayImage, bg: [u8; 3], out: &mut RgbaImage) {
    let src_raw = src.as_raw();
    let mask_raw = mask.as_raw();
    let out_raw = out.as_mut();
    let total = (src.width() as usize) * (src.height() as usize);

    for i in 0..total {
        let fg_a = src_raw[i * 4 + 3] as f32 / 255.0;
        let m_a = mask_raw[i] as f32 / 255.0;
        let alpha = fg_a * m_a;
        let inv = 1.0 - alpha;

        out_raw[i * 4] = (src_raw[i * 4] as f32 * alpha + bg[0] as f32 * inv)
            .round()
            .clamp(0.0, 255.0) as u8;
        out_raw[i * 4 + 1] = (src_raw[i * 4 + 1] as f32 * alpha + bg[1] as f32 * inv)
            .round()
            .clamp(0.0, 255.0) as u8;
        out_raw[i * 4 + 2] = (src_raw[i * 4 + 2] as f32 * alpha + bg[2] as f32 * inv)
            .round()
            .clamp(0.0, 255.0) as u8;
        out_raw[i * 4 + 3] = 255;
    }
}

/// Encode and save the final image to disk, returning the written file size in bytes.
pub fn encode_and_save(
    img: &DynamicImage,
    output_path: &Path,
    format: OutputFormat,
    quality: u8,
) -> Result<u64, String> {
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create output directory: {e}"))?;
        }
    }

    match format {
        OutputFormat::Png => {
            img.save_with_format(output_path, ImageFormat::Png)
                .map_err(|e| format!("Failed to save PNG: {e}"))?;
        }
        OutputFormat::Jpg => {
            let rgb = img.to_rgb8();
            let file = File::create(output_path)
                .map_err(|e| format!("Failed to create JPG file: {e}"))?;
            let mut writer = BufWriter::new(file);
            let mut encoder = JpegEncoder::new_with_quality(&mut writer, quality.clamp(1, 100));
            encoder
                .encode(
                    rgb.as_raw(),
                    rgb.width(),
                    rgb.height(),
                    image::ExtendedColorType::Rgb8,
                )
                .map_err(|e| format!("Failed to encode JPG: {e}"))?;
        }
        OutputFormat::Webp => {
            // image 0.25 built-in WebP encoder supports lossless RGBA encoding natively without native libwebp deps.
            img.save_with_format(output_path, ImageFormat::WebP)
                .map_err(|e| format!("Failed to save WebP: {e}"))?;
        }
    }

    let meta = std::fs::metadata(output_path)
        .map_err(|e| format!("Failed to read exported file metadata: {e}"))?;
    Ok(meta.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CropRect, ResizeDimensions};

    #[test]
    fn parse_hex_color_handles_valid_and_invalid() {
        assert_eq!(parse_hex_color("#FF00AA"), [255, 0, 170]);
        assert_eq!(parse_hex_color("0f8"), [0, 255, 136]);
        assert_eq!(parse_hex_color("invalid"), [255, 255, 255]);
    }

    #[test]
    fn preprocess_nchw_fast_normalization_and_shape() {
        let img = DynamicImage::ImageRgb8(RgbImage::from_pixel(16, 16, image::Rgb([255, 0, 128])));
        let nchw = preprocess_to_nchw(&img, ModelProfile::Fast).unwrap();
        let plane = 320 * 320;
        assert_eq!(nchw.len(), 3 * plane);

        let expected_r = (1.0 - 0.485) / 0.229;
        let expected_g = (0.0 - 0.456) / 0.224;
        assert!((nchw[0] - expected_r).abs() < 1e-3);
        assert!((nchw[plane] - expected_g).abs() < 1e-3);
    }

    #[test]
    fn postprocess_mask_normalizes_and_resizes() {
        let raw = vec![-2.0_f32, 0.0, 2.0, 2.0];
        let mask = postprocess_mask(&raw, 2, 2, 10, 8).unwrap();
        assert_eq!(mask.dimensions(), (10, 8));
        assert_eq!(mask.get_pixel(0, 0)[0], 0);
        assert_eq!(mask.get_pixel(9, 7)[0], 255);
    }

    #[test]
    fn feathering_softens_hard_edge() {
        let mut mask = GrayImage::new(20, 20);
        for y in 5..15 {
            for x in 5..15 {
                mask.put_pixel(x, y, image::Luma([255]));
            }
        }
        let sharp = apply_feathering(&mask, 0.0);
        assert_eq!(sharp.get_pixel(4, 10)[0], 0);

        let feathered = apply_feathering(&mask, 2.0);
        assert!(feathered.get_pixel(4, 10)[0] > 0);
    }

    #[test]
    fn composite_solid_crop_and_resize() {
        let src = DynamicImage::ImageRgba8(RgbaImage::from_pixel(40, 40, Rgba([255, 0, 0, 255])));
        let mut mask = GrayImage::new(40, 40);
        for y in 0..40 {
            for x in 0..20 {
                mask.put_pixel(x, y, image::Luma([255]));
            }
        }

        let settings = EditSettings {
            background_type: BackgroundType::Solid,
            background_color: Some("#0000FF".to_string()),
            gradient_start: None,
            gradient_end: None,
            gradient_angle: None,
            background_image_path: None,
            feather_radius: 0.0,
            crop: Some(CropRect {
                x: 0,
                y: 0,
                width: 40,
                height: 20,
            }),
            resize: Some(ResizeDimensions {
                width: 20,
                height: 10,
            }),
            output_format: OutputFormat::Png,
            quality: 90,
        };

        let result = composite_and_transform(&src, &mask, &settings).unwrap().to_rgba8();
        assert_eq!(result.dimensions(), (20, 10));
        // Left side should be red foreground, right side blue background.
        assert_eq!(result.get_pixel(2, 5).0, [255, 0, 0, 255]);
        assert_eq!(result.get_pixel(17, 5).0, [0, 0, 255, 255]);
    }
}

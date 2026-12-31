use std::collections::VecDeque;

use image::{DynamicImage, GrayImage, RgbImage};

use crate::ai::preprocess::parse_hex_color;
use crate::models::{ClassicCvMode, ClassicCvOptions};

/// Perceptual weighted Euclidean distance between two RGB colors normalized to `0.0..=100.0`.
/// Max weighted Euclidean distance in 0..=255 RGB with weights (2, 4, 3) is ~764.85.
#[inline]
fn color_distance_0_100(a: [f32; 3], b: [f32; 3]) -> f32 {
    let dr = a[0] - b[0];
    let dg = a[1] - b[1];
    let db = a[2] - b[2];
    let weighted = (2.0 * dr * dr + 4.0 * dg * dg + 3.0 * db * db).sqrt();
    (weighted / 7.6485_f32).clamp(0.0, 100.0)
}

fn median(values: &mut [u8]) -> f32 {
    if values.is_empty() {
        return 255.0;
    }
    values.sort_unstable();
    let mid = values.len() / 2;
    if values.len() % 2 == 0 {
        (values[mid - 1] as f32 + values[mid] as f32) * 0.5
    } else {
        values[mid] as f32
    }
}

/// Sample median RGB color along all 4 image edges (robust even if the subject touches one edge).
pub fn sample_border_color(rgb: &RgbImage) -> [f32; 3] {
    let (w, h) = rgb.dimensions();
    if w == 0 || h == 0 {
        return [255.0, 255.0, 255.0];
    }

    let step_x = ((w as usize) / 100).max(1);
    let step_y = ((h as usize) / 100).max(1);

    let mut rs = Vec::new();
    let mut gs = Vec::new();
    let mut bs = Vec::new();

    for x in (0..w).step_by(step_x) {
        let top = rgb.get_pixel(x, 0).0;
        rs.push(top[0]);
        gs.push(top[1]);
        bs.push(top[2]);

        let bot = rgb.get_pixel(x, h - 1).0;
        rs.push(bot[0]);
        gs.push(bot[1]);
        bs.push(bot[2]);
    }
    for y in (0..h).step_by(step_y) {
        let left = rgb.get_pixel(0, y).0;
        rs.push(left[0]);
        gs.push(left[1]);
        bs.push(left[2]);

        let right = rgb.get_pixel(w - 1, y).0;
        rs.push(right[0]);
        gs.push(right[1]);
        bs.push(right[2]);
    }

    [median(&mut rs), median(&mut gs), median(&mut bs)]
}

/// Morphological 3x3 erosion repeated `radius` times (0..=3) to trim color fringe / halo edges.
pub fn erode_mask(mask: &GrayImage, radius: u8) -> GrayImage {
    let passes = radius.min(3);
    if passes == 0 {
        return mask.clone();
    }

    let (w, h) = mask.dimensions();
    if w == 0 || h == 0 {
        return mask.clone();
    }

    let mut current = mask.as_raw().clone();
    let mut next = vec![0u8; current.len()];
    let wi = w as isize;
    let hi = h as isize;

    for _ in 0..passes {
        for y in 0..hi {
            for x in 0..wi {
                let mut min_val = 255u8;
                for dy in -1..=1 {
                    let ny = y + dy;
                    if ny < 0 || ny >= hi {
                        continue;
                    }
                    let row = (ny as usize) * (w as usize);
                    for dx in -1..=1 {
                        let nx = x + dx;
                        if nx < 0 || nx >= wi {
                            continue;
                        }
                        let v = current[row + nx as usize];
                        if v < min_val {
                            min_val = v;
                        }
                    }
                }
                next[(y as usize) * (w as usize) + (x as usize)] = min_val;
            }
        }
        std::mem::swap(&mut current, &mut next);
    }

    GrayImage::from_raw(w, h, current).expect("eroded mask buffer matches dimensions")
}

/// Pure-Rust, zero-download background removal returning a non-destructive grayscale alpha mask.
/// Supports `FloodFill` (auto border magic wand), `ChromaKey` (global color thresholding), and
/// optional morphological edge erosion (`erode_px`) to remove pink/green compression fringe.
pub fn remove_background_classic(img: &DynamicImage, opts: &ClassicCvOptions) -> GrayImage {
    let rgb = img.to_rgb8();
    let (w, h) = rgb.dimensions();
    if w == 0 || h == 0 {
        return GrayImage::new(w, h);
    }

    let target: [f32; 3] = match opts.target_color.as_deref() {
        Some(hex) if !hex.trim().is_empty() => {
            let c = parse_hex_color(hex);
            [c[0] as f32, c[1] as f32, c[2] as f32]
        }
        _ => sample_border_color(&rgb),
    };

    let hard_thresh = opts.tolerance.clamp(0.0, 100.0);
    let soft_margin = opts.softness.clamp(0.0, 100.0) * 0.45;
    let outer_thresh = (hard_thresh + soft_margin).min(100.0);

    let total = (w as usize) * (h as usize);
    let raw = rgb.as_raw();

    let raw_mask = match opts.mode {
        ClassicCvMode::ChromaKey => {
            let mut mask = vec![255u8; total];
            for i in 0..total {
                let px = [raw[i * 3] as f32, raw[i * 3 + 1] as f32, raw[i * 3 + 2] as f32];
                let d = color_distance_0_100(px, target);
                if d <= hard_thresh {
                    mask[i] = 0;
                } else if soft_margin > 0.001 && d < outer_thresh {
                    let t = ((d - hard_thresh) / soft_margin).clamp(0.0, 1.0);
                    mask[i] = (t * 255.0).round() as u8;
                }
            }
            GrayImage::from_raw(w, h, mask).expect("mask buffer matches image dimensions")
        }
        ClassicCvMode::FloodFill => {
            let mut mask = vec![255u8; total];
            let mut visited = vec![false; total];
            let mut queue: VecDeque<(u32, u32)> = VecDeque::new();

            let try_seed =
                |x: u32, y: u32, visited: &mut [bool], queue: &mut VecDeque<(u32, u32)>| {
                    let idx = (y as usize) * (w as usize) + (x as usize);
                    if visited[idx] {
                        return;
                    }
                    let px = [
                        raw[idx * 3] as f32,
                        raw[idx * 3 + 1] as f32,
                        raw[idx * 3 + 2] as f32,
                    ];
                    if color_distance_0_100(px, target) <= outer_thresh {
                        visited[idx] = true;
                        queue.push_back((x, y));
                    }
                };

            for x in 0..w {
                try_seed(x, 0, &mut visited, &mut queue);
                if h > 1 {
                    try_seed(x, h - 1, &mut visited, &mut queue);
                }
            }
            for y in 1..h.saturating_sub(1) {
                try_seed(0, y, &mut visited, &mut queue);
                if w > 1 {
                    try_seed(w - 1, y, &mut visited, &mut queue);
                }
            }

            while let Some((x, y)) = queue.pop_front() {
                let idx = (y as usize) * (w as usize) + (x as usize);
                let px = [
                    raw[idx * 3] as f32,
                    raw[idx * 3 + 1] as f32,
                    raw[idx * 3 + 2] as f32,
                ];
                let d = color_distance_0_100(px, target);

                let expand_neighbors = if d <= hard_thresh {
                    mask[idx] = 0;
                    true
                } else if soft_margin > 0.001 && d <= outer_thresh {
                    let t = ((d - hard_thresh) / soft_margin).clamp(0.0, 1.0);
                    mask[idx] = (t * 255.0).round() as u8;
                    t < 0.65
                } else {
                    false
                };

                if !expand_neighbors {
                    continue;
                }

                let neighbors = [
                    (x > 0).then(|| (x - 1, y)),
                    (x + 1 < w).then(|| (x + 1, y)),
                    (y > 0).then(|| (x, y - 1)),
                    (y + 1 < h).then(|| (x, y + 1)),
                ];
                for nb in neighbors.into_iter().flatten() {
                    let nidx = (nb.1 as usize) * (w as usize) + (nb.0 as usize);
                    if !visited[nidx] {
                        let npx = [
                            raw[nidx * 3] as f32,
                            raw[nidx * 3 + 1] as f32,
                            raw[nidx * 3 + 2] as f32,
                        ];
                        if color_distance_0_100(npx, target) <= outer_thresh {
                            visited[nidx] = true;
                            queue.push_back(nb);
                        }
                    }
                }
            }

            GrayImage::from_raw(w, h, mask).expect("mask buffer matches image dimensions")
        }
    };

    erode_mask(&raw_mask, opts.erode_px)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Luma, Rgb};

    fn make_ring_image() -> DynamicImage {
        // White background, black square frame (subject), white enclosed center.
        let mut rgb = RgbImage::from_pixel(20, 20, Rgb([255, 255, 255]));
        for y in 4..16 {
            for x in 4..16 {
                let is_border = x < 7 || x >= 13 || y < 7 || y >= 13;
                if is_border {
                    rgb.put_pixel(x, y, Rgb([10, 10, 10]));
                }
            }
        }
        DynamicImage::ImageRgb8(rgb)
    }

    #[test]
    fn flood_fill_preserves_enclosed_matching_color() {
        let img = make_ring_image();
        let opts = ClassicCvOptions {
            mode: ClassicCvMode::FloodFill,
            target_color: None,
            tolerance: 15.0,
            softness: 0.0,
            erode_px: 0,
        };
        let mask = remove_background_classic(&img, &opts);
        assert_eq!(mask.get_pixel(0, 0)[0], 0);
        assert_eq!(mask.get_pixel(5, 5)[0], 255);
        assert_eq!(mask.get_pixel(10, 10)[0], 255);
    }

    #[test]
    fn chroma_key_removes_enclosed_matching_color() {
        let img = make_ring_image();
        let opts = ClassicCvOptions {
            mode: ClassicCvMode::ChromaKey,
            target_color: Some("#FFFFFF".to_string()),
            tolerance: 15.0,
            softness: 0.0,
            erode_px: 0,
        };
        let mask = remove_background_classic(&img, &opts);
        assert_eq!(mask.get_pixel(0, 0)[0], 0);
        assert_eq!(mask.get_pixel(5, 5)[0], 255);
        assert_eq!(mask.get_pixel(10, 10)[0], 0);
    }

    #[test]
    fn softness_produces_intermediate_alpha() {
        let mut rgb = RgbImage::from_pixel(10, 10, Rgb([0, 255, 0]));
        rgb.put_pixel(5, 5, Rgb([255, 0, 0]));
        rgb.put_pixel(4, 5, Rgb([60, 200, 40]));
        let opts = ClassicCvOptions {
            mode: ClassicCvMode::ChromaKey,
            target_color: Some("#00FF00".to_string()),
            tolerance: 10.0,
            softness: 60.0,
            erode_px: 0,
        };
        let mask = remove_background_classic(&DynamicImage::ImageRgb8(rgb), &opts);
        assert_eq!(mask.get_pixel(0, 0)[0], 0);
        assert_eq!(mask.get_pixel(5, 5)[0], 255);
        let mid = mask.get_pixel(4, 5)[0];
        assert!(mid > 0 && mid < 255, "expected intermediate alpha, got {mid}");
    }

    #[test]
    fn erode_mask_trims_outer_pixel_ring() {
        let mut mask = GrayImage::from_pixel(10, 10, Luma([0]));
        for y in 2..8 {
            for x in 2..8 {
                mask.put_pixel(x, y, Luma([255]));
            }
        }
        let eroded = erode_mask(&mask, 1);
        // Outer edge of the 6x6 block becomes 0
        assert_eq!(eroded.get_pixel(2, 5)[0], 0);
        assert_eq!(eroded.get_pixel(7, 5)[0], 0);
        // Interior stays 255
        assert_eq!(eroded.get_pixel(5, 5)[0], 255);
    }
}

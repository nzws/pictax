//! Cheap image signals computed from the thumbnail: a perceptual hash for grouping and a
//! sharpness score for recommending a pick.

use image::imageops::{self, FilterType};
use image::{GrayImage, Luma};

/// 64-bit difference hash: each bit says whether a pixel of a 9x8 grayscale downscale is
/// brighter than its right neighbour. Near-identical framings differ in few bits.
#[must_use]
pub fn dhash(gray: &GrayImage) -> u64 {
    let small = imageops::resize(gray, 9, 8, FilterType::Triangle);
    let mut hash = 0u64;
    for y in 0..8 {
        for x in 0..8 {
            let Luma([left]) = *small.get_pixel(x, y);
            let Luma([right]) = *small.get_pixel(x + 1, y);
            hash = (hash << 1) | u64::from(left > right);
        }
    }
    hash
}

#[must_use]
pub const fn hamming(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}

#[must_use]
pub fn dhash_to_hex(hash: u64) -> String {
    format!("{hash:016x}")
}

#[must_use]
pub fn dhash_from_hex(text: &str) -> Option<u64> {
    u64::from_str_radix(text, 16).ok()
}

/// ln(1 + variance) of a crisp photo thumbnail tops out around 8; dividing by it maps the
/// usual range onto 0..=1.
const LOG_VARIANCE_SCALE: f64 = 8.0;

/// Variance of the 4-neighbour Laplacian, log-scaled to roughly 0..=1. Blurry or flat
/// images score low. Only meaningful for comparing shots of similar content.
#[must_use]
pub fn sharpness(gray: &GrayImage) -> f64 {
    let (width, height) = gray.dimensions();
    if width < 3 || height < 3 {
        return 0.0;
    }
    let at = |x: u32, y: u32| {
        let Luma([v]) = *gray.get_pixel(x, y);
        f64::from(v)
    };
    let mut sum = 0.0;
    let mut sum_sq = 0.0;
    let mut count = 0u32;
    for y in 1..height - 1 {
        for x in 1..width - 1 {
            let lap = 4.0f64.mul_add(
                -at(x, y),
                at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1),
            );
            sum += lap;
            sum_sq = lap.mul_add(lap, sum_sq);
            count += 1;
        }
    }
    let n = f64::from(count);
    let mean = sum / n;
    let mean_of_squares = sum_sq / n;
    let variance = mean.mul_add(-mean, mean_of_squares).max(0.0);
    (variance.ln_1p() / LOG_VARIANCE_SCALE).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::RgbImage;

    fn scene(width: u32, height: u32, shift: u32, flip: bool) -> GrayImage {
        let rgb = RgbImage::from_fn(width, height, |x, y| {
            let x = if flip { width - 1 - x } else { x };
            let v = u8::try_from(((x + shift) * 255 / width + y * 40 / height) % 256).unwrap();
            let block = if (x / 40 + y / 40).is_multiple_of(2) {
                30
            } else {
                0
            };
            image::Rgb([v.saturating_add(block), v, v])
        });
        imageops::grayscale(&rgb)
    }

    #[test]
    fn similar_frames_hash_close_and_different_frames_hash_far() {
        let base = dhash(&scene(320, 240, 0, false));
        let nudged = dhash(&scene(320, 240, 4, false));
        let mirrored = dhash(&scene(320, 240, 0, true));
        assert!(
            hamming(base, nudged) <= 6,
            "similar: {}",
            hamming(base, nudged)
        );
        assert!(
            hamming(base, mirrored) >= 32,
            "different: {}",
            hamming(base, mirrored)
        );
    }

    #[test]
    fn hex_round_trips() {
        let hash = 0x00f0_1234_abcd_0001;
        let hex = dhash_to_hex(hash);
        assert_eq!(hex.len(), 16);
        assert_eq!(dhash_from_hex(&hex), Some(hash));
    }

    #[test]
    fn blur_lowers_sharpness() {
        let sharp = scene(256, 256, 0, false);
        let blurred = imageops::blur(&sharp, 4.0);
        let flat = GrayImage::from_pixel(64, 64, Luma([128]));
        let (s, b) = (sharpness(&sharp), sharpness(&blurred));
        assert!(s > b, "sharp {s} should beat blurred {b}");
        assert!((0.0..=1.0).contains(&s));
        assert!(sharpness(&flat) < 0.01);
    }
}

//! Decoding source photos into upright RGB pixels. Formats the `image` crate cannot read
//! (HEIC, camera RAW) go through macOS `sips`, which uses the system `ImageIO` codecs.

use std::path::Path;
use std::process::Command;

use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage};

use crate::error::{AppError, AppResult};
use crate::library::PhotoFormat;

const RAW_EXTENSIONS: &[&str] = &[
    "arw", "cr2", "cr3", "nef", "nrw", "orf", "raf", "rw2", "dng", "pef", "srw", "x3f", "3fr",
    "iiq",
];

#[must_use]
pub fn format_from_path(path: &Path) -> PhotoFormat {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    match ext.as_str() {
        "jpg" | "jpeg" => PhotoFormat::Jpeg,
        "heic" | "heif" | "hif" => PhotoFormat::Heic,
        "png" => PhotoFormat::Png,
        "tif" | "tiff" => PhotoFormat::Tiff,
        e if RAW_EXTENSIONS.contains(&e) => PhotoFormat::Raw,
        _ => PhotoFormat::Unknown,
    }
}

/// Decodes `path` with EXIF orientation applied. When `max_edge` is set, the result is
/// downscaled so its longer side is at most that many pixels (never upscaled).
pub fn decode_upright(path: &Path, max_edge: Option<u32>) -> AppResult<RgbImage> {
    let image = match format_from_path(path) {
        PhotoFormat::Jpeg | PhotoFormat::Png | PhotoFormat::Tiff => decode_native(path)?,
        PhotoFormat::Heic | PhotoFormat::Raw => decode_with_sips(path, max_edge)?,
        PhotoFormat::Unknown => {
            return Err(AppError::Invalid(format!(
                "unsupported format: {}",
                path.display()
            )));
        }
    };
    let image = match max_edge {
        Some(edge) if image.width().max(image.height()) > edge => {
            image.resize(edge, edge, image::imageops::FilterType::Triangle)
        }
        _ => image,
    };
    Ok(image.into_rgb8())
}

fn decode_native(path: &Path) -> AppResult<DynamicImage> {
    let mut decoder = ImageReader::open(path)?
        .with_guessed_format()?
        .into_decoder()?;
    let orientation = decoder.orientation()?;
    let mut image = DynamicImage::from_decoder(decoder)?;
    image.apply_orientation(orientation);
    Ok(image)
}

/// Converts to a temporary JPEG with `sips` and decodes that. sips keeps the orientation
/// tag, so `decode_native` still rotates the result upright.
fn decode_with_sips(path: &Path, max_edge: Option<u32>) -> AppResult<DynamicImage> {
    let dir = tempfile::tempdir()?;
    let out = dir.path().join("decoded.jpg");
    let mut cmd = Command::new("/usr/bin/sips");
    cmd.args(["-s", "format", "jpeg", "-s", "formatOptions", "best"]);
    if let Some(edge) = max_edge {
        cmd.args(["--resampleHeightWidthMax", &edge.to_string()]);
    }
    let output = cmd.arg(path).arg("--out").arg(&out).output()?;
    if output.status.success() && out.exists() {
        decode_native(&out)
    } else {
        Err(AppError::Invalid(format!(
            "sips could not decode {}: {}",
            path.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_formats_case_insensitively() {
        assert_eq!(format_from_path(Path::new("a/B.JPG")), PhotoFormat::Jpeg);
        assert_eq!(format_from_path(Path::new("x.HEIC")), PhotoFormat::Heic);
        assert_eq!(format_from_path(Path::new("x.arw")), PhotoFormat::Raw);
        assert_eq!(format_from_path(Path::new("x.txt")), PhotoFormat::Unknown);
        assert_eq!(format_from_path(Path::new("noext")), PhotoFormat::Unknown);
    }

    #[test]
    fn decodes_and_downscales_jpeg() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.jpg");
        RgbImage::from_pixel(400, 200, image::Rgb([10, 20, 30]))
            .save(&path)
            .unwrap();
        let img = decode_upright(&path, Some(100)).unwrap();
        assert_eq!((img.width(), img.height()), (100, 50));
    }

    #[test]
    fn decodes_heic_via_sips() {
        let dir = tempfile::tempdir().unwrap();
        let jpg = dir.path().join("src.jpg");
        let heic = dir.path().join("src.heic");
        RgbImage::from_pixel(300, 200, image::Rgb([200, 100, 50]))
            .save(&jpg)
            .unwrap();
        let status = Command::new("/usr/bin/sips")
            .args(["-s", "format", "heic"])
            .arg(&jpg)
            .arg("--out")
            .arg(&heic)
            .output()
            .unwrap();
        assert!(status.status.success());
        let img = decode_upright(&heic, None).unwrap();
        assert_eq!((img.width(), img.height()), (300, 200));
    }
}

//! Cached JPEG proxies of source photos. Files are named by content fingerprint, so a
//! cached file is valid for as long as it exists.

use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use image::RgbImage;
use image::codecs::jpeg::JpegEncoder;

use crate::error::AppResult;
use crate::imaging::decode_upright;

pub const THUMB_EDGE: u32 = 512;
const THUMB_QUALITY: u8 = 80;
const PREVIEW_EDGE: u32 = 2048;
const PREVIEW_QUALITY: u8 = 90;

#[must_use]
pub fn thumb_path(thumbs_dir: &Path, fingerprint: &str) -> PathBuf {
    thumbs_dir.join(format!("{fingerprint}.jpg"))
}

#[must_use]
pub fn preview_path(previews_dir: &Path, fingerprint: &str) -> PathBuf {
    previews_dir.join(format!("{fingerprint}-{PREVIEW_EDGE}.jpg"))
}

/// Writes through a temporary file in the same directory and renames it into place, so
/// readers never see a half-written JPEG.
pub fn write_jpeg_atomic(image: &RgbImage, dest: &Path, quality: u8) -> AppResult<()> {
    let dir = dest.parent().unwrap_or_else(|| Path::new("."));
    let tmp = tempfile::NamedTempFile::new_in(dir)?;
    let mut out = BufWriter::new(tmp.as_file());
    JpegEncoder::new_with_quality(&mut out, quality).encode_image(image)?;
    out.flush()?;
    drop(out);
    tmp.persist(dest).map_err(|err| err.error)?;
    Ok(())
}

pub fn write_thumb(image: &RgbImage, thumbs_dir: &Path, fingerprint: &str) -> AppResult<()> {
    write_jpeg_atomic(image, &thumb_path(thumbs_dir, fingerprint), THUMB_QUALITY)
}

/// Deletes the thumbnail and preview cached for `fingerprint`. Best effort: a file that
/// is already gone or cannot be deleted is only logged.
pub fn remove_cached(thumbs_dir: &Path, previews_dir: &Path, fingerprint: &str) {
    for path in [
        thumb_path(thumbs_dir, fingerprint),
        preview_path(previews_dir, fingerprint),
    ] {
        match std::fs::remove_file(&path) {
            Err(err) if err.kind() != std::io::ErrorKind::NotFound => {
                tracing::warn!(%err, path = %path.display(), "cannot delete cached proxy");
            }
            _ => {}
        }
    }
}

/// Returns the cached display proxy, decoding the source on first request.
pub fn ensure_preview(previews_dir: &Path, source: &Path, fingerprint: &str) -> AppResult<PathBuf> {
    let dest = preview_path(previews_dir, fingerprint);
    if !dest.exists() {
        let image = decode_upright(source, Some(PREVIEW_EDGE))?;
        write_jpeg_atomic(&image, &dest, PREVIEW_QUALITY)?;
    }
    Ok(dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_is_generated_once_and_bounded() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("big.jpg");
        RgbImage::from_pixel(3000, 1000, image::Rgb([1, 2, 3]))
            .save(&source)
            .unwrap();
        let before = std::fs::read(&source).unwrap();

        let first = ensure_preview(dir.path(), &source, "fp").unwrap();
        let (w, h) = image::image_dimensions(&first).unwrap();
        assert_eq!((w, h), (2048, 683));
        let modified = std::fs::metadata(&first).unwrap().modified().unwrap();

        let second = ensure_preview(dir.path(), &source, "fp").unwrap();
        assert_eq!(first, second);
        assert_eq!(
            std::fs::metadata(&second).unwrap().modified().unwrap(),
            modified
        );
        assert_eq!(std::fs::read(&source).unwrap(), before, "source untouched");
    }
}

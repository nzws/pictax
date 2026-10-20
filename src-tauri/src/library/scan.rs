//! Walking a library folder and identifying files without decoding them.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use walkdir::{DirEntry, WalkDir};

use crate::imaging::format_from_path;
use crate::library::PhotoFormat;

/// Image extensions we recognise but cannot decode. They are recorded as `unsupported` so
/// the UI can say so, instead of vanishing like non-image files.
const UNSUPPORTED_IMAGE_EXTENSIONS: &[&str] = &["gif", "webp", "bmp", "avif", "jxl", "psd"];

const FINGERPRINT_PREFIX_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundFile {
    pub path: PathBuf,
    pub size: i64,
    pub mtime_ms: i64,
    /// `PhotoFormat::Unknown` marks an image we recognise but cannot import.
    pub format: PhotoFormat,
}

/// Recursively lists image files under `root`, sorted by path. Hidden files and folders
/// are skipped, and so are files that are not images at all.
pub fn discover(root: &Path) -> Vec<FoundFile> {
    let mut found: Vec<FoundFile> = WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| entry.depth() == 0 || !is_hidden(entry))
        .filter_map(|entry| {
            entry
                .inspect_err(|err| tracing::warn!(%err, "skipping unreadable entry"))
                .ok()
        })
        .filter(|entry| entry.file_type().is_file())
        .filter_map(|entry| {
            let format = classify(entry.path())?;
            let meta = entry.metadata().ok()?;
            Some(FoundFile {
                path: entry.into_path(),
                size: i64::try_from(meta.len()).ok()?,
                mtime_ms: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .and_then(|d| i64::try_from(d.as_millis()).ok())
                    .unwrap_or(0),
                format,
            })
        })
        .collect();
    found.sort_by(|a, b| a.path.cmp(&b.path));
    found
}

fn is_hidden(entry: &DirEntry) -> bool {
    entry
        .file_name()
        .to_str()
        .is_some_and(|n| n.starts_with('.'))
}

fn classify(path: &Path) -> Option<PhotoFormat> {
    match format_from_path(path) {
        PhotoFormat::Unknown => {
            let ext = path.extension()?.to_str()?.to_ascii_lowercase();
            UNSUPPORTED_IMAGE_EXTENSIONS
                .contains(&ext.as_str())
                .then_some(PhotoFormat::Unknown)
        }
        format => Some(format),
    }
}

/// Cheap identity for a file's content: blake3 over its size and first 64 KiB. Names the
/// cached thumbnail and preview, so an edited file never reuses a stale one.
pub fn fingerprint(path: &Path, size: i64) -> std::io::Result<String> {
    let mut hasher = blake3::Hasher::new();
    hasher.update(&size.to_le_bytes());
    let mut prefix = Vec::new();
    File::open(path)?
        .take(FINGERPRINT_PREFIX_BYTES)
        .read_to_end(&mut prefix)?;
    hasher.update(&prefix);
    Ok(hasher.finalize().to_hex().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"x").unwrap();
    }

    #[test]
    fn finds_nested_images_and_skips_hidden_and_non_images() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for name in [
            "a.jpg",
            "day1/b.HEIC",
            "day1/deep/c.arw",
            "day1/anim.gif",
            ".hidden.jpg",
            ".cache/d.jpg",
            "day1/notes.txt",
            "clip.mov",
        ] {
            touch(&root.join(name));
        }

        let found: Vec<(String, PhotoFormat)> = discover(root)
            .into_iter()
            .map(|f| {
                let rel = f
                    .path
                    .strip_prefix(root)
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                (rel, f.format)
            })
            .collect();

        assert_eq!(
            found,
            vec![
                ("a.jpg".to_owned(), PhotoFormat::Jpeg),
                ("day1/anim.gif".to_owned(), PhotoFormat::Unknown),
                ("day1/b.HEIC".to_owned(), PhotoFormat::Heic),
                ("day1/deep/c.arw".to_owned(), PhotoFormat::Raw),
            ]
        );
    }

    #[test]
    fn fingerprint_tracks_content_and_size() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a");
        let b = dir.path().join("b");
        std::fs::write(&a, b"hello").unwrap();
        std::fs::write(&b, b"hello").unwrap();
        assert_eq!(fingerprint(&a, 5).unwrap(), fingerprint(&b, 5).unwrap());
        std::fs::write(&b, b"world").unwrap();
        assert_ne!(fingerprint(&a, 5).unwrap(), fingerprint(&b, 5).unwrap());
        assert_ne!(fingerprint(&a, 5).unwrap(), fingerprint(&a, 6).unwrap());
    }
}

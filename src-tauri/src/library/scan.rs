//! Walking a library folder and identifying files without decoding them.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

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

/// What one walk of a root saw.
#[derive(Debug, Default)]
pub struct Scan {
    /// Image files, sorted by path.
    pub files: Vec<FoundFile>,
    /// Folders or entries that could not be read in full; files under them may exist
    /// without appearing in `files`.
    pub unreadable: Vec<PathBuf>,
}

impl Scan {
    /// Whether a file absent from `files` is known to be gone, rather than hidden behind
    /// something the walk could not read.
    pub fn confirms_absent(&self, path: &Path) -> bool {
        !self.unreadable.iter().any(|dir| path.starts_with(dir))
    }
}

/// Recursively lists image files under `root`. Hidden files and folders are skipped, and
/// so are files that are not images and symlinks. Fails only when `root` itself cannot be
/// listed, as when its drive is unplugged.
pub fn discover(root: &Path) -> std::io::Result<Scan> {
    let mut scan = Scan::default();
    let mut dirs = vec![root.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if dir == root => return Err(err),
            Err(err) => {
                tracing::warn!(%err, dir = %dir.display(), "cannot list folder");
                scan.unreadable.push(dir);
                continue;
            }
        };
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(err) => {
                    tracing::warn!(%err, dir = %dir.display(), "cannot list folder entry");
                    scan.unreadable.push(dir.clone());
                    continue;
                }
            };
            if entry
                .file_name()
                .to_str()
                .is_some_and(|n| n.starts_with('.'))
            {
                continue;
            }
            let path = entry.path();
            match entry.file_type() {
                Ok(kind) if kind.is_dir() => dirs.push(path),
                Ok(kind) if kind.is_file() => {
                    let Some(format) = classify(&path) else {
                        continue;
                    };
                    match entry.metadata() {
                        Ok(meta) => scan.files.push(found_file(path, &meta, format)),
                        Err(err) => {
                            tracing::warn!(%err, path = %path.display(), "cannot stat file");
                            scan.unreadable.push(path);
                        }
                    }
                }
                Ok(_) => {}
                Err(err) => {
                    tracing::warn!(%err, path = %path.display(), "cannot stat entry");
                    scan.unreadable.push(path);
                }
            }
        }
    }
    scan.files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(scan)
}

fn found_file(path: PathBuf, meta: &std::fs::Metadata, format: PhotoFormat) -> FoundFile {
    FoundFile {
        path,
        size: i64::try_from(meta.len()).unwrap_or(i64::MAX),
        mtime_ms: meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .and_then(|d| i64::try_from(d.as_millis()).ok())
            .unwrap_or(0),
        format,
    }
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
            .unwrap()
            .files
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

//! Exports a source photo through its recipe into an Instagram-ready JPEG.

use std::io::Write as _;
use std::path::Path;

use image::codecs::jpeg::JpegEncoder;
use image::metadata::Orientation;
use image::{ImageDecoder, ImageReader, RgbImage};

use super::color::ColorLut;
use super::geometry::{
    SourceMapping, crop_pixel_size, effective_crop, frame_size, straighten_scale,
};
use super::{Aspect, CropRect, EditRecipe};
use crate::error::{AppError, AppResult};
use crate::imaging;
use crate::library::PhotoFormat;

/// Instagram's accepted output widths in pixels.
pub const OUTPUT_WIDTHS: std::ops::RangeInclusive<u32> = 320..=1440;
/// Instagram rejects images above 8 MB.
/// Bounds on the output width/height ratio, so a degenerate crop can never ask for a
/// gigapixel buffer. Instagram itself only accepts 0.8..=1.91.
const MIN_OUTPUT_RATIO: f64 = 0.2;
const MAX_OUTPUT_RATIO: f64 = 5.0;

pub const MAX_JPEG_BYTES: usize = 8_000_000;
const QUALITY_STEP: u8 = 5;

#[derive(Debug, Clone)]
pub struct RenderOptions {
    /// Output width in pixels; the height follows from the crop's aspect ratio.
    pub output_width: u32,
}

/// Renders `source` through `recipe` in one inverse-mapping pass (see `geometry`). With a
/// `target`, the crop is narrowed to that aspect first.
pub fn render(
    source: &Path,
    recipe: &EditRecipe,
    target: Option<Aspect>,
    opts: &RenderOptions,
) -> AppResult<RgbImage> {
    check_width(opts.output_width)?;
    let max_edge = upright_dimensions(source).and_then(|(w, h)| {
        let crop = effective_crop(recipe, w, h, target);
        decode_edge(w, h, recipe, crop, opts.output_width)
    });
    let src = imaging::decode_upright(source, max_edge)?;
    render_image(&src, recipe, target, opts.output_width)
}

fn render_image(
    src: &RgbImage,
    recipe: &EditRecipe,
    target: Option<Aspect>,
    output_width: u32,
) -> AppResult<RgbImage> {
    let (w, h) = src.dimensions();
    let crop = effective_crop(recipe, w, h, target);
    let ratio = target.map_or_else(
        || {
            let (cw, ch) = crop_pixel_size(w, h, recipe);
            cw / ch
        },
        Aspect::ratio,
    );
    if !(MIN_OUTPUT_RATIO..=MAX_OUTPUT_RATIO).contains(&ratio) {
        return Err(AppError::Invalid(format!(
            "crop aspect ratio {ratio:.3} is outside {MIN_OUTPUT_RATIO}..={MAX_OUTPUT_RATIO}"
        )));
    }
    let output_height = round_to_u32(f64::from(output_width) / ratio).max(1);
    let mapping = SourceMapping::new(w, h, recipe, crop, output_width, output_height);
    let mut out = RgbImage::from_fn(output_width, output_height, |x, y| {
        let (sx, sy) = mapping.source_point(f64::from(x) + 0.5, f64::from(y) + 0.5);
        image::Rgb(sample_bilinear(src, sx, sy))
    });
    ColorLut::new(&recipe.adjustments).apply_image(&mut out);
    Ok(out)
}

/// The long edge to decode at so the crop still has about two source pixels per output
/// pixel, or `None` when that needs the full resolution.
fn decode_edge(
    w: u32,
    h: u32,
    recipe: &EditRecipe,
    crop: CropRect,
    output_width: u32,
) -> Option<u32> {
    let (fw, fh) = frame_size(w, h, recipe.quarter_turns);
    let s = straighten_scale(fw, fh, recipe.straighten_deg);
    let crop_source_px = crop.width * fw / s;
    let scale = 2.0 * f64::from(output_width) / crop_source_px;
    (scale < 1.0).then(|| round_to_u32((f64::from(w.max(h)) * scale).ceil()))
}

/// Upright size from the file header without decoding pixels. Only for formats the
/// `image` crate decodes itself; others are decoded at full size.
fn upright_dimensions(path: &Path) -> Option<(u32, u32)> {
    if !matches!(
        imaging::format_from_path(path),
        PhotoFormat::Jpeg | PhotoFormat::Png | PhotoFormat::Tiff
    ) {
        return None;
    }
    let mut decoder = ImageReader::open(path)
        .ok()?
        .with_guessed_format()
        .ok()?
        .into_decoder()
        .ok()?;
    let (w, h) = decoder.dimensions();
    let turned = matches!(
        decoder.orientation().ok()?,
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    );
    Some(if turned { (h, w) } else { (w, h) })
}

/// Bilinear sample at a continuous source point, clamping to the edge pixels.
fn sample_bilinear(img: &RgbImage, point_x: f64, point_y: f64) -> [u8; 3] {
    let (width, height) = img.dimensions();
    let (left, top) = ((point_x - 0.5).floor(), (point_y - 0.5).floor());
    let (frac_x, frac_y) = (point_x - 0.5 - left, point_y - 0.5 - top);
    let (x0, x1) = (clamp_index(left, width), clamp_index(left + 1.0, width));
    let (y0, y1) = (clamp_index(top, height), clamp_index(top + 1.0, height));
    let [p00, p10, p01, p11] =
        [(x0, y0), (x1, y0), (x0, y1), (x1, y1)].map(|(px, py)| img.get_pixel(px, py).0);
    std::array::from_fn(|channel| {
        let value = |p: [u8; 3]| p.get(channel).copied().map_or(0.0, f64::from);
        let upper = (value(p10) - value(p00)).mul_add(frac_x, value(p00));
        let lower = (value(p11) - value(p01)).mul_add(frac_x, value(p01));
        let mixed = (lower - upper).mul_add(frac_y, upper);
        u8::try_from(round_to_u32(mixed.clamp(0.0, 255.0))).unwrap_or(u8::MAX)
    })
}

fn clamp_index(v: f64, len: u32) -> u32 {
    round_to_u32(v.clamp(0.0, f64::from(len.saturating_sub(1))))
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::as_conversions,
    reason = "callers pass finite values clamped to the u32 range"
)]
const fn round_to_u32(v: f64) -> u32 {
    v.round() as u32
}

fn check_width(width: u32) -> AppResult<()> {
    if OUTPUT_WIDTHS.contains(&width) {
        Ok(())
    } else {
        Err(AppError::Invalid(format!(
            "output width {width} is outside {OUTPUT_WIDTHS:?}"
        )))
    }
}

/// Writes `img` as a baseline JPEG with no metadata (so no EXIF or GPS leaves the app).
/// Quality steps down by 5 until the file fits Instagram's 8 MB limit. The file appears
/// atomically: it is written next to `out` and renamed into place.
pub fn write_jpeg(img: &RgbImage, quality: u8, out: &Path) -> AppResult<()> {
    check_width(img.width())?;
    let bytes = encode_within(img, quality, MAX_JPEG_BYTES)?;
    let dir = out
        .parent()
        .ok_or_else(|| AppError::Invalid(format!("no parent directory: {}", out.display())))?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&bytes)?;
    tmp.as_file().sync_all()?;
    tmp.persist(out).map_err(|e| AppError::Io(e.error))?;
    Ok(())
}

fn encode_within(img: &RgbImage, quality: u8, max_bytes: usize) -> AppResult<Vec<u8>> {
    if !(1..=100).contains(&quality) {
        return Err(AppError::Invalid(format!(
            "jpeg quality {quality} is outside 1..=100"
        )));
    }
    let mut q = quality;
    loop {
        let mut buf = Vec::new();
        JpegEncoder::new_with_quality(&mut buf, q).encode_image(img)?;
        if buf.len() <= max_bytes {
            return Ok(buf);
        }
        if q <= QUALITY_STEP {
            return Err(AppError::Invalid(format!(
                "jpeg is {} bytes even at quality {q}",
                buf.len()
            )));
        }
        q -= QUALITY_STEP;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::edit::{Adjustments, CropAspect};

    const RED: [u8; 3] = [220, 30, 30];
    const GREEN: [u8; 3] = [30, 200, 40];
    const BLUE: [u8; 3] = [20, 40, 210];
    const WHITE: [u8; 3] = [250, 250, 250];

    /// 1200 x 800 with red, green / blue, white quadrants.
    fn quadrants(dir: &Path) -> std::path::PathBuf {
        let img = RgbImage::from_fn(1200, 800, |x, y| {
            image::Rgb(match (x < 600, y < 400) {
                (true, true) => RED,
                (false, true) => GREEN,
                (true, false) => BLUE,
                (false, false) => WHITE,
            })
        });
        let path = dir.join("quadrants.png");
        img.save(&path).unwrap();
        path
    }

    fn near(a: [u8; 3], b: [u8; 3], tol: u8) -> bool {
        a.iter().zip(b).all(|(&x, y)| x.abs_diff(y) <= tol)
    }

    fn at(img: &RgbImage, fx: f64, fy: f64) -> [u8; 3] {
        let x = round_to_u32(f64::from(img.width()) * fx);
        let y = round_to_u32(f64::from(img.height()) * fy);
        img.get_pixel(x, y).0
    }

    fn opts(output_width: u32) -> RenderOptions {
        RenderOptions { output_width }
    }

    #[test]
    fn quarter_turn_rotates_quadrants_clockwise() {
        let dir = tempfile::tempdir().unwrap();
        let src = quadrants(dir.path());
        let recipe = EditRecipe {
            quarter_turns: 1,
            ..EditRecipe::default()
        };
        let out = render(&src, &recipe, None, &opts(400)).unwrap();
        assert_eq!(out.dimensions(), (400, 600));
        assert!(near(at(&out, 0.25, 0.25), BLUE, 1));
        assert!(near(at(&out, 0.75, 0.25), RED, 1));
        assert!(near(at(&out, 0.25, 0.75), WHITE, 1));
        assert!(near(at(&out, 0.75, 0.75), GREEN, 1));
    }

    #[test]
    fn crop_selects_one_quadrant() {
        let dir = tempfile::tempdir().unwrap();
        let src = quadrants(dir.path());
        let recipe = EditRecipe {
            crop: CropRect {
                x: 0.5,
                y: 0.5,
                width: 0.5,
                height: 0.5,
            },
            ..EditRecipe::default()
        };
        let out = render(&src, &recipe, None, &opts(600)).unwrap();
        assert_eq!(out.dimensions(), (600, 400));
        assert!(out.pixels().all(|p| near(p.0, WHITE, 1)));
    }

    #[test]
    fn portrait_target_renders_1080_by_1350() {
        let dir = tempfile::tempdir().unwrap();
        let src = quadrants(dir.path());
        let out = render(
            &src,
            &EditRecipe::default(),
            Some(Aspect::Portrait),
            &opts(1080),
        )
        .unwrap();
        assert_eq!(out.dimensions(), (1080, 1350));
    }

    #[test]
    fn straighten_leaves_no_empty_corners() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("flat.png");
        RgbImage::from_pixel(600, 400, image::Rgb(GREEN))
            .save(&path)
            .unwrap();
        let recipe = EditRecipe {
            straighten_deg: 17.0,
            ..EditRecipe::default()
        };
        let out = render(&path, &recipe, None, &opts(600)).unwrap();
        assert!(out.pixels().all(|p| near(p.0, GREEN, 1)));
    }

    #[test]
    fn neutral_recipe_preserves_colour() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("gradient.png");
        let src = RgbImage::from_fn(512, 256, |x, y| {
            let v = |n: u32| u8::try_from(n % 256).unwrap();
            image::Rgb([v(x), v(y), v(x + y)])
        });
        src.save(&path).unwrap();
        let out = render(&path, &EditRecipe::default(), None, &opts(512)).unwrap();
        assert_eq!(out.dimensions(), src.dimensions());
        assert!(
            out.pixels()
                .zip(src.pixels())
                .all(|(a, b)| near(a.0, b.0, 1))
        );
    }

    #[test]
    fn adjustments_are_applied() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("grey.png");
        RgbImage::from_pixel(400, 400, image::Rgb([128, 128, 128]))
            .save(&path)
            .unwrap();
        let recipe = EditRecipe {
            adjustments: Adjustments {
                exposure: 1.0,
                ..Adjustments::NEUTRAL
            },
            ..EditRecipe::default()
        };
        let out = render(&path, &recipe, None, &opts(400)).unwrap();
        let want = ColorLut::new(&recipe.adjustments).apply([128, 128, 128]);
        assert!(out.pixels().all(|p| p.0 == want));
        assert!(want.iter().all(|&c| c > 128));
    }

    #[test]
    fn rejects_widths_instagram_refuses() {
        let dir = tempfile::tempdir().unwrap();
        let src = quadrants(dir.path());
        assert!(matches!(
            render(&src, &EditRecipe::default(), None, &opts(319)),
            Err(AppError::Invalid(_))
        ));
        assert!(matches!(
            write_jpeg(&RgbImage::new(1441, 10), 90, &dir.path().join("x.jpg")),
            Err(AppError::Invalid(_))
        ));
    }

    #[test]
    fn rejects_degenerate_crop_ratio_instead_of_allocating() {
        let dir = tempfile::tempdir().unwrap();
        let src = quadrants(dir.path());
        let recipe = EditRecipe {
            aspect: CropAspect::Free,
            crop: CropRect {
                x: 0.0,
                y: 0.0,
                width: 0.05,
                height: 1.0,
            },
            ..EditRecipe::default()
        };
        assert!(matches!(
            render(&src, &recipe, None, &opts(1080)),
            Err(AppError::Invalid(_))
        ));
    }

    #[test]
    fn large_downscale_decodes_at_reduced_size_and_keeps_layout() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.jpg");
        RgbImage::from_fn(4000, 3000, |x, _| {
            image::Rgb(if x < 2000 { RED } else { BLUE })
        })
        .save(&path)
        .unwrap();
        let recipe = EditRecipe::default();
        assert!(decode_edge(4000, 3000, &recipe, CropRect::FULL, 400).is_some());
        let out = render(&path, &recipe, None, &opts(400)).unwrap();
        assert_eq!(out.dimensions(), (400, 300));
        assert!(near(at(&out, 0.25, 0.5), RED, 6));
        assert!(near(at(&out, 0.75, 0.5), BLUE, 6));
    }

    fn noise(w: u32, h: u32) -> RgbImage {
        let mut state = 0x2545_f491_u32;
        RgbImage::from_fn(w, h, |_, _| {
            let mut next = || {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                state.to_le_bytes()[0]
            };
            image::Rgb([next(), next(), next()])
        })
    }

    #[test]
    fn write_jpeg_is_atomic_metadata_free_and_replaces_existing() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("out.jpg");
        std::fs::write(&out, b"stale").unwrap();
        let img = RgbImage::from_pixel(400, 300, image::Rgb(RED));
        write_jpeg(&img, 90, &out).unwrap();
        write_jpeg(&img, 90, &out).unwrap();
        let entries: Vec<_> = std::fs::read_dir(dir.path()).unwrap().collect();
        assert_eq!(entries.len(), 1, "temp file left behind");
        let bytes = std::fs::read(&out).unwrap();
        assert!(!bytes.windows(4).any(|w| w == b"Exif"));
        let decoded = image::load_from_memory(&bytes).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (400, 300));
    }

    #[test]
    fn write_jpeg_fits_the_size_limit() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("noise.jpg");
        write_jpeg(&noise(1440, 1800), 100, &out).unwrap();
        assert!(std::fs::metadata(&out).unwrap().len() <= 8_000_000);
    }

    #[test]
    fn quality_steps_down_until_it_fits() {
        let img = noise(400, 400);
        let full = encode_within(&img, 100, usize::MAX).unwrap().len();
        let fitted = encode_within(&img, 100, full - 1).unwrap();
        assert!(fitted.len() < full);
        assert!(matches!(
            encode_within(&img, 100, 10),
            Err(AppError::Invalid(_))
        ));
    }
}

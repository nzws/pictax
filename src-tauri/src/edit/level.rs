//! Automatic levelling: estimates how far a photo's horizon and verticals lean, as the
//! `straighten_deg` that makes them level (see `geometry` for the sign convention).
//!
//! Every strong, straight edge votes for its orientation. Votes are folded modulo 90°, so a
//! line leaning by θ counts as θ whether it runs across the frame or up it, and kept in two
//! families: lines that run across (horizon, roofs, table edges) and lines that run up (walls,
//! poles). A family has a say when enough of its vote sits within a degree of its peak. When
//! both families have a say they must agree, which turns away the scenes where the strongest
//! lines are not level in the world: a city grid seen from above, a corridor's converging
//! roof lines. When neither has a say (foliage, clouds, food on a plate) there is no line to
//! level by, and the estimate is `None`.

use image::{GrayImage, RgbImage, imageops};

/// Long edge the estimate runs at. Horizons and building edges survive this easily, and it
/// keeps the work to about half a million pixels whatever the source size.
const MAX_EDGE: u32 = 1024;
/// Largest tilt considered. Beyond this the strongest lines are usually diagonals, not a
/// leaning horizon.
const SEARCH_DEG: f64 = 20.0;
const BIN_DEG: f64 = 0.05;
const BINS: usize = 1800;
/// Gaussian smoothing of the vote before its peak is picked, in bins (0.4°).
const SMOOTH_SIGMA_BINS: f64 = 8.0;
/// Gradient energy, in 8-bit levels per pixel, below which a pixel is shading, not an edge.
const STRONG_EDGE: f32 = 12.0;
/// Width of the window that settles the peak; see `refine_mode`.
const MODE_SIGMA_DEG: f64 = 0.75;
const MODE_ITERATIONS: usize = 30;
/// A family's confidence is the share of its vote within this many degrees of its mode.
const PEAK_WINDOW_DEG: f64 = 1.0;
/// Minimum confidence for a family to have a say about a level-ish line. A uniform spread of
/// orientations puts 2/90 ≈ 2.2% of the vote within ±1°; leaves and noise measure 2.3–2.7%.
const MIN_CONFIDENCE: f64 = 0.08;
/// The confidence a tilt needs grows by `(tilt / PRIOR_DEG)²` times `MIN_CONFIDENCE`. A hand
/// rarely leans the camera 10°, while a street receding at 10° is common, so a large lean
/// needs more lines behind it: 2.6x at 10°, 7.3x at 20°.
const PRIOR_DEG: f64 = 8.0;
/// A family needs this share of all edge energy to have a say, so a lone pole cannot
/// overrule a horizon.
const MIN_FAMILY_SHARE: f64 = 0.15;
/// How far the two families may disagree and still level the photo together.
const AGREE_DEG: f64 = 1.0;
/// Minimum strong-edge pixels as a share of the image, so a near-blank frame never levels.
const MIN_EDGE_FRACTION: f64 = 0.002;

/// A suggested straighten angle and how much of the image's edge energy agrees with it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TiltEstimate {
    /// The `straighten_deg` that levels the image, within ±20°.
    pub degrees: f64,
    /// Share of the deciding edge energy within ±1° of the estimate, 0..=1.
    pub confidence: f64,
}

/// Estimates the straighten angle that levels `image`, or `None` when no dominant line
/// stands out. The answer is the same for the image turned by any multiple of 90°: a quarter
/// turn swaps the two families but keeps their lean.
#[must_use]
pub fn estimate_tilt(image: &RgbImage) -> Option<TiltEstimate> {
    let gray = downscaled_luma(image);
    let votes = orientation_votes(&gray);
    let pixels = f64::from(gray.width()) * f64::from(gray.height());
    if f64::from(votes.edge_pixels) < MIN_EDGE_FRACTION * pixels {
        return None;
    }
    let total = votes.across.iter().chain(&votes.upright).sum::<f64>();
    let say = |family: &[f64]| {
        let energy: f64 = family.iter().sum();
        let reading = read(family, peak_bin(&smooth(family))?)?;
        (energy >= MIN_FAMILY_SHARE * total
            && reading.confidence >= required_confidence(reading.tilt))
        .then_some(reading)
    };
    let tilt = match (say(&votes.across), say(&votes.upright)) {
        (Some(one), None) | (None, Some(one)) => one,
        (Some(a), Some(b)) if (a.tilt - b.tilt).abs() <= AGREE_DEG => {
            let both: Vec<f64> = votes
                .across
                .iter()
                .zip(&votes.upright)
                .map(|(a, b)| a + b)
                .collect();
            read(&both, bin_of(f64::midpoint(a.tilt, b.tilt)))?
        }
        // No line to level by, or the two families lean different ways.
        _ => return None,
    };
    Some(TiltEstimate {
        degrees: -tilt.tilt,
        confidence: tilt.confidence,
    })
}

fn required_confidence(tilt: f64) -> f64 {
    MIN_CONFIDENCE * (tilt / PRIOR_DEG).mul_add(tilt / PRIOR_DEG, 1.0)
}

/// The mode of one vote near a start bin, and its share of that vote.
#[derive(Debug, Clone, Copy)]
struct Reading {
    /// Clockwise lean on screen, in degrees.
    tilt: f64,
    confidence: f64,
}

fn read(votes: &[f64], start: usize) -> Option<Reading> {
    let total: f64 = votes.iter().sum();
    let tilt = refine_mode(votes, start);
    (total > 0.0 && tilt.abs() <= SEARCH_DEG).then(|| Reading {
        tilt,
        confidence: window_sum(votes, bin_of(tilt), PEAK_WINDOW_DEG) / total,
    })
}

fn downscaled_luma(image: &RgbImage) -> GrayImage {
    let gray = imageops::grayscale(image);
    let (w, h) = gray.dimensions();
    let long = w.max(h);
    if long <= MAX_EDGE {
        return gray;
    }
    let scale = f64::from(MAX_EDGE) / f64::from(long);
    let size = |v: u32| round_to_u32(f64::from(v) * scale).max(1);
    imageops::resize(&gray, size(w), size(h), imageops::FilterType::Triangle)
}

/// A float image, row-major.
struct Plane {
    width: usize,
    data: Vec<f32>,
}

impl Plane {
    fn rows(&self) -> std::slice::ChunksExact<'_, f32> {
        self.data.chunks_exact(self.width.max(1))
    }

    /// Row `y`, with rows past either border repeating the edge row.
    fn row(&self, y: isize) -> &[f32] {
        let last = self.rows().len().saturating_sub(1);
        let y = usize::try_from(y).unwrap_or(0).min(last);
        self.rows().nth(y).unwrap_or_default()
    }

    /// Binomial [1 4 6 4 1] / 16 blur along both axes (σ = 1 px), clamping at the borders.
    fn blurred(&self) -> Self {
        let mut across = Vec::with_capacity(self.data.len());
        for row in self.rows() {
            let first = row.first().copied().unwrap_or(0.0);
            let last = row.last().copied().unwrap_or(0.0);
            let padded: Vec<f32> = [first, first]
                .into_iter()
                .chain(row.iter().copied())
                .chain([last, last])
                .collect();
            across.extend(padded.windows(5).map(|w| match w {
                &[far_left, left, centre, right, far_right] => {
                    binomial([far_left, left, centre, right, far_right])
                }
                _ => 0.0,
            }));
        }
        let across = Self {
            width: self.width,
            data: across,
        };
        let mut data = Vec::with_capacity(self.data.len());
        for y in 0..isize::try_from(across.rows().len()).unwrap_or(0) {
            let [above2, above, here, below, below2] = [-2, -1, 0, 1, 2].map(|o| across.row(y + o));
            data.extend(
                above2
                    .iter()
                    .zip(above)
                    .zip(here)
                    .zip(below)
                    .zip(below2)
                    .map(|((((&t2, &t1), &c), &b1), &b2)| binomial([t2, t1, c, b1, b2])),
            );
        }
        Self {
            width: self.width,
            data,
        }
    }
}

/// The [1 4 6 4 1] / 16 kernel over five neighbours in a line.
fn binomial([far_before, before, centre, after, far_after]: [f32; 5]) -> f32 {
    6.0f32.mul_add(
        centre,
        4.0f32.mul_add(before + after, far_before + far_after),
    ) / 16.0
}

/// Scharr gradients (x, y) of a 3 x 3 neighbourhood given as its three rows, in levels per
/// pixel.
fn scharr(top: &[f32], mid: &[f32], bottom: &[f32]) -> (f32, f32) {
    match (top, mid, bottom) {
        (&[nw, n, ne], &[west, _, east], &[sw, s, se]) => (
            10.0f32.mul_add(east - west, 3.0 * (ne + se - nw - sw)) / 32.0,
            10.0f32.mul_add(s - n, 3.0 * (sw + se - nw - ne)) / 32.0,
        ),
        _ => (0.0, 0.0),
    }
}

/// Folded orientation votes, by family.
struct Votes {
    /// Lines running across the frame.
    across: Vec<f64>,
    /// Lines running up the frame.
    upright: Vec<f64>,
    edge_pixels: u32,
}

/// Each pixel's orientation comes from the structure tensor: Scharr gradients of the blurred
/// luma, their products averaged over a few pixels (σ ≈ 1.7). Averaging cancels grain that
/// would swing a single gradient by degrees. The vote is weighted by `(λ1 − λ2) · c³`, where
/// `c = (λ1 − λ2) / (λ1 + λ2)` is how consistently the gradient points one way, so the long
/// straight edges of a horizon or a wall outvote leaves, clouds and grain, whose edges turn
/// every few pixels.
fn orientation_votes(gray: &GrayImage) -> Votes {
    let (w, h) = gray.dimensions();
    let (width, height) = (to_usize(w), to_usize(h));
    let luma = Plane {
        width,
        data: gray.pixels().map(|p| f32::from(p.0[0])).collect(),
    }
    .blurred();
    let mut tensor = [0, 1, 2].map(|_| Vec::with_capacity(width * height));
    for y in 0..isize::try_from(height).unwrap_or(0) {
        let [top, mid, bottom] = [-1, 0, 1].map(|o| luma.row(y + o));
        let mut push = |(gx, gy): (f32, f32)| {
            for (plane, value) in tensor.iter_mut().zip([gx * gx, gx * gy, gy * gy]) {
                plane.push(value);
            }
        };
        push((0.0, 0.0));
        for ((t, m), b) in top.windows(3).zip(mid.windows(3)).zip(bottom.windows(3)) {
            push(scharr(t, m, b));
        }
        if width > 1 {
            push((0.0, 0.0));
        }
    }
    let tensor = tensor.map(|data| Plane { width, data });
    let [jxx, jxy, jyy] = tensor.map(|plane| plane.blurred().blurred().blurred());
    let strong = STRONG_EDGE * STRONG_EDGE;
    let mut votes = Votes {
        across: vec![0.0; BINS],
        upright: vec![0.0; BINS],
        edge_pixels: 0,
    };
    for ((&xx, &xy), &yy) in jxx.data.iter().zip(&jxy.data).zip(&jyy.data) {
        let trace = xx + yy;
        let spread = (xx - yy).hypot(2.0 * xy);
        if f32::midpoint(trace, spread) < strong {
            continue;
        }
        votes.edge_pixels += 1;
        // Direction of the dominant gradient, in (-90°, 90°]. A line across the frame has a
        // gradient pointing up or down.
        let gradient = 0.5 * f64::from(2.0 * xy).atan2(f64::from(xx - yy)).to_degrees();
        let family = if gradient.abs() > 45.0 {
            &mut votes.across
        } else {
            &mut votes.upright
        };
        if let Some(bin) = family.get_mut(bin_of(fold(gradient))) {
            *bin += f64::from(spread * (spread / trace).powi(3));
        }
    }
    votes
}

/// An angle modulo 90°, in [-45°, 45°]: the lean of a line whichever way it runs.
fn fold(deg: f64) -> f64 {
    90.0f64.mul_add(-(deg / 90.0).round(), deg)
}

/// Bin of a folded angle in [-45°, 45°]; 45° wraps to -45°, the same orientation.
fn bin_of(folded_deg: f64) -> usize {
    floor_to_usize((folded_deg + 45.0) / BIN_DEG) % BINS
}

fn bin_centre_deg(bin: usize) -> f64 {
    (usize_to_f64(bin) + 0.5).mul_add(BIN_DEG, -45.0)
}

/// Offsets of the bins within `half_width_deg` of a bin, as signed bin steps.
fn window(half_width_deg: f64) -> std::ops::RangeInclusive<i64> {
    let reach = i64::try_from(floor_to_usize(half_width_deg / BIN_DEG)).unwrap_or(0);
    -reach..=reach
}

/// The bin `offset` steps from `bin`, wrapping around the folded range.
fn wrapped(bin: usize, offset: i64) -> usize {
    let len = i64::try_from(BINS).unwrap_or(1);
    let index = (i64::try_from(bin).unwrap_or(0) + offset).rem_euclid(len);
    usize::try_from(index).unwrap_or(0)
}

/// Circular Gaussian smoothing, so a peak split across neighbouring bins reads as one.
fn smooth(votes: &[f64]) -> Vec<f64> {
    let kernel: Vec<(i64, f64)> = window(3.0 * SMOOTH_SIGMA_BINS * BIN_DEG)
        .map(|o| {
            let t = i64_to_f64(o) / SMOOTH_SIGMA_BINS;
            (o, (-0.5 * t * t).exp())
        })
        .collect();
    (0..votes.len())
        .map(|bin| {
            kernel
                .iter()
                .map(|&(o, k)| k * votes.get(wrapped(bin, o)).copied().unwrap_or(0.0))
                .sum()
        })
        .collect()
}

/// The highest smoothed bin whose centre lies within the search range.
fn peak_bin(smoothed: &[f64]) -> Option<usize> {
    smoothed
        .iter()
        .enumerate()
        .filter(|&(bin, &v)| v > 0.0 && bin_centre_deg(bin).abs() <= SEARCH_DEG)
        .max_by(|a, b| a.1.total_cmp(b.1))
        .map(|(bin, _)| bin)
}

fn window_sum(votes: &[f64], centre: usize, half_width_deg: f64) -> f64 {
    window(half_width_deg)
        .map(|o| votes.get(wrapped(centre, o)).copied().unwrap_or(0.0))
        .sum()
}

/// The mode of the vote near `start`, by mean shift with a Gaussian window of
/// `MODE_SIGMA_DEG`. Per-pixel orientations scatter by a degree or more around a real line,
/// so the mode of that spread is far steadier than its tallest bin.
fn refine_mode(votes: &[f64], start: usize) -> f64 {
    let mut mode = bin_centre_deg(start);
    for _ in 0..MODE_ITERATIONS {
        let centre = bin_of(fold(mode));
        let (weighted, weight) =
            window(3.0 * MODE_SIGMA_DEG).fold((0.0, 0.0), |(sum, total), o| {
                let angle = i64_to_f64(o).mul_add(BIN_DEG, bin_centre_deg(centre));
                let t = (angle - mode) / MODE_SIGMA_DEG;
                let v =
                    votes.get(wrapped(centre, o)).copied().unwrap_or(0.0) * (-0.5 * t * t).exp();
                (angle.mul_add(v, sum), total + v)
            });
        if weight <= 0.0 {
            break;
        }
        let next = weighted / weight;
        let settled = (next - mode).abs() < BIN_DEG / 100.0;
        mode = next;
        if settled {
            break;
        }
    }
    mode
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::as_conversions,
    reason = "callers pass finite, non-negative values far below u32::MAX"
)]
const fn round_to_u32(v: f64) -> u32 {
    v.round() as u32
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::as_conversions,
    reason = "callers pass finite, non-negative values far below usize::MAX"
)]
const fn floor_to_usize(v: f64) -> usize {
    v.floor() as usize
}

fn to_usize(v: u32) -> usize {
    usize::try_from(v).unwrap_or(usize::MAX)
}

#[allow(
    clippy::cast_precision_loss,
    clippy::as_conversions,
    reason = "bin indices are below 2^52"
)]
const fn usize_to_f64(v: usize) -> f64 {
    v as f64
}

#[allow(
    clippy::cast_precision_loss,
    clippy::as_conversions,
    reason = "bin offsets are below 2^52"
)]
const fn i64_to_f64(v: i64) -> f64 {
    v as f64
}

/// Synthetic photos with known tilts, for this module's tests and the command's.
#[cfg(test)]
pub mod scenes {
    use image::{Rgb, RgbImage};

    use super::round_to_u32;

    pub const W: u32 = 720;
    pub const H: u32 = 480;
    /// Sensor grain, ±levels: about twice what a phone photo shows at 1024 px.
    pub const GRAIN: f64 = 8.0;

    /// Deterministic xorshift noise.
    pub struct Noise(pub u32);

    impl Noise {
        /// Uniform in -1..=1.
        pub fn next(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 17;
            self.0 ^= self.0 << 5;
            (f64::from(self.0) / f64::from(u32::MAX)).mul_add(2.0, -1.0)
        }

        /// Uniform in 0..=1.
        pub fn unit(&mut self) -> f64 {
            f64::midpoint(self.next(), 1.0)
        }
    }

    /// Coverage of a soft edge at signed distance `d` pixels, like a lens's slight blur.
    pub fn step(d: f64) -> f64 {
        0.5f64.mul_add((d / 0.6).tanh(), 0.5)
    }

    pub fn mix(under: [f64; 3], over: [f64; 3], coverage: f64) -> [f64; 3] {
        std::array::from_fn(|i| (over[i] - under[i]).mul_add(coverage, under[i]))
    }

    pub fn sky(y: f64, horizon: f64) -> [f64; 3] {
        let t = ((y + 400.0) / (horizon + 400.0)).clamp(0.0, 1.0);
        [
            100.0f64.mul_add(t, 110.0),
            65.0f64.mul_add(t, 160.0),
            20.0f64.mul_add(t, 225.0),
        ]
    }

    /// World coordinates have the origin at the image centre and y down. A sky gradient over
    /// textured ground, with buildings standing on the horizon: both line families.
    pub fn street(x: f64, y: f64) -> [f64; 3] {
        const HORIZON: f64 = 80.0;
        const BUILDINGS: [(f64, f64, f64, f64); 5] = [
            (-420.0, -300.0, -150.0, 150.0),
            (-260.0, -120.0, -60.0, 120.0),
            (-40.0, 60.0, -210.0, 175.0),
            (140.0, 230.0, -110.0, 95.0),
            (300.0, 470.0, -180.0, 140.0),
        ];
        let mut colour = sky(y, HORIZON);
        for (left, right, top, grey) in BUILDINGS {
            let cover = step(x - left) * step(right - x) * step(y - top);
            colour = mix(colour, [grey, grey, grey + 8.0], cover);
        }
        let texture = 12.0 * (x * 0.031).sin() * (y * 0.047).cos();
        let ground = [70.0 + texture, 92.0 + texture, 48.0 + texture];
        mix(colour, ground, step(y - HORIZON))
    }

    /// A sea horizon over rippled water with nothing upright: one family only.
    pub fn seascape(x: f64, y: f64) -> [f64; 3] {
        const HORIZON: f64 = -40.0;
        let ripple = 10.0 * x.mul_add(0.11, (y * 0.37).sin() * 2.0).sin() * (y * 0.23).sin();
        let water = [40.0 + ripple, 90.0 + ripple, 130.0 + ripple];
        mix(sky(y, HORIZON), water, step(y - HORIZON))
    }

    /// Renders `scene` turned clockwise on screen by `deg`, independently of the export
    /// pipeline, with ±`GRAIN` sensor noise.
    pub fn draw(scene: fn(f64, f64) -> [f64; 3], deg: f64) -> RgbImage {
        let (sin, cos) = deg.to_radians().sin_cos();
        let mut rng = Noise(0x9e37_79b9);
        RgbImage::from_fn(W, H, |px, py| {
            let dx = f64::from(px) + 0.5 - f64::from(W) / 2.0;
            let dy = f64::from(py) + 0.5 - f64::from(H) / 2.0;
            // The world point that lands on this pixel after a clockwise turn.
            let colour = scene(dx.mul_add(cos, dy * sin), (-dx).mul_add(sin, dy * cos));
            let grain = GRAIN * rng.next();
            Rgb(colour.map(|v| to_u8(v + grain)))
        })
    }

    pub fn to_u8(v: f64) -> u8 {
        u8::try_from(round_to_u32(v.clamp(0.0, 255.0))).unwrap()
    }
}

#[cfg(test)]
mod tests {
    use image::Rgb;

    use super::scenes::*;
    use super::*;
    use crate::edit::EditRecipe;
    use crate::edit::render::{RenderOptions, render};

    /// Required accuracy of every synthetic estimate.
    const TOLERANCE_DEG: f64 = 0.3;

    fn assert_levels(scene: fn(f64, f64) -> [f64; 3], name: &str) {
        // −12° to +12° in 1.5° steps, 0° included.
        for deg in (-8..=8).map(|i| f64::from(i) * 1.5) {
            let estimate = estimate_tilt(&draw(scene, deg))
                .unwrap_or_else(|| panic!("{name} turned {deg}°: no estimate"));
            let error = estimate.degrees + deg;
            assert!(
                error.abs() <= TOLERANCE_DEG,
                "{name} turned {deg}°: suggested {:.3}°, off by {error:.3}°",
                estimate.degrees
            );
        }
    }

    #[test]
    fn levels_a_street_turned_by_up_to_twelve_degrees() {
        assert_levels(street, "street");
    }

    #[test]
    fn levels_a_bare_sea_horizon() {
        assert_levels(seascape, "seascape");
    }

    /// Soft discs of random size and shade, drawn within their bounding boxes: edges in
    /// every direction.
    fn discs(count: usize, radius: (f64, f64)) -> RgbImage {
        let mut rng = Noise(0x1234_5678);
        let mut canvas = vec![[120.0, 130.0, 110.0]; to_usize(W * H)];
        for _ in 0..count {
            let (cx, cy) = (rng.unit() * f64::from(W), rng.unit() * f64::from(H));
            let r = rng.unit().mul_add(radius.1 - radius.0, radius.0);
            let shade = rng.unit().mul_add(200.0, 30.0);
            let colour = [shade * 0.8, shade, shade * 0.7];
            let reach = r + 3.0;
            let span = |c: f64, len: u32| {
                round_to_u32((c - reach).max(0.0))..round_to_u32((c + reach).min(f64::from(len)))
            };
            for y in span(cy, H) {
                for x in span(cx, W) {
                    let d = r - (f64::from(x) + 0.5 - cx).hypot(f64::from(y) + 0.5 - cy);
                    let px = &mut canvas[to_usize(y * W + x)];
                    *px = mix(*px, colour, step(d));
                }
            }
        }
        RgbImage::from_fn(W, H, |x, y| Rgb(canvas[to_usize(y * W + x)].map(to_u8)))
    }

    #[test]
    fn finds_nothing_to_level_without_straight_lines() {
        let mut rng = Noise(7);
        let noise = RgbImage::from_fn(W, H, |_, _| {
            Rgb([0; 3].map(|_: u8| to_u8(rng.unit() * 255.0)))
        });
        let gradient = RgbImage::from_fn(W, H, |x, y| {
            let v = f64::from(x).mul_add(0.08, f64::from(y) * 0.2) + 40.0;
            Rgb([v, v * 0.9, v * 1.1].map(to_u8))
        });
        let flat = RgbImage::from_pixel(W, H, Rgb([90, 120, 200]));
        for (name, image) in [
            ("noise", noise),
            ("gradient", gradient),
            ("flat", flat),
            ("pebbles", discs(400, (8.0, 60.0))),
            ("leaves", discs(3000, (2.0, 9.0))),
        ] {
            assert_eq!(estimate_tilt(&image), None, "{name}");
        }
    }

    #[test]
    fn a_tilt_beyond_twenty_degrees_is_not_levelled() {
        assert_eq!(estimate_tilt(&draw(seascape, 30.0)), None);
    }

    fn render_with(source: &std::path::Path, recipe: &EditRecipe) -> RgbImage {
        render(source, recipe, None, &RenderOptions { output_width: W }).unwrap()
    }

    #[test]
    fn undoes_a_clockwise_straighten_from_the_export_pipeline() {
        let dir = tempfile::tempdir().unwrap();
        let level = dir.path().join("level.png");
        draw(street, 0.0).save(&level).unwrap();
        for turn in [-5.0, 5.0] {
            let turned = render_with(
                &level,
                &EditRecipe {
                    straighten_deg: turn,
                    ..EditRecipe::default()
                },
            );
            let estimate = estimate_tilt(&turned).unwrap();
            assert!(
                (estimate.degrees + turn).abs() <= TOLERANCE_DEG,
                "straightened {turn}°, suggested {:.3}°",
                estimate.degrees
            );
        }
    }

    #[test]
    fn the_suggestion_levels_the_photo_after_any_quarter_turn() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("tilted.png");
        let tilted = draw(street, 4.0);
        tilted.save(&source).unwrap();
        let suggestion = estimate_tilt(&tilted).unwrap().degrees;
        let sideways = estimate_tilt(&imageops::rotate90(&tilted)).unwrap().degrees;
        assert!(
            (sideways - suggestion).abs() < 0.05,
            "{sideways} vs {suggestion}"
        );
        for quarter_turns in 0..4 {
            let levelled = render_with(
                &source,
                &EditRecipe {
                    quarter_turns,
                    straighten_deg: suggestion,
                    ..EditRecipe::default()
                },
            );
            let residual = estimate_tilt(&levelled).unwrap().degrees;
            assert!(
                residual.abs() <= TOLERANCE_DEG,
                "{quarter_turns} quarter turns: {residual:.3}° still to level"
            );
        }
    }
}

/// Real-photo check, run by hand: `LEVEL_PROBE=<file listing photo paths, one per line>
/// LEVEL_PROBE_OUT=<dir> cargo test --release --lib level::probe -- --ignored --nocapture`.
/// For each photo it times the estimate on a 2048 px proxy like the one the command reads,
/// turns the photo by known angles through the export pipeline and estimates again, and
/// writes the photo before and after levelling to the output dir.
#[cfg(test)]
mod probe {
    use std::io::Write as _;
    use std::path::{Path, PathBuf};
    use std::time::{Duration, Instant};

    use super::estimate_tilt;
    use crate::edit::EditRecipe;
    use crate::edit::render::{RenderOptions, render, write_jpeg};
    use crate::imaging::decode_upright;

    const RUNS: usize = 7;
    const TURNS: [f64; 5] = [-8.0, -4.0, 0.0, 4.0, 8.0];

    #[test]
    #[ignore = "reads the photos listed in LEVEL_PROBE"]
    fn real_photos() {
        let list = std::fs::read_to_string(std::env::var("LEVEL_PROBE").unwrap()).unwrap();
        let out = PathBuf::from(std::env::var("LEVEL_PROBE_OUT").unwrap());
        let opts = RenderOptions { output_width: 1080 };
        let mut log = std::io::stderr().lock();
        for (i, line) in list.lines().filter(|l| !l.is_empty()).enumerate() {
            let path = Path::new(line);
            let proxy = decode_upright(path, Some(2048)).unwrap();
            let mut times: Vec<Duration> = Vec::new();
            let mut estimate = None;
            for _ in 0..RUNS {
                let start = Instant::now();
                estimate = estimate_tilt(&proxy);
                times.push(start.elapsed());
            }
            times.sort();
            let turned: Vec<String> = TURNS
                .iter()
                .map(|&deg| {
                    let recipe = EditRecipe {
                        straighten_deg: deg,
                        ..EditRecipe::default()
                    };
                    let found = estimate_tilt(&render(path, &recipe, None, &opts).unwrap())
                        .map_or_else(
                            || "none".into(),
                            |e| format!("{:+.2}@{:.3}", e.degrees + deg, e.confidence),
                        );
                    format!("{deg:+}:{found}")
                })
                .collect();
            writeln!(
                log,
                "{i}\t{}x{}\t{estimate:?}\tmedian {:?} range {:?}..{:?}\tturned by θ, suggestion + θ: {}",
                proxy.width(),
                proxy.height(),
                times[RUNS / 2],
                times[0],
                times[RUNS - 1],
                turned.join(" "),
            )
            .unwrap();
            if let Some(e) = estimate {
                let level = EditRecipe {
                    straighten_deg: e.degrees,
                    ..EditRecipe::default()
                };
                for (name, recipe) in [("before", EditRecipe::default()), ("after", level)] {
                    let img = render(path, &recipe, None, &opts).unwrap();
                    write_jpeg(&img, 85, &out.join(format!("{i}-{name}.jpg"))).unwrap();
                }
            }
        }
    }
}

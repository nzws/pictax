//! Geometry of an edit recipe. The TypeScript editor must reproduce this exactly so the
//! preview and the exported JPEG frame the same pixels.
//!
//! Coordinates are continuous pixel coordinates with the origin at the top-left corner and
//! y pointing down. Pixel (i, j) covers [i, i+1) x [j, j+1) and is sampled at its centre.
//!
//! Given an upright source of W x H pixels (EXIF orientation already applied):
//!
//! 1. Quarter turns. The source is rotated `quarter_turns` x 90° clockwise. The result is
//!    the *frame*, W' x H' = W x H for 0 or 2 turns and H x W for 1 or 3 turns.
//! 2. Straighten. Inside the frame, the turned image is rotated by θ = `straighten_deg`
//!    about the frame centre (positive θ is clockwise on screen, as in CSS `rotate()`) and
//!    scaled about that centre by
//!    `s = max((W' cos|θ| + H' sin|θ|) / W', (W' sin|θ| + H' cos|θ|) / H')`,
//!    the smallest factor at which the rotated image covers the whole frame, so no empty
//!    corner is ever visible. s = 1 at θ = 0. The frame keeps its size W' x H'; the corners
//!    of the scaled image fall outside it. In CSS terms: a W' x H' image inside an
//!    `overflow: hidden` W' x H' box with `transform: rotate(θdeg) scale(s)` and the default
//!    centre origin.
//! 3. Crop. `crop` is a rectangle in normalized frame coordinates, from frame point
//!    (x·W', y·H') to ((x + width)·W', (y + height)·H'). Its pixel size is
//!    (width·W', height·H') and its aspect ratio is width·W' / (height·H').
//!
//! Export maps every output pixel back to the source in one pass. Output point (u, v) in an
//! OW x OH image becomes the frame point `f = ((x + u/OW·width)·W', (y + v/OH·height)·H')`.
//! Undoing the straighten with `d = f − (W'/2, H'/2)` gives the turned-image point
//! `t = ((d.x cosθ + d.y sinθ) / s + W'/2, (−d.x sinθ + d.y cosθ) / s + H'/2)`.
//! Undoing the quarter turns gives the source point
//! `0: (t.x, t.y)`, `1: (t.y, W' − t.x)`, `2: (W' − t.x, H' − t.y)`, `3: (H' − t.y, t.x)`,
//! which is sampled bilinearly.

use super::{Aspect, CropAspect, CropRect, EditRecipe};

/// Size of the frame (step 1) for an upright `src_w` x `src_h` source.
#[must_use]
pub fn frame_size(src_w: u32, src_h: u32, quarter_turns: u8) -> (f64, f64) {
    let (w, h) = (f64::from(src_w), f64::from(src_h));
    if quarter_turns.is_multiple_of(2) {
        (w, h)
    } else {
        (h, w)
    }
}

/// The straighten cover scale `s` (step 2) for a frame of `frame_w` x `frame_h`.
#[must_use]
pub fn straighten_scale(frame_w: f64, frame_h: f64, straighten_deg: f64) -> f64 {
    let (sin, cos) = straighten_deg.abs().to_radians().sin_cos();
    f64::max(
        frame_w.mul_add(cos, frame_h * sin) / frame_w,
        frame_w.mul_add(sin, frame_h * cos) / frame_h,
    )
}

/// Pixel size of the recipe's crop, in frame pixels (step 3).
#[must_use]
pub fn crop_pixel_size(src_w: u32, src_h: u32, recipe: &EditRecipe) -> (f64, f64) {
    let (fw, fh) = frame_size(src_w, src_h, recipe.quarter_turns);
    (recipe.crop.width * fw, recipe.crop.height * fh)
}

/// The crop to export with. Without a target, or when the recipe crop already has the
/// target ratio, this is the recipe crop. Otherwise the crop shrinks to the largest
/// rectangle of the target ratio centred inside the recipe crop.
#[must_use]
pub fn effective_crop(
    recipe: &EditRecipe,
    src_w: u32,
    src_h: u32,
    target: Option<Aspect>,
) -> CropRect {
    let Some(aspect) = target else {
        return recipe.crop;
    };
    let (fw, fh) = frame_size(src_w, src_h, recipe.quarter_turns);
    fit_ratio(recipe.crop, fw, fh, aspect.ratio())
}

/// The crop the editor starts from when the user picks an aspect: the largest centred
/// rectangle of that ratio in the frame, or the whole frame for `Original` and `Free`.
#[must_use]
pub fn default_crop_for_aspect(
    src_w: u32,
    src_h: u32,
    quarter_turns: u8,
    aspect: CropAspect,
) -> CropRect {
    match aspect {
        CropAspect::Original | CropAspect::Free => CropRect::FULL,
        CropAspect::Fixed(a) => {
            let (fw, fh) = frame_size(src_w, src_h, quarter_turns);
            fit_ratio(CropRect::FULL, fw, fh, a.ratio())
        }
    }
}

const RATIO_TOLERANCE: f64 = 1e-9;

fn fit_ratio(crop: CropRect, frame_w: f64, frame_h: f64, ratio: f64) -> CropRect {
    let (cw, ch) = (crop.width * frame_w, crop.height * frame_h);
    let current = cw / ch;
    if (current - ratio).abs() <= RATIO_TOLERANCE * ratio {
        crop
    } else if current > ratio {
        let width = ch * ratio / frame_w;
        CropRect {
            x: crop.x + (crop.width - width) / 2.0,
            width,
            ..crop
        }
    } else {
        let height = cw / ratio / frame_h;
        CropRect {
            y: crop.y + (crop.height - height) / 2.0,
            height,
            ..crop
        }
    }
}

/// The output-to-source mapping described in the module docs, with every per-image
/// constant precomputed.
#[derive(Debug, Clone, Copy)]
pub struct SourceMapping {
    frame_w: f64,
    frame_h: f64,
    crop: CropRect,
    out_w: f64,
    out_h: f64,
    cos_over_s: f64,
    sin_over_s: f64,
    quarter_turns: u8,
}

impl SourceMapping {
    #[must_use]
    pub fn new(
        src_w: u32,
        src_h: u32,
        recipe: &EditRecipe,
        crop: CropRect,
        out_w: u32,
        out_h: u32,
    ) -> Self {
        let (frame_w, frame_h) = frame_size(src_w, src_h, recipe.quarter_turns);
        let s = straighten_scale(frame_w, frame_h, recipe.straighten_deg);
        let (sin, cos) = recipe.straighten_deg.to_radians().sin_cos();
        Self {
            frame_w,
            frame_h,
            crop,
            out_w: f64::from(out_w),
            out_h: f64::from(out_h),
            cos_over_s: cos / s,
            sin_over_s: sin / s,
            quarter_turns: recipe.quarter_turns,
        }
    }

    /// Source point for the output point (u, v); pixel centres are at `i + 0.5`.
    #[must_use]
    pub fn source_point(&self, u: f64, v: f64) -> (f64, f64) {
        let c = self.crop;
        let fx = (u / self.out_w).mul_add(c.width, c.x) * self.frame_w;
        let fy = (v / self.out_h).mul_add(c.height, c.y) * self.frame_h;
        let (dx, dy) = (fx - self.frame_w / 2.0, fy - self.frame_h / 2.0);
        let tx = dx.mul_add(self.cos_over_s, dy * self.sin_over_s) + self.frame_w / 2.0;
        let ty = (-dx).mul_add(self.sin_over_s, dy * self.cos_over_s) + self.frame_h / 2.0;
        match self.quarter_turns % 4 {
            0 => (tx, ty),
            1 => (ty, self.frame_w - tx),
            2 => (self.frame_w - tx, self.frame_h - ty),
            _ => (self.frame_h - ty, tx),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    fn rect_close(a: CropRect, b: CropRect) -> bool {
        close(a.x, b.x) && close(a.y, b.y) && close(a.width, b.width) && close(a.height, b.height)
    }

    fn recipe(quarter_turns: u8, straighten_deg: f64, crop: CropRect) -> EditRecipe {
        EditRecipe {
            quarter_turns,
            straighten_deg,
            crop,
            ..EditRecipe::default()
        }
    }

    #[test]
    fn odd_quarter_turns_swap_dimensions() {
        assert_eq!(frame_size(600, 400, 0), (600.0, 400.0));
        assert_eq!(frame_size(600, 400, 1), (400.0, 600.0));
        assert_eq!(frame_size(600, 400, 2), (600.0, 400.0));
        assert_eq!(frame_size(600, 400, 3), (400.0, 600.0));
    }

    #[test]
    fn straighten_scale_is_one_without_rotation() {
        assert!(close(straighten_scale(600.0, 400.0, 0.0), 1.0));
    }

    #[test]
    fn straighten_scale_is_symmetric_and_grows_with_angle() {
        let s5 = straighten_scale(600.0, 400.0, 5.0);
        let s10 = straighten_scale(600.0, 400.0, 10.0);
        assert!(close(s5, straighten_scale(600.0, 400.0, -5.0)));
        assert!(1.0 < s5 && s5 < s10);
    }

    #[test]
    fn straighten_scale_of_square_at_45_degrees_is_root_two() {
        assert!(close(straighten_scale(100.0, 100.0, 45.0), 2f64.sqrt()));
    }

    #[test]
    fn straightened_image_covers_every_frame_corner() {
        let (w, h) = (600.0, 400.0);
        for deg in [-45.0, -12.5, -1.0, 3.0, 30.0, 45.0] {
            let r = recipe(0, deg, CropRect::FULL);
            let m = SourceMapping::new(600, 400, &r, CropRect::FULL, 600, 400);
            for (u, v) in [(0.0, 0.0), (w, 0.0), (0.0, h), (w, h)] {
                let (sx, sy) = m.source_point(u, v);
                assert!(
                    (-1e-6..=w + 1e-6).contains(&sx) && (-1e-6..=h + 1e-6).contains(&sy),
                    "corner ({u}, {v}) at {deg}° maps outside the source: ({sx}, {sy})"
                );
            }
        }
    }

    #[test]
    fn full_crop_is_the_frame_size_at_any_straighten() {
        assert_eq!(
            crop_pixel_size(600, 400, &recipe(0, 12.0, CropRect::FULL)),
            (600.0, 400.0)
        );
        assert_eq!(
            crop_pixel_size(600, 400, &recipe(1, -7.0, CropRect::FULL)),
            (400.0, 600.0)
        );
    }

    #[test]
    fn effective_crop_without_target_is_the_recipe_crop() {
        let crop = CropRect {
            x: 0.1,
            y: 0.2,
            width: 0.3,
            height: 0.4,
        };
        assert_eq!(effective_crop(&recipe(0, 0.0, crop), 600, 400, None), crop);
    }

    #[test]
    fn effective_crop_has_each_target_ratio_and_stays_centred_inside() {
        for q in 0..4 {
            for aspect in [Aspect::Portrait, Aspect::Square, Aspect::Landscape] {
                let crop = CropRect {
                    x: 0.1,
                    y: 0.05,
                    width: 0.8,
                    height: 0.9,
                };
                let r = recipe(q, 0.0, crop);
                let out = effective_crop(&r, 6000, 4000, Some(aspect));
                let (fw, fh) = frame_size(6000, 4000, q);
                assert!(close(out.width * fw / (out.height * fh), aspect.ratio()));
                assert!(close(out.x + out.width / 2.0, crop.x + crop.width / 2.0));
                assert!(close(out.y + out.height / 2.0, crop.y + crop.height / 2.0));
                assert!(out.width <= crop.width + 1e-12 && out.height <= crop.height + 1e-12);
                assert!(close(out.width, crop.width) || close(out.height, crop.height));
            }
        }
    }

    #[test]
    fn effective_crop_keeps_a_crop_that_already_matches() {
        let crop = CropRect {
            x: 0.0,
            y: 0.0,
            width: 0.5,
            height: 0.75,
        };
        let r = recipe(0, 0.0, crop);
        assert_eq!(effective_crop(&r, 600, 400, Some(Aspect::Square)), crop);
    }

    #[test]
    fn default_crop_is_the_largest_centred_rect() {
        let square = default_crop_for_aspect(600, 400, 0, CropAspect::Fixed(Aspect::Square));
        assert!(rect_close(
            square,
            CropRect {
                x: 1.0 / 6.0,
                y: 0.0,
                width: 2.0 / 3.0,
                height: 1.0
            }
        ));
        let portrait = default_crop_for_aspect(600, 400, 1, CropAspect::Fixed(Aspect::Portrait));
        assert!(rect_close(
            portrait,
            CropRect {
                x: 0.0,
                y: (1.0 - 500.0 / 600.0) / 2.0,
                width: 1.0,
                height: 500.0 / 600.0
            }
        ));
        assert_eq!(
            default_crop_for_aspect(600, 400, 0, CropAspect::Original),
            CropRect::FULL
        );
        assert_eq!(
            default_crop_for_aspect(600, 400, 3, CropAspect::Free),
            CropRect::FULL
        );
    }

    #[test]
    fn quarter_turns_map_top_left_output_to_the_rotated_source_corner() {
        // Output top-left after a clockwise turn shows the source's bottom-left, and so on.
        let expected = [(0.0, 0.0), (0.0, 400.0), (600.0, 400.0), (600.0, 0.0)];
        for (q, want) in (0u8..4).zip(expected) {
            let r = recipe(q, 0.0, CropRect::FULL);
            let m = SourceMapping::new(600, 400, &r, CropRect::FULL, 60, 60);
            let got = m.source_point(0.0, 0.0);
            assert!(
                close(got.0, want.0) && close(got.1, want.1),
                "q={q}: {got:?}"
            );
        }
    }

    #[test]
    fn positive_straighten_rotates_clockwise() {
        // A point right of centre in the frame comes from a source point above centre when
        // the image was turned clockwise.
        let r = recipe(0, 30.0, CropRect::FULL);
        let m = SourceMapping::new(400, 400, &r, CropRect::FULL, 400, 400);
        let (_, sy) = m.source_point(300.0, 200.0);
        assert!(sy < 200.0);
    }
}

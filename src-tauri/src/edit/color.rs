//! Per-pixel colour adjustments. `src/lib/color.ts` implements the identical math for the
//! live editor preview; both sides are checked against `tests/fixtures/color-vectors.json`.
//!
//! Pipeline per pixel, all in f64:
//! 1. decode sRGB to linear light
//! 2. exposure: multiply by 2^exposure
//! 3. temperature t = temperature / 100: red *= 1 + 0.2t, blue *= 1 - 0.2t
//! 4. clamp to 0..=1 and encode back to sRGB
//! 5. contrast k = 1 + contrast / 100: v = (v - 0.5) * k + 0.5
//! 6. saturation s = 1 + saturation / 100: v = luma + (v - luma) * s, Rec.709 luma of step 5
//! 7. clamp to 0..=1, scale by 255, round half away from zero

use image::RgbImage;

use super::Adjustments;

const TEMPERATURE_STRENGTH: f64 = 0.2;

fn srgb_to_linear(v: f64) -> f64 {
    if v <= 0.040_45 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

fn linear_to_srgb(v: f64) -> f64 {
    if v <= 0.003_130_8 {
        v * 12.92
    } else {
        1.055f64.mul_add(v.powf(1.0 / 2.4), -0.055)
    }
}

/// Steps 1-5 depend only on the channel value, so they are tabulated once per channel.
#[derive(Debug)]
pub struct ColorLut {
    channel: [[f64; 256]; 3],
    saturation: f64,
    identity: bool,
}

impl ColorLut {
    #[must_use]
    pub fn new(a: &Adjustments) -> Self {
        let gain = a.exposure.exp2();
        let t = a.temperature / 100.0;
        let channel_gain = [
            gain * TEMPERATURE_STRENGTH.mul_add(t, 1.0),
            gain,
            gain * (-TEMPERATURE_STRENGTH).mul_add(t, 1.0),
        ];
        let k = 1.0 + a.contrast / 100.0;
        let mut channel = [[0.0; 256]; 3];
        for (table, g) in channel.iter_mut().zip(channel_gain) {
            for (i, slot) in (0u8..=255).zip(table.iter_mut()) {
                let lin = srgb_to_linear(f64::from(i) / 255.0) * g;
                let v = linear_to_srgb(lin.clamp(0.0, 1.0));
                *slot = (v - 0.5).mul_add(k, 0.5);
            }
        }
        Self {
            channel,
            saturation: 1.0 + a.saturation / 100.0,
            identity: *a == Adjustments::NEUTRAL,
        }
    }

    #[must_use]
    #[allow(
        clippy::indexing_slicing,
        reason = "a u8 index into a 256-entry table is always in bounds"
    )]
    pub fn apply(&self, [r, g, b]: [u8; 3]) -> [u8; 3] {
        let [tr, tg, tb] = &self.channel;
        let rgb = [tr[usize::from(r)], tg[usize::from(g)], tb[usize::from(b)]];
        let luma = 0.0722f64.mul_add(rgb[2], 0.2126f64.mul_add(rgb[0], 0.7152 * rgb[1]));
        rgb.map(|v| to_u8((v - luma).mul_add(self.saturation, luma)))
    }

    pub fn apply_image(&self, image: &mut RgbImage) {
        if self.identity {
            return;
        }
        for pixel in image.pixels_mut() {
            pixel.0 = self.apply(pixel.0);
        }
    }
}

#[allow(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::as_conversions,
    reason = "value is clamped to 0..=255 before the cast"
)]
fn to_u8(v: f64) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0).round() as u8
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::{Deserialize, Serialize};

    #[derive(Serialize, Deserialize, PartialEq, Debug)]
    #[serde(rename_all = "camelCase")]
    struct Vector {
        adjustments: Adjustments,
        input: [u8; 3],
        output: [u8; 3],
    }

    const FIXTURE: &str = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/color-vectors.json"
    );

    fn vectors() -> Vec<Vector> {
        let settings = [
            Adjustments::NEUTRAL,
            Adjustments {
                exposure: 1.0,
                ..Adjustments::NEUTRAL
            },
            Adjustments {
                exposure: -1.5,
                ..Adjustments::NEUTRAL
            },
            Adjustments {
                contrast: 40.0,
                ..Adjustments::NEUTRAL
            },
            Adjustments {
                contrast: -60.0,
                ..Adjustments::NEUTRAL
            },
            Adjustments {
                saturation: 50.0,
                ..Adjustments::NEUTRAL
            },
            Adjustments {
                saturation: -100.0,
                ..Adjustments::NEUTRAL
            },
            Adjustments {
                temperature: 70.0,
                ..Adjustments::NEUTRAL
            },
            Adjustments {
                temperature: -45.0,
                ..Adjustments::NEUTRAL
            },
            Adjustments {
                exposure: 0.4,
                contrast: 20.0,
                saturation: 15.0,
                temperature: 10.0,
            },
        ];
        let inputs = [
            [0, 0, 0],
            [255, 255, 255],
            [128, 128, 128],
            [200, 120, 40],
            [12, 90, 230],
            [250, 5, 140],
        ];
        settings
            .iter()
            .flat_map(|a| {
                let lut = ColorLut::new(a);
                inputs.iter().map(move |&input| Vector {
                    adjustments: *a,
                    input,
                    output: lut.apply(input),
                })
            })
            .collect()
    }

    #[test]
    fn neutral_is_identity_for_every_value() {
        let lut = ColorLut::new(&Adjustments::NEUTRAL);
        for v in 0u8..=255 {
            assert_eq!(lut.apply([v, v, v]), [v, v, v]);
        }
    }

    #[test]
    fn full_desaturation_is_grey() {
        let lut = ColorLut::new(&Adjustments {
            saturation: -100.0,
            ..Adjustments::NEUTRAL
        });
        let [r, g, b] = lut.apply([200, 120, 40]);
        assert_eq!((r, g), (g, b));
    }

    #[test]
    fn warm_temperature_raises_red_and_lowers_blue() {
        let lut = ColorLut::new(&Adjustments {
            temperature: 80.0,
            ..Adjustments::NEUTRAL
        });
        let [r, _, b] = lut.apply([128, 128, 128]);
        assert!(r > 128 && b < 128);
    }

    /// The fixture is the contract with the TypeScript preview. Regenerate it with
    /// `UPDATE_FIXTURES=1 cargo test color` after an intentional change to the math.
    #[test]
    fn matches_shared_fixture() {
        let actual = vectors();
        if std::env::var_os("UPDATE_FIXTURES").is_some() {
            std::fs::write(
                FIXTURE,
                serde_json::to_string_pretty(&actual).unwrap() + "\n",
            )
            .unwrap();
        }
        let expected: Vec<Vector> =
            serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
        assert_eq!(actual, expected);
    }
}

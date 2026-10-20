use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::error::{AppError, AppResult};

/// Output aspect ratios Instagram accepts for feed images (width / height).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Aspect {
    /// 4:5
    Portrait,
    /// 1:1
    Square,
    /// 1.91:1
    Landscape,
}

impl Aspect {
    #[must_use]
    pub const fn ratio(self) -> f64 {
        match self {
            Self::Portrait => 4.0 / 5.0,
            Self::Square => 1.0,
            Self::Landscape => 1.91,
        }
    }

    /// Spelling stored in `draft.aspect`.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Portrait => "portrait",
            Self::Square => "square",
            Self::Landscape => "landscape",
        }
    }
}

impl ToSql for Aspect {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(self.as_str().into())
    }
}

impl FromSql for Aspect {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "portrait" => Ok(Self::Portrait),
            "square" => Ok(Self::Square),
            "landscape" => Ok(Self::Landscape),
            other => Err(FromSqlError::Other(
                format!("unknown aspect {other:?}").into(),
            )),
        }
    }
}

/// Aspect constraint chosen in the editor. `Original` keeps the source ratio.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", tag = "kind", content = "aspect")]
#[ts(export)]
pub enum CropAspect {
    Original,
    Free,
    Fixed(Aspect),
}

/// Crop rectangle in normalized coordinates (0..=1) of the image after quarter turns and
/// straightening have been applied.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CropRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl CropRect {
    pub const FULL: Self = Self {
        x: 0.0,
        y: 0.0,
        width: 1.0,
        height: 1.0,
    };
}

/// Colour adjustments. Each slider is -100..=100 except exposure, which is in EV stops.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Adjustments {
    pub exposure: f64,
    pub contrast: f64,
    pub saturation: f64,
    pub temperature: f64,
}

impl Adjustments {
    pub const NEUTRAL: Self = Self {
        exposure: 0.0,
        contrast: 0.0,
        saturation: 0.0,
        temperature: 0.0,
    };
}

/// Non-destructive edit description. Preview and export both read this exact shape.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct EditRecipe {
    /// Clockwise 90° turns, 0..=3.
    pub quarter_turns: u8,
    /// Fine rotation in degrees, -45..=45, applied after quarter turns.
    pub straighten_deg: f64,
    pub aspect: CropAspect,
    pub crop: CropRect,
    pub adjustments: Adjustments,
}

impl Default for EditRecipe {
    fn default() -> Self {
        Self {
            quarter_turns: 0,
            straighten_deg: 0.0,
            aspect: CropAspect::Original,
            crop: CropRect::FULL,
            adjustments: Adjustments::NEUTRAL,
        }
    }
}

/// Smallest crop edge as a fraction of the frame; anything thinner is not a usable photo.
pub const MIN_CROP_FRACTION: f64 = 0.01;

impl EditRecipe {
    /// Boundary check for recipes arriving over IPC or from the database.
    pub fn validate(&self) -> AppResult<()> {
        let in_range = |v: f64, lo: f64, hi: f64| v.is_finite() && (lo..=hi).contains(&v);
        let a = self.adjustments;
        let c = self.crop;
        let ok = self.quarter_turns <= 3
            && in_range(self.straighten_deg, -45.0, 45.0)
            && in_range(a.exposure, -3.0, 3.0)
            && in_range(a.contrast, -100.0, 100.0)
            && in_range(a.saturation, -100.0, 100.0)
            && in_range(a.temperature, -100.0, 100.0)
            && in_range(c.x, 0.0, 1.0)
            && in_range(c.y, 0.0, 1.0)
            && c.width >= MIN_CROP_FRACTION
            && c.height >= MIN_CROP_FRACTION
            && c.x + c.width <= 1.0 + 1e-9
            && c.y + c.height <= 1.0 + 1e-9;
        if ok {
            Ok(())
        } else {
            Err(AppError::Invalid(format!(
                "edit recipe out of range: {self:?}"
            )))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_recipe_is_valid() {
        assert!(EditRecipe::default().validate().is_ok());
    }

    #[test]
    fn rejects_crop_outside_image() {
        let recipe = EditRecipe {
            crop: CropRect {
                x: 0.5,
                y: 0.0,
                width: 0.6,
                height: 1.0,
            },
            ..EditRecipe::default()
        };
        assert!(recipe.validate().is_err());
    }

    #[test]
    fn rejects_crop_thinner_than_minimum() {
        let recipe = EditRecipe {
            crop: CropRect {
                x: 0.0,
                y: 0.0,
                width: 0.000_001,
                height: 1.0,
            },
            ..EditRecipe::default()
        };
        assert!(recipe.validate().is_err());
    }

    #[test]
    fn rejects_nan() {
        let recipe = EditRecipe {
            straighten_deg: f64::NAN,
            ..EditRecipe::default()
        };
        assert!(recipe.validate().is_err());
    }
}

pub mod color;
pub mod commands;
pub mod geometry;
pub mod level;
pub mod render;
pub mod repo;

//! Pure clustering of a chronological photo sequence into shooting scenes.

use time::PrimitiveDateTime;
use time::macros::format_description;

use crate::ids::PhotoId;
use crate::library::features::hamming;
use crate::settings::Settings;

/// Shots this close together stay in one scene even when the framing changes, so a burst
/// that pans across a subject is not split by the visual-similarity rule.
const BURST_SECS: i64 = 10;

const EARTH_RADIUS_M: f64 = 6_371_000.0;

pub const UNDATED_GROUP_NAME: &str = "日時不明";

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClusterInput {
    pub id: PhotoId,
    pub shot_at: Option<PrimitiveDateTime>,
    /// Signed decimal degrees (latitude, longitude).
    pub gps: Option<(f64, f64)>,
    pub dhash: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClusterParams {
    pub time_gap_secs: i64,
    pub distance_m: f64,
    pub hash_distance: u32,
}

impl From<&Settings> for ClusterParams {
    fn from(settings: &Settings) -> Self {
        Self {
            time_gap_secs: i64::from(settings.group_time_gap_secs),
            distance_m: f64::from(settings.group_distance_m),
            hash_distance: u32::from(settings.group_hash_distance),
        }
    }
}

/// Splits `photos`, which must be sorted by `shot_at`, into consecutive scenes. A new
/// scene starts when the next shot is too late, too far away, or looks different and is
/// not part of a burst. Undated photos form one final cluster.
#[must_use]
pub fn cluster(photos: &[ClusterInput], params: &ClusterParams) -> Vec<Vec<PhotoId>> {
    let mut clusters = Vec::new();
    let mut current: Vec<PhotoId> = Vec::new();
    let mut undated = Vec::new();
    let mut previous: Option<(PrimitiveDateTime, &ClusterInput)> = None;
    for photo in photos {
        let Some(time) = photo.shot_at else {
            undated.push(photo.id);
            continue;
        };
        if let Some((prev_time, prev)) = previous {
            let gap = (time - prev_time).whole_seconds().abs();
            if starts_new_scene(gap, prev, photo, params) {
                clusters.push(std::mem::take(&mut current));
            }
        }
        current.push(photo.id);
        previous = Some((time, photo));
    }
    if !current.is_empty() {
        clusters.push(current);
    }
    if !undated.is_empty() {
        clusters.push(undated);
    }
    clusters
}

fn starts_new_scene(
    gap_secs: i64,
    prev: &ClusterInput,
    next: &ClusterInput,
    params: &ClusterParams,
) -> bool {
    let too_late = gap_secs > params.time_gap_secs;
    let too_far = prev
        .gps
        .zip(next.gps)
        .is_some_and(|(a, b)| haversine_m(a, b) > params.distance_m);
    let looks_different = prev
        .dhash
        .zip(next.dhash)
        .is_some_and(|(a, b)| hamming(a, b) > params.hash_distance);
    too_late || too_far || (looks_different && gap_secs > BURST_SECS)
}

/// Great-circle distance in metres between two (lat, lon) points in degrees.
#[must_use]
pub fn haversine_m(a: (f64, f64), b: (f64, f64)) -> f64 {
    let (lat1, lat2) = (a.0.to_radians(), b.0.to_radians());
    let dlat = lat2 - lat1;
    let dlon = (b.1 - a.1).to_radians();
    let h =
        (lat1.cos() * lat2.cos()).mul_add((dlon / 2.0).sin().powi(2), (dlat / 2.0).sin().powi(2));
    2.0 * EARTH_RADIUS_M * h.sqrt().min(1.0).asin()
}

/// Parses the camera-local part of a stored `shot_at`, ignoring any offset suffix.
#[must_use]
pub fn parse_shot_at(text: &str) -> Option<PrimitiveDateTime> {
    PrimitiveDateTime::parse(
        text.get(..19)?,
        format_description!("[year]-[month]-[day]T[hour]:[minute]:[second]"),
    )
    .ok()
}

/// Display name and day for a group spanning `first..=last`, e.g.
/// `2026-10-03 14:05–14:12`.
#[must_use]
pub fn group_label(
    first: Option<PrimitiveDateTime>,
    last: Option<PrimitiveDateTime>,
) -> (String, Option<String>) {
    let Some(first) = first else {
        return (UNDATED_GROUP_NAME.to_owned(), None);
    };
    let day_format = format_description!("[year]-[month]-[day]");
    let time_format = format_description!("[hour]:[minute]");
    let day = first.format(day_format).unwrap_or_default();
    let start = first.format(time_format).unwrap_or_default();
    let end = last
        .and_then(|t| t.format(time_format).ok())
        .unwrap_or_else(|| start.clone());
    let name = if end == start {
        format!("{day} {start}")
    } else {
        format!("{day} {start}–{end}")
    };
    (name, Some(day))
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::macros::datetime;

    const PARAMS: ClusterParams = ClusterParams {
        time_gap_secs: 90,
        distance_m: 150.0,
        hash_distance: 18,
    };

    fn shot(id: i64, secs: i64) -> ClusterInput {
        ClusterInput {
            id: PhotoId(id),
            shot_at: Some(datetime!(2026-10-03 14:00:00) + time::Duration::seconds(secs)),
            gps: None,
            dhash: None,
        }
    }

    fn ids(clusters: &[Vec<PhotoId>]) -> Vec<Vec<i64>> {
        clusters
            .iter()
            .map(|c| c.iter().map(|id| id.0).collect())
            .collect()
    }

    #[test]
    fn splits_on_time_gap() {
        let photos = [shot(1, 0), shot(2, 60), shot(3, 150), shot(4, 400)];
        assert_eq!(
            ids(&cluster(&photos, &PARAMS)),
            vec![vec![1, 2, 3], vec![4]]
        );
    }

    #[test]
    fn splits_on_distance_only_when_both_have_gps() {
        let helsinki = (60.1699, 24.9384);
        let nearby = (60.1705, 24.9390);
        let espoo = (60.2055, 24.6559);
        let photos = [
            ClusterInput {
                gps: Some(helsinki),
                ..shot(1, 0)
            },
            ClusterInput {
                gps: Some(nearby),
                ..shot(2, 20)
            },
            shot(3, 30),
            ClusterInput {
                gps: Some(espoo),
                ..shot(4, 40)
            },
            ClusterInput {
                gps: Some(helsinki),
                ..shot(5, 50)
            },
        ];
        assert_eq!(
            ids(&cluster(&photos, &PARAMS)),
            vec![vec![1, 2, 3, 4], vec![5]]
        );
    }

    #[test]
    fn different_looking_shots_split_unless_part_of_a_burst() {
        let a = 0u64;
        let b = u64::MAX;
        let photos = [
            ClusterInput {
                dhash: Some(a),
                ..shot(1, 0)
            },
            ClusterInput {
                dhash: Some(b),
                ..shot(2, 5)
            },
            ClusterInput {
                dhash: Some(b ^ 0b111),
                ..shot(3, 40)
            },
            ClusterInput {
                dhash: Some(a),
                ..shot(4, 70)
            },
        ];
        assert_eq!(
            ids(&cluster(&photos, &PARAMS)),
            vec![vec![1, 2, 3], vec![4]]
        );
    }

    #[test]
    fn undated_photos_form_a_final_cluster() {
        let undated = |id| ClusterInput {
            shot_at: None,
            ..shot(id, 0)
        };
        let photos = [undated(9), shot(1, 0), undated(8), shot(2, 10)];
        assert_eq!(
            ids(&cluster(&photos, &PARAMS)),
            vec![vec![1, 2], vec![9, 8]]
        );
        assert_eq!(cluster(&[], &PARAMS), Vec::<Vec<PhotoId>>::new());
    }

    #[test]
    fn haversine_matches_known_distance() {
        let d = haversine_m((60.1699, 24.9384), (60.2055, 24.6559));
        assert!((d - 16_150.0).abs() < 300.0, "distance {d}");
        assert!(haversine_m((35.0, 139.0), (35.0, 139.0)) < 1e-6);
    }

    #[test]
    fn labels_groups_by_day_and_time_range() {
        let start = Some(datetime!(2026-10-03 14:05:10));
        let end = Some(datetime!(2026-10-03 14:12:00));
        assert_eq!(
            group_label(start, end),
            (
                "2026-10-03 14:05–14:12".to_owned(),
                Some("2026-10-03".to_owned())
            )
        );
        assert_eq!(group_label(start, start).0, "2026-10-03 14:05");
        assert_eq!(group_label(None, None), ("日時不明".to_owned(), None));
    }

    #[test]
    fn parses_stored_shot_times_with_or_without_offset() {
        let want = Some(datetime!(2026-10-03 14:05:09));
        assert_eq!(parse_shot_at("2026-10-03T14:05:09"), want);
        assert_eq!(parse_shot_at("2026-10-03T14:05:09+09:00"), want);
        assert_eq!(parse_shot_at("2026-10-03T14:05:09Z"), want);
        assert_eq!(parse_shot_at("garbage"), None);
    }
}

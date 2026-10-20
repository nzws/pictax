//! Extracting the shot metadata the library shows and groups by.

use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use exif::{DateTime, Exif, Field, In, Reader, Tag, Value};
use time::macros::format_description;
use time::{Date, Month, PrimitiveDateTime, Time, UtcOffset};

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ExifMeta {
    /// Camera-local wall-clock time as `YYYY-MM-DDTHH:MM:SS`, plus `±HH:MM` when the
    /// camera recorded its offset.
    pub shot_at: Option<String>,
    /// Signed decimal degrees (latitude, longitude).
    pub gps: Option<(f64, f64)>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub focal_length_mm: Option<f64>,
    pub aperture: Option<f64>,
    /// `1/250` for fractions of a second, plain seconds otherwise.
    pub exposure_time: Option<String>,
    pub iso: Option<u32>,
    /// Stored pixel size, before orientation is applied.
    pub pixel_size: Option<(u32, u32)>,
    pub orientation: Option<u32>,
}

impl ExifMeta {
    /// Orientations 5 to 8 rotate by 90 degrees, so the upright image swaps axes.
    #[must_use]
    pub fn swaps_axes(&self) -> bool {
        self.orientation.is_some_and(|o| (5..=8).contains(&o))
    }
}

/// Reads EXIF from a JPEG, HEIF, PNG, WebP or TIFF-based (most RAW) file. Returns `None`
/// when the file has no readable EXIF; that is normal and not an error.
pub fn read(path: &Path) -> Option<ExifMeta> {
    let file = File::open(path).ok()?;
    Reader::new()
        .read_from_container(&mut BufReader::new(file))
        .ok()
        .map(|exif| parse(&exif))
}

#[must_use]
pub fn parse(exif: &Exif) -> ExifMeta {
    let field = |tag| exif.get_field(tag, In::PRIMARY);
    let make = field(Tag::Make).and_then(ascii);
    let model = field(Tag::Model).and_then(ascii);
    ExifMeta {
        shot_at: field(Tag::DateTimeOriginal)
            .or_else(|| field(Tag::DateTime))
            .and_then(|f| shot_at(f, field(Tag::OffsetTimeOriginal))),
        gps: gps(exif),
        camera: match (make, model) {
            (Some(make), Some(model)) if !model.starts_with(&make) => {
                Some(format!("{make} {model}"))
            }
            (make, model) => model.or(make),
        },
        lens: field(Tag::LensModel).and_then(ascii),
        focal_length_mm: field(Tag::FocalLength).and_then(rational),
        aperture: field(Tag::FNumber).and_then(rational),
        exposure_time: field(Tag::ExposureTime)
            .and_then(rational)
            .map(format_exposure),
        iso: field(Tag::PhotographicSensitivity).and_then(|f| f.value.get_uint(0)),
        pixel_size: field(Tag::PixelXDimension)
            .and_then(|f| f.value.get_uint(0))
            .zip(field(Tag::PixelYDimension).and_then(|f| f.value.get_uint(0))),
        orientation: field(Tag::Orientation).and_then(|f| f.value.get_uint(0)),
    }
}

fn ascii(field: &Field) -> Option<String> {
    match &field.value {
        Value::Ascii(parts) => {
            let text = String::from_utf8_lossy(parts.first()?);
            let text = text.trim_matches(|c: char| c == '\0' || c.is_whitespace());
            (!text.is_empty()).then(|| text.to_owned())
        }
        _ => None,
    }
}

fn rational(field: &Field) -> Option<f64> {
    match &field.value {
        Value::Rational(values) => {
            let r = values.first()?;
            (r.denom != 0).then(|| r.to_f64())
        }
        _ => None,
    }
}

fn shot_at(field: &Field, offset: Option<&Field>) -> Option<String> {
    let Value::Ascii(parts) = &field.value else {
        return None;
    };
    let mut raw = DateTime::from_ascii(parts.first()?).ok()?;
    if let Some(Value::Ascii(offset)) = offset.map(|f| &f.value)
        && let Some(offset) = offset.first()
    {
        // A malformed offset only loses the offset, not the time.
        let _ = raw.parse_offset(offset);
    }
    let local = PrimitiveDateTime::new(
        Date::from_calendar_date(
            i32::from(raw.year),
            Month::try_from(raw.month).ok()?,
            raw.day,
        )
        .ok()?,
        Time::from_hms(raw.hour, raw.minute, raw.second).ok()?,
    );
    let mut text = local
        .format(format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second]"
        ))
        .ok()?;
    if let Some(offset) = raw
        .offset
        .and_then(|m| UtcOffset::from_whole_seconds(i32::from(m) * 60).ok())
        && let Ok(suffix) = offset.format(format_description!(
            "[offset_hour sign:mandatory]:[offset_minute]"
        ))
    {
        text.push_str(&suffix);
    }
    Some(text)
}

fn gps(exif: &Exif) -> Option<(f64, f64)> {
    let coord = |value_tag, ref_tag, negative: &str| {
        let Value::Rational(dms) = &exif.get_field(value_tag, In::PRIMARY)?.value else {
            return None;
        };
        let mut degrees = 0.0;
        for (part, scale) in dms.iter().zip([1.0, 60.0, 3600.0]) {
            if part.denom == 0 {
                return None;
            }
            degrees += part.to_f64() / scale;
        }
        let reference = exif.get_field(ref_tag, In::PRIMARY).and_then(ascii)?;
        Some(if reference.eq_ignore_ascii_case(negative) {
            -degrees
        } else {
            degrees
        })
    };
    let lat = coord(Tag::GPSLatitude, Tag::GPSLatitudeRef, "S")?;
    let lon = coord(Tag::GPSLongitude, Tag::GPSLongitudeRef, "W")?;
    ((-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)).then_some((lat, lon))
}

fn format_exposure(seconds: f64) -> String {
    if seconds > 0.0 && seconds < 1.0 {
        format!("1/{}", (1.0 / seconds).round())
    } else {
        format!("{seconds}")
    }
}

/// Builds JPEG files carrying chosen EXIF fields, for tests across the crate.
#[cfg(test)]
pub mod test_support {
    use std::io::Cursor;

    use exif::experimental::Writer;
    use exif::{Field, In, Rational, Tag, Value};
    use image::RgbImage;
    use image::codecs::jpeg::JpegEncoder;

    #[derive(Debug, Default)]
    pub struct ExifSpec<'a> {
        pub date_time_original: Option<&'a str>,
        pub offset_time_original: Option<&'a str>,
        /// (lat, lon) in signed decimal degrees.
        pub gps: Option<(f64, f64)>,
        pub make: Option<&'a str>,
        pub model: Option<&'a str>,
    }

    fn ascii(tag: Tag, text: &str) -> Field {
        Field {
            tag,
            ifd_num: In::PRIMARY,
            value: Value::Ascii(vec![text.as_bytes().to_vec()]),
        }
    }

    #[allow(
        clippy::as_conversions,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "fixture values are small non-negative numbers"
    )]
    fn dms(tag: Tag, value: f64) -> Field {
        let value = value.abs();
        let degrees = value.trunc();
        let minutes = ((value - degrees) * 60.0).trunc();
        let seconds = (value - degrees).mul_add(60.0, -minutes) * 60.0;
        let rational = |v: f64, denom: u32| Rational {
            num: (v * f64::from(denom)).round() as u32,
            denom,
        };
        Field {
            tag,
            ifd_num: In::PRIMARY,
            value: Value::Rational(vec![
                rational(degrees, 1),
                rational(minutes, 1),
                rational(seconds, 10_000),
            ]),
        }
    }

    fn tiff(spec: &ExifSpec<'_>) -> Vec<u8> {
        let mut fields = Vec::new();
        if let Some(text) = spec.date_time_original {
            fields.push(ascii(Tag::DateTimeOriginal, text));
        }
        if let Some(text) = spec.offset_time_original {
            fields.push(ascii(Tag::OffsetTimeOriginal, text));
        }
        if let Some(text) = spec.make {
            fields.push(ascii(Tag::Make, text));
        }
        if let Some(text) = spec.model {
            fields.push(ascii(Tag::Model, text));
        }
        if let Some((lat, lon)) = spec.gps {
            fields.push(ascii(
                Tag::GPSLatitudeRef,
                if lat < 0.0 { "S" } else { "N" },
            ));
            fields.push(dms(Tag::GPSLatitude, lat));
            fields.push(ascii(
                Tag::GPSLongitudeRef,
                if lon < 0.0 { "W" } else { "E" },
            ));
            fields.push(dms(Tag::GPSLongitude, lon));
        }
        let mut writer = Writer::new();
        for field in &fields {
            writer.push_field(field);
        }
        let mut out = Cursor::new(Vec::new());
        writer.write(&mut out, false).unwrap();
        out.into_inner()
    }

    /// Encodes `image` as a JPEG with an APP1 Exif segment right after SOI.
    pub fn jpeg_with_exif(image: &RgbImage, spec: &ExifSpec<'_>) -> Vec<u8> {
        let mut jpeg = Vec::new();
        JpegEncoder::new_with_quality(&mut jpeg, 90)
            .encode_image(image)
            .unwrap();
        let tiff = tiff(spec);
        let len = u16::try_from(2 + 6 + tiff.len()).unwrap();
        let mut out = jpeg[..2].to_vec();
        out.extend_from_slice(&[0xFF, 0xE1]);
        out.extend_from_slice(&len.to_be_bytes());
        out.extend_from_slice(b"Exif\0\0");
        out.extend_from_slice(&tiff);
        out.extend_from_slice(&jpeg[2..]);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{ExifSpec, jpeg_with_exif};
    use super::*;
    use image::RgbImage;

    fn write(spec: &ExifSpec<'_>) -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("shot.jpg");
        let image = RgbImage::from_pixel(64, 48, image::Rgb([90, 120, 150]));
        std::fs::write(&path, jpeg_with_exif(&image, spec)).unwrap();
        (dir, path)
    }

    #[test]
    fn reads_capture_time_with_offset_gps_and_camera() {
        let (_dir, path) = write(&ExifSpec {
            date_time_original: Some("2026:10:03 14:05:09"),
            offset_time_original: Some("+09:00"),
            gps: Some((60.1699, -24.9384)),
            make: Some("FUJIFILM"),
            model: Some("X-T5"),
        });
        let meta = read(&path).unwrap();
        assert_eq!(meta.shot_at.as_deref(), Some("2026-10-03T14:05:09+09:00"));
        assert_eq!(meta.camera.as_deref(), Some("FUJIFILM X-T5"));
        let (lat, lon) = meta.gps.unwrap();
        assert!((lat - 60.1699).abs() < 1e-4, "lat {lat}");
        assert!((lon + 24.9384).abs() < 1e-4, "lon {lon}");
    }

    #[test]
    fn capture_time_without_offset_stays_local() {
        let (_dir, path) = write(&ExifSpec {
            date_time_original: Some("2026:01:31 23:59:59"),
            gps: Some((-33.8688, 151.2093)),
            ..ExifSpec::default()
        });
        let meta = read(&path).unwrap();
        assert_eq!(meta.shot_at.as_deref(), Some("2026-01-31T23:59:59"));
        let (lat, lon) = meta.gps.unwrap();
        assert!(lat < 0.0 && lon > 0.0);
        assert_eq!(meta.camera, None);
    }

    #[test]
    fn invalid_dates_and_missing_exif_yield_nothing() {
        let (_dir, path) = write(&ExifSpec {
            date_time_original: Some("2026:13:45 25:00:00"),
            ..ExifSpec::default()
        });
        assert_eq!(read(&path).unwrap().shot_at, None);

        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().join("plain.jpg");
        RgbImage::new(8, 8).save(&plain).unwrap();
        assert_eq!(read(&plain), None);
    }

    #[test]
    fn formats_exposure_times() {
        assert_eq!(format_exposure(1.0 / 250.0), "1/250");
        assert_eq!(format_exposure(2.0), "2");
        assert_eq!(format_exposure(0.5), "1/2");
    }
}

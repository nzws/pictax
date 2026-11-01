use rusqlite::types::{FromSql, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use serde::{Deserialize, Serialize};

macro_rules! id_type {
    ($name:ident, $brand:literal) => {
        #[derive(
            Debug,
            Clone,
            Copy,
            PartialEq,
            Eq,
            Hash,
            PartialOrd,
            Ord,
            Serialize,
            Deserialize,
            ts_rs::TS,
        )]
        #[ts(export, type = $brand)]
        pub struct $name(pub i64);

        impl ToSql for $name {
            fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
                self.0.to_sql()
            }
        }

        impl FromSql for $name {
            fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
                i64::column_result(value).map(Self)
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                self.0.fmt(f)
            }
        }
    };
}

id_type!(RootId, "number & { readonly __brand: 'RootId' }");
id_type!(PhotoId, "number & { readonly __brand: 'PhotoId' }");
id_type!(GroupId, "number & { readonly __brand: 'GroupId' }");
id_type!(DraftId, "number & { readonly __brand: 'DraftId' }");
id_type!(JobId, "number & { readonly __brand: 'JobId' }");

/// An Instagram location: the id of the Facebook Page behind a place, all digits. It is
/// parsed on the way in, so a stored or received `LocationId` is always well formed.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, ts_rs::TS)]
#[ts(export, type = "string & { readonly __brand: 'LocationId' }")]
pub struct LocationId(String);

impl Serialize for LocationId {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for LocationId {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Self::try_from(String::deserialize(deserializer)?).map_err(serde::de::Error::custom)
    }
}

impl LocationId {
    /// Longest id accepted; real ones are around 15 to 17 digits.
    const MAX_DIGITS: usize = 30;

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl TryFrom<String> for LocationId {
    type Error = String;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        if !value.is_empty()
            && value.len() <= Self::MAX_DIGITS
            && value.bytes().all(|b| b.is_ascii_digit())
        {
            Ok(Self(value))
        } else {
            Err(format!("location id {value:?} is not a number"))
        }
    }
}

impl ToSql for LocationId {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        self.0.to_sql()
    }
}

impl FromSql for LocationId {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        String::column_result(value).and_then(|s| {
            Self::try_from(s).map_err(|e| rusqlite::types::FromSqlError::Other(e.into()))
        })
    }
}

impl std::fmt::Display for LocationId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        self.0.fmt(f)
    }
}

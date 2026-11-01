use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use rusqlite::Connection;
use rusqlite_migration::{M, Migrations};

use crate::error::AppResult;

const MIGRATIONS: &[M<'static>] = &[
    M::up(include_str!("../migrations/0001_init.sql")),
    M::up(include_str!("../migrations/0002_photo_autoincrement.sql")).foreign_key_check(),
    M::up(include_str!("../migrations/0003_root_import_completed.sql")),
    M::up(include_str!("../migrations/0004_photo_hidden.sql")),
    M::up(include_str!("../migrations/0005_location.sql")),
];

/// Shared handle to the single SQLite connection. Callers hold the lock only for the
/// duration of one logical operation; heavy work (decoding, network) happens outside it.
#[derive(Debug, Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        Self::init(Connection::open(path)?)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(mut conn: Connection) -> AppResult<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "busy_timeout", 5000)?;
        // Rebuilding a referenced table must not cascade into its children, and SQLite
        // ignores this pragma inside the migration transaction.
        conn.pragma_update(None, "foreign_keys", "OFF")?;
        Migrations::from_slice(MIGRATIONS).to_latest(&mut conn)?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    /// A poisoned lock only means another thread panicked mid-operation; SQLite's own
    /// transaction guarantees keep the data consistent, so the connection stays usable.
    pub fn lock(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Implements `ToSql`/`FromSql` for a fieldless enum stored as a TEXT column, using the
/// same spelling as the `CHECK` constraint in the schema.
macro_rules! text_enum_sql {
    ($ty:ty { $($variant:ident => $text:literal),+ $(,)? }) => {
        impl $ty {
            pub const fn as_sql(self) -> &'static str {
                match self {
                    $(Self::$variant => $text,)+
                }
            }
        }

        impl rusqlite::types::ToSql for $ty {
            fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
                Ok(self.as_sql().into())
            }
        }

        impl rusqlite::types::FromSql for $ty {
            fn column_result(
                value: rusqlite::types::ValueRef<'_>,
            ) -> rusqlite::types::FromSqlResult<Self> {
                match value.as_str()? {
                    $($text => Ok(Self::$variant),)+
                    other => Err(rusqlite::types::FromSqlError::Other(
                        format!("unknown {} value: {other}", stringify!($ty)).into(),
                    )),
                }
            }
        }
    };
}
pub(crate) use text_enum_sql;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_are_valid() {
        assert!(Migrations::from_slice(MIGRATIONS).validate().is_ok());
    }

    #[test]
    fn photo_rebuild_keeps_dependent_rows_and_never_reuses_ids() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        Migrations::from_slice(&MIGRATIONS[..1])
            .to_latest(&mut conn)
            .unwrap();
        conn.execute_batch(
            "INSERT INTO library_root (id, path, added_at) VALUES (1, '/lib', 'now');
             INSERT INTO photo (id, root_id, source_path, file_size, mtime_ms, fingerprint,
               format, import_state)
             VALUES (7, 1, '/lib/a.jpg', 1, 0, 'fp', 'jpeg', 'ready');
             INSERT INTO edit_recipe (photo_id, recipe_json, updated_at) VALUES (7, '{}', 'now');
             INSERT INTO draft (id, title, aspect, created_at, updated_at)
             VALUES (1, 'd', 'square', 'now', 'now');
             INSERT INTO draft_item (draft_id, photo_id, position) VALUES (1, 7, 0);",
        )
        .unwrap();

        let db = Db::init(conn).unwrap();
        let kept: (i64, i64) = db
            .lock()
            .query_row(
                "SELECT (SELECT COUNT(*) FROM edit_recipe), (SELECT COUNT(*) FROM draft_item)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(kept, (1, 1));
        db.lock()
            .execute("DELETE FROM photo WHERE id = 7", [])
            .unwrap();
        let next: i64 = db
            .lock()
            .query_row(
                "INSERT INTO photo (root_id, source_path, file_size, mtime_ms, fingerprint,
                   format, import_state)
                 VALUES (1, '/lib/b.jpg', 1, 0, 'fp2', 'jpeg', 'pending') RETURNING id",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(next, 8);
    }

    #[test]
    fn opens_with_foreign_keys() {
        let db = Db::open_in_memory().unwrap();
        let fk: i64 = db
            .lock()
            .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fk, 1);
    }
}

-- Photo ids outlive their rows in the UI, in events and in running import workers, so a
-- deleted id must never name a different photo. Only AUTOINCREMENT guarantees that.
CREATE TABLE photo_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  root_id INTEGER NOT NULL REFERENCES library_root (id) ON DELETE CASCADE,
  source_path TEXT NOT NULL UNIQUE,
  file_size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  format TEXT NOT NULL,
  import_state TEXT NOT NULL CHECK (
    import_state IN ('pending', 'ready', 'unsupported', 'missing', 'failed')
  ),
  import_error TEXT,
  width INTEGER,
  height INTEGER,
  shot_at TEXT,
  gps_lat REAL,
  gps_lon REAL,
  camera TEXT,
  lens TEXT,
  focal_length_mm REAL,
  aperture REAL,
  exposure_time TEXT,
  iso INTEGER,
  dhash TEXT,
  sharpness REAL,
  status TEXT NOT NULL DEFAULT 'unreviewed' CHECK (status IN ('unreviewed', 'picked', 'rejected')),
  rating INTEGER NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
  group_id INTEGER REFERENCES photo_group (id) ON DELETE SET NULL,
  group_order INTEGER NOT NULL DEFAULT 0
) STRICT;

INSERT INTO photo_new SELECT * FROM photo;

DROP TABLE photo;

ALTER TABLE photo_new RENAME TO photo;

CREATE INDEX photo_root ON photo (root_id);
CREATE INDEX photo_group_order ON photo (group_id, group_order);
CREATE INDEX photo_shot_at ON photo (shot_at);

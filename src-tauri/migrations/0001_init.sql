CREATE TABLE library_root (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  added_at TEXT NOT NULL
) STRICT;

CREATE TABLE photo_group (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('auto', 'manual')),
  day TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE photo (
  id INTEGER PRIMARY KEY,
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

CREATE INDEX photo_root ON photo (root_id);
CREATE INDEX photo_group_order ON photo (group_id, group_order);
CREATE INDEX photo_shot_at ON photo (shot_at);

CREATE TABLE edit_recipe (
  photo_id INTEGER PRIMARY KEY REFERENCES photo (id) ON DELETE CASCADE,
  recipe_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE draft (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  aspect TEXT NOT NULL CHECK (aspect IN ('portrait', 'square', 'landscape')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE draft_item (
  draft_id INTEGER NOT NULL REFERENCES draft (id) ON DELETE CASCADE,
  photo_id INTEGER NOT NULL REFERENCES photo (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (draft_id, photo_id)
) STRICT;

CREATE TABLE publish_job (
  id INTEGER PRIMARY KEY,
  draft_id INTEGER REFERENCES draft (id) ON DELETE SET NULL,
  publisher TEXT NOT NULL CHECK (publisher IN ('mock', 'instagram')),
  state TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  progress_json TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX publish_job_one_active_per_draft ON publish_job (draft_id)
WHERE
  state NOT IN ('published', 'cancelled');

CREATE TABLE setting (key TEXT PRIMARY KEY, value_json TEXT NOT NULL) STRICT;

-- Instagram locations the user has entered, newest use first in the picker. `id` is the
-- Instagram location id (a Facebook Page id), sent as `location_id` when publishing.
CREATE TABLE location (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  last_used_at TEXT NOT NULL
) STRICT;

ALTER TABLE draft ADD COLUMN location_id TEXT REFERENCES location (id) ON DELETE SET NULL;

-- NULL while a root has never finished an import, or while one is in flight. Startup
-- resumes every root left that way.
ALTER TABLE library_root ADD COLUMN last_import_completed_at TEXT;

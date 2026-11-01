-- Set on every photo of a group the user hid from the unhandled list. Kept per photo so it
-- survives regrouping, which rebuilds automatic groups.
ALTER TABLE photo ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));

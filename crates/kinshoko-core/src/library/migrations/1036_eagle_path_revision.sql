-- Additive, same-format triggers apply to writes from older open connections too.
CREATE TRIGGER IF NOT EXISTS list_revision_eagle_location_update
AFTER UPDATE OF location ON image_source
WHEN OLD.source = 'eagle' AND OLD.location IS NOT NEW.location
BEGIN
    UPDATE list_revision SET value = value + 1;
END;

-- A relocation collision merges the old row into the existing destination row.
-- The existing note and URL deletion triggers already cover the other cases.
CREATE TRIGGER IF NOT EXISTS list_revision_eagle_location_delete
AFTER DELETE ON image_source
WHEN OLD.source = 'eagle' AND OLD.note IS NULL AND OLD.url IS NULL
BEGIN
    UPDATE list_revision SET value = value + 1;
END;

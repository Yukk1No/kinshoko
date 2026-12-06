-- search_document indexes locations only for non-file sources. Registering an
-- ordinary file immediately after its image therefore leaves the document intact.
DROP TRIGGER IF EXISTS fts_source_insert;
CREATE TRIGGER fts_searchable_source_insert AFTER INSERT ON image_source
WHEN NEW.source <> 'file' OR NEW.url IS NOT NULL OR NEW.note IS NOT NULL
BEGIN
    INSERT INTO image_fts_dirty SELECT seq FROM image WHERE id=NEW.image_id ON CONFLICT DO NOTHING;
END;

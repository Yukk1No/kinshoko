-- Installed in one IMMEDIATE transaction, without changing user_version:
-- a detached reader or an older writer can continue to use the original schema.
CREATE TABLE effective_tag_mat (
    image_id TEXT NOT NULL,
    tag_id TEXT NOT NULL,
    PRIMARY KEY (image_id, tag_id)
) WITHOUT ROWID;
CREATE INDEX effective_tag_by_tag ON effective_tag_mat(tag_id, image_id);
INSERT INTO effective_tag_mat SELECT image_id, tag_id FROM effective_tag;

-- Re-evaluate only the changed pair, using the existing view as the definition.
CREATE VIEW refresh_tag(image_id, tag_id) AS SELECT image_id, tag_id FROM effective_tag_mat;
CREATE TRIGGER refresh_tag_pair INSTEAD OF INSERT ON refresh_tag BEGIN
    DELETE FROM effective_tag_mat WHERE image_id=NEW.image_id AND tag_id=NEW.tag_id;
    INSERT INTO effective_tag_mat SELECT image_id, tag_id FROM effective_tag
        WHERE image_id=NEW.image_id AND tag_id=NEW.tag_id;
END;

CREATE TRIGGER mat_tag_fact_insert AFTER INSERT ON tag_fact BEGIN
    INSERT INTO refresh_tag VALUES (NEW.image_id, NEW.tag_id);
END;
CREATE TRIGGER mat_tag_fact_delete AFTER DELETE ON tag_fact BEGIN
    INSERT INTO refresh_tag VALUES (OLD.image_id, OLD.tag_id);
END;
CREATE TRIGGER mat_tag_fact_update AFTER UPDATE OF image_id, tag_id ON tag_fact
WHEN OLD.image_id<>NEW.image_id OR OLD.tag_id<>NEW.tag_id BEGIN
    INSERT INTO refresh_tag SELECT OLD.image_id, OLD.tag_id
      WHERE OLD.image_id<>NEW.image_id OR OLD.tag_id<>NEW.tag_id;
    INSERT INTO refresh_tag VALUES (NEW.image_id, NEW.tag_id);
END;

CREATE TRIGGER mat_tag_decision_insert AFTER INSERT ON tag_decision BEGIN
    INSERT INTO refresh_tag VALUES (NEW.image_id, NEW.tag_id);
END;
CREATE TRIGGER mat_tag_decision_delete AFTER DELETE ON tag_decision BEGIN
    INSERT INTO refresh_tag VALUES (OLD.image_id, OLD.tag_id);
END;
CREATE TRIGGER mat_tag_decision_update AFTER UPDATE OF image_id, tag_id, decision ON tag_decision
WHEN OLD.image_id<>NEW.image_id OR OLD.tag_id<>NEW.tag_id OR OLD.decision<>NEW.decision BEGIN
    INSERT INTO refresh_tag SELECT OLD.image_id, OLD.tag_id
      WHERE OLD.image_id<>NEW.image_id OR OLD.tag_id<>NEW.tag_id;
    INSERT INTO refresh_tag VALUES (NEW.image_id, NEW.tag_id);
END;

ALTER TABLE image ADD COLUMN effective_rank INTEGER CHECK (effective_rank BETWEEN 0 AND 3);
-- rank_from_facts is created by the migration runner from the legacy ranking expression.
UPDATE image SET effective_rank=(SELECT rank FROM rank_from_facts WHERE id=image.id);
CREATE INDEX image_rank ON image(coalesce(effective_rank,-1), deleted_at, seq);
CREATE INDEX image_scope_id ON image(deleted_at, id);
CREATE INDEX failed_tagging_image ON tagging_state(image_id) WHERE status='failed';

CREATE TRIGGER rank_image_insert AFTER INSERT ON image
BEGIN
    UPDATE image SET effective_rank=(SELECT rank FROM rank_from_facts WHERE id=NEW.id)
      WHERE id=NEW.id;
END;
CREATE TRIGGER rank_image_manual AFTER UPDATE OF id, rating_manual ON image WHEN OLD.id<>NEW.id OR OLD.rating_manual IS NOT NEW.rating_manual
BEGIN
    UPDATE image SET effective_rank=(SELECT rank FROM rank_from_facts WHERE id=NEW.id)
      WHERE id=NEW.id;
END;
CREATE TRIGGER rank_fact_insert AFTER INSERT ON rating_fact
BEGIN
    UPDATE image SET effective_rank=(SELECT rank FROM rank_from_facts WHERE id=NEW.image_id)
      WHERE id=NEW.image_id;
END;
CREATE TRIGGER rank_fact_delete AFTER DELETE ON rating_fact
BEGIN
    UPDATE image SET effective_rank=(SELECT rank FROM rank_from_facts WHERE id=OLD.image_id)
      WHERE id=OLD.image_id;
END;
CREATE TRIGGER rank_fact_update AFTER UPDATE OF image_id, rating ON rating_fact
WHEN OLD.image_id<>NEW.image_id OR OLD.rating<>NEW.rating BEGIN
    UPDATE image SET effective_rank=(SELECT rank FROM rank_from_facts WHERE id=image.id)
      WHERE id IN (OLD.image_id, NEW.image_id);
END;

-- Only SQLite builtins run on external connections. A dirty seq participates
-- in every indexed search until the application folds its current text.
CREATE VIRTUAL TABLE image_fts USING fts5(
    original_name, note_manual, source_notes, source_urls, source_locations,
    content='', contentless_delete=1, tokenize='trigram case_sensitive 1'
);
CREATE TABLE image_fts_dirty(seq INTEGER PRIMARY KEY);
INSERT INTO image_fts_dirty SELECT seq FROM image;

CREATE TRIGGER fts_image_insert AFTER INSERT ON image
BEGIN
    INSERT INTO image_fts_dirty VALUES (NEW.seq) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER fts_image_delete AFTER DELETE ON image
BEGIN
    INSERT INTO image_fts_dirty VALUES (OLD.seq) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER fts_image_update AFTER UPDATE OF id, seq, original_name, note_manual ON image
WHEN OLD.seq<>NEW.seq OR OLD.id<>NEW.id OR OLD.original_name<>NEW.original_name OR OLD.note_manual IS NOT NEW.note_manual
BEGIN
    INSERT INTO image_fts_dirty SELECT OLD.seq WHERE OLD.seq<>NEW.seq ON CONFLICT DO NOTHING;
    INSERT INTO image_fts_dirty VALUES (NEW.seq) ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER fts_source_insert AFTER INSERT ON image_source
BEGIN
    INSERT INTO image_fts_dirty SELECT seq FROM image WHERE id=NEW.image_id ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER fts_source_delete AFTER DELETE ON image_source
BEGIN
    INSERT INTO image_fts_dirty SELECT seq FROM image WHERE id=OLD.image_id ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER fts_source_update AFTER UPDATE OF image_id, source, location, url, note ON image_source
WHEN OLD.image_id<>NEW.image_id OR OLD.source<>NEW.source OR OLD.location<>NEW.location OR OLD.url IS NOT NEW.url OR OLD.note IS NOT NEW.note
BEGIN
    INSERT INTO image_fts_dirty SELECT seq FROM image WHERE id=OLD.image_id AND OLD.image_id<>NEW.image_id ON CONFLICT DO NOTHING;
    INSERT INTO image_fts_dirty SELECT seq FROM image WHERE id=NEW.image_id ON CONFLICT DO NOTHING;
END;

-- Rebuildable projection. An older writer may drain image_fts_dirty without
-- updating the pair index, so record the same invalidations independently.
DROP TRIGGER IF EXISTS fts_bigram_dirty;
DROP TABLE IF EXISTS image_bigram;
DROP TABLE IF EXISTS image_bigram_dirty;
CREATE VIRTUAL TABLE image_bigram USING fts5(
    pairs, content='', contentless_delete=1, detail=none, tokenize='ascii'
);
CREATE TABLE image_bigram_dirty(seq INTEGER PRIMARY KEY);
INSERT INTO image_bigram_dirty SELECT seq FROM image;
CREATE TRIGGER fts_bigram_dirty BEFORE INSERT ON image_fts_dirty BEGIN
    INSERT INTO image_bigram_dirty VALUES (NEW.seq) ON CONFLICT DO NOTHING;
END;

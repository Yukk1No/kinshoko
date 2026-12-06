-- Provider change log (#147 S7-a). Installed like 1036/1037: one IMMEDIATE transaction,
-- user_version unchanged, every statement repeatable. An older writer keeps working: these
-- triggers live in the file and fire for every writer.
--
-- Each row names one image whose provider facts (row, effective rating, tags, folders,
-- sources) may have changed. A workspace that saw the log up to row (seq, nonce) re-reads
-- only the images named after it. It falls back to reading the whole library when that row
-- is gone (trimmed, or a restored file that took another branch), a row has no image
-- (a barrier), or any of these triggers is missing.
CREATE TABLE IF NOT EXISTS provider_change (
    seq      INTEGER PRIMARY KEY AUTOINCREMENT,
    image_id TEXT,
    nonce    INTEGER NOT NULL DEFAULT (random())
);
-- Installing (or reinstalling a missing trigger) is a barrier: changes made before it
-- may not have been logged.
INSERT INTO provider_change (image_id) VALUES (NULL);

CREATE TRIGGER IF NOT EXISTS provider_change_trim AFTER INSERT ON provider_change
WHEN NEW.seq % 256 = 0
BEGIN
    DELETE FROM provider_change WHERE seq <= NEW.seq - 8192;
END;

CREATE TRIGGER IF NOT EXISTS provider_change_image_insert AFTER INSERT ON image
BEGIN
    INSERT INTO provider_change (image_id) VALUES (NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_image_delete AFTER DELETE ON image
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_image_update AFTER UPDATE ON image
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.id);
    INSERT INTO provider_change (image_id) SELECT NEW.id WHERE NEW.id IS NOT OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS provider_change_source_insert AFTER INSERT ON image_source
BEGIN
    INSERT INTO provider_change (image_id) VALUES (NEW.image_id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_source_delete AFTER DELETE ON image_source
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.image_id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_source_update AFTER UPDATE ON image_source
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.image_id);
    INSERT INTO provider_change (image_id) SELECT NEW.image_id WHERE NEW.image_id IS NOT OLD.image_id;
END;

CREATE TRIGGER IF NOT EXISTS provider_change_member_insert AFTER INSERT ON folder_member
BEGIN
    INSERT INTO provider_change (image_id) VALUES (NEW.image_id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_member_delete AFTER DELETE ON folder_member
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.image_id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_member_update AFTER UPDATE ON folder_member
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.image_id);
    INSERT INTO provider_change (image_id) SELECT NEW.image_id WHERE NEW.image_id IS NOT OLD.image_id;
END;

CREATE TRIGGER IF NOT EXISTS provider_change_tag_fact_insert AFTER INSERT ON tag_fact
BEGIN
    INSERT INTO provider_change (image_id) VALUES (NEW.image_id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_tag_fact_delete AFTER DELETE ON tag_fact
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.image_id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_tag_fact_update AFTER UPDATE ON tag_fact
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.image_id);
    INSERT INTO provider_change (image_id) SELECT NEW.image_id WHERE NEW.image_id IS NOT OLD.image_id;
END;

CREATE TRIGGER IF NOT EXISTS provider_change_decision_insert AFTER INSERT ON tag_decision
BEGIN
    INSERT INTO provider_change (image_id) VALUES (NEW.image_id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_decision_delete AFTER DELETE ON tag_decision
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.image_id);
END;
CREATE TRIGGER IF NOT EXISTS provider_change_decision_update AFTER UPDATE ON tag_decision
BEGIN
    INSERT INTO provider_change (image_id) VALUES (OLD.image_id);
    INSERT INTO provider_change (image_id) SELECT NEW.image_id WHERE NEW.image_id IS NOT OLD.image_id;
END;

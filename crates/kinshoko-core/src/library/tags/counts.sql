-- Histogram of effective memberships. Trash still proves that a definition is
-- not sealed-only, but never contributes to the live count shown in the UI.
CREATE TABLE IF NOT EXISTS tag_usage (
    tag_id TEXT NOT NULL, rank INTEGER NOT NULL, live INTEGER NOT NULL,
    n INTEGER NOT NULL, PRIMARY KEY(tag_id,rank,live)
) WITHOUT ROWID;
DELETE FROM tag_usage;
INSERT INTO tag_usage
SELECT e.tag_id, coalesce(i.effective_rank,-1), i.deleted_at IS NULL, count(*)
FROM effective_tag_mat e JOIN image i ON i.id=e.image_id GROUP BY 1,2,3;

CREATE VIEW IF NOT EXISTS tag_usage_delta(tag_id,rank,live,n) AS SELECT * FROM tag_usage;
CREATE TRIGGER IF NOT EXISTS mat_usage_delta INSTEAD OF INSERT ON tag_usage_delta BEGIN
    INSERT INTO tag_usage VALUES(NEW.tag_id,NEW.rank,NEW.live,NEW.n)
    ON CONFLICT(tag_id,rank,live) DO UPDATE SET n=n+excluded.n;
    DELETE FROM tag_usage WHERE tag_id=NEW.tag_id AND rank=NEW.rank AND live=NEW.live AND n=0;
END;

CREATE TRIGGER IF NOT EXISTS mat_usage_attach AFTER INSERT ON effective_tag_mat BEGIN
    INSERT INTO tag_usage_delta SELECT NEW.tag_id,coalesce(effective_rank,-1),deleted_at IS NULL,1
    FROM image WHERE id=NEW.image_id;
END;
CREATE TRIGGER IF NOT EXISTS mat_usage_detach AFTER DELETE ON effective_tag_mat BEGIN
    INSERT INTO tag_usage_delta SELECT OLD.tag_id,coalesce(effective_rank,-1),deleted_at IS NULL,-1
    FROM image WHERE id=OLD.image_id;
END;
CREATE TRIGGER IF NOT EXISTS mat_usage_image_insert AFTER INSERT ON image BEGIN
    INSERT INTO tag_usage_delta SELECT tag_id,coalesce(NEW.effective_rank,-1),NEW.deleted_at IS NULL,1
    FROM effective_tag_mat WHERE image_id=NEW.id;
END;
CREATE TRIGGER IF NOT EXISTS mat_usage_image_delete AFTER DELETE ON image BEGIN
    INSERT INTO tag_usage_delta SELECT tag_id,coalesce(OLD.effective_rank,-1),OLD.deleted_at IS NULL,-1
    FROM effective_tag_mat WHERE image_id=OLD.id;
END;
CREATE TRIGGER IF NOT EXISTS mat_usage_image_update AFTER UPDATE OF effective_rank,deleted_at,id ON image
WHEN OLD.effective_rank IS NOT NEW.effective_rank OR (OLD.deleted_at IS NULL) <> (NEW.deleted_at IS NULL)
     OR OLD.id <> NEW.id BEGIN
    INSERT INTO tag_usage_delta SELECT tag_id,coalesce(OLD.effective_rank,-1),OLD.deleted_at IS NULL,-1
    FROM effective_tag_mat WHERE image_id=OLD.id;
    INSERT INTO tag_usage_delta SELECT tag_id,coalesce(NEW.effective_rank,-1),NEW.deleted_at IS NULL,1
    FROM effective_tag_mat WHERE image_id=NEW.id;
END;

CREATE TABLE IF NOT EXISTS smart_folder (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    parent_id  TEXT REFERENCES smart_folder(id),
    ord        INTEGER NOT NULL,
    query      TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    edited_at  INTEGER,
    deleted_at INTEGER
);

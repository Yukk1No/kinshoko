CREATE TABLE IF NOT EXISTS eagle_smart_folder (
    source_id       TEXT NOT NULL REFERENCES import_source(id) ON DELETE CASCADE,
    external_id     TEXT NOT NULL,
    smart_folder_id TEXT NOT NULL UNIQUE REFERENCES smart_folder(id),
    source_deleted  INTEGER NOT NULL DEFAULT 0 CHECK (source_deleted IN (0, 1)),
    source_query_hash TEXT NOT NULL,
    report          TEXT NOT NULL,
    PRIMARY KEY (source_id, external_id)
);

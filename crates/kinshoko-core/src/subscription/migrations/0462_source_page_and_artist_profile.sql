ALTER TABLE received_page ADD COLUMN source_page_verified INTEGER NOT NULL DEFAULT 0;
CREATE INDEX received_page_by_work ON received_page (source, work_id, library_id, page);

-- Keep the original receipt when a newly verified download occupies its old slot.
CREATE TABLE superseded_received_page (
    library_id  TEXT NOT NULL,
    source      TEXT NOT NULL,
    work_id     TEXT NOT NULL,
    page        INTEGER NOT NULL,
    image_id    TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    PRIMARY KEY (library_id, source, work_id, page, image_id)
);
CREATE INDEX superseded_received_page_by_work ON superseded_received_page (source, work_id);

CREATE TABLE artist_profile (
    source            TEXT NOT NULL,
    user_id           TEXT NOT NULL,
    name              TEXT,
    avatar_url        TEXT,
    bio               TEXT,
    detail_fetched_at INTEGER,
    detail_observed_at INTEGER,
    name_observed_at  INTEGER,
    avatar_observed_at INTEGER,
    PRIMARY KEY (source, user_id)
);

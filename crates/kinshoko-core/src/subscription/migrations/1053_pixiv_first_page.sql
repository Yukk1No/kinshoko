CREATE TABLE pixiv_first_page (
    owner_user_id TEXT NOT NULL,
    safe_mode INTEGER NOT NULL,
    feed TEXT NOT NULL,
    page TEXT NOT NULL,
    UNIQUE (owner_user_id, safe_mode, feed)
);

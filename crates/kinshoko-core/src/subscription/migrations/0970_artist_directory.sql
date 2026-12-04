-- 统一画师目录：本机看到的 pixiv 关注，按登录账号的 pixiv 用户 ID 分开存。

-- 目录投影的版本号，只增不减。订阅名单、关注名单与在 Kinshoko 里写的关注一变就加一。
-- `receipts` 是收图记录的版本号：收图记录一变就加一，目录按它决定要不要重算每条订阅的收图概况。
CREATE TABLE artist_directory_revision (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL,
    receipts INTEGER NOT NULL
);
INSERT INTO artist_directory_revision (id, revision, receipts) VALUES (1, 0, 0);

-- 每个账号读关注名单的进度。`committed_generation` 为空时还没有一次读完整的名单；
-- `candidate_generation` 是正在读的这一轮，读完整才换成已提交的一代。
CREATE TABLE pixiv_follow_sync (
    owner_user_id TEXT PRIMARY KEY,
    committed_generation TEXT,
    candidate_generation TEXT,
    last_full_sync_at INTEGER,
    last_head_check_at INTEGER,
    -- 上次读完整时公开与非公开两组第一页的指纹。
    heads TEXT
) WITHOUT ROWID;

-- 一代关注名单里的一位画师。`ordinal` 是这一组（公开或非公开）里 pixiv 给的先后；
-- `followed_at` 只在 pixiv 给出关注时间时才有；`preview_works` 是最多 3 个带分级的作品引用。
CREATE TABLE pixiv_follow_member (
    owner_user_id TEXT NOT NULL,
    generation TEXT NOT NULL,
    visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
    artist_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    observed_at INTEGER NOT NULL,
    followed_at INTEGER,
    name TEXT NOT NULL,
    avatar_url TEXT,
    preview_works TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (owner_user_id, generation, visibility, artist_id)
) WITHOUT ROWID;
CREATE INDEX pixiv_follow_member_order
    ON pixiv_follow_member (owner_user_id, generation, visibility, ordinal);

-- 在 Kinshoko 里关注或取消关注的画师。比它早开始的读取不能盖掉它；`revision` 记写入时的版本号。
CREATE TABLE pixiv_follow_write (
    owner_user_id TEXT NOT NULL,
    artist_id TEXT NOT NULL,
    followed INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    written_at INTEGER NOT NULL,
    PRIMARY KEY (owner_user_id, artist_id)
) WITHOUT ROWID;

-- 订阅名单不分账号；不论哪个入口改了它（含检查线程记下检查时间），目录都要重读。
CREATE TRIGGER artist_directory_subscription_insert AFTER INSERT ON subscription BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_subscription_update AFTER UPDATE ON subscription BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_subscription_delete AFTER DELETE ON subscription BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1 WHERE id = 1;
END;

-- 收图记录不论从哪里改（检查、手动收、移图与撤销），收图概况都要重算。
CREATE TRIGGER artist_directory_received_work_insert AFTER INSERT ON received_work BEGIN
    UPDATE artist_directory_revision SET receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_work_update AFTER UPDATE ON received_work BEGIN
    UPDATE artist_directory_revision SET receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_work_delete AFTER DELETE ON received_work BEGIN
    UPDATE artist_directory_revision SET receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_page_insert AFTER INSERT ON received_page BEGIN
    UPDATE artist_directory_revision SET receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_page_update AFTER UPDATE ON received_page BEGIN
    UPDATE artist_directory_revision SET receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_page_delete AFTER DELETE ON received_page BEGIN
    UPDATE artist_directory_revision SET receipts = receipts + 1 WHERE id = 1;
END;

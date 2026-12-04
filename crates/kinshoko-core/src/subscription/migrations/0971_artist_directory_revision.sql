-- 统一画师目录：凡是改了目录投影的提交都推进 `revision`。
-- 0970 的收图记录触发器只推进 `receipts`，界面按 `revision` 决定要不要重读，补收一页后看不到新的收图概况；
-- 画师资料（名字、头像）也在投影里，原来没有触发器。跑过 0970 的库在这里换掉旧触发器。

DROP TRIGGER IF EXISTS artist_directory_received_work_insert;
DROP TRIGGER IF EXISTS artist_directory_received_work_update;
DROP TRIGGER IF EXISTS artist_directory_received_work_delete;
DROP TRIGGER IF EXISTS artist_directory_received_page_insert;
DROP TRIGGER IF EXISTS artist_directory_received_page_update;
DROP TRIGGER IF EXISTS artist_directory_received_page_delete;

CREATE TRIGGER artist_directory_received_work_insert AFTER INSERT ON received_work BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_work_update AFTER UPDATE ON received_work BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_work_delete AFTER DELETE ON received_work BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_page_insert AFTER INSERT ON received_page BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_page_update AFTER UPDATE ON received_page BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_received_page_delete AFTER DELETE ON received_page BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
END;

CREATE TRIGGER artist_directory_profile_insert AFTER INSERT ON artist_profile BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1 WHERE id = 1;
END;
-- 资料每看到一次都会写一次；目录只用名字与头像，它们变了才算。
CREATE TRIGGER artist_directory_profile_update AFTER UPDATE ON artist_profile
WHEN OLD.name IS NOT NEW.name OR OLD.avatar_url IS NOT NEW.avatar_url BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1 WHERE id = 1;
END;
CREATE TRIGGER artist_directory_profile_delete AFTER DELETE ON artist_profile BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1 WHERE id = 1;
END;

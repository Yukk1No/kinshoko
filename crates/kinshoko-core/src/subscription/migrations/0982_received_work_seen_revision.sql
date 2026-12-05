-- 已看状态不进订阅页的收图概况，也没有别的目录投影字段读它；只改 `seen` 不应让概况统计缓存失效。
-- `UPDATE OF` 明确列出参与概况与收图记录的列；将来给 `received_work` 加投影字段时要连同这里一起审。
DROP TRIGGER IF EXISTS artist_directory_received_work_update;

CREATE TRIGGER artist_directory_received_work_update
AFTER UPDATE OF library_id, source, work_id, subscription_id, outcome, explicit, received_at
ON received_work BEGIN
    UPDATE artist_directory_revision SET revision = revision + 1, receipts = receipts + 1 WHERE id = 1;
END;

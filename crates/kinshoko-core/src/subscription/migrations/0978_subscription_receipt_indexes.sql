-- 订阅概况按订阅取最近几个作品；未读数只扫描还没看过的收图。
CREATE INDEX received_work_preview_by_subscription
ON received_work (subscription_id, received_at DESC, work_id DESC, library_id, source, explicit)
WHERE outcome = 'collected' AND subscription_id != '';

CREATE INDEX received_work_unread
ON received_work (library_id, source, work_id, explicit)
WHERE seen = 0 AND outcome = 'collected';

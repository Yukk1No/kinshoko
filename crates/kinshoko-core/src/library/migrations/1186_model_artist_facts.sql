-- 作者来自来源与人工填写。保留身份、人工决定、其他来源事实和打标完成状态。
DELETE FROM tag_fact
WHERE tag_id IN (SELECT id FROM tag WHERE namespace = 'artist')
  AND source GLOB 'model:*';

UPDATE vocabulary_revision SET value = value + 1 WHERE changes() > 0;

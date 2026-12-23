-- 多字段排序索引：支撑单库按导入时间、文件名、文件大小与分辨率的排序与 keyset 翻页。

CREATE INDEX IF NOT EXISTS image_browse_imported_at ON image(deleted_at, imported_at, seq);
CREATE INDEX IF NOT EXISTS image_browse_original_name ON image(deleted_at, original_name, seq);
CREATE INDEX IF NOT EXISTS image_browse_size ON image(deleted_at, size, seq);
CREATE INDEX IF NOT EXISTS image_browse_resolution ON image(deleted_at, width * height, seq);

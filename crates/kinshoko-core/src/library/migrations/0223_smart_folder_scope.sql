ALTER TABLE smart_folder ADD COLUMN scope_folder_id TEXT
  CHECK (scope_folder_id IS NULL OR length(scope_folder_id)>0);
ALTER TABLE smart_folder ADD COLUMN scope_smart_id TEXT
  CHECK (scope_smart_id IS NULL OR
    (length(scope_smart_id)>0 AND scope_folder_id IS NULL AND scope_smart_id<>id));

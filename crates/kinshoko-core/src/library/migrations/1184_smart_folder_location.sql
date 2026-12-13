-- Deleted roots keep their location for undo even after the ordinary folder is gone.
ALTER TABLE smart_folder ADD COLUMN folder_id TEXT CHECK (parent_id IS NULL OR folder_id IS NULL);

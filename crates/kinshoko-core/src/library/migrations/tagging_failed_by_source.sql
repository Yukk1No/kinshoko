CREATE INDEX IF NOT EXISTS tagging_failed_by_source
    ON tagging_state(source, image_id, failure)
    WHERE status = 'failed';

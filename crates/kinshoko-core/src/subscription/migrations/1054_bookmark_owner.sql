-- Existing baselines have no verifiable owner. Rebuild both feeds on the next check.
ALTER TABLE subscription ADD COLUMN bookmarks_owner_id TEXT;

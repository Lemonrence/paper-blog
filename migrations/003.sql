ALTER TABLE scheduled ADD COLUMN job_id TEXT NOT NULL DEFAULT '';
ALTER TABLE scheduled ADD COLUMN failure_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scheduled ADD COLUMN next_retry_at TEXT;
ALTER TABLE scheduled ADD COLUMN last_error TEXT;
UPDATE scheduled SET job_id = lower(hex(randomblob(16)));
PRAGMA user_version=3;

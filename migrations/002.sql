CREATE TABLE IF NOT EXISTS history(id TEXT NOT NULL, revision INTEGER NOT NULL, content TEXT NOT NULL, PRIMARY KEY(id, revision));
CREATE TABLE IF NOT EXISTS scheduled(id TEXT PRIMARY KEY, due TEXT NOT NULL, content TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS schedule_due ON scheduled(due);
PRAGMA user_version=2;

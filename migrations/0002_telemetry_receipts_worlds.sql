-- Existing events have no trustworthy receipt time; retention falls back to
-- their parent session's last_seen_at until they expire.
ALTER TABLE events ADD COLUMN received_at TEXT;
CREATE INDEX IF NOT EXISTS idx_events_received_at ON events(received_at);

CREATE TABLE IF NOT EXISTS session_world_time (
  session_id TEXT NOT NULL,
  world TEXT NOT NULL,
  active_seconds REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, world),
  FOREIGN KEY (session_id) REFERENCES sessions(id)
);

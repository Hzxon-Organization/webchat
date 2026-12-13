-- 29: the landing line (R-112). Each row is a pull request someone sent to Land, in the line of its
-- repository and the branch it merges into, oldest first. The token of whoever sent it updates and
-- merges it. An event says why one left the line.
CREATE TABLE IF NOT EXISTS webchat.land_line (
  pull_id    TEXT PRIMARY KEY,
  repo       TEXT NOT NULL,
  base       TEXT NOT NULL,
  number     INTEGER NOT NULL,
  title      TEXT NOT NULL,
  url        TEXT NOT NULL,
  user_id    INTEGER NOT NULL REFERENCES webchat.users(id) ON DELETE CASCADE,
  method     TEXT NOT NULL,
  joined_at  BIGINT NOT NULL,
  -- The head whose checks it waits for, and since when: a head with no checks lands only after a while.
  head       TEXT,
  head_at    BIGINT NOT NULL DEFAULT 0,
  -- When the line last asked GitHub to update the branch, which GitHub does in the background.
  updated_at BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS land_line_by_line ON webchat.land_line (lower(repo), base, joined_at);
ALTER TABLE webchat.github_events ADD COLUMN IF NOT EXISTS detail TEXT;

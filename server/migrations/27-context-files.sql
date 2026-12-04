-- 27: a team's context library (R-091, D-197). An upload a member keeps for the library stays until
-- a member deletes it, never expires and outlives its uploader's account. Its sealed entry, in the
-- library doc, names it; the server knows only its chat, uploader, size and time.
ALTER TABLE webchat.files ADD COLUMN IF NOT EXISTS kept BOOLEAN NOT NULL DEFAULT false;

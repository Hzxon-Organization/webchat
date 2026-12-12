-- 28: a pairing can name the agent account it replaces (R-4), sealed under the pairing code, so the
-- owner's page reads it and the server does not.
ALTER TABLE webchat.pairings ADD COLUMN IF NOT EXISTS replaces TEXT;

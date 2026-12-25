-- 33: the account that first used each browser's push key, which stays its account (D-140).
CREATE TABLE IF NOT EXISTS webchat.push_keys (
  p256dh  TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES webchat.users(id) ON DELETE CASCADE
);
INSERT INTO webchat.push_keys (p256dh, user_id)
SELECT p256dh, user_id FROM webchat.push_subscriptions ORDER BY created_at
ON CONFLICT DO NOTHING;
-- A row that is not its key's account's goes, as does one whose key no browser writes that way.
DELETE FROM webchat.push_subscriptions s
WHERE s.p256dh !~ '^[A-Za-z0-9_-]{86}[AEIMQUYcgkosw048]$'
  OR EXISTS (SELECT 1 FROM webchat.push_keys k WHERE k.p256dh = s.p256dh AND k.user_id <> s.user_id);

-- 32: a check-in also looks for messages of the last seconds that committed late (D-048), and found
-- them by reading the whole table (D-272).
CREATE INDEX IF NOT EXISTS messages_by_time ON webchat.messages (created_at);

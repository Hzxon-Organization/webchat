-- 30: a linked repository posts nothing into a channel (D-264), so a link names no channel, and
-- deleting a channel no longer unlinks a repository.
ALTER TABLE webchat.project_repos DROP COLUMN IF EXISTS conversation_id;

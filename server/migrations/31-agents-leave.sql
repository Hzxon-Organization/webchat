-- 31: an agent is in a team or group only while its owner is (D-044), so this takes out those that
-- stayed behind. A chat that loses one gets a new key from a member who is still in it.
WITH gone AS (
  DELETE FROM webchat.members m USING webchat.conversations c, webchat.users u
  WHERE c.id = m.conversation_id AND c.type <> 'direct' AND u.id = m.user_id AND u.agent_owner IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM webchat.members o WHERE o.conversation_id = c.id AND o.user_id = u.agent_owner)
  RETURNING m.conversation_id, m.user_id
), copies AS (
  DELETE FROM webchat.conversation_keys k USING gone g
  WHERE k.conversation_id = g.conversation_id AND k.user_id = g.user_id
)
UPDATE webchat.conversations SET needs_new_key = true
WHERE key_id IS NOT NULL AND id IN (SELECT conversation_id FROM gone);
DELETE FROM webchat.project_members m USING webchat.users u
WHERE u.id = m.user_id AND u.agent_owner IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM webchat.project_members o WHERE o.project_id = m.project_id AND o.user_id = u.agent_owner);

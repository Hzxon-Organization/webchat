-- 34: the tab that holds a section's lock, so two tabs of one account never write over each other (D-081).
ALTER TABLE webchat.doc_locks ADD COLUMN IF NOT EXISTS tab TEXT;

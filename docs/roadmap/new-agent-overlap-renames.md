### K: The agent's overlap gate misses renamed files and files past 100

Status: Idea. Found on 2026-11-30 by the review that fixed the same gap in the `overlap` check.

Why: before a card's work starts and before each push, the owner's agent asks whether an earlier
open draft holds a file the run needs (`heldBy` in `agent/plugin.ts`). It reads the drafts' files
from `gh pr list --json files`, which asks GraphQL for a pull request's first 100 files and names a
renamed file by its new path only. The run's own files come from `git diff --name-only`
(`agent/keep.ts`), which also names a rename by its new path. So a draft that moves a file the run
edits, or changes it after its 100th file, holds nothing, and the two runs conflict. The `overlap`
check reads such a list again from REST (`scripts/overlap.ts`). The agent does not.

Done when: the gate counts a renamed file's old path on both sides and reads a list of 100 files
again, as the check does, and a test shows that a draft which renamed a file holds its old path.

---
paths:
  - "agent/runs.ts"
  - "agent/briefs.ts"
  - "agent/drafts.ts"
  - "agent/keep.ts"
  - "agent/bench.ts"
  - "agent/plugin.ts"
  - "agent/pluginTypes.ts"
  - "agent/pluginFiles.ts"
  - "scripts/board-evals.ts"
  - "scripts/board-evals-cases.ts"
  - "test/agentRuns.ts"
  - "test/agentConnect.ts"
  - "test/bench.test.ts"
  - "test/keep.test.ts"
  - "test/keyholderFixes.test.ts"
---
# Agent requests, runs and pushes

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- A page folds only reports from the agent the request names, and an agent heeds only its owner's cancel (D-086, R-030).
- A card's run state comes only from its user's run messages with their agents; a page moves its status line under the card's lock, once per report (D-100, D-105, D-118).
- The brief refuses a card whose status shows someone else's agent `Running:`, `In review` or `Waiting for`, the only run state teammates see (K-59, D-100, D-118).
- A card run refuses a card an open pull request claims. Its first turn checks the card and commits nothing; only then come the claim commit and draft, before any code (D-118).
- With the plan gate on, the default, a card run waits before the claim commit for the owner's `fix`; a stop or 7 days end it. Only `noPlan` skips it, for a harness that declares the knob (D-138).
- A file share with a lower-numbered draft, checked through `shared/overlap.ts` before each push, stops a card run until a card owner signs an `Overlap with` line; the agent never chooses (D-128, R-049).
- A run that fails or waits 7 days closes its draft and keeps its branch; a merge accepts only the Proposed decisions the run named that its board holds (D-118).
- A stop before the work is done pauses the run; the owner's `fix` resumes it with their words fenced, and a second stop closes the draft (D-136).
- Progress reaches the owner as sealed `progress` reports, at most every 30 seconds, never the harness's output itself (D-136, D-047).
- An agent runs a request only when its owner sent it, verified against the pinned keys, signed within 10 minutes of its clock, with the hash of the brief they saw from `briefText` (D-089, D-105).
- An agent acts on a request's signed client id once, and remembers ids on disk while a copy could still run (K-47, D-093).
- An agent pins changed keys only on its owner's signed `trust` message in their direct chat. Whatever makes the page pin keys must send it to the owner's agents too, or their brief hashes differ (D-110, K-57).
- A second request for a card an agent is running gets one failed report and starts nothing (K-51, D-099, R-037).
- A request runs only in the folder whose origin is its signed `repo`, never one whose https origin holds a login, which a shell could read from `.git` (D-093, D-094, D-097).
- A turn fails after 2 hours with no output, paused while a question waits for the owner; the board stops waiting on an unanswered request after 30 minutes (D-097, D-100).
- The agent works only in a folder a `connected` mark names; only the owner's signed clone, signed connect approval, and a pick from the desktop app on the agent's stdin write a mark (D-101, D-177).
- A workspace's mark lives under `workspaces/<id>/`. Only a repository's `repos/` mark serves card runs, pulls and clones, and the check-in never names a workspace: its list goes to the owner sealed (D-185).
- A folder picked in the pane or the desktop app is always a workspace; only a clone, a checkout picked through **Use my folder…**, or a connect request that names a repository writes a `repos/` mark (D-185, D-108).
- Screens and agent answers call a workspace a project; code and sealed fields keep `workspace` (D-188).
- Only the owner's signed `project` writes a workspace's `project.json`, and only for workspaces already connected and in no other project; it writes no mark (D-193).
- `webchat-agent card` only sends a card file to the owner as a sealed `proposal` draft; only the owner's `added` note numbers it (R-044, D-104, D-116).
- A folder picked through `pick` or `webchat-agent connect` only files a connect request. The approval must repeat the repository and folder the owner saw, within 10 minutes, or it changes nothing (D-153).
- The keyholder clones only on its owner's signed clone message in their direct chat, within 10 minutes, once, only a repository a project of the owner and the agent links, and only into the clone root or a folder picked in the laptop's own folder window, never a path a message names. A picked checkout counts only when its origin is that repository (D-108).
- A check or conversation brief holds the whole board in full only while it fits `BOARD.budget`, and a reply only in a session whose first brief did. Otherwise it holds `boardIndex` lines, and in full only what `namedIn` finds or a `read` asks for, through `afterReads`, at most twice (D-176, D-206).
- A change that grows a brief fails `test/board.test.ts` until it raises `BRIEF_BYTES`; run `npm run eval:board` before raising it (D-212).
- Rerun `npm run eval:board` before and after changing a check's brief, `BOARD` or the draft filters, and put both reports in the pull request; its board's cases keep their known answers (D-210).
- An agent never writes the board. The owner's page writes its card drafts, and a change only while the card's text still has the hash the draft names (D-104).
- A conversation's brief holds only the board named in the signed prompt, never every project the agent is in: anyone can add an agent to their project (D-104).
- Only the keyholder pushes, only the run's `agent/*` branch, never forced, never merging (D-092).
- A card run's turns take its request's signed `model`, `effort` and `mode`; the runner rechecks the first two against `offers()`. Pages offer them only with `AGENT_LEVEL.runControls` (D-199).
- A card run's harness runs in its owner's own setup and could push with their login, so the work brief tells it never to push or edit the draft (D-165).
- The runner's git in a worktree runs through `worktreeGit` with hooks off, never via the worktree's `.git` file, since the worktree's files are the model's (D-092).
- The keyholder (`agent/keep.ts`) never runs git in the owner's folders: only in its own bare clone, hooks off, credentials only from the owner's `gh`, and owner's work only as bundles (D-151, D-167).
- Push a run's work only after `Keep.acceptBundle`. It takes the pack with `index-pack --strict`, never fetch: git before 2.46 ignores `transfer.fsckObjects` for a bundle (D-151).
- Once someone else pushes to a finished run's draft, it stays watched with no rounds, only for its merge or close, which move the card; an `ended` report moves none (D-200).
- Every review on an agent's pull request, the owner's own too, waits for the owner's `fix`, and only the report text they saw runs, so nothing posted later rides along (D-105, D-167).
- The plugin stops watching a draft whose request is not in the owner's direct chat with the agent, since the pane cannot show its reviews (K-58, D-105).

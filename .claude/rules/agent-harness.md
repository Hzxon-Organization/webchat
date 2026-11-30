---
paths:
  - "agent/**"
  - "test/agent*.ts"
---
# Harnesses and linking

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- The owner names the harness, signed, in each request; the keyholder keeps no default. A request naming none runs on the first linked harness, and a session's replies keep the harness that started it (docs/decisions/new-harness-pick.md).
- Only a harness the owner linked runs (`SetupChoice.linked`), minus the older `off`. After an agent's first start, nothing links itself (docs/decisions/harness-linking.md).
- With no harness linked, every request fails with `NONE_LINKED`. Test an empty list apart, since `every` is true for it (docs/decisions/harness-linking.md).
- `webchat-agent link` and `connect` only file a request. The approval acts only on what the agent recorded, on the owner's signed word in their direct chat, within 10 minutes, once (docs/decisions/harness-linking.md).
- The finder looks only in absolute folders; a relative one would be a place the model writes (D-097).
- Claude Code's turn always runs `claude -p --input-format stream-json --restricted` with the plugin's `--settings`, rewritten before each process: a plain `-p` loads the repository's hooks and `.mcp.json` (D-097).
- That settings file keeps `sandbox.failIfUnavailable`, `permissions.blockReadsOutsideWorkingDirectories` and a `deny` per credential variable, or the shell may run unsandboxed, read the keychain or inherit tokens (D-097).
- Never set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` there: it makes every sandboxed command ask (D-097).
- Text a teammate wrote reaches the harness's turn only on its stdin, never in its arguments, which `ps` shows (D-097).
- A harness adapter (`agent/harness.ts`) owns the turn, its warning and its setup; `plugin.ts` never names a harness (docs/roadmap/new-harness-adapter.md).
- An ACP agent's command comes only from `agent/acp-agents.ts`: a file name, never a path or launcher, with args that skip the owner's settings and MCP servers unless `HARNESS_WARNING` names it (docs/decisions/acp-adapter.md, docs/decisions/new-hermes-unconfined.md).
- An ACP turn is refused while a `refuseFiles` entry exists in the working folder, checked before every turn (docs/decisions/acp-adapter.md).
- An ACP turn's text goes only over the protocol, and its answer only through `submit_answer`. Its permission requests get `judge`'s answer, never an `*_always` option (docs/decisions/harness-approvals.md).
- `refusal()` says only why this laptop cannot run a harness. `warning()` says what its sandbox lets the shell read, and stops nothing (docs/decisions/harness-rulebook.md).
- Codex runs with each of the owner's MCP servers off by name, hooks off and `shell_environment_policy.inherit="core"`; `-c` merges and never replaces (docs/decisions/harness-approvals.md).
- A run loads of the owner's Claude setup only what their signed `setup` chose: CLAUDE.md and copies, never links, of chosen skills. Never their settings, hooks, MCP servers, plugins or permission rules (D-115).
- Write attribution in the object form only: a `-p` run drops a settings file that fails validation (D-115).
- The level is a set of bits: test it with `runsCards` and `takesSetup`, never `>=` (D-115).
- A knob is declared only when the adapter honors it inside the sandbox, with no change of permission or sandbox mode. Permission mode, plugins, hooks and MCP servers are never knobs, except `own` (D-157).
- What a harness offers reaches only its owner, sealed in `setupState` (D-115).
- Own setup (`Turn.own`) runs only a conversation whose signed prompt says `own` and whose signed `SetupChoice.own` names that harness: never a card run, fix round, Check again or `webchat-agent card` (D-157).
- Own setup works in the connected folder and never stores it as `scratch`, which an ended conversation removes. Only a signed hand over moves a conversation between setups (D-157, docs/decisions/new-setup-switch.md).
- An own-setup turn loads nothing of WebChat's but the approval endpoint, and the rulebook does not judge its asks (D-157, docs/decisions/new-codex-own-setup.md).
- An own-setup answer's overlap note blocks nothing, since the session claims nothing (docs/roadmap/new-own-session-overlap.md).
- Codex's models come only from its own `model/list`; with none read, offer none and run Codex's default (docs/decisions/new-codex-own-setup.md).

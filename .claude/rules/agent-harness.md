---
paths:
  - "agent/harness.ts"
  - "agent/harnesses.ts"
  - "agent/claude.ts"
  - "agent/codex.ts"
  - "agent/acp.ts"
  - "agent/acp-agents.ts"
  - "agent/answer.ts"
  - "agent/runner.ts"
  - "agent/rpc.ts"
  - "agent/bench.ts"
  - "agent/plugin.ts"
  - "test/agent.test.ts"
  - "test/agentHarness.ts"
  - "test/claudeLimits.test.ts"
  - "test/agentServe.ts"
  - "test/ownSetup.test.ts"
  - "test/runnerFixes.test.ts"
  - "test/acp.test.ts"
---
# Harnesses and linking

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- While `SANDBOX.on` is false, the default, every turn runs in its owner's own setup (`Turn.own`), a card's in its request's signed mode, else `auto` (D-199). Decide own setup and mode only in `turnSetup`. The restricted path below stays behind that one switch, and `test/agent.test.ts` turns it on so its tests still run (D-165).
- The owner names the harness, signed, in each request; the keyholder keeps no default. A request naming none runs on the first linked harness, and a session's replies keep the harness that started it (D-119).
- Only a harness the owner linked runs (`SetupChoice.linked`), minus the older `off`. After an agent's first start, nothing links itself (D-152).
- With no harness linked, every request fails with `NONE_LINKED`. Test an empty list apart, since `every` is true for it (D-152).
- `webchat-agent link` and `connect` only file a request. The approval acts only on what the agent recorded, on the owner's signed word in their direct chat, within 10 minutes, once (D-152).
- The finder looks only in absolute folders; a relative one would be a place the model writes (D-097).
- A restricted turn of Claude Code always runs `claude -p --input-format stream-json --restricted` with the plugin's `--settings`, rewritten before each process: a plain `-p` loads the repository's hooks and `.mcp.json` (D-097).
- That settings file keeps `sandbox.failIfUnavailable`, `permissions.blockReadsOutsideWorkingDirectories` and a `deny` per credential variable, or the shell may run unsandboxed, read the keychain or inherit tokens (D-097).
- Never set `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` there: it makes every sandboxed command ask (D-097).
- Text a teammate wrote reaches the harness's turn only on its stdin, never in its arguments, which `ps` shows (D-097).
- A harness adapter (`agent/harness.ts`) owns the turn, its warning and its setup; `plugin.ts` never names a harness (R-043).
- An ACP agent's command comes only from `agent/acp-agents.ts`: a file name, never a path or launcher, with args that skip the owner's settings and MCP servers unless `HARNESS_WARNING` names it. An own-setup turn leaves out those isolation args and the credential filter, never `args` itself (D-135, D-134, D-165).
- A restricted ACP turn is refused while a `refuseFiles` entry exists in the working folder, checked before every turn. An own-setup turn is not, and a flag that confines the agent, such as `--sandbox`, goes in `isolation`, never `args` (D-135, D-165).
- An ACP turn's text goes only over the protocol, and its answer only through `submit_answer`. Its permission requests get `judge`'s answer, or in own setup the owner's, but for `submit_answer`; never an `*_always` option (D-120, D-165).
- An own-setup ACP turn sets its mode, model and thinking level only through `session/set_config_option`, to a value its session lists. A restricted turn sets none (D-199).
- `refusal()` says only why this laptop cannot run a harness. `warning()` says what its sandbox lets the shell read, and stops nothing (D-121). An ACP agent's `warning()` shows only while `SANDBOX.on`, since no harness has a sandbox otherwise (D-165).
- A restricted Codex turn runs with each of the owner's MCP servers off by name, hooks off and `shell_environment_policy.inherit="core"`; `-c` merges and never replaces (D-120).
- A restricted run loads of the owner's Claude setup only what their signed `setup` chose: CLAUDE.md and copies, never links, of chosen skills. Never their settings, hooks, MCP servers, plugins or permission rules (D-115).
- Write attribution in the object form only: a `-p` run drops a settings file that fails validation (D-115).
- The level is a set of bits: test it with `runsCards` and `takesSetup`, never `>=` (D-115).
- A knob is declared only when the adapter honors it inside the sandbox, with no change of permission or sandbox mode. Permission mode, plugins, hooks and MCP servers are never knobs, except `own` (D-157) and `talk` (R-079). Every adapter declares `own`; Claude Code declares `claudeMd`, `skills` and `noAttribution` only with `SANDBOX.on`, since own setup ignores them (D-165).
- What a harness offers reaches only its owner, sealed in `setupState` (D-115).
- With `SANDBOX.on`, own setup runs only a conversation whose signed prompt says `own` and whose signed `SetupChoice.own` names that harness: never a card run, fix round, Check again or `webchat-agent card` (D-157).
- Own setup works in the connected folder and never stores it as `scratch`, which an ended conversation removes. Only a signed hand over moves a conversation between setups. With the sandbox off, a conversation that started restricted fails with a request to start a new one (D-157, D-162, D-165).
- An own-setup turn with a repository fetches its default branch through `fetchBase` into the folder's `refs/remotes` only, never moving the owner's branch or files, and its first brief names that ref (D-207).
- An own-setup turn loads nothing of WebChat's but the approval endpoint, or an ACP turn's `submit_answer` server, and the rulebook does not judge its asks (D-157, D-161, D-165).
- An own-setup answer's overlap note blocks nothing, since the session claims nothing (R-074).
- Codex's models come only from its own `model/list`; with none read, offer none and run Codex's default (D-161).
- An adapter declares `talk` only when its arguments run `Turn.talk` with no tool, none of the owner's setup, no MCP server and no session kept, and it can show so. Claude Code passes `--tools ""` and refuses the answer unless its `init` line lists no tool but `StructuredOutput`. Codex and ACP agents cannot, so they never declare it (D-169, R-079).
- A talk-only turn runs in an empty folder the runner makes for it and removes after, never one of the owner's, and its process ends with it (D-169, R-079).
- The usage chip's share and the limit bars come only from `claudeAbout` reading `unifiedWindows` of Claude Code's `rate_limit_event` (`utilization`, `resetsAt`, and `seven_day_overage_included` for the Fable row), which its docs leave out; check that line again after a Claude Code update. The context size comes from the `result` line's `modelUsage` `contextWindow` (D-190, K-101).
- `--chrome` goes only on the own-setup path of `claudeArgs`, never on a restricted or talk-only turn (D-174).
- Codex and ACP are never told `acceptForSession`, an amendment or `allow_always` (D-120).
- The usage chip reads `unifiedWindows` from Claude Code's `rate_limit_event`, which its docs leave out. Keep `noteLimitsGone` and `test/claudeLimits.test.ts` when you touch the reader, and prefer the SDK's `usage_report` once it is stable and arrives without a prompt (D-190, K-101).

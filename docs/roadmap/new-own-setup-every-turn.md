### R: Every turn runs in its owner's own harness setup

Status: Ready. Asked by the owner on 2026-11-30 (docs/decisions/new-sandbox-off.md).

The agent should feel like the harness its owner already uses. Today only a typed question can run
in the owner's own setup, and only after they turn it on for a harness (D-157). A card run, a fix
round, Check again and `webchat-agent card` run in WebChat's sandbox, with none of the owner's
settings, hooks, plugins or MCP servers.

It covers every turn of every linked harness:

- Claude Code and Codex run a card's turns as `Turn.own` does today, in the card's worktree.
- A card run has no mode picker, so it runs in Auto, the mode the page picks first in own setup.
- Hermes and Antigravity gain an own-setup path in the ACP adapter: no credential filter on their
  environment, no isolation arguments, and their permission requests go to the owner with no
  rulebook in front. `submit_answer` stays, since an ACP turn answers only through it.
- Antigravity still refuses a folder that holds `.agents/mcp_config.json`.
- The sandbox, the rulebook and the restricted arguments stay in the code behind one switch, with
  their tests, and nothing uses them.
- The page drops the choice between restricted and own setup, and the per-harness switch in Agent
  settings. The README says what a run can now reach.

A card run then has no browser lab, so it sends no screenshots (D-122, D-125), and the owner's
picks of CLAUDE.md, skills and attribution no longer apply: their own settings decide.

Done when a card run and a conversation with each of the four harnesses run with the owner's own
setup, a card run asks only what Auto leaves open, and the tests of the restricted path still pass
with the switch on.

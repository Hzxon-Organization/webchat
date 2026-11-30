### D: Every turn runs in its owner's own harness setup, with no sandbox of WebChat's

Status: Proposed. It changes D-097, D-115, D-157 and docs/decisions/new-setup-switch.md.

Every turn of every linked harness runs as its owner runs that harness in a terminal: a card run,
a fix round and a conversation alike, with their settings, hooks, plugins, MCP servers and
permission rules. A card run uses Auto. WebChat's sandbox, rulebook and restricted arguments stay
in the code behind one switch, and nothing uses them. The page offers no restricted setup. Two
things stay: Antigravity refuses a folder with `.agents/mcp_config.json`, and an ACP turn answers
only through `submit_answer`. Why: the owner wants the agent to work like the harness itself, and
T3 Code runs agents the same way, as the user with no sandbox.

Cost: a teammate's card, or a file in the repository, can steer a harness that reads the owner's
files and uses their logins. The owner's signed request and the brief they saw are the only check.
A card run has no browser lab, so no screenshots, and the picks of D-115 no longer apply.

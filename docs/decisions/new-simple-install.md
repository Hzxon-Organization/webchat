### D: The agent runs as its owner in one process, and the locked room is out of use

Status: Proposed. It changes D-085, D-151, D-154 and D-155.

The agent is one process that runs as its owner, started by a login service. It holds the agent's
keys in the owner's folder and runs the harnesses itself. Setup makes no account or group, runs
nothing as root and asks for no password. `webchat-agent update` follows the server's release as
the owner. The locked room's code and tests stay in the repository, and no command reaches them.
A laptop with a room removes it with `webchat-agent uninstall` and pairs again; nothing is moved.
Why: a harness installs with one line and no administrator, and the room has no Windows version.
With no sandbox (docs/decisions/new-sandbox-off.md), a session already reads the owner's folders.

Cost: a session can read the agent's keys and act as the agent in WebChat, and can replace the
agent's program. A laptop's other accounts are kept out only by the folder's mode. Every laptop
that has the agent must install it again.

---
paths:
  - "agent/**"
  - "test/agent*.ts"
---
# Agent accounts, setup, the locked room and the updater

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- An agent is a member account that never makes keys. Its secrets stay in the role account's folder, behind the serving keyholder's one `watch.lock` (D-085, D-094, D-151).
- The keyholder is the one host of `Plugin`; `plugin.ts` never names a harness or a command of its host (D-141).
- The server counts an agent online for 2 minutes after a check-in, a person for 1, in `toUserDTO` and the fingerprint alike (R-066).
- Setup changes nothing before its one question, asked on `/dev/tty` because stdin is the `curl … | sh` script (D-155).
- Setup never changes a security setting; it prints the fix. It installs only git, `bubblewrap`, `socat` and the harness's own installer (D-155).
- Setup pairs before it installs anything, since a pairing code lapses after 10 minutes (R-066).
- Every value in a systemd unit or launchd plist goes through `systemdUnit` or `launchdPlist`, which escape it (R-066).
- An agent's account comes only from pairing. The server sees only the code's SHA-256 and HMAC proofs, and each side pins the keys the code proved (D-093).
- The picks at pairing are sealed under a key from the code; the server never holds a harness name (D-152).
- Nothing secret crosses the keyholder's socket (`agent/room.ts`) and nothing on it carries authority, since any process of the owner can connect. Check every reply as data (D-151).
- One runner of the same version holds the socket; the updater may ask only `busy`. Lines are capped at 4 MiB, and a transfer id is good once, for 10 minutes (D-151).
- Pairing never crosses the socket: a code from another WebChat account would make that account the owner (D-151).
- The rulebook runs in the runner (`LocalBench.turn`); the keyholder's `Permits` only caps, grants and asks (D-151).
- The keyholder runs only root-owned programs, with a PATH of root-owned folders only, never Homebrew's (D-151).
- Root commands write through stdin into a root-only folder by rename (`put`, `putAs`), never through a file the owner could swap. The program is installed only from bytes matching the hash setup took at its start (D-151).
- Only setup's sudo pairs the keyholder. `webchat-agent pair` reads the code and picks from stdin, never an argument, and runs only as the role account (D-151).
- The keyholder starts only after `selfProblem` passes, and sets umask 077 (D-151).
- Setup deletes `_webchat` and its groups only when they carry its own mark. One owner per laptop (D-151).
- `doctor` and setup read the `status` fields, never its text. A field the agent cannot know yet is left out, not guessed (D-151).
- The updater trusts only root-owned `update.json` and the release address in `AGENT_RELEASES`, never one the server names. A release that is not `x.y.z` is refused (D-154).
- The updater never uses a GitHub login and never opens the role account's files. Any failed check keeps the old program (D-154).
- The updater restarts the keyholder only when idle or after 24 hours busy, and restores the old program if the new one does not answer within 2 minutes (D-154).
- The keyholder service never exits on a refused sign-in: each launchd restart uses up the rate limit the next pairing needs (D-068, docs/roadmap/new-removed-agent-restart.md).

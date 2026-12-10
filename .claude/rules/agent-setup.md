---
paths:
  - "agent/index.ts"
  - "agent/setup.ts"
  - "agent/start.ts"
  - "agent/socket.ts"
  - "agent/room.ts"
  - "agent/update.ts"
  - "agent/lockroom.ts"
  - "agent/install.sh"
  - "agent/sea.json"
  - "agent/api.ts"
  - "agent/client.ts"
  - "agent/plugin.ts"
  - "test/agentSetup.ts"
  - "test/agentPairing.ts"
  - "test/agentAccount.ts"
  - "test/agentRunner.ts"
  - "test/setup.test.ts"
  - "test/update.test.ts"
  - "test/lockroom.test.ts"
  - "test/install.test.ts"
  - "test/room.test.ts"
  - "test/fakeRoom.ts"
  - "test/pipe.test.ts"
---
# Agent accounts, setup and the updater

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- An agent is a member account that never makes keys. It runs as its owner, in one process, and its files stay in `WEBCHAT_AGENT_HOME` (`~/.webchat`) with mode 700, behind one `watch.lock` (D-085, D-094, D-166).
- `startAgent` in `agent/start.ts` is the whole agent, callable without the login service: the desktop app runs it as `webchat-agent desktop`, a child process, since Electron's Node is not 26 (D-166, D-168).
- The desktop app hands its agent a pairing code in `WEBCHAT_PAIRING`, never in the arguments, and `desktop` deletes it before any harness starts (D-168).
- Only `desktop` reads its stdin, as folder picks from the app (`picks`); no harness inherits it, since each gets pipes of its own (D-177).
- `desktop` exits when its stdin ends, which is the app gone even if killed: a leftover agent holds the keyholder's socket, so the app's next agent never starts (D-168).
- `agentSocket` in `agent/socket.ts` is where the agent and the desktop app both look for the agent; on Windows it is a named pipe, which `Room.listen` neither creates a folder for nor chmods (D-168).
- On Windows the pipe's name and key live in `<home>/pipe`, new at each start (`newPipe`). Read the name at each connection, never once, and never derive it from anything another account knows (D-215).
- A hello carries a nonce, and a client heeds only a keyholder whose `proof` matches the pipe's key (`proves`). The agent writes nothing on a connection before its hello (D-215).
- `startAgent` is the one host of `Plugin`, and sets umask 077; `plugin.ts` never names a harness or a command of its host (D-141).
- The server counts an agent online for 2 minutes after a check-in, a person for 1, in `toUserDTO` and the fingerprint alike (R-066).
- Setup makes no account or group, runs nothing as root or with `sudo`, and asks for no password. It installs only a missing harness, with that harness's own installer (D-155, D-166).
- Setup installs no `gh` and signs nobody in: it checks the owner's own `git` and `gh` and says what to run (D-167).
- Setup changes nothing before its one question, asked on `/dev/tty` because stdin is the `curl … | sh` script (D-155).
- Setup never changes a security setting; it prints the fix (D-155).
- Setup pairs before it installs anything, since a pairing code lapses after 10 minutes (R-066).
- Every value in a systemd unit or launchd plist goes through `systemdUnit` or `launchdPlist`, which escape it (R-066).
- An agent's account comes only from pairing. The server sees only the code's SHA-256 and HMAC proofs, and each side pins the keys the code proved (D-093).
- The picks at pairing are sealed under a key from the code; the server never holds a harness name (D-152).
- Nothing secret crosses the agent's socket (`agent/room.ts`) and nothing on it carries authority, since any process of the owner can connect. Check every reply as data (D-151).
- Pairing never crosses the socket: a code from another WebChat account would make that account the owner (D-151).
- The rulebook runs in the runner (`LocalBench.turn`); the keyholder's `Permits` only caps, grants and asks (D-151).
- One runner of the same version holds the socket; the updater may ask only `busy`. Lines are capped at 4 MiB, and a transfer id is good once, for 10 minutes (D-151).
- `doctor` and setup read the `status` fields, never its text. A field the agent cannot know yet is left out, not guessed (D-151).
- The updater takes the release address pinned in the program, `AGENT_RELEASES`, never one the server or a file names. A release that is not `x.y.z` is refused (D-154).
- The updater never uses a GitHub login. Any failed check keeps the old program, and a new one that does not answer within 2 minutes is put back (D-154).
- The updater restarts the agent only when no card runs, however long that takes (D-154).
- A laptop with the locked room is not moved: setup refuses, and `uninstall` removes the room with the administrator's password one last time. No other command runs the room's plans in `agent/lockroom.ts`, and uninstall deletes `_webchat` and its groups only when they carry setup's mark (D-151, D-166).
- The room's old services must never exit: `keyholder` and `runner` idle, and the keyholder answers on the room's socket so its root updater keeps the new program (D-166).
- A service never exits on a refused sign-in: each restart uses up the rate limit the next pairing needs (D-068, K-87).

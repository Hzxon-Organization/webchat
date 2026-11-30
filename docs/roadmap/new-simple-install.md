### R: The agent installs as one program that runs as its owner

Status: Blocked. Waits for docs/roadmap/new-own-setup-every-turn.md. Asked by the owner on
2026-11-30 (docs/decisions/new-simple-install.md, docs/decisions/new-own-github-login.md).

Setup asks for an administrator's password, makes the hidden account `_webchat`, installs two
system services and a login service, and asks for a second GitHub sign-in. A laptop without an
administrator cannot run the agent, and Windows has no version of any of it. A harness installs
with one line and runs as its owner. The agent should too.

It covers:

- One process as the owner holds the keys and runs the harnesses, as `webchat-agent dev` does
  today. The shipped program may run it, and a login service starts it: a LaunchAgent on a Mac, a
  `systemd --user` unit on Linux.
- The agent's account and its files live in the owner's folder. Setup makes no account or group
  and runs nothing with `sudo`.
- The agent uses the owner's own `git` and `gh` login. Setup installs no `gh` and asks for no
  device sign-in.
- `webchat-agent update` moves the program to the server's release as the owner, and the login
  service runs it on a schedule. Nothing runs as root.
- An install from before is removed, not moved: `webchat-agent uninstall` takes the room away with
  the administrator's password one last time, and the owner pairs again.
- The locked room's code and tests stay in the repository, and no command reaches them.
- `doctor`, `status` and the README's "On your laptop" section follow.

Done when the line in the Connect dialog installs and pairs the agent on a Mac and on Linux with no
password, the agent shows online after a restart of the laptop, a card run opens its pull request
with the owner's login, and the agent follows a newer release by itself.

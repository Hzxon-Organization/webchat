### R: WebChat as a desktop app with the agent inside

Status: Blocked. Waits for docs/roadmap/new-simple-install.md. Asked by the owner on 2026-11-30
(docs/decisions/new-desktop-app.md).

Even the simple install needs a terminal, and Windows has no agent outside WSL2. T3 Code
(github.com/pingdotgg/t3code, read at bc7396c2) shows the shape that fits: an Electron app that
bundles its server, runs the agents as the user, and ships installers for macOS, Windows and Linux.

It covers:

- An Electron app whose window shows the page of the one WebChat its owner runs. The address is
  built in, so the app asks nothing on first start.
- The agent runs inside the app's own Node process, as the simple install runs it.
- The page and the agent talk through the app, with no local port. They send the same signed,
  sealed messages they send through the server today, which the agent checks the same way. Other
  devices still reach the agent through the server.
- Pairing takes one click: the app carries the pairing code from the page to the agent, and the
  owner still approves the agent in the page.
- Installers and an update feed for macOS, Windows and Linux.
- On Windows the agent's socket becomes a named pipe, as `agent/answer.ts` already uses.

Open questions, to settle before the first pull request:

- Whether a Windows build needs a Windows runner. `node --build-sea` builds from the Node that
  runs it, and the release runners are a Mac and a Linux server (docs/decisions/self-hosted-ci.md).
- The signing certificates for macOS and Windows, and who holds them.
- How the app shows a notification, since the page's Web Push may not work inside Electron.

Done when a new user on Windows downloads one installer, signs in, approves their agent with one
click and runs a card, with no terminal.

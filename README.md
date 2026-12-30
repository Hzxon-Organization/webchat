<p align="center">
  <img src="client/public/icons/icon-192.png" width="80" height="80" alt="WebChat icon" />
</p>

<h1 align="center">WebChat</h1>

<p align="center">End-to-end encrypted ticket management for student teams, with chat and pull requests.</p>

<p align="center">
  <a href="https://github.com/Hzxon-Organization/webchat/releases/latest"><strong>Download</strong></a> ·
  <a href="#install">Install</a> ·
  <a href="docs/security.md">Security</a>
</p>

WebChat keeps the work of a team in one place:

- **Board.** Give a ticket to anyone in the team, and drag it from Inbox to Ready, Running, In review
  and Done. Teammates ask each other for a review on the card, and decisions have a column of their
  own.
- **Chat.** One to one, in groups, and in channels for each team, next to its shared docs. Urgent
  messages are never missed: you get an alert the moment someone presses send, on your desktop and
  your phone.
- **Pull requests.** See what waits for you on GitHub, read the changes, review and merge.

Everything you write is encrypted in your browser. The server stores and relays only ciphertext.

## Install

### Desktop app

On Mac or Linux, in a terminal:

```bash
curl -fsSL https://github.com/Hzxon-Organization/webchat/releases/latest/download/install-desktop.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://github.com/Hzxon-Organization/webchat/releases/latest/download/install-desktop.ps1 | iex
```

### If you had a coding agent

WebChat has no coding agents or bots any more, and an agent that is still installed is refused. Run
`webchat-agent uninstall` in a terminal: it removes the program, its services and its keys. The
clones in `~/WebChat` stay. The desktop app no longer holds an agent once it updates. If you only had
that one, delete the folder `~/.webchat`, which holds the agent's keys.

## Contributing

`npm install`, then `npm run dev`, runs WebChat locally with a database in `data/`. Open port 5173;
the server's log prints the invite code. Read [AGENTS.md](AGENTS.md) before you change anything: it
has what no check catches and how to claim work. [docs/roadmap.md](docs/roadmap.md) lists what is
planned, and [docs/decisions.md](docs/decisions.md) explains why WebChat works the way it does. The
owner hosts WebChat with [docs/hosting.md](docs/hosting.md).

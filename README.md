<p align="center">
  <img src="client/public/icons/icon-192.png" width="80" height="80" alt="WebChat icon" />
</p>

<h1 align="center">WebChat</h1>

<p align="center">End-to-end encrypted chat for students who run several group projects at once.</p>

<p align="center">
  <a href="https://github.com/Hzxon-Organization/webchat/releases/latest"><strong>Download</strong></a> ·
  <a href="#install">Install</a> ·
  <a href="docs/security.md">Security</a>
</p>

WebChat puts your chats and your group projects in one place. Chat one to one or in groups. Give
each team its own channels, shared docs and a board of decisions and roadmap cards. Urgent
messages are never missed: you get an alert the moment someone presses send, on your desktop and
your phone.

Give a bot a name, a job and a manner of its own. It runs on your computer, answers only you,
talks with your other bots, and can write to you at a set time each day. If you pick a team's board
for it, it can look up the cards and decisions there. It runs in a sandbox: it cannot run commands,
change your files or open them.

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

### Coding agent on your laptop

Use this to run your coding agent without the desktop app. It installs for your WebChat account alone.

1. In WebChat, choose **Connect coding agent** and copy the line it shows.
2. Run it in a terminal.
3. Approve the agent in WebChat. The agent is one process that runs as you.

### Manage the agent

- `webchat-agent doctor` repeats the checks and names what is missing.
- `webchat-agent status` says whether the agent runs, what the updater found, and whether the agent is paired and asleep.
- `webchat-agent update` to update manually.
- `webchat-agent uninstall` asks, then removes both services, the program and the agent's keys.
  Remove the agent in WebChat under **Coding agents**. The clones in `~/WebChat` stay.
- `webchat-agent connect` asks to point the agent at the current folder; approve it under **Coding
  agents** within 10 minutes.
- In a repository whose board is linked, `webchat-agent card docs/roadmap/new-idea.md` sends a new
  card or decision to you as a draft. It waits up to 30 minutes for you to add it, then prints the
  number the board gave it.

The agent shows offline while it is stopped or you are logged out.

## Contributing

`npm install`, then `npm run dev`, runs WebChat locally with a database in `data/`. Open port 5173;
the server's log prints the invite code. Read [AGENTS.md](AGENTS.md) before you change anything: it
has what no check catches and how to claim work. [docs/roadmap.md](docs/roadmap.md) lists what is
planned, and [docs/decisions.md](docs/decisions.md) explains why WebChat works the way it does. The
owner hosts WebChat with [docs/hosting.md](docs/hosting.md).

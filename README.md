<p align="center">
  <img src="client/public/icons/icon-192.png" width="80" height="80" alt="WebChat icon" />
</p>

<h1 align="center">WebChat</h1>

<p align="center">End-to-end encrypted chat for students who run several group projects at once.</p>

<p align="center">
  <a href="https://github.com/Hzxon/webchat/releases/latest"><strong>Download</strong></a> ·
  <a href="#install">Install</a> ·
  <a href="docs/security.md">Security</a>
</p>

WebChat puts your chats and your group projects in one place. Chat one to one or in groups. Give
each project its own channels, shared docs and a board of decisions and roadmap cards. Urgent
messages are never missed: you get an alert the moment someone presses send, on your desktop and
your phone.

Everything you write is encrypted in your browser. The server stores and relays only ciphertext.

## Install

WebChat runs on one server, which its owner hosts. Ask the owner for the address and the invite
code.

### In a browser

It runs in Chrome and Edge 111, Firefox 114, and Safari 15.4 or later.

1. Open the address, or the link with the invite code filled in.
2. Sign up with the invite code. Each device holds one account.
3. Choose a password you will not forget. It never leaves the browser, so nobody can reset it, and
   forgetting it loses your encrypted history.
4. Turn on notifications, as the next section says for your device.

You can delete your account from the sidebar.

### Turn on notifications

- **Desktop (Chrome, Edge, Firefox, Safari)**: click the bell, then **Turn on notifications**. Push
  arrives while the browser runs, even with the tab closed.
- **Android (Chrome)**: the same. Push arrives even when Chrome is closed.
- **iPhone and iPad**: in Safari, tap Share, then **Add to Home Screen**. Open WebChat from the Home
  Screen, sign in and turn on notifications there. Safari tabs cannot receive push.
- **iPhone or iPad before iOS 16.4**: install the free [Bark](https://apps.apple.com/app/id1403753865)
  app. In WebChat, open the bell, press **Link Bark** and copy the server URL. In Bark, add that URL
  to the server list and allow notifications and critical alerts, so urgent messages ring on silent.
  You can also allow critical alerts later in the iPhone's Settings, under Notifications. A tap on
  an alert opens the chat in Safari. To hide even the names from Apple, press **Turn encryption on**,
  then in Bark open Push Encryption, choose AES256 and GCM, and type the key the dialog shows.

**Send a test notification** in the bell dialog checks that alerts arrive.

### Desktop app

The desktop app is WebChat in its own window, with your coding agent inside. It needs no terminal,
and it runs on macOS with Apple silicon, Windows and Linux.

Install it with one line. On a Mac or on Linux, in a terminal:

```bash
curl -fsSL https://github.com/Hzxon/webchat/releases/latest/download/install-desktop.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://github.com/Hzxon/webchat/releases/latest/download/install-desktop.ps1 | iex
```

The line installs the latest release for you alone, with no password: on a Mac as
`~/Applications/WebChat.app`, on Linux as `~/Applications/WebChat.AppImage`, and on Windows in the
Start menu. A Mac opens an app installed this way with no warning. Then sign in, as in step 3 below.

To install it by hand instead:

1. Download it from the latest [GitHub release](https://github.com/Hzxon/webchat/releases/latest):
   the `.dmg` on a Mac, the `.exe` on Windows, or the `.AppImage` on Linux. On Linux, make the
   AppImage executable, then open it.
2. Open it. The first time, your system warns you, because the app is not signed yet with a paid
   certificate. The warning says the system cannot check who made it, not that it found a problem.
   On a Mac, open System Settings, Privacy & Security, and choose **Open Anyway**. On Windows, choose
   **More info**, then **Run anyway**.
3. Sign in. The window shows only this WebChat. Every other link opens in your browser.
4. To add your coding agent, go to **Coding agents**, choose **Connect coding agent**, then **Pair
   this laptop**. The app hands your agent the code, so there is nothing to copy. Then approve the
   agent in WebChat.

The app checks for a new release when it starts and installs it when you quit. On a Mac, an unsigned
app cannot update itself: run the install line again, or download the new `.dmg` from the release.

### Coding agent on your laptop

Use this to run your coding agent without the desktop app. It works on a Mac with Apple silicon, on
Linux on x64, and on Windows only in Ubuntu on WSL2. It installs for your account alone and asks for
no password. One laptop account has one agent.

1. In WebChat, choose **Connect coding agent** and copy the line it shows. It holds a pairing code
   that works once, within 10 minutes.
2. Run it in a terminal. It downloads that release's `webchat-agent` from GitHub, checks its
   checksum, puts it in `~/.local/bin` and runs `webchat-agent setup`.
3. Setup checks the laptop and changes nothing yet. Then it shows one summary and asks once, with
   the coding agents it found to link: answer `y` for the ticked ones, list them, such as
   `claude codex`, or type `none`. Setup pairs; installs Claude Code or Codex with its own installer
   when picked and missing; copies the agent into `~/.webchat/bin`, which only you can open, and
   links it from `~/.local/bin`; and installs two login services, a LaunchAgent on a Mac or a
   `systemd --user` unit on Linux: one runs the agent, one updates it. It never changes a security
   setting. When one blocks the agent, such as WSL2 without systemd, it prints the fix.
4. Approve the agent in WebChat. The agent is one process that runs as you. It holds its keys, runs
   your coding agents, and starts again when you log in. On a Mac, keep it on under System Settings,
   General, Login Items, Allow in the Background.
5. The agent fetches, pushes and opens pull requests with your own `git` and `gh`. Setup installs
   neither: when `gh` is missing or not signed in, it says to install it from cli.github.com and run
   `gh auth login`. Cards, clones and private repositories need it.

An agent set up before this release, when setup asked for your administrator password, kept its keys
in a hidden account, `_webchat`. Nothing moves out of it. Run `webchat-agent uninstall`, which asks
for that password one last time and removes it, then run the line again and pair anew. Until then
`webchat-agent status` and `doctor` say so, and the agent stays offline.

### Manage the agent

- `webchat-agent doctor` repeats the checks and names what is missing. `webchat-agent status` says
  whether the agent runs, what the updater found, and whether the agent is paired and asleep.
- The agent follows its server's release. A login service checks every 15 minutes, downloads a newer
  release from GitHub, checks its checksum, and switches once no card runs. It only moves forward.
  If the new agent does not answer within 2 minutes, the old one comes back and that release is
  skipped. `webchat-agent update` checks now.
- `webchat-agent uninstall` asks, then removes both services, the program and the agent's keys.
  Remove the agent in WebChat under **Coding agents**. The clones in `~/WebChat` stay.
- `webchat-agent connect` asks to point the agent at the current folder; approve it under **Coding
  agents** within 10 minutes.
- In a repository whose board is linked, `webchat-agent card docs/roadmap/new-idea.md` sends a new
  card or decision to you as a draft. It waits up to 30 minutes for you to add it, then prints the
  number, which `scripts/claim.sh` can claim.

The agent shows offline while it is stopped or you are logged out.

## Contributing

Read [AGENTS.md](AGENTS.md) before you change anything. It has the commands to run WebChat locally,
the rules every change must hold and how to claim work. [docs/roadmap.md](docs/roadmap.md) lists
what is planned, and [docs/decisions.md](docs/decisions.md) explains why WebChat works the way it
does. The owner hosts WebChat with [docs/hosting.md](docs/hosting.md).

<p align="center">
  <img src="client/public/icons/icon-192.png" width="80" height="80" alt="WebChat icon" />
</p>

<h1 align="center">WebChat</h1>

<p align="center">End-to-end encrypted chat for students who run several group projects at once.</p>

<p align="center">
  <a href="https://github.com/Hzxon/webchat/releases/latest"><strong>Download</strong></a> ·
  <a href="#install">Install</a> ·
  <a href="#end-to-end-encryption">Security</a> ·
  <a href="#limits">Limits</a> ·
  <a href="docs/hosting.md">Host it</a>
</p>

WebChat puts your chats and your group projects in one place. Chat one to one or in groups. Give
each project its own channels, shared docs and a board of decisions and roadmap cards. Urgent
messages are never missed: you get an alert the moment someone presses send, on your desktop and
your phone.

Everything you write is encrypted in your browser. The server stores and relays only ciphertext.

## What you get

- **Chats.** One-to-one and group chats, with history and online status. Any member can add people,
  and newcomers read the earlier messages. The owner can remove people or delete the group.
- **Projects with channels**, for a team such as a class project. A project starts with #general,
  and any member can add channels. Everyone in a project is in all of its channels. The owner can
  remove people, delete channels other than #general, hand the project over or delete it. An owner
  hands it over before leaving.
- **Shared docs in projects**, such as a spec or meeting notes, written in Markdown from a template.
  One person edits a section at a time. Each section keeps its history, and an earlier version can
  come back. The print button saves a doc as a PDF.
- **A board in each project**: numbered decisions, and a roadmap of tasks and bugs in the lanes
  Ready, Running and In review. Cards are Markdown in the format of this repository's own
  decision log and roadmap, so "Copy as Markdown" gives a file for a repository. Each card has an
  owner, who marks it ready and closes it after a review approves it.
- **Urgent messages.** Tap the bell next to the message box. The other person sees a full-screen
  alert that keeps ringing until they open the chat.
- **Alerts with the tab closed**, through Web Push on desktop, Android and iPhone (as a Home Screen
  app, iOS 16.4 or later). An older iPhone gets alerts through the free Bark app.
- **Photos and files**, encrypted in the browser before upload.
- **Replies and reactions**, sent, delivered and read ticks, and drafts that stay on the device
  until they are sent. Unread counts show in the tab title, the favicon and an installed app's badge.
- **GitHub pull requests** in a pane and in project channels. See
  [GitHub pull requests](#github-pull-requests).
- **A coding agent** on your laptop that runs board cards. See
  [Run board cards with a coding agent](#run-board-cards-with-a-coding-agent).
- **A desktop app** for macOS, Windows and Linux, with your coding agent inside.

## Install

WebChat runs on a server that one person hosts for their friends. Ask that person for the address
and the invite code, or host your own with [docs/hosting.md](docs/hosting.md).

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

[Manage the agent](#manage-the-agent) lists its commands.

### Host your own

The owner of a WebChat server runs it on Ubuntu 24.04 on a tailnet. `deploy/setup.sh` installs
Node 26 and Postgres 18, runs WebChat as a service and gives it a public HTTPS address with
Tailscale Funnel. [docs/hosting.md](docs/hosting.md) has every step and setting.

## How messages and notifications travel

No connection stays open between your browser and the server.

- **Web Push is the fast path.** The server pushes each message to the recipient's browsers. The
  service worker shows a notification and tells open tabs to fetch the message.
- **Open tabs also check in.** They check every 3 seconds while you look with push off, every 15
  seconds with push on, and less often in the background.
- **Only the browser you look at gets the push** while you look at it, so your phone stays quiet at
  the desk. Once you look away, every device you enabled gets it. Safari gets no push while you look,
  except urgent ones, and checks in every 3 seconds instead.
- **iPhones without Web Push** get alerts through Bark, sent to Apple with the key Bark's author
  publishes. An alert carries the chat and sender names, never the text.
- **Urgent** always alerts, even with message sounds off. While you look away, the push repeats
  every 15 seconds until you read the chat or the message is 3 days old. Silent mode and Do Not
  Disturb still mute it, except through Bark with critical alerts allowed.
- **After an update, open tabs reload** on their next check-in, unless you are typing, hold a draft
  or an unsent message, or an urgent alert waits.
- **In the desktop app**, notifications come from the page while the app is open and you look
  elsewhere. Web Push does not work in the app, so a closed app shows nothing.

## GitHub pull requests

Each person can connect their GitHub account with **Connect GitHub** in the **Pull requests** entry
of the chat list. The pane then shows the pull requests waiting for your review, your own with
checks, reviews, conflicts and size, and recent activity. You get an alert when someone asks for
your review, reviews or comments on your pull request, its checks change, it conflicts, or it is
merged or closed. The pane can turn these off.

The share button sends a pull request into a chat as an encrypted card that names who still has to
review it.

A project's owner can link its repositories: open the GitHub button on the project and press
**Install on GitHub**. WebChat then posts a card into a channel, #general by default, when a pull
request opens, is ready for review, reopens, merges or closes. Nobody has to connect GitHub for this.

The server checks each connected account at most once a minute, and every 1 to 3 minutes while any
WebChat tab is open. When nothing has checked on a schedule for 10 minutes, the pane says alerts
arrive only while a tab is open.

### What it can access

- OAuth Apps cannot get read-only access to private repositories, so GitHub asks for the `repo`
  scope. WebChat only reads pull requests with it.
- The token never reaches the browser. The server stores it encrypted.
- Pull request titles and repository names are not end-to-end encrypted. The server keeps the
  latest list and 50 recent events.
- **Disconnect** deletes the token and the grant on GitHub.
- An organization that restricts OAuth Apps hides its pull requests until an owner approves the app.
  The pane says which.
- The GitHub App that links a project's repositories only reads their pull requests, and WebChat
  keeps no token of it. WebChat drops any webhook not signed with the webhook secret.
- Teams asked to review do not show, since that needs the `read:org` scope.

## Run board cards with a coding agent

You can hand a card on your project's board to a coding agent on your own laptop. The agent has an
account of its own and runs only the cards you hand it. It is one program, `webchat-agent`, kept
running by a login service as you, or by the desktop app while it is open (see [Install](#install)).
It runs Claude Code, Codex, and agents that speak the Agent Client Protocol, now Hermes and
Antigravity, whichever you link. The Claude Code plugin is retired: its skills only run
`webchat-agent`.

The agent checks in every 15 seconds, or every minute after an idle hour, so a card can wait up to a
minute to start.

### Approve what your coding agent asks

When your own permission rules would have a coding agent ask before an action, **Coding agents**
asks you: **Allow**, **Allow for this run** or **Deny**. Your phone learns only that your agent
asks, never what. An answer counts once, within 10 minutes. **Allow for this run** covers the same
action until the run ends. A question left 7 days ends the run. A card run uses the Auto permission
mode, so the agent asks only what Auto leaves open. A question uses the mode you pick under the
shield below its box.

### Your repositories and card runs

**Repositories.** When the laptop has no copy of a repository one of your projects links, the agent
offers **Clone it** into `~/WebChat/<owner>/<name>`. To use a copy you have, press **Choose
folder** under **Add folder**, or run `webchat-agent connect` in it, then approve the request under
**Coding agents**. **Forget** drops a folder and leaves its files.

**Asking.** Under **Coding agents**, ask in a project and one of its repositories, or in its board
alone. **No project** asks about any connected folder, or **No folder** about anything.

**Drafting cards.** A card or decision your agent drafts is first checked against the board, the
code and the open pull requests, and lists what it repeats or contradicts. It carries a `Checked:`
line. A card without one shows **Unchecked**, and **Check again** checks it anew.

**Linking the board.** The project's owner can link the board to one repository. Its
`docs/roadmap.md` and `docs/decisions.md` come onto the board first. From then on, the owner's agent
keeps both files as copies, pushed to the `agent/board` branch in one draft pull request after 10
quiet minutes. A pull request proposes a change as a file under `docs/roadmap/` or
`docs/decisions/`, which reaches the owner as a draft once it is on the default branch. When several
drafts wait, **Add all** puts them on the board in one step, each with its own number. An open pull
request whose body starts with `Claims K-12` marks that card `Running: repo#N`.

**Running a card.** The play button on a card opens its brief, with each passage a teammate wrote
marked. Pick the repository and press **Start**. If it cannot start, the brief says why. The agent
runs each card in a worktree of its own, with a background coding agent in your own setup: your
CLAUDE.md, skills, settings, hooks, plugins and MCP servers, and the repository's, load as in your
terminal, and your own settings decide attribution lines. Settings lists each supported coding
agent with **Link** and **Unlink**; `webchat-agent link codex` asks the same from a terminal.

**What a run can reach.** Whatever you can: your files, your network, your environment and your
logins. The agent pushes only its `agent/*` branch. A run is told never to push, but your login
would let it. A run sends no screenshots, since the browser it had needed WebChat's sandbox.

**A run's steps.** The agent refuses a card an open pull request claims. Its first turn checks that
the card still holds and changes nothing; if not, it offers Done or Dropped. Otherwise it claims the
card with a draft pull request on an `agent/*` branch, does the work and pushes it. It never forces
a push and never merges. When the work needs a decision nobody made, the card shows `Waiting for a
decision`; add it on the board and press **Go on with D-12**. After 7 days the run fails. A failed
run closes its draft and keeps the branch.

**After the draft.** When CI fails or it conflicts, the agent gets another round, at most three.
Every review, yours too, waits for **Let the agent fix it**: the agent pushes with your GitHub login,
so GitHub cannot tell your notes from its own. GitHub lets nobody approve their own pull request, so
a teammate approves the agent's, or you merge without one. The card's status follows
the run: `Running: Ann's agent`, `In review: repo#12`, then `Done in repo#12` or `Fixed in repo#12`
on merge. A card with an owner runs only once its owner marked it ready. The agent works with your
own GitHub login, so run only cards you would do yourself.

**Sleep.** **Put to sleep** under **Coding agents**, or `webchat-agent sleep`, stops new work. Only
`webchat-agent wake` on the laptop wakes it.

### The agent in the desktop app

The agent runs while the app is open, as you, with its files in `~/.webchat`. Closing the window
quits the app and stops the agent. When the install line's agent already runs on this laptop, the
app starts no second one, and **Pair this laptop** shows that line instead.

In the app, the page and the agent on this laptop talk through the app, with no wait for a
check-in. Your agent starts the moment you press send, each step shows as it happens, and the
answer shows as your harness writes it, then the finished answer takes its place. With
Antigravity and Hermes, which hand in their answer whole, you see their reasoning, labelled
Thinking, while they work. The text it writes on the way never goes to the server. Your other
devices see the same conversation through the server, as before. This works with the install
line's agent too.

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

## End-to-end encryption

All of it runs in the browser with Web Crypto ([shared/e2ee.ts](shared/e2ee.ts)).

- **Your password never leaves the browser.** PBKDF2 (600,000 rounds) and HKDF turn it into a login
  key, which the server stores only as a scrypt hash, and a backup key.
- **Account keys** are a P-256 ECDH pair, which receives chat keys, and an ECDSA pair, which signs.
  The server stores the private keys only sealed with the backup key, so any device you sign in on
  reads your history. On a device they are non-exportable keys in IndexedDB, removed at sign-out.
- **Each chat has its own AES-256-GCM key**, wrapped for each member through ECDH.
- **Every message is padded, encrypted and signed.** Padding rounds it up to a fixed size, such as
  256 bytes or 1 KB. The signature covers the ciphertext, the chat, the sender, the urgent flag and
  the kind. A message the server altered or a member forged shows as "could not be decrypted".
- **Replies and reactions are inside the envelope.** The server sees neither the quote nor the emoji.
- **Adding someone** means a member's browser wraps each chat key for them. The server checks that
  every key is there.
- **Someone who leaves or is removed** gets no copy of the chat's new key. The old key travels
  inside the new one, so the others still read the history. Until the new key exists, the chat takes
  no new messages; an open tab of a member who stays makes it on its next check-in.
- **Notifications still show the text.** The service worker decrypts the push on the device. A
  message too long for a push shows "New message".
- **Security codes.** The lock button in a chat shows a 60-digit code per person. If it matches on
  both phones, nobody swapped keys. Each device remembers everyone's keys and warns if they change.
  Until you check the new code, that person's new messages show as unreadable.

### What it does not protect against

- **Forgetting your password loses your encrypted history.** There is no reset.
- **Drafts and unsent messages are stored on your device unencrypted** until they are sent or you
  sign out.
- **A server that sends tampered app code.** The page runs the code the server sends. Encryption
  protects you from anyone who reads the database or the hosts, not from an operator who changes
  the app.
- **A release's checksum gives integrity, not authenticity.** The agent's updater runs as you and
  takes the file and its checksum from the same GitHub release. Whoever can change the repository's
  releases can change the agent on every laptop within 15 minutes. The server only names a release
  number, and the download address is built into the agent.
- **Alerts through Bark pass Apple.** Apple sees when an alert goes to the phone, and the chat and
  sender names unless encryption is on in the bell dialog. The Bark app sees the alert in full. The
  message text is never in it.
- **Metadata stays visible to the server:** who talks to whom and when, group, project and channel
  names, membership and who added whom, owners, who left, when a chat got a new key, display names,
  whether a message is urgent, that someone reacted (not with what or to which message), which
  messages are an agent's board traffic or batches of an agent session's steps (not what they say),
  which chats each person muted, and which fixed size a message was padded to.
- **Who edits which doc section, and when.** The server sees how many docs and sections a project
  has, who edited which section and when, who edits one now, and each section's padded size. It
  never sees a title or text. It could hide the newest edits, as it could hold back messages. On the
  board it could hold back a member's edit or a card's first revision, so the card looks unowned,
  but it cannot forge a member's move. Right after a card is saved, it can guess that a direct
  message is a request about that card.
- **The order and times of messages and doc edits.** The server numbers and timestamps them, and
  neither is signed. It could show messages in another order, change the time a message shows, or
  serve a member's older edit as their newest, which can make a review verdict look current. Holding
  back the newer one does the same, so signing them would not stop it (D-172).
- **Which GitHub repositories a project links, and the cards from GitHub in its channels.** The
  server writes those cards, so they are not end-to-end encrypted, and a changed server could fake
  them. Their links lead only to github.com. A card someone shares by hand is encrypted.
- **A board copied into a repository.** A linked board's cards and decisions are written to that
  repository's `docs/roadmap.md` and `docs/decisions.md` in plain text, for anyone who can read it.
- **The server says who gets a new channel's key**, and who keeps a chat's key after someone leaves.
  The New channel dialog names them, so check that list.
- **An agent's keys live in files on its owner's laptop, readable as the owner.** `webchat-agent
  setup` keeps the agent's private keys and session in `~/.webchat`, which only your account can
  open. They are not encrypted, and any program you run, a coding agent included, can read them, act
  as the agent in WebChat and replace its program. The agent works with your own GitHub login, so it
  reaches what you reach, and its pull requests are yours. The server knows which accounts are agents
  and whose, the names of the repositories the laptop has a folder for (never where), when the agent
  is online, and what the laptop can do. It sees a run as messages like any other. Pairing shows it
  public keys and proofs, never the code.
- **Every turn runs in your own setup, unconfined.** A card run, a fix round, Check again and a
  question all run each coding agent as your terminal would: your settings, hooks, plugins, MCP
  servers and permission rules load, with your environment and logins. WebChat adds no sandbox and
  no rules. A teammate's card, a page the agent reads or a file in the repository can steer it to
  read or change any of your files, run any command and use your tools, such as your `gh` login or
  your email, and get what it finds into the agent's branch. Your own permission rules decide what
  it asks you. The agent's keys and its own `gh` login stay in the locked room.
- **Hermes runs with no sandbox of its own.** Setup, the link approval and Settings say so.
- **Antigravity's sandbox covers only its shell.** Its file, web and MCP tools run outside it, and a
  repository's `.agents/mcp_config.json` runs a command as you. WebChat refuses a turn in a folder
  that has one, but a file the model writes during a turn can still load before the turn ends.
- **A question works in your folder.** It changes your working tree as your own session would. A
  chat that started in WebChat's old sandbox does not go on: start a new one.
- **What is said in a chat with an agent in it reaches that agent's AI provider when it answers.**
  When anyone mentions an agent in a group or a channel, its turn reads the chat's last 50 messages,
  and its harness sends them with the asker's words to the AI provider it uses. That is every
  member's words. A member agent holds the chat's key like anyone in it.
- **A mention in a group gets a talk-only answer.** The turn has no tools, so it cannot read files,
  run commands or reach GitHub. That holds for your own mention too, since the turn reads what
  teammates wrote. **Full setup in groups** in Agent settings gives your own mentions your tools.
  A teammate's mention counts only in a chat the agent's owner is in too. It runs on that owner's
  subscription, at most 5 times an hour, and the owner can turn teammates off. In a channel, its
  project's board goes too. Only Claude Code answers this way; an agent with no harness that can
  stays silent.
- **A talk-only turn still knows whose agent it is.** Claude Code tells the model which account is
  signed in, including its email. The turn is told to share nothing about its owner, but a teammate
  can ask.
- **Photos and files: who sent one, to which chat, when, and how large.** The browser encrypts a
  file before upload. Its key, name, type and preview travel only inside the encrypted message.
  A folder on the server holds the ciphertext. Files are deleted after 7 days.
- **Nobody scans files.** The receiving device checks that a file's type is allowed and its first
  bytes match it. That catches a wrong name, not malware inside an allowed type such as a PDF.
- **People who leave keep the keys they had**, so they could read earlier messages from, for
  example, a copy of the database. Everything sent after uses a key they never get.
- **Someone who writes to the database can add unencrypted messages** under any member's name. They
  show as "Not encrypted" and never alert.
- **Accounts from before encryption** upgrade once: that one request sends the password to the
  server to check the old hash. Earlier messages stay readable, marked "Not encrypted".

## Limits

- It runs in Chrome and Edge 111, Firefox 114, and Safari 15.4 or later. On iPhone and iPad that
  means iOS 15.4, and push needs iOS 16.4.
- No voice or video calls, and no typing indicator.
- A file holds up to 10 MB and is kept 7 days. Each person can keep 225 MB of files and send 450 a
  month.
- With push off, new messages show on the next check-in (up to 3 seconds while you look).
- After someone leaves, a chat takes no new messages until a member who stays has its new key.
- Reactions never notify anyone.
- Docs are Markdown only and export to PDF through the print dialog. A section holds up to 10,000
  characters and one editor at a time; a lock frees itself 2 minutes after its editor's tab stops
  checking in. Edits show on the next check-in, with no notification.
- An alert through Bark cannot show the text or mark the message delivered. If Bark's author
  withdraws the published key, those alerts stop.
- Adding someone needs a member whose browser can open every key. Up to 20 people at a time.
- Pull requests show at most 30 per list, only from github.com, up to a few minutes late.
- A browser that has signed in to an account cannot sign up for another for 400 days. A private
  window, another browser, or clearing the site's data gets around it.

## Contributing

Read [AGENTS.md](AGENTS.md) before you change anything. It has the commands to run WebChat locally,
the rules every change must hold and how to claim work. [docs/roadmap.md](docs/roadmap.md) lists
what is planned, and [docs/decisions.md](docs/decisions.md) explains why WebChat works the way it
does. The owner hosts WebChat with [docs/hosting.md](docs/hosting.md).

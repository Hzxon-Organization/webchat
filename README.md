# WebChat

A chat site for you and your friends, built so urgent messages are never missed. Friends text you
from any browser. You get an alert the moment they press send, on your desktop and your phone.

It runs for free on Vercel's Hobby plan with a free Supabase Postgres database.

## Features

- **End-to-end encryption.** Messages are encrypted and signed in the browser. The server only
  stores and relays ciphertext. Friends can compare a security code to confirm nobody is in between.
- **Chats.** One-to-one and group chats, with history and online status. Any member can add people,
  and newcomers read the earlier messages. The owner can remove people or delete the group.
- **Projects with channels**, for a team such as a class project. A project starts with #general,
  and any member can add channels. Everyone in a project is in all of its channels. The owner can
  remove people, delete channels other than #general, hand the project over or delete it. An owner
  hands it over before leaving.
- **Shared docs in projects**, such as a spec or meeting notes, written in Markdown from a template.
  One person edits a section at a time. Each section keeps its history, and an earlier version can
  come back. The print button saves a doc as a PDF.
- **A board in each project**: numbered decisions, and a roadmap of ideas and issues in the lanes
  Ready, Running and In review. Cards are Markdown in the format of this repository's own
  decision log and roadmap, so "Copy as Markdown" gives a file for a repository. Each card has an
  owner, who marks it ready and closes it after a review approves it.
- **Photos and files**, encrypted in the browser before upload.
- **Replies and reactions**, sent, delivered and read ticks, and drafts that stay on the device
  until they are sent.
- **Web Push notifications** with the tab or browser closed, on Android and on iPhone (as a Home
  Screen app, iOS 16.4 or later). An older iPhone gets alerts through the free Bark app.
- **Urgent messages**: tap the bell next to the message box. The other person sees a full-screen
  alert that keeps ringing until they open the chat.
- Unread counts in the tab title, the favicon and an installed app's badge.
- **Invite-code sign-up**, one account per device. You can delete your account from the sidebar.
- **GitHub pull requests** in a pane and in project channels. See
  [GitHub pull requests](#github-pull-requests).
- **A coding agent** on your laptop that runs board cards. See
  [Run board cards with a coding agent](#run-board-cards-with-a-coding-agent).

## How messages and notifications travel

The server runs as short-lived serverless functions, with no open connection. That keeps it inside
Vercel's free limits.

- **Web Push is the fast path.** The server pushes each message to the recipient's browsers. The
  service worker shows a notification and tells open tabs to fetch the message.
- **Open tabs also check in** with `POST /api/sync`. They check every 3 seconds while you look with
  push off, every 15 seconds with push on, and less often in the background.
- **Only the browser you look at gets the push** while you look at it, so your phone stays quiet at
  the desk. Once you look away, every device you enabled gets it. Safari gets no push while you look,
  except urgent ones, and checks in every 3 seconds instead.
- **iPhones without Web Push** get alerts through Bark, sent to Apple with the key Bark's author
  publishes. An alert carries the chat and sender names, never the text.
- **Urgent** always alerts, even with message sounds off. While you look away, the push repeats
  every 15 seconds until you read the chat or the message is 3 days old. Silent mode and Do Not
  Disturb still mute it, except through Bark with critical alerts allowed. On Vercel, a Supabase Cron
  job, `webchat-urgent-ring`, keeps that clock.
- **After a deploy, open tabs reload** on their next check-in, unless you are typing, hold a draft or
  an unsent message, or an urgent alert waits.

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

What it does not protect against:

- **Forgetting your password loses your encrypted history.** There is no reset.
- **Drafts and unsent messages are stored on your device unencrypted** until they are sent or you
  sign out.
- **A server that sends tampered app code.** The page runs the code the server sends. Encryption
  protects you from anyone who reads the database or the hosts, not from an operator who changes
  the app.
- **A release's checksum gives integrity, not authenticity.** The agent's updater runs as root and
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
- **Which GitHub repositories a project links, and the cards from GitHub in its channels.** The
  server writes those cards, so they are not end-to-end encrypted, and a changed server could fake
  them. Their links lead only to github.com. A card someone shares by hand is encrypted.
- **A board copied into a repository.** A linked board's cards and decisions are written to that
  repository's `docs/roadmap.md` and `docs/decisions.md` in plain text, for anyone who can read it.
- **The server says who gets a new channel's key**, and who keeps a chat's key after someone leaves.
  The New channel dialog names them, so check that list.
- **An agent's keys live in files on its owner's laptop, and an administrator's password reads
  them.** `webchat-agent setup` keeps the agent's private keys, session and its own GitHub login in
  the folder of a hidden account, `_webchat`. A coding agent running as you cannot read them, but
  they are not encrypted, and an administrator can read them and so what the agent's projects
  write. The agent's GitHub login reaches what that account reaches: a second GitHub account is
  best. The server knows which accounts are agents and whose, the names of the repositories the
  laptop has a folder for (never where), when the agent is online, and what the laptop can do. It
  sees a run as messages like any other. Pairing shows it public keys and proofs, never the code.
- **A coding agent still reads your own files.** Claude Code's sandbox keeps its shell to its
  working folder. A Codex or ACP agent keeps its own sandbox, which may read your files, so a
  teammate's card could get them into the agent's branch. WebChat asks you before an action a coding
  agent asks about, and Settings says when a setting of yours lets Claude Code's shell read more.
- **An ACP agent's own tools, shell and network are its own.** Only the requests it asks about meet
  WebChat's rules. Every listed agent but Hermes skips your own settings and MCP servers.
- **Hermes runs unconfined.** It has no sandbox and loads your own Hermes config, memory, plugins,
  hooks and MCP servers. A teammate's question or card can make it read or change any of your files
  and use your tools, such as your email. Setup, the link approval and Settings say so. The agent's
  keys and `gh` login stay in the locked room.
- **Antigravity's sandbox covers only its shell.** Its file, web and MCP tools run outside it, and a
  repository's `.agents/mcp_config.json` runs a command as you. WebChat refuses a turn in a folder
  that has one, but a file the model writes during a turn can still load before the turn ends.
- **Your own setup runs unconfined.** With "Use my own setup" on for a coding agent, a question in
  the Coding agents pane runs as your terminal would: your settings, hooks, plugins, MCP servers and
  permission rules load, and WebChat's sandbox and rules do not. Cards in the brief and the
  repository's files can steer it to change your files and use your `gh` login. Card runs and Check
  again stay restricted. A chat switches setup from the shield under its box, going on from a
  summary you read first, so a restricted chat's summary can steer your own setup.
- **Photos and files: who sent one, to which chat, when, and how large.** The browser encrypts a
  file before upload. Its key, name, type and preview travel only inside the encrypted message.
  Vercel Blob, or a folder on your own server, holds the ciphertext. Files are deleted after 7 days.
- **Nobody scans files.** The receiving device checks that a file's type is allowed and its first
  bytes match it. That catches a wrong name, not malware inside an allowed type such as a PDF.
- **People who leave keep the keys they had**, so they could read earlier messages from, for
  example, a copy of the database. Everything sent after uses a key they never get.
- **Someone who writes to the database can add unencrypted messages** under any member's name. They
  show as "Not encrypted" and never alert.
- **Accounts from before encryption** upgrade once: that one request sends the password to the
  server to check the old hash. Earlier messages stay readable, marked "Not encrypted".

## Run it locally

Requires Node.js 26, the version `engines` in `package.json` pins. Without `DATABASE_URL`, the
server uses an embedded Postgres (PGlite) in `data/pglite`.

```bash
npm install
npm run dev
```

Open http://localhost:5173. The server log prints the invite code. Vite serves the client on port
5173 and proxies `/api` to the server on port 3000.

Browsers allow push on `http://localhost`. In the app, click the bell, then **Turn on
notifications**, then **Send a test notification**.

## Deploy to Vercel (free) with Supabase (free)

1. Sign in to Vercel, link this folder to a new project, and add a free Supabase database in the
   function's region (`regions` in [vercel.json](vercel.json), `sin1` here). The integration sets
   `POSTGRES_URL`.

   ```bash
   npx vercel login
   ```

   ```bash
   npx vercel link --yes
   ```

   ```bash
   npx vercel integration add supabase --billing-plan free --meta region=sin1
   ```

2. Choose the invite code your friends will type. The command asks for the value:

   ```bash
   npx vercel env add INVITE_CODE production
   ```

   The first start generates the Web Push keys and keeps them in the database. Optional:
   `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` to bring your own pair (never change it later),
   `VAPID_SUBJECT` (defaults to the production URL) and `DATABASE_CA_CERT` (Supabase's root CA).

   To alert iPhones without Web Push, set `BARK_APNS_KEY` to the text of the `.p8` APNs key that
   [Bark's documentation](https://github.com/Finb/Bark/blob/master/docs/en-us/cert.md) publishes.
   `BARK_APNS_KEY_ID` and `BARK_APNS_TEAM_ID` override the built-in ids for another build of Bark.

   Photos and files need a private Blob store connected to the project, which sets
   `BLOB_STORE_ID`:

   ```bash
   npx vercel blob create-store webchat-files --access private --yes
   ```

3. Deploy:

   ```bash
   npx vercel deploy --prod
   ```

Vercel serves `dist/client` and runs `api/index.ts` as one function for every `/api/*` request. The
tables live in a `webchat` schema, which Supabase's REST API does not expose.

Only `main` deploys from Git. A preview could not connect GitHub and would run a branch's migration
on the shared database. To try a branch, deploy it by hand with `npx vercel deploy`.

Share the address and the invite code, or a link that fills it in:
`https://your-app.vercel.app/?invite=YOUR_CODE`.

### Free plan limits to know

- Vercel Hobby is for personal, non-commercial use.
- Hobby's Blob storage holds 1 GB and takes 2,000 uploads a month; a store over that is blocked for
  30 days. WebChat refuses files at 900 MB or 1,800 uploads a month, and each person at 225 MB and
  450 uploads.
- Supabase pauses a free project after about a week with no activity. Resume it from the Supabase
  dashboard.

### Turning on notifications on each device

- **Desktop (Chrome, Edge, Firefox, Safari)**: click the bell, then **Turn on notifications**. Push
  arrives while the browser runs, even with the tab closed.
- **Android (Chrome)**: the same. Push arrives even when Chrome is closed.
- **iPhone and iPad**: in Safari, tap Share, then **Add to Home Screen**. Open WebChat from the Home
  Screen, sign in and turn on notifications there. Safari tabs cannot receive push.
- **iPhone or iPad before iOS 16.4**: install the free [Bark](https://apps.apple.com/app/id1403753865)
  app. In WebChat, open the bell, press **Link Bark** and copy the server URL. In Bark, add that URL
  to the server list and allow notifications and critical alerts, so urgent messages ring on silent.
  Critical alerts can also be turned on later in the iPhone's Settings, under Notifications. A tap on
  an alert opens the chat in Safari. To hide even the names from Apple, press **Turn encryption on**,
  then in Bark open Push Encryption, choose AES256 and GCM, and type the key the dialog shows. Needs
  `BARK_APNS_KEY` on the server.

## GitHub pull requests

Each person can connect their GitHub account. A **Pull requests** entry in the chat list then shows
the pull requests waiting for their review, their own with checks, reviews, conflicts and size, and
recent activity. You get an alert when someone asks for your review, reviews or comments on your
pull request, its checks change, it conflicts, or it is merged or closed. The pane can turn these
off.

The share button sends a pull request into a chat as an encrypted card that names who still has to
review it.

A project's owner can link its repositories with the GitHub button on the project. WebChat then
posts a card into a channel, #general by default, when a pull request opens, is ready for review,
reopens, merges or closes. Nobody has to connect GitHub for this.

### Set up the Pull requests pane

1. On GitHub, open [New OAuth App](https://github.com/settings/applications/new). Set the homepage
   URL to your site and the callback URL to `https://your-app.vercel.app/api/github/callback`.
   Register it, then generate a client secret.
2. Give the server the client ID and the secret. Each command asks for the value:

   ```bash
   npx vercel env add GITHUB_CLIENT_ID production
   ```

   ```bash
   npx vercel env add GITHUB_CLIENT_SECRET production
   ```

3. Deploy again. Each person presses **Connect GitHub** in the pane.

For local development, register a second OAuth App with
`http://localhost:5173/api/github/callback`, and run
`GITHUB_CLIENT_ID=... GITHUB_CLIENT_SECRET=... npm run dev`.

### Set up project repositories

Projects link repositories through a GitHub App, separate from the OAuth App.

1. On GitHub, open [New GitHub App](https://github.com/settings/apps/new) and fill it in:
   - **GitHub App name**: any name. Note its name in the app's URL, such as `webchat-for-capstone`.
   - **Homepage URL**: your site.
   - **Callback URL**: `https://your-app.vercel.app/api/github/app/callback`, and
     `http://localhost:5173/api/github/app/callback` for local development.
   - Leave **Request user authorization (OAuth) during installation** off.
   - **Setup URL**: `https://your-app.vercel.app/api/github/app/setup`, with **Redirect on update**
     ticked.
   - **Webhook URL**: `https://your-app.vercel.app/api/github/webhook`, with a **Webhook secret**,
     such as the output of `openssl rand -hex 32`.
   - **Repository permissions**: Pull requests, Read-only. Nothing else.
   - **Subscribe to events**: Pull request.
   - **Where can this GitHub App be installed**: Any account.
2. Create the app, then generate a client secret on its page.
3. Give the server the app's URL name, client ID, client secret and webhook secret. Each command
   asks for the value:

   ```bash
   npx vercel env add GITHUB_APP_SLUG production
   ```

   ```bash
   npx vercel env add GITHUB_APP_CLIENT_ID production
   ```

   ```bash
   npx vercel env add GITHUB_APP_CLIENT_SECRET production
   ```

   ```bash
   npx vercel env add GITHUB_WEBHOOK_SECRET production
   ```

4. Deploy again. A project's owner opens the GitHub button on the project and presses **Install on
   GitHub**.

GitHub cannot reach `localhost`, so local webhooks need a tunnel, such as [smee.io](https://smee.io).

### How the pane watches

GitHub does not notify the OAuth App, so the server asks at most once a minute per account.

- **While any WebChat tab is open**, it checks every 1 to 3 minutes.
- **A self-hosted server** (`npm start`) also checks every 2 minutes on its own
  (`GITHUB_POLL_SECONDS`), so alerts arrive with every tab closed.
- **On Vercel with Supabase**, the server enables `pg_cron` and `pg_net` and adds a Supabase Cron
  job, `webchat-github-poll`, that calls `GET /api/github/poll` every 2 minutes. Nothing to set up.
  To stop it, deactivate the job on Supabase's Cron page.
- **With another Postgres on Vercel**, or if Supabase refuses the extensions (the server log says
  why), set `CRON_SECRET` and have a scheduler call `GET /api/github/poll` with
  `Authorization: Bearer <CRON_SECRET>` every few minutes. For example, a GitHub Actions workflow
  with the secret saved as `WEBCHAT_CRON_SECRET`:

  ```yaml
  on:
    schedule:
      - cron: '*/5 * * * *'
  jobs:
    poll:
      runs-on: ubuntu-latest
      steps:
        - run: curl -fsS -H "Authorization: Bearer ${{ secrets.WEBCHAT_CRON_SECRET }}" https://your-app.vercel.app/api/github/poll
  ```

  On a Vercel plan with frequent cron jobs, add
  `"crons": [{ "path": "/api/github/poll", "schedule": "*/5 * * * *" }]` to
  [vercel.json](vercel.json) instead. Vercel sends `CRON_SECRET` itself.

When nothing has polled on a schedule for 10 minutes, the pane says alerts arrive only while a tab
is open.

### What it can access

- OAuth Apps cannot get read-only access to private repositories, so GitHub asks for the `repo`
  scope. WebChat only reads pull requests with it.
- The token never reaches the browser. The server stores it encrypted with a key derived from
  `GITHUB_CLIENT_SECRET`. Changing that secret makes everyone connect again.
- Pull request titles and repository names are not end-to-end encrypted. The server keeps the
  latest list and 50 recent events.
- **Disconnect** deletes the token and the grant on GitHub.
- An organization that restricts OAuth Apps hides its pull requests until an owner approves the app.
  The pane says which.
- The GitHub App only reads pull requests in the repositories it is installed on, and WebChat keeps
  no token of it. WebChat drops any webhook not signed with the webhook secret.
- Teams asked to review do not show, since that needs the `read:org` scope.

## Run board cards with a coding agent

You can hand a card on your project's board to a coding agent on your own laptop. The agent has an
account of its own and runs only the cards you hand it. It is one program, `webchat-agent`, kept
running by a system service and a login service (see [On your laptop](#on-your-laptop)). It runs
Claude Code, Codex, and agents that speak the Agent Client Protocol, now Hermes and Antigravity,
whichever you link. The Claude Code plugin is retired: its skills only run `webchat-agent`.

The agent checks in every 15 seconds, or every minute after an idle hour, so a card can wait up to a
minute to start.

### Approve what your coding agent asks

When a coding agent would ask before an action, such as running a command outside its sandbox,
**Coding agents** asks you: **Allow**, **Allow for this run** or **Deny**. Your phone learns only
that your agent asks, never what. An answer counts once, within 10 minutes. **Allow for this run**
covers the same action until the run ends. A question left 7 days ends the run. WebChat's rules
answer first: a read outside the working folder, or of the agent's secrets, is refused without
asking.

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
`docs/decisions/`, which reaches the owner as a draft once it is on the default branch. An open pull
request whose body starts with `Claims K-12` marks that card `Running: repo#N`.

**Running a card.** The play button on a card opens its brief, with each passage a teammate wrote
marked. Pick the repository and press **Start**. If it cannot start, the brief says why. The agent
runs each card in a worktree of its own, with a background coding agent that loads none of your
settings or the repository's hooks or `.mcp.json`. Under **Settings** you can let runs load your
`~/.claude/CLAUDE.md` and skills, and drop AI attribution lines. Settings also lists each supported
coding agent with **Link** and **Unlink**; `webchat-agent link codex` asks the same from a terminal.

**The sandbox fails closed.** Its shell reaches only the npm registry and can read the repository,
not the agent's keys, the keychain or Claude Code's `session-env` folder. It gets no environment
variable that looks like a secret. It can search the web, so a page it reads could make it leak the
repository's code.

**A run's steps.** The agent refuses a card an open pull request claims. Its first turn checks that
the card still holds and changes nothing; if not, it offers Done or Dropped. Otherwise it claims the
card with a draft pull request on an `agent/*` branch, does the work and pushes it. It never forces
a push and never merges. When the work needs a decision nobody made, the card shows `Waiting for a
decision`; add it on the board and press **Go on with D-12**. After 7 days the run fails. A failed
run closes its draft and keeps the branch. Tests that need a server run only in CI.

**After the draft.** When CI fails, it conflicts or you review it, the agent gets another round, at
most three. Another person's review waits for **Let the agent fix it**. The card's status follows
the run: `Running: Ann's agent`, `In review: repo#12`, then `Done in repo#12` or `Fixed in repo#12`
on merge. A card with an owner runs only once its owner marked it ready. The agent works with its
own GitHub login, so run only cards you would do yourself.

**Sleep.** **Put to sleep** under **Coding agents**, or `webchat-agent sleep`, stops new work. Only
`webchat-agent wake` on the laptop wakes it.

### On your laptop

It works on a Mac with Apple silicon, on Linux on x64, and on Windows only in Ubuntu on WSL2. Your
account must be an administrator: in `admin` on a Mac, or `sudo`, `wheel` or `admin` on Linux.
Otherwise setup changes nothing, and the laptop cannot run the agent. One laptop has one owner.

1. In WebChat, choose **Connect coding agent** and copy the line it shows. It holds a pairing code
   that works once, within 10 minutes.
2. Run it in a terminal. It downloads that release's `webchat-agent` from GitHub, checks its
   checksum, puts it in `~/.local/bin` and runs `webchat-agent setup`.
3. Setup checks the laptop and changes nothing yet. Then it shows one summary and asks once, with
   the coding agents it found to link: answer `y` for the ticked ones, list them, such as
   `claude codex`, or type `none`. With your administrator's password, setup makes the hidden account
   `_webchat` and the group `_webchatipc`; installs the agent and a pinned GitHub CLI, owned by root,
   in `/Library/WebChat` on a Mac or `/opt/webchat` on Linux; runs the keyholder as `_webchat`;
   installs git (Apple's command line tools on a Mac), and on Linux `bubblewrap` and `socat`, with
   `apt-get` or `dnf`; installs Claude Code or Codex when picked and missing; pairs; and installs the
   runner's login service. It never changes a security setting. When one blocks the agent, such as
   WSL2 without systemd or Ubuntu's AppArmor rule on user namespaces, it prints the fix.
4. Approve the agent in WebChat. Setup starts the keyholder, which holds the keys and talks to
   GitHub, and the runner, which starts your coding agents. They talk over a socket in
   `/var/webchat-ipc` that only you can open. On Linux, log out and in once to join its group. On a
   Mac, keep the agent on under System Settings, General, Login Items, Allow in the Background.
5. Setup offers to sign the agent in to GitHub with a device sign-in, without the `workflow` scope.
   Use a second GitHub account if you have one. Cards, clones and private repositories need it.
   Press Enter to skip.

A laptop with a plugin's or the older daemon's account runs `webchat-agent setup` with no code. It
moves the account without pairing again. Quit every Claude Code window first.

Then:

- `webchat-agent doctor` repeats the checks and names what is missing. `webchat-agent status` says
  whether both services run, what the updater found, and whether the agent is paired, signed in to
  GitHub and asleep. Neither needs a password.
- The agent follows its server's release. A root job checks every 15 minutes, downloads a newer
  release from GitHub, checks its checksum, and switches once no card runs (after a day it goes
  ahead, and the running card fails). It only moves forward. If the new keyholder does not answer
  within 2 minutes, the old one comes back and that release is skipped.
- `webchat-agent uninstall` asks, then removes the services, the updater, the GitHub sign-in and the
  `_webchat` account if setup made it. Remove the agent in WebChat under **Coding agents**. The
  clones in `~/WebChat` stay. Revoke its GitHub login at github.com/settings/applications, under
  "GitHub CLI"; that revokes every `gh` login of that account, so run `gh auth login` again if it was
  yours.
- `webchat-agent connect` asks to point the agent at the current folder; approve it under **Coding
  agents** within 10 minutes.
- In a repository whose board is linked, `webchat-agent card docs/roadmap/new-idea.md` sends a new
  card or decision to you as a draft. It waits up to 30 minutes for you to add it, then prints the
  number, which `scripts/claim.sh` can claim.

The keys stay in `/var/webchat` on a Mac or `/var/lib/webchat` on Linux. The agent shows offline
while the runner is down.

To work on the agent from a copy of this repository, `npm run agent -- dev '<code>'` runs both
halves in one process as you, with Node 26.

## Self-hosting instead

`npm run build && npm start` runs everything in one Node process on `PORT` (default 3000), with
PGlite or any Postgres in `DATABASE_URL`. Put it behind HTTPS (for example Caddy) and set
`TRUST_PROXY=1`. See [.env.example](.env.example) for every setting.

### Host it on a server

[deploy/setup.sh](deploy/setup.sh) sets up an Ubuntu 24.04 server on a tailnet. It installs Node 26
and Postgres 18 and runs WebChat as a service. Tailscale Funnel gives it a public HTTPS address,
`https://webchat.<tailnet>.ts.net`, with no domain and no open port.

1. Copy `deploy/setup.sh` and `deploy/deploy.sh` into one folder on the server.
2. To move an existing database, dump its `webchat` schema into that folder as `webchat.dump`. Leave
   out the push subscriptions when the address changes:

   ```bash
   pg_dump "$OLD_DATABASE_URL" --schema=webchat --format=custom --no-owner --no-privileges --exclude-table-data=webchat.push_subscriptions -f webchat.dump
   ```

   Setup restores it before the first start and points Bark links at the new address.

3. Run the script as root. The first time, open the link Tailscale prints to allow Funnel. Then turn
   off key expiry for the machine in the Tailscale admin console, or the address stops working when
   the key expires.

   ```bash
   sudo sh setup.sh
   ```

4. Add your settings to `/etc/webchat.env`, such as `INVITE_CODE`, `BARK_APNS_KEY` and the GitHub
   ones, then restart. A value of several lines, such as `BARK_APNS_KEY`, goes on one line in single
   quotes, with `\n` where each line ends, or the server does not start.

   ```bash
   sudo systemctl restart webchat
   ```

5. On GitHub, move every address to the new one: the OAuth App's callback URL
   (`/api/github/callback`), and the GitHub App's callback URL (`/api/github/app/callback`), Setup
   URL (`/api/github/app/setup`) and Webhook URL (`/api/github/webhook`).

The server checks `main` every 5 minutes. When a commit changes the app, it builds it under
`/srv/webchat/releases` and restarts on it. If the build fails or does not answer within a minute,
the previous one keeps running, and that commit is retried once `main` moves on or after
`sudo rm /srv/webchat/failed`. `journalctl -u webchat` shows the server's log, and
`journalctl -t webchat-deploy` the builds.

To go back to an older build by hand, hold the deploys first. Delete `/srv/webchat/hold` once
`main` is fixed.

```bash
sudo touch /srv/webchat/hold
sudo ln -sfn releases/<commit> /srv/webchat/current
sudo systemctl restart webchat
```

A change to `deploy/` reaches the server only when you copy the two scripts again and run
`setup.sh`.

Every night the database is dumped to `/srv/webchat/backups`, one file per weekday;
`journalctl -t webchat-backup` shows failures. Those dumps sit on the same disk, so take snapshots
of the server too.

When the address changes, everyone signs in again at the new one, and their history stays
readable. Each device turns notifications on again, an iPhone adds the new address to its Home
Screen, and a coding agent connects again.

## Versions

WebChat follows [Semantic Versioning](https://semver.org). It is in early development, so every
version starts with 0 and any release may change how it runs. Each release has a tag such as
`v0.1.0`, and `CHANGELOG.md` lists its changes. Before you upgrade a server you host, read the
breaking changes of each release you skip. A Vercel deployment of main can be ahead of the latest
release. A coding agent follows its server's release, forward only, so update the server first.

## Contributing

Read [AGENTS.md](AGENTS.md) before you change the code. It lists the commands, including `npm test`
and `npm run typecheck`, the rules that must hold and how to work here, and points to the decisions
and the roadmap.

## Limits

- It runs in Chrome and Edge 111, Firefox 114, and Safari 15.4 or later. On iPhone and iPad that
  means iOS 15.4, and push needs iOS 16.4.
- No voice or video calls, and no typing indicator. A file holds up to 10 MB and is kept 7 days.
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

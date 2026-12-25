# Roadmap

Features (R), known issues (K) and open questions (Q) for WebChat itself. Edit an entry in place, as
step 3 of "How to work here" in AGENTS.md says (D-163). Finished items are rows of
[roadmap-done.md](roadmap-done.md) (D-237).

## Running

## Ready

### R-014: Cards for pasted pull request links

Status: Ready.

Why: a pasted `github.com/.../pull/N` link renders as bare text (`linkify` in
`client/src/components/format.tsx`). Students paste links all day and have to open each one to see
whether it is reviewed or merged.

Scope: after decrypting a message, the page spots pull request links and asks
`GET /api/github/pulls/:owner/:name/:number` (R-096) for the title and status, with the viewer's own
token. That route keeps nothing today; the server caches the answer for a minute. The card shows the same tags as the pane.

Constraint: the server learns which pull request a viewer looked up. List that in docs/security.md
and in D-020. Without a connected account, the link stays a plain link.

### R-005: Photos and files

Status: Ready. #236 and #238 merged on 2026-11-14. The Vercel path that blocked it is gone (D-171), so what is left is checking the list below on the owner's server.

Why: students share drafts, slides and screenshots. WebChat sends text only.

Scope:

- The message box takes a photo or a file of an allowed type: JPEG, PNG, WebP, GIF, PDF, Word, PowerPoint, Excel, plain text and zip. No programs, scripts, HTML or SVG.
- The page resizes a photo to at most 1600 pixels and encodes it again before upload, which also removes its GPS position and device details. Any other file is at most 10 MB (`LIMITS`, D-011).
- The browser encrypts the file with a random AES-256-GCM key of its own and uploads only the ciphertext.
- The message is an ordinary message of kind "message" whose sealed content carries a `file` field: the file's id, key, name, type and size, and for a photo its width, height and a tiny blurred preview. Its text says the same in words, so an older page, a push and the chat list show something, as with `pull` (D-042). The signature covers it (D-016), and the server never sees the name, the key or the preview.
- The page asks the server for an upload address, uploads, then sends the message. To show a file it asks for a download address, which the server gives only to a member of the file's chat.
- The receiving page checks every file after it decrypts it: the type must be on the list, and the file's first bytes must match the type its name claims. It refuses any other file with a note, whatever the sender's page did.
- A photo shows inline through `<img>`. Every other file shows as its name and size with a download button, and is never opened inside the page.
- The server drops a file 7 days after it was sent. The message stays: it shows the name, the size and the preview with "No longer on the server". The page tells from the message's time and asks for nothing. The message box says "Kept for 7 days" when a file is attached.
- A photo whose upload or send failed stays on the device with the unsent message, for a retry (D-051).
- Deleting a chat, a channel, a project or an account also deletes the stored ciphertext of its files (D-039, D-088, D-096). An upload that no message followed is deleted after an hour.

Constraints:

- The server takes the upload on a route of its own and keeps the ciphertext in `FILES_DIR` (D-171). The page uploads to whatever address the server answers (D-005).
- The server counts uploads and stored bytes and refuses a new upload before either limit of D-123.
- No scheduler: the server refuses a download address for a file older than 7 days, and deletes expired ciphertext when it next gives an upload address.
- No scan on the server: it holds only ciphertext (D-014). docs/security.md says that nobody scans files and that the checks above catch a wrong type, not malware inside an allowed one.
- The Content Security Policy keeps `blob:` in `img-src`, in `server/app.ts` (D-009).
- The server learns who uploaded a file, to which chat, when and how large, and the storage service holds the ciphertext. D-020 and docs/security.md list that.
- A new `files` table ties each file to its chat, in a new migration (D-010). The upload does not go through `request`, whose timer would cut a slow upload after a minute (D-077).
- Tests check that no plain text and no key reaches `FILES_DIR` or the database (D-036).

Needs D-123.

Done when, with two accounts that share a chat, one sending and the other receiving:

1. Alice sends a photo and a PDF, and Bob opens both, on the owner's server.
2. The uploaded photo is at most 1600 pixels and carries no GPS data.
3. The storage and the database hold no plain text, file name or key, and a test proves it.
4. A file over the size limit, or of a type off the list, is refused before it uploads.
5. A program renamed to `.pdf` that got past the sender's check is refused on Bob's page, and a test proves it.
6. Someone outside the chat gets no download address.
7. A file older than 7 days gets no download address either. Its ciphertext is gone after the next upload, and its message still shows the name and the preview.
8. Deleting the chat deletes its stored files.
9. docs/security.md and D-020 list what the server and the storage service see, and say that nobody scans files.

## Ideas

### R-093: A card run loads the team's context

Status: Idea. Proposed 2026-12-04 in #446.

Why: R-091 gives a team's files and approved skills to questions only. A card run, its fix rounds
and Check again work without them.

Scope: a card run's brief names the entries it loads and their hashes, so the owner's signed brief
covers them (D-105), and the run gets the same folders as a question.

Done when a card run in a team with a ticked, approved skill shows the skill applied, and a change
to that skill after Start does not reach the run.

### R-004: Private channels

Status: Idea.

Every project member is in every channel (D-024). A private channel needs its own member list, keys
wrapped only for that list, and a new rule for adding people to a project without adding them to
every channel (D-025).

### R-006: Mentions

Status: Idea.

An @name in a channel would notify the person mentioned. The server cannot read the text, so it
cannot find mentions itself. Either the page sends the mentioned people's ids as signed metadata
the server can see, or each recipient's page or service worker looks for mentions after decrypting.
The first option shows the server who was mentioned, which D-020 would have to list.

### R-007: Edit and delete messages

Status: Idea.

Model them like reactions: new kinds of events that point at a message, with the kind signed
(D-016, D-030). Deleting can only hide a message in members' pages. Anyone who already loaded it
keeps their copy.

### R-008: Search

Status: Idea.

The server cannot search encrypted text. A chat can already search its loaded messages (#295).
What is missing is search across chats and over history not yet loaded, which must then be loaded
or kept on the device, for example in IndexedDB.

### R-009: Threads

Status: Idea.

Replies quote a message (D-029) but do not open a side conversation like a Slack thread. Find out
whether quotes are enough for students before building threads.

### R-011: Typing indicators and instant presence

Status: Idea.

Presence comes from check-ins: a person counts as online for a minute after a check-in from a tab
they were looking at. A tab open in the background does not keep them online. Typing indicators
could ride the ring of D-201: a typing state would have to change the sync fingerprint, and each
ring costs a check-in.

### R-012: Voice and video calls

Status: Idea, out of scope for now.

Calls need WebRTC and TURN servers, which cost money (D-003).

### R-017: Notes in a chat when people join or are removed

Status: Idea. Found while building R-003 on 2026-11-01.

Any member can add someone to a project or group, and the newcomer reads the whole history (D-026,
D-043). The other members see it only in the member count and the member list. WhatsApp shows
"Alice added Carol" in the chat, and Slack shows "Carol joined #general". A note in the message
list would tell everyone who can read along. The server already knows when each member joined, so
the notes would show it nothing new. They should not count as unread.

### R-073: Finish the parts of the agents window that need the agent

Status: Idea. Proposed 2026-11-22 with the agents window redesign (#298).

Why: the agents window design (the Claude Design canvas, artboards Main and ModelPicker) shows
controls that the page could not drive. The agent has no message for them, so #298 left
them out instead of showing controls that do nothing.

Scope: the folder browser, effort and switching setup are done (D-153, D-162). What is left is a
new folder by cloning: the owner clones a project's repository on a laptop from New project
(D-193), without a run or a question waiting for it. Today `askClone` needs one.

Done when: cloning works from the window, signed, and the rules files name the new fields.

### R-128: Bots work with cards, docs and pull requests

Status: Idea. Set aside on 2026-12-23 while building the Bots page (#670).

Why: a bot reads its team's board but changes nothing on it, and wakes only on messages and at a set
time. A bot that reviews or plans wants to know when a pull request opens or a card moves.

Scope: wake a bot when a card changes, or when a pull request of its team opens. Let it draft a card
or a doc edit for its owner's yes, as a post waits now. A turn still gets no tools (D-265).

Done when a bot wakes on a changed card, and a card it drafts reaches the board with one click.

## Known issues

### K-99: The Mac desktop app may not update itself

Status: Blocked. Found on 2026-12-02 from the code, in the audit of the desktop app (#380). It needs
the owner: only they can get an Apple Developer ID.

The Mac app is ad-hoc signed (`identity: '-'` in `desktop/electron-builder.yml`). electron-updater
installs a Mac update through Squirrel.Mac, which usually refuses an update whose signature does
not match the running app's designated requirement. An ad-hoc signature changes with every build,
so each update may fail and leave the owner on the old version without a word. Nobody has tested it.

Done when the Mac app is signed with a Developer ID and notarized, and an installed release updates
itself to the next one.

Until then the Mac app does not use Squirrel.Mac: it asks, then runs the release's install line
(R-084, D-183). A signed app could go back to updating in place.

### K-146: The page sends the password whenever the server asks for an upgrade

Status: Idea. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: `client/src/e2ee/account.ts` posts the plain password whenever the server answers
`upgrade_required`, and the server decides that from `users.auth_version` alone. No device remembers
that an account already signs in with a login key. So a database write of `auth_version = 1` makes
the next sign-in send the password. Someone who also reads request bodies on the host then has the
password, and with it the backup key and every private key. D-019 keeps the upgrade for accounts
from before encryption.

Question: retire the upgrade if no `auth_version` 1 account is left, or have the device remember an
upgraded account and never send its password again?

Done when the owner picks one, and the code follows.

### K-147: Bark alert IVs have only 48 random bits

Status: Idea. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: `randomIv` in `server/bark.ts` draws 12 hex characters, 48 random bits, for AES-256-GCM under
one long-lived key per person. Two alerts that share an IV let Apple combine them, and forge alerts
under that key. The odds stay tiny at a class's volume: about 0.2% after a million alerts to one
phone.

Scope: draw the 12 characters from a 64-character alphabet, for 72 bits, once a check shows that
Bark takes any UTF-8 IV.

Done when Bark on a real phone decrypts alerts with the wider IVs.

### K-148: Sign-in and pairing limits count per address only

Status: Idea. Not yet confirmed: it depends on the address Tailscale Funnel passes on. Found on
2026-12-10 from the code, in an audit of the whole repository.

Why: `limitAuth` in `server/api/context.ts` and `POST /api/pairings` key their limits by the full
client address, and no limit counts per account. If clients reach the server over IPv6 and Funnel
passes their address on, one attacker holds a whole /64 of addresses. That allows unlimited password
guesses against one account, and unlimited scrypt work on `/api/auth/login` and `/api/pairings`.

Scope: check what `req.ip` holds behind Funnel. If it can be IPv6, key those limits by /64, and add
a limit per username on sign-in.

Done when a check on the owner's server says what `req.ip` holds, and the limits follow.

### K-150: In a browser the page's audio context runs for as long as the tab lives

Status: Idea. Found on 2026-12-11 while measuring the desktop app at rest (#568, D-226).

Why: the page makes its audio context at the first click or sound and never stops it. A running
context keeps an audio thread and the system's output going. In the desktop app that was about one
second of processor time a minute, most of what the app used at rest, and on a phone it costs
battery. D-226 suspends it between sounds in the desktop app only: a browser locks audio until a
click, and nobody has tried whether Safari and an iPhone start a suspended context again without
one.

Scope: suspend the context between sounds in browsers too, and keep the first click's unlock. Try a
message and an urgent message in Safari on a Mac and on an iPhone, in a tab and from the home
screen, with the page in view, and again after a call or another app has interrupted its audio.
WebKit's tracker has reports of a `resume()` that never settles after such a break (bugs 281566 and
273511, not read in full), so keep a click able to start the context again.

Done when the context is suspended at rest in every browser, and both sounds still play in Safari
and on an iPhone.

### K-151: On Windows the desktop app's agent is still a program with Node inside

Status: Idea. Not yet confirmed: it needs a Windows machine. Found on 2026-12-11 from Node's and
libuv's documentation, while the agent moved onto Electron's Node elsewhere (#568, D-224).

Why: on macOS and Linux the app runs its agent on its own Electron as Node. On Windows that agent
would have no console, so Windows would open a console window for each program it starts, such as
git and the harnesses. So the Windows app still ships `webchat-agent.exe`, and its download did not
shrink. The app also starts that program without `windowsHide`, so it may show a console window of
its own today.

Measured on GitHub's Windows runner on 2026-12-11 (#568): the agent's program is 101 MB of the
app's 427 MB. Packed whole by 7-Zip at its highest level the app is 117 MB, and 93 MB without that
program, where the installer is 141 MB. The installer packs each file alone, so that an update
downloads only the files that changed (`differentialPackage`). Half of 0.35.4's installer is 75 MB,
so Electron alone stays over half on Windows.

Scope: on a Windows machine, see which windows the app's agent and the programs it starts open.
Start the agent hidden. Then move it onto Electron, with every program it starts hidden too.

Done when the Windows app ships no second Node and opens no console window.

### K-152: A packaged desktop app opens a DevTools port when its command line asks

Status: Idea. Found on 2026-12-11 while measuring the app (#568): a packaged copy started with
`--remote-debugging-port=9334` answered on that port.

Why: D-178 says a packaged app never opens a DevTools port, since it holds the owner's keys, and
`debugPort` in `policy.ts` keeps `WEBCHAT_DESKTOP_DEBUG_PORT` from one. Chromium reads the switch
itself, though. So a program of the owner that starts the app with it can read every chat the page
has open, with no password.

Scope: a packaged app removes `remote-debugging-port` and `remote-debugging-pipe` from its command
line before it is ready. Node's `--inspect` opens too: a packaged copy started with
`--inspect=9231` answered there on 2026-12-11, and that port runs code in the main process. A fuse
governs it.

Done when a packaged app started with either switch opens no port, and the desktop job checks it.

### K-153: An empty `claude.json` stops the agent at every start

Status: Idea. Found on 2026-12-11 while measuring the desktop app (#568): a test agent that was
killed left `runner/laptop/claude.json` empty. From then on the agent quit at each start with
"Unexpected end of JSON input", and the app's second try ended the same way.

Why: `writeSettings` in `agent/claude.ts` writes the plugin's settings file in place, so a kill or a
power cut during the write leaves it empty or cut short. `sandboxProblem` takes a missing file as
`{}`, but one that does not parse throws, and nothing catches that at start. The owner sees an agent
that never comes online, and nothing says why.

Scope: write the file through `writeState` in `agent/pluginFiles.ts`, which exists for this. Decide
what a settings file that does not parse means for the sandbox check: write it anew, or say so.

Done when an agent whose `claude.json` is empty or cut short starts, and a test shows it.

### K-154: The Linux desktop app packs with gzip on AppImage's old runtime

Status: Idea. Not yet confirmed: it needs a Linux desktop. Found on 2026-12-11 in electron-builder's
source, while the app's downloads were cut (#568).

Why: the AppImage is 124 MB, the largest of the three downloads, and nearly all of it is Electron.
electron-builder packs it with gzip on its old runtime, which starts only where `libfuse2` is
installed. Its newer runtime needs no such library and packs with zstd, which is smaller and unpacks
faster at each launch. electron-builder 26.18.0 still calls that runtime a beta
(`toolsets.appimage`).

Measured on GitHub's Linux runner on 2026-12-11 (#568), from the app's 282 MB unpacked. As now,
with gzip, it is 124 MB and unpacks whole on one core in 1.2 s. With zstd at level 22 in blocks of
1 MB it is 105 MB and unpacks in 0.5 s. With xz in blocks of 1 MB it is 97 MB and unpacks in 3.3 s.
As a `.tar.xz` it is 89 MB, where half of 0.35.4's 174 MB is 87 MB. An install line could unpack
that, but the app would then take 282 MB on disk, not 124 MB, and need an update of its own, since
electron-updater updates only an AppImage.

Scope: on a Linux desktop, build with `toolsets.appimage` and compare the size, the launch and an
update in place. `appImage.compression: xz` on the old runtime packs smaller still, but an AppImage
unpacks what it reads at each launch, and xz unpacks several times slower than gzip.

Done when the Linux download is measured both ways and the smaller one that launches no slower
ships, or a measurement shows nothing to gain.

### K-156: Each size and weight of the system font holds 1 MB in the desktop app's page

Status: Idea. Measured on 2026-12-11 in the desktop app on macOS (#568). Not checked in Chrome,
in Safari, or on Windows and Linux.

Why: the page's font is `system-ui`, on a Mac the variable font San Francisco. For each size and
weight of it that the page has drawn, Chromium holds two blocks of 448 KB and 320 KB, about 1.1 MB
of the process. The list of chats alone draws 11 such pairs. Its process holds 46 MB, 35 MB with
one size and weight for everything, 37 MB with four weights in one size and 42 MB with eight sizes
in one weight. Helvetica Neue in the same sizes and weights holds 37 MB. `font-optical-sizing: none`
changes nothing, and `-apple-system` and `SF Pro Text` only fall back to another font in Chromium.

Scope: the owner's call, since it changes how the app looks. Either fewer pairs, where 10 px in 500
and 600 and 12 px in 600 beside 12.24 px in 700 are near ones, or a named font on a Mac. Measure in
Chrome and Safari first: the page is the same in a browser.

Done when the list of chats draws at most 6 pairs, or the owner decides the type stays.

### K-157: Nobody has seen the desktop app's alert on the screen

Status: Idea. Found on 2026-12-11 while building R-110 (#569). Not confirmed either way.

Why: with its window closed, the desktop app alerts from its page, which calls the service worker's
`showNotification` (D-179, D-234). In test copies on macOS that call resolved for every message, and
no banner was seen; a plain `new Notification` from the unpackaged copy fired no `show` event
either. The test copies were unsigned, and macOS never asked to allow their notifications, so this
may be the test setup alone. If it is the app, a closed window alerts only by its sound and its
Dock badge.

Scope: with the installed app, close the window and send a message from a second account. If no
banner shows, the main process shows it with Electron's `Notification`, with the title and text the
page hands it, as it takes the badge's count from the page.

Done when a banner with the message's text shows for the installed app with its window closed, or
this entry says why it cannot.

### K-159: The merge box says every check passed beside one that failed

Status: Idea. Found on 2026-12-13 while trying R-112 in a browser (#587).

Why: when a repository requires no checks, GitHub merges a pull request whose checks failed or
still run, and calls its state `UNSTABLE`. `MERGEABLE_STATES` in `server/github.ts` counts that
state as mergeable, so the merge box in `PullDetails.tsx` says "Every check and review GitHub
requires has passed." Right below it, the same pane lists the failed check in red. The line is
true, since GitHub requires none, but it reads as a contradiction, and someone may merge thinking
the checks passed. Most repositories on a personal account require no checks.

Scope: the merge box's line for a pull request that GitHub would merge while a check failed or
still runs. The line says so, and that GitHub requires none of them. Merge stays offered, and
GitHub's rules still decide.

Done when a pull request with a failed check, in a repository that requires no checks, shows a line
that says a check failed and GitHub would still merge it, and one whose checks all passed keeps
today's line.

### K-161: A busy bot makes its agent's chat long, and the page loads all of it

Status: Idea. Found on 2026-12-23 while building the Bots page (#670). Not measured.

Why: every word of a bot, its notes and its talks are messages in the one chat of the owner and
their agent, which the page loads whole (D-133). A bot may take 100 turns a day, so a few bots add
thousands of messages a month, and the Coding agents pane waits for them too.

Scope: measure the Bots page and the Coding agents pane with 10,000 bot messages first. Then load the
last days, and older ones when someone scrolls, with a `saved` note per bot repeated often enough to
find.

Done when both panes open in under a second with 10,000 bot messages in the chat.

### K-169: A run that paused by itself reminds its owner as if they had stopped it

Status: Idea. Found on 2026-12-24 by reading the code, while building K-167 (#713).

Why: since K-166 a card run also pauses by itself, when its form is still wrong after two reminders.
`pause` in `agent/plugin.ts` marks both kinds `stopped: true`. So after a day `pollPulls` says "I am
still stopped on K-7" for either, and the owner may look for a Stop they never pressed. The first
message is right: it says why the run paused.

Scope: that reminder, in its report and its note.

Done when a test shows that a run that paused by itself says so after a day, and that one the owner
stopped keeps its words.

### K-170: A failed turn Claude Code starts on its own can show its last words to a group

Status: Idea. Found on 2026-12-24 by reading the code, while building R-129 (#714). Fix it before `GROUPS.on` turns on.

Why: when the owner's mention in a group fails, the group reads only "I could not answer this time."
A turn that Claude Code starts on its own after that mention (D-248) has no such rule. When it
fails, `laterOf` in `agent/claude.ts` passes up to 500 characters of its last words, and
`Conversations.later` posts them in the conversation's chat, a group too. They can name folders or
errors of the owner's laptop. Nobody meets this while `GROUPS.on` is false.

Scope: the failure text of such a turn, outside the owner's direct chat.

Done when a test shows that it tells a group no more than a failed mention does, and that the
owner's direct chat still gets the reason.

### K-171: A permission request of Hermes or Antigravity gets no reply when its turn ends

Status: Idea. Found on 2026-12-25 while building R-132 (#716), and reproduced with the stand-in agent of `test/acp.test.ts`. Not seen with a real agent.

Why: `permission` in `agent/acp.ts` waits only for the owner. When the turn ends first, the agent
never hears back. An agent that called `submit_answer` with its request still open cannot end its
turn, so WebChat waits out both limits and closes the process: the turn took 21 seconds, and an open
question, which #716 answers with `cancel`, took under one. After Stop the process closes within
about a second anyway, but ACP says a client must answer each pending request with `cancelled`.

Scope: `permission` stops waiting on `turn.ended`, as `question` does, and answers `cancelled`.

Done when tests show that an open permission request gets `cancelled` after Stop and after an answer
that came meanwhile, and that the turn with that answer ends without waiting out a limit.

### K-172: The page from the device was tried only in Chromium

Status: Idea. Found on 2026-12-25 while building D-273 (#719).

Why: a launch now takes the page, its code and the last chats from the device. Safari and Firefox run
the same code, but nobody has looked. A browser without `addRoutes` also starts the service worker
again for a check-in after it has rested, and nobody has timed that.

Scope: a launch, a launch with no network, and the first launch after a deploy, in Safari on an iPhone
and in Firefox, with two accounts.

Done when all three work there, and a check-in after a minute of rest is timed against main.

### K-173: An account the server adds to a group or a team gets the next key

Status: Idea. Split from K-134 on 2026-12-25 (#729), which closed direct chats and channels (D-277).

Why: a group's member list comes from the server unsigned, and so does a team's. Someone who can
write to the database adds an account to a group, or to a team and its channels, and sets
`needs_new_key`. The next check-in of a member's page wraps a new key for everyone listed, with the
older keys linked inside, so the account reads the history and every later message. It shows in the
member list, and nothing else tells anyone (R-017). D-020 and docs/security.md list this.

Scope: the two parts of K-134 that #729 left out. Make a new key on `needsNewKey` only when someone
this device saw is gone from the list. That needs the members each device saw per chat, kept across
reloads, and a chat stays unsendable when no remaining member's device saw the leaver, so decide
first whether that cost is acceptable. Show a line in the chat when its key changes, naming who made
it. A copy names only who wrapped it, which for someone added later is whoever added them.

Done when a test shows that a group with a member the server added gets no new key from a page while
nobody left, that a real leave still gets one, and a chat shows who made its newest key.

### K-174: Ending a session does not reach a Codex that is still starting

Status: Idea. Found on 2026-12-25 while building K-163 (#731), and reproduced with the stand-in `codex` of `test/fakes.ts`. Not seen with a real Codex.

Why: `end` in `agent/codex.ts` closes only what `lives` holds, and a Codex enters `lives` once its
start is over. `endLeft` skips it too, as the agent's own child. Measured with a session ended 1 s
into a start, and no Stop: a Codex that never answered stayed, with its turn, until the 60 s deadline
of D-275. One that took 3 s to start ran the whole turn in the ended session, and its process went
on after it. A turn that already runs ends at once. Only a hand over ends a session with a turn
open: the new harness got its summary after 60 s, and in the slow case after the old one's answer.
The page offers a hand over only while no turn runs, so it takes a second page that is behind.

Scope: `end` also stops a start that is under way, as `opening` in `agent/acp.ts` does.

Done when a test with a `codex` that never answers shows that ending its session during the start
ends the turn at once and leaves no process, and that another session's start goes on.

### K-175: `npm test` can leave a file's last tests out of its report

Status: Idea. Found on 2026-12-25 in a CI run of #726, whose report stopped inside `test/panes.test.ts` and counted two tests fewer. Reproduced outside WebChat on Node 26.15.0.

Why: `npm test` passes `--test-force-exit`, which can end a file's process before the report of its
last tests is out. A failing test still fails the run, but the report may not name it, so whoever
reads CI cannot tell what broke. In a file of 400 passing tests and a failing last one, 12 of 60
runs lost the end of the report and the failing test's name. Without the flag, none of 60 did.

Scope: `npm test` and the Electron run in `ci.yml`. Both need what the flag does, since a test that
leaves something open never ends without it.

Done when 60 runs of such a file, started as `npm test` starts one, all name the failing test, and
the suite still ends on its own.

### K-176: `host` and `ssl` in the query of `DATABASE_URL` get around the TLS choice

Status: Idea. Found on 2026-12-25 while fixing K-141 in #740, with the real server on a local Postgres that has TLS on.

Why: `connectPostgres` in `server/sql.ts` picks TLS from the host before the `?`, but node-postgres
connects to a `host` in the query instead. `postgres://localhost/webchat?host=db.example.com` sends
everything to that host in plain text, with no warning. An `ssl` in the query also replaces what
`connectPostgres` chose. `?sslmode=verify-full&ssl=no-verify` checks no certificate and logs
nothing, and `?ssl=true` checks it while the log says it does not. The owner's server names a Unix
socket in `host`, which is right to stay plain.

Scope: choose from the host that node-postgres connects to, and count a Unix socket as local. Let an
`sslmode` win over `ssl`, as node-postgres does. The first makes a URL without `sslmode` use TLS
where it does not today, which is the owner's call.

Done when a test shows that a remote `host` in the query gets the same TLS and warning as one before
the `?`, that `ssl` cannot undo `verify-full`, and that a Unix socket still connects.

### K-177: A toast cuts a refusal's reason after one line

Status: Idea. Found on 2026-12-25 in the browser check of K-134 (#729).

Why: a toast shows its body on one line, at most 340 pixels wide, and ends it with an ellipsis
(`.toast-main span` in `client/src/styles/chat.css`). A message that is not sent gives its reason
there and nowhere else. About 44 characters fit. So "The security code of whoever shared this chat's
key changed. Check it first." loses what to do, and "Someone left this chat, and its new key is not
ready yet. Try again." loses its end.

Scope: show the whole reason of a message that was not sent, in the toast or under the message. A
message preview in a toast stays one line.

Done when the longest reason the page gives for an unsent message reads whole at 375 pixels and at
desktop width.

### K-178: The repositories dialog says to install the app when the person lacks the access to link

Status: Idea. Found on 2026-12-25 while fixing K-139 in #734, in a browser with a stand-in GitHub. What the dialog says is the owner's call.

Why: only an admin or maintainer of a repository can link it (D-050). A team's owner who can only
read or write to it, and manages no other repository the app is on, sees "First install the WebChat
app on the repository on GitHub", even when a teammate already has. "Already installed? Choose a
repository" sends them through GitHub and back to the same text, with no message. Someone who
manages another repository gets a list that leaves this one out and does not say why. Collaborators
on a personal account's repository always end here, since GitHub cannot make them more than that.

Scope: `linkableRepos` in `server/githubApp.ts` sees the repositories it leaves out, and nothing
passes that on. When it left some out, the dialog says that the app is installed, but that linking
takes an admin or maintainer on GitHub. It names the two ways on: get that role, or hand the team to
someone who has it (D-045). It keeps the install text for a person whose listing is empty.

Done when a team's owner with only write access to a repository the app is on reads why they cannot
link it and what to do, one whose listing is empty still reads to install the app, and a test shows
both.

### K-179: A request that a deletion overtakes can still write for the deleted account

Status: Idea. Found on 2026-12-25 while fixing K-142. Reproduced over HTTP on a local server for a new group. The GitHub case is from the code, not run.

Why: `requireAuth` and `requireKeys` in `server/api/context.ts` check `deleted_at` before the write,
so a deletion that commits in between is missed.

- A new group keeps the deleted person, which D-088 rules out. When it is the creator, nobody can
  manage the group: the member who was left got a 403 for deleting it, and can only leave.
- `saveGithubAccount` in `server/db/github.ts` runs after GitHub answers, for which it waits up to
  10 seconds. The server then keeps a deleted account's sealed GitHub token, and
  `githubAccountsDue` polls GitHub with it.

Scope: `createConversation`, `addGroupMembers`, `createProject`, `addProjectMembers` and
`saveGithubAccount`. Only the first was run, so check the others first. Lock the people's rows and
refuse a deleted one, as `approvePairing` does.

Done when a test shows that after a deletion commits, none of these writes a row for that account.

### K-180: A page of many crafted texts still adds up

Status: Idea. Found on 2026-12-25 while fixing K-136 (#730).

Why: D-278 bounds what one text costs, and a page shows many. A doc of 10 sections that each draw
10,000 table cells took Chrome 571 ms to show, with one task of 124 ms, and a doc has no limit on
sections. `PullDetails` shows a pull request's body and its last 50 comments, each up to 65,536
characters from anyone on GitHub. The worst such text takes Node 35 ms, before a browser lays it out.

Scope: count table cells and inline spans for the page, not for each text, or draw only the texts
near the screen. Cut a pull request's body and comments to a set length.

Done when a doc of 100 such sections and a pull request of 50 such comments each show with no task
longer than 200 ms.

### K-183: The test of two clones at once saw the repository cloned twice

Status: Idea. Found on 2026-12-25 in a full `npm test` on a laptop, while finishing K-136 (#730). Not
investigated.

Why: `two clones of one repository at once clone it once (AG8)` in `test/keyholderFixes.test.ts`
asks for two clones of `acme/app` at once and expects one. It failed in one of four full runs, and
the next full run on the same code passed. Run alone, it passed three times out of three. #730
changes no agent code. The failure, with the temporary folder cut to `…`:

```
✖ two clones of one repository at once clone it once (AG8) (16.1845ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
  + actual - expected
    [
      '…/plugin-9cBW7t/acme/app',
  +   '…/plugin-9cBW7t/acme/app'
    ]
      at TestContext.<anonymous> (test/keyholderFixes.test.ts:223:10)
```

If the agent's code is at fault, two requests that arrive together can clone into one folder twice.
If the test is at fault, it fails runs at random and hides real failures.

Scope: find which one it is, then fix that one. The test's `checkout` stand-in always answers that no
folder exists, even after the first clone. So log the order of both requests' steps in a failing run,
from the check for a folder to the end of the clone. The code is at fault if the second request
starts its clone before the first one ends. The test is at fault if the second starts after it, and
a `checkout` that finds the first clone's folder makes the failure go away.

Done when the cause is written down with such a run, and the test passes 200 times in a row while the
rest of the suite runs beside it.

### K-184: A Codex session shows edits that were never made, and a subagent's words as its own

Status: Idea. Found on 2026-12-25 while building K-164 (#739), and reproduced with the stand-in
`codex` of `test/fakes.ts`. Neither was seen with a real Codex.

Why: `note()` in `agent/codex.ts` leaves out two fields that Codex sends. A `fileChange` item ends
with a `status`, and one that is `declined` or `failed` still shows "Edited sum.js" with its diff,
even right after the owner denied it. And a subagent's items come on the same connection under their
own `threadId`: its message shows as the text the session is writing, and its token count as the
session's context. For Claude Code, only a subagent's commands, edits and tools show (D-248).

Scope: an edit's step needs the status `completed`. The text, the last message and the context come
only from the session's own thread.

Done when a test whose fake ends an edit as `declined` and as `failed` shows neither, and one whose
fake sends a subagent's message and token count shows neither.

### K-187: Codex's own questions and wider access are refused, once Codex turns them on

Status: Blocked. Split from K-165 on 2026-12-25 (#742). In Codex 0.180.0 the features behind both are
off and under development: `default_mode_request_user_input` and `request_permissions_tool`.

Why: `approval()` in `agent/codex.ts` answers two of Codex's requests with an error, and the owner
sees nothing: `item/tool/requestUserInput`, Codex's own questions with choices, and
`item/permissions/requestApproval`, wider access for the turn.

Scope: look at `codex features list` after a Codex update. Once one is on, show it through `Permits`,
the first with the `questions` of D-268, as `question()` does for an MCP server (D-283).

Done when a real Codex asks each of them, and the owner's answer reaches it.

### K-189: A test of the ACP adapter reads its stand-in's log while a line is half written

Status: Idea. Found on 2026-12-25 in CI's `test` job for #729 at 01b08401, which changes none of
that code. The same commit passed on a laptop. Not reproduced: it was the only such failure in the
last 25 failed CI runs.

Why: `log` in `test/acp.test.ts` reads the stand-in's whole log file and parses every line. Tests
poll it every 20 ms while the stand-in, another process, still appends lines with
`fs.appendFileSync`. A read that sees part of a line makes `JSON.parse` throw, and the test fails.
"the owner's cancel sends the agent a cancel, ends its process and fails the turn" failed that way
in its wait for the prompt:

```
SyntaxError [Error]: Unterminated string in JSON at position 466 (line 1 column 467)
    at JSON.parse (<anonymous>)
    at <anonymous> (test/acp.test.ts:273:27)
    at log (test/acp.test.ts:273:8)
    at async logged (test/acp.test.ts:274:42)
    at async TestContext.<anonymous> (test/acp.test.ts:741:14)
```

A complete line always parses, since the stand-in writes `JSON.stringify(entry)` and a newline. On
macOS a script with the same writer and reader found no half line in 11,000 reads, so a laptop does
not show it. That Linux lets a reader see part of a write is from how its file systems work, not
measured here.

Scope: `log` in `test/acp.test.ts` parses only the lines that end in a newline. The stand-ins of
`test/fakes.ts` write their logs the same way, and `test/agentHarness.test.ts` reads them while
they run, so check those readers too.

Done when a read of a log whose last line is cut gives the whole lines before it, and no reader of
a stand-in's log parses a line with no newline after it.

### K-190: A signed message marked urgent in the database still rings a Bark phone

Status: Idea. Found on 2026-12-25 while fixing K-138 (#744), and reproduced there with a local
server: a normal message whose row got `urgent = true` sent a `critical` Bark alert at the next ring.

Why: the server rings any unread `message` with an envelope (`unreadUrgentFrom` in
`server/db/rows.ts`) and never checks its signature, which covers the urgent flag (D-016). A browser
checks it and shows an ordinary notification, though again every 15 seconds. Bark cannot check it,
so someone who can write to the database can ring a phone through silent mode for 3 days.

Scope: before a ring, the server checks the envelope's signature against the sender's public signing
key and the row's own fields, with `shared/e2ee.ts`. That needs no chat key. Whoever writes to the
database can also change the stored public key, so this stops a changed flag, not a forged account.

Done when a test shows that a signed message changed to urgent in the database rings neither Web
Push nor Bark, and one its sender marked urgent still rings.

### K-191: A leaked database lets anyone alert a Bark phone, with any link

Status: Idea. Found on 2026-12-25 from the code, while fixing K-140 (#745).

Why: `webchat.bark_devices` keeps each phone's APNs token as it is, and the key that signs a push to
the Bark app is public, since Bark publishes it (docs/hosting.md). So a copy of the database is all
it takes to send those phones an alert with any text and any link, also a critical one that rings
through silent mode. K-140 closed this for Web Push only: Bark opens the link itself, and no code of
ours can refuse it.

Scope: encrypt the device tokens under a key from the settings, as D-033 does for GitHub tokens, and
convert the rows there are. A restored database then needs the same settings.

Done when a test finds no phone's token in the database, and a linked phone still gets its alerts.

### K-192: A leaked database holds the invite code and the key that signs file addresses

Status: Idea. Found on 2026-12-25 while fixing K-140 (#745): after setup moved the push keys, a
local server's `webchat.meta` still held `invite_code` and `files_secret`.

Why: `server/app.ts` keeps both there. With the code, anyone can sign up and see everyone's name and
online status (D-002). With the secret, anyone can sign a download address for each file id in the
dump and fetch the file. It stays unreadable without its chat's key (D-123).

Scope: a setting for the files secret, and `deploy/setup.sh` moves both as it moves the push keys
(D-284). `INVITE_CODE` exists already, and a new code locks nobody out.

Done when `webchat.meta` holds neither after setup, and the test in `test/deploy.test.ts` shows it.

### K-193: The test of Antigravity's question once missed the line that Stop sends

Status: Idea. Found on 2026-12-25 in CI's `test` job for #696 at 3aa40284, the release of 0.35.16,
which changes only the version files. Main's CI passed on the same code at 80a14aa7, and a second run
of the job passed. Not investigated.

Why: "Antigravity's question waits for its owner in a chat and in a card's own thread, and a pick, a
skip and Stop each close it (R-132)" in `test/agentRunner.ts` expects two lines after Stop and got
one:

```
✖ Antigravity's question waits for its owner in a chat and in a card's own thread, and a pick, a skip and Stop each close it (R-132) (851.052613ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
  + actual - expected
    {
      said: [
        [
          'failed',
          'I stopped, as you asked.'
        ],
  -     [
  -       'stopped',
  -       'Stopped.'
  -     ]
      ],
      told: '{"action":"cancel"}'
    }
      at TestContext.<anonymous> (test/agentRunner.ts:487:18)
```

If the test is at fault, it fails runs at random, as K-183 and K-189 do, and this one held up a
release. If the agent is at fault, a Stop during a question can leave its "Stopped." line unsent.

Scope: find which one it is, then fix that one.

Done when the cause is written down with a failing run, and the test passes 200 times in a row while
the rest of the suite runs beside it.

### K-194: The file test fails when the clock's digits spell its secret

Status: Idea. Found on 2026-12-25 while fixing K-181 (#750), and reproduced there with the clock
started at 1798177307000.

Why: "a file reaches the store only as ciphertext, and only members get its address (R-005)" in
`test/chat.test.ts` uploads a report whose answer is 7731, then checks that `7731` is nowhere in the
stored files and their rows. A row holds its time in milliseconds, so the test fails at
1798177310000 although nothing leaked, about one time in 1,400. No other test fails with it.

Scope: that test. Search for words of the report, as K-181 does for a message.

Done when that test passes with the clock at 1798177310000.

### K-195: The agent suite once failed while it removed its own folder

Status: Idea. Found on 2026-12-25 in the merge queue's `build` job for #750, on top of 85684f3b. The
same files passed that job in the pull request's own run, and the queue's second run passed. Not
investigated.

Why: the `build` job runs the agent tests again in Electron. Every test that ran passed, and the
suite still failed, because the `after` hook in `test/agentSuite.ts` could not remove the folder the
suite made:

```
ℹ tests 316
ℹ pass 315
ℹ fail 0
ℹ skipped 1

test at test/agentSuite.ts:1:856
✖ agent client (R-027) (93022.207273ms)
  [Error: ENOTEMPTY: directory not empty, rmdir '/tmp/webchat-agent-JG8xDu/plugin'] { errno: -39, code: 'ENOTEMPTY', syscall: 'rmdir', path: '/tmp/webchat-agent-JG8xDu/plugin' }
```

`fs.rm` reports this when a file appears in a folder while it empties it, so something probably
still wrote under `plugin`. If a test leaves work running, the suite fails runs at random, as K-183,
K-189 and K-193 do, and this one dropped a pull request from the merge queue. If the agent is at
fault, it writes to its folder after it was told to stop.

Scope: find what wrote there, then fix that one.

Done when the cause is written down with a failing run, and the suite passes 200 times in a row in
Electron while the rest of the tests run beside it.

## Open questions

### Q-2: One community per deployment?

Status: Idea.

Everyone on a deployment can see everyone else (D-002). A student in several classes may want
separate spaces. Projects already group people. Is that enough, or should one deployment host
several communities?

### Q-4: When does WebChat reach 1.0.0?

Status: Idea.

WebChat stays at 0.y.z while it is in early development (D-055). Version 1.0.0 would promise that
no upgrade within 1.x needs a step from the person who runs it. Decide what must hold first, for
example an upgrade path that people who self-host can trust.

### Q-8: Can a project have its own invite code?

Status: Idea.

Why: the new design's member settings show an invite code for the project, with New code and Copy.
The project switcher offers Join with an invite code, and the Members menu offers Copy invite link.
The app frame pull request leaves all three out, because nothing behind them exists yet.

What stands in the way: a deployment has one invite code, for signing up, and everyone on it can
already find everyone else (D-002). Joining a project is not something a newcomer can do alone.
Someone already in the project must wrap every channel's key for them under the project's lock
(D-025, D-026), and only a member's browser holds those keys. So a code cannot let someone in by
itself. At most it could ask to join, and a member online would then let them in.

The question: is "ask to join, a member approves" worth a server change, a migration and a new
place where a request waits? Or does Add Member, which already finds anyone on the deployment,
cover it, so the design drops the code?

Done when the owner picks one, and the design or a new R-item follows.

### Q-10: Should the desktop app leave Electron to get below its floor?

Status: Idea. Asked on 2026-12-11, after #568 took what Electron allows (D-224).

Why: the goal was an app half as heavy and twice as fast. The download is half on macOS, the app on
disk is under a third as the install line stores it (D-229), and the agent, the chats after a reload
and each pane come in less than half the time. Two numbers stop short. Memory at rest went from 156
MB to 143 MB. The chats show 0.48 s after a launch that follows another, where they took 0.84 s, and
0.75 s after a launch in turns with other apps, where they took 1.26 s (D-230).

What stands in the way: Electron itself. Its four processes hold 120 MB of the 143 MB, and the agent
the rest. The page's code is not what weighs: at rest its JS heap is 3.4 MB. What it shows weighs
more, as the figures for each process say below. On the test machine an empty Electron window, which shows one line of
text, holds 84 MB, more than half of the old app's memory. It shows that line 0.37 s after a launch
that follows another, and 0.8 to 1.0 s after one in turns with other apps.

The question: is that floor fine, or is half worth a shell on each system's own web view, such as
Tauri? Such a shell is a few MB, but the agent then needs its own Node again, and the page would
have to be tried in three web views: notifications, the service worker and where the keys are kept.

Tried on macOS on 2026-12-11, with a window of 110 lines around the system's WKWebView and the same
account: it does not reach half either. The chats show 0.50 s after a launch that follows another,
where this app takes 0.47 s, and 1.32 s after one in turns with other apps, where this app takes
0.97 s. At rest it holds 90 MB with no agent, where Electron's four processes hold 145 MB, so with
the agent's own Node it would hold about 117 MB against the old app's 173 MB. Only the size is far
under half. The page also needs work there. WebKit keeps the keys a page stores under a master key
from the Keychain, and in a rebuilt shell the page's unlock hung there until the shell handed WebKit
a key of its own. A service worker's registration has no `pushManager`, which the page calls when a
session has ended.

Also measured on 2026-12-11, with no agent, where the app held 146 MB: with Chromium's
`--in-process-gpu` it held 134 MB, and with its network service inside the main process
(`--enable-features=NetworkServiceInProcess2`) 135 MB. Chromium supports neither on a desktop: a
graphics fault would then end the app, and the network code would run outside its sandbox. Low-end
device mode gave 142 MB and `--disable-gpu` 206 MB. None of the four is in the app.

Process by process, 30 s after a launch on 2026-12-11, the app held 170 MB and the empty window
83 MB: the page's process 46 MB against 17 MB, the graphics process 40 MB against 19 MB, the main
process 52 MB against 40 MB, the network process 9 MB against 7 MB, and the agent 23 MB. A full
garbage collection and a memory warning freed nothing. In the page's process the difference is
mostly fonts (K-156). In the graphics process it is what the page drew: 23 MB for the list of chats
in a window of 1280 by 860 points on a 2x screen. With a chat open the app holds 203 MB, and up to
230 MB after scrolling, 58 to 84 MB of it in the graphics process;
`--force-gpu-mem-available-mb=64` changed nothing. A closed window now lets that go (D-233), and the
agent holds 21 MB (D-232). R-110 built the one measured way under half (D-234): a closed window
gives up its page, and the app then holds 91 to 96 MB.

Half of the memory is out of reach for any shell that shows the page in a web view: the web view
with this page holds 90 MB or more, the agent's Node 21 MB, and half of the old app is 78 to 90 MB.
On Linux and Windows the downloads are 124 MB and 141 MB, where half is 87 MB and 75 MB; K-154 and
K-151 hold what could still come off there.

Done when the owner picks one, and a new R-item follows if the shell changes.

### Q-11: May some pull requests join the merge queue without the owner's go?

Status: Idea. Asked on 2026-12-13.

Why: every pull request waits for the owner to mark it ready (D-205). Some teams report that they
merge thousands of agent pull requests a month by letting checks stand in for that wait on routine
changes, with review after. Here the wait is short today. Of the 89 pull requests merged from #477
to #586, bar Release Please's, the median went from its last commit to ready in 4 minutes and was
open for 26. The wait is 16% of the time they were open, and 3 waited more than an hour. So the
gain is small while the owner is at the screen. It grows when they are away or more sessions run
at once.

What stands in the way: a green run does not show that a change keeps the product's promises.
Rule 1 of AGENTS.md has no check, and the tests cover only the cases they name (D-091). A change
people can see is judged by eye, from its screenshots. Main needs no approval (D-205) and the
server deploys the newest push that passed (D-211), so the go is the only stop before people get
the change.

The question: should a class of changes queue once its checks pass, with the owner's review after
and a revert when one is wrong? The narrowest class is Markdown alone, which already skips
typecheck, tests and build (D-076), though a rule file steers every agent. A wider class needs a
check for what the owner's eye catches now. Or does the go stay for all, since it costs minutes?

Done when the owner picks one, and D-205 changes or stays with the reason.

## Dropped

### R-131: An agent writes its chat reply as plain text

Status: Dropped on 2026-12-24. K-167 (#713) already keeps a reply that comes with no form, and here WebChat would have to guess the reply on every turn.

Why: in a conversation the agent fills in a form (`REPLY` in `agent/pluginSchemas.ts`), whose
`reply` is for a person and needs no form. Hermes and Antigravity would write it as ordinary text,
and call `submit_answer` only for choices, drafts or a board read. Claude Code and Codex would come
later. The reply could not get lost with the form, and would show while the agent writes it.

Measured on 2026-12-24:

- The reply would show only a second or two sooner: over ACP, Hermes sent 250 words in 2.1 seconds
  and Antigravity in 1.3.
- Told not to use the form, Claude Code, Hermes and Antigravity each ended a real turn with text
  about the form. Their answer came earlier.
- Hermes and Antigravity also wrote a sign-off after the answer, once a tool call came between.
- Asked to find and fix a bug, Antigravity ended its turn with no text at all. It called
  `submit_answer` only after a reminder, so an optional tool would still need reminders.

The rule of D-269 picked the answer in all three turns, but it is a guess: it can lose part of an
answer that a tool call splits. Today it runs only when the form is missing. Reopen this if
plain-text replies still get lost or cut, or if the agents mark which text is their answer.

### R-130: An agent reads the board without ending its turn

Status: Dropped on 2026-12-24. Measured that day: the extra turn starts in about 0.1 seconds, so a tool would save too little.

Why: on a board too big to send in full, an agent gets the titles and asks for a card's text through
`read` and `search` in its form (D-176). That ends its turn, and WebChat starts another, at most
twice (`afterReads` in `agent/briefs.ts`). A `read_board` tool would answer within the turn.

Measured in Claude Code's session records on the owner's laptop, from 2026-12-04 to 2026-12-24:

- 72 turns got the board as an index, and 15 of them asked for cards. None asked a second time.
- From the form to the next turn took 0.1 seconds at the median, and 4.2 at most.
- The turn that asked ran 26 seconds at the median, and the one that answered 23. With a tool the
  agent would still ask, read and answer, so nearly all of that stays.

It would need the tool connected to each harness, and changes to D-157, D-161 and D-165. Nearly all
of these turns were about this repository, where an agent can also read `docs/roadmap.md` itself.
Reopen it if agents on other projects ask far more often, or often need a second read.

### K-91: Astryx screens still lay out with raw `<div>` elements

Status: Dropped on 2026-12-05. D-181 (#388) removed Astryx, and its "No <div>" rule with it. Found on 2026-11-30 in a review of main at 760f0ee.

Why: the Astryx block in AGENTS.md says "No <div>", since components handle layout and spacing,
and no raw hex colors. R-053 moved every screen to Astryx. Yet 20 of the 33 components that import
Astryx still render raw `<div>` elements, 138 in all, most in `AgentsView.tsx` (20) and
`AgentThread.tsx` (16). `MembersDialog.tsx` wraps its header and body in `<div className=…>` inside
an Astryx `Dialog`, and `HarnessLogo` fills Claude Code's mark with `#D97757`. A session that
follows the block's self-check on a small change must then rewrite the whole screen, or leave the
rule broken.

What: D-129 keeps message bubbles, the reaction tray, board cards and doc sections in their own
markup, so those stay. The rest moves to Astryx layout components and tokens, one area per pull
request, as R-053 went.

Done when: outside the markup D-129 keeps, no component that imports Astryx renders a raw `<div>`
or a hex color, and each area moved is checked at desktop width and 375 pixels in light and dark
mode.

### R-056: A session cites a proposed decision before the board numbers it

Status: Dropped on 2026-12-03 by D-191 in #412. No board numbers a decision for a repository's files any more.

Why: a session that makes a decision waits for the owner, who adds it on the board, which numbers it
(D-117). Several sessions run at once and all wait on one person. Before the board, a session
reserved a number and went on (D-076).

Scope: code comments, rules lines and the pull request name a proposed decision by its file, such
as `docs/decisions/agent-board-auto-merge.md`. When the board numbers it, the agent's next copy
replaces that path with the number everywhere on `agent/board`. This changes D-117, so the owner
decides it first.

Done when: a session finishes a change that makes a decision without waiting for a number, and
main never shows a file path where a number should be.

### R-070: The board's copy merges without the owner

Status: Dropped on 2026-12-03 by D-191 in #412. No board's copy goes to a repository any more.

Why: main lags the board until the owner merges the `agent/board` pull request (D-117). Each sync
is one more chore for the owner. Sessions read the repository's copy, so a late merge sends them to
stale cards. The first copy (#170) changed 2,300 lines of `docs/decisions.md`, too much to review
by eye, so a review adds little.

Scope: the agent asks GitHub to merge `agent/board` once its checks pass, with
`gh pr merge --auto --squash`. CI already fails a pull request whose copy anyone else edits, and the
branch changes only the two copies and the proposal files the owner added. The owner can switch it
off on the board. This changes D-117, so the owner decides it first.

Done when: a board change reaches main with no click from the owner, and a pull request that
touches anything else on `agent/board` waits for them.

### R-001: Task board for projects, like Jira

Status: Dropped on 2026-11-04, replaced by R-021. The owner chose a board of decisions and roadmap cards, like this repository's own documents, over a Jira-style task board.

### R-010: Deadline reminders

Status: Dropped on 2026-11-22. It depended on R-001, the task board, which was dropped for R-021, so no tasks with deadlines exist to remind anyone of.

Reminders need a scheduler, such as the server's own timers (D-171). Reuse the `CRON_SECRET`
approach of the GitHub connector (D-034). A reminder that shows a task's title must be decrypted on
the device, like a message (D-017).

### R-023: Rebrand, step 2: a linear message feed instead of bubbles

Status: Dropped on 2026-11-05. #78 built it and reached main, and the owner reverted it: they prefer bubbles to a linear feed. D-084 is reverted.

R-024 to R-026, the rest of the rebrand, were dropped on 2026-11-05. The owner does not want
project-first navigation, new wording or a new name. The numbers stay taken.

### R-029: Hand a card to a teammate's agent

Status: Dropped on 2026-11-13. The owner no longer wants a teammate to run a card on someone else's agent. Since D-089 an agent runs only the cards its owner hands it, and that stays. The number stays taken.

### R-061: Run cards through a harness adapter, picked per session

Status: Dropped 2026-11-18: a duplicate of R-043, added from an old draft of R-043.

Order: first. Three pull requests in a row, each merged before the next is claimed: the seam
alone, as a `refactor` with no change in behavior; then the sealed per-harness state and the
Settings rows; then the harness named in each signed request, with the pickers and the host
harness for unprompted turns. The seam's pull request also rewrites the "background Claude"
lines of `.claude/rules/projects.md` to "the harness's turn" and adds one line: an adapter owns
the turn, the isolation proof and the setup it offers, and `plugin.ts` never names a harness.
Every other card waits for the seam. The daemon host may start beside the second pull request.

Why: the agent's turn, its isolation proof and the setup it loads are Claude Code's command
line, settings files and hook format, in `agent/claude.ts` and `agent/plugin.ts`. The sealed
protocol, `Runs`, `Conversations` and the workflow in the plugin know no harness. A student
whose team uses Codex or OpenCode cannot run an agent at all.

Scope: one `Harness` interface in `agent/harness.ts` with three methods: `turn` runs one turn in
a folder with the brief on stdin and a JSON answer for a schema, `refusal` says why this laptop
cannot run cards with it, and `offers` names the instructions file, the skills folder and the
few knobs it can honor. The Claude adapter is today's code moved behind it, so a Claude Code
owner sees no change. Each harness the laptop found goes to the owner sealed in `SetupState`,
with its state and knobs, and Settings shows one row per harness with an enable toggle instead
of three hard-coded checkboxes. The owner names the harness, signed, in each card run and each
conversation, as the repository is named today (D-093): a second line in the card's play menu
and a picker beside the repository in the composer. No stored default; the page remembers the
last pick in the browser only. A session keeps the harness that started it, so fix rounds and
replies resume with the right one. Turns nobody picked for, "Check again" (D-116) and proposal
drafts (D-117), run on the host harness: Claude Code when the plugin hosts, the first enabled
harness when the daemon does. The check-in's level becomes the union over enabled harnesses.

Constraints: a knob is offered only when the adapter honors it without running code outside
the sandbox and without changing permission or sandbox mode; model, caps, the instructions
file, skills and attribution pass, and permission mode, plugins, hooks and MCP servers never do,
for any harness (D-097, D-115). The server learns nothing new: per-harness state is sealed to
the owner, and `claudeMd` keeps its wire name so old pages and plugins agree. A request from an
old page names no harness and runs on the host harness. A request naming a harness the laptop
has not enabled fails with the reason. No switching mid-session: another harness is a new
conversation. `test/agent.test.ts` gets a fixture per adapter, as `FAKE_CLAUDE` is one today.

Done when: a Claude Code agent behaves as before and the tests pass; Settings lists the
harnesses the laptop has, each with its state and knobs; a card run and a conversation each
show the harness the owner picked; a request from an old page runs on the host harness; a
request naming a harness that is not enabled fails with the reason.

### K-95: A cancelled room job leaves the test room installed until the next one

Status: Dropped on 2026-12-02 in #367. The real room test is gone with the code that built a room, and the `room` job only echoes a line, so no run makes a room to leave behind.

Why: the `room` job of `ci.yml` builds a real `_webchattest` account with its folders, its
keyholder service and a timer that runs the test's build as root, on the owner's Linux server
(`test/room.real.test.ts`). The test removes them in `finally`, which a cancelled job, the job's
timeout or node's `--test-timeout` under `--test-force-exit` skips. The next run now removes them
before it starts. But the job runs only when the agent changes, so they can stay for days.

Done when: the job has a cleanup step with `if: always()` that removes a room of setup's own under
the `test` layout, as the test's `finally` does, and a cancelled run leaves nothing behind.

### K-77: picomatch has a ReDoS advisory with no patched release

Status: Dropped on 2026-11-22. GitHub withdrew GHSA-fc5q-39xc-vjpf on 2026-11-18, and `npm audit` on main now reports 0 vulnerabilities with picomatch still at 4.0.7. Nothing to change.

Why: `npm audit` reports GHSA-fc5q-39xc-vjpf (high): picomatch can take very long on a glob with
repeated single-branch extglobs. Every version up to 4.0.7, the newest, is affected, so no update
or override fixes it. A red audit hides new advisories that do matter.

Scope: picomatch comes in only through devDependencies: `vite` (directly and through
`tinyglobby` and `fdir`) and `@astryxdesign/cli` (through `jscodeshift`). `npm ls picomatch
--omit=dev` is empty, so neither the server nor the client bundle holds it. The patterns come from
our own build config, not from users, so nobody outside can reach it. Dependabot opened no alert.

Fix: when picomatch publishes a patched version, update the lockfile so every path resolves to it.
Do not run `npm audit fix --force`: it downgrades vite to 6.2.7, a breaking change.

Done when: `npm audit` reports no picomatch advisory.

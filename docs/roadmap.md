# Roadmap

Features (R), known issues (K) and open questions (Q) for WebChat itself. Edit an entry in place, as
step 3 of "How to work here" in AGENTS.md says (D-163).

## Running

### K-131: The PR board lags behind a pull request's card

Status: Running. Found on 2026-12-08 by the owner.

When a pull request opens, goes ready, merges or closes, the GitHub App's webhook puts a card in
the channel at once (D-050), and a card's run tells its owner when it opens, merges or closes its
draft. The Pull requests page still shows the old state until its own timer polls again, up to a
minute in a visible tab and three in a hidden one (D-034). People who see the news and open the page
get confused, or wait.

Done when a page that receives a new GitHub card, or a run's report that its draft opened, merged,
closed or was reverted, refreshes its pull requests at once, the way the refresh button does. Other
changes, such as reviews and checks on a repository no team links, still wait for the timer.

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

### R-015: Catch comment-only reviews

Status: Ready.

Why: a review submitted as "Comment" moves neither `reviewDecision` nor the conversation comment
count that `PULL_FIELDS` in `server/github.ts` reads, so the author hears nothing. Student teams
leave this kind of review often. Not yet confirmed against GitHub.

Scope: `PULL_FIELDS` already reads `latestReviews`, but only for `approvedBy`. Add
`reviews(last: 1) { totalCount nodes { state author { login } } }` to the query, and report a `commented` event when the count grows and the newest review is by someone else. Also
report a comment by someone else when two comments arrive between polls and the newest is the
user's own (`comparePulls` only looks at the last commenter).

Done when: a comment-only review on the fake GitHub becomes an event, and a test proves it.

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

### K-134: A member the server adds gets a chat's key and its history

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository. The audit's
most severe finding.

Why: a chat's member list and its `needs_new_key` flag come from the server unsigned. When a
check-in says `needsNewKey`, the page wraps a new key for the members the server lists, with the old
key linked inside it (`replaceChatKey` in `client/src/chat/core.ts`). `Keyring.chatKey` in
`shared/keyring.ts` accepts a key wrapped by anyone the server lists as a member. Nothing checks
that a direct chat holds exactly its two people, or that a channel's members are its team's (D-024).

So someone who can write to the database adds their own account to a direct chat and sets
`needs_new_key`. The next check-in gives that account the chat's new key, every older key through
the links, and every later message. The chat still shows one name, and the security code still
matches. The owner's direct chat with their agent, which carries run output, is open the same way
(`ownerChat` in `agent/plugin.ts`). D-020 accepts that the server names who gets a new key. It does
not cover direct chats, history through the links, or that nobody is told.

Scope: in `shared/keyring.ts`, which the page and the agent share (K-40), refuse a direct chat whose
members are not its two people, and a channel whose members differ from its team's. Make a new key
on `needsNewKey` only when someone this device saw is gone from the list. Show a line in the chat
when its key changes, naming who made it.

Done when tests show that a direct chat with a third member, or a channel with someone outside its
team, neither gets a new key from a page nor opens one, and docs/security.md and D-020 say what is
left.

### K-135: A file deleted before its upload stays on disk, outside every quota

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository. Reproduced
against the real server.

Why: the upload `PUT` in `server/files.ts` checks only its signed address, which stays valid for 10
minutes. It never checks the file's row. When the row goes first, through `DELETE /api/files/:id` or
a chat's or account's deletion, the upload still writes its ciphertext. No quota counts it, and
`sweepFiles` knows files only from their rows, so nothing removes it. A member can store about 4.4
GB a month this way: ask for a kept 10 MB upload address, delete the file, then upload. On the
owner's server, `FILES_DIR` shares its disk with Postgres, so a full disk stops the whole service.

Scope: the `PUT` writes only while the row exists, checked before and after the write, and removes
its file when the row is gone. `sweepFiles` also removes files in `FILES_DIR` that have no row and
are older than an upload address.

Done when a test deletes a file, uploads to its address, and finds nothing on disk after the next
sweep.

### K-136: Crafted Markdown freezes the page

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository. Measured in
Node, not yet in a browser.

Why: `TABLE_RULE` in `client/src/components/Markdown.tsx` backtracks in cubic time on a line that
almost matches. 3,000 characters took 5.6 seconds, so a doc section of 8,000 takes minutes. A table
has no cell limit either: every row is padded to the header's cells, so 4,500 characters made 2.25
million cells. `LIST_ITEM` and `INLINE` are quadratic. `diff` in `client/src/diff.ts` builds the
whole LCS table: a 10,000-line section edited at both ends takes about 600 MB.

The text comes from a teammate's doc section or card, an agent's answer or session steps, and anyone
on GitHub who comments on a pull request in a linked public repository: `PullDetails` renders a pull
request's body and comments uncut. Whoever opens it gets a frozen tab, which the error boundary
cannot catch, and the text stays.

Scope: check the delimiter row cell by cell, with the header's number of cells. Cap a table's cells.
Render text past a set length as plain text. Bound `diff`'s table.

Done when a test renders each crafted input above in under 200 ms, and a normal table still renders
as a table.

### K-137: The install line shows the pairing code to other accounts on the machine

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: the Connect dialog's line is `curl … | sh -s -- '<address>#<code>'` (`installLine` in
`client/src/components/AgentDialog.tsx`). The `sh` process keeps the code in its arguments while
`agent/install.sh` downloads the program and its checksum, unpacks it and runs it. `ps` shows other
accounts' arguments on macOS, and so does `/proc` on Linux. On a shared machine, such as a lab
computer or a university server, another account reads the code and files its own half of the
pairing first. The server keeps the first half (D-093), so the owner's dialog offers Approve for
that account's keys. Once approved, it is their agent, with every chosen team's keys.
`agent/index.ts` hides the code with `process.title` for this very reason, but only after the
`exec`.

Scope: pass the code in the environment, as the desktop app does with `WEBCHAT_PAIRING` (D-168), or
have setup ask for it on `/dev/tty`. Setup and the dialog could also show a short fingerprint of the
agent's keys before Approve.

Done when the code appears in no process's arguments during install, and a test checks the line.

### K-138: An unsigned urgent flag still rings

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: D-019 says a message written into the database never alerts, and D-078 says urgent counts only
with a valid signature. Three places break that:

- `unreadUrgentFrom` in `server/db/rows.ts` has no filter on kind or envelope. An urgent row written
  into the database rings every 15 seconds for 3 days, its push carries its text with no "Not
  encrypted:", and Bark makes it a critical alarm (`server/notify.ts`, `server/bark.ts`).
- The service worker keeps `urgent` on any push without an envelope (`notificationBody` in
  `client/src/sw.ts`), including a real message too long for a push, whose envelope the server
  leaves out.
- The page raises the urgent alert for a GitHub card, which nobody signs (`onIncoming` in
  `client/src/chat/core.ts`).

Scope: ring only messages of kind `message` with an envelope. In the service worker, treat a push
without a checked envelope as not urgent. On the page, honour `urgent` only when `security` is
`encrypted`.

Done when tests show that an urgent row without an envelope neither rings nor alerts, and an urgent
GitHub card shows as a normal one.

### K-139: Read-only access on GitHub links a repository, and the link is never checked again

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: `reachableRepos` in `server/githubApp.ts` grants every repository that
`GET /user/installations/{id}/repositories` lists. GitHub lists every repository there that the
person can read, and the code ignores each one's `permissions`. D-050 says only someone who can
install the app can link. So a read-only member of an organization that installed the app can link
one of its private repositories to their own team, whose members are outside the organization. Each
pull request then posts its title, author and reviewers into that channel. The link stays after its
maker loses access on GitHub. Only uninstalling the app, or taking the repository off it, ends it.

Scope: keep only listed repositories whose `permissions` say `admin` or `maintain`. Either check
links again, or say in docs/security.md that a link outlives its maker's access.

Done when a read-only listing on the fake GitHub grants nothing, and a test proves it.

### K-140: A leaked database lets anyone push notifications that open any page

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: without `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, `server/push.ts` keeps the pair in
`webchat.meta`, and `deploy/setup.sh` sets only `VAPID_SUBJECT`. A database dump then holds the
private key and every subscription's endpoint and keys, which is all it takes to push to every
device. The service worker shows any title and body, and opens `payload.url` on a click with no
check (`client/src/sw.ts`). A leaked backup becomes an urgent "sign in again" alert that opens a
look-alike page.

Scope: the service worker opens only this origin or `https://github.com/`. Setup moves the VAPID
pair into the environment file and keeps the keys the server already has, since new keys break every
subscription.

Done when a test shows the service worker refuses another origin, and docs/hosting.md says where the
keys live.

### K-141: `sslmode=verify-full` is dropped, and a remote Postgres is not verified

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: `connectPostgres` in `server/sql.ts` deletes `sslmode` from `DATABASE_URL`. Without
`DATABASE_CA_CERT`, it then connects to any other host with `rejectUnauthorized: false`. Someone who
adds the standard `?sslmode=verify-full` gets an unverified connection without a word, even for a
certificate from a public CA. Whoever sits between the app and the database can then read and change
every row. The owner's server uses a local Postgres, which this does not touch.

Scope: honour `require`, `verify-ca` and `verify-full` from the URL, and log a warning when a
connection to another host is not verified. Whether to verify by default, with the system's CAs, is
the owner's call.

Done when a test shows that `verify-full` checks the certificate.

### K-142: A session can outlive its deleted account

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository. Reasoned from
the code, not run.

Why: `sessionUser` in `server/db/accounts.ts` does not skip an account with `deleted_at`. Deleting
an account removes its sessions in one transaction. A sign-in that read the account before that
commit still adds its session after it, once scrypt finishes about 50 ms later. That session then
works as the deleted account for 30 days. A removed agent's `agent_owner` is null, so its session
would also pass the checks meant for people, such as approving a pairing.

Scope: add `deleted_at IS NULL` to `sessionUser`, and check it in `approvePairing`'s transaction.

Done when a test shows that a session row of a deleted account authenticates nobody.

### K-143: A failed clone can delete a folder the agent did not make

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository. A race, not
run.

Why: `clone` in `agent/plugin.ts` checks that the folder does not exist, then waits for the
keyholder's fetch, which takes minutes for a large repository. Only then does `LocalBench.clone` in
`agent/bench.ts` run `git init` in it, and on any error it removes the folder with
`fs.rm(dir, { recursive: true, force: true })`. A folder made in between is taken over and then
deleted with everything in it. The owner, their editor or a second clone can make it: `cloning` is
keyed by `owner/name`, so clones of `a/x` and `b/x` into one parent run at once.

Scope: make the folder with a plain `mkdir` just before `git init`, and remove only a folder this
call made. Or clone into a temporary sibling folder and rename it into place.

Done when a test that makes the folder during the fetch keeps the folder and its files.

### K-144: A draft's section id reaches request paths unchecked

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: `readDraft` in `shared/e2ee.ts` checks `replaces.section` only as a string of at most 64
characters, never against `SECTION_ID`. `rewriteCard` in `client/src/docs.ts` posts to
`/docs/<doc>/sections/<section>/lock` before it looks the card up, and `client/src/api.ts` does not
encode path parts. So a proposal whose section is `../../../conversations/12/leave?` turns the
owner's **Add all** on the board into `POST /api/conversations/12/leave`, under the owner's session.
It needs the agent's keys, which docs/security.md says any program of the owner can read.

Scope: in `readDraft`, check `replaces.section` against `SECTION_ID` and `replaces.doc` against a
doc id's shape. In `addDraft`, skip a section that is not a loaded card. Encode path parameters in
`client/src/api.ts`.

Done when a test shows that `readDraft` refuses such a section.

### K-145: Rule files, D-088 and two workflows disagree with the code

Status: Ready. Found on 2026-12-10 from the code, in an audit of the whole repository.

Why: AGENTS.md says a new source file goes into its area's rule file, and a document that disagrees
with the code gets fixed. The audit found:

- `shared/context.ts` and `shared/overlap.ts` are in no rule file's `paths:`. #562 rewrites those
  lists, so this waits for it.
- D-088 says a deleted account keeps "no keys". `removeAccount` in `server/db/helpers.ts` keeps its
  public keys on purpose, so members still open what it wrapped and check what it signed.
- `release-please.yml` sets `issues: write` and `pull-requests: write` for the whole workflow, and
  its `agent` job, which has no `permissions` of its own, needs neither.
- A run of `desktop.yml` by hand gets `contents: write`, though it uploads nothing to a release.

Scope: list both files in their areas' rule files, fix D-088's wording, and narrow both workflows'
permissions where each job allows it.

Done when the rule files list both files, D-088 matches the code, and each job asks only for what it
uses.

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

### K-158: Most merge conflicts are in the roadmap's Done table

Status: Idea. Proposed 2026-12-13. It changes D-076 and D-163, so the owner decides it first.

Why: a pull request that finishes an item adds its row at the end of `docs/roadmap.md`, so two that
are open at once conflict there. The merge queue dropped 5 of the 100 pull requests from #474 to
#576 for a conflict (D-205). Their branches hold 13 merges of main that conflict when
`git merge-tree` repeats them: 12 in `docs/roadmap.md`, and 11 of those in no other file. 10 of the
12 conflict in the Done table's rows, and 4 where an entry was added or moved. Each one costs a
merge, a push and a second pass through the queue, and no code clashed. 55 of the last 200 commits
on main add a Done row.

Scope: the Done table moves to its own file, `docs/roadmap-done.md`, which takes the union merge
driver, as its rows are only added (D-076). `docs/roadmap.md` still never takes it.
`scripts/claim.sh`, its test and AGENTS.md's step 3 read the table there. The id check reads
headings alone and stays as it is (D-063). Entries stay in `docs/roadmap.md`: one file per entry is
what D-163 folded away. Two pull requests that add an entry at the same place still conflict, which
this leaves.

Done when two branches that each finish a different item merge with no conflict, and
`scripts/claim.sh` still refuses an item whose row is in the Done table.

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

## Dropped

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

## Done

| Work | Where |
| --- | --- |
| R-003: Add people to groups, who read the history (D-043) | #10 |
| R-002: New keys when someone leaves or is removed, leaving, handing over (D-044, D-045) | #13 |
| K-20: Drafts and unsent messages survive a closed tab (D-051) | #19 |
| K-22: The chat header stays in view over the iPhone keyboard (D-053) | #21 |
| K-25: The page no longer slides as the iPhone keyboard opens (D-053) | #22 |
| R-018: Alerts on iPhones without Web Push, through the Bark app (D-054) | #23 |
| K-7: A sync answer that breaks off no longer poisons the cursor (D-056) | #27 |
| K-5: GitHub alerts arrive with every tab closed, through Supabase Cron (D-057) | #29 |
| K-8: Message content is padded, so a ciphertext's length no longer shows a reaction (D-059) | #33 |
| K-6: The pane names an organization that hides its pull requests (D-060) | #34 |
| K-9: A retried send is stored once (D-061) | #35 |
| K-19: The push test searches the whole payload for the message | #41 |
| K-26: Messages from a checked security code open without a reload | #42 |
| K-12: A subscription with bad keys is refused or dropped, and no longer breaks pushes | #43 |
| K-15: A late sync answer no longer closes a chat just created (D-069) | #44 |
| K-16: A reaction push no longer shows or replaces a message notification (D-070) | #45 |
| K-10: `sslmode=disable` in `DATABASE_URL` turns TLS off | #46 |
| K-18: An expired session ends the browser's push subscription (D-072) | #47 |
| K-23: The banner says notifications need iOS 16.4 on older iPhones | #48 |
| K-17: Open pages pick up a push subscription the service worker replaced | #49 |
| K-13: The first key of a group checks its members under the group's lock | #50 |
| K-11: The New channel dialog and the server share one name rule (D-065) | #51 |
| K-14: Only failed sign-ins use up the limit for an address (D-068) | #52 |
| K-24: A chat's messages are sent one at a time, in the order they were written (D-075) | #53 |
| K-30: A session found expired at load forgets the keys on the device | #56 |
| K-29: The bell dialog hides "Turn on notifications" on iOS before 16.4 | #57 |
| K-35: The map of the code lists `client/src/queue.ts` | #58 |
| K-28: The New channel dialog wraps a long name at 375 pixels | #59 |
| K-33: The service worker deletes the push endpoint it replaced | #60 |
| K-32: Requests time out, so a send that never ends no longer blocks a chat (D-077) | #61 |
| K-31: `sameIds` refuses duplicates in both lists | #62 |
| K-27: The IPv6 loopback address gets no TLS | #63 |
| K-34: `shared/types.ts` says what it holds | #64 |
| K-21: An urgent message missed while every tab was closed rings when a page opens (D-078) | #65 |
| K-36: A deploy reloads a tab only when the page changes | #66 |
| K-37: Long names in dialog titles wrap on a phone | #67 |
| K-38: The map of the code lists every module | #68 |
| R-019: Urgent messages ring like an alarm with every tab closed (D-079) | #69 |
| K-39: A long message no longer lets the chat slide sideways on a phone | #70 |
| R-020: Shared Markdown docs in projects (D-081) | #73 |
| R-021: Project board of decisions and roadmap cards (D-082) | #75 |
| R-022: A work-tool palette and type, step 1 of the rebrand (D-083) | #77 |
| R-027: Run a card with a coding agent: headless client, run messages, Claude Code, busy flag, Codex and Hermes (D-085 to D-087) | #85, #86, #87, #88, #89 |
| K-41: An account from before the agent flag never becomes an agent | #91 |
| R-028: Delete an account (D-088) | #94 |
| K-42: The agent's allow list trusts the username the server sends (D-089) | #95 |
| K-45: Your own agent refuses a card a teammate wrote (D-089) | #95 |
| K-46: A card run hangs with no end when its daemon stops | #96 |
| R-030: Run cards from a Claude Code plugin (D-092, D-093) | #100 |
| K-47: The agent refuses a replayed request and a plain-HTTP server (D-093) | #100 |
| R-031: The pairing code carries the WebChat address (D-093) | #101 |
| R-032: Every open repository takes its own runs (D-094) | #104 |
| R-033: The owner removes an agent | #105 |
| K-48: The agent takes a plain http address under .localhost | #106 |
| K-49: Only a session that hears the doorbell takes runs (D-095) | #108 |
| R-034: The owner deletes a channel (D-096) | #110 |
| K-50: Only a session started for WebChat takes part (D-098) | #113 |
| R-035: A Coding agents pane where the owner talks with their agents (D-097, D-101 to D-105) | #114, #117, #119, #120, #121, #122 |
| K-51: A second request for a running card is refused (D-099) | #115 |
| K-52: A card shows its latest run, and Run waits while it goes (D-100) | #116 |
| Q-5: Does a resumed Claude Code session hear the plugin's doorbell? | #117 |
| K-53: The plugin refuses runs until the sandbox denies the keychain and session-env and fails if unavailable; the guard resolves links as the kernel does | #118 |
| K-58: The plugin unwatches a draft from before D-105 that the pane cannot show | #127 |
| R-037: An agent runs several cards at once (D-085, D-086, D-099) | #130 |
| R-036: One Claude Code window serves every repository, and the agent clones on its owner's click (D-094, D-101, D-108) | #131 |
| R-038: The Coding agents pane lists projects, and a conversation belongs to one (D-102, D-103) | #132 |
| K-60: A deploy reload closes an open board | #135 |
| K-61: The pairing poll stops for good on the first failed request | #136 |
| K-62: A reload leaves the sidebar on Chats while a board or doc is open | #140 |
| K-63: A reload closes the editor of a board card or doc section | #141 |
| K-59: Two agents can run one card at once | #143 |
| K-44: A reply or reaction follows the message id, which no signature covers | #144 |
| K-57: The agent never pins a teammate's new keys, so Start fails on a board with their text | #145, #122 |
| K-40: The keyring logic exists twice, in the page and in the agent | #147, #85 |
| K-43: A chat key's wrap does not name its chat | #150, #146 |
| K-64: A running card on the board has no Stop | #151 |
| K-65: A chat key copy from before D-111 can still be moved to another chat | #152, #150 |
| K-66: The agent has no off switch, and a hidden window takes over | #153 |
| K-67: An owner can hand a project or group to an agent | #154 |
| K-68: A new card on the board cannot be cancelled | #163 |
| R-039: The owner chooses what their agent's runs load from their Claude setup | #165, #159 |
| R-041: The agent checks a new card, and the board numbers it | #166 |
| R-040: The board is the source of truth, and the repository follows it | #167, #159 |
| R-042: A card run follows the repository's workflow | #168 |
| K-79: An agent's draft can give a card two status lines | #171 |
| K-84: A card stays In review after its run's draft is closed unmerged | #171 |
| R-043: Run cards through a harness adapter, picked per session | #174, #176, #179 |
| R-062: Serve the agent from a daemon as well as from the plugin | #177 |
| R-057: Pause a run and redirect it | #178, #181, #182, #174 |
| R-064: A Codex adapter, and a sandbox WebChat owns | #180, #204, #209 |
| R-065: The roadmap as lanes, with a card owner who holds its gates | #188, #189, #190 |
| Q-7: Should a card run stop needing the owner's gh token? | #193 |
| K-82: The flipped-ciphertext test fails about once in 4,000 runs | #194 |
| K-83: A linked repository's copy shows a status that does not stand | #195 |
| K-86: An editor in the board's hidden tab loses its lock unseen | #196 |
| K-85: A hand edit of a card can drop or revive a review line | #197 |
| K-69: An agent's board messages buzz the owner's phone and count as unread | #198, #167 |
| R-068: Ship the agent as one file per OS from GitHub releases | #199 |
| R-066: Set up the agent with one command | #200 |
| R-059: Link harnesses from the list WebChat supports | #201 |
| R-063: Connect a folder only on the owner's approval in WebChat | #202 |
| R-069: Run ACP agents from a shipped list through one adapter | #203 |
| R-060: Approve a harness's actions from WebChat | #204 |
| R-058: Keep the agent's secrets in a locked room | #206, #207, #208, #209 |
| R-067: The agent updates itself to its server's release | #210 |
| K-72: The board does not show the proposals that wait for it | #222 |
| K-70: The pane says "No copy yet" for a repository the agent works in | #223 |
| K-71: A backlog of proposal files hits the send limit, and a new install sends them all again | #224 |
| R-044: Make and number a card from the terminal | #225 |
| R-045: R-045: The Coding agents row's name says nothing of board work | #227 |
| K-73: The owner is asked about shell commands the sandbox already holds | #233 |
| R-046: A run checks its work in a browser that reaches only its own dev server | #235, #240 |
| R-055: Support Hermes as a harness | #243 |
| R-054: Support Antigravity as a harness | #244 |
| R-052: Try the Astryx design system on the sign-in screen | #247 |
| R-053: Move every screen to Astryx | #248, #252 |
| R-047: A card opens as a peek that holds its run | #257, #259, #272, #274 |
| R-051: CI fails a pull request that overlaps an earlier open one | #260 |
| R-050: Split the files that every card edits | #261, #263, #270 |
| K-75: Two claims seconds apart both get the item | #271 |
| R-049: A run waits when its files overlap a running card's | #276 |
| R-048: A card waits for the cards it names | #277 |
| K-76: Older copies of a proposal wait on the board for good | #280 |
| K-78: A proposal draft older than the newest 50 messages never reaches the board | #283 |
| R-072: The member's own harness, with its whole session shown, in WebChat | #284, #285, #287, #288, #289 |
| R-071: A card from a harness session, and a prompt box in the new card form | #286 |
| K-87: A removed agent's keyholder restarts until no pairing can sign in | #301 |
| K-88: Doctor blames macOS and forgets the server when the keyholder is stopped | #303 |
| K-89: Setup loses the answer to its second question | #306 |
| R-074: A session in its owner's own setup warns when its changes overlap a draft | #319 |
| K-74: An agent's card draft loses everything past 4,000 characters | Fixed |
| Q-3: Should the Pull requests pane move to the GitHub App too? | Done. Answered on 2026-11-01: the owner keeps the OAuth App for the pane |
| K-97: A send can slip past a removal's new key | #347 |
| R-075: Every turn runs in its owner's own harness setup, a card run in Auto (D-165) | #346 |
| R-078: An agent answers its owner's mention in a group or a channel (D-169) | #351 |
| R-076: The agent installs as one program that runs as its owner (D-166, D-167) | #352 |
| R-079: A teammate's mention gets a talk-only answer from an agent (D-169) | #353 |
| R-077: WebChat as a desktop app with the agent inside, which the page talks to through the app (D-168) | #354, #357 |
| R-080: An agent's steps, reasoning and answer show in the desktop app as its harness writes them (D-168) | #357 |
| R-081: Install the desktop app with one short command (D-173) | #366 |
| K-100: The pane no longer offers Put to sleep (D-113) | #399 |
| K-102: The pull requests poll sends one search per request, so GitHub no longer times it out | #410 |
| K-92: Two tests read the board's copies, which a docs-only change never tests: D-191 removed them | #412 |
| R-086: The board is the only place: drop the repository copy (D-191) | #412 |
| K-103: A slow All search no longer fails the pull requests poll: the last All list stays | #414 |
| R-087: Choose where the agent clones a repository, or use a checkout you already have (D-108) | #417 |
| R-088: New project: a name and several folders on one machine; it replaces Add folder and its Forget (D-193) | #419, #420 |
| R-091: A team's context library: files, folders and skills its agents load, each skill approved by the owner (D-198) | #446 |
| R-094: Pick a card run's model, effort and permission mode, which Antigravity now honors (D-199) | #451 |
| K-104: An agent's draft stays watched after someone else pushes, so its merge still finishes the card (D-200) | #454 |
| Q-1: Updates move to rings over Server-Sent Events, not WebSockets (D-201) | #455 |
| R-095: Ring agents and visible pages over Server-Sent Events (D-201) | #456 |
| R-096: A card's pull request opens in the Pull requests view, with its description, checks, reviews, comments and files | #459 |
| R-097: Merge a pull request from its details in WebChat, as the person who clicks (D-202) | #460 |
| R-082: Add folder in the desktop app connects with one pick (D-177) | #377 |
| R-083: Move the signed-in screens off Astryx (D-181) | #388 |
| R-084: Check for updates in the desktop app (D-183) | #389 |
| R-085: Workspaces: any folder on a laptop, with its conversations (D-185) | #392 |
| R-089: A card that a check did not clear cannot go on the board or run (D-194) | #424 |
| R-090: Connect a local folder to a team, for yourself only (D-196) | #444 |
| R-092: Attach photos and files to a coding agent's question (D-197) | #447 |
| K-93: Every decision entry fits D-090's 12 lines, counted with its status line | #465 |
| Q-9: Move to an organization for the merge queue? Yes, to Hzxon-Organization (D-204) | #467 |
| K-105: Pull requests merged behind main through the admin bypass: CI on GitHub's runners, a merge queue, no bypass (D-137, D-204) | #466, #467, #468 |
| K-110: The owner's Mac was still a runner that nothing ran on: the owner removed it, and only `ci-runner-lxd` is registered (D-137) | #469 |
| K-109: `claim-tag` failed when the last claim tag was another branch's: the test is an `if`, so only a failed push fails | #470 |
| K-111: A hung release build held its runner for six hours: each release and desktop job sets `timeout-minutes`, but the call of `desktop.yml`, which cannot | #470 |
| K-112: Only review kept actions pinned to a commit: the owner turned on `sha_pinning_required` | #471 |
| Q-6: How a pull request is tested on the main it lands on: the merge queue (D-204) | #467 |
| K-1: The iOS 16.4 banner hides once a Bark phone is linked | #228 |
| K-81: A scratch copy's `.git` is made anew before each move, with hooks and fsmonitor off, so nothing the model wrote there runs | #321 |
| K-108: D-076 says what main's ruleset does: the id check in ci.yml and the merge queue (D-204); a review of the roadmap and decisions against main | #474 |
| R-099: The code counts toward a draft's verdict: a check names a file the default branch holds (D-208) | #476 |
| K-113: A run's worktree lives in the agent's home, outside the checkout, and each rule file loads only for its area's files | #478 |
| K-116: auto-queue starts again under an Actions event policy, and its App key lives in a main-only environment (D-205) | #480 |
| K-117: Release Please opens its pull request with the queue App's token, so the queue's checks run on it (D-055) | #482 |
| K-118: A release stays a draft until its files are on it, and Check for Updates shows the real error (D-209) | #483 |
| R-098: A test set for the board check, `npm run eval:board`, whose first runs found K-120 and K-121 (D-210) | #487 |
| K-120: A run's check says a card is open unless Done, Fixed or Dropped, so an open Idea that covers it makes it stale | #489 |
| K-121: The new card form gets a draft for a duplicate too, with its verdict and the card that covers it | #489 |
| K-107: Both flakes were fixed before the claim: the K-66 test catches its windows' late `serve()` rejection, which failed the whole file, not the 15 s limit (#171), and the e2ee test flips a ciphertext character that always carries data (#194). No ci.yml run on main has failed since | #171, #194, #490 |
| K-114: The client typechecks against `es2022` plus `findLast` and `findLastIndex`, so `toSorted` and the other array methods iOS before 16 lacks fail typecheck (D-052) | #494 |
| K-106: `test/agent.test.ts` loads every `test/agent*.ts` with a default export, sorted by name, each in a suite of its own, and sets up the shared accounts before them, so a new module edits no list and any one runs alone | #493 |
| K-115: Rules 2, 4 and 5 have tests. Rule 2 changes each signed field of a sealed message and doc. Rule 4 checks the stream's bytes and, after each chat test, that a change in a bootstrap changed the stamp. Rule 5 adds a key copy for one person too many and too few to the chat tests | #495 |
| R-100: CI holds `checkBrief` and `promptBrief` to a byte budget on the test set's board, in `test/board.test.ts` (D-212) | #496 |
| K-119: A session resumed from a terminal gets a first brief's rules on its first turn here, once (R-101) | #501 |
| K-90: The agent's overlap gate counts a renamed file's old path and reads a list of 100 files again (D-128) | #510 |
| K-94: Every corner uses `--radius`, `--radius-lg`, a `calc` on one, or a circle or pill; `.pulls-open:hover` sits behind the hover query (D-083) | #509 |
| R-103: `npm run eval:board -- --code` runs talks with tools in a fixture repository, with and without R-101's search line, three times each (D-214) | #503 |
| R-101: An own conversation's first brief asks for at most two searches of the fetched main per topic. #506's runs found work on main in 9 of 9 turns with it on Sonnet and Haiku, against 9 and 8 of 9 without, at no time cost (D-206, D-214) | #501, #506 |
| K-98: The agent picks a random pipe name and key at each start on Windows, and its clients heed only a keyholder that proves the key; a second local account cannot block or reach it, checked on Windows (D-215) | #507 |
| R-102: `npm run eval:board -- --big` checks the cases on a 124-item board near the budget, which keeps the 40 KB budget and the 150-character excerpt. With that board in R-103's talks, R-101's line still searched main in every turn (D-216) | #505 |
| K-122: A compacted talk gets the rules and the board again on its next reply, once, when Claude Code's stream marks the compaction (D-217). R-098's test set was not run: it forces no compaction, and measuring fade takes a talk of hundreds of thousands of tokens | #512 |
| K-101: The usage chip says in the log when Claude Code stops sending its windows, and a test checks the installed release (D-190) | #508 |
| K-80: The owner's agent keeps a run's merged pull request for 90 days and looks every 10 minutes for a merged pull request that reverts it; the owner's page then sets the card to `Open: reverted by repo#N` (D-218) | #513 |
| K-96: A run's progress, how a question ended and a setup answer are quiet sync messages: no unread count, badge or Bark ring (D-139, D-020) | #511 |
| K-129: A disabled Send fades to the same 0.45 in a channel and in the agents' box, so an empty box never looks pressable (D-159) | #526 |
| K-123: The new card form says a check comes first, offers Check card, and keeps Done unavailable until a clear check holds for the fields as they stand (D-194) | #525 |
| K-124: A team that links no repository is told its check reads the board alone; the owner gets Link a repository, others are told to ask the owner (D-050, D-191) | #528 |
| K-125: A folder picked in New project stays out of the list until Create names the project, and the ask box hides a folder chip that matches the project's name (D-193) | #533 |
| K-126: The harness list is asked for again once a just-paired agent comes online, so the ask box shows its model button from the first ask | #527 |
| K-127: The mode chip shows the mode the page asked for while a reply runs, until the agent's report replaces it (D-162) | #530 |
| K-128: Pairing's last step says the agent is starting until its first check-in, then connected | #532 |
| K-130: The desktop title bar names the open agent session, through the breadcrumb's `threadTitle` | #529 |
| R-104: A card run's session in the Coding agents pane shows its card in the right sidebar, opened by itself, with a button beside the details button to show or hide it (D-127) | #535 |
| R-105: The Coding agents sidebar lists one team or project at a time, picked in its head, with its sessions under Working, Done and Settled (D-219) | #536 |
| D-220: A release job stuck in the queue gets its run cancelled and rerun by a watchdog job and `unstick.yml` | #537 |
| K-132: `test/keep.test.ts` turns git's auto maintenance off, so no detached repack writes into its folder while the test removes it | #553 |
| R-106: An agent's question offers its choices as a numbered form above the box, a pick sends it as the owner's reply, fenced code shows in a code box, and edits and tool calls fold with the other steps (D-222) | #555 |
| K-133: A run's report reaches its owner whole, in the pane and on the chat's run card, in as many messages as it takes, and a message box keeps a text that is too long and says so instead of cutting it (D-223) | #554 |
| R-108: A card change shows its new text once, marks the sentences it adds or rewrites and strikes through the ones it removes, and folds the card as it is behind a button | #558 |
| R-107: A reply with drafts opens with at most three short sentences, with no path: whether the card still holds, what the drafts do and which the owner adds first. Its findings follow, and ids carry their titles. `eval:board -- --code check-split` led so in 4 of 4 runs, against none of 4 before | #559 |
| R-109: The desktop app is half the download on macOS and under a third of the size on disk, its agent answers 1.2 s after launch instead of 3.0 s, the chats and each pane show without React's 300 ms hold, and at rest the app's page keeps no audio context running, and it starts no agent before one is paired. Its page sends its first check-in as its code starts, and on macOS it checks for updates without a library (D-224, D-225, D-226, D-227, D-228, D-229, D-230, D-231) | #568 |
| K-149: `checks` runs every test that loads the agent's code a second time on Electron as Node, the Node a packaged desktop app gives its agent (D-224) | #568 |
| R-110: On macOS a closed desktop window gives up its page after 2 minutes with no ring, and the app then holds 91 to 96 MB, or 104 MB once a sound has played, where its closed window held 130 to 163 MB. The app hears the rings itself and builds a hidden page at one: a message alerts once, with its text, 0.6 to 1.1 s later, and a window opened again shows the open chat and its draft. An idle account hears no ring; a teammate who comes and goes rings twice (D-234) | #569 |
| K-155: A page that refuses the unload clears the desktop app's `quitting` flag, so a window closed after a quit that a sending message held back only hides (D-234) | #569 |
| R-111: A draft in a conversation shows its heading, title, verdict and button, and folds the card's text behind one button: for a change, its marked text and the card as it is. The new card form keeps its draft open. One button under an answer's drafts that wait puts them all on the board in the agent's order, a split's contract card first; one that cannot go on keeps waiting | #571 |

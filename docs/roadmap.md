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
one of its private repositories to their own team, whose members are outside the organization. They
then see the repository's name, but no pull request their own GitHub account cannot read (D-264).
The link stays after its maker loses access on GitHub. Only uninstalling the app, or taking the
repository off it, ends it.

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

### K-166: A card run with good work fails when its form is wrong

Status: Ready. Found on 2026-12-24 by reading the code. `test/agentServe.ts` shows the last slip
below closing a draft. The others have not been seen in a real run.

Why: each turn of a run ends with a form (`ANSWER` in `agent/pluginSchemas.ts`), whose `outcome`
says what happens next. When the form is missing or wrong, the run fails, and `abandon` in
`agent/plugin.ts` closes the draft and ends the session, even when the work is good. Commits not yet
pushed stay on the laptop. Four slips do this:

- No form, only text.
- A form that does not fit its schema, such as one without `note`.
- `decision` with no decision in `drafts`.
- `done` with no new commits.

On the first two, an ACP agent gets two more tries. Everything else fails at once.

Scope:

- Tell the agent in the same session what is missing, and not to redo the work. It gets at most two
  reminders a turn on every harness, and an ACP agent's own reminders count.
- When the form is still wrong, pause the run as Stop does (D-136): push the commits, and keep the
  draft, worktree and session. The owner sees what was missing and the agent's last text, and their
  reply goes on. The pause needs its own words, since today's say "as you asked".
- Never read an outcome out of the text.
- A real error, such as a program that died, and `failed` end the run as today. An adapter has to
  tell a missing form apart from an error.
- The check before the claim (`CHECK`) gets the reminders too. It has no draft yet, so it still
  fails after them.

It changes D-118 and D-136.

Done when a test for each slip shows a reminder and a run that goes on once the form is right, and a
test whose agent never fills it in shows a paused run with its draft open, its commits pushed and
the agent's text.

### K-167: A good answer in a chat shows as "I could not answer"

Status: Ready. Found on 2026-12-24 by reading the code. How often it happens is not measured.

Why: an agent's reply in a conversation is one field of a form (`REPLY` in
`agent/pluginSchemas.ts`). When the agent writes its answer as plain text, the turn fails. The owner
reads "I could not answer." and at most 500 characters of the answer, and may start over.

Scope: when a turn ends without an error and without a form, its text is the reply, in full, with no
options or drafts. ACP agents still get their reminders first, since only the form carries those,
and their adapter keeps just the last 2,000 characters of the text today. A turn Claude Code starts
on its own (D-248) does the same. An empty text or a real error still fails. A mention still fails
too, since every member of the chat would read text that was not written as the answer.

Done when a test for Claude Code, Codex and an ACP agent shows the whole text as the answer, and one
shows that an error still fails.

### K-163: Stop does nothing while Codex starts

Status: Ready. Found on 2026-12-24 while comparing the harness adapters with T3 Code's. Measured
with a fake `codex` that never answers: a turn stopped after 1 s was still pending 11 s later.

Why: `open()` in `agent/codex.ts` waits for `initialize`, `thread/start` or `thread/resume`, and
`codexAbout`, with no deadline and without looking at the turn's signal. The watchdog and the abort
handler exist only in `converse`, which runs after it. So a Codex that hangs at its start, such as
on one of the owner's MCP servers, leaves the turn running for good. Stop does nothing, and the
conversation's next turns wait behind it.

Scope: end the start when the turn's signal aborts, and when a deadline passes, and end the process
in both cases. `agent/acp.ts` already does both with its 60 s start timer, so follow it. Its tests
in `test/acp.test.ts` show the two cases.

Done when a test with a `codex` that never answers shows that Stop ends the turn at once, that a
start with no Stop fails at the deadline with a reason the owner can read, and that no process is
left in either case.

### K-164: Codex's commands, searches, tools and thinking never show as steps

Status: Ready. Found on 2026-12-24 while comparing the harness adapters with T3 Code's. Measured
with a fake `codex` that sent one item of each kind: only the edit showed.

Why: `note()` in `agent/codex.ts` makes steps only of `turn/plan/updated` and of `fileChange` items.
Codex also reports `commandExecution`, `mcpToolCall`, `webSearch` and `reasoning` items, and the
adapter drops them. It never sends `about.doing` either, so the working line does not name the
command that runs, as it does for Claude Code and ACP agents (D-222). In own setup a command may run
on the owner's machine without a question, and the session does not show it.

Scope: map each item to the step kind Claude Code's steps use: a command with its output, a tool, a
search and thinking. Send a command's step when it completes, and name it in `about.doing` from
`item/started` until then. A turn starts and ends by sending `about.doing` empty. The item names
were read from the schema that `codex app-server generate-json-schema` of Codex 0.179.0 writes;
check the fields there, and with a real turn.

Done when a test whose fake sends each item shows each step and the running command, and a real
Codex turn that runs a command shows it with its output.

### K-165: Codex's questions from MCP servers are refused unseen

Status: Ready. Found on 2026-12-24 by reading `agent/codex.ts` and the schema that `codex
app-server generate-json-schema` of Codex 0.179.0 writes. Not seen in a real session yet. It
builds on #701, so start once that is on main.

Why: `approval()` in `agent/codex.ts` answers only the approval of a command or a file change, and
any other request with an error. The owner sees nothing, and is not told why the tool's action
failed. Three kinds are lost:

- `mcpServer/elicitation/request`: an MCP server asks the owner to confirm, fill in a field or open
  a link. Its features `tool_call_mcp_elicitation` and `auth_elicitation` are on by default.
- `item/tool/requestUserInput`: Codex's own questions with choices. Its feature for the default
  mode, the only one WebChat uses, is off and under development.
- `item/permissions/requestApproval`: wider access for the turn. Its feature is off and under
  development.

Scope: the first kind only. First make a real MCP server ask, to see what arrives. Then show the
request to the owner through `Permits`, with the `questions` of D-268 where they fit. For a field or
a link they cannot carry, decline, and name the server and what it asked in the session. The other
two follow when Codex turns them on, and `questions` should fit the second as it is.

Done when a real MCP server's question reaches the owner and their answer reaches the server, a
decline works, and a request WebChat cannot show leaves a line in the session.

### K-168: A run that pauses by itself is listed under Done

Status: Ready. Found on 2026-12-24 while building K-166. Start once #708 (K-166) is on main.

Why: `threadGroup` in `client/src/agents.ts` puts a `paused` run with the answers and drafts in Done
(D-247). That was fine while only the owner's Stop paused a run. Since K-166 a run also pauses by
itself, when its form is still wrong after two reminders, and then waits for the owner's reply. It
looks finished, so the owner may miss it until the pause ends after 7 days (D-136).

Scope: `paused` goes in the `waiting` group, at the top of Done with the warning icon, after a Stop
too, since both wait for the owner's word. Its label is "Stopped" today, which is wrong for a run
nobody stopped: pick one that fits both. The test of the groups in `test/agents.test.ts` and D-247
change with it.

Done when a run that paused by itself, and one the owner stopped, show at the top of Done with the
warning icon, and settling one still moves it to Settled.

### R-129: An agent sends its owner images during a turn

Status: Ready. Proposed 2026-12-24, and checked against main that day. Start once #708 (K-166) is on main, since both change `acp.ts`, `answer.ts`, `bench.ts`, `claude.ts`, `harness.ts` and `room.ts` in `agent/`.

Why: an owner can attach files to a question (R-092), but an agent cannot send any back.
`send_screenshot` (D-125) works only in restricted runs, which are off (D-165). Claude Code's own
`SendUserFile` delivers only to Claude's apps: 2.1.358, started with the flags of an own-setup turn,
does not list it. A picture lets the owner judge a change without opening the project.

Scope:

- `send_image` takes a path and a caption, in chats and card runs. It grows out of
  `send_screenshot`, which already uploads, encrypts and sends the photo to the owner's direct chat,
  with its limits on size and number. `Permits.forTurn` already makes `shot` for an own-setup turn,
  but `agent/bench.ts` drops it there, and `agent/claude.ts` offers it only with a lab.
- The agent reads back that it was sent, or what to change, and goes on in the same turn.
- WebChat allows the call by itself, with no permission question, since the picture goes only to the
  owner.
- PNG only, as today. Of 211 screenshots in the agents' past sessions, 207 were PNG. JPEG and WebP
  need their size read, so they come later.
- First Claude Code, from the server that offers `approve`. Then ACP agents, from the one that
  offers `submit_answer`: a real Hermes and a real Antigravity each called such a tool in the middle
  of a turn and went on. Hermes ends the call after 30 seconds, so the upload must fit in that.
  Codex has no WebChat server today, so it is not part of this.

Constraints: only files inside the working folder or the system's temporary folders, after links are
resolved, and never a folder in `secretDirs`, since an own-setup turn can read all of the owner's
files. Of 61 past screenshots whose folder was clear, 42 were in the working folder, 8 in a
temporary one and 11 elsewhere. The refusal tells the agent to copy the file to a temporary folder.
The server sees one upload per image, as in D-125.

Instead of: a `files` field in the form, which reaches every harness but sends only at the end and
cannot tell the agent what was wrong. Or Markdown images in the reply, as T3 Code does, which also
come only with the reply, and could send a picture the agent only quoted.

It changes D-125 and D-165. Done when an image sent in the middle of a turn reaches the owner from
Claude Code and an ACP agent, in a chat and from a card run, with no permission question, the turn
goes on, and a path outside those folders is refused with a line that says so.

### R-132: Antigravity asks its owner during a turn

Status: Ready. Proposed 2026-12-24, and tried with real agents that day. It reuses the questions of D-268. Start once #708 (K-166) is on main, since both change `agent/acp.ts`.

Why: Claude Code asks with buttons and goes on in the same turn (D-268). An ACP agent can only end
its turn with `options` in `submit_answer`, so each question costs a turn.

Tried over ACP, outside WebChat, by asking for a choice of three:

- Antigravity 1.6.2 has `ask_question`. When the client offers `elicitation.form` in `initialize`,
  it sends `elicitation/create` with the choices. It went on in the same turn with an answer that
  came after 330 seconds, went on after `decline`, and ended cleanly on `session/cancel` while the
  question was open. Without the offer, as WebChat runs it today, it wrote the question as text and
  ended its turn.
- Hermes 1.0.8 cannot wait for a person. Its `hermes-acp` toolset leaves its own `clarify` out, and
  it ends a call to a client's MCP tool after 30 seconds, fixed in `gateway/session_local_mcp.py`,
  also while that tool asks through `elicitation/create`.

Scope:

- Offer `elicitation.form`, and show the request through `Permits` as `questions`. Its choices are
  `oneOf` with a `const` and a `title`, and the owner's own words go in `q1_other`. Try several
  questions, more than one pick and own words with a real Antigravity first.
- An MCP server's request may come the same way. Decline what `questions` cannot carry, and say so
  in the session, as K-165 does for Codex.
- `options` stays in the form, for a choice that can wait until the owner is back. The prompt says
  when to use which.
- Not Hermes: it keeps `options` until it waits longer. Not Codex: its own questions are part of
  K-165.

Instead of: an `ask_owner` tool from WebChat, which Hermes ends after 30 seconds and Antigravity
after 3 minutes.

Done when a question from a real Antigravity shows as buttons, the answer goes on in the same turn,
and Skip and Stop each leave no open card, with tests.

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

### R-131: An agent writes its chat reply as plain text

Status: Idea. Proposed 2026-12-24. It builds on K-167, so start once that is on main.

Why: in a conversation the agent fills in a form (`REPLY` in `agent/pluginSchemas.ts`). Code reads
its `options`, `drafts`, `read` and `search`, but `reply` is for a person and needs no form. Keeping
it there loses the reply when the form is missing (K-167). It also makes a reply from Hermes or
Antigravity arrive whole, since an ACP agent hands over `submit_answer` only when it is complete.

Scope:

- The agent writes its reply as ordinary text, and calls a tool only when it has choices, drafts or
  a board read.
- Start with the ACP agents, which have the tool already and gain the most: `submit_answer` loses
  `reply` and becomes optional.
- The reply is the last text of the turn, in full, also when the tool call comes after it. A short
  sign-off after a longer answer must not replace it. Earlier remarks stay in the steps.
- The turn ends when the agent's `session/prompt` does. Today `converse` in `agent/acp.ts` returns
  as soon as `submit_answer` arrives, and the tool answers "Received. Write nothing more.", so a
  reply written after it would be lost.
- Then decide on Claude Code and Codex. They ask for the form on every turn, through `--json-schema`
  and `outputSchema`, so they would need the tool over MCP, and D-157 and D-165 limit what an
  own-setup turn loads.
- Card runs, bots and mentions keep their forms. Live text still goes only to the desktop app's
  pages.

It changes D-135 and D-165, by which an ACP turn answers only through `submit_answer`.

Measured on 2026-12-24, with one 250-word answer over ACP from each agent: Hermes sent it in 12
pieces between 1.8 and 3.9 seconds, and Antigravity in 13 between 16.7 and 18.0. So both stream, but
a short reply shows only a second or two sooner. The main gain is a reply that cannot get lost.

Tried the same day with this prompt, a question and a choice for each agent: in all 4 turns the last
text was the full reply, and both agents handed over `options` first and wrote the reply after it.

Done when a reply from Hermes and from Antigravity shows in the desktop app as it is written and
arrives in full with no tool call, choices and drafts still show, and tests cover a remark before
the reply and a sign-off after it.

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

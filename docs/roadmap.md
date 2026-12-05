# Roadmap

Features (R), known issues (K) and open questions (Q) for WebChat itself. Edit an entry in place, as
step 3 of "How to work here" in AGENTS.md says (D-163).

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

### K-106: Every new agent test module edits the same two lists

Status: Ready.

`test/agent.test.ts` is 79 lines, yet it was in 101 conflicting pairs of open pull requests and in
16 merges of main that conflicted. Each new `test/agent*.ts` module adds an import and a
`xxxTests(w)` call at the end of the same two lists. It is the pattern D-106 removed from
`docs/roadmap.md`.

Fix: `test/agent.test.ts` loads the modules that export tests by a glob, sorted by name, so a new
module never edits it. Check first whether the order matters: the modules share one `World`, and a
single test run alone with `--test-name-pattern` failed for want of earlier setup. If it matters,
make each module set up what it needs.

Done when: a new agent test module needs no change to `test/agent.test.ts`, `npm test` passes, and
running any one module alone passes.

### K-107: Two flaky tests have failed main

Status: Ready.

Both failed ci.yml runs on main were flakes, not breaks. #81's tree was the same tree its pull
request passed on, and a crypto test failed ("messages decrypt only unchanged, with their original
metadata, from their real sender"). #153 failed in `test/agent.test.ts` after 15.3 s against the
15 s `--test-timeout`; the same commit passed 21 of 21 locally, twice. A red main that is noise
teaches people to ignore red.

Fix: give the slow agent test its own time limit or make it faster, never a larger global limit.
Find why the crypto test failed from #81's run log.

Done when: each test runs 20 times on the runner without a failure.

## Ideas

### R-102: The board check's test set sets the budget on a board near it

Status: Idea. Proposed 2026-12-06 from R-098's first runs in #487.

Why: on R-098's board of 16 items, about 6 KB, the index found as much as the full board, even by
titles alone, in one read round and about as many bytes. A board that small cannot show where
either mode fails, so `BOARD.budget` (40 KB) and the 150-character excerpt are still guesses (D-206).

Scope: a second fixture board near the budget, about 100 items, with the same kinds of cases among
them, so `npm run eval:board` tries each mode where it is meant to work: in full just under the
budget, and as an index just over it. Run it on the default model of a card check and a cheaper one.

Done when its report sets the budget and the excerpt length, or shows that in-turn board tools are
needed (D-206).

### R-101: The agent searches main once per topic while it talks

Status: Idea. Proposed 2026-12-06.

Why: since #485 the model names an overlap as the talk shows one, but only with code it happened to
read. Work main already does is still found only when the card is drafted, after the talk.

Scope: a line in the brief, only where it names a ref: when the talk first names a concrete
feature, and again when it moves to another, at most two searches of that ref, such as
`git grep -il <name> origin/main`, for the names the code would use. The reply says which files
hold it, and that finding nothing proves nothing. A D-206 change, and a case in R-098's test set,
which needs a fixture checkout and a turn with tools: the test set's turns have none (D-210).

Done when R-098's test set shows the search catches existing work early without slowing talk turns much, or
shows it does not, and the item is dropped.

### R-100: CI holds the briefs to a byte budget, and an eval guards them

Status: Idea. Proposed 2026-12-05, from a look at how T3 Code checks its model-facing text.

Why: the briefs in `agent/briefs.ts` are the text a model acts on, yet nothing fails when they
grow or when a wording change makes the model worse. D-206's excerpts made every index line longer,
and no check noticed. R-098's `npm run eval:board` (D-210) reruns the board check, with the case of
a card whose text tells the model to say clear, but only when someone runs it.

Scope: a test that builds `checkBrief` and `promptBrief` for a fixed board and fails when their
bytes pass a number kept in the repository, which a pull request raises only on purpose. Evals call
a paid model, so CI runs only the budget.

Done when a brief that grows fails CI.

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

### K-120: A run's check holds a card that an open Idea covers

Status: Idea. Found on 2026-12-06 by R-098's first runs (D-210).

Why: `checkBrief` says a card no longer holds when another card covers it, but not which cards
count. `promptBrief` says a card is open unless Done, Fixed or Dropped. In all four run checks of
one case, two in each board mode, Sonnet 5.5 held a card that R-9, an Idea in Indonesian, covered:
"R-9 is only an Idea, so it doesn't replace this Ready card". Every draft check of it found R-9.

Fix: `checkBrief` says which cards are open, as `promptBrief` does.

Done when the `indonesian-dup` case of `npm run eval:board` says stale for a run.

### K-121: The new card form gets no draft for a duplicate

Status: Idea. Found on 2026-12-06 by R-098's first runs (D-210).

Why: when an open card covers a draft, `promptBrief` says to name it and draft nothing, while
`cardAsk` says to put exactly one draft in drafts. In R-098's first two runs, 8 of the 12 form
checks of a duplicate gave the form no card: 7 drafted nothing, and 1 drafted a change to the
covering card, which the form drops. Every conflict got a card. The form adds nothing, which blocks
the card (D-194), but no Checked line records the verdict, and the owner reads why only in the reply.

Fix: `cardAsk` says to draft the card anyway, with its verdict and related, when an open card covers it.

Done when every form check of a duplicate in `npm run eval:board` carries a verdict.

### K-119: A session resumed from a terminal gets no check rules

Status: Idea. Found on 2026-12-05 while adding the early overlap note to the brief (D-206).

Why: a terminal session picked in WebChat starts as already answered, so its first turn sends a
reply, never `promptBrief`. The model gets the board as changed index lines, with neither the read
rule nor the rules for checking a draft, so a draft it writes may carry no verdict.

Fix: send the draft rules and `update.rule` on a resumed session's first turn.

Done when a resumed session's first turn holds the same check rules as a new one's.

### K-114: Nothing stops array methods that old iPhones lack

Status: Idea. Found on 2026-12-05 while sorting the rules by what enforces them.

Why: `.claude/rules/client.md` forbids `toSorted`, `toReversed`, `toSpliced` and `with` on arrays,
since iOS before 16 lacks them and the build adds no polyfill (D-052). Only that line stops them:
`tsconfig.client.json` sets `lib` to `es2023`, which types all four. The client uses `findLast`,
also ES2023, which Safari 15.4 has, so dropping the lib to `es2022` alone breaks the build.

Fix: set the client's `lib` to `es2022` and declare `findLast` and `findLastIndex` in one small
`.d.ts`, so typecheck rejects only what the iOS floor lacks.

Done when `npm run typecheck` fails on `toSorted` in client code and passes on `findLast`.

### K-115: Rules 2, 4 and 5 have no test

Status: Idea. Found on 2026-12-05 while sorting the rules by what enforces them.

Why: AGENTS.md says only rules 3, 6, 7 and 8 have a test (D-091). Rules 2, 4 and 5 are promises a
test could hold, so a change that breaks one passes CI today.

Fix: in `test/rules.test.ts`, one test each. Rule 2: change each signed header field of a sealed
message, and verify fails. Rule 4: the bytes `GET /api/events` writes hold only `ring`, and a
write that pages must see changes `db.stamp`. Rule 5: a key wrapped for one person too many, or
one too few, is refused, and a removal leaves the chat refusing messages until a new key exists.
Rule 1 needs judgment, so it stays prose.

Done when each test fails against a copy of the code that breaks its rule, and AGENTS.md names
rules 2, 3, 4, 5, 6, 7 and 8 as tested.

### K-80: A reverted run's card stays Done

Status: Idea. Found on 2026-11-09 in the review of the board as the source of truth (R-040).

Seen: #159 fixed K-1 and #169 reverted it. Nothing tells the board. Once a run's draft merges, the
card says `Done in repo#N` or `Fixed in repo#N`, and the plugin stops watching (D-118). A revert
then leaves a finished card for work that main no longer has. The team only learns of it by hand.

Fix: D-191 removed the agent's look at a linked board's pull requests (`sendClaims`). The owner's
agent looks instead at merged pull requests whose body says `Reverts` or `This reverts commit` of a
pull request a finished card names, in the repositories the team links. The owner's page then sets
that card back to `Open` with a line that names the revert, under its lock, as it does for other
moves.

Done when: a merged revert of a card's pull request reopens the card, and a test proves it.

### K-90: The agent's overlap gate misses renamed files and files past 100

Status: Idea. Found on 2026-11-30 by the review that fixed the same gap in the `overlap` check.

Why: before a card's work starts and before each push, the owner's agent asks whether an earlier
open draft holds a file the run needs (`heldBy` in `agent/plugin.ts`). It reads the drafts' files
from `gh pr list --json files`, which asks GraphQL for a pull request's first 100 files and names a
renamed file by its new path only. The run's own files come from `git diff --name-only`
(`agent/keep.ts`), which also names a rename by its new path. So a draft that moves a file the run
edits, or changes it after its 100th file, holds nothing, and the two runs conflict. The `overlap`
check reads such a list again from REST (`scripts/overlap.ts`). The agent does not.

Done when: the gate counts a renamed file's old path on both sides and reads a list of 100 files
again, as the check does, and a test shows that a draft which renamed a file holds its old path.

### K-94: 58 corners use raw pixels instead of `--radius`

Status: Idea. Found on 2026-11-30 in a review of main at 760f0ee.

Why: `.claude/rules/client.md` says every corner uses `--radius` (D-083). But 55 `border-radius`
values under `client/src/styles/` are raw pixels, against 64 that use the token, and 3 more sit in
`.module.css` files (`NewProject`, `Switch`, `Agents`). Board lanes take
12px, cards 10px and chips 11px (`board.css`), and `github.css`, `agents.css`, `chat.css`,
`layout.css`, `base.css`, `docs.css`, `encryption.css` and `late.css` hold the rest. A change to `--radius`
(6px, in `base.css`) leaves all of them as they are, so the rule describes a page the CSS does not
build.

What: the owner decides which gives way. The rule could allow a second token for large surfaces,
or the CSS could move to the token. Also, `.pulls-open:hover` in `github.css` sits outside
`@media (hover: hover)`, against the line before it in client.md, though it only sets the color
the link already has.

Done when: every corner uses a radius token from `base.css`, or client.md and D-083 name the
corners that may differ and why.

### K-96: A run's progress still counts as unread and rings Bark

Status: Idea. Found on 2026-11-30 in a code review. The page's half is fixed in #324.

An agent sends each progress line of a card's run as an ordinary sealed message in its owner's
direct chat, up to 240 a run. It sends how each question ended and each setup answer the same way.
The page no longer sounds, toasts or notifies for them. The server cannot read what they are, so
it counts each one as unread and pushes it. The tab title and the app badge climb while a run
works, and an iPhone with Bark rings every 30 seconds while its owner is away from the page.

Fix: the agent sends these as messages of kind `sync`, as it sends its board traffic (D-139). The
server neither counts nor pushes those. Cost: the server then sees which messages are an agent's
notes to its owner's pane, which D-020's list and the section "What it does not protect against" of
docs/security.md must name. Done when a running card leaves the unread counts, the app badge and
Bark alone.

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

### K-98: The agent's pipe on Windows has a name anyone can guess

Status: Idea. Found on 2026-12-01 by the security review of #354. The owner chose to leave it until a Windows build runs.

On Windows the agent serves its commands on a named pipe, named after the agent's folder
(`agentSocket` in `agent/socket.ts`). Another account on the same computer can make that pipe
first: the desktop app then finds an agent that answers and starts none. Whether another account
can also open the real pipe was never checked, since nothing has run on Windows.

Whoever opens the pipe as a page also hears a session's live steps, reasoning and answer text
(R-080), which cross it as plain text. On macOS and Linux only the owner's own programs reach the
socket; on Windows that is what this item must make true.

Done when the pipe lets only its owner's account connect or listen, a test on Windows shows it, and
a pipe someone else made first does not stop the app's agent.

### K-101: The usage chip reads fields Claude Code does not document

Status: Idea. Found on 2026-12-03 while building D-190 in #400.

The usage chip under a session's box shows how much of the plan's limits is used (D-190). The
agent reads it from the `unifiedWindows` of Claude Code's `rate_limit_event` line, each window's
`utilization` as a fraction. Claude Code 2.1.335 sends them, but the Agent SDK reference lists
only `status`, `resetsAt` and a `utilization` it does not explain. A release that renames or drops
them hides the chip with no error, and a change of scale would show a wrong share.

Done when the agent reads the share from a documented source, such as the SDK's `usage_report`, or
a test runs the installed Claude Code and fails when the line no longer holds both windows.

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

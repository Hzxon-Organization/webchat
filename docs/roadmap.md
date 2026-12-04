# Roadmap

Features (R), known issues (K) and open questions (Q) for WebChat itself. Edit an entry in place, as
step 3 of "How to work here" in AGENTS.md says (D-163).

## Running

### R-090: Connect a local folder to a team, for yourself only

Status: Running (D-196). Proposed 2026-12-04 by the owner.

Why: a team chat's picker listed every folder of the agent's, though no folder was tied to the team.
A student keeps their own copy of a team's work in a folder that teammates never use.

Scope: the team picker in Ask your agent lists only the folders the user connected to that team,
and offers to connect any other folder project of theirs. A folder can join several teams. The
folder project's menu in the sidebar disconnects it. Teammates see nothing of it.

Done when a connected folder shows only under its team for its owner, on each of their devices, and
a question there runs in that folder with the team's board in its brief.

### R-092: Attach photos and files to a coding agent's question

Status: Running (D-197). Proposed 2026-12-04 by the owner.

Why: a student asks their agent about a screenshot of an error, a lecture PDF or a brief in Word,
and had to copy each into the folder by hand first.

Scope: the box in Ask your agent and in a conversation's reply takes up to 10 photos and files, by
its + button or by pasting, of the types chats allow (R-005). The agent saves them outside the
owner's folders and its turn reads them. Older agents get no button.

Done when a photo and a PDF attached to a question reach the harness, which reads them, and an ended
conversation's files are gone from the machine.

### R-089: A card that a check did not clear cannot go on the board or run

Status: In review in #424 (D-194). Proposed 2026-12-03 by the owner.

Why: the agent's check finds a card that repeats or goes against another, but it only warns (D-116,
D-175). A teammate can add or run the card anyway, so two cards still contradict each other.

Scope: a new idea, issue or Proposed decision goes on the board, is taken or starts a run only while
a check that holds says `clear`. A `duplicate` or `conflict` verdict, an edit since the check, or no
check blocks it. Only a new check that says clear lifts the block: no override. The page and the
agent enforce it, since the server cannot read cards. A team with no linked agent cannot clear a
card, and cards checked before D-175 stay blocked until checked again. Agent runs keep the owner's
own setup (D-165).

Done when tests show each block and a clean check lifting it, and the board shows a blocked card.

### R-085: Workspaces: any folder on a laptop, with its conversations

Status: In review in #392. Proposed 2026-12-03 by the owner.

Why: WebChat pairs T3 Code with a team's projects. In the Coding agents pane the owner thinks in
folders on a machine, as T3 Code's projects are, but a folder joined only as the one checkout of a
GitHub repository. A folder with no GitHub origin, or a second checkout, could not join at all.

Scope: an approved folder of any kind becomes a workspace of the agent on that laptop (D-185). A
repository's first folder stays its folder for card runs. The agent sends its owner a sealed list of
its workspaces, the pane lists them in Add folder and No project, and a new chat asks in one. The
server sees no workspace. Naming agents after their machine and picking a workspace for a card run
are left for later.

Done when a folder with no git connects, shows under No project, takes a chat that runs in it, and
Forget removes it; and a second checkout of a linked repository does the same, while card runs
still use the first.

### R-083: Move the signed-in screens off Astryx

Status: In review in #388. Proposed 2026-12-03 after the Astryx cost measurement.

Why: a signed-in phone on a cold cache loaded all of Astryx, about 258 kB brotli, and
Lighthouse's mobile profile put that load at LCP 4.12 s against the 2.5 s target.
Scope: rebuild each screen's controls with CSS Modules on D-083's variables and the parts in
`client/src/ui/`, a few screens per pull request, starting with the sidebar and the chat. The last
one removes `@astryxdesign/core`, `astryxTheme.ts`, `overrides.css`, the popover polyfill and the
Astryx layers in `index.html`.
Done when no file imports `@astryxdesign`, the size budget covers the chat screen, and a signed-in
cold load on Lighthouse's mobile profile has LCP ≤ 2.5 s.

### Q-6: How does a pull request get tested on the main it lands on?

Status: Running. Raised 2026-11-17 from the parallel work design. The owner chose the second way that day, and #262 set it in main's ruleset. The day's measurement is still open.

CI checks a pull request against the main it started from, and nothing checks it again after main
moves (D-076). The overlap gate (docs/roadmap/new-overlap-gate.md) and the wait edge
(docs/roadmap/new-after-edge.md) keep runs apart, but nothing proves they did: two pull requests
that clash in a way neither sees still pass and both merge. D-076 records that GitHub's merge
queue needs a repository an organization owns.

The ways to answer it:

- Move the repository to an organization and turn on the merge queue. Which plans offer the queue,
  and for which repositories, is not checked.
- Protect main with "require branches to be up to date". Each pull request then merges main and
  runs CI again before it lands, one at a time. Which plans offer this for a private repository is
  not checked.
- The agent lands cards in a row: before a card's pull request merges, its own run merges main,
  runs the checks again and retakes its screenshots if client files changed, and only that commit
  merges. This needs no GitHub plan, and holds only for cards the agent runs.

Answered when one way is chosen, its cost on the self-hosted runners is measured for a day with
ten open pull requests, and a card or a settings change carries it out.

### R-084: Check for updates in the desktop app

Status: In review. Proposed 2026-12-03 by the owner.

Why: the desktop app looked for an update only when it started, and on a Mac that update goes
through Squirrel.Mac, which may refuse the ad-hoc signed app (K-99) without a word.
Scope: Check for Updates… in the menu of a packaged app, and on a Mac an update that runs the
release's install line instead of Squirrel.Mac, then restarts the app (D-183).
Done when the owner can update the app by hand from its menu on each system, and a Mac with
WebChat in ~/Applications moves to the next release.

### R-082: Add folder in the desktop app connects with one pick

Status: Running. Proposed 2026-12-02 in a review of Add folder against the Claude desktop app and T3 Code.

Why: in WebChat.app the owner clicked Choose folder, picked the folder in Finder, then approved a
request for that same folder. The approval guards against a page, but from the app's own window it
only adds a click.

Scope: This computer in Add folder opens the app's folder window, shows a waiting line until it
closes, and the app's agent connects the folder (D-177). The signed `pick` and its approval stay
for the browser and for other laptops.

Done when the folder picked in WebChat.app is connected with no approval, a pick that is no
repository is said in the chat, and an app beside an install-line agent says to use that agent.

## Ready

### R-096: A card's pull request opens in the Pull requests view

Status: Ready.

Why: a card in review names its pull request, such as `In review: o/r#21`, but the only way to see
the description, checks and reviews is GitHub. Students jump between the two all day.

Scope: a card whose status names a pull request gets an "Open pull request" button. It opens the
project's Pull requests view with that pull request's details beside the list. A click on any
pull request card there opens the same details. The server loads them from GitHub with the
viewer's own token each time and keeps none: description, checks, reviews, comments and changed
files. The line-by-line diff stays on GitHub.

Constraint: the server now passes pull request descriptions and comments to the browser. List that
in docs/security.md.

Done when: the button opens the details of the card's pull request, and a test proves the route
answers with the viewer's token and never with the token itself.

### R-097: Merge a pull request from WebChat

Status: Ready. After R-096.

Why: a card in review reaches Done only through a merge on GitHub (D-167: the agent never merges).
The owner leaves WebChat for one click.

Scope: the pull request details from R-096 get GitHub's merge box: Ready for review for a draft,
Merge with the methods the repository allows, and Merge when ready while checks run, where the
repository allows auto-merge. The server calls GitHub with the clicker's own token, so GitHub's
branch rules decide and its refusal shows as is. The agent's merged report moves the card to Done,
as it does now. This lets the server write to GitHub on a click, which changes D-033.

Done when: a merge from the details reaches GitHub with the clicker's token, a refusal shows
GitHub's reason, and tests prove both.

### R-014: Cards for pasted pull request links

Status: Ready.

Why: a pasted `github.com/.../pull/N` link renders as bare text (`linkify` in
`client/src/components/format.tsx`). Students paste links all day and have to open each one to see
whether it is reviewed or merged.

Scope: after decrypting a message, the page spots pull request links and asks a new endpoint,
`GET /api/github/pull`, for the title and status, with the viewer's own token. The server caches the
answer for a minute. The card shows the same tags as the pane.

Constraint: the server learns which pull request a viewer looked up. List that in docs/security.md
and in D-020. Without a connected account, the link stays a plain link.

### R-015: Catch comment-only reviews

Status: Ready.

Why: a review submitted as "Comment" moves neither `reviewDecision` nor the conversation comment
count that `PULL_FIELDS` in `server/github.ts` reads, so the author hears nothing. Student teams
leave this kind of review often. Not yet confirmed against GitHub.

Scope: add `reviews(last: 1) { totalCount nodes { state author { login } } }` to the query, and
report a `commented` event when the count grows and the newest review is by someone else. Also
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
- The Content Security Policy must allow the storage hosts in `connect-src` and `blob:` in `img-src`, in `server/app.ts` (D-009).
- The server learns who uploaded a file, to which chat, when and how large, and the storage service holds the ciphertext. D-020 and docs/security.md list that.
- A new `files` table ties each file to its chat, in a new migration (D-010). The upload does not go through `request`, whose timer would cut a slow upload after a minute (D-077).
- Tests run against a fake storage service and check that no plain text and no key reaches it (D-036).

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

The server cannot search encrypted text. Search has to run in the page over decrypted messages, so
the history must be loaded or kept on the device, for example in IndexedDB.

### R-009: Threads

Status: Idea.

Replies quote a message (D-029) but do not open a side conversation like a Slack thread. Find out
whether quotes are enough for students before building threads.

### R-011: Typing indicators and instant presence

Status: Ready.

Presence comes from check-ins: a person counts as online for a minute after a check-in from a tab
they were looking at. A tab open in the background does not keep them online. Typing indicators need
a faster channel than check-ins (D-004).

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

Scope:

- A folder browser for Add folder: done another way. Choose folder sends the owner's signed
  `pick`, and the runner opens the laptop's own folder window (Finder, or zenity on Linux). The
  folder picked files a connect request, which the owner still approves
  (docs/decisions/connect-approval.md). It needs someone at the laptop.
- New folder by cloning: the owner clones a project's repository on a laptop from Add folder,
  without a run or a question waiting for it. Today `askClone` needs one.
- Effort for a session's model, as the picker's third column shows it: a signed `effort` field
  on `prompt` and `reply`, which the harness adapters pass on where the harness takes one. Done:
  Claude Code takes `--effort`, Codex each model's efforts as it lists them, and the picker shows
  only the picked model's. The permission mode moved to the shield under the ask box
  (D-162).
- Switching a running session between the owner's own setup and restricted: done by a hand over
  to the same harness (D-162).

Done when: each of these works from the window, signed where it changes what runs, and the
rules files name the new fields.

## Known issues

### K-1: The iOS 16.4 banner stays after Bark is linked

Status: Idea. Found by the owner on an iPhone before iOS 16.4. #159 fixed it and was reverted in #169.

On iOS before 16.4 the sidebar always shows "Notifications on iPhone need iOS 16.4. Tap to get alerts through the Bark app instead." It stays after the user links Bark and their alerts already arrive through it. A warning that never goes away teaches people to ignore the banner, and it suggests that their alerts are broken when they are not.

Cause: `AlertSetupBanner` in `client/src/components/Sidebar.tsx` shows the warning while `push.permission !== 'granted'`. That can never change on these phones, which have no Web Push (`oldIos` in `client/src/push.ts`). The page never asks whether Bark is linked. Only `NotificationDialog` fetches `GET /api/bark` (`BarkDTO`), and only while the dialog is open (D-054).

Fix: on iOS before 16.4, the page fetches the Bark state, or keeps the dialog's answer in the store, and hides the warning once `link.devices` has at least one phone. While Bark is linked but no phone has registered, the warning stays, since nothing reaches the user yet. Other browsers keep their banner, and the alert sound banner is unchanged.

Done when: an iOS 15 user agent with a linked Bark device shows no notification warning, one without a link or device still shows it, and a test proves both.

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

### K-81: A conversation's scratch copy keeps its git folder where the model writes

Status: Idea. Raised 2026-11-10 by the security audit in #185.

A conversation's turn runs in a scratch repository in the temp folder (D-102). Its `.git` folder
sits inside the folder the harness's shell may write. Between turns the plugin runs `git fetch`
there with hooks on, and `git checkout -f` with hooks off, outside the sandbox. Both read that
repository's config, so a `core.fsmonitor` or a hook the model wrote there would run as the owner.
Claude Code's sandbox appears to protect `.git/config` and `.git/hooks`, which the audit did not
confirm, so this is defense in depth.

Done when the scratch copy's git folder lives outside the shell's writable area, such as in the
plugin's data folder, and the plugin runs git there with `--git-dir` and `--work-tree`, as
`worktreeGit` does for a card's worktree. A test plants a config in the scratch folder and shows
that nothing runs.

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

### K-91: Astryx screens still lay out with raw `<div>` elements

Status: Idea. Found on 2026-11-30 in a review of main at 760f0ee.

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

### K-93: 38 decisions run past the 12-line limit

Status: Idea. Found on 2026-11-30 in a review of main at 760f0ee.

Why: a decision entry is its current state, why and what it costs, in at most 12 lines (D-090).
Sessions read an entry by its number, so a short one costs little to read. Without their status
line, 38 of the 151 entries in `docs/decisions.md` are longer, such as D-076 (21 lines) and D-055,
D-088, D-121 and D-122 (20 each). So are 20 of the 48 proposal files under `docs/decisions/`.

What: `docs/decisions.md` is the board's copy, so only the owner can shorten those entries, on the
board. A proposal file can be cut before the owner adds it.

Done when: every decision on the board fits in 12 lines after its status line, or D-090 sets a
limit that the entries keep.

### K-94: 46 corners use raw pixels instead of `--radius`

Status: Idea. Found on 2026-11-30 in a review of main at 760f0ee.

Why: `.claude/rules/client.md` says every corner uses `--radius` (D-083). But 46 `border-radius`
values under `client/src/styles/` are raw pixels, against 68 that use the token. Board lanes take
12px, cards 10px and chips 11px (`board.css`), and `github.css`, `agents.css`, `chat.css`,
`layout.css`, `docs.css`, `encryption.css` and `late.css` hold the rest. A change to `--radius`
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

Status: Dropped 2026-11-18: a duplicate of R-043, added from an old draft of docs/roadmap/new-harness-adapter.md.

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

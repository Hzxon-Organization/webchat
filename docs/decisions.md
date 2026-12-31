# Decisions

Why WebChat is the way it is. Find an entry by its number, such as D-021. Edit an entry in place
(D-163).

### D-001: Audience and product direction

Status: Accepted 2026-11-01. Changed in #310: the board exists (D-082). Changed in #954: it is a ticket manager, and has no agents (D-426).

WebChat exists because urgent WhatsApp messages reached friends late (74d53ff). Its main users are
college students who run several group projects at once. The product grows toward three tools they
already know, in one place: chat like WhatsApp, projects and channels like Slack, and task tracking
like Jira, which the project board brings (D-082).

Cost: judge each new feature by whether it helps a student team plan and finish its projects.

### D-002: One invite-only community per deployment

Status: Accepted 2026-11-01 in 74d53ff.

Sign-up needs the deployment's invite code. The owner sets it with `INVITE_CODE`. Without it, the
server generates one on first start and prints it in its log. Everyone on a deployment can see everyone else's name and
online status, and can start a chat with them.

Cost: there is no privacy between the people on one deployment, and one deployment cannot host
separate communities. A class, a club or a group of friends each runs its own deployment.

### D-003: The owner's deployment runs on a VPS

Status: Accepted 2026-11-01 in 74d53ff. Changed 2026-11-29 in #320: the owner's deployment left Vercel. Changed 2026-12-01 in #345: a commit deploys once CI passes on it (D-170). Changed in #340: no free host remains (D-171). Changed in #491: the server asks GitHub what to deploy (D-211). Changed 2026-12-07 in #492: the server moved to Jakarta.

WebChat runs as one Node process with PGlite or any Postgres. The owner's deployment has run so
since the Vercel Hobby plan's limits disabled it on 2026-11-29: a Tencent Cloud VPS in Jakarta with
Postgres 18 beside it, at a Tailscale Funnel address, set up by `deploy/setup.sh`. It deploys main
once CI passes (D-211) and keeps the last build when the new one fails.

Cost: the VPS is paid, and no free host remains (D-171). The VPS's updates and off-disk backups are the owner's, and a change to `deploy/`
reaches it only when setup.sh runs again. Funnel ties the address to the tailnet and the machine's
key, whose expiry must stay off, and does not publish its bandwidth.

### D-004: No open connections: check-ins and Web Push

Status: Accepted 2026-11-01 in 74d53ff. Changed in #455 and #456 by the stream that rings a visible page (D-201). Changed in #954: no agent checks in or holds a stream (D-426).

This began on Vercel's free plan, where every open connection would have used up the monthly
allowance in about a week. So pages check in with `POST /api/sync`, which answers
"unchanged" from one cheap query while nothing has changed (D-021). Web Push is the fast path: it
shows the notification and makes open tabs check in at once. Tabs check in every 3 seconds while the
user looks at them with push off, every 15 seconds with push on, and less often in the background.

Cost: without push, a new message can take up to 3 seconds to show while the user looks, and longer
in the background. D-201 answers Q-1: since R-095 (#456) a visible page also holds one stream that
rings it to check in, so this section's intervals are now only the heartbeat.

### D-005: One Express app in one Node process

Status: Accepted 2026-11-01 in 74d53ff. Changed in #340: the Vercel function is gone (D-171).

`npm start` runs the Express app in one Node process, which also serves the built client. Work that
can finish after the response, such as sending pushes, runs in the same process. A test of that work
awaits `backgroundDone`, never a sleep: a push that lands later passes a test that none was sent.

Cost: one process serves every route and the page, so a crash stops both.

### D-006: Postgres in its own schema, PGlite for development and tests

Status: Accepted 2026-11-01 in 74d53ff. Changed in #732.

All tables live in the `webchat` schema, apart from any other tables in the database.
Without `DATABASE_URL`, the server uses PGlite, an embedded Postgres, in `data/pglite`.
`npm run dev` also reads `DATABASE_URL` from `.env`, since PGlite takes about 800 MB as it starts.
Tests use PGlite in memory where D-274 says so. `server/sql.ts` imports PGlite through a computed
module name, so a bundler leaves its 26 MB out of a build that uses Postgres.

Cost: every query must run on both PGlite and Postgres. PGlite takes one statement per query, so
schema and migrations are split into statements before they run.

### D-007: Pushes follow the user's attention

Status: Accepted 2026-11-01 in 74d53ff.

Every check-in says whether the user is looking at that tab: visible, focused, and used in the last
2 minutes. While they are, a new message is pushed only to that browser, so their phone stays quiet
at the desk. Otherwise every device with notifications on gets it. A tab that is looked at but has
no push subscription gets no push at all; it checks in every 3 seconds instead. A closing tab sends
a beacon to `POST /api/away`, which ends its attention at once.

Cost: attention lasts 45 seconds after the last check-in. A tab that dies without sending its
beacon can keep pushes away from the phone for up to that long.

### D-008: Each tab acts only as the account it shows

Status: Accepted 2026-11-01 in b75d690. D-350 adds to it.

All tabs of a browser share one session cookie. Every API request names the account its tab shows,
in the `x-webchat-user` header. The server refuses a mismatch with `409 account_changed`, and the
tab reloads. Signing in or out also reloads the other tabs through a BroadcastChannel. Without this,
a tab could keep showing one account while the server acted as another, and store a message under
the wrong sender.

Cost: a tab reloads without warning when another tab switches accounts.

### D-009: Strict security headers

Status: Accepted 2026-11-01 in 74d53ff.

The Content Security Policy lets the page load scripts, styles, workers and the manifest, and
connect, only to its own site. Images may also be data and blob URLs, and no other site may frame
the page.
Responses also send `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`. The
service worker is served with `Cache-Control: no-cache`, so updates reach every device. The
server sends these headers from `server/app.ts`.

Cost: third-party scripts, fonts, analytics or CDNs need a change to the policy.

### D-010: Migrations only grow at the end

Status: Accepted 2026-11-01 in 10ba6d8. Changed in #310: the list of migrations is the folder.

`SCHEMA` in `server/db/schema.ts` creates the original tables. Every later change is a numbered file
under `server/migrations/` (D-106). Each one runs once, in order, in a transaction that holds an
advisory lock, because several serverless instances can start at once. `webchat.meta` records how
many have run. The folder is the list: each file's name says what it adds. When two branches add
migrations, the one that reaches main first keeps its number, because a database that already ran
that number would skip the other.

Cost: a mistake in a migration on main is fixed with a new migration, never by editing the old one.

### D-011: Limits live in one place

Status: Accepted 2026-11-01 in 74d53ff. Changed in #310: the ciphertext limit follows the padding of D-059.

`LIMITS` in `shared/types/limits.ts` holds the sizes that the server enforces and the page respects:
4,000 characters per message, 160 per quote, 43,712 characters of ciphertext (the 32 KB band of
D-059 in base64url), the lengths of names, 50 messages per history page, and 20 people added to a
project or group at once. Express accepts JSON bodies of up to 256 KB (`server/app.ts`). That caps
batch requests: adding 20 people to a project sends every channel's key wrapped for each of them.
Removing someone sends a new key for every channel, wrapped for each person who stays, with the old
key inside (D-044). A copy takes about 110 bytes, so 256 KB holds about 2,300 copies, for example
40 people with 58 channels. A body over the limit, or one that is not JSON, gets a JSON error the
page can show.

Cost: raising a limit can need a larger body limit too. Check both.

### D-012: Query strings through the WHATWG URL API

Status: Accepted 2026-11-01 in d4083df. Changed in #310: the helper moved.

Reading `req.query` makes Express call Node's `url.parse()`, which logs a deprecation warning
(DEP0169). Routes read query strings with the WHATWG URL API instead: some inline, the
others through the `queryOf` helper in `server/api/helpers.ts`.

### D-013: Node and install scripts pinned

Status: Accepted 2026-11-01 in 8865bd3.

The `engines` field pins Node 26.x, so a new major Node release cannot change the runtime by
surprise. `allowScripts` in `package.json` denies
the install scripts of esbuild and fsevents, which nothing needs.

Cost: moving to a new major Node release is a deliberate change to `engines`, and the README's
requirement moves with it.

### D-014: End-to-end encryption in the browser

Status: Accepted 2026-11-01 in 10ba6d8.

All end-to-end encryption is in `shared/e2ee.ts` and uses only Web Crypto, so it runs in the page,
the service worker and the tests. The password never leaves the browser. PBKDF2 with 600,000 rounds
and HKDF turn it into a login key, which the server stores only as a scrypt hash, and a separate
backup key. Each account has a P-256 ECDH pair, which receives chat keys, and an ECDSA pair, which
signs messages. The server keeps the private keys only sealed with the backup key, so signing in on
any device unlocks the full history. Each device keeps them in IndexedDB as non-exportable keys.

Cost: a forgotten password loses the encrypted history, and there is no reset. D-020 lists what the
server can still see.

### D-015: One key per chat, wrapped for each member

Status: Accepted 2026-11-01 in 10ba6d8.

Each chat has a random AES-256-GCM key. The member who creates it wraps a copy for every member with
a key from ECDH between the two of them, so a wrapped copy proves who made it. The page accepts a
copy only when the person who wrapped it is a member of the chat, and seals only with a key that
follows the last one it took (D-303). The server checks that a new key comes wrapped exactly once
for every member. When someone joins, the member adding them wraps their own copy for the newcomer
(D-026, D-043). When someone leaves or is removed, the chat gets a new key, wrapped by a member who
stays (D-044).

Cost: a page opens a copy wrapped by someone who left only to make the chat's next key, never to
encrypt with it (D-044).

### D-016: Encrypt, then sign everything the server could change

Status: Accepted 2026-11-01 in 10ba6d8. Changed in #855: a sender keeps its message as it sealed it.

A message is encrypted with the chat key, then signed with the sender's ECDSA key. The signature
covers the ciphertext and a header with the chat, the key id, the sender, the urgent flag, the
client id, and the kind for kinds other than "message". The page rejects a message whose header the
server changed and shows it as "could not be decrypted".

The kind is in the header only for new kinds, so messages signed before kinds existed still verify.
A new field that the server stores and the page acts on must join the header the same way.

The page keeps the text of messages it has decrypted, with the signed fields and the signature they
were checked against. It checks a message again when the server sends it with any of them changed.
Nobody signs the server's answer to a send, so the page and the agent take only the message's id and
time from it, and keep the rest as they sealed it.

Cost: the server cannot correct a signed field. It must refuse a bad value instead of changing it.
For example, it refuses an urgent reaction rather than clearing the urgent flag.

### D-017: Notifications decrypt on the device

Status: Accepted 2026-11-01 in 10ba6d8.

A push for a message carries the encrypted envelope when the whole payload fits in 3,000 bytes,
which leaves room under the push services' limit of about 4 KB. The service worker decrypts it with
the keys the page left in IndexedDB, and the notification shows the text. A message too long for a
push shows "New message". When the device lacks the keys or the signature check fails, it shows "New
encrypted message". Neither counts as urgent, since the device could not check the mark (#744).

Cost: the service worker needs the chat keys and everyone's public keys in IndexedDB. A push never
carries the plain text of an encrypted message. An urgent message of more than about 1,000
characters is too long for a push, so its notification does not stay on screen, and in Firefox and
Safari only the first of D-079's rings sounds.

### D-018: Trust on first use, checked with security codes

Status: Accepted 2026-11-01 in 10ba6d8, changed in #806, #817 and #832.

Each device remembers the keys it first saw for each person and warns when they change. Until the
user checks them, the page refuses to wrap a new chat key for that person. The page and the agent
decide this from the key itself: `Keyring.pinned` compares the public key they are about to wrap for,
open a copy with or check a signature with, and a key that has no pin is refused too. The warning and
the Verified mark change in the same step as the person's record, so they always describe the key in
use. Two people can compare a 60-digit security code: matching codes mean nobody swapped keys between
them. Until the check, the page also refuses to open a new chat key that person wrapped, so it never
sends under a key the server could know. It shows their new messages as unreadable, and the service
worker shows their pushes without text. A chat key stored before the change still opens messages, but
seals only once its copy opens with checked keys (D-112). The pins outlast signing out, so a swap
made while nobody was signed in still warns. A save adds to the pins on the device, or changes the
one whose code the user checked, and writes nothing once another account signed in there. So every
pin stays when a session ends, when another account signs in and when two tabs save. Every open tab
compares with these pins (D-332). They hold only fingerprints of other people's public keys.

Cost: a device trusts the first keys it sees for a person without proof. After someone's keys change
for a real reason, their new messages stay unreadable until the user checks the code. The page keeps
what failed to open, and opens it again after the check, without a reload (K-26).

### D-019: Chats from before encryption stay, accounts from before it are refused

Status: Accepted 2026-11-01 in 10ba6d8, changed in #778 and #801. Fixes K-146.

An account created before encryption has `auth_version` 1, and its hash covers the password itself.
No account needs the one-time upgrade any more, so #801 removed it: whoever wrote a 1 into the
database could make a page send the password. The column stays (D-010), new accounts get 2, and the
server only refuses a 1, as in an old backup: its owner makes a new account. The refusal never has
the code `upgrade_required`, on which a page from before #801 sends the password.

Old messages stay readable and show "Not encrypted". A direct chat from before encryption gets its
key from the first member who sends a message, a group or a channel from the first who clicks for it
(D-285), and the first key set wins.

The server refuses messages without encryption, so a new one can only come from someone who writes
to the database. Such a message never alerts, and every preview of it, in toasts, notifications and
the chat list, starts with "Not encrypted:".

### D-020: Known limits of the encryption

Status: Accepted 2026-11-01 in 10ba6d8, changed in #198, #236, #285, #310, #511, #729, #759, #760 and #892. Changed in #954: what an agent told the server is gone from the list (D-426).

docs/security.md lists these limits. An operator who changes the page's code could read messages.
The server sees metadata: who talks to whom and when; group, project and channel names; membership,
adds, owners, leavers; key changes; display names; urgent and reaction flags; mutes (D-126); a
message's size band (D-059); pull request titles, repository names and review comments (D-033,
D-202); the code of a pull request whose diff someone opens (D-397); a project's docs, section
counts, editors, times, size bands, live editors, and could show an older revision as newest
(D-081); linked repositories, whose cards it could fake (D-050); a file's uploader, message, chat,
time, size and who opens it, and nobody scans files (D-123). It supplies the member list of a group
and of a team, so an account it adds there gets the next key, and through its links the history,
once someone leaves or a member makes that key by hand (D-285); a device refuses a direct chat or a
channel whose list is not its people's (D-277). Leavers keep their keys (D-044). A database writer
can add unencrypted messages under any name, shown "Not encrypted" (D-019).

Cost: a feature that shows the server something new must add it here and to docs/security.md.

### D-021: The sync fingerprint is the change detector

Status: Accepted 2026-11-01 in 74d53ff. Changed in #310: the list follows `stamp` in `server/db/messages.ts`. Changed in #876 (K-389): each chat's newest id, not their sum (D-048). Changed in #954: agents and their repositories left it (D-426).

`db.stamp` builds one string per user from a single query. It covers the newest event id of each of
their chats, the read and delivered pointers, how many chats they are in, the sum of the times their
members joined those chats, how many chats have keys, the sum of the times their keys were replaced
(D-044), a hash of who owns each of their projects and groups (D-045), how many people there are and
how many have keys, who is online, a hash of each doc's version, a hash of the doc locks held now
(D-081), and which chats the user muted (D-126). Owners go in as a hash, not a sum, so two handovers
at once cannot cancel out. A check-in whose stamp matches answers "unchanged" without loading
anything else.

Cost: any new state that pages must see has to change this string, or pages miss it until
something else changes. The newest ids take about 10 bytes for each chat.

### D-022: Receipts are per-member pointers

Status: Accepted 2026-11-01 in 74d53ff.

Each member of a chat has a delivered pointer and a read pointer. Messages with an id at or below a
pointer count as delivered or read. Check-ins move the delivered pointer, and opening a chat moves
the read pointer. The service worker reports delivery when a push arrives, so the sender sees
"delivered" even while every tab of the recipient is closed.

A pointer never moves past the chat's newest event, whatever id a client sends. A pointer near the
top of the INTEGER range would overflow the sum in the sync fingerprint (D-021) and stop every
member of the chat from loading. The fingerprint adds pointers as BIGINT.

### D-023: Urgent messages ring until acknowledged

Status: Accepted 2026-11-01 in 74d53ff.

The sender marks a message urgent with the bell next to the message box, and the urgent flag is
signed (D-016). The recipient's open tab shows a full-screen alert and rings until they dismiss it,
even with message sounds off. The push waits up to 3 days for an offline device instead of 1, and
the notification stays until the user acts on it, unless the message was too long for its push
(D-017). Reactions cannot be urgent (D-016, D-030).

D-079 makes it ring again every 15 seconds while the recipient looks away, until they read it.

### D-024: Every project member is in every channel

Status: Accepted 2026-11-01 in #2.

A project is a team, and its channels are chats of type `channel` that belong to it. Every project
member is a member of every channel. One rule then decides who holds each channel key, and student
teams are small enough not to need private channels yet.

Cost: there are no private channels. They need a different design for membership and keys (roadmap
R-004).

### D-025: Channel keys go to exactly the current members

Status: Accepted 2026-11-01 in #2.

A new channel and a new member can race. Both changes lock the project's row and check under the
lock. A new channel's key must be wrapped for exactly the people in the project at that moment.
Adding people must bring the current key of every channel, wrapped for each of them. Otherwise the
server answers `409 stale_project`, and the page reloads its data and tries once more.

Cost: under contention, a change can fail once and retry. A second conflict reaches the user as an
error.

### D-026: New members read the history

Status: Accepted 2026-11-01 in #2.

When a member adds someone, that member's browser opens its own copy of each channel key and wraps
it for the newcomer. Each key holds the one it replaced (D-044), so the newcomer can read every
earlier message, as when joining a Slack channel. Their read pointers start at the newest message,
so the history does not count as unread. Being added sends a notification (D-031). Groups work the
same way (D-043).

Cost: only a member whose browser can open every channel key can add people. The server records who
added whom.

### D-027: Slack-style channel names

Status: Accepted 2026-11-01 in #2.

Channel names use lowercase letters and digits in any script, joined by single hyphens, up to 40
characters, and are unique within their project. The page turns what people type into that form,
so "Slides & Design" becomes `slides-design`. Every project starts with `#general`.

### D-029: Replies carry a quote inside the envelope

Status: Accepted 2026-11-01 in #2. Changed in #310: the ciphertext limit is D-011's.

A reply's encrypted content holds the id and sender of the message it answers and up to 160
characters of its text, so the quote shows even when the original is not loaded. When the original
is loaded, the page shows the original, whose signature it checked, instead of the copy the replier
wrote. Tapping a quote scrolls to the original and highlights it. The ciphertext limit (D-011)
holds the longest message with its quote, padded (D-059).

Cost: the quote of a message that is not loaded is only as honest as the person who replied.

### D-030: Reactions are messages of their own kind

Status: Accepted 2026-11-01 in #2.

A reaction is a row in `messages` with the kind `reaction`. Its envelope holds the emoji and the
message it is for, so the server sees only that someone reacted. Reusing messages gives reactions
the same sync, history paging, encryption and signatures, without a new table. The newest reaction
from a person to a message wins, and an empty emoji takes it back. The server refuses an urgent
reaction instead of changing it (D-016). The page offers WhatsApp's six quick emoji.

`conversations.last_event_id` follows every row, so sync notices reactions, while `last_message_id`
follows only messages. So reactions do not count as unread, move a chat up the list or replace its
preview. They notify nobody: their push only wakes a tab in view.

Cost: reactions count toward the 50 rows of a history page. So the page pages from the oldest row it
fetched, not the oldest message it shows, and keeps going while pages bring only reactions. An old
tab shows reactions as messages it cannot decrypt until it reloads (roadmap K-1).

### D-031: Project invites notify even while the app is open

Status: Accepted 2026-11-01 in #2.

Being added to a project sends a push to every device of the person added, saying who added them.
The service worker shows it even while the app is open and focused, because being added is rare and
the page has no alert of its own for it. Project names are not encrypted, so the server can write
this text itself. Being added to a group sends the same kind of push, which opens the group
(D-043).

### D-032: GitHub links to an account and is not a way to sign in

Status: Accepted 2026-11-01 in #1.

Each person can link a GitHub account through a GitHub OAuth App, with a state cookie and PKCE.
Linking adds to the existing account and does not replace the password sign-in, because the
encryption keys come from the password. The connector stays hidden until `GITHUB_CLIENT_ID` and
`GITHUB_CLIENT_SECRET` are set.

Cost: an OAuth App has one callback URL, so local development needs a second OAuth App.

### D-033: The server holds the GitHub token

Status: Accepted 2026-11-01 in #1. Changed by D-202: the token also merges and writes reviews on its owner's click. Changed in #822 (K-281): each token it drops is revoked.

Polls run on the server, which is how an alert reaches a phone while every tab is closed, so the
token never reaches the browser. The server stores it encrypted with AES-256-GCM under a key derived
from `GITHUB_CLIENT_SECRET`, which lives only in the environment, so a copy of the database alone
cannot use it. When a disconnect, a new sign-in, one that fails or the end of an account or an agent
drops a token, WebChat asks GitHub to revoke it. When no other WebChat account uses that person's
GitHub account, the whole grant goes, which ends every token of theirs. Else only this token goes.

Cost: OAuth Apps have no read-only scope for private repositories, so the token has the `repo`
scope, although WebChat only reads pull requests. Pull request titles and repository names are not
end-to-end encrypted: the server keeps the latest lists and 50 recent events. Changing the client
secret makes everyone connect again. GitHub may list WebChat, with no token, after a failed sign-in.

### D-034: The server polls GitHub

Status: Accepted 2026-11-01 in #1. Changed in #753: reviews submitted as "Comment" become events.

GitHub does not tell WebChat when a pull request changes, so the server asks with a GraphQL query
and compares the answer with the last one. Pull requests that left the lists cost a second query,
which finds out whether they were merged or closed. Polls of one account are at least a minute apart
when open tabs ask, 10 seconds when the user presses refresh, and 55 seconds for scheduled runs.
Review requests, reviews, comments from others, failed or fixed checks, conflicts, merges and closes
become events, and a review submitted as "Comment" is a comment. One poll pushes at most the three
most important, and reads the last ten comments of each kind. Polls start from open tabs, from a
timer on a self-hosted server (`GITHUB_POLL_SECONDS`, 120 by default), and from any scheduler that
calls `GET /api/github/poll` with `CRON_SECRET`.

Cost: alerts arrive up to a few minutes after the change. Each list of the user's own pull requests
holds at most 30, and only from github.com. A linked repository's list is complete (D-189).

### D-035: Pull requests, squash merges and plain commit messages

Status: Accepted 2026-11-01 in #1.

Work happens on a branch and reaches main through a pull request. Main is squash-merged, and the
squash commit's subject is the pull request title followed by "(#N)". Commit messages follow
Conventional Commits: a subject of at most 50 characters in the imperative, and a body wrapped at 72
characters that says what changed and why. The owner does not want AI attribution lines in commits
or pull requests.

Cost: a branch's own commits do not reach main, so the squash commit's message must stand on its
own.

### D-036: Tests drive the real app

Status: Accepted 2026-11-01 in 74d53ff.

`test/chat.test.ts` starts the real app on a random port with a fresh database (D-274) and
drives it over HTTP, with every client doing real encryption. A fake push service records what the
server sends, and `test/github.test.ts` runs against a fake GitHub. Each security promise has a
test: no plain text in the database or in pushes, altered messages rejected, access control, and
which devices get a push. `test/e2ee.test.ts` tests the cryptography on its own.

Cost: the tests in `test/chat.test.ts` run in order and share state, so a new test must fit into
that sequence.

### D-037: Changes people see are checked in a real browser

Status: Accepted 2026-11-01 in #2.

Typecheck and tests do not show layout, focus or touch behavior. A change that people can see is
tried in a browser with at least two accounts, at desktop width and at 375 pixels, in light and dark
mode. The pull request says what was checked.

### D-038: These documents are the source of truth

Status: Accepted 2026-11-01. Changed in #412: this repository's documents are edited by hand (D-163, D-191).

`AGENTS.md` is the entry point for people and agents, and `CLAUDE.md` imports it so Claude Code
loads it in every session. Decisions live in `docs/decisions.md`, and future work, known issues
and open questions in `docs/roadmap.md`. No board writes them (D-163). Each pull request updates
them along with the change it makes.

Cost: these documents are only as good as their upkeep. A pull request that changes a decision
without updating its entry misleads the next agent.

### D-039: Owners remove people and delete, before key rotation

Status: Partly superseded by D-044 and D-045: removal gives each chat a new key, and people can leave. Accepted 2026-11-01 in #4. Replaces D-028.

The person who made a project or group is its owner. Only the owner removes people or deletes it,
with every channel and message. `conversations.created_by` (migration 4) names a group's owner: who
wrapped its key copies, or for a pre-encryption group who set its key; with no key yet, no owner,
and any member manages it. A page accepts a key copy only from a current member (D-015), so removal
makes the owner's browser wrap every key in the project or group again for exactly the people who
stay. The server checks this under the project's or group's lock and answers `409 stale_project` or
`409 stale_group` when the page's view is stale; the page reloads and retries once (D-025). Being
removed sends no notification; a page with the chat open closes it and says why.

Cost: removed people keep the keys they had. Only a browser that can open every key in the project
or group can remove someone, and the request carries every key wrapped for those who stay (D-011).

### D-040: Open tabs reload when the build changes

Status: Accepted 2026-11-01 in #6. Changed 2026-11-30 in #320: the hash covers the service worker. Changed in #719: a page from the device checks at its first answer (D-273).

Every `/api` response carries an `X-WebChat-Build` header: `WEBCHAT_BUILD`, or a hash of the built `index.html` and `sw.js`. No built page, no header. When the
value changes, the page fetches `/` and compares the bundle files under `/assets/`. Same files: it
keeps the new name and asks the service worker to update (K-36). A new file: it reloads once hidden
or idle for 30 seconds, waiting while a draft, a sending or failed message, an urgent alert or an
open editor is held (`holdReloadWhile` in `client/src/build.ts`; K-63, #141). It reopens the open
chat, pane, doc or board (K-60, #135).

Why: a tab from before a deploy keeps old code and cannot decrypt after a format change (K-1). It
rides on the check-in (D-004).

Cost: a deploy that changes the page reloads every open tab once.

### D-041: Only main deploys from Git

Status: Superseded by D-170 and D-171: Vercel is gone, and the `deploy` job deploys main once CI passes on it. Accepted 2026-11-01 in #7.

`git.deploymentEnabled` in `vercel.json` turns off automatic deployments for every branch but
`main`. A branch without `vercel.json`, escapes that, because Vercel reads it from the pushed
commit. So the Vercel project's Ignored Build Step is `[ "$VERCEL_ENV" != production ]`; the
`ignoreCommand` in `vercel.json` overrides it, so it runs only on such a branch (#83).

Why: otherwise every push builds a preview and spends Hobby build minutes. A preview is useless: the
OAuth App has one callback URL (D-032), and a preview on the production database would run a
branch's migration (D-010) before merge. Changes people see are checked locally (D-037).

Cost: no preview URL on pull requests. A real phone, where push needs HTTPS, takes `vercel deploy`
by hand.

### D-042: A shared pull request is a message with a card inside

Status: Accepted 2026-11-01 in #8.

The share button on a pull request sends an ordinary message of kind "message" whose encrypted
content carries a `pull` field: repository, number, title, URL and the state at that moment, as
`PullCardDTO`. The text of the same message says the same in words, so an older page, a push
notification and the chat list show something without knowing the card. The page shows the card
instead of the text. When reading content, the page rebuilds the link from the repository and
number and drops a card whose link differs, so a card can only lead to github.com.

Why: a kind exists so the server can treat rows differently (D-030), and a shared pull request
should count, preview and push exactly like a message. So a field inside the envelope is enough,
and the server sees nothing about pull requests. The signature covers the envelope (D-016).

Cost: the card shows the state at the time of sharing and does not update. The text of a shared
pull request is a stock sentence that the user does not write.

### D-043: Any group member adds people, and they read the history

Status: Accepted 2026-11-01 in #10. It answers the open question of roadmap item R-003.

Groups take new members as projects do (D-026). Any member adds up to 20 people at once; that
member's browser wraps the group's key for each newcomer. Each key holds the one it replaced
(D-044), so newcomers read all history, and their read pointers start at the newest message. Being
added sends a push (D-031). Under the group's lock the server checks that the copies cover exactly
the people added, that the group still has the key they were made from and that the adder is still a
member, else `409 stale_group` and one retry (D-025). Adding to a project checks the adder's
membership under its lock too. A pre-encryption group with no key takes members without one; a
member's click keys it for everyone (D-285). Pages alert only for messages after the user's read
pointer, so history does not ring. Why: hiding history needs a new key per join (R-002).

Cost: any member can expose all history; only the owner removes. Others see a newcomer only in the
member list (R-017). Who added whom shows only from who wrapped each copy, until a new key (D-044).

### D-044: A new key when someone leaves or is removed

Status: Accepted 2026-11-01 in #13. Replaces the part of D-039 that kept keys the same. Changed 2026-12-23 in #680: their agents go too, and 2026-12-25 in #759 and #857: only a page that saw the leaver and has proof of who stays makes the key (D-285, D-365). Changed in #954: nobody has agents that leave with them (D-426).

When someone leaves or is removed, the chat gets a new key that they do not get. The browser that
makes it wraps it for everyone who stays and encrypts the old key with it. The server keeps these
links, so history stays readable, for later joiners too (D-026, D-043). A page never encrypts with a
replaced key (K-43). On removal, the owner's browser makes each channel's or the group's new key in
the removing request; under the lock, the server checks that it names the current key and is wrapped
for exactly who stays. On leaving, the server refuses messages with `409 needs_new_key`. The first
member's browser that saw them and checks in or sends makes the key; others get `409 stale_key` and
take it. The leaver's copy of the old key opens without D-015's check.

Cost: anyone with the current key reads the whole history. After a leave nobody sends until a
member's browser makes the key (someone online, or a code check, D-018). Until then a push shows
"New encrypted message" (D-017). A dropped link or a restored database can leave a chat unsendable.

### D-045: People leave on their own, and owners hand over

Status: Accepted 2026-11-01 in #13. Replaces the rule of D-039 that nobody can leave.

Any member can leave a project or group from its members dialog, and a member who stays makes each
chat's next key (D-044). The owner can make another member the owner, and only then leave, so a
project or group always has an owner among its members. The last person in a group deletes it
instead of leaving. An old agent of theirs, which nobody sees, does not count (D-426). Only the
owner removes people, deletes, or hands over, as in D-039. A group without an owner stays open to
any member, who can also give it one.

`projects.created_by` and `conversations.created_by` name the owner from migration 5 on. The API
calls the field `ownerId`, since it is no longer always the person who made it. Leaving and handing
over send no notification, like removal.

Cost: once a project or group is handed over, nothing records who made it. Someone who left can
come back only when a member adds them again (D-026, D-043).

### D-047: Safari gets no silent pushes

Status: Accepted 2026-11-01 after a review of main.

WebKit, which runs Safari and every web app on iPhone and iPad, revokes a push subscription after a
few pushes that show no notification. The service worker shows nothing for a push that arrives
while the user looks at the app (D-007). So the server sends no push to a Safari endpoint while it
knows the user is looking, except urgent ones, which always show. That tab checks in every 3
seconds instead, like a tab without push. If a push reaches Safari while a tab is focused anyway,
the service worker shows it. `showsEveryPush` in `shared/types.ts` tells Safari endpoints apart by
Apple's push host.

Cost: an open Safari tab checks in more often, and a message can take up to 3 seconds to show
there.

### D-048: A check-in says when it left messages behind

Status: Accepted 2026-11-01 after a review of main. Changed in #858 (K-265), #872 (K-355), #876 (K-389) and #915 (K-415).

A check-in returns at most 500 messages, and its queries each see their own moment. While the newest
id is past its cursor, or when a message committed since the fingerprint it read first, a new one
would count what the answer lacks. So it says `more: true` with only each chat's newest id that it
knew or brought, and the page checks in again at once, up to 10 rounds in a row.
`GET /api/bootstrap` reads the fingerprint first, so the next check-in shows a change during the load.
Two chats can commit out of the order of their ids. A send locks its chat before it takes an id, so
a late message is its chat's newest at or below the cursor. An answer brings it, however old, when
the client's fingerprint lists a lower id, and repeats the last 15 seconds, for a client without
one. These and the new ones take turns, each nearest to the cursor first, so new ones cannot crowd a
late one out. New ones are read chat by chat, or a person with quiet chats has all of theirs read.
When a round fails, an agent acts at once on what the rounds before it brought, since its cursor is
past them. The page moves its cursor only after it applied an answer.
Cost: catching up after a long sleep takes several full check-ins in a row.

### D-049: Only messages new to the user alert

Status: Accepted 2026-11-01 after a review of main.

A check-in re-sends the last 15 seconds of messages, and a person added to a project gets its
history (D-026). A message alerts only when its id is above both the cursor the page loaded with
and the user's own read pointer in that chat, and it is encrypted (D-019). So a reload does not
replay recent alerts, and joining a project does not alert for its old messages.

Cost: a message that commits more than a moment after a newer one while the page loads shows up
without an alert.

D-078 makes an exception: an unread urgent message from the last 3 days alerts when a page opens.

### D-050: Projects link repositories through a GitHub App

Status: Accepted 2026-11-01 in #17. Changed in #734 and #784. Supersedes D-046. D-264 ended the cards.

A project's owner links a repository by installing the WebChat GitHub App and signing in once. The
server lists the repositories that GitHub says the owner administers or maintains, revokes that
token at once, and lets the owner link only those, for half an hour. GitHub's signed webhook keeps a
renamed one's link, and removes it when the app is uninstalled, suspended or taken off. The OAuth
App serves only the pane (D-032 to D-034). Why: a link has to prove a say over the repository, and
the server keeps no token. Cost: the owner registers a GitHub App with a public webhook. Someone who
can only read or write cannot link. The way back from GitHub says that some were left out, not which,
and nothing stores it, so the dialog explains it only until the page reloads. A link outlives its
maker's access, since no token is left to check it with. The pane names no requested team (needs
`read:org`).

### D-051: Drafts and unsent messages stay on the device

Status: Accepted 2026-11-02 in #19. Changed by D-350 (#842) and in #849 (K-335).

What someone types in a chat's message box, and every message the server has not confirmed, stay in
the device's IndexedDB next to the account's keys. A draft comes back when its chat opens again. A
message that was sending or failed comes back as "Not sent", with a toast that names the chat. It
counts as sent, and leaves the device, once a check-in or the chat's history brings a message of
this account with its client id, even when its send ended in an error. The page never sends it again
by itself. "Tap to retry" keeps the client id (D-061), and Remove drops the message. A tab with a
message still sending asks before it closes, unless its account signed out (D-350). Signing out
removes them with the keys. A tab holds a Web Lock while it keeps unsent messages, and a tab that
opens takes over only those of tabs that hold no lock.

Cost: drafts and unsent messages sit on the device unencrypted until sent or signed out. A browser
without Web Locks, such as Safari before 15.4, can show one unsent message in two tabs. A message
that reached the server as its tab closed shows as not sent if newer messages push it off the
chat's first page, until its page loads or a retry brings back the stored copy (D-061).

### D-052: The build supports iOS 15.4 and later

Status: Accepted 2026-11-01 in #20. The popover polyfill for Astryx is gone with Astryx (D-181). Changed 2026-12-28 in #943: Firefox starts at 125, not 114.

`browserTargets` in `vite.config.ts` names the browsers the page and the service worker must run
in: Chrome and Edge 111, Firefox 125, and Safari and iOS 15.4. Firefox gained `:has()` in 121 and
`Intl.Segmenter` in 125, which the page uses. Vite's default starts at Safari 16.4.
With it, Lightning CSS wrote `max-width` media queries as `width<=` ranges. Safari before 16.4 drops
a query it cannot parse, so iPhones on older iOS got the desktop layout. iOS 15.4 is the floor
because the page needs `<dialog>` and `Array.prototype.at`. Safari gained the Popover API only in
17, so menus and dialogs position themselves and use no `popover` attribute (D-181).

Cost: the code cannot use CSS or JavaScript that iOS 15.4 lacks without a fallback. Push on iPhone
still needs iOS 16.4. Raising the floor is a deliberate change to `browserTargets`, and the README's
line moves with it.

### D-053: The chat fits the part of a touch screen still visible

Status: Accepted 2026-11-02 in #21. Changed 2026-12-20 in #624: a phone hides its bottom bar while the keyboard is open. Changed 2026-12-23 in #676: a touch screen no longer zooms the page. Changed 2026-12-28 in #944: nor does a tap into a field.

Safari on iPhone keeps the page at full height when the on-screen keyboard opens, and scrolls the
page up until the focused field shows, pushing the chat's header off the top. `viewport.ts` sets
`--visible-height` from the visual viewport, the layout takes that height, and the page stays at the
top. Dialogs centre in the same area and scroll inside. While the keyboard is open, a phone hides
the bottom bar of places, so the message box keeps that room. A shorter page counts as a keyboard
only while a field has the focus, since a banner of Safari's makes it shorter too. This runs only
while the chat layout shows. A zoomed page no longer fits the screen, so `touch-action` on `html`
stops a pinch or a double tap from zooming; a trackpad still can, and the fit leaves that page
alone. Resetting Safari's animated scroll midway makes the page drop (K-25). So on a touch screen
with the keyboard closed, a field taking the focus moves far above the screen, and Safari finds
nothing to scroll to. It comes back when the visual viewport resizes, or after 400ms. Then the page
scrolls to it, since Safari no longer does. A time field stays, since Safari opens its picker where
the field is, and opens none for a field off the screen. Opening a chat does not focus the message
box. Safari also zooms into a field whose letters are smaller than 16px, so `base.css` gives every
field on a touch screen 16px or more, whatever text size its owner picked (D-249). A field with
larger letters names them in `--field-size`. Every hover style sits behind `@media (hover: hover)`,
since a touch screen keeps `:hover` on the last thing tapped.

Cost: the field disappears for a moment as the keyboard opens. Whether Safari skips its scroll
depends on when it reads the field's position. Nobody can pinch into small text or a picture; the
interface text size (D-249) helps with text only. Checked in Chromium and in Safari on a simulated
iPhone with iOS 27.3.

### D-054: iPhones without Web Push get alerts through the Bark app

Status: Accepted 2026-11-02 in #23.

iOS 15 phones never get Web Push, and an app of our own needs the paid Apple Developer Program. So
WebChat alerts them through Bark, a free open-source app whose author publishes the APNs key its
pushes are signed with. The server stands in for Bark's server: the bell dialog makes a URL with a
secret token, and the person types it into Bark. Whenever a Web Push would go to the person's other
devices (D-007), the server also sends an APNs push signed with Bark's key: chat name, sender name,
urgency and unread count, never the text (D-014). With encryption on, a second key typed into Bark
makes it AES-256-GCM ciphertext. One provider token signs pushes for an hour, shared through the
database, as Apple refuses refreshes under 20 minutes.

Cost: depends on Bark and a key its author could withdraw; it goes in `BARK_APNS_KEY`, never the
repository. Apple sees push timing and collapse id, and without encryption the names; Bark sees the
alert. No delivered tick until WebChat opens. Link state is not in the sync fingerprint (D-021).

### D-055: Versions follow Semantic Versioning and stay at 0.y.z for now

Status: Accepted 2026-11-02 in #25. Changed in #310: release commits build (D-058). Changed in #482 (K-117): Release Please acts with the queue App's token. Changed in #544: `feat` bumps the patch below 1.0.0.

WebChat follows Semantic Versioning 2.0.0, with major 0 for now, so any release may change anything.
A version speaks to whoever runs WebChat: README settings, the Node `engines` pin (D-013),
migrations (D-010), tabs on the previous build. Breaking: they must act on upgrade, or stored data
or open tabs stop working. The type in a pull request title sets the version, since the squash makes
it the commit subject (D-035). Below 1.0.0, `fix` and `feat` bump the patch and only a breaking
change bumps the minor, so the minor tells a host that the upgrade needs them to act. From 1.0.0,
`feat` bumps the minor and a breaking change the major. The changelog still lists features and fixes
apart. `docs`, `ci` and `chore` make no release alone. Release Please keeps one release pull request
open with the version files and `CHANGELOG.md`, which nobody edits by hand; merging it tags `v0.y.z`
and publishes a GitHub release (D-058). 1.0.0 is the owner's call (Q-4).

Cost: a wrong type gives a wrong version; fix it with a `BEGIN_COMMIT_OVERRIDE` section in the
merged pull request's body. Release Please acts with the queue App's token from the `queue`
environment (D-205), since a pull request that `GITHUB_TOKEN` opens starts no checks.

### D-056: A 2xx answer whose body does not parse is a failed request

Status: Accepted 2026-11-02 in #27.

Every route answers with JSON, or with 204 and no body. `request` in `client/src/api.ts` treats a
2xx answer whose body fails to parse as a failed request and throws an `ApiError` that carries the
status. A parse failure treated as success would give the sync loop a cursor of NaN, which no later
`Math.max` repairs, so every check-in would ask from 0 and a user with more than 500 messages would
stop getting new ones (K-7). On a failed status the body still falls back to `{}`, so the default
error message stands.

Cost: a route that answers 2xx without a JSON body must use 204, or every call to it fails. A send
whose answer breaks off shows as not sent, like one whose connection dropped, although the server
stored it. A retry brings back the stored copy (D-061).

### D-057: On Vercel, the database calls the GitHub poll every 2 minutes

Status: Superseded by D-171 in #340: the server polls on its own timer every `GITHUB_POLL_SECONDS` (D-034), and no Supabase Cron job remains. Accepted 2026-11-02 in #29.

Vercel Hobby runs a cron job at most once a day, so the database keeps the clock. At start on
Vercel, the server makes sure a Supabase Cron job `webchat-github-poll` exists. Every 2 minutes
pg_cron has pg_net call `GET /api/github/poll` with a bearer secret the server generated and keeps
in `webchat.meta`. The server enables pg_cron and pg_net itself. Each `pollAll` run records its
start. The pane promises alerts with every tab closed only while the last run is under 10 minutes
old (K-5). A self-hosted server polls at start and every `GITHUB_POLL_SECONDS` (D-034).

Why: these alerts justify holding the token (D-033) and must stay free (D-003). GitHub Actions cron
runs at most every 5 minutes and stops after 60 days idle.

Cost: two extensions and a job in the owner's database, up to 720 calls a day. Where the role cannot
enable them, the pane says so; `CRON_SECRET` still works. Anyone who can read the database can start
polls, at most one per account per minute. A paused Supabase project stops the clock.

### D-058: A deploy skips builds that ship the same app

Status: Accepted 2026-11-02 in #30. `agent/` and `plugin/` joined the skipped paths in #103, and `plugin/` left with the plugin in #367. Release commits build since #199. Changed in #340: `deploy/deploy.sh` asks it (D-171). Changed in #954: `agent/` is gone, and with it its path here (D-426).

`deploy/deploy.sh` asks `scripts/ignore-build.sh` before it builds main (D-170). The script skips a
commit when nothing outside `docs/`, `test/`, `.github/`, `scripts/`, `deploy/` and Markdown files
changed since the running build, whose commit it gets in `PREVIOUS_SHA`, so those deploys do not
make every open tab check a new build (K-36). When that commit is unknown, the build runs. A Release
Please commit builds: it changes package.json's version, which `GET /api/config` names. The release
pull request waits for the owner: it collects every `feat` and `fix` since the last release, so the
owner merges it when a set of changes is worth a version. Merging it automatically would bump the
minor at every `feat`, ship a wrong title type before `BEGIN_COMMIT_OVERRIDE` could fix it, and need
a second Release Please run to tag.

### D-059: Message content is padded to a few fixed sizes

Status: Accepted 2026-11-03 in #33.

Before `encryptMessage` encrypts the content, it pads it to the smallest power of two from 256 bytes
that holds it, so a ciphertext is 256, 512, 1,024 bytes and so on, plus the AES-GCM tag. The server
learns the band, not the length. A reaction, a reaction taken back and a short message all land in
the first band (K-8). The padding is one 0x80 byte and then zeros inside the ciphertext, so it is
authenticated. Content is JSON, which ends with `}` and holds no raw zero byte, so `decryptContent`
tells padded from older unpadded content by the last byte, and both open. The signed header does not
change (D-016). `LIMITS.ciphertextLength` is the 32 KB band. Doubling bands reveal less than a fixed
step and cost at most half a band.

Cost: every message costs at least 272 bytes of ciphertext, and content of about 1,000 to 1,800
bytes now pads past the 3,000-byte push payload (D-017) and shows "New message" on the lock screen.

### D-060: The pane names an organization that hides its pull requests

Status: Accepted 2026-11-03 in #34.

An organization that restricts OAuth Apps hides its pull requests from the token until an owner
approves WebChat (D-033). GitHub still answers the poll with the other pull requests plus one
FORBIDDEN error per hidden one; only the error's message names the organization. `graphql` in
`server/github.ts` returns those errors next to the data, and the poll stores the organizations as
`hiddenOrganizations`. The pane names them in a banner linking to GitHub's page on asking owners for
approval, and the connect card says an organization may need to approve the app.

Why: course repositories often live in an instructor's organization, and only its owner can fix a
hidden list.

Cost: the server matches the text of GitHub's error message; if GitHub rewords it, the banner stops.
SAML single sign-on hides pull requests the same way but names no organization, so the pane says
nothing. Not tested against a real organization.

### D-061: A sender's client id names one message per chat

Status: Accepted 2026-11-03 in #35.

Every send carries a client id the page made, signed into the envelope (D-016). A unique index on
(chat, sender, client id) in `webchat.messages` makes it name one message per chat. When a send
repeats a client id its sender used in that chat before, `db.insertMessage` stores nothing and
returns the stored message, the route answers 200 instead of 201, and no push goes out.
`retryMessage` in `client/src/chat/core.ts` keeps the client id of the message it sends again.

Why: a send whose answer was lost (D-056) shows as not sent though the server stored it. A retry
under a new client id would store a second copy, and an urgent one would alert everyone twice (K-9).

Cost: migration 10 fails on a database that already holds two messages with the same chat, sender
and client id, and the server then stops at start. The page's retries never made such rows; only
two tabs sending the same stored message in a browser without Web Locks could (D-051). A repeat
answers with the first copy's envelope, not the one just sent, which the page never needs to read.

### D-062: An item is claimed with a draft pull request before any code

Status: Accepted 2026-11-03 in #37. Changed in #412: a pull request takes the next free number itself (D-163). Changed in #725: a mention is no claim.

A session that picks a roadmap item claims it on GitHub before it reads or writes code: a branch
named after the item, an empty commit, and a draft pull request whose title names the item or whose
body says `Claims K-12`. `scripts/claim.sh` does this in one command and refuses an item that an
open pull request claims so. An id that a body only mentions takes nothing. Other sessions check the
same list before they start. A draft that is abandoned is closed, so its item frees up. A new entry
takes the next free number, and CI's id check catches a clash (D-063).

Why: GitHub's open pull requests are the only state every session can see, so the claim has to be
there, and first.

Cost: every pull request starts with an empty commit, which the squash merge drops. A claim depends
on the item id appearing in the branch name and the pull request text, so the script insists on
both.

### D-063: A check fails a pull request that repeats a decision or roadmap id

Status: Accepted 2026-11-03 in #38. Changed in #310: main's ruleset requires the check. Changed in #463: it checks each status too (D-203). Changed in #692: it fails an entry with two status lines. Changed in #777 (K-199): it reads the done rows too.

The `changed` job of `.github/workflows/ci.yml` runs it on every pull request and on main, before the
build steps, which a docs-only change skips. It fails when two `### D-0xx:` headings of
`docs/decisions.md` share a number, or when a K, R or Q id is used twice among the headings of
`docs/roadmap.md` and the rows of `docs/roadmap-done.md` (D-237). It also fails a decision with two
`Status:` lines, which a union merge of two rewrites leaves (D-076). It is a few lines of `grep`,
`awk` and `sort | uniq -d`, so it adds no dependency. The error names the files and the id.

Why: sessions took "the next free number" in parallel, and git sees no conflict when the two
entries land in different places in the file.

Cost: the check sees only the pull request's merge with main at the time it runs. The merge queue
runs it again on top of main before the pull request lands (D-204).

### D-065: One channel name rule for the page and the server

Status: Accepted 2026-11-03 in #51.

`toChannelName` and `isChannelName` in `shared/types/chat.ts` hold the rule of D-027 for both sides. The
New channel dialog makes names with the first, and the server checks them with the second, so no
name the dialog shows gets a 400 (K-11). The page applies NFKC first, so a capital with no
lowercase form, such as ℂ, becomes a plain one. It cuts the name to the limit before it trims
hyphens, and it counts UTF-16 units as the server does.

Cost: NFKC also folds other look-alikes, such as full-width letters and ligatures, so a few typed
names change more than people expect. The dialog shows the result before it creates the channel.

### D-068: Only failed sign-ins use up the limit for an address

Status: Accepted 2026-11-03 in #52. Changed in #797: a network, not an address (D-306). Changed in
#801: no upgrade (D-019).

Register, login and the key backup share one limit per network, an IPv4 address or an IPv6 /64: 20
attempts in a fixed 15-minute window. Each attempt counts before it runs.
On success the route gives the hit back with `returnRateLimit` in `server/db/system.ts`, before it answers. Only failures stay counted: wrong password, unknown user,
wrong invite code, taken username, unparseable request. A class signing up behind one campus address
does not lock itself out (K-14).

Why: counting first keeps the check atomic; counting after a failure would let parallel guesses all
pass.

Cost: a full window blocks everyone behind that address, the right password included: 20 wrong
passwords lock out the class for up to 15 minutes.

### D-069: A check-in answer older than a change on the page is dropped

Status: Accepted 2026-11-03 in #44.

`client/src/store.ts` counts the changes the page makes to its chats and projects ahead of the
server: a chat or project it adds, changes, leaves or deletes. A check-in notes the count when its
request goes out. When the count moved before the answer is applied, `applySync` applies nothing,
and the page checks in again at once with the same stamp and cursor. `reloadAll` fetches again the
same way, because its callers go on with what it loads.

Why: the server builds an answer from the chats as they were when the request arrived. A late
answer can close a chat the page just opened ("It was deleted, or you were removed", K-15), bring
back a chat the page just left or deleted, or restore a project's old member list.

Cost: every change on the page that overlaps a check-in costs one more check-in. A change that
reaches the store some other way must go through the counted actions, or a late answer undoes it
until the next check-in.

### D-070: The service worker never shows a reaction

Status: Accepted 2026-11-03 in #45.

A reaction's push only wakes the page (D-030), so the server sends it only to the browser the user
is looking at. The server can be wrong for up to 45 seconds (D-007), such as after a laptop slept
before its check-in went out. So the service worker hands a reaction to the open pages and shows
nothing, whoever is looking. A reaction push has a tag of its own, `reaction-` and the chat id, so
it can never replace a message notification.

Cost: a reaction push that reaches a browser nobody looks at shows nothing, and browsers count such
pushes. Chrome may show its own "updated in the background" notice, and Firefox counts it against
the site's quota of pushes without a notification. Safari never gets these pushes (D-047).

### D-072: An expired session ends the browser's push subscription

Status: Accepted 2026-11-03 in #47. Changed by D-347 (#839).

When a check-in or the page's first load answers 401, the page ends this browser's push
subscription, the way "Turn off on this device" does. Without a session the server cannot be asked
to drop its row, so the row stays until the next push to it. The push service answers 410 Gone, and
the server deletes the row. "Sign out" has the server drop the row with the session, and leaves the
browser subscribed. When the server does not hear it, the browser's subscription ends too: the page
ends it, or the service worker when a push finds no account on the device (D-347). It never depends
on push (K-225): a browser that has none, refuses, fails or is still installing its first service
worker signs out all the same.

Why: otherwise the server keeps pushing the old account's messages to that browser, and a push
names the sender and the chat in its title. Whoever used the browser next would see them (K-18).

Cost: the next sign-in in that browser subscribes again with a new endpoint, outside a click. A
browser that allows that only from a click needs notifications turned on again in the bell dialog.
Each dead row costs one refused push before it is deleted.

### D-075: A chat's messages are sent one at a time

Status: Accepted 2026-11-03 in #53.

`sendContent` in `client/src/chat/core.ts` encrypts and posts a message only once the chat's previous
send has settled, through `keyedQueue` in `client/src/queue.ts`. A message shows as sending, and
stays on the device (D-051), from the moment it is written, while it waits its turn. A send that
fails does not hold up the ones behind it: they go out, and the failed one shows "Not sent". A
retry joins the back of its chat's queue. Chats do not wait for each other.

Why: the server numbers messages in the order they arrive. Sends that each ran on their own could
be stored out of order, and a reload kept that order (K-24).

Cost: a burst of messages goes out one round trip at a time, so the last one arrives later. A
request that never ends holds up its chat's later sends until the request gives up (D-077). A
retried message is stored after the ones sent while it waited. The order holds within one tab only:
two tabs that send to one chat at once still race.

### D-076: Fix pull requests edit the roadmap in place, and CI runs the checks

Status: Partly superseded by D-204 in #467: main takes merges through a queue. Accepted 2026-11-03. Changed in #167 (R-040), #221, #262, #474 (K-108) and #579 (K-158): the Done table's own file takes the union driver too (D-237). Changed in #692: CI catches two status lines. Changed by D-270: `ci.yml` has four jobs.

`ci.yml` runs the id check (D-063) first, then typecheck, tests and build (D-270), on every pull
request, on main and in the merge queue. A change to `docs/` or Markdown alone skips the
last three. Main's ruleset requires `checks` and `overlap`. From 2026-11-17 to 2026-12-05 it also
required a branch that held the newest main. Since D-204 the merge queue tests each pull request on
top of main instead, so that setting is off, and nobody may bypass the ruleset.

Pull requests edit `docs/roadmap.md` and `docs/decisions.md` in place (D-163).
`.gitattributes` gives `docs/decisions.md` and `docs/roadmap-done.md` the union merge driver,
since their entries are only added; `docs/roadmap.md`, where entries move, never takes it.

Cost: the union driver keeps both sides of a conflict, so a clash inside one entry leaves both
texts. The id check fails when that leaves two `Status:` lines; a clash in the text alone shows up
only when someone reads it. GitHub's own merges, and so its queue, ignore the driver: it resolves
only an author's merge of main.

### D-077: A request gives up after a minute with no new byte of its answer

Status: Accepted 2026-11-03 in #61. Changed in #949 (K-530, K-531, K-533): the timer runs on until the answer is whole, and covers files. Changed in #961 (K-536): the server waits as long as the page.

`fetchWhole` in `client/src/fetch.ts` aborts a request 60 seconds after it went out or after the
last part of its answer came. Photos and files load through them too. A page uses an
`AbortController` and a timer, because `AbortSignal.timeout` needs Safari 16 and the build supports
iOS 15.4 (D-052). A request that times out fails like one whose connection dropped: a send shows
"Not sent", and the next one in its chat goes out (D-075). "Tap to retry" keeps the client id, so a
message the server stored after all is not stored twice (D-061). Each part starts the minute again,
so a slow connection never cuts off a large check-in answer (K-32). An upload gets a minute and the
time its size takes at 64 kbit/s (`uploadMs`), since a browser does not say how far it is. The
server waits as long: `createServer` in `server/api/helpers.ts` sets Node's `requestTimeout` to
`uploadMs` of the largest sealed file, about 23 minutes. Node's own five minutes refused a 10 MB file
on any line slower than about 280 kbit/s, on every try. Headers still get one minute.

Cost: a send on a dead connection shows "Not sent" only after a minute, and a photo after longer.
Any other request still uploading after a minute fails, although the server might have taken it.
A client that sends slowly on purpose holds a request for 23 minutes, not five; it could already open
a new one each time. Instead of: a limit for the upload route alone, which Node does not have.

### D-078: A page that opens alerts for the urgent messages it missed

Status: Accepted 2026-11-03 in #65.

`GET /api/bootstrap` lists each chat's newest urgent message from someone else that the user has
not read, sent in the last 3 days. The page treats each one like a message that has just arrived,
so the full-screen alert rings until Open chat or Dismiss. It alerts only when the signature checks
out, so the server cannot make a message urgent (D-016). Dismiss keeps the message's id in the
device's IndexedDB, and pages on that device do not alert for it again. Open chat marks the chat
read, which ends the alert on every device. This is an exception to D-049. The 3 days match how
long an urgent push waits for an offline device (K-21). A message nobody signed, such as an older
GitHub card, loses the mark as the page opens it, so it shows as a normal one (#744).

Cost: browsers hold sound until the first tap or key, so the alert at open is often silent. The
desktop app allows sound without a tap, and the page no longer asks for one with a banner. When
the push reached the device, its notification and the page's alert both show. Each other device
alerts once. Only a chat's newest unread urgent message alerts at open.

### D-079: An unread urgent message rings again every 15 seconds

Status: Accepted 2026-11-03 in #69. Changed in #340: no Supabase Cron job remains (D-171). Changed
in #744 and #755: only a message its sender signed as urgent rings. Changed in #824: each push
subscription has its own `Topic` (K-289).

The server sends an urgent message's push again every 15 seconds to each member who has not read the
chat and is not looking at the app, until they read it on any device or it is 3 days old. Each push
repeats the first; through Bark the phone rings for 30 seconds each time, as a critical alert
through silent mode (D-054). For an offline device a push service keeps only the newest push with
one `Topic`. That topic is a hash of the message's tag and the subscription's key (D-140), so a ring
replaces only that device's own earlier one. The service worker closes the last notification first,
because only Chromium sounds again for the same tag. Only a chat's newest unread urgent message
rings, and a page that is looking rings on its own (D-023). The server rings on its own timer, and a
scheduler may also call `GET /api/urgent/ring` with `CRON_SECRET` (D-171, R-019). Only a row of kind
`message` rings, and only when its signature fits the row and the sender's stored key (D-016,
D-019), since Bark cannot check one.

Cost: a phone rings every 15 seconds until opened, at night too. Silent mode and Do Not Disturb
mute a Web Push, and Bark rings through them only where critical alerts are allowed. A newest one
that fails the check also keeps the chat's older ones from ringing.

### D-080: A browser that has had an account cannot sign up for another

Status: Accepted 2026-11-03 in #71. D-306 adds a second cookie that names the account, sent only to `/api/auth`.

Each device makes one account, and the browser counts as the device. Signing up, in and out set the
`webchat_device` cookie: value `1`, 400 days (the browser maximum), restarted at each sign-in.
Sign-up refuses a browser that sends it, with "This device already has a WebChat account." Signing
in to another account on the same device still works.

Why: the owner wants one device, one account. A page cannot read a hardware id. An IP limit would
stop a class behind one campus address, which D-068 protects. A fingerprint would merge phones of
one model. A cookie without an id cannot tie a device to an account.

Cost: easy to get around: a private window, another browser or cleared site data allows one more
account. Signing in on a friend's phone or shared computer blocks that browser's sign-ups for 400
days. Testing two accounts needs two hosts, such as `alice.localhost` and `bob.localhost`.

### D-081: Docs live in a project, keyed by #general, with one editor per section

Status: Accepted 2026-11-04 in #73. Changed in #935 (K-458, K-461).

A project's docs (R-020) belong to its #general (D-024), whose key encrypts them (D-026, D-044). A
doc is a title and sections, as revisions sealed under the header `webchat/doc/v1`, which binds
chat, key id, author, doc and section, so a revision never passes as a message and cannot move. Its
content holds a section's place; a deleted section is a revision marked removed. One tab edits a
section at a time under a lock in `doc_locks`, kept by its check-ins and gone when it closes or 2
minutes after the last. A save needs the lock; one editing session replaces one revision. Another
tab of its person may take it over. A draft whose section changed since waits for its person. Doc
versions and held locks join the sync fingerprint (D-021). Why: no merge code or open connection
(D-004).

Cost: no two editors in a section; a tab that dies holds its lock up to 2 minutes; each save reloads
open copies. The server sees who edits which section and when, and could show an older revision as
newest (D-020). Docs are Markdown only, exported only as PDF through print.

### D-082: The project board is two docs whose sections are cards

Status: Accepted 2026-11-04 in #75, changed in #166 (R-041), #167 (R-040), #188 and #310: the lanes of #299 (D-158). Changed in #955: a card names its assignee (D-427).

A project's board (R-021) is two docs, Decisions and Roadmap, whose sections are cards, each with
its lock and history (D-081). A `board` field in the sealed title marks them, so the server cannot
tell a board from a doc, and the sidebar leaves them out of Docs. The first card added makes them. A
card's number, title and status come from its first two lines, `### D-3: Title` and `Status:
Accepted 2026-11-04.`, as in `docs/decisions.md`. The Roadmap shows the lanes Inbox, Ready, Running
and In review, with Done on request; the Decisions show Proposed and Accepted, with Superseded on
request (D-150). `addCard` marks a card's first revision `opened`, so the page knows who opened it.
"Copy as Markdown" gives a column in the layout of `docs/roadmap.md` or `docs/decisions.md`. Why: no
migration or key code.

Cost: a page from before the title lock (D-116) could take a number twice, which the board warns
about. Two tabs making a board doc at once make two: the board shows the oldest, the other is in
Docs. Status is wording, not a field, so an unknown status sorts with the open items.

### D-083: A work tool's palette and type

Status: Accepted 2026-11-04 in #77 (R-022), the first step of the rebrand. Changed in #252 for Astryx (D-129), which left in #388 (D-181). Changed in #254 to warm neutrals. Changed in #310: the icons follow the accent, and the chat's composer and bubbles have rounder corners (#295). Changed in #403: the frame's panes split by tone, not lines. Changed in #509 (K-94): a second corner token. Changed in #615: a warmer success green. Changed in #617 (D-249): other accents on the device. Changed to drop `theme-color`, so the device's own status bar shows. Changed in #938 (K-475): the light theme's grey, green and amber are darker, and each theme has its own colors for names, so each reaches 4.5 to 1.

One accent, orange unless Settings picks another (D-249), `#c2410c` light and `#f97a3d` dark, on warm neutrals: off-white with a hint of
yellow, and a warm near black. Success has its own green, `--ok`: a true green at the accent's
lightness, `#1a7339` light and `#5bbd74` dark, since a teal sat cold on the yellow neutrals. The sidebar sets `--panel`,
`--panel-2` and `--hover`. Panels are flat, a 1px line with no shadow; only dialogs, toasts and the
reaction tray cast one. Inside the app's frame, the sidebars and the pane meet without a line: the
sidebars are a shade darker than the pane, and in dark mode the frame is a step lighter than the
window. Every corner is `--radius` (6px) for controls and small surfaces, or `--radius-lg` (12px) for large
ones: lanes, cards, groups, menus, sheets and bubbles. Smaller steps use `calc` on the token. A
circle or a pill is `50%` or `999px`. Only the chat composer's own radii stay raw (28px, and 23px
and 20px in the agents' box), since the shape follows its height (#295). Messages and composer keep an 860px column unless Chat width widens it (D-249). Fonts are the system's. The
variables live in `client/src/styles/base.css`. Why: the old look said consumer messenger, and cool
gray and indigo read as a generic dashboard.

Cost: people and projects share one avatar shape. The page sets no `theme-color`, so the
device draws its own status bar. The app's icons follow D-251 instead.

### D-084: Messages are one feed, not bubbles

Status: Reverted on 2026-11-05: the owner prefers bubbles to a linear feed, so #78 was reverted and R-023 is dropped. Was: Proposed 2026-11-05 in #78, step 2 of the move to a Slack-like look (R-022 to R-026).

Messages would render in one column with an avatar gutter, with no colored own-message bubble. The
change was reverted, so messages stay in bubbles and no decision replaced it.

### D-085: An agent runtime is a member account, and its daemon a headless client

Status: Superseded by D-426 in #954. Accepted 2026-11-05 in #85, changed in #130 and #147. Changed in #310: the keyholder of D-151 holds the account. Changed in #352: the agent runs as its owner (D-166). Changed in #815: it saves its account whole.

A coding agent a student runs for a project (R-027) joins as an account of its own, made by pairing
with its owner (D-093). The agent, a headless client in `agent/` that runs as its owner in one
process (D-166), uses the page's `/api` routes and keeps its keys, login key, session cookie and
pins in `~/.webchat/laptop/account.json`. Each save writes a new file beside it and renames that
over it, so the file is always one whole save. It checks in with `POST /api/sync` every 15 seconds,
or every 60 after an idle hour (D-141), sends sealed messages and edits doc sections under the
section lock, using code from `client/src/chat.ts` and `shared/keyring.ts` (K-40). Why: rule 5 gives
keys only to members; the owner's keys would expose their direct messages.

Cost: one account per runtime. Private keys sit in a file in the clear, in a folder of mode 700
that any program of the owner's can read (Node has no key store). Two agents must not share an
account file. On Windows a save waits up to 10 seconds for a program that has the file open. The
agent never makes keys; after a removal (D-044) it waits for a member's browser. The busy columns of
migrations 14 and 18 are unused.

### D-086: A run is a request message and the reports that name it

Status: Superseded by D-426 in #954. Accepted 2026-11-05 in #86, changed in #122 and #130.

Handing a card to an agent (R-027) sends an ordinary message of kind "message" into the owner's
direct chat with the agent. Its sealed content carries a `run` field: the card's id and title, its
doc and section, the agent's account and the brief's hash. It names the card, not its text: the
agent reads the card from the board when it claims, with its member key. It runs several cards at
once, each once (D-099), and D-089 says whose. It answers with messages whose `run` field names the
request's message id and says claimed, done, failed, fixing, review or ended, with a note, a branch
and a pull request if any; the text says the same. A page folds reports into the request's card and
shows the latest, only from the agent the request names. Why: the signature proves who asked
(D-016), and separate report messages stay immutable and signed by their author.

Cost: each report is an unread message that alerts, so keep them sparse. The request's id is the
server's, so a changed server could attach a report to another request, but could forge neither.

### D-088: A deleted account leaves every chat and keeps its row

Status: Accepted 2026-11-05 in #94 (R-028). Changed in #735 (K-142), #757 (K-179) and #795 (K-196): a request it overtakes gains nothing. Changed in #804 (K-233): it revokes the token it removed. Changed in #818 (K-202): its upload counts go. Changed in #822 (K-281): its agents' tokens are revoked too. Corrected in #741: it keeps its public keys.

`DELETE /api/auth/account` deletes the signed-in account, as if it left every group and channel
(D-044, D-045): its member rows and wrapped keys go, and each chat needs a new key. It refuses, with
`owner`, while the person owns a project or group with others in it. Direct chats and chats with
nobody else go, with sessions, upload counts and push, Bark and GitHub links. The `users` row stays,
with `deleted_at` set, the display name "Deleted account", the username `deleted-<id>`, an empty
password hash and no key backup. Its public keys stay, so members still open what it wrapped and
check what it signed. A deleted id is "Person not found" when keying a chat. The answer clears the
session and device cookies (D-080). A late sign-in can add a session, which signs nobody in. A new
chat, team, member, agent, GitHub row, push address, Bark link, doc lock, upload or check-in locks
its people's rows first, as the deletion does, so none outlives them. GitHub is asked to revoke each
token that the deletion's own `DELETE` returns, its agents' too, or that a refused sign-in brought
(D-033). Why: messages and docs point at the row. Sign-up refuses a hyphen, so nobody takes its
name.

Cost: a direct chat is deleted for the other person too. Deleting and signing up again on the same
device sidesteps D-080; the invite code still gates it.

### D-089: An agent runs the cards its owner hands it

Status: Superseded by D-426 in #954. Accepted 2026-11-05 in #95 (K-42, K-45). Changed in #310: the run's status is the card's status line (D-100), and the agent's own login runs it (D-092). Changed in #351: its owner's mention in a group or a channel is a prompt too (D-169). Changed in #353: a teammate's mention gets a talk-only turn with no tools, never a run (D-169).

An agent account belongs to the owner who approved its pairing (D-093, since #100). The server keeps
the owner on the account, and the sync fingerprint (D-021) carries it. A card's play button lists
only the viewer's own agents, and none while someone holds the card's lock. The agent keeps the
owner's id and pins the keys the pairing proved. It runs a request only when the owner sent it,
proved by signature against the pins. The owner's page signs the send time into `run`; the daemon
refuses a time over 10 minutes from its own clock, or none. Others' requests fail with a report. The
brief holds the card as on the board and every decision. The card's status line is the run's
status (D-100). Why: a username allow list trusts the server (K-42, K-45).

Cost: the owner vouches for card and decisions by clicking; a teammate's text runs with the agent's
GitHub login. The `agent` column of migration 13 is unused. A teammate's agent was R-029, which was dropped.

### D-090: Documents say the current state, and none repeats what a check says

Status: Accepted 2026-11-05 in #97. Changed in #463: D-203 fixes the status words and adds `Instead of:`. Changed in #465 (K-93): every entry was cut to the 12 lines, and the entry says how they count.

AGENTS.md holds only what no check catches. A constraint of an area is a type, a test or a row of
`test/boundaries.test.ts`, whose failure says what to do instead. No rule file repeats it: in a
blinded trial on 2026-12-27, 134 KB of them, a skill and a long AGENTS.md scored no better than 2 KB
on two tasks, three runs each. The trial could not judge the skill (D-395), so it stays. A line
comes back when such a trial shows that it helps, or, in AGENTS.md, when a mistake costs much, shows
late and no check can catch it. A decision entry states the decision as it stands, why, and the
cost, in at most 12 lines, the status line among them and blank lines not; a change rewrites the
entry and git keeps the history. A finished roadmap item becomes one row in the Done table and its
entry goes. Why: text that nothing runs goes stale unseen, and each file read lengthens the turn.

Cost: how a decision changed is in git history, not in the entry. The trial finds only large effects,
and covered no desktop, bot or release work.

### D-091: The rules that a test can state have one

Status: Accepted 2026-11-05 in #98. Rules 2, 4 and 5 added in #495 (K-115).

Breaking a rule that a test can state fails `npm test`. `test/rules.test.ts` keeps one SHA-256 per
entry of `MIGRATIONS`, so an edit, a reorder or a removal fails and a new migration appends the line
the failure prints. It fails on `req.query` outside a comment under `server/`, and on a
`MessageMeta` or `DocMeta` field a sealed envelope does not sign. `test/rings.test.ts` fails a
stream frame other than `ring`. `test/chat.test.ts` fails when a bootstrap changed after a test and
its stamp did not, on a key copy for one person too many or too few, on a message before a removal's
new key, and on a push payload over 3,000 bytes or with content. `test/github.test.ts` fails any
`/api/github` answer with a token. That the server never sees what users write needs judgment, so it
stays prose. Why: a rule in prose depends on a reader (D-090). Entries name eight rules by number: 1
the server never sees what users write, 2 signed fields, 3 migrations only grow, 4 the stream has no
content, 5 a chat key goes to exactly the members, 6 the URL API reads queries, 7 the push payload,
8 the GitHub token stays on the server.

Cost: these test cases, not every future change. The stamp check sees only what the chat tests
write, and misses a change undone within one test. The hash skips comments and spacing, so a change
hidden in a comment the SQL later reads would pass; none does. An alias such as `const r = req;
r.query` passes the text check. The token check sees only the routes the tests call.

### D-092: The agent pushes each run's branch and opens its draft

Status: Superseded by D-426 in #954. Accepted 2026-11-05 in #100, proposed in #99, as an agent that runs inside Claude Code. Its runs moved to a background harness in #117, one process serves every folder since #131 (D-094), and the plugin stopped hosting in #209. Changed in #168 (R-042), #177 and #209 (R-058). Changed in #352: with its owner's own GitHub login (D-167). Changed in #478: its worktrees moved out of the owner's folder (K-113). Changed in #632: a restack pushes a merge commit no bundle carried (D-256). Changed in #906: a chat's branch too, on its owner's press (D-409).

The agent's `agent/plugin.ts` is the part that pushes: it keeps the agent's keys, works with its
owner's own `gh` login (D-167), checks requests as D-089 says, has the runner add a worktree under
`worktrees` in the agent's home, never inside the owner's folder, where Claude Code would load that
folder's `CLAUDE.md` too, from whatever branch it is on (K-113), and pushes only that run's `agent/*` branch, from a
bundle it accepted or as a restack's merge (D-256), never forced and with git hooks off. Its draft opens on an empty claim commit
before any code, and closes, keeping the branch, when the run fails (D-118). The model works in a
harness the runner starts, in the owner's own setup (D-165). A draft gets three rounds of fixes for
failed CI and conflicts, each a turn of the run's session, and a round for each review its owner
lets through (D-105). Why: one program for every laptop. A chat's own branch is pushed the same way,
when its owner presses for it (D-409).

Cost: a teammate's card runs with the owner's GitHub login, whatever that login reaches, and a
harness could push with it too; the owner reviews the draft. A Claude Code plugin no longer hosts
the agent: its last release only runs `webchat-agent`.

### D-093: An agent pairs through a one-time code, and runs only in the repository its owner signed

Status: Superseded by D-426 in #954. Accepted 2026-11-05 in #100. The code carries the address since #101 (R-031), changed in #131. Changed in #310: the keyholder checks in (D-094). Changed in #575: a pairing may name the account it replaces. Changed in #936: a claim holds its card only while its pull request is open, whoever's workflow runs (K-466).

The owner's page shows 128 random bits as a code, after its own address as `<address>#<code>`, so
the agent needs no address setting and a browser never sends the code. The agent sends new keys and
a random login key with an HMAC of the keys under the code, filed under the code's SHA-256. The page
checks the HMAC; on approval the server makes the owner's agent account, with no key backup. The
approval carries an HMAC of the owner's id and keys and the agent's keys, which the agent checks and
pins. A pairing works once and lapses after 10 minutes. It may carry the id of the account its
machine had before, sealed under its own key from the code as the picks are (D-152): the server
learns only that one is named. The keyholder's check-ins name the GitHub repositories its laptop
has folders for (D-094); the page signs the one its menu showed into the request, and the agent
runs it only in that repository's folder (D-101, D-108). In the desktop app the page hands the code
to the app's agent through its bridge; the owner still approves (D-168).

Cost: the server sees which repositories an agent's laptop has folders for (D-101). Deleting an
account deletes its agents. A new code makes a new account, and the old one stays, asleep.

### D-094: One agent process serves every folder on its laptop

Status: Superseded by D-426 in #954. Accepted 2026-11-05 in #104, rewritten in #131 (R-036), changed in #132 and #209 (R-058). The doorbell went in #117 (D-097).

The keyholder starts with no folder, and serves every folder the owner connected or had cloned
(D-101, D-108); a second process on the same data folder waits for the lock and takes over when the
first ends. It keeps one copy of the account, the harnesses' settings it sends, the watched pull
requests and the conversations in `laptop/` of its data folder, and a mark per repository under
`repos/`. One check-in names every repository with a folder, which `agent_repos` keeps with its last
check-in, and the level of what the laptop can do, which the agent's own row keeps (migration 20); a
folder it no longer names leaves at once (#132). A request for a repository with no folder waits for
its owner to have it cloned. Why: a student with three projects should need one agent.

Cost: the server learns that the agent is online while the keyholder runs and the runner is
connected, and the names of its folders, never a path. The `agent_repo` column of migration 17 is
unused. A repository unseen for 30 days leaves the menu.

### D-096: The owner deletes a channel, but never #general

Status: Accepted 2026-11-05 in #110 (R-034).

A project's owner deletes a channel for everyone from the "⋮" at the end of its row, as with a doc.
Its messages and keys go with it, as when a group is deleted (D-039). #general
stays: its key opens the docs and the board (D-081), and pages take the project's oldest channel
for it. The server deletes under the project's lock, so a change that must bring every channel's
key (D-025, D-044) sees the channel or answers `409 stale_project`. Other pages drop it at their
next check-in, with a note if it was open, and nobody gets a push (D-039). Why: teams make channels
for short tasks, and only deleting the whole project took one away.

Cost: a deleted channel cannot come back. Whoever made a channel cannot delete it unless they own
the project.

### D-097: An agent works in conversations with its owner, each run by a harness the runner starts

Status: Superseded by D-426 in #954. Partly superseded by D-165 in #346: every turn runs in the owner's own setup, and the restricted run below holds only while `SANDBOX.on`. Accepted 2026-11-06 in #117, proposed in #112 (R-035). Its spike in #114 checked it on Claude Code 2.1.318. Card runs moved to it in #117. Changed in #165 (R-039), #209 (R-058) and #310 (own setup, D-157).

The owner talks with an agent in the Agents pane. A prompt is an encrypted message whose signed
field names the repository and, for a card, a hash of the brief the owner saw. Claude Code runs as
`claude -p --restricted`: only managed settings, a file the runner rewrites each turn, and what the
owner chose of their CLAUDE.md and skills (D-115). That file requires the sandbox, blocks reads
outside the working directories, lets the shell reach only the npm registry (D-122) and denies each
credential variable by name. The owner's own setup runs without `--restricted` and that file
(D-157), and since D-165 every turn does. A card's conversation works in a worktree and opens a
draft; a prompt may only answer.

Why: a plain `-p` run loads the repository's hooks, and the owner can prompt from a phone.

Cost: nobody watches live; a turn waits up to 15 seconds for a check-in. A page a harness reads
could make it leak code. A setting Claude Code stops accepting drops the sandbox silently.

### D-099: An agent refuses a second request for the card it runs

Status: Superseded by D-426 in #954. Accepted 2026-11-05 in #115 (K-51), changed in #130 (R-037). Changed in #310: runs use the linked harnesses and the agent's own login.

An agent runs several cards at once, each in its own worktree and harness session (D-092, D-119),
and each card once. A request from its owner for the card it is running fails at once with "K-1 is
already running.", and nothing starts. A request for another card runs beside it. A round of fixes
waits while its card runs. The check follows the owner and send-time checks. A card is the board's
doc and section, since two projects can each have a K-1. A run that ended no longer counts, so the
owner runs the card again at once. Why: two tabs or two devices can each send before they sync, the
server cannot read which card a request names (D-014), so the agent catches the copy; and students
hand an agent several cards and expect them all to start.

Cost: five cards are five harness sessions on one laptop and five drafts pushed with the agent's
GitHub login. A copy that reaches the agent after the first run ended runs as a request of its own.
A request in the same check-in as a cancel is refused, as the cancelled run still runs.

### D-100: A card shows its latest run, and its status line follows the run

Status: Superseded by D-426 in #954. Accepted 2026-11-05 in #116 (K-52), changed in #122, #143, #168, #188 and #190.

The board folds the user's run messages, in their chats with their agents, into each roadmap card.
While a run may still go, play is disabled. A request no agent answers in 30 minutes stops blocking.
Teammates see no run messages, so any open page of the requester's sets the status line: `Running:
Ann's agent` once the agent claims, `Waiting for a decision` while it waits, `In review: repo#PR`
when done, `Done in repo#PR` or `Fixed in repo#PR` once merged, and back to what it was when the run
fails or the card no longer holds, once per report, under the card's lock. A waiting card shows in
the warning color and names its owner, whom the page that moved it messages directly. The brief
refuses a card whose status shows another run: someone else's `Running:`, `In review` or `Waiting
for a decision`; its hash covers the status line. Why: the server cannot drop copies of an encrypted
request, and done means a draft. Cost: the status changes only while a page of the requester's is
open. Two tabs can still each send one request before they sync (D-099).

### D-101: A folder takes part once its owner connects it or has it cloned

Status: Superseded by D-426 in #954. Accepted 2026-11-06 in #117 (R-035), changed in #120, #131 (R-036), #132 and #209 (R-058). It replaces D-098, and with D-097 it replaces D-095. Changed in #392: any other folder joins as a workspace (D-185). Changed for R-082: the desktop app's own folder window connects at once (D-177).

The agent works in a folder only while `repos/<owner>__<name>/connected` in the keyholder's data folder
names it and it is a checkout of that repository, which the runner confirms. The owner's click on **Clone
it** writes the mark for a clone (D-108). Their signed approval of `webchat-agent connect` writes it for a
checkout they have (D-153). The mark lives where no harness can write, and
the command only files a request, so a repository's files and a model cannot connect themselves. Forget in
the pane removes the mark, never the files (R-038). Why: the server should learn only the repositories the
owner chose, and a student should not need more than a click and one command.

Cost: a connected checkout that moves needs connecting again. The keyholder reads the marks every 15
seconds. A repository whose folder is gone stays in the play menu, asleep, for 30 days (D-094).

### D-102: A conversation is a prompt and the messages that name it

Status: Superseded by D-426 in #954. Accepted 2026-11-06 in #119 (R-035), changed in #131, #132 and #160. Changed in #310: harness sessions, hand overs (D-156) and own setup (D-157). Changed in #351: mentions (D-169). Changed in #353: a teammate's mention is no conversation (D-169). Changed in #475: own setup fetches its origin ref (D-207). Changed in #697: a first turn that ends early keeps its session. Changed in #889: replies queue while a turn runs, and Stop drops them. Changed in #895: a chat may work in a worktree of its own (D-401). Changed in #906: its owner may publish that worktree's branch (D-409). Changed in #909: the agent starts a chat itself for a scheduled task (D-410). Changed in #910: the running turn may take a queued reply (D-408). Changed in #913: a reply may wait for a limit's reset, and keeps its chat from ending (D-421). Changed in #907: a chat may start as a copy of another (D-420). Changed in #936: `conversations.json` keeps an answer until the server has it (K-465).

The owner talks with their agent in the direct chat, or by a mention elsewhere, where only prompts
count (D-169). A prompt's sealed `prompt` names the project and one of its repositories, if it links
any; replies, cancels, answers and failures name its signed client id. The agent heeds only its
owner's, signed within 10 minutes, once each (D-089, K-47), and starts a chat only for a task they
scheduled (D-410). Each chat is one session of its harness (D-119). Own setup runs it in the owner's
own folder (D-207), or in a worktree of it if the prompt asks (D-401). A restricted one gets a
scratch copy (D-094), never a worktree, whose `.git` it would share; without a folder, an empty one
(D-103). Only a chat's own branch is pushed, on a signed `publish` (D-409). A reply resumes the
session until a hand over (D-156), or repeats the first brief if no answer came. Replies during a
turn queue (`LIMITS.queuedReplies`); Stop and restarts drop them. 24 idle hours end a chat where no
reply waits for a limit (D-421). Why: the owner asks from a phone. Cost: an answer waits up to 15 s.

### D-103: The owner asks their agents in a Coding agents pane, by project

Status: Superseded by D-426 in #954. Accepted 2026-11-06 in #120 (R-035), rewritten in #132 (R-038) and #155, changed in #307 to allow a chat outside every project, and to allow one with no folder. Changed in #310: an older agent, not plugin. Changed in #392: workspaces join No project (D-185).

A Coding agents row tops Chats and carries the unread counts of the agent chats, which leave the
list; agents connect in its pane. The pane lists the user's projects, each with its linked
repositories (D-050) and the agent's state on each: ready, no copy yet or asleep. The Ask box asks
in one project and one of its repositories, or its board alone when it links none, and signs both
into the prompt. It also asks in No project, the default when the agent is in none of them, naming a
connected folder or none, so the brief holds no board; only an agent whose level names
`AGENT_LEVEL.anywhere` gets such a prompt, and only one that names `AGENT_LEVEL.answers` gets any,
and an older one the steps to update. Why: students think in projects, and the agent's worth is
knowing its board, decisions and code; some questions are about a folder alone, or no code.

Cost: a pane load fetches every project's linked repositories. The level costs a migration. Messages
in an agent chat without a `prompt` field no longer show. No project drafts no cards.

### D-104: An agent drafts cards, and its owner's page adds them

Status: Superseded by D-426 in #954. Accepted 2026-11-06 in #121 (R-035), changed in #166 (R-041) and #168 (R-042). Changed in #918: a change may close, drop or reopen a card (K-418).

When its owner asks, an agent's answer may carry drafts: a new decision, idea or issue, or a change to
one, named by its doc and section with the hash of the text the agent saw, and checked first (D-116).
A change may close, drop or reopen a card. Any other status follows a check or a run, and the page
refuses a close that the board would not count (D-147, D-148). A card run's reports carry them too:
the card's new status when it no longer holds, the decision it waits for, and what its work asks of
the board (D-118). The brief holds only the board the owner's page named in the signed prompt, fenced
as teammates' text. A reply also shows the cards and decisions that changed since. Nothing reaches the
board until the owner presses the draft's button. Their page then writes it as them: a new card with
the next free number of its kind, or the change, under the card's lock, only while it has the text the
agent saw; otherwise it says who changed it. A note outside `prompt` tells the owner's other devices.
Why: the agent needs no write access to the board, and nothing lands unseen.

Cost: each turn reads the board. An agent in two projects that share a card id cannot change it.

### D-105: A card runs from a brief its owner saw and signed

Status: Superseded by D-426 in #954. Accepted 2026-11-06 in #122 (R-035), changed in #168 (R-042). Changed in #310: every linked harness that takes cards runs them. Changed in #352: on the owner's own login, and every review waits for their go (D-167). Changed in #580: the brief opens on the card as the board shows it, and Source shows it raw.

A card's play button opens its brief: the card and the decisions the team holds, not the superseded
ones, each teammate's passage marked, and a line that it runs on the owner's GitHub login (D-167).
It shows the card as the board does, with link addresses and the Checked, review and Session lines;
Source shows it raw. Start signs the raw text's hash and the card's status; the agent refuses a
missing or changed hash. The agent names `AGENT_LEVEL.cards` only while its `gh` login works and a
linked harness takes cards (D-119, D-152). Every review on the agent's pull request, the owner's own
too, waits for the owner's go, which names the review's report; only the text that report showed
runs. CI and conflicts start a round on their own. A go also resumes a run that waits for a decision
(D-118). Why: teammates' text runs on the owner's login, so they read it first, and with one login
their reviews and the harness's notes look alike. Cost: a card edited after the brief starts again,
the owner's review costs a click, and text the renderer shows wrongly stays unseen until Source.

### D-106: Parallel pull requests never append at the same spot

Status: Partly superseded by D-163 in #412: roadmap entries are edited in `docs/roadmap.md` again. Accepted 2026-11-06 in #124, changed in #167 (R-040).

Each migration is its own numbered file under `server/migrations/`, read in order by
`server/db/schema.ts`, which fails on a gap or a repeated number. A branch stacked on another runs `scripts/restack.sh <parent>` when the
parent lands, which rebases only its own commits onto main. Why: of 120 merged pull requests, 37 had
a textual conflict, 33 in `docs/roadmap.md`, where each inserted its entry at the same spot. Stacked
R-035 steps that merged main conflicted in up to 13 files each; rebased, 4 of 5 did not.

Cost: `npm run build` copies the `.sql` files to `dist/`. Restack needs the
squash-merged parent's last commit; the script says so when it is not known.

### D-107: An item is checked against main and the decisions before it is claimed

Status: Accepted 2026-11-06 in #126.

Before a session claims a roadmap item it checks that the item still holds: its status is not
Done, Fixed or Dropped and it has no Done row; main does not already have the change; no decision
made since the entry settles or forbids it; no other entry or open pull request covers the same
change; and nothing it depends on was dropped. `scripts/claim.sh` refuses the cases it can see,
prints every decision and entry that names the item, and takes the rest of the check as a line
(`-c`) that it writes into the draft. An item that no longer holds gets a small pull request that
sets its status in place, with the reason, instead of a claim.

Why: #125 found R-022, K-52 and R-027 still "In progress" days after reaching main, and R-010 built
on the dropped R-001. A session picking one would rebuild main's work or build on a dropped plan.

Cost: the overlap check is judgment, so the script can only demand that it is written down. A
claim takes one more line and one more read of the decisions.

### D-108: The agent clones only on its owner's click, and only a linked repository

Status: Superseded by D-426 in #954. Accepted 2026-11-06 in #131 (R-036). Changed in #209 (R-058), by the pull request that added **Choose where…** and **Use my folder…**, and in #736 (K-143).

A run or question naming a repository the laptop has no folder for is refused, and the pane shows
**Clone it**. The click sends a sealed request naming the repository, signed like a prompt (D-102).
The keyholder, never a harness, fetches it with the agent's own `gh` login. The runner then makes
the folder, never taking or deleting one already there, in `~/WebChat/<owner>/<name>`, or with
**Choose where…** inside a folder the owner picks there, so no message names a path. With **Use my
folder…** the owner picks a checkout instead, used only when its origin is that repository. It marks
the folder (D-101), and the waiting run or turn goes on, within 30 minutes. It clones only for its
owner, in their chat, signed within 10 minutes, once (D-089), only a repository a project of both
links (D-050), and only into that root or picked folder. Why: a student starts from WebChat with no
terminal, and the owner's account never fetches from GitHub. Cost: a clone takes disk twice, and
minutes. A changed server, which answers what a project links, could offer another repository the
agent's login reaches.

### D-109: Replies and reactions check the message at their id

Status: Accepted 2026-11-07 in #144, for K-44.

The server picks message ids, and no signature covers them (D-016). So a quote shows the message
that now has its id only when that message's sender and text match the signed quote. Otherwise it
shows the signed quote and does not jump. A reaction also signs its target's sender, 0 for a card
from GitHub, and client id, which the target's header signs. The page shows it only on a message
with that sender and client id. Reactions from before this name neither and show as before.

Cost: a reaction on a message whose id the server swapped disappears instead of moving to the
right message. Old reactions stay open to the swap.

### D-110: An agent pins the keys its owner checked

Status: Superseded by D-426 in #954. Accepted 2026-11-07 in #145 (K-57).

When the owner checks a person's security code, their page sends each of their agents a sealed
`trust` message in their direct chat. It names the person and the fingerprint, with a signed send
time. The agent pins it only when the owner sent it there, only when it is the fingerprint the
server shows now, and only when it is newer than the last check it pinned for that person. Why: the
agent then opens what the page opens, so a card's brief hashes the same on both (D-018, D-105).

Cost: a check of any age counts, unlike a run (D-089), since Claude Code may have been closed. A
server that withheld a newer check could play an older one again, along with the keys it named.
The owner verified those keys once.

### D-111: A chat key's copies name their chat

Status: Accepted 2026-11-07 in #150. Fixes K-43.

The pair key that wraps each copy of a chat key names the chat id in its HKDF info
(`webchat/chat-key/v2`). So the server cannot hand out a copy made for one chat as another chat's
key. A new chat's first key needs the id before the chat exists. The page reserves one with
`POST /conversations/ids`, and the chat is created with that id. Only the person an id was
reserved for can use it, and only once. A channel's id must be above #general's, which pages tell
by the lowest id (D-353). A copy that fails as v2 is tried as v1, so copies made before still open.

Cost: making a chat takes one more request. A copy made before this change names no chat, so the
server can still move it to another chat between the same two people, where it opens messages but
never seals (D-112). An unused id stays until the first sign-in an hour after it was reserved.

### D-112: A key whose copy names no chat never seals

Status: Accepted 2026-11-07 in #152, changed in #778. Fixes K-65.

`openChatKeyBytes` says whether a copy named its chat (D-111). `Keyring.sealingKey` refuses a key
whose copy did not, for the page and the agent, and `shareChatKey` will not wrap it for newcomers.
Such a key still opens messages and goes inside a new key's link. A direct chat's next send makes a
new key for exactly the members, with the old one linked inside, through `PUT /conversations/:id/key`
as after a leave (D-044). In a group or a channel a member's click makes it (D-285). The server
cannot tell such a key, so any member may now replace a key without `needs_new_key`, under the same
lock and checks.

Cost: each old chat needs a new key before its next message. The agent never makes keys (D-085), so
it cannot send in an old chat until a member's page made one. Any member can replace a chat's key. A
stored key whose copy no longer opens, because its wrapper's keys changed, no longer seals (D-018).
A key the server moved in from another chat lands in this chat's links, so its members hold it.

### D-113: The owner puts the agent to sleep, and only a command on the laptop wakes it

Status: Superseded by D-426 in #954. Accepted 2026-11-07 in #153 (K-66). Changed in #209 (R-058). Changed in #399 (K-100): the pane no longer offers Put to sleep.

A file `asleep` in the keyholder's data folder is the one switch. `webchat-agent sleep` writes it over
the keyholder's socket. A sealed `sleep` message, which older pages send, writes it too; it counts only
from the owner, in their direct chat, signed within 10 minutes, once (D-089). The keyholder then
starts nothing new, finishes what runs, stops checking in and frees `watch.lock`. Only `webchat-agent
wake` removes it. Both commands carry no authority: any process that runs as the owner can send them,
and the worst it does is stop or start the agent. Why: closing every session was the only off switch.

The pane dropped its button in #399: the agent runs only what its owner hands it, and the one thing
that runs unasked, a teammate's mention, has its own switch, Answer teammates (D-169).

Cost: a sleeping agent hears nothing, so the page cannot wake it. Waking needs the laptop, and a program
of the owner's can wake it too.

### D-114: Only a person owns a project or group

Status: Superseded by D-426 in #954. Accepted 2026-11-07 in #154 (K-67).

The members dialog offers "Make owner" only for people, and the server answers `400 agent_owner`
to a handover to an agent. Why: an owner removes people, hands over and deletes (D-045). An agent
makes no keys, so it cannot remove anyone (D-085, D-044), and it never opens the page, so it cannot
hand the project back. A project it owned would also block removing the agent and its owner's
account deletion (D-093).

Cost: a project whose only other member is an agent can never be handed over, so its owner
deletes it instead of leaving.

### D-115: The owner chooses each harness, and what its runs load of their setup

Status: Superseded by D-426 in #954. Accepted 2026-11-07 in #165 (R-039), changed in #176. Changed in #310: the `own` knob (D-157). Changed in #346 (D-165): every turn runs in own setup, which loads the owner's files itself, so Claude Code declares `claudeMd`, `skills` and `noAttribution` only while `SANDBOX.on`, and Settings hides them.

**Settings** under **Coding agents** asks the agent, sealed in the owner's direct chat, for one row
per harness on its laptop: version, signed in, cards or why not, the files it reads and the knobs
its adapter declares. A knob is declared only when the adapter honors it with no code outside the
sandbox and no change of permission or sandbox mode: model, caps, instructions, skills and
attribution pass; permission mode, plugins, hooks and MCP servers never do, but through `own`, which
runs a member's session in their own setup (D-157). The owner's `setup`, heeded only from them,
there, within 10 minutes, once (D-089), names the harnesses turned off and one choice of knobs.
Level bit 4 heeds `setup`. Why: runs ignored the owner's conventions (#159), and other harnesses are
coming.

Cost: a teammate's card can steer a run through the owner's skills. Skills and instructions go to
the harness's vendor each turn. One choice of knobs serves every harness until one needs its own.

### D-116: The agent checks a new card, and the board numbers it under a lock

Status: Partly superseded by D-426 in #954: no agent checks a card, but the board still numbers it under a lock. Accepted 2026-11-07 in #166 (R-041). Changed in #372: the Checked line's form and when it holds are D-175. Changed in #375: a turn reads the board by its index (D-176). Changed in #424: a check blocks a card it did not clear (D-194).

Every conversation turn reads the index of the decisions the team holds (D-176), and with a repository, its open pull
requests, which the agent lists with the owner's `gh`. Before it drafts, the agent checks the draft
against the cards, the decisions, the code and those pull requests. A draft may be a decision, and
carries `checked`, one line on what it read, and `related`: the ids the brief held that it repeats
or goes against. The pane lists them, conflicts as warnings, and blocks nothing. An added draft's
card gets a `Checked:` line; an open card without one that holds shows as Unchecked (D-175), and Check again
asks the clicker's agent. A page numbers a new card under the lock of its column doc's title: lock,
read, save, unlock. Why: a card repeated or contradicted the board, unseen until it ran (#159).

Cost: every turn carries all held decisions. The check is the model's judgment, and an edited card
keeps its mark until checked again. Two pages adding a card wait for each other.

### D-117: The board is the source, and a linked repository keeps a copy

Status: Superseded by D-191. Accepted 2026-11-07 in #167 (R-040), changed in #188 and #189. D-163 keeps this repository's files by hand.

The project's owner links its board to one of its repositories, sealed in the Roadmap's title. Their
page first imports the repository's entries from their agent, with their own numbers; a board card
whose number one takes moves to the next free one. From then on the agent keeps `docs/roadmap.md`
and `docs/decisions.md` as copies, rendered as Copy as Markdown is. After 10 quiet minutes it
commits them to `agent/board`, in one draft, never forced. A proposal file on main reaches the owner
as a draft, and `Claims K-12` in an open pull request sets K-12 `Running: repo#N`. A claim waits for
an owner's Ready; a proposal closes another's card only as `Done in #N`. CI fails a hand edit of a
copy. Why: the board and the repository drifted apart, and their numbers clashed (#159).

Cost: card text is plain text in the repository; main lags the board until the owner merges; nothing
syncs while the laptop sleeps; a session that needs a decision number waits for the owner.

### D-118: A card run follows the repository's workflow

Status: Superseded by D-426 in #954. Accepted 2026-11-07 in #168 (R-042), changed in #171 and #178. Changed in #310: the agent runs it, not the plugin. Changed in #708: a wrong form is reminded (K-166). Changed in #940: GitHub hears no error (K-481).

The agent refuses a card that an open pull request claims, as `scripts/claim.sh` does. The first
turn checks, changing nothing, that the card still holds (D-107). If not, it ends `stale`, pushes
nothing, and the pane offers Done or Dropped with the reason, as a change the owner adds (D-104).
Otherwise an empty commit and a draft with the check in its body claim the card before any code. A
decision nobody foresaw ends a turn as `decision` with its draft: the card shows `Waiting for a
decision`, a reminder comes after a day, and the owner's go resumes the session; after 7 days the
run fails. A turn that ends with no usable form is told what is missing, in the same session, at most
twice, an ACP agent's own reminders counted. After that a check fails and a later turn pauses the run
(D-136). A run whose agent gives up closes its draft and keeps the branch. Its error goes to the owner
alone, since it can hold the paths of their machine. The answer names the
Proposed decisions the work makes true. On merge the page sets the card Done or Fixed and those
decisions Accepted; on a close without a merge the card gets its earlier status back (#159).

Cost: a failed run leaves a closed draft. A run paused or stopped
(D-136) holds its card and worktree up to 7 days. Tests fail only in CI.

### D-119: The owner names the harness in each request

Status: Superseded by D-426 in #954. Accepted 2026-11-09 in #179. Changed in #310 to the linked harnesses of D-152 and the hand over of D-156, as main has them; this takes the place of D-144's text.

An agent runs the harnesses its owner linked (D-152), unless turned off in Agent settings (D-115).
The owner names one, signed, in each card run and prompt: a picker in the card's brief (D-105) and
the Ask box. It lists the harnesses of the agent's sealed setup answer and greys one that cannot do
what is asked. It preselects this browser's last pick, else the first that can; no default is
stored. A session keeps its harness until its owner hands it over (D-156); a card run never moves. A
request that names none, such as Check again (D-116), runs on the first linked harness. A request
naming a harness that is missing, not linked or turned off fails with the reason. The name travels
sealed, and the check-in's level names no harness. Why: a team on another harness could not run an
agent (R-043), and a pick per request keeps the server out of it.

Cost: a page that never opened Settings asks each agent for its setup once per load. A reply after
the owner turns the session's harness off fails instead of moving on.

### D-120: A harness's questions go to the owner in WebChat, and each harness is one process per session

Status: Superseded by D-426 in #954. Accepted 2026-11-13 in #204. Changed in #937: the page shows each open question, the oldest first (K-470). Changed in #941: the card names marks that draw nothing or turn the text around, as D-364 does (K-501).

Where the owner's page can show a question (a signed `asks` flag, an `AGENT_LEVEL.asks` bit), a
harness that asks before an action asks the owner: Allow, Allow for this run or Deny, once, within 10
minutes of the signing. A question left 7 days ends the run; the 2-hour silence timer stands still
meanwhile. The rulebook only refuses or asks, but for a command a sandbox holds (D-121). "For this run" covers exactly the same action, in
memory: no rule outlives a run. At most 3 questions are open and 25 asked for a run. Without the
flag the harness refuses what it would ask, as before. Claude Code is one stream-json process per
session, asking through its prompt tool; Codex is one `app-server` per session, answering accept or
decline; both end 10 minutes after a turn. Cost: idle processes for watched drafts, and Codex's
`.rules` files keep applying, which app-server cannot turn off.

### D-121: Each harness's sandbox enforces WebChat's rules, and the owner approves from WebChat

Status: Superseded by D-426 in #954. Partly superseded by D-165 in #346: the rulebook holds only while `SANDBOX.on`, since every turn runs in the owner's own setup. Accepted 2026-11-13 in #209, proposed 2026-11-12 in #193. Changed in #310: the run's browser (D-122) and own setup (D-157) are exceptions, as main has them. Changed in #861: a settings file that does not parse is a warning, not a crash.

A harness no longer proves its shell cannot read the secrets: the locked room keeps them away
(D-151). Each adapter hands its harness the rulebook: sandbox required, no reads outside the working
folders, network for packages only, no MCP servers but WebChat's approval endpoint and, on macOS,
the run's browser (D-122). The owner's own setup gets none of this (D-157); a card run always does.
The owner answers its questions from WebChat, signed (D-120). `sandboxProblem` is a warning. It
replaces D-145 and drops D-143. A command needs no owner when its adapter's `sandboxed()` says the
shell cannot leave the sandbox. Claude's adapter says so only while `sandboxProblem` finds nothing.
It also names a managed `allowUnsandboxedCommands` or `excludedCommands`, and a settings file that
does not parse, since nobody can tell what that one asks for. Codex and ACP keep asking; an ACP
agent (D-135) gets the rulebook only in permission answers.

Cost: a harness whose sandbox reads the owner's files can let a teammate's text reach them (README).
Approvals cover only what a harness asks about.

### D-122: The runner starts a run's dev server in a sandbox it owns, and a browser reaches only that

Status: Superseded by D-426 in #954. Accepted 2026-11-14 in #235. Changed in #346: the lab holds only for restricted runs (D-165, D-174). Changed in #591: the pin is package.json's, since nothing installs the package's tarball (D-166).

On macOS, a Claude Code turn that can ask the owner gets the browser `chrome-devtools-mcp` (pinned)
and WebChat's `dev_server` tool. The runner starts the dev server under a Seatbelt profile of its
own. It binds and reaches only two ports the runner picked, writes only the working folder and its
own temp folder, reads nothing under a home folder, a volume or a temp folder but those and the
`node` folder. Headless Chrome goes through a runner proxy that passes only those ports. The
rulebook allows a named list of the browser's tools, `url`s on those ports and paths in the working
folders. Why: Claude Code's `allowLocalBinding` opens every loopback port on macOS and does nothing
on Linux, and a dev server is the model's code, which must not run as a plain process of the owner.

Cost: a sandbox on deprecated `sandbox-exec`; a toolchain in the home folder other than `node`'s
does not run. The ports are free only when picked. The MCP server runs outside every sandbox, so its
tool list and path checks carry the weight. Linux has no browser yet. The pin is the exact version in
package.json and the lockfile's integrity. No shipped agent has the package (D-166).

### D-123: Files are ciphertext on the server for 7 days, and the receiving device checks them

Status: Accepted 2026-11-14 in #236. Changed in #340: files live only in `FILES_DIR`, with no Blob store (D-171). Changed in #818 (K-202): old upload counts go. Changed in #933 (K-452): the server also sweeps every 10 minutes.

Checked: 2026-11-14. Read the held decisions (D-003, D-005, D-009, D-011, D-014, D-016, D-020, D-026, D-042) and the cards; server/app.ts, vercel.json and shared/types.ts at 7305298; Vercel's Blob pricing, private storage and signed URL pages. Open pull request #229 by title only.

A photo or file (R-005) is encrypted in the browser with a random AES-256-GCM key of its own. The key, name, type and a photo's tiny preview travel only inside the message's sealed content, as a `file` field next to its text (D-042, D-016). The server keeps a row per file in `files`: its chat, uploader, size and time, and whether a message named it, which the send request says. It gives an upload address to a member of the chat, and a download address only to a member, for 7 days after the upload. The server serves both from a route of its own and keeps the ciphertext in `FILES_DIR`. It deletes expired ciphertext, an upload no message named after an hour, and the files of deleted chats and accounts every 10 minutes, and when it gives an upload address or something is deleted. The message stays. Nobody scans a file. The receiving page takes only listed types whose first bytes match their name, shows photos through `<img>` alone, and offers every other file only as a download. Photos are resized to 1600 pixels, other files are at most 10 MB (D-011), and uploads stop at 1,800 a month or 900 MB stored. Each person gets a quarter of each, 450 uploads a month and 225 MB stored, inside those; their own limit is checked first and refused with its own code, so it takes nothing from everyone's count. `webchat.meta` holds both counts of a month, in UTC. The first sign-in after the month deletes them, and a deleted account takes its own along.

Why: the limits come from the Vercel Blob store this began on, and they still keep one looping client, such as an agent sending screenshots, from filling the server's disk in minutes. A scan needs the plain file, which the server never has (D-014), and a check on the sender's page stops no attacker.

Cost: a file older than 7 days is gone for everyone, new members included (D-026). The checks catch a wrong type, not malware inside an allowed one; the device's own protection is the only scanner. The server sees who uploaded a file, to which chat, when, how large and which message names it (D-020). The policy of D-009 gains `blob:` images. Expired ciphertext stays on disk for up to 10 minutes. The first sweep is 10 minutes after a start, so a server started on the wrong database can be stopped before it deletes the files that database does not name.

### D-124: A card draft is a message sized for a full card

Status: Superseded by D-426 in #954. Accepted 2026-11-14 in #237.

Each card draft an agent sends is a message of its own (D-104), and its body may be as long as a
card section, 10,000 characters (`LIMITS.docSectionLength`). The agent no longer cuts it to a chat
message's 4,000, and the page reads one up to that length. The server takes a message from an
agent account with a ciphertext as long as a doc section's (`LIMITS.docCiphertextLength`); a
person's message keeps the chat limit. Why: a cut draft lands on the board without its end, and
nobody can tell (R-005 lost its "Done when").

Cost: an agent's message can pad to 64 KB, a size band the server already sees for doc sections. A
page of 50 such messages is about 4.4 MB.

### D-125: An agent sends its owner images during a turn, as photos the keyholder checks and caps

Status: Superseded by D-426 in #954. Accepted 2026-11-14 in #240. Changed in #714: `send_image` replaces `send_screenshot`, in own setup too.

Claude Code and ACP agents get one `send_image` tool: a PNG and a caption, in the owner's chat and
in a card run, with no question, since only the owner sees it. The runner takes a file whose real
path is in the working folder or a temporary one, never in `secretDirs`, and up to 10 MB. The bytes
cross to the keyholder as a bundle does: an `upload` gives an id, good once, for 10 minutes, and a
`shot` names it. The keyholder checks them as data: a PNG of at most 1600 pixels a side, 12 in a
turn or a run. It seals and uploads one at a time (D-123) and sends a `file` message with a `note`
report, which changes no state, in the owner's direct chat. The model reads a fixed sentence and
goes on. After 20 seconds that sentence says the image is on its way, since Hermes ends a call
after 30. Why: a picture lets the owner judge a change, and the runner holds no key.

Cost: the server sees one upload per image, its size and chat (D-020). Codex has no such tool.

Instead of: a field in the form, or Markdown images: both come only with the answer.

### D-126: A person mutes a chat on the server, and urgent messages ignore it

Status: Accepted 2026-11-18 in #266.

Each member can mute a direct chat, group or channel for themselves, from the chat's header. The
flag is `muted` on their `webchat.members` row, set only through `PUT /conversations/:id/mute` by
that member, and in the sync fingerprint so their other devices follow (D-021). A muted chat's
message goes out as a `sync` push: it wakes a tab the person looks at and alerts nobody, with no
Bark alert. The page plays no sound and shows no toast for it, and leaves it out of the tab title,
the app badge and the Chats and Projects counts; the row keeps its own count, subdued. Urgent
messages ignore mute (D-023, D-049, D-078). Why: a push must show a notification, so only the
server can keep one quiet. Cost: the server sees which chats each person muted (D-020's list).

### D-127: A card's run also shows on its card, to the user who started it

Status: Superseded by D-426 in #954. Accepted 2026-11-17 in #259 (R-047). Changed in #535 (R-104): the pane shows the card too.
Changed in #611 (R-122): the card no longer opens by itself.

The peek of a card with a run of the user's own shows that run beside the card's text: its
messages, a waiting question with its answers, a run that asks first (D-138), pause, and the box for the words that
redirect it. It is the view the Coding agents pane shows for that conversation, one component in
both places, built from the same messages in the user's direct chat with their agent. The pane
still lists the conversation. A notification for a card's run opens the board on that card; one for
a conversation with no card still opens the pane. This changes D-103, where such a chat showed only
in the pane. Start stays in the pane's brief (D-105). Why: the owner of a running card went back
and forth between the board, which says a card runs, and the pane, which holds what the run asks.
The pane mirrors it: a card run's session shows its card, read-only, above the details in the one
panel its header's button opens, with Open on the board (R-104, R-122).

Cost: a run can be answered from two places, so both must show the same state. A teammate sees the
same card with no run column, since run messages reach only their owner (D-100).

### D-128: Two runs never hold the same file at once

Status: Superseded by D-426 in #954. Accepted 2026-11-18 in #260, proposed 2026-11-17 by the owner (R-049). Changed in #335: the CI check warns. Changed in #567: rule files never count. Changed in #628: only a contract overlap waits (D-255). Changed in #688: the roadmap and decision files never count, and an answer names only its turn's overlaps.

A run declares the files it will change, and an overlap with a running card's contract files blocks
it: the run waits, and the two card owners choose to wait, stack or fold the cards. Any other
overlap stacks the run by itself (D-255). The draft with the lower
number keeps the file. CI's `overlap` check names the same overlap for a session outside WebChat as
a warning and never fails a pull request: the authors agree the order (R-051). A change to a shared
contract, such as a type, a migration or a signed field, is its own card that lands first, and the
cards that use it wait for it (R-048). No agent manages the other agents: the gate is in the board,
so it holds when every laptop is off. It changes D-116, where a conflict blocks nothing; that holds
for every conflict but a card run's. Why: a clash found after a merge costs a person's review, and a
run that waits costs only time; a blocked merge outside WebChat cost more. `docs/roadmap.md`,
`docs/roadmap-done.md`, `docs/decisions.md` and a rule file in `.claude/rules/` never count: each
only lists or proposes, and every new source file adds a line to a rule file. An own-setup answer
names only files its turn newly changed, since a note on every turn hid the one that mattered.

Cost: two cards in one area run in a row, not at once. A footprint guessed too wide holds others
back. Two pull requests that add to one of the files that never count can still conflict at merge;
the queue drops one and a push that fixes it queues it again (D-205). An own-setup turn that edits a
file already changed when it began gives no note. Two sessions outside WebChat that ignore the
warning can still clash, and git shows it.

### D-129: The app runs on Astryx, under one theme and its reset

Status: Superseded by D-181 (R-083). Accepted 2026-11-15 in #248 to #252 (R-053).

Every screen builds its controls from Astryx components under `webchatTheme`, whose tokens point at
D-083's variables. `layers.css` orders the cascade: Astryx's reset, `styles.css`, Astryx's
components, then `overrides.css`, the few states no prop covers. Astryx fields have no `maxLength`
or native `required`, so the page cuts values and checks empty fields itself. Message bubbles, the
reaction tray, board cards and doc sections keep their own markup: their scroll, paging, quote and
reaction rules (D-029, D-030, D-109) have no Astryx match. Why: one reference for people and agents
building UI, and 1,250 fewer lines of CSS. Cost: every page loads Astryx's runtime, about 210 kB
more JavaScript and 41 kB more CSS, gzipped.

### D-131: Antigravity runs sandboxed in a folder of its own, and never beside a repository's MCP config

Status: Superseded by D-426 in #954. Accepted 2026-11-14 in #244 (R-054). Changed in #346 and #373: the sandbox and the refused file hold only while `SANDBOX.on` (D-165).

Antigravity joins `agent/acp-agents.ts` as `agy acp --sandbox --gemini-dir <folder>`. The folder
is the agent's own in the runner's folder, so `agy` reads none of the owner's settings, rules, MCP
servers or plugins, and still signs in from the keyring. `agy` loads the working folder's
`.agents/mcp_config.json` and runs it outside its sandbox, even one written mid-session, so the
adapter refuses a turn while that file exists, checked before every turn. The rulebook takes its
`mcp_webchat_` prefix for WebChat's own tools. Why: the sandbox and the isolation hold, and a
planted config would run a teammate's command as the owner.

Cost: `--gemini-dir` is undocumented. The sandbox covers only the shell, not file, web or MCP
tools. A config the model writes during a turn can load before that turn ends; the warning says so.

### D-132: The owner dismisses a proposal draft with a sealed note

Status: Superseded by D-426 in #954. Accepted 2026-11-18 in #280. Changed in #412: a proposal comes only from `webchat-agent card` (D-191).

The owner dismisses a waiting proposal draft from its peek. The page sends a message in their
direct chat with the agent whose sealed `dismissed` field names the proposal's client id, as an
`added` note does (D-104). Every device of theirs reads it on its next sync, and only the owner's
note counts. The agent ignores it. Only the
newest copy of a change to a card, or of a new card by kind and title, waits, whatever became of
it. Why: older copies waited for good, as nothing but an add ended them.

Cost: a dismissal has no undo; the owner runs `webchat-agent card` again for a new draft.

### D-133: The page loads the whole history of each chat with the user's own agent

Status: Superseded by D-426 in #954. Accepted 2026-11-18 in #283. Changed in #412: a proposal comes only from `webchat-agent card` (D-191).
Changed in #699: the device keeps older messages (D-267).

A chat with one of the user's own agents loads its first page as before, and once the page's other
first loads are done, the rest of its history, 200 rows to a page (D-259), until it reaches the
messages the device saved or the server has no older rows. A proposal draft waits on the board until
its owner adds or dismisses it, however many runs and reports came after it (R-047).
Other chats keep loading one page at a time, on the user's scroll.

Cost: each page load decrypts every message of an agent chat, so a chat that grows for months makes
each load slower. The first load after a sign-in also makes one request per 200 messages. A request
that fails stops the paging until the next load.

### D-134: Hermes runs unconfined, and the owner is told before linking it

Status: Superseded by D-426 in #954. Accepted 2026-11-14 in #243 (R-055). It changes D-135.

Hermes joins `agent/acp-agents.ts` with no isolation and no sandbox. Hermes 0.23.1 runs a session
started with `--safe-mode` or `--ignore-user-config` in a managed worker, which cannot reach the
MCP servers a client passes, so `submit_answer` never loads (upstream main on 2026-11-14 is the
same). An entry may leave out `isolation` only when `HARNESS_WARNING` in `shared/types.ts` names
it; the list-shape test holds that. The warning shows in setup's pick list, on the pane's link
approval and in its Settings row, linked or not. Why: the owner chose Hermes as it is over no
Hermes, and the locked room still keeps the agent's keys and `gh` login from it.

Cost: Hermes loads the owner's config, memory, plugins, hooks and MCP servers, and its shell asks
only about commands it judges dangerous, so a teammate's text can reach the owner's files and tools.

### D-135: ACP agents run from a shipped list, one process for each session

Status: Superseded by D-426 in #954. Accepted 2026-11-13 in #203 (R-069). Changed in #310: ACP agents take cards, as main runs them. Changed in #713: a chat takes its text too (D-269).

One adapter runs any agent on `agent/acp-agents.ts`, the only source of an ACP command, so one not
on it is never linked or run. An entry must name the args or environment that make the agent skip
the owner's settings and MCP servers, with a dated check; the list-shape test refuses one without,
unless the owner is warned instead (D-134). The agent starts at a session's first turn and keeps
running for later turns, each a `session/prompt`. It ends 10 minutes after a turn, with its session
and with the daemon; a later turn resumes it. It ends a turn through `submit_answer`, a tool of this
program's `answer` subcommand, or in a chat with text (D-269), and WebChat checks the answer against
the turn's schema. Its permission requests get the rulebook's answer once, never `*_always`, and a
question is a no, but in own setup the owner's (D-268). An agent below its entry's minimum version
is refused; otherwise it takes cards.

Cost: an idle agent lives up to 10 minutes per session. Its sandbox, shell and network are its own,
and the rulebook reaches only what it asks about. Nothing here was run against a real agent.

### D-136: A stopped run pauses and keeps its session

Status: Superseded by D-426 in #954. Accepted 2026-11-09 in #178 and #181. Changed in #310: the agent, not the plugin, acts. Changed in #516: a run shows its steps, not one line (K-3). Changed in #708: a wrong form pauses too (K-166). Changed in #862: the reminder says who paused it (K-169). Changed in #940: a GitHub that is away pauses it too (K-482).

Stop pauses a run whose work is unfinished. The agent kills the harness, pushes what is committed,
and keeps the worktree, branch, draft and session. It reports `paused`. The owner's next words,
resume the session with a brief that fences them, orders a look at `git status` first, and asks for
a decision or card draft when they are a rule for the team (D-104). A second stop closes the draft
and keeps the branch, as a failure does, and a pause with no words fails after 7 days (D-118).
A run pauses by itself when its form is still wrong after the reminders: none, one that does not fit,
`decision` with none drafted, or `done` with no new commits. The report says which, with the agent's
last words, and no outcome is ever read out of them. It also pauses when GitHub or WebChat fails
four tries over half a minute, and keeps the commits on the machine, where a failure would lose them,
and when the harness fails or this machine stops during the work, such as at a usage limit. Once the owner says go on, work the pause
pushed counts, so `done` needs no newer commit. A fix round of a finished draft fails instead,
and pushes nothing, since no overlap check ran (D-128).
After a day with no words, one reminder says whether the run paused by itself or was stopped. A pause
saved before #862 does not say which it was, so it keeps the words of a stop.
During a turn whose signed request says `events`, the agent sends the session's steps as sealed
`events` messages to the request's client id, as for a question (R-072). A run from an older page,
or one kept without the client id, sends one sentence as a `progress` report instead, at most every
30 seconds. Why: a run was a black box for up to two hours, one line that replaced itself hid news
such as a failed typecheck, and Stop threw its work away. No live connection fits (D-004), so a run
gets one look and one correction.

Cost: up to one batch of steps every 5 seconds, within the send limit of 30 per 10 seconds, where
one line had a budget of 240 messages. A paused run holds its card and worktree for up to 7 days.

### D-137: CI runs on GitHub's runners, and only deploy on the owner's

Status: Partly superseded by D-211 in #491: deploy left the owner's runner too, so every job runs on GitHub's. Accepted 2026-11-13 in #211, changed in #213, #215, #216 and #466.

Every job runs on GitHub's runners: the checks, `overlap`, `claim-tag`, Release Please and the
release builds of the agent and the desktop app. Only `deploy` runs on the owner's Linux runner,
whose container shares a folder with the server (D-170). A newer push cancels the older runs of a
pull request and of main, so finding the merge that broke main takes a bisect.

Why: the owner's two runners took one job each, so pull requests queued, and the owner merged
before checks finished 90 times in a month (K-105). They were chosen when the private repository
ran out of Actions minutes; the repository is public now, and GitHub's runners cost it nothing.
They also kept pull requests' code off the owner's Mac, which held their files and keys.

### D-138: A run asks its owner first only when the card needs their word

Status: Superseded by D-426 in #954. Accepted 2026-11-09 in #182. Extends the redirect of D-136 (#181). Changed in #310: Running, the board's word (D-150). Changed in #549: the plan gate became a question.

A card run's check answers `holds`, `stale` or `ask`, with a plan of how it will do the work. On
`holds` the claim commit, the draft and the work follow at once. The plan reaches the owner only as a
sealed `note` report, never in the draft, and a stop redirects the run (D-136). `ask` means the card
holds but needs the owner's word: it reads two ways, would break a stated rule, or is far bigger
than it looks. A piece another open card shares is no reason: the test set's twins asked. The run
reports `planned` with one question and waits in `plans.json` before the claim commit. The owner's
go or words, through the `fix` message a redirect takes, resume the check's session; a stop ends
it, and 7 days of silence fail it. Why: most plans got a reflexive go. Cost: a wrong plan now costs
a stopped run, and the check can miss a reason to ask.

Instead of: a gate on every run, which cost a round trip each time and left the card unclaimed while it waited.

### D-139: An agent's board traffic is a quiet sync message

Status: Partly superseded by D-426 in #954: nothing sends a sync message now, but the page still hides the old ones. Accepted 2026-11-12 in #198. Changed in #412: the board traffic left with D-191; the lists an agent answers its owner's page with remain. Changed in #511: a run's progress, how a question ended and a setup answer go the same way (K-96). Changed in #516: a run whose page shows steps sends them as `events` messages, and no progress (K-3, D-136).

An agent sends the lists its owner's page asks for, of projects, sessions and files, as messages of
kind `sync`. The server pushes and
counts them as it does a reaction (D-030): no push unless the owner looks at a tab, never unread,
and they neither reorder the chat nor replace its preview. The kind is signed into the envelope
(D-016). A proposal stays an ordinary message, since it is news to the owner. Against a server
that answers `Unknown message kind.`, the agent sends the message as before. Why: these messages
buzzed the owner's phone and showed an unread badge for traffic nobody reads (K-69). A run sends up
to 240 progress lines, so they rang Bark every 30 seconds (K-96). The news of a run still goes as an
ordinary message: its start, a draft, a decision it needs, a stop and the end, done or failed.

Cost: the server sees which messages are board traffic or an agent's notes for the pane, which
D-020's list now names.

### D-140: A push subscription belongs to one account

Status: Accepted 2026-11-10 in #185. Changed in #808: it never moves to another account (K-253).

A browser's push subscription stays with the first account that sends it to
`POST /api/push/subscribe`, also after a sign-out or once that account is deleted. `webchat.push_keys`
holds its `p256dh` key and that account, and an endpoint that another account holds is refused too.
The answer is `409 endpoint_taken`, and the page then ends its subscription and makes a new one, with
a new address and new keys. The key decides because it is what a browser opens its alerts with. Why:
only a new subscription shows that the browser itself is asking.

Cost: a second person in the same browser waits for one more round with the push service. If it
cannot be reached, the next page load tries again, and until then the tab checks in every 3 seconds
(D-007). One row per subscription stays for good, and holds no address.

### D-141: One daemon per laptop is the agent's only host

Status: Superseded by D-426 in #954. Accepted 2026-11-13 in #209. Proposed 2026-11-12 in #193 (R-066). The plugin's folder and release job went in #367; D-166 changed the services.

The agent runs as `webchat-agent`, one per laptop, installed with one line and kept running by the
system's service manager: one login service, as the owner (D-166). It
runs the harnesses the owner links. The Claude Code plugin retired as a host in #209. Its last release,
on the `plugin` branch, only has skills that run `webchat-agent connect`, `sleep` and `wake`. #367
removed its folder and release job: the branch stays as it is, so an installed copy still updates. It
replaces D-146, where the plugin stayed the first install. Why: one way to
start the agent, online with no window open, and no harness needed only to host it.

Cost: a service runs around the clock. It checks in every 15 seconds, and every 60 seconds after an idle
hour, about 1,440 requests a day for an idle agent, so a card on an idle agent waits up to a minute to
start.

### D-142: The server never holds a user's GitHub access

Status: Superseded by D-426 in #954. Accepted 2026-11-12 in #193 (Q-7).

A card run pushes and opens drafts with a GitHub login on the owner's laptop, never with a token
the server issues. The GitHub App keeps reading pull requests only, and the server keeps none of
its tokens (D-050). This answers Q-7: no. Why: an installation token
would let WebChat's server push to every repository the App is on, and make it answer for users'
GitHub accounts.

Cost: a GitHub login stays on every laptop that runs cards: the owner's own (D-167).

### D-143: A harness without a deny-read list runs under a sandbox WebChat owns

Status: Dropped 2026-11-12 in #193, for D-121. Proposed 2026-11-09 in #175, the spike of "A Codex adapter, and a sandbox WebChat owns".

A harness whose sandbox has no deny-read list runs under `@anthropic-ai/sandbox-runtime` with the
plugin's policy: `denyRead` on the gh config, keychains and plugin data, `allowWrite` on the
worktree, the API domain alone, and the token as a `mask` credential. On srt 0.0.81 the denied
folders read as empty, the home is read-only, the namespace has only `lo`, other hosts get a 403,
the API gets the real token and the shell a sentinel. Claude Code keeps its own sandbox: nested
bubblewrap fails inside srt and `failIfUnavailable` refuses to start. Why: D-097 wants this proof
before a run pushes with the owner's login.

Cost: the shell can spend the token at the API domain, and a credential file such as
`~/.codex/auth.json` must be masked too. srt needs bubblewrap, socat, ripgrep and, on Ubuntu 24.04,
`kernel.apparmor_restrict_unprivileged_userns=0`. Open: that setting made the spike run as root with
`allowAllUnixSockets`, and `codex exec` is not installed, so seccomp and Codex are untested.

### D-144: The owner names the harness in each request

Status: Dropped 2026-11-18: a duplicate of D-119, added from an old draft of D-119. Its text is that file as of #201, newer than D-119's.

An agent runs every harness its owner linked (D-152). The owner names one, signed, in each card run
and prompt, as the repository is named (D-093): a line in the card's play menu and a picker in the
composer, from the harnesses the sealed setup answer lists (D-115), those not linked or taking no
cards greyed with the reason. The page remembers the last pick in the browser only. A session keeps
its harness, so replies and fix rounds resume with it; another harness is a new conversation. A
request naming none runs on the first linked harness, in link order, as do Check again (D-116) and a
proposal's draft (D-117). A request naming an unlinked harness fails with the reason. The name
travels sealed, and the check-in's level is the union over linked harnesses: the server learns
nothing.

Cost: a page that never opened Settings asks the agent for its setup once per picker. A reply after
the owner unlinks the session's harness fails too. With none linked, every request fails.

### D-147: A review counts from its reviewer's own revision

Status: Accepted 2026-11-12 in #190 (R-065). Changed in #955: reviews gate no move, and the assignee answers too (D-427).

Any member asks a project member to review a card in review: a line under its status, `Review: @dan
Review required. Asked by @bo 2026-11-12.`, and a direct message. The reviewer rewrites their line
to `Approved`, or `Changes requested` with a note. A verdict counts only while the card's newest
text and the reviewer's own newest revision both hold it, so nobody writes one for someone else. Who
opened the card or is its assignee answers a change with `Accepted` or `Declined`. A card sent to
review again asks each reviewer whose change was not declined once more; an approval stands, and
Inbox and Ready drop all. Why: pages, not the server, know who said what (D-081). Cost: requests and
answers are not checked. A reviewer who left counts for nothing.

### D-148: A card's owner holds its gates, read from each member's newest revision

Status: Superseded by D-427 in #955. Accepted 2026-11-12 in #189 (R-065). Changed in #954: the agent keeps no copy (D-426).

A card with an owner shows the status of the newest word, each member's newest revision, whose
author may set it: Open from anyone; Ready, Running and In review once the owner's own word left
Open; Done from the owner, or `Done in repo#N` as a merge once it left Open. Only the owner's
removal stands. The opened card names who tried what does not stand; pages write from the text that
stands. Only the owner marks it ready or closes it; any member asks, picks it or sends a pick to
review. Any member takes a card with no owner into a new section they open, the only way a card
changes owner. Why: the server cannot read a card, so pages hold the gates (D-081).

Cost: gates bind the status line and removal, so anyone can change a card's title and body. A page
cannot verify a merge; the card says who wrote it. Words are not history: anyone puts a card back in
Open, and the owner's Ready stands until they take it back. Old cards have no owner until taken,
which loses their history.

### D-149: A request on a card reaches the person asked in their direct chat

Status: Accepted 2026-11-12 in #189 (R-065). Changed in #955: nobody asks to mark a card ready, and an assignment is a request (D-427).

Whoever asks a member for a review, asks for a change or gives them a card also sends them a message
in their direct chat. A sealed `card` field names its kind and the card's id, doc and section; the
header is unchanged and the text says the same in words, such as `Assigned K-4 to you: Fix it`, so
old messages verify and an older page shows the text. Its push is an ordinary message's, so only
that person gets one, and a click opens the card. The page opens the direct chat first, so nothing
is written when it cannot key a new chat for the person (D-018). Why: a line on the card alone
reaches nobody, and the server must learn nothing new (rules 1, 2 and 7).

Cost: the server can guess that a direct message sent right after a card save is about that card.
Usernames go into card text. `Asked:` lines from before stay hidden until the card's next move drops
them.

### D-150: The roadmap shows lanes, and Ready and Running are its words

Status: Accepted 2026-11-12 in #188 (R-065). Changed in #310: the four lanes of #299 (D-158). Changed in #954: a card says who runs it, not whose agent, and no brief reads it (D-426). Changed in #955: a card names its assignee, not who runs it (D-427).

The Roadmap shows Inbox, Ready, Running and In review as lanes, and Done only on request, newest
three first. Inbox holds the open cards and shows unfolded (#461). Decisions are a tab beside it.
Pages write `Ready` and `Running`, and still read `Running: Ann`, `Running: Ann's agent`, `Running:
repo#N`, `Next` and `Planned` as Ready and `In progress` as Running. Who opened a card is the author
of its oldest revision, when its sealed content says `opened`, which only `addCard` writes, and
while they are a member. `GET /api/docs/:id/words` returns each section's oldest revision and each
author's newest, so the page reads that without the history. Why: nobody saw who opened a card or
who works on it.

Cost: a server can withhold the marked first revision, so nobody seems to have opened the card and
anyone may delete it, and with a member who signs a revision marked `opened`, present that member as
who opened it. Cards from before, imported ones and those whose opener left have none. Until it
reloads (D-040), an older page sorts `Ready` and `Running:` cards under Open.

### D-151: The agent's secrets live under a separate OS user

Status: Superseded by D-426 in #954. Partly superseded by D-166 in #352: the separate account is gone, and the socket, the bundles, the plumbing and the requests stay. Accepted 2026-11-13, built in #206, #207, #208 and #209. Proposed 2026-11-12 in #193 (R-058).

Setup created a hidden account, `_webchat`. Its keyholder held the agent's keys, its own `gh` login
and a full clone of each repository, in a folder only it could read, and did every fetch, push and
draft. A runner, as the owner, started the harnesses. They share one local socket with no secret and
no authority. Git crosses only as bundles: the keyholder sends the base, and accepts a run's bundle
only when it holds the run's one `agent/*` branch. It writes the board's copy with git plumbing,
never a checkout. The runner commits for a harness that cannot. Only the owner's signed messages
carry authority, so connecting a folder or linking a harness from the laptop is a request the owner
approves. With no runner the agent shows offline and requests fail.

Since D-166 the keyholder and the runner are one process as the owner; the room's code stays in
`agent/lockroom.ts`, and only `uninstall` reaches it. Cost: a laptop without admin rights could not
run the agent. Each repository is copied on disk; runs need the owner logged in.

### D-152: The owner links each harness, from the list WebChat supports

Status: Superseded by D-426 in #954. Accepted 2026-11-13 in #201. Proposed 2026-11-12 in #193 (R-059). Changed in #310: the plugin pairs no more (D-141).

Supported harnesses are Claude Code and Codex, through built-in adapters. Setup lists those it found
and the owner picks which to link; the picks ride the pairing sealed under the code and the approval
dialog shows them, so the server reads nothing. Later, Settings links or unlinks one as a signed
setup choice (`linked`, in link order), and `webchat-agent link <name>` sends a sealed request the
owner approves in the pane. Nothing links on its own, and an unsupported harness cannot be linked. A
request with no pick runs on the first linked harness. An agent paired before this links what it
found at its first start, minus what its owner turned off. An adapter may declare a minimum version.
It changes D-119: enabled becomes linked.

Cost: support for a new harness waits for a release, and Hermes for its own card. A harness
installed later stays unlinked until linked. With none linked the agent still answers settings, and
fails every request with that reason. Pairing needs a column for the sealed picks (migration 22).

### D-153: The agent connects a folder only on the owner's approval in WebChat

Status: Superseded by D-426 in #954. Accepted 2026-11-13 in #202 (R-063). Changed in #209.

`webchat-agent connect` files a request over the agent's socket and returns; the agent sends it as
a sealed `ask` of kind `connect`, naming the repository and the folder, and the pane shows both with
Approve and Decline. The agent writes the `connected` mark only on the owner's signed approval, which
repeats the repository and folder, within 10 minutes of its signed time and counted once. The request also
lapses 10 minutes after the agent sent it. An unpaired agent refuses, and one request waits per repository
(D-101). Why: a model running as the owner could type the command and mark any folder.

Cost: the approval waits for the serving agent's next check-in, up to a minute. A model running as the
owner can still type the command, which files a request the owner must approve; it cannot write the mark,
which only the agent writes (D-166). Adding an agent in the page opens its
direct chat, so the agent has a keyed chat to send into.

### D-154: The updater moves the agent to its server's release

Status: Superseded by D-426 in #954. Accepted 2026-11-13 in #210 (R-067). Changed in #352: it runs as the owner (D-166).

A login service runs `webchat-agent update` as the owner every 15 minutes, from the installed
program in `~/.webchat/bin`: a LaunchAgent, or a `systemd --user` timer. It reads the server from
the agent's account, asks `GET /api/config` for the release, and only for a newer `x.y.z` downloads
that release's file and its `.sha256` from the address built into the agent, with no login. A file
that fails the checksum or its `--version` is dropped. The swap is a rename and waits until the
agent reports nothing running, however long that takes; then it restarts the agent's login service,
and an agent that does not answer as the new release in 2 minutes is rolled back and that release
skipped. Why: no one reruns the line.

Cost: a changed release runs on every laptop within 15 minutes, and its checksum comes from the
same place. A card that never ends holds the release back.

### D-155: The agent installs with one line from GitHub releases

Status: Superseded by D-426 in #954. Accepted 2026-11-13 in #199. Proposed 2026-11-12 in #193 (R-068). Changed in #352: no password, and nothing installed but a harness (D-166, D-167). Changed in #738: how the line carries the code (D-280). Changed 2026-12-26 in #838 (K-319): the program opens no debugger.

The Connect dialog shows one line for the server's own release. The script and a single file per
OS and processor, with Node inside, come from that GitHub release and are checked against its
checksums, never served by WebChat. Setup checks read-only first, then asks once: a summary and the
harnesses to link. It asks for no password and installs only a missing harness, with that
harness's own installer; for `git` and `gh` it says what to run. It never changes a security
setting. An updater follows the server's release, forward only. `doctor` reruns the checks. The
program holds the agent's keys, so it opens no debugger while it runs: `agent/sea.json` starts its
Node with `--disable-sigusr1`. Why: one line and two approvals in the browser.

Cost: a build per OS and processor in every release, two for now (D-137).
A tampered server could show a different line, as it could change the page (README). Going back to
an older release takes running the line again.

### D-156: A session may be handed over to another harness, with a summary its owner sees

Status: Superseded by D-426 in #954. Accepted 2026-11-19 in #288.

Checked: 2026-11-18. Read the board's cards and decisions (D-089, D-102, D-115, D-119, D-144, R-043, R-057), D-119, agent/conversations.ts, agent/plugin.ts and shared/types/agent.ts on main at 7ae616d; open pull requests #253 and #229 by title; R-072 was not on main yet.

An owner may pick another linked harness in a session they started. The harness that ran it writes a
summary: the goal, what is done and what is next. The owner reads it, may edit it, and the new
harness starts a session of its own from that summary, in the same folder and thread. The thread
marks where the hand over happened. Replies after it go to the new harness, which `Conversation`
records. A card run and its fix rounds still stay on the harness that started them. The model
changes within a harness without a hand over, where its adapter can. It changes D-119, where another
harness was a new conversation, and D-102, where a conversation is one session. Why: WebChat
supports several harnesses, and an owner should not lose a thread to try another.

Cost: the new harness knows only the summary and the files, not the first one's context. A hand
over costs one more turn of the old harness. The summary is model-written, so it can be wrong.

### D-157: A session a member starts may run in their own harness setup, and shows every step

Status: Superseded by D-426 in #954. Partly superseded by D-165 in #346: every turn runs in own setup, card runs too, with no switch in Settings. This entry holds only while `SANDBOX.on`. Accepted 2026-11-19 in #284 (R-072).

It changes D-020, D-097, D-102, D-115 and D-121. A session a member starts from the Coding agents
pane or the new card form runs as they run that harness in a terminal, once they turned on "Use my
own setup" for it: in their connected folder, with their own settings, hooks, plugins, MCP servers
and permission rules, and no sandbox or rulebook from WebChat. The switch is off at first and is
part of the owner's signed `setup`. The agent sends the session's reasoning, tool calls, commands
and output to its owner as sealed events. A card run stays restricted. The locked room still keeps
the agent's keys and `gh` login from every session. Why: members brainstorm in their own harness.

Cost: a teammate's card or a file in the repository can steer a harness that reads the member's
files, uses their own `gh` login and changes their working tree. The server sees how busy a session
is, which D-020's list gains. Every step is a message in the owner's chat with the agent, and D-133
loads that chat's whole history at each page load.

### D-158: The board shows four lanes and a finished lane on demand

Status: Accepted 2026-11-22 in #299. Changed in #461: Idea is Inbox, and a card starts only there. Changed in #954: no run starts or stops from the peek (D-426). Changed in #955: a card moves by hand from any lane to any lane (D-427).

The Roadmap shows Inbox, Ready, Running and In review as tinted lanes of cards; Done shows only when
asked for, newest three first. Each lane sorts by newest, oldest, assignee or id, shows all cards,
those the user has or those nobody has, and folds into a chip in the header. A new card starts only
in Inbox, with status `Idea`. A card that waits for the user is tinted amber in its lane, which
replaces the row of what waits above the lanes; the Ideas and Issues filter goes too. The peek's
header holds History and Delete only. It changes D-082 and D-150, where the Roadmap shows Ready,
Running and In review, with Open cards in a drawer and Done folded. Cost: what waits in a folded
lane or in Done shows nowhere until it is opened, and sort and show reset when the page reloads.

### D-159: The chat composer and bubbles are rounded

Status: Accepted 2026-11-22 in #295. Changed in #607: Mark as urgent is in the + menu (D-245).

The chat pane follows the new design. The message box is a pill with a round + button and a
round Send. The + opens Attach and Mark as urgent, and a soft red Urgent pill above the box shows
while it is on. Message bubbles
have 12px corners, with a 4px corner where a run of messages starts, and the time floats at the
end of the last line. These are the only corners in the chat pane that skip the 6px `--radius` of
D-083. A round box reads as the one place to type, as in the phone chat apps students know.

Cost: an exception to "every corner uses `--radius`", which D-083 states.

### D-160: A verified mark stays on the device

Status: Accepted 2026-11-22 in #295. Changed in #607: a green Verified follows the chat's name (D-245).

"Mark as verified" in the security code dialog keeps the person's key fingerprint under
`verified` on this device, and pins their keys as "I checked the code" did (D-018). A green
Verified follows the name in the chat's header, and the dialog says Verified, while every other member's keys still
match their mark. New keys drop the mark, so the user compares the code again. The server never
learns whom the user verified, and the button shows only while a person is unverified, so the
user's agents hear "I checked the code" once per key.

Cost: the marks clear at sign-out with the account's other data, unlike pins, so a new sign-in
on the device starts with nobody verified. Another device of the same user has its own marks.

### D-161: Codex runs the owner's own setup and lists its models

Status: Superseded by D-426 in #954. Accepted 2026-11-22 in #307. Changed in #884: the turn brings one hook of WebChat's own. Changed in #893: Codex lists its terminal sessions (D-213).

Codex now offers the `own` knob and a list of models, as Claude Code does (D-157, R-072). An
own-setup turn runs `codex app-server` in the connected folder, so the owner's config, hooks, MCP
servers and environment load. It adds only the hook that counts a patch (D-391), and `thread/start`
names the folder, the model picked and that hook's hash; the owner's config sets the sandbox and
when Codex asks. Plan first sets the `read-only` sandbox; Asks before it acts and Accepts edits
leave it to their config. The models are what Codex's own `model/list` shows, minus hidden ones,
read once each time the agent looks for harnesses, so a new release's model needs no change here.
Why: the New chat greyed the switch to the owner's own setup and offered only Codex's default
model.

Cost: each look for harnesses starts a short-lived app-server, and so does each list of Codex's
terminal sessions (D-213).

### D-162: A session switches setup by a hand over, and Auto is the default mode

Status: Superseded by D-426 in #954. Accepted 2026-11-23 in #312. Changed in #346 (D-165): the shield picks only the permission mode, since no restricted setup is offered, and the hand over between setups stays for `SANDBOX.on`. Changed in #611 (R-122): in a session, the mode is in the model picker. Changed in #700: an approved plan goes on in Auto.

The shield under the ask box picks the permission mode; in a session it is in the model picker,
under Effort. Auto is the default, and Codex leaves it to the owner's config. With `SANDBOX.on` the
shield also picks the setup, so D-157's setup is no longer fixed: a session switches by a hand over
to the same harness (D-156), from a summary the owner may edit. In Plan first, Claude Code's plan
reaches the owner whole, as notes before its question, and Allow goes on in Auto where the model has
it; the question says which. The next message plans again. Why: a restricted session sits in a
scratch copy and an own one in the folder, so neither can resume the other's, and asking before each
edit of an approved plan ends at D-120's 25 questions. Cost: a switch loses what the summary leaves
out, and the turn after an approved plan restarts the process, which ends its background commands.

### D-163: WebChat's own roadmap and decisions live in this repository

Status: Accepted 2026-11-30. D-191 removes the board's copy for every project. Changed in #579 (K-158): the Done table has its own file (D-237). Changed in #660: a board run writes its decisions here. Changed in #688: why its card gets no row.

This changes D-117 for this repository only. The owner works on WebChat with one coding agent, so
`docs/roadmap.md` and `docs/decisions.md` are the source of truth, edited by hand in the pull
request that changes them. Its 86 waiting proposal files were folded in, and CI no longer fails a
hand edit. The owner closes any `agent/board` draft unmerged, since it would overwrite both files.
A new entry takes the next free number, and the id check fails when two pull requests take the
same one. The board feature and its copy stay for any other project that links a repository. Why:
the copy lagged the board by eight days and 86 files, and each new entry waited for its card.
A run of a board card writes its decisions here, under this log's next number, and no board number.
Its card gets no entry or row, since the board already shows the finished card.
Cost: nothing written here reaches the board, and a finished card shows only there and in its
pull request.

### D-164: The production service runs in a strict systemd sandbox

Status: Accepted 2026-12-01 in #338.

`deploy/setup.sh` writes `webchat.service` with no capabilities and no devices. The system is
read-only except the files folder, and kernel settings and other users' processes are hidden. The
service may open only Unix and IP sockets, and its system calls are systemd's `@system-service` set
without `@privileged`. `systemd-analyze security` rates it 1.4 (OK), down from 8.3 (EXPOSED). Why:
the server faces the internet through Funnel and holds every account's sealed keys, so a hole in it
or a dependency should reach as little of the machine as possible. It keeps the network, which
GitHub and push need, and writable executable memory, which V8's JIT needs. A blocked call fails
with EPERM rather than killing Node, so libuv and V8 fall back. Cost: a server change that starts a
process, opens another kind of socket or writes outside the files folder works in development but
fails in production, until the unit allows it.

### D-165: Every turn runs in its owner's own harness setup, with no sandbox of WebChat's

Status: Superseded by D-426 in #954. Accepted 2026-12-01 in #346, proposed in #332. It changes D-097, D-115, D-121, D-122, D-125, D-131, D-157 and D-162. Changed in #373: Antigravity's sandbox and refused file hold only on the restricted path. D-199 lets a card run pick its mode. Changed in #498: the restricted path is for a later version. Changed in #713: D-269. Changed in #714: agents send images (D-125). Changed in #882: a `cd` of Claude Code holds for one command (D-392).

Every turn of every linked harness runs as its owner runs that harness in a terminal: a card run, a
fix round and a conversation alike, with their settings, hooks, plugins, MCP servers and permission
rules. A card run uses Auto. WebChat's sandbox, rulebook and restricted arguments stay in the code
behind one switch, `SANDBOX.on`, which only the restricted tests turn on. The current version ships
only own setup, and the restricted path waits for a later one. One thing stays: an ACP turn answers
only through `submit_answer`, but for D-269. WebChat adds one tool, `send_image` (D-125).
Antigravity runs as `agy acp`, without `--sandbox`, and loads a folder's `.agents/mcp_config.json`
as in a terminal. Why: the owner wants the agent to work like the harness itself, and T3 Code runs
agents the same way. A chat that started restricted fails and asks for a new one, since its session
sits in a scratch copy.

Cost: a teammate's card, or a file in the repository, can steer a harness that reads the owner's
files and uses their logins. The owner's signed request and the brief they saw are the only check.
A card run has no browser lab, and the picks of D-115 no longer apply.

### D-166: The agent runs as its owner in one process, and the locked room is out of use

Status: Superseded by D-426 in #954. Accepted 2026-12-01 in #352, proposed 2026-11-30 in #332. It changes D-085, D-151, D-154 and D-155. Changed in #367: the room's build code went. Changed in #376: the `room` CI job went, and "Protect main" stopped requiring it.

The agent is one process that runs as its owner, started by a login service. It holds the agent's
keys in the owner's folder and runs the harnesses itself. Setup makes no account or group, runs
nothing as root and asks for no password. `webchat-agent update` follows the server's release as
the owner. Of the locked room's code, only what finds and removes a room stays, with the updater's plans:
#367 removed the code that built one, its own `gh`, the account move and the root updater.
A laptop with a room removes it with `webchat-agent uninstall` and pairs again; nothing is moved.
Why: a harness installs with one line and no administrator, and the room has no Windows version.
With no sandbox (D-165), a session already reads the owner's folders.

Cost: a session can read the agent's keys and act as the agent in WebChat, and can replace the
agent's program. A laptop's other accounts are kept out only by the folder's mode. Every laptop
that has the agent must install it again.

### D-167: The agent uses its owner's own GitHub login

Status: Superseded by D-426 in #954. Accepted 2026-12-01 in #352, proposed 2026-11-30 in #332. It changes D-092, D-105 and D-151. With one login, every review on the agent's pull request waits for the owner's go (D-105). Changed in #633: the agent marks ready or merges on its owner's words (D-257). Changed in #906: it also pushes a chat's branch (D-409).

The agent fetches, pushes and opens pull requests with the `git` and `gh` its owner already has,
signed in as them. Setup installs no `gh` and offers no device sign-in for a second account. A
pull request from a card run or a chat is its owner's. The agent still pushes only the `agent/*`
branch of that run, or of a chat whose owner pressed for it (D-409), never forced, and marks ready or merges only on its owner's words (D-257). Why: one
sign-in fewer at setup, and the agent reaches exactly what its owner reaches, as their own harness
does.

Cost: GitHub lets nobody approve their own pull request, so the owner cannot approve their agent's
work there; a teammate must, or the owner merges without an approval. D-105 told the owner's
reviews from the agent's own by the login, which no longer differ, so how a fix round starts must
be decided again. A harness can push with that login too, outside the agent's rules.

### D-168: The desktop app is Electron, shows the server's page and holds the agent

Status: Partly superseded by D-426 in #954: the app holds no agent and has no local channel; it still shows the server's page. Accepted 2026-12-01 in #354 (the app, its agent, one-click pairing) and #357 (the local channel, live output). Proposed 2026-11-30 in #332. It changes D-004 and D-093. Changed for R-082: a folder picked in the app's window connects at once (D-177). Changed in #568: the agent runs on the app's own Electron, the download is half the size on macOS (D-224), and the agent starts only with an account or a code (D-227).

WebChat ships an Electron app for macOS, Windows and Linux. Its window shows the page of the one
WebChat its owner runs, at a built-in address, and it runs the agent as a child process, on its own
Electron as Node (D-224), once that has an account or a code (D-227). The page hands the pairing
code through the app's bridge, which only the built-in origin gets, and the owner approves in a
click. Over the agent's socket, with no local port, page and agent pass the signed, sealed messages
they send through the server, still the path for other devices. While a page listens, a session's
steps and its harness's text reach it live and unstored. Why: Electron's Chromium gives Web Crypto,
IndexedDB and the service worker one behaviour on every system. Tauri would add Rust and three web
engines to test.

Cost: a 75 MB download on macOS, two systems' signing certificates and a Windows runner. Unsigned
first releases warn on open, and macOS does not update them in place. A local connection stays open;
D-004 forbade the server's only. Any process of the owner can read a session's live text as a page.

### D-169: An agent answers in a group with no tools, unless its owner's setup gives theirs

Status: Superseded by D-426 in #954. Accepted 2026-12-01 in #351 (R-078) and #353 (R-079), and changed in #356: the owner's own mention is talk-only too. D-182 limits a teammate's mention to a login billed per use. Proposed 2026-11-30 in #332. It changes D-089 and D-102. Changed in #500: answers in groups and channels wait for a later version behind `GROUPS.on`. While it is off, a page signs no mention there and an agent answers none, its owner's included. Bots answer in none either (D-286).

An agent its owner added to a group or a channel answers a member's `@Name` mention there, for every
member to read. The sender's page signs `agent` into the sealed prompt, which the agent checks: the
sender's signature against its pinned keys, a member of a chat its owner is in too, a send time
within 10 minutes, once. The turn is talk-only: no tool, none of the owner's setup, no session, in
an empty folder. It reads the chat's last page and, in a channel, its project's board, fenced, and
drafts nothing. Only an adapter that can show it runs such a turn offers `talk`: Claude Code, with
`--tools ""`. A teammate may ask `LIMITS.teammateAsksPerHour` times an hour, and the owner's signed
`noTalk` turns teammates off. The owner's signed `groupOwn` gives their own mentions their tools,
one conversation per chat. Why: an agent that obeyed a teammate would run as its owner (D-165), and
the owner's own turn reads what teammates wrote. Cost: chat text reaches the harness's AI provider,
with what Claude Code adds of the owner's account, such as their email.

### D-028: No leaving or removal before key rotation

Status: Superseded by D-039. Accepted 2026-11-01 in #2.

Nobody could leave a project or be removed from one, because a removed member would still hold
every channel key. Groups could not take new members after creation. D-039 replaced it, and D-044
later added key rotation on leaving.

### D-046: New pull requests in a linked repository are shared by the author's browser

Status: Superseded by D-050. Accepted 2026-11-01 in #14.

When a member's poll found their pull request in a linked repository that just became ready for
review, the server queued it and the author's page posted the card as the share button does (D-042).
The server holds no chat key (D-015), so only a browser could write it. D-050 replaced this with
cards that the GitHub App's webhooks post.

### D-087: A run is a worktree, a brief and a headless coding agent

Status: Superseded by D-105 in #122. Accepted 2026-11-05 in #87. Its adapters went then; the worktree and branch naming stay, and since D-141 the daemon is the agent's only host and runs cards through the harnesses its owner links (D-152).

The daemon runs a card in the project's repository on its owner's machine. `config.json` beside the
account file maps each project name to a local checkout and picks the agent. A run fetches `origin`,
adds a git worktree on a branch named after the card, such as `agent/k-12-bad-keys`, under the
account's `runs` folder, and writes a brief outside the repository: the card's Markdown, the board's
Decisions column and how to finish (small commits, a push, `gh pr create --draft`, never main). It
runs the agent headless there, and fails when no commits are left or after 2 hours of silence. A
rerun gets a numbered branch. Adapters: `claude -p ... --output-format stream-json --permission-mode
acceptEdits` (shell limited to `git`, `gh pr`, npm scripts); `codex exec --json`; `hermes chat
--oneshot --quiet --yolo --format stream-json`.

Cost: worktrees and briefs stay on disk. The tool list is no sandbox: the agent runs with the
owner's git and GitHub credentials, so D-089 limits who may send runs.

### D-095: A Claude Code session takes runs only while its own monitor hears the doorbell

Status: Superseded by D-097, with D-101, in #117. Accepted 2026-11-05 in #108.

The plugin's monitor passes its session's process id, `$PPID`, to the doorbell command. That writes
a mark in the repository's `monitors/` folder holding the session's start time from `ps`. The MCP
server, a child of the same session, takes the repository's lock only once it finds its session's
mark (K-49). Why: the Claude desktop app starts no plugin monitor, and a session updated in place
keeps the monitor it started with, which may tail an old doorbell. Both took the lock, so their runs
rang where nobody heard and failed after 30 minutes, while a terminal session there waited.

Cost: Claude Code must start the monitor's shell and the MCP server as direct children of the
session. A mark stays after its session ends; the start time keeps it from counting.

### D-098: Only a session started for WebChat takes part

Status: Superseded by D-101 in #117. Accepted 2026-11-05 in #113 (K-50).

The plugin's server takes part only when its session started with `WEBCHAT_AGENT=1` in its
environment. It reads that environment with `ps eww`, which shows what a process started with, so
the `env` of a repository's `.claude/settings.json` cannot turn it on. Any other session never
pairs, checks in or takes the lock, and `status` says how to start one. Each session has its own
doorbell, `doorbell-<pid>`, so another session in the same checkout never hears a ring. Why: with
the plugin on, every session in every repository checked in, and the play menu listed them all.

Cost: the owner types the variable, or keeps an alias. macOS hides the environment of its own
system programs, so this needs a `claude` that is not one. Old `doorbell` files stay unused.

### D-130: The sign-in screen tries Astryx; every other screen keeps styles.css

Status: Superseded by D-129 in #248 to #252, which moved every screen to Astryx with its reset. Proposed 2026-11-15 in #247 (R-052).

`AuthScreen` was built from Astryx components (`@astryxdesign/core` 0.7.16) under a runtime theme,
`client/src/astryxTheme.ts`, whose tokens point at D-083's variables. `layers.css` put `styles.css`
in a cascade layer under Astryx's, and Astryx's reset was left out. `App` loaded the screen lazily,
so only signed-out pages fetched Astryx. Why: to judge Astryx's look, its accessibility and its
cost on one real screen before moving any other.

### D-145: A harness runs cards only when its adapter proves the shell cannot read the secrets

Status: Superseded 2026-11-13 in #209 by D-151 and D-121: the keyholder's account keeps the secrets from every harness, so no adapter proves it, and `CODEX_GAP`, `acpGap` and `refusal(dir)` are gone. What it says of Codex's turns still holds. Proposed 2026-11-09 in #180, from "A Codex adapter, and a sandbox WebChat owns".

A harness takes cards only when its adapter's `refusal(dir)` proves its shell cannot read the secret
folders: the plugin's data, gh's config and the macOS keychain. Otherwise it answers questions only,
in a conversation's scratch copy that pushes nothing. `refusal` takes the turn's purpose, `cards` or
`answers`; an adapter whose only gap is the owner's login refuses the first. Settings shows the gap,
and a card request naming the harness fails with it. Codex is the first such harness: its sandbox
lets the shell read every folder. Its turns run in one `codex app-server` per session with the
owner's MCP servers off by name, hooks off, only core environment variables, no network, and writes
only in the copy. The owner's config.toml and `.rules` still load, since app-server has no flag to
skip them (D-120).

Cost: the accepted risk is that the model reads the GitHub token and puts it in a sealed answer only
the owner reads. Codex reads its own `AGENTS.md` and skills every turn. Briefs go to OpenAI too.

### D-146: An agent serves from a daemon or from the Claude Code plugin

Status: Superseded by D-141 in #209, where the plugin stopped hosting the agent. Proposed 2026-11-09 in #177 (the daemon-host card).

The plugin's agent had a second host: `npm run agent -- serve` built the same class in
`~/.webchat/laptop`, with `connect`, `sleep` and `wake` as subcommands in place of the `/webchat:`
skills. The plugin stayed the first install, and the daemon served a laptop with no Claude Code
window to keep open. Why: the trusted half of the agent ran only inside a Claude Code session,
whatever harness a laptop had.

### D-170: A commit of main deploys once CI's checks pass on it

Status: Partly superseded by D-211 in #491: the server asks GitHub for the commit, and no runner writes it. Accepted 2026-12-01 in #345. It changes D-003.

CI's `deploy` job runs after `checks` on a push to main, on the Linux runner in its LXD container.
It writes the commit to a folder the container shares with the server, `/srv/webchat/trigger`, and
the server's `webchat-deploy.path` unit runs `deploy.sh`. The script deploys that commit, not
main's tip, and only when it is on main. A deploy that finds a newer commit written meanwhile runs
again. Root's 5-minute cron that deployed main is gone. Why: cron deployed main whether or not its
checks passed, and merges with an admin bypass land before CI runs. The container gets no access to
the server but that folder, so the worst it can do is redeploy a commit already on main. Cost: while
the Linux runner is down nothing deploys, until it is back or `sudo webchat-deploy` runs by hand.

### D-171: WebChat runs only on the owner's server

Status: Accepted 2026-11-30 in #340. It changes D-003, D-057 and D-123.

The owner hosts the only deployment, on their own server, as docs/hosting.md describes. The code
keeps no Vercel or Supabase path: no `api/index.ts` or `vercel.json`, no Vercel Blob store, no
`@vercel/*` package, and no Supabase Cron job. Files live in `FILES_DIR`. The server polls GitHub
and repeats urgent pushes on its own timers, and `GET /api/github/poll` and `GET /api/urgent/ring`
take only `CRON_SECRET`. Why: one owner runs one server, so the second host was code and rules
nobody ran. Cost: moving back to Vercel means writing that path again. A server that is down sends
no alerts, and one disk holds the database, the files and their nightly dumps.

### D-172: The order and times of messages and doc edits are not signed

Status: Accepted 2026-12-01 in #349.

The server gives each message and doc revision its id and time, and pages order and date them by
those. Neither goes into the signature, so this is a known exception to D-016. The README lists it.
Why: a server that can hold back a newer message or edit, which it always can, gets the same
reordering and rollback without changing an id, so a signed order would stop nothing. Only a signed
send time would add something, a time the server cannot backdate, and it would need rules for
offline sends and clock skew. Cost: a changed server can reorder messages, change the time one
shows, or serve a member's older edit as their newest, such as a review verdict that looks current.

### D-173: The desktop app installs with one line per system

Status: Accepted 2026-12-02 in #366 (R-081). Changed in #568: on macOS the line downloads the app as `.tar.xz` (D-224). Changed in #954: the agent's install line is gone (D-426).

Each release carries `install-desktop.sh` for macOS and Linux and `install-desktop.ps1` for Windows.
The release job writes the release's address over `@BASE@`, and the script takes the version from
the tag at its end, so `releases/latest/download/` always gives the newest app. The Mac and Linux
script puts the app in `~/Applications`, as you, with no password, like the agent (D-166); on macOS
it unpacks `WebChat-<version>-arm64.tar.xz`, half the disk image's size (D-224). The Windows script
runs the installer silently. Why: the hand install meant picking a file and, on a Mac, opening a
disk image and passing a warning. curl sets no quarantine, so the Mac opens the app without one.
Cost: the line checks no checksum; HTTPS from GitHub is all it trusts. A release whose desktop job
failed serves a line that cannot download, until the next release.

### D-174: An own-setup Claude Code turn turns on Claude in Chrome

Status: Superseded by D-426 in #954. Accepted 2026-12-02 in #370.

`claudeArgs` passes `--chrome` on the own-setup path only. A `claude -p` run loads the Claude in
Chrome tools only with that flag, so an agent turn lacked a browser the owner's terminal has. Why:
own setup runs as the owner's terminal does (D-157), and the owner already connected the
extension. Restricted runs keep only the lab's chrome-devtools-mcp (D-122), and talk-only turns
keep no tool (R-079). Cost: a turn can act in the owner's real Chrome, with their sign-ins. Each
site still asks the owner first in the extension. Without the extension, the flag adds nothing.

### D-175: A card's check names its verdict and holds only for the text it read

Status: Superseded by D-426 in #954. Accepted 2026-12-02 in #372. It changes D-116. Changed in #424: only a clear check that holds lets a card go on or run (D-194).

A draft's check says `clear`, `duplicate` or `conflict`; the agent keeps a verdict only when it
agrees with `related`. The page writes `Checked: 2026-12-02, conflict D-5, text 1a2b3c4d. …`: the
hash covers the title and body, bar the Checked, review and session lines. Any edit clears the
check, and a line without a verdict and hash counts for nothing. Open ideas and issues and Proposed
decisions show Unchecked until a check holds. A check runs only when an agent drafts a card or
someone presses Check again, and a board change never makes it stale: a run's first turn checks the
card again (D-118). Why: an empty `related` read as clean whether or not the agent looked, and a
check outlived any edit. Cost: every card checked before this shows Unchecked until checked again.

### D-176: A turn reads the board by its index, and asks for the items it needs

Status: Superseded by D-426 in #954. Accepted 2026-12-02 in #375. It changes D-116.

A check or conversation brief holds one line per held decision and card: its id, status and title.
It holds in full only the card under check and the items the card or the prompt names, and a
reply lists what changed since as index lines too. An answer asks for more with `read` (ids) and
`search` (words); the agent sends those items, or the index lines that match, in the same
session, and the model answers again, at most twice. Nothing goes to disk, so every harness reads
the board alike. The owner's signed brief still hashes the card and every held decision (D-105).
Why: WebChat's own board was about 220 KB, so each check began with some 55,000 tokens, as
Anthropic's guidance on context engineering warns against. Cost: a check may miss a decision
whose title hides that it bears on the card, and a read costs a round.

### D-177: In the desktop app, a folder picked in its own window connects at once

Status: Superseded by D-426 in #954. Accepted 2026-12-02 for R-082. It changes D-101 and D-168. Changed in #418.

Add folder in WebChat.app offers This computer. The main process opens Electron's folder window,
and writes the folder picked to its own agent's stdin, one line each. The agent marks it when it is
a checkout of a GitHub repository, and says so in the owner's chat, with no connect request. Only
the app holds that pipe, so neither the page, a harness nor another process can write a pick; the
page can only open the window. Elsewhere `pick` and `webchat-agent connect` still need approval.
The agent names its account to the app's page over the local channel, and the app passes that on
only from the agent it runs, so This computer is that agent however it was paired.
Why: someone picking a folder in the app's own window just said yes, so the approval added a click
and taught them to approve without reading. Cost: an app beside an install-line agent runs none,
so its button says to use that agent's. A page could open folder windows the owner did not ask for.

### D-178: A coding agent drives a test copy of the desktop app over DevTools

Status: Accepted 2026-12-02. It adds to D-168. Changed 2026-12-23 in #669: a test copy opens behind the other windows. Changed in #954: the app has no folder window and no agent (D-426).

An unpackaged app opens Chromium's DevTools on 127.0.0.1 at `WEBCHAT_DESKTOP_DEBUG_PORT`, and
chrome-devtools-mcp 1.13.0, the version package.json pins, connects with `--browserUrl`. A test copy
keeps its own data folder, `WebChat Dev`, or the one `--user-data-dir` names (#380). A packaged app
ignores the port, and these functions sit in `policy.ts`.
Why: a coding agent could not see or click the app, so Add folder went untested in Electron (R-082).
Cost: DevTools has no password, so any program of the owner can read the test copy's chats while it
runs. Only test accounts belong in it. With the port set, the window opens behind every other app's
and skips the splash (D-250), which gets no frames there. The owner works on the same screen, and
the app took their focus.

### D-179: On macOS, closing the desktop app's window hides it

Status: Accepted 2026-12-02 in #380. It adds to D-168.

On macOS, closing the window hides it, and only Quit (Cmd+Q or the app menu) ends the app. Clicking
the Dock icon shows the window again. The page keeps running while hidden, with background
throttling off, so its 10-second check-in goes on and it shows its own alerts when push is off. On
Windows and Linux closing still quits, since the app has no tray icon to bring it back. With its
throttling off, a hidden page still calls itself visible and focused, so the main process tells it
through the bridge when the window hides and shows, and the page counts a hidden window as away.
Otherwise a message right after closing was marked read with no alert.
Why: quitting on close stopped the owner's agent and every alert, which a Mac user does not expect
from a red close button.
Cost: a hidden page still checks in every 10 seconds and holds its memory until Quit.

### D-180: The server sends the built bundles compressed, made at build time

Status: Accepted 2026-12-02 in #386. Changed in #719: large API answers are compressed (D-272).

`npm run build` writes a brotli and a gzip copy of each JavaScript, CSS, SVG and JSON file in
`dist/client/assets` (`scripts/compress.ts`, Node's `zlib`). `server/app.ts` sends the brotli copy
to a browser that accepts it, else the gzip one, else the file itself, with `Vary: Accept-Encoding`
and the same year-long cache. The page and `sw.js` stay uncompressed.
Why: Lighthouse's mobile profile measured the sign-in screen at LCP 10.69 s uncompressed and 3.80 s
through a brotli proxy, for the same code. Tailscale Funnel passes bytes through as they are.
Cost: the build takes a few seconds longer and `dist/client` holds three copies of each bundle. A
bundle added outside `assets`, or after the server starts, goes out uncompressed.

### D-181: Screens use CSS Modules on D-083's variables, with no component library

Status: Accepted 2026-12-03 in #388 (R-083). Supersedes D-129. Changed in #652: the chat code loads later too (D-260).

A screen's styles live in a `.module.css` file next to it, inside `@layer app` with `styles.css`,
and name colors only through D-083's variables. Shared controls live in `client/src/ui/`, and
buttons are the global `.btn` classes. `styles/reset.css`, in a layer under the rest, keeps the
base Astryx's reset gave. Every screen after sign-in is `ChatLayout.tsx`, loaded with
`React.lazy`. CI fails when a first visit loads more than 120 kB brotli (`scripts/size-budget.mjs`).
Why: on Lighthouse's mobile profile, cold loads took LCP 3.80 s at sign-in and 4.12 s signed in
with Astryx, and now take 1.96 s and 2.40 s. A first visit loads 102.4 kB brotli, down from 422.6 kB.
Cost: the app owns its dialog, menu and form controls, and their accessibility, with no library
to update them.

### D-182: A teammate's mention runs only on a login billed per use

Status: Superseded by D-426 in #954. Accepted 2026-12-03 in #387. It changes D-169. Since #500 it applies to mentions of an agent only while `GROUPS.on`, which waits for a later version (D-169). No teammate's message reaches a bot or starts its turn (D-286).

A teammate's mention gets a talk-only turn only while the harness that answers says its login is
billed per use. For Claude Code that is an `authMethod` of `api_key`, `api_key_helper` or
`third_party` in `claude auth status`. A Claude subscription (`claude.ai`, or `oauth_token` from
`claude setup-token`) answers only its owner, and a login the adapter cannot read counts as one. The
owner's own mentions are unchanged. Hermes's warning tells the owner to give it an API key provider.
Why: Anthropic's Consumer Terms say "You also may not make your Account available to anyone else",
and its Usage Policy bans services that "route requests through consumer subscriptions". OpenAI's
and Antigravity's terms forbid sharing a plan in the same way.
Cost: on a subscription, teammates' mentions go unanswered, with no word to them. Since #568 the
check looks for the harnesses again first, so a login changed just now counts at once (D-224).

### D-183: The desktop app updates by hand on macOS

Status: Accepted 2026-12-03 in #389, for R-084. D-231 changes how macOS reads the feed. #794 rules out a paid Developer ID. Changed in #957: the Windows installer's name has no space (K-535).

A packaged app offers Check for Updates… in its menu: the app menu on macOS, Help elsewhere. On
Windows and Linux electron-updater still downloads an update and installs it on quit; the menu item
checks now and offers a restart. `desktop.yml` fails when a feed names a file that its build did not
make. On macOS the app downloads nothing itself. When the feed names a newer release, at start or
from the menu, it asks the owner, then runs that release's `install-desktop.sh`, which replaces
~/Applications/WebChat.app, and restarts. An app found elsewhere opens the release's page instead.
Why: Squirrel.Mac may refuse an ad-hoc signed update, and the install line is the road every Mac
copy came by (D-173). Cost: the update trusts GitHub's release over HTTPS, as the install line does,
without electron-updater's checksum. Instead of: an app signed with an Apple Developer ID, which
could update in place but costs money (K-99).

### D-186: The desktop app draws its own title bar on macOS

Status: Accepted 2026-12-03 in #394.

On macOS the window hides its title bar (`titleBarStyle: 'hidden'`) and keeps the traffic lights.
The preload tells the page `titleBar: true`, and the page draws a 40-pixel bar over the rail and
the frame: Toggle sidebar, Back, Forward and the open view's name. The bar drags the window and
its buttons do not. Before the chats load, and on the offline page, a 40-pixel strip drags it.
Windows and Linux keep the system's bar. Why: one bar in the page's own colors, as other Mac apps
draw, with history and the sidebar at hand. Cost: a new app showing a page from before this change
has no drag strip and the traffic lights sit over the rail, so the server ships first.

### D-184: Every request names its model and effort

Status: Superseded by D-426 in #954. Accepted 2026-12-03 in #393. Changed in #655: Claude Code discovers models dynamically. Changed in #690: `doctor` and setup list none.

The ask box never shows "Default": it picks a harness's first visible model and medium effort, or
its first effort, and signs both. Claude Code probes its CLI's `initialize` control request on
each harness lookup for full model ids and effort levels, falling back to `CLAUDE_MODELS` and
`CLAUDE_EFFORTS` if it fails or returns none; the page formats ids such as `claude-opus-5-5` as
Opus 5.5. Agent settings hides unchecked models in `SetupChoice.hiddenModels`, keeping new releases
shown and at least one model visible. A harness without models shows its name. Why: "Default" hid
what would run and a static list lagged releases. Cost: each lookup starts a short-lived `claude`
process, the owner's default is unused, and favorites with old aliases stop showing.

### D-185: Any folder joins as a workspace, listed to its owner sealed

Status: Superseded by D-426 in #954. Accepted 2026-12-03 in #392, for R-085. It changes D-101 and D-103. Changed in #419: New project is the only way a folder joins (D-193).

A folder the owner picks for New project (D-193), in the page or the desktop app, always joins as a
workspace: a random id under `workspaces/`, never tied to a team's repository. Only a clone, a checkout picked
through **Use my folder…** (D-108), or an approved request that names a repository from `webchat-agent connect` in its first checkout, makes
that repository's `repos/` mark, which card runs, pulls and clones use. Any other approved folder is a
workspace too. The agent sends its owner the list, sealed, when it changes; the check-in leaves
workspaces out. A prompt may sign a workspace instead of a repository, and runs in its folder in
the owner's own setup only. Why: the pane is T3 Code's half of WebChat, where a person opens a
folder on a machine. Cost: a workspace has no board, card runs or drafts. A new list is one more
quiet message in the owner's chat. Card runs cannot pick a workspace yet.

### D-187: People see teams, the code keeps projects

Status: Accepted 2026-12-03 in #397.

Every word a person reads says "team" where it said "project": the sidebar, dialogs, error messages,
push text, agent answers and the README. The code, the API routes, the database, push `kind` values
and the `webchat.project` storage key keep `project`. Why: students already call their coursework a
"project", so the old word named two things, and the feature holds the people who do that work
together. "Group projects" in the sense of coursework stays. Cost: code and UI use two words for one
thing, so a new string must say "team" while its variable says `project`. Renaming the schema and
routes would need a migration and break agents on older releases.

### D-188: People see projects, the code keeps workspaces

Status: Superseded by D-426 in #954. Accepted 2026-12-03 in #398.

Every word a person reads about a folder connected on its own says "project" where it said
"workspace": the Coding agents sidebar heading and the agent's answers. The code, the sealed
`workspaces` list, the `workspace` prompt field and the agent's `workspaces/` folder keep
`workspace`. Why: D-187 freed "project" on screen, and a student's project is a folder of their own
work, apart from a team's repository. Cost: as with D-187, code and screens use two words for one
thing. Renaming the sealed fields would break agents and pages on older releases.

### D-189: A team's pull requests are its linked repositories' own

Status: Accepted 2026-12-03 in #401. Changed in #666: the page shows all of them, not the last 30.

A team's Pull requests page and badge show the pull requests of the repositories it links (D-050),
and a team that links none shows a banner. Without the GitHub App no team can link, so the page
shows all of the user's. Each poll reads every open one, up to 300 a repository, and then the 30
finished ones that changed last, with GitHub's count: one that merges in between is in both lists,
never in neither. Show more reads the next 30 with the viewer's token, and the server keeps none of
those. The page opens on All; For you leaves the user's own and those they approved or are asked to
review. Why: other teams' work mixed in, and one search of 30 hid an open pull request once 30
others changed. Cost: a poll asks GitHub at least twice per repository, and reads at most 10 an
account. A repository no team links shows nowhere. Instead of: a search, which ends at 1,000
results; keeping them all on the server, which each check of the page would then load.

### D-190: The box shows how much of the plan's limits is used

Status: Superseded by D-426 in #954. Accepted 2026-12-03 in #400. Changed in #919: Codex reports its limits too, and the agent keeps the last ones (D-424).

Under the session's floating box, the usage chip shows the share of the plan's 5-hour limit used,
with the weekly share in its label. The agent reads both from Claude Code's `rate_limit_event`
line, whose `unifiedWindows` hold each window's `utilization` as a fraction; Claude Code 2.1.337
sends them though its docs leave them out. They travel sealed in the session's `about` as `limits`,
percentages from 0 to 100. A line with neither window goes once to the agent's log (K-101). No
test runs the installed Claude Code: its result hung on a sign-in, the network and the plan's use,
and CI skipped it (#572). Why: what stops a session is the plan's limit, not its context. Cost:
ACP agents show no chip; a change to that line still hides it for Claude Code, but with
a warning. The documented `usage_report` stays unused: it is experimental and arrives only for a
`/usage` prompt, which would add a turn to every live session.

### D-191: The board is the only place, and no repository keeps a copy

Status: Partly superseded by D-426 in #954: a card moves only by hand, and no command finds a board; the board stays the only place. Accepted 2026-12-03 in #412 (R-086). Supersedes D-117. Changed in #918: a drafted change moves a card too (D-104).

A team's roadmap and decisions live only on its board. The agent no longer imports a repository's
entries, writes `docs/roadmap.md` and `docs/decisions.md` to `agent/board`, turns proposal files into
drafts, or reads `Claims K-12` from open pull requests. A card moves through its run's reports (D-100,
D-118), by hand, and by a change its owner adds (D-104). The Pull requests page and `webchat-agent
card` find a team's board through the repositories the team links (D-050), not a link on the board.
Copy as Markdown stays the export. This repository keeps its own files by hand (D-163). Why: students
use only the board, and agents in WebChat read the decisions and taken numbers from it (D-116). The
copy served only readers outside WebChat, needed the owner's laptop awake, and put card text on GitHub
in plain text. Cost: nobody outside WebChat sees a team's cards, and a pull request opened outside a
run never moves its card. An old `agent/board` draft stays open until its owner closes it. Without the
GitHub App no team links a repository, so neither the page nor the command finds a board.

### D-192: People see "machine", never "laptop"

Status: Superseded by D-426 in #954. Accepted 2026-12-03 in #418.

Every word a person reads about where an agent runs says "machine": the pages, the desktop app,
the agent's answers and its command line. The agent's `laptop` data folder, the code's names and
the prompts the agent writes for a harness keep "laptop". Why: an agent also runs on a desktop or a
server, and Add folder, New project and the approval banners name the place a folder lives. Cost:
code and screens use two words for one thing, as D-188 does, and the README still says "laptop".

### D-193: A project names one or more folders on one machine

Status: Superseded by D-426 in #954. Accepted 2026-12-03 in #419, for R-088. It changes D-185.

New project takes a name, a machine and folders on it, the first one main. Each folder joins as
before, picked in the app or approved, so the agent holds it as a workspace. Create sends the
owner's signed `project`, which names the main workspace, the name and the others. The agent writes
`project.json` beside the main mark only when every folder is connected and in no other project.
Its sealed list then carries `name` and `also`. A chat starts in the main folder and gets the others
through each harness: `--add-dir` for Claude Code and Antigravity, Codex's `writable_roots`. Hermes
drops ACP's `additionalDirectories`, so it refuses a project of several folders. Why: a student's
project spans folders, and a folder's name says little. New project is the only way a folder joins:
the pane's Add folder is gone, and with it Forget. Cost: a project lives on one machine, an agy
older than its `--add-dir` fails to start in one, and the pane cannot forget a folder. The pane lists a project only once Create names it: a folder picked in the open dialog is held back from the list, though the agent holds it already (K-125).

### D-194: Only a card a check cleared goes on the board, is taken or runs

Status: Superseded by D-426 in #954. Accepted 2026-12-03 in #424, for R-089. It changes D-116 and D-175. Changed by D-239: a card that names what it changes is clear of it.

`addCard` saves a new card, a pick or a take moves one, and a run starts only while its Checked line
holds and says `clear` (`checkBlock`). `duplicate`, `conflict`, an edit since the check or no check
blocks it, and only a new clear check lifts it: no override. A draft that is not clear waits, and
form fields edited after the agent's draft go on unchecked. The page and the agent's `cardRefusal`
hold it, since the server cannot read a card. An ask to mark a card ready and an overlap choice no
longer change the check's hash. Why: a warning let a teammate add or run a card that repeats or goes
against the board. Cost: a team with no linked agent cannot add a card, every card checked before
D-175 waits for Check again, a hand edit stops a card until checked, and anyone can still type a
Checked line by hand.

### D-195: The box offers a folder's files after `@` and the harness's commands after `/`

Status: Superseded by D-426 in #954. Accepted 2026-12-04 in #442.

When `@` or `/` opens an offer, the page sends its owner's signed `files` ask, naming a repository
or a workspace, at most once a minute per folder. An agent at level 1024 answers with a quiet sealed
`fileList`: the folder's paths, folders first and the shallowest first, as many as fit 20,000 bytes,
and the commands each linked harness's newest turn offered, kept in `setup.json`. The page filters
them as the owner types and puts the path in the prompt as `@path`. Why: the owner names files the
way their terminal does, and a new chat offers commands before its session starts. Cost: a large
repository lists only its upper levels, so a deep file is reached through its folder, and commands
show only once a turn of that harness ran on the laptop.

### D-196: A folder joins a team for its owner alone, by a sealed note

Status: Superseded by D-426 in #954. Accepted 2026-12-04 in #444, for R-090.

The owner connects one of their agent's workspaces to a team with a quiet sealed `link` note,
`{ workspace, team, on }`, in their chat with the agent. The newest note per workspace and team
wins, and `on: false` disconnects. Only the owner's pages read it: the agent ignores it and already
takes a question that names both a team and a workspace. Why: the folder is the owner's own copy,
so it must not show to teammates, and a note syncs every device of the owner's without the server
learning anything. Cost: a link lives in the agent's chat, so removing the agent forgets every link.

### D-197: A question's files ride in its sealed prompt, and the agent keeps them apart

Status: Superseded by D-426 in #954. Accepted 2026-12-04 in #447, for R-092.

The page uploads each attached file as R-005 does, then sends the prompt or reply with `files`, their
sealed `FileDTO`s, at most 10. The send names every upload in `fileIds`, so the server keeps them.
An agent at level 2048 downloads each, refuses one whose bytes do not match its type, and saves it
under its own `attachments/<conversation>/`, never in a connected folder. That folder joins the
turn's `also` folders, and the prompt lists the paths. The conversation's end removes it. Why: the
owner's checkout stays clean, and every harness reads files through its own tools. Cost: a harness
that takes one folder, such as Hermes, refuses a turn with files; a retry after an hour finds the
uploads gone; the server sees how many files a prompt names.

### D-198: A team keeps its context in a library doc, and its owner approves each skill

Status: Superseded by D-426 in #954. Accepted 2026-12-04 in #446, for R-091. Changed 2026-12-23 in #680: Claude Code loads nothing from the files' folder. Changed 2026-12-26 in #843, for K-327: a tick names the owner it counts for. Changed 2026-12-26 in #860: the owner approves in a window with the skill's files (D-364).

A team's library is its oldest doc in #general marked `context`, one section per entry: a file, a
folder or a skill (a folder with `SKILL.md` at its top). An entry's files go back to back in one
`keep` upload, which never expires, outlives its uploader and goes only when a member deletes it, at
most 15 MB a team. Any member adds, replaces or removes. A skill counts only in the owner's own
newest revision of its section that says `approved`, so a teammate's change waits while agents keep
the old version. Each member ticks skills by sealed `use` notes that name the owner, and the page
signs the ticked ids and that person into the prompt. Both count only while that person owns the
team, since only the server says who does. An own-setup question in the team gets the files to read
and the ticked approved skills as the plugin `team`, on a harness that declares it; others get only
the files' path. The files' folder is a permission setting, as `--add-dir` loads a `.claude` in it
unapproved. Why: one upload per entry stays under the rate limit, and a doc brings revisions, locks
and sync with no new table. Cost: card runs and talk-only turns get none of it yet, a chat keeps the
ticks of its first prompt, and a library two pages make at once hides the newer. After a handover
each member ticks again, as for a tick from before #843, which names nobody.

### D-199: A card run takes a model, an effort and a permission mode from its brief

Status: Superseded by D-426 in #954. Accepted 2026-12-04 in #451 for R-094. It changes D-165's rule that a card run uses Auto. Changed in #679: an ACP agent's models survive a restart. Changed in #685: Antigravity's are there before its first session, each with its own levels. Changed in #686: a change of thinking levels alone reaches the picker too.

The card's Start brief offers the ask box's model button and shield. The request signs `model`,
`effort` and `mode`, which every turn of the run takes, fix rounds too; no mode still means Auto.
The runner rechecks model and effort against `offers()`, as for a conversation. Only an agent whose
level has `AGENT_LEVEL.runControls` gets them, since an older one would run in Auto unseen. An
own-setup ACP turn sets each through `session/set_config_option`, only to a value its session
lists: categories `mode`, `model` and `thought_level`, `acceptEdits` as `accept-edits`. ACP lists
models only in a session, and levels only for its current model: the adapter keeps both on disk,
each model with its own levels, and a turn that changes either sends the owner a `setupState`.
An agent whose row has `listing` fills the list from a session in a temporary folder, with no prompt
or sign-in. Why: Antigravity asked before every action, lost its models at each restart, had none on
a new machine and showed efforts a model lacks. Cost: a mode a harness lacks runs its own, and so
does a kept model since removed. A listing takes up to 10 s; a failed one is retried at a restart.

### D-200: A finished run's draft stays watched after someone else pushes

Status: Superseded by D-426 in #954. Accepted 2026-12-04 in #454 for K-104. It changes R-042's rule that watching ends on such a push. #587 (D-238) lets a clean merge of the base through.

When someone else's commit lands on a finished run's draft, the agent marks the draft `handed`,
tells the owner once in a `note` report, and runs no more rounds on it, for CI, conflicts or
reviews alike. It still looks at the draft's state, without its folder or harness, and reports
`merged` or `closed`, which move the card as before. A head that only merges the base in, cleanly,
as the landing line's update and GitHub's Update branch make it, is nobody's work (`Keep.updates`):
the agent takes it as the draft's head, and the next round fast-forwards its worktree to it. An
unfinished run still ends on any push, since it cannot go on from someone else's commits. Why: the
`ended` report moves no card, so a merge after Update branch left the card Running, and a failure
the landing line finds needs the run's fix round. Cost: the agent keeps asking GitHub about a draft
it will never fix, until it merges or closes. The tree check needs git 2.38's `merge-tree
--write-tree`; with an older git every push hands the draft off.

### D-201: Visible pages hear a ring over Server-Sent Events

Status: Accepted 2026-12-04 in #455, for Q-1, built by R-095 in #456. It changes D-004 and rule 4. Changed in #719: a message ends the pause between two looks (D-272). Changed in #954: only pages hold a stream (D-426).

A page holds one `GET /api/events` stream while its tab is visible. The server writes `ring`, with
no content, to an account's streams when its sync fingerprint changes, and a comment every 25
seconds. A ring only starts a `POST /api/sync`, which stays the only road for content. A dropped
stream reconnects with a growing delay and checks in once. The intervals of D-004 keep running, so a
ring only ends the wait early: a check-in is also presence and attention (D-007), which lapse after
45 s to 2 min. Hidden tabs keep Web Push. Why: an agent waits 7.6 s on average for a request, and a
visible tab up to 15 s for a board edit. A ring takes about 0.2 s over the network, and Funnel held
53 streams open 16 minutes with no buffering. WebSockets would add a package for a direction nothing
needs yet. Cost: about 5 KB of memory per stream, held in the one process (D-171). The server learns
when each device holds a stream, which docs/security.md must list. Each ring costs a check-in, one
round trip more than sending content.

### D-202: The server merges a pull request on its viewer's click

Status: Accepted 2026-12-05 in #460, for R-097. It changes D-033. The agent merges only on its owner's words (D-257). #587 (D-238) adds Land, which merges later. Changed 2026-12-23 in #680: a merge names the commit. Changed 2026-12-25: the token also writes reviews on a click (R-37).

A pull request's details (R-096) hold GitHub's merge box — Ready for review, Merge, Merge when ready
and Land (D-238) — and a Review form (Approve, Comment, Request changes; only Comment on the
viewer's own pull request). The server calls GitHub's GraphQL API with the viewer's token, so GitHub
records them as the actor and its rules decide. Each merge and review names the head commit the page
showed, so a branch that moved is refused (for reviews, the server checks the head first; for Merge
when ready, GitHub checks only at the click). GitHub's refusal shows as it is. Why: finishing a
review or merge in WebChat avoids switching to GitHub. Cost: the `repo` token writes merges and
reviews on a click, and the server sees each review's text (D-020), so a changed server could merge
or review as anyone who connected GitHub. Merges and reviews each have their own rate limit of 20
per 15 minutes per person.

### D-203: A decision's status is one of six words, and CI checks it

Status: Accepted 2026-12-05 in #463. It changes D-063 and D-090.

A decision's `Status:` line starts with Proposed, Accepted, Superseded, Partly superseded, Dropped
or Reverted. Proposed is only for a decision no pull request has built yet; the pull request that
builds it writes Accepted, with the date and its number. The id check of D-063 fails an entry
whose status starts with any other word. An entry may end with an `Instead of:` line that names
what was ruled out and why. Code and rules cite a decision by its id, never by a file name. Why:
an audit on 2026-12-05 found 53 built decisions still marked Proposed, one superseded entry that
seven rule lines relied on, and 151 comments that named proposal files folded into this file
(D-163). Few entries said what they rejected, so an agent could propose it again.

Cost: the check reads the first word only, so it cannot tell a built decision from a Proposed one.
It does not check D-090's 12 lines, which every entry keeps since #465.

### D-204: The repository lives in Hzxon-Organization, and main takes merges through a queue

Status: Accepted 2026-12-05 in #467. It answers Q-9 and replaces D-076's strict rule.

The repository is `Hzxon-Organization/webchat`. "Protect main" takes pull requests through
GitHub's merge queue, squash only, which runs `checks` and `overlap` on top of main and the queue
ahead. Every required check runs on `merge_group`; `overlap` skips there and counts as passed.
The agent, the desktop app, the install lines and `deploy/setup.sh` name the new address.
Why: without a queue, each merge put every open pull request behind. 167 of 457 merged main by
hand, 236 times, and 81 of those merges conflicted. GitHub offers the queue only to an
organization's repository. Cost: agents and apps from before this release reach their updates
through GitHub's redirect from `Hzxon/webchat`, so no repository may take that name again.
Instead of: staying a personal repository, which kept the manual Update branch on every merge.

### D-205: A pull request joins the merge queue when it is marked ready

Status: Accepted 2026-12-05 in #472. Changed in #480 (K-116): an event policy allows the trigger, and the key lives in a main-only environment. Changed in #499: a push after a conflict queues again.

`auto-queue.yml` runs `gh pr merge --auto --squash` when a pull request of this repository is
marked ready, so marking it ready is the owner's go. The queue drops a pull request with a conflict
and turns auto-merge off, so a push to a ready one queues it again when the queue's last word on it
was that conflict. A fork's pull request is never queued, because main needs no approval. It acts with a GitHub App's token, from `QUEUE_APP_CLIENT_ID` and
`QUEUE_APP_PRIVATE_KEY`: GitHub starts no workflow for what `GITHUB_TOKEN` causes, so the queue's
checks, main's deploy (D-170) and Release Please would not run. It runs on `pull_request_target`,
which an Actions event policy must allow on a public repository, so main's copy holds the key.
The key sits in the environment `queue`, which only main may use, so no branch's workflow reads it.
Why: the owner queued each pull request by hand. Cost: an agent must not mark a pull request ready
before the owner's go, and the policy allows `pull_request_target` for every workflow.
Instead of: `GITHUB_TOKEN`, which needs no App but starts none of those workflows.

### D-206: A check reads a small board in full, and a big one by an index with excerpts

Status: Superseded by D-426 in #954. Accepted 2026-12-05 in #475. Changed in #485: the model names an overlap as the talk shows one. Changed in #501:
an own conversation's first brief asks for at most two searches of the fetched ref per topic (R-101).
Measured in #487 (D-210). Changed in #505: D-216 keeps the budget and the excerpt. It changes D-176.

A check's brief, for a draft, Check again or a run, holds every held decision and card in full
while their bytes fit `BOARD.budget`, with no read rule. A bigger board goes as D-176's index, each
line with the first 150 characters of its body. The mode is the session's first brief's: a reply
in a full session holds what changed in full while it fits. The board and the code are one
problem, a map, a way to navigate and a budget; in-turn board tools wait for a board the index
fails (D-216). A
conversation's brief also tells the model to name an overlap as soon as the talk shows one, as
advice; the verdict still comes only with a draft. Why: the model read in full only what a title
or a search word led to, so a duplicate with a vague title or in another language passed as clear.
Cost: a full board rides in every turn of its session. On a 16-item board, D-210's test set found
the index, even by titles alone, as right as the full board, with one read round and about as many
bytes; the budget and the excerpt wait for a board near the budget (R-102). A session resumed from
a terminal keeps no board; a compacted one gets it again (D-217). An early silence clears nothing.
bytes, and D-216 found the same on a board near the budget. A session resumed from
a terminal, or compacted, keeps no board. An early silence clears nothing.
Instead of: a scan model, which needs a trigger, a second model and a tool-less turn on each harness.

### D-207: An own-setup turn checks against the fetched default branch

Status: Superseded by D-426 in #954. Accepted 2026-12-05 in #475. It changes D-102 and D-157. Changed in #895: a chat's worktree starts at the fetched commit (D-401).

A conversation in the owner's own setup works in their folder as it stands, or in a worktree of it
(D-401). Each turn fetches the repository's default branch into that folder's `refs/remotes` only,
as a restricted turn does, and the first brief names that ref and commit to check a draft against. A
chat's worktree starts at that commit, and a project's folder is fetched only for that start.
Nothing moves the owner's branch or files. Why: with the sandbox off, every check of a draft, Check
again too, read whatever branch the checkout held, and its verdict gates the card with no override
(D-194). Cost: an own turn needs GitHub and fails offline, as a restricted one does. The model may
still read the working tree, since the brief only names the ref.

### D-208: A check may name a file of the code as related

Status: Superseded by D-426 in #954. Accepted 2026-12-05 in #476. It changes D-116 and D-175. Changed by D-239: code that does otherwise today is the work, not a conflict.

A draft's `related` may name a file or folder by its path from the repository root, such as
`src/push.ts`. The agent keeps a path only when the default branch fetched for the turn holds it,
checked in the keyholder's own clone with `git cat-file`. A duplicate path reads "Already in the
code", a conflict "The code goes against it", and both block as D-194 does. A card whose every
related id is code says to mark it Done. Why: a draft for work main already does said clear,
since `related` named only cards, decisions and pull requests. Cost: the path is checked only at
the turn; a later rename leaves the Checked line naming a file that is gone.
Instead of: a `done` verdict, which repeats duplicate-plus-path and still leaves conflict-with-code to the path form.

### D-209: A release stays a draft until its files are on it

Status: Accepted 2026-12-05 in #483, for K-118. Changed in #954: no agent is built, so the install lines have a job of their own (D-426).

Release Please creates each release as a draft with its tag (`draft` and `force-tag-creation` in
`release-please-config.json`). A `publish` job in `release-please.yml` publishes it and marks it
latest once the installers and desktop jobs end, even when one failed. Why: 0.31.0 went public two
minutes before its `latest-mac.yml`, and a 0.30.0 app that checked then said it could not reach
GitHub. The desktop updater and the install lines follow the latest release, so a release without
its files broke both. Cost: a release reaches users only after its slowest build, about 4 minutes.
Instead of: treating a missing feed file as no update in the app, which still left the install lines
broken.

### D-210: No test or script starts a real coding agent

Status: Superseded by D-426 in #954. Accepted 2026-12-06 in #487, for R-098. Changed in #768: the board eval is gone. Changed in
#886: it covers starting the program at all, and Hermes.

Tests use stand-ins for Claude Code, Codex, Antigravity and Hermes, and a person tries the real one
in the app (D-406). No test, script or agent starts a real one to test WebChat, not even for its
version. An agent that is paired looks for them by itself, so run one for a test only as D-395 does.
`npm run eval:board` used to run checks and talks on fixed boards through the real Claude Code
(#487, #503, #505). D-206 and D-216 keep what it measured, and `test/boardFixture.ts` keeps its
small board for D-212. Why: it ran on whatever login Claude Code had, a personal subscription too,
while Anthropic asks developers who build a product to use an API key. One run of its nine cases
took up to 108 requests. Cost: nothing shows whether a change to a brief makes a check's verdict
worse, and that verdict gates a card with no override (D-194).
Instead of: an eval that takes only an API key, which is still a paid test to keep up.

### D-211: The server asks GitHub which commit of main to deploy

Status: Accepted 2026-12-07 in #491. It changes D-170 and D-137.

A timer on the server runs `deploy.sh` every 2 minutes. The script asks GitHub's API for the newest
push to main whose `ci` run passed, and deploys that commit when it is on main. CI has no `deploy`
job, and no job runs on the owner's machines. Why: the owner moved the server to a new VPS, and the
Linux runner in its LXD container would have had to move too, for one job that writes a commit id.
The repository is public, so the call needs no token, and nothing from GitHub reaches the server.
Cost: a deploy starts up to 2 minutes after CI passes. A caller without a token gets 60 calls an
hour from GitHub and the timer uses 30, so a deploy by hand still fits; when GitHub is down,
nothing deploys.
Instead of: moving the runner, whose LXD, registration and shared folder the owner keeps for nothing else.

### D-212: CI holds the briefs to a byte budget on a fixed board

Status: Superseded by D-426 in #954. Accepted 2026-12-07 in #496, for R-100. Changed in #768: no eval runs beside it.

`test/board.test.ts` builds the check and draft briefs, with the board in full and as an index, on
the board in `test/boardFixture.ts`. It fails when one holds more bytes than `BRIEF_BYTES` allows.
Each budget is the brief's size when it was set, so any growth fails. Why: the briefs are what the
model reads in every turn, and D-206's longer index lines went unnoticed. Cost: a pull request that
grows a brief raises its budget by hand, and a shrink leaves slack until someone lowers it. The test
measures size, never what the model does (D-210).

### D-213: A terminal's session goes on in WebChat, for each coding agent that lists them

Status: Superseded by D-426 in #954. Accepted 2026-12-07 in #504, for R-072. Changed in #893, for R-36: the switch `TERMINAL` is gone, and Codex lists too.

A linked harness with the knob `sessions`, in own setup, answers the one ask with a `sessionList`
of its own: Claude Code and Codex. The level says `terminals` only while one does, and the page
offers the list only on that bit: an agent from before #893 says `sessions` and answers nothing. A
list holds only what the program marks as a terminal's, the `entrypoint` `cli` in Claude Code's
session file and Codex's source kind `cli`, so WebChat's own sessions take none of the ten places.
One that cannot be read says `failed`, never no sessions. A picked session's turns say
`Turn.resume` `'terminal'`: the id is the harness's own, and Codex resumes it as a thread. A session
that its harness no longer finds, whose folder is no longer connected, or that an open conversation
holds fails with one sentence. The list says to close the session in the terminal first. Why: work
from a terminal had to start again here. Cost: both marks are the programs' own and undocumented,
so check them after an update. An editor's session is not listed, and a terminal can still write.
Instead of: a record of the ids WebChat started, which ends when it forgets a conversation.

### D-214: The board check's test set runs talks with tools in a fixture repository

Status: Superseded by D-210 in #768: the eval is gone. Accepted 2026-12-07 in #503, for R-103.

`npm run eval:board -- --code` runs talks of several turns, each three times, with R-101's search
line and without it. Its fixture's main has moved past the owner's branch: one commit with a
neutral subject puts the work in files whose names do not say it, among some 40 others, so only a
search of main's contents finds it. The brief is an own conversation's, but the turn runs in the
Claude Code adapter's restricted setup, with tools in WebChat's sandbox and none of the owner's
settings, hooks, CLAUDE.md or MCP servers; the eval approves each command the sandbox asks about.
The report says per turn whether the reply names main's file, whether it ran `git grep` on main,
its tool calls and its seconds. Why: D-210's talk-only turns cannot read code. Cost: the sandbox
is not the owner's setup, and a reply finds the work only when it names the file's path.
Instead of: the owner's own setup, whose hooks, CLAUDE.md and MCP servers would change the answers.

### D-215: On Windows the agent's pipe has a random name, and the agent proves its key

Status: Superseded by D-426 in #954. Accepted 2026-12-08 in #507, for K-98. It changes D-168.

On Windows the agent picks a new pipe name and a 32-byte key at each start, and writes both to
`pipe` in its folder, which only the owner's profile reads. A client sends a nonce in its hello,
and the keyholder answers with the HMAC of it under the key. The CLI, the desktop app's check for a
running agent and its page channel heed only a keyholder that proves itself. Why: a name derived
from the folder let any local account make the pipe first, so the app started no agent and talked
to theirs. A pipe's default DACL lets another account read at most, and the agent writes nothing
before a hello, which `test/pipe.test.ts` checks as a second account on desktop.yml's Windows
runner. Cost: every hello carries a nonce, and on Windows a client reads `pipe` at each connection.
Instead of: an explicit DACL, which Node cannot set on a pipe without a native module.

### D-216: A board near the budget keeps the budget and the excerpt

Status: Superseded by D-426 in #954. Accepted 2026-12-08 in #505, for R-102. It changes D-206. Changed in #768: the eval is gone.

`BOARD.budget` stays 40,000 bytes and the index's excerpt 150 characters. #505 ran seven cases of
the eval D-210 removed on a fixed board of 124 items, 37 KB, with items near each case that settle
none. On Sonnet and Haiku, 28 checks in full and 28 as an index missed no repeat or conflict. The
index named every related item but D-1 in one case, whose verdict was still right. Sonnet blocked no
clear card; Haiku blocked the two twin cards in both modes alike. The index took one read round and
saved about a quarter of the bytes and 10 to 15% of the peak tokens. Why: D-206's numbers were
guesses, measured only on a 16-item board. Cost: no board over the budget was measured, so a bigger
budget may hold as well. Board tools in the turn stay unbuilt. With this board in D-214's talks,
R-101's line still sent both models to grep main in every turn, naming the work in 17 of 18 against
18 without a board; with no line, 10 of 18 against 17. Turns took 6 s more.
Instead of: a bigger budget, which nothing has measured yet.

### D-218: A merged revert reopens the run's card

Status: Superseded by D-426 in #954. Accepted 2026-12-08 in #513, for K-80. It changes D-118.

The owner's agent keeps each merged run's pull request and merge commit in `merged.json` for 90
days. Every 10 minutes, one search a repository lists merged pull requests whose body says
`Reverts repo#N` or `This reverts commit <sha>` of one of them. It then sends a `reverted` report
on that run's request, naming the revert, once. The owner's page moves the card from `Done in` or
`Fixed in` that pull request to `Open: reverted by repo#M`, under its lock, once per report, as for
D-118's other moves. The agent writes nothing to the board. Cost: only a run of this agent is
watched, so a card finished by hand or by a teammate's run stays Done after a revert, and a revert
that lands after 90 days is missed. A revert of the revert does not close the card again.
Instead of: reading `Done in` statuses on the board, which would find cards finished by hand, but
needs no request to report on and so no way to reach the owner's page.
### D-217: A compacted talk gets its rules and its board again, once

Status: Superseded by D-426 in #954. Accepted 2026-12-08 in #512, for K-122. It changes D-206.

Claude Code writes a `system` line with `subtype` `compact_boundary` into its stream-json output
when it compacts a session, by hand or on its own (read live in 2.1.337, and in its docs). When a
turn's stream holds one, the plugin forgets what the conversation `seen`, so its next reply holds
the rules and the board as a terminal session's first reply does (K-119, D-206). The reply after
that holds neither. The line crosses the agent's socket as a `compacted` notice. Why: a talk sends
its rules once, and a summary may drop them, the check and R-101's search with them. Cost: the
board, in full or as its index, once per compaction. Codex and ACP agents give no such line, so
their talks still lose the rules.
Instead of: the rules on every reply, which crowd the context and prompt a search each turn (R-101).

### D-219: The agents sidebar lists every team's sessions, by state

Status: Superseded by D-247 (#613). Accepted 2026-12-08 in #536, for R-105. It changes R-038's
list. Changed in #603: no menu picks a team or project. Changed in #611 (R-122): a gear menu
replaces the foot and the bell.

The Coding agents sidebar shows every session of every team and folder project, each with its
team's tile or a folder. `threadGroup` in `client/src/agents.ts` sorts them: Waiting for you,
Working, Done (an answer, a draft, a failure, a stop) and Settled (ended, done, no longer holds, or
a merged pull request), which folds into one line with its count. A search looks everywhere. The
box picks the team. Connect agent, Agent settings and New project are in the gear menu of the
sidebar's head, which has no bell, since Waiting for you lists those sessions. Its status line shows
only while the agent is not online. A folder's Disconnect is in the box's folder picker. Why: the folding tree grew without end and mixed finished sessions with live ones,
and a scope menu as the title looked like the team switcher but only filtered. Cost: with many
teams, the Working and Done groups mix them, told apart only by the tile. D-253 adds a Settle
button.

### D-220: A release job stuck in the queue gets its run cancelled and rerun

Status: Accepted 2026-12-08 in #537. Changed in #550: a job GitHub cancelled counts as stuck, and `publish` waits for the watchdog.

A `watchdog` job in `release-please.yml` polls the run's jobs every minute. When GitHub has
cancelled one, or one has been queued for over 15 minutes, it starts `unstick.yml`, which cancels
the run, waits for it to end and reruns its failed jobs. The watchdog fails as it does that, so it
runs again in the next attempt, and `publish`, which needs it, stays out until then. It stays out
of the third attempt, which publishes what it has. `publish` runs on `!cancelled()`.
Why: GitHub is short of macOS arm64 runners and cancels a job no runner took for 15 minutes, and
only that job. The first watchdog waited for a longer queue, never saw one, and 0.35.2 went out
without its Mac files. A queued job has no timeout, and a run cannot rerun itself. Cost: a release
cancelled by hand stays a draft until someone reruns it, and a rerun may meet the same shortage.
Instead of: a cron that hunts stuck runs, which bills a runner every few minutes all day.

### D-221: A check shows its verdict in words and what it read by source

Status: Superseded by D-426 in #954. Accepted 2026-12-08 in #548. It changes D-175.

An agent's check answers `sources`: the commit, files, decisions, cards and open pull requests it
read. The agent writes them as the Checked line's text with `sourcesLine`, such as "Code at bb6e0c3:
a.ts. Decisions: D-150.", so the line's form and hash stay as D-175 has them. A draft, the new card
form and a card's peek show a clear verdict as a sentence, and fold what the check read under
Code, Decisions, Cards and Pull requests. A line from before reads as the agent wrote it.
Why: the agent's own line, with commit, line numbers and ranges, was a log nobody could read, so
people skipped the check. Cost: line numbers are gone, and a long check shows "N more".
Instead of: "Checked against the code and the board", true of every check, so it tells nothing.

### D-222: An agent offers its choices as options, and its steps stream

Status: Superseded by D-426 in #954. Accepted 2026-12-09 in #555. It changes R-072's open edits and tool calls. Changed in #611
(R-122): the steps stream one line per action, and a finished turn folds. Changed in #620 (R-125):
an edit shows its diff, ten rows long (D-252). Changed in #636: an answer reads in parts. Changed in
#671, #674 for ACP agents and #739 for Codex: the working line names what runs now.

A check that asks and a conversation's answer may carry two to four `options`, sealed beside the
words, each at most 200 characters. The pane shows the newest one's as a numbered form above the
box while the thread waits, and a pick sends that option's text as the owner's reply. Fenced code
shows in a code box with its language and a copy button. A session's steps show the way Claude
Code's terminal does: one line per action, its result on a ⎿ line under it, cut to three lines and
"… +N lines". Steps stand a line apart. An answer shows at the size of the steps above it, with its
blocks well apart and more space above a heading than below it. It has two heading styles, so a
skim needs no more: `#` and `##` are headings, and `###` and deeper, or a line of only bold words,
are sub-headings at the text's size. Reads and searches in a row share one line, the agent's words
stay open, thinking sits behind "Thought", and a plan reads as a checklist. A finished turn folds
into one "✻ Worked for" line above its answer; the running turn stays open, with a "✻ Working…" line
under it. That line names the command or edit that Claude Code or an ACP agent runs now, or the
command Codex runs (`about.doing`), or says "Thinking…" in the desktop app. A command with no
description shows the programs it ran (`commandName`): seven in ten of Claude Code's have none, and
no ACP agent's or Codex's has. Codex's shows as the script alone, without the shell that ran it.
Why: owners typed back choices the agent had just written, a long run alternated open narration with
fold lines, and an answer's paragraphs, lists and bold lines ran together 8px apart. Cost: an older
turn's steps take a click to see, and an older agent sends no options.
Instead of: reading choices out of the reply's prose, which breaks on any wording the page did
not expect.

### D-223: Words between an agent and its owner are never cut

Status: Superseded by D-426 in #954. Accepted 2026-12-09 in #554. Changed 2026-12-28 in #943: a doc's section and a new card keep a long text too (K-515).

What a harness writes for its owner, and what the owner writes for it, arrives whole or not at
all. A run's report sends its text in messages as long as an agent's may be (D-124); what one
cannot hold goes ahead of it as `note` reports marked `more`, which move no state and which the
page joins to it (`Runs.report`). The pane and the chat's run card show a report's text, never its
`note`, which only says the report has words and may be cut. A message box and the summary box
keep a text that is too long and refuse to send it, with how far it is over (`tooLong`). Text with
a real limit is marked "…" by `clip`, never sliced: a card draft's body, a status line a stale
check offers, and a hand over's summary, which the harness is asked to keep within one message.
Why: the harness's session keeps the whole text, so an owner who said go had read half a plan
(K-133); three fixes that only moved the cut did not end it. Cost: the chat's run card shows the
report's whole sentence, long ones too. Instead of: a larger limit, which only moves the cut.

### D-224: The desktop app carries one runtime and shows its page first

Status: Partly superseded by D-426 in #954: the app carries no agent and no second runtime; it still shows its page first. Accepted 2026-12-11 in #568 (R-109). It changes D-168 and D-173.

A packaged app ships its agent as one script, `webchat-agent.mjs`, and runs it on its own Electron
with `ELECTRON_RUN_AS_NODE`, on macOS the helper; the 146 MB program with Node inside is gone, on
Windows since #834 (D-342). The agent starts once the page has loaded, on the PATH of its last start,
and the channel's first tries come every 25 ms. The update library loads at the first check, and
Chromium keeps only English. On macOS the install line downloads the app as `.tar.xz`. An agent
looks for its harnesses every ten minutes, or when Settings, a pairing or a teammate asks. Why:
against 0.35.4 on an Apple silicon Mac, the download went from 164 MB to 79 MB, the app from 418 MB
to 263 MB, the chats show 1.1 s after launch, not 1.5 s, and the agent answers at 1.2 s, not 3.0 s.

Cost: the agent's code must run on Electron's Node, now 24, so CI's `build` job runs its tests there too
(K-149). The Mac job packs for five more minutes.

### D-225: A screen's code loads without Suspense

Status: Accepted 2026-12-11 in #568 (R-109).

Code that loads at first use loads through `lazily` in `client/src/lazily.tsx`: a component that
shows its fallback, loads its code in an effect, then draws it. Nothing in the page uses React's
`lazy` or `Suspense`, and `test/panes.test.ts` fails when something does. Why: React shows what
replaces a Suspense fallback only 300 ms after the fallback, so that a spinner does not flicker, and
`lazy` shows the fallback even for code that has loaded. The store is read with
`useSyncExternalStore`, whose updates no transition holds back. So the chats showed 0.3 s after they
were ready, and so did the first opening of the board, a doc, the agents and the pull requests.
Measured on a reload, the chats show after 47 ms, not 358, and the board opens in 10 ms, not 307.

Cost: a fallback may show for one frame. A pane whose code fails to load keeps its fallback, where
React threw. Instead of: a transition around each change of pane, which the store's updates end.

### D-226: The page's audio context runs only around a sound

Status: Accepted 2026-12-11 in #568 (R-109). Changed in #782 (K-150): browsers too, and in #810 (K-215).

`client/src/alerts.ts` resumes its audio context for a sound and suspends it five seconds after the
last one. Why: left running, it cost the desktop app at rest 1.5 s of processor time a minute, not
0.3 s. A browser locks audio until the first click, or until the finger lifts from the first touch,
and lifts that lock once for each context. A later click starts the context only when the last start
never settled or the browser calls it interrupted. No click makes one in the desktop app, whose
audio is never locked. A sound's tones start only once the context runs, and at most one sound waits
for that, a ring before a message: tones on a locked context all wait at the same moment of its
clock, so the first click played them together, several times too loud. That click now drops a
message that waited, and gives one ring if an urgent one still rings, even when it dismisses it.

Cost: a sound starts some milliseconds later, while the output opens. A message that came before the
first click is never heard.

### D-227: The desktop app starts no agent that has neither an account nor a code

Status: Superseded by D-426 in #954. Accepted 2026-12-11 in #568 (R-109). It changes D-168.

The app starts its agent when the agent's folder holds an account, the file `accountFile` in
`agent/socket.ts` names, or when the page hands it a pairing code. With neither it starts none, at
launch and after the agent has exited. Why: such an agent can only wait. A code reaches it by a new
start alone, which the page asks the app for, so nothing is lost by not waiting. It still ran for
every owner who never paired one, as a fifth process. Measured at rest with no agent paired, the app
holds 140 MB in four processes, where 0.35.4 held 163 MB in five.

Cost: the app knows where the agent keeps its account. If that file moved without `accountFile`, a
paired agent would never start in the app. `webchat-agent setup` reads the same name, so its tests
fail first.

### D-228: The Mac app ships without Chromium's software Vulkan

Status: Accepted 2026-12-11 in #568 (R-109).

`desktop/afterPack.mjs` takes `libvk_swiftshader.dylib` and `vk_swiftshader_icd.json` out of the Mac
app before it is signed. Why: SwiftShader draws WebGL and WebGPU on the processor, where no graphics
card can. The page asks for neither, and Chromium has not turned to it by itself since version 139.
It is 16 MB: the app on disk went from 263 MB to 247 MB, and its download from 79 MB to 75 MB. The
app was tried with the graphics card on and with `--disable-gpu`: the page draws the same, and with
the card off the app that still held the file offered no WebGL either.

Cost: a page that starts to use WebGL or WebGPU needs the file back, for a Mac whose graphics card
cannot draw them. The build stops when Electron moves the file. Instead of: the same cut on Windows
and Linux, where the app was not tried without it.

### D-229: The install line stores the Mac app compressed on disk

Status: Accepted 2026-12-11 in #568 (R-109). It changes D-224.

On macOS `install-desktop.sh` copies the app into ~/Applications through the system's `aa`, which
stores each file with APFS compression, LZBITMAP. A macOS whose `aa` cannot do that gets a plain
copy. Why: Electron's framework is one file of 206 MB. Compressed, the app takes 123 MB, not 247 MB,
which is 29% of what 0.35.4 took. It launches no slower. On an 8 GB Mac, launched in turns with
other apps, the chats showed after 881 ms against 928 ms for a plain copy. Launched back to back
they showed after 493 ms against 495 ms.

Cost: the install takes 0.7 s longer, and an app dragged from the DMG stays plain. Instead of: LZVN,
the same size and 0.1 s slower at each launch in turns; LZFSE and zlib (`tar --hfsCompression`),
0.07 s and 0.28 s slower again.

### D-230: The page's first check-in and key database start with its code

Status: Accepted 2026-12-11 in #568 (R-109). It adds to D-224. Changed in #652: the chat code starts loading here too (D-260). Changed in #719: the chats of the last launch show before the answer (D-273). Changed in #954: the local channel is gone (D-426).

`client/src/main.tsx` sends the first check-in and opens the key database as the page's code starts,
ahead of the first draw. `api.bootstrap` hands that answer to its first ask only, which stays at
mount in `startChat`. Why: after a launch the draw takes 15 ms and the key database 30 ms to open,
and the check-in waited for one after the other. In the desktop app, launched back to back, the
chats show after 475 ms, not 516 ms, and in turns with other apps after 747 ms, not 795 ms.

Cost: the page changes in every browser and was tried in Chromium only. Instead of: loading the
signed-in layout's code early, which gained nothing (518 ms against 521 ms); and loading the Mac
page before its window is built, which gained 25 ms alone and 5 ms beside this, and had `main.ts`
do a window's work for its page by hand.

### D-231: On macOS the app reads the newest release's version itself

Status: Accepted 2026-12-11 in #568 (R-109). It changes D-183 and D-224.

On macOS `checkForUpdates` fetches the release's `latest-mac.yml` with Electron's `net`, takes the
version from its `version:` line (`feedVersion`) and compares it with its own (`laterVersion`). The
install line then runs as before (D-183). `electron-updater` no longer loads there; Windows and
Linux keep it, since it downloads and installs for them. Why: on macOS the library only read that
one line, and once loaded it held 4 MB in the app's main process, 55 MB against 52 MB in five
launches each.

Cost: the feed's form is electron-builder's, so a change to its first lines needs `feedVersion`
changed too. Only three plain numbers count as a version, so a pre-release would read as no answer.

### D-232: The agent asks servers over `node:http`, loaded without an import

Status: Superseded by D-426 in #954. Accepted 2026-12-11 in #568 (R-109). It adds to D-224. Changed in #951: `Api` reads brotli (D-425).

`send` in `agent/api.ts` is the agent's one way to ask a server, over `node:http` and `node:https`,
and no file of the agent calls `fetch`. The agent takes `node:http` from `process.getBuiltinModule`,
as `http` in `agent/api.ts`, never through `import`. Why: an import reads every export of
`node:http`, and three of them (`WebSocket`, `CloseEvent`, `MessageEvent`) load undici, Node's fetch
library. On Electron's Node an idle process holds 12 MB, 13 MB after a request over `node:http`,
18 MB once undici is loaded and 20 MB after one `fetch`; on Node 26 it holds 11, 15, 20 and 35 MB.
The app's agent holds 21 MB at rest, not 23 MB, and run from source on Node 26 it holds 35 MB, not
48 MB. A test loads the agent's code and fails when undici loads or a file calls `fetch`.

Cost: `send` follows no redirect, and the server sends the agent none. Only `Api` unpacks an answer.
`getBuiltinModule` needs Node 22.3.

### D-233: On macOS the page clears what it drew before the app's window hides

Status: Accepted 2026-12-11 in #568 (R-109). It adds to D-179.

A close makes the window clear at once, tells the page it is hidden, and hides the window 100 ms
later. Told so, the page sets `visibility: hidden` on its root; shown again, it takes that off and
gives the focus back to the element that had it. Why: what the page drew stays in the graphics
process, and Chromium frees it only as a frame without it is drawn, which a hidden window never
draws. With a chat open the app held 203 to 230 MB, 58 to 84 MB of it there; closed it holds 163 MB
and 20 MB. On the list of chats it held 166 MB, and closed it holds 140 to 147 MB.

Cost: a window shown again draws its page one or two frames later, 25 ms in the test. Hiding the
app with Cmd+H frees nothing, since the page hears of it once the window is hidden. Not seen by
eye: the test read the window's state, the page's focus and its scroll place, not the screen.

### D-234: On macOS a closed window gives up its page, and the app hears the rings

Status: Accepted 2026-12-11 in #569 (R-110). It adds to D-179 and D-201, and to D-049.

From a close on, the main process holds `GET /api/events` itself, with the session's cookie. After
2 minutes with no ring it asks the hidden page to go. The page checks in, and agrees only when that
brought everything and nothing would be lost; a draft stays on the device (D-051). The app closes
the window with `close()`, and with no window a ring or a new connection builds a hidden one. A
page leaves its cursor and the messages it handled above it as it unloads, and the next one starts
there, so what came between alerts once. A page learns before its code runs whether its window
shows. Why: with no page the app holds 91 to 96 MB, where its closed window held 130 to 163 MB. An
idle account hears no ring, and a teammate who comes and goes rings twice, 60 s apart.
Cost: a window opened again loads like a launch and loses its scroll place. With no page a message
alerts after 0.6 to 1.1 s, and its page lives 3 minutes. A lively team's page never goes. Waking
from sleep builds a page that may find nothing. Cmd+H gives up nothing.
Instead of: the main process checking in and alerting itself, which needs the keys outside the page.

### D-235: CI runs the tests on a Postgres too

Status: Accepted 2026-12-11 in #572. Changed in #757 (K-179) and #960. It adds to D-006 and D-076.

The `test` job starts Postgres 18, the version production runs, and hands its address to `npm test`
as `WEBCHAT_TEST_DATABASE_URL`. A test that only a real Postgres can run reads it: without it the
test skips on a laptop and fails on GitHub's runners. One that holds a transaction open while another
request writes would wait forever on PGlite, so it takes `skipWithoutPostgres`. A test that passes on PGlite whatever the code
does, such as a write that races a deletion, gives `createTestApp` `freshDatabase`: it runs on that
Postgres on GitHub, and fails there without the address. Why: PGlite runs one transaction at a time,
so a race shows only on Postgres. Cost: each run that tests pulls the image and waits for the
database, 7 s in its first run. The image is named by its tag, not a digest, so it follows 18's
fixes; the container gets no token and no secret.
Instead of: a `services:` block, which starts for a change to the docs alone too (D-076); the
runner's own PostgreSQL, which is not production's version.

### D-236: Pairing a machine again replaces its old agent, once the new one checks in

Status: Superseded by D-426 in #954. Accepted 2026-12-12 in #576. It adds to D-093.

An agent that pairs over an account file of the same server names that account, sealed under the
pairing code. The owner's page counts the name only when it is one of the owner's own agents, says
which agent goes, and removes it once the new agent has checked in. Why: each new pairing left the
old account in every team, where it kept getting the key of every new chat (rule 5), and Runs on
listed one machine twice. Sealed, the server cannot choose which agent goes; it only learns which
one went. A torn file, a file of another server, or a pairing the machine never finished removes
nothing. Cost: the owner's conversations with the old agent are deleted with it, which the approval
says. A page closed before the new agent checks in leaves the old one, to remove under Your agents.
Instead of: removing it at the approval, which loses a working agent when the machine never takes
the new account; the server removing it, which would let the server pick an agent to delete.

### D-237: Finished items are rows of their own file, in id order

Status: Accepted 2026-12-13 in #579 (K-158). It changes D-076 and D-163.

The Done table moved from `docs/roadmap.md` to `docs/roadmap-done.md`, which takes the union merge
driver, as its rows are only added. A pull request that finishes an item adds its row where its id
sorts, by letter and then by number, and `scripts/claim.sh` reads the table there. Why: each row
went at the table's end, so any two open pull requests that finished items met there. Since #474,
branches merged main 34 times where two items' rows met; in id order, 30 of those merge cleanly.
GitHub's merges, the queue's included, ignore merge drivers, so only the order spares the queue;
the union driver spares an author's merge of main. Cost: two items whose ids sort side by side
still conflict on GitHub, and a union merge may leave their rows out of order. The table no longer
lists items in the order they landed. A new entry's number must miss this file's rows too.
Instead of: the union driver alone, which GitHub ignores; a file per finished item, which never
conflicts but makes 218 files of the table.

### D-238: The server lands pull requests one at a time, tested on the newest base

Status: Accepted 2026-12-13 in #587, for R-112. It changes D-200 and D-202. Changed 2026-12-23 in #680: the line keeps the commit its presser saw.

Land in the merge box puts a pull request at the end of the server's line for its repository and
base, with the commit the page showed. Every 20 seconds the server looks at the front of each line
with the presser's token: when the base moved, it merges the base into the branch and keeps that
merge as the commit; then it waits for its checks and merges exactly it. Anyone else's push, failed
checks, a conflict, a missing approval or GitHub's refusal take it out of the line, and an event
says why. So does a fork's branch that is behind, since GitHub names no commit for its update.
Anyone who can open the pull request can take it out too, and the event then names them. A
base with GitHub's merge queue gets no Land. Why: a personal account's repository has no merge queue
(D-204), so two pull requests that pass apart could break the base together, and code pushed after
the press would merge unread. Cost: each land waits for a full CI run after the one ahead, a head
with no checks waits 2 minutes, and the update is a push to the branch, so D-200 changed. Instead
of: Update branch by hand before each merge (D-204), `updatePullRequestBranch`, whose commit is
unknown.

### D-239: A card that says what it changes does not go against it

Status: Superseded by D-426 in #954. Accepted 2026-12-19 in #595. It changes D-194 and D-208.

A check calls a conflict only what a card goes against without saying so. A card whose text names
it, as `Changes: D-12`, is clear of it, and the check's hash binds that line. Code that does
otherwise today is the work, never a conflict. In the new card form an unstated conflict drafts
nothing and asks once, with options; the owner's yes puts the line in the card. A decision or rule
only a repository file holds is named by that file's path. The form holds one card: the run drafts
the decision's change. Check card waits until the fields change after the agent read them. Why:
every card that changes behavior was blocked on what it changes, and got on only when the agent
called it clear anyway. Cost: the yes is one click, and the model writes the line; anyone who can
edit a card, a teammate too, can type the line and lift a conflict D-194 blocked, seen only on the
card. A path names a file, not its entry. The check's briefs changed without a board eval run.
Instead of: an override, which D-194 rules out; a form that adds a card with its decision.

### D-240: The Pull requests pane is a transit map, grouped by whose move it is

Status: Accepted 2026-12-19. Changed in #666: Done holds the merged and the closed ones.

Each pull request rides one line of five stops: Draft, Checks, Review, Ready and Merged. Its
author's face is the train, at the first stop it has not cleared, ringed red when held there and in
the accent while checks run. Conflicts hold it wherever it is. Rows group by whose move it is: Your
move (a review asks for the user, or their own pull request is held or clear to merge), Stopped, On
the way and Done, which counts what GitHub calls closed. A closed one stays at the stop it had
reached and says so. Four counts over the map filter to one group. Why: three lanes of Draft, Ready
and Merged said where a pull request was, not what it waited for, so a failed check looked like a
passing one. Cost: no Board and List switch, no sort, show or fold menus per lane. The grouping is
the page's own, from the lists the server already sends.
Instead of: keeping the lanes and adding a chip per blocker, which already showed and was missed.

### D-241: The desktop app holds teams in tabs

Status: Accepted 2026-12-19 in #598. Changed in #602 (R-115): tabs drag, reopen and list. Changed in #954: a tab holds only a team (D-426).

In the desktop app the title bar holds tabs. A tab holds one team, with its channels, docs, board
and pull requests; a chat never opens one. A move to another team changes the open tab, unless that
one has a tab, which it jumps to. Each tab keeps its own Back and Forward, which start over when it
changes team. A tab drags to another place. The tabs come back after a restart, per account, from
local storage. Cmd+W closes the tab and Shift+Cmd+W the window; Cmd+Q asks before it quits, since a
quit stops the alerts. Shift+Cmd+T reopens the tab closed last, at its place and with its history,
until the page goes. A menu at the end of the bar lists them all once they do not fit.
Why: a student is in several teams at once, and each switch took the rail, a sidebar and a search.
Cost: a quit takes one more click, and a restart loses each tab's history and the closed tabs.
Instead of: one Back and Forward for the window, which would walk a tab into another team's; a menu
of only the hidden tabs, which would measure each tab.

### D-242: Code comments only for behavior we cannot change

Status: Accepted 2026-12-19 in #600.

A code comment states only what the code cannot say and we cannot change: how a browser, vendor,
platform or protocol behaves, such as Safari's 16px zoom or GitHub's API limits. Our own reasons
live in a decision, a test or a name; a surprise in our own code is fixed in the code. The pull
request that made this deleted about 7,700 comment lines and kept about 185. Why: a comment on our
own choices drifts from the code it explains, and this log already holds the reasons. Cost: code no
longer points at the decision behind it, so a reader greps this log for the symbol instead.
Instead of: comments on why our code is the way it is, which AGENTS.md asked for until now.

### D-243: Cmd+T opens a launcher bar

Status: Accepted 2026-12-19 in #601. Changed in #954: it opens teams only, and starts no session (D-426).

In the desktop app, Cmd+T and the + button open a bar over the window, after Alfred on macOS, with
no dimmed backdrop. It opens on the six teams most recently active. Typing searches them all, up to
eight: a title that starts with the text, then a word that does, then the text anywhere. A row shows
a team's unread count and its tab. Return opens it in a new tab or its own, Option+Return in the
open tab, Cmd+1 to Cmd+9 a row, and the Right arrow lists a team's #general, board and pull
requests.
Why: R-113's menu had no search, and Cmd+T reads as "new". Cost: a modal over the window, where
Cmd+1 to Cmd+9 pick a row.
Instead of: a centered palette with sections, a new tab page or a wider menu, sketched and turned
down.

### D-244: A card's peek offers one step at a time

Status: Accepted 2026-12-19 in #605, for R-117. Changed in #954: a card has no check, and its peek no run beside it, so it is 720 pixels wide (D-426). Changed in #955: no move is closed (D-427).

The peek shows the card's next step as its one button, with its hint. **Move to…** beside it lists
every other lane. Reviews are rows of the card's facts. A card's face shows its assignee, or a
dashed circle for nobody. Why: greyed buttons stood beside the one a person could press. Cost: a
side move, such as Mark ready from In review, takes two clicks. Instead of: renaming `Idea` and
`Open` to Inbox in a card's text, which is the board's format.

### D-245: Each place in the chat pane shows once

Status: Accepted 2026-12-19 in #607, for R-118. Changed in #954: a team has no Context (D-426).

A chat's header holds Search and a More menu: Members and Add people for a group, Mute, and the
security codes. A team's members open only from the sidebar's Members row. The team menu holds
GitHub repositories, and no longer opens the members as the team's settings. The notifications
warning is one line that opens the bell's dialog and closes with its ×; the account's dot stays.
Why: members opened from three places, the header showed five icons of equal weight, and the warning
filled the top of the sidebar. Cost: Mute and the security codes take two clicks.

### D-246: A session's code counts per project and is sealed in its first message

Status: Superseded by D-426 in #954. Accepted 2026-12-19 in #610, for R-121.

Each of the owner's sessions shows a code such as `WEB-7`: its project's prefix and a number that
counts per team or folder project, or `S` with neither. `sessionCodes` in `client/src/agents.ts`
counts once every agent chat's whole history is in (D-133), in the order of the first messages'
ids. A new question or card run seals the next code in its prompt or request. Sealed prefixes are
kept first; a sealed number holds unless an earlier session took it, and then takes the next one. A
prefix is the name's initials or first three letters, then more letters or a digit, so no two of
the owner's projects share one. Why: the owner remembers a session, and finds it, by its code.
Cost: no code shows until the history is in, and older sessions count by order, so theirs move when
an older one goes. Instead of: a counter on the server, which would see when each session starts.

### D-247: The agents sidebar lists Done first, with waiting sessions at its top, and folds each group

Status: Superseded by D-426 in #954. Accepted 2026-12-20 in #613, for R-6. Changed in #638 (R-10) and in #712: a paused run waits (K-168). It supersedes D-219's order.

The Coding agents sidebar shows every session of every team and folder project, in Done, Working,
then Settled. Done opens with the sessions that wait for the owner, with the warning icon and their
state label, then answers, drafts and failures. A paused run waits too, whether it paused by itself
or the owner stopped it (D-136), and both say Paused. `threadGroup` in `client/src/agents.ts` still
returns `waiting` apart; only `AgentsView` joins it to Done. Each group folds into one line with its
name and count: Done counts every session in it. Done and Working start open, Settled closed, and
the browser keeps each choice in `localStorage` as `webchat.agentsFold.<group>`. A search shows every
group's rows and leaves what was saved alone. The rest of D-219 holds: the box picks the team, the
gear menu holds Connect agent, Agent settings and New project, and there is no bell. Why: a long
group should not push the rest away. Cost: a folded Done hides the waiting sessions behind its count.
Instead of: merging the groups in `threadGroup`, which tests and other callers read apart.

### D-248: A session's Claude Code outlives its answer while background tasks run

Status: Superseded by D-426 in #954. Accepted 2026-12-20 in #616 and #619, for R-123. Changed in #695 (subagents), #698 and #705 (Stop), #727 (order), and #869 (a failure in a group).

Claude Code starts a turn of its own when a background command ends or a Monitor sees an event. Its
steps and answer go through the turn's `later` sink into the thread, as the owner's turns do, and
wait until the owner's turn has sent its own answer. A failed one tells a group no more than a failed
mention does (D-169). The process stays while a task runs or such a
turn is open. Stop during a turn interrupts that turn and
keeps the process and its shell tasks, and says that a second Stop ends them. The process still
closes when the turn has not ended in 5 seconds, on a card run's Stop, and on Stop with no turn
running. An interrupt also ends background subagents: an `initialize` request with
`perTaskStopAffordance` would spare them, but it promises a stop for each task, and WebChat has one
for all. A card run lists no tasks, since no turn of its own would clear them. A watched card draft
sends its checks, conflicts and review as `about.watch` on the card's `events`. Why: a watch that
ended after 10 minutes, an answer nobody read and a dev server that died with a Stop broke what the
owner asked for. Cost: a session with a long task keeps its process.
Instead of: a new run report kind for the watch, which boards, alerts and chats would have to skip.

### D-249: Appearance is set per device, in one Settings dialog

Status: Accepted 2026-12-20 in #617, for R-124. It changes D-083's one accent and 860px column. Changed in #954: the agent rows and the agent text size are gone (D-426).

The account menu opens Settings: Appearance, Notifications and Account, and a row that opens Pull
request alerts. Appearance holds the color scheme, five accent themes, contrast, chat width,
density, reduce motion, the interface font and size, the code font and size, and word wrap.
`appearance.ts` keeps each choice in localStorage and sets it on `<html>`. A palette or accent in
`base.css` applies to any element that names it, so a card previews its own scheme. Font sizes are
in `rem`, so the interface size scales the root. Contrast mixes `--text` into `--line` and
`--muted`. Fonts stay the system's. Why: the theme sat alone in a menu, and one place keeps settings
findable as they grow. Cost: a choice does not follow the account to another device.
Instead of: keeping them on the account, which needs a migration and a change to the sync
fingerprint; CSS `zoom` for text, which scales every box and the positions menus measure; and custom
themes, which need a color editor and contrast checks.

### D-250: The desktop window opens across the screen behind an ASCII warp jump

Status: Accepted 2026-12-20 in #618.

The window opens on the primary display's work area, every time, so it spans the screen's width
without going full screen; the app no longer keeps the size it closed at. A window built to show
lays `splashPage` from `desktop/splash.ts` over the page in a `WebContentsView`, while the page
loads under it. ASCII stars stretch into streaks as the warp starts, the chat bubble's dots shoot
in from the edges, and it turns orange by 1.05 s. The warp runs until the page has loaded; then
`leave()` brakes it and fades the splash in 0.45 s. A hidden window gets none, and Reduce Motion
shows the still logo. Why: the owner wants the start to feel fast; a slow gather and a storm with
flashes were dropped. Cost: every visible start shows the page at least 1.5 s after it opens, and
the splash draws in a second renderer while the page loads.
Instead of: a splash window of its own, which would open and close a second window.

### D-251: The logo is a brush W behind a shield visor

Status: Accepted 2026-12-20, from the owner's pick among sketches.

The mark is a red `#e3261b` brush W in a thin reticle, with a chrome-rimmed shield visor across
it, on `#0d0c0a`. `client/public/favicon.svg` is its only source, drawn in the sketch's own 560 px
coordinates. `npm run icons` renders it with resvg into the installed-app, maskable, Apple touch
and badge PNGs, and the desktop app takes `icon-512.png`. The W is the letter of Permanent Marker
(Apache 2.0), turned to outlines, so no page loads the font. Why: WebChat moved from a chat app to
agentic software work, and the chat bubble no longer said that. Cost: the red is the logo's own,
not the interface accent, and below 32 px the reticle fades. A dev dependency renders the icons.
Instead of: a flat redraw that the old hand-written rasterizer could fill, which lost the sketch.

### D-252: An edit's step carries its hunks, and diffs show as Claude Code shows them

Status: Partly superseded by D-426 in #954: no agent's steps show; a `diff` fence still does so. Accepted 2026-12-20 in #620, for R-125. It changes D-222's three-line cut for an edit.

A Claude Code edit's step waits for its result, as a command's does, and its `detail` becomes the
`structuredPatch` Claude Code reports: unified hunks with line numbers and three lines around each
change. `cutStep` keeps an edit's head, so the first hunk keeps its header. `codeRows` reads hunks,
Codex's unified diff, an older agent's `- ` and `+ ` lines, which it diffs by line, and a new
file's text. `ui/DiffTable` shows a line number, a sign, a red or green row and the changed words,
in D-249's code font, size and wrap: ten rows of a step, then "… +N lines", and the whole of a
`diff` or `patch` fence in Markdown, read by `patchRows`. Words are marked until a diff has spent
a million cells of LCS. Why: a one-word change in a ten-line edit showed ten red and ten green
lines with no place in the file, and the cut hid the change. Cost: an edit shows once it lands, a
failed one shows its texts as before, and an edit cut at 4,000 characters counts only its rows.
Instead of: finding the line in the file at the tool call, which races the edit itself.

### D-253: The owner settles or unsettles a session from its sidebar row

Status: Superseded by D-426 in #954. Accepted 2026-12-20. It changes D-219, which ruled a Settle button out. Changed in #673: a card run settles while it says Working (K-162).

A row in the Coding agents sidebar ends in Settle, or in Unsettle in the Settled group; a question
that is Working has neither. A Working card run has Settle, since it may wait for a report that
never comes, and a question ends after a day. Settling stops no run, and its next report brings it
back. With a pointer it shows only while the pointer is over the row, or a key focuses it. A touch
screen has no hover, so the button sits under the row, and a swipe left slides the row off it; a
swipe right puts it back. It sends the owner's signed `dismissed` note, which a proposal's Dismiss
also sends; Unsettle adds `undo`. `threadsOf` keeps the newest note as `settle`, and `threadGroup`
lets it decide Settled until a newer turn, such as a reply, comes after it. An unsettled session
stays out of Settled after its day ends or its pull request merges. The agent ignores the note. Why:
finished sessions piled up in Done for a day, and an early settle needs a way back. Cost: a phone's
button is hidden until a swipe, which nothing on screen tells.
Instead of: a new content field, which would need its own reader when `dismissed` says the same;
the button always shown on a touch screen, which crowds every row.

### D-254: The watch row tells freshness from the agent's presence

Status: Superseded by D-426 in #954. Accepted 2026-12-20 in #626, for R-126. It adds to D-248's watch line. Changed in #922: with Antigravity, failed checks and conflicts wait for the go too (D-422).

A card's "Watching the draft" row says the agent checks every minute while its seat is online, and
"Not watching the draft" with the last line it sent while it is not. The row names what the agent
does on its own, failed checks and conflicts in three rounds at most, and that a review waits for
the owner's go. Once someone else pushes, the agent sends `WATCH_HANDED` once, and the row drops
the rules it no longer follows. Why: the line changes only with the draft, so a quiet watch looked
the same as an agent that went offline days ago. Cost: the row trusts the 2-minute presence of
R-066, so it says nothing of a watch that fails while the agent still checks in.
Instead of: a line on each poll with its time, which would send a message a minute per draft.

### D-255: An overlapping run stacks by itself unless the overlap is a shared contract

Status: Superseded by D-426 in #954. Accepted 2026-12-20 in #628, for R-8. It changes D-128. Since #632 a landed parent restacks the draft (D-256).

A card run whose files overlap a lower-numbered draft's stacks on it at once when no shared file is
a contract: its body gains `Stacked on #N`, it merges that draft's branch and goes on. Its owner
gets a run note; the agent writes nothing on the other card (D-104). `CONTRACTS` in
`shared/overlap.ts` lists `shared/types/`, `server/migrations/` and `shared/e2ee.ts`, which holds
the signed fields. A contract overlap keeps D-128's wait for the owners' wait, stack or fold. A run
stacks on one draft: it also goes after the drafts its parent names, and any other overlap waits.
Why: most overlaps are small edits git merges cleanly, and a wait for a teammate's word held a
two-minute card for hours. Cost: a stacked draft shows its parent's work and merges only after it.
When the parent closes unmerged, or a restack conflicts, its owner rebases it by hand.
Fold comes up only for a contract, and a path the list misses lets a contract change stack.
Instead of: removing the gate, which lets two runs rewrite one contract at once.

### D-256: A stacked draft restacks by a merge commit when its parent lands

Status: Superseded by D-426 in #954. Accepted 2026-12-20 in #632, for R-9. It changes D-092.

When a finished card run's draft says `Stacked on #N` and #N merges, the agent restacks it with no
owner's word. `goOn` keeps the parent's tip it took. `Keep.restack` builds, with `git merge-tree
--merge-base` at the last parent commit the draft holds, the default branch plus the run's own
changes, commits it on the draft's head and the default branch, and pushes a fast-forward, never
forced. The diff then holds only the run's files. A conflict, or a parent closed unmerged, pushes
nothing and tells the owner in a run note. Why: a rebase needs a forced push, which could drop a
teammate's commits; a merge only adds a commit built from the accepted head and the default
branch, as Land's update does (D-238). Cost: the keyholder pushes one commit no bundle carried, and
the branch keeps the parent's commits under a merge, which the squash hides. It needs git 2.40, and
a draft stacked before #632 kept no tip: either restacks nothing.
Instead of: a forced push after `scripts/restack.sh`, which changes D-092.

### D-257: An agent marks its draft ready or merges it on its owner's words

Status: Superseded by D-426 in #954. Accepted 2026-12-20 in #633. It changes D-167 and D-202.

When the owner's words in a card's thread ask the agent to mark its draft ready or to merge it, the
fix round's brief has the harness run `gh pr ready` or `gh pr merge` on that pull request. The
harness uses the owner's own `gh` login (D-167), so GitHub's permissions are the only gate: a login
that may merge in the repository merges, and one that may not gets GitHub's refusal in the round's
note. WebChat adds no check of its own, as the merge box adds none (D-202). A merge moves the card
through the agent's `merged` report, as a merge on GitHub does. Without those words the agent never
marks ready or merges. Why: one click sent the owner to GitHub or the details pane. Cost: a model
reads the words, so a misread could merge. Where ready queues a merge (D-205), asking is the go.
Instead of: an answer field the keyholder acts on, which every harness's answer schema would need.

### D-258: The Coding agents pane shows up to four sessions in a grid

Status: Superseded by D-426 in #954. Accepted 2026-12-20 in #635, for R-127. It changes D-241.

On a window at least 1100 px wide, the Panes menu in the agents sidebar shows one session, two side
by side or four in a grid. Each pane is the one `AgentThread` with its own head. A click or focus in
a pane focuses it, and `agentThread` is the focused pane's session, so everything that reads it
follows the focus. A click on a session in the sidebar opens it in the focused pane, or focuses the
pane that shows it; Cmd-click still takes it to a tab. A numbered question takes keys only in the
focused pane. The grid's hash is `#/grid/<id>/<focus>/<panes>`. Its tab key is `session:grid:<id>`,
so a session's tab becomes the grid it starts, and Back walks the grid's own changes. A narrower
window shows the focused pane alone. Why: the owner watches several sessions at once. Cost: four
threads render on every check-in, and a pane of about 575 × 427 px shows only a session's end.
Instead of: each pane in a tab of its own, which would make a focus change jump between tabs.

### D-259: A page of messages opens in a worker, and an unchanged row is not drawn again

Status: Accepted 2026-12-22 in #651. It changes D-133. Changed in #954: no agent history loads first (D-426).

More than 25 messages at once are checked and decrypted in up to four copies of `unseal.worker.ts`,
25 or more each, which end after 10 idle seconds; fewer, or those of one that fails, open on the
page. A check-in keeps the objects it repeats, and a chat's rows are `memo`. A chat opened again
draws its newest 50 messages. The page loads the first page of the 8 newest chats, or of a chat the
pointer reaches, and 1.5 s after the layout shows, the other panes' code. Why: Chromium checks a
signature on the page's thread, 0.15 ms each, and each message drew every row. In a chat of 1,000
messages, in Chrome at a quarter of an M1's speed, a key typed went from 138 to 34 ms and a message
sent from 368 to 96 ms. Cost: up to 8 more requests at each load, one per chat the pointer crosses,
and 60 kB of code a visit may not use. Instead of: `content-visibility` on rows, 56 ms a key; the
newest rows drawn first, which made a session finish 100 ms later.

### D-260: The sign-in page loads no chat code, and nothing blocks its first draw

Status: Accepted 2026-12-22 in #652. It changes D-181 and D-230. Changed in #661: React is gone (D-263).

`loadChatCode` in `client/src/api.ts` loads the store, the key ring and the check-ins. `main.tsx` calls
it at once on a device that holds an account's keys. Without keys, `App.tsx` first waits for the
first check-in, and a visitor with no session gets the sign-in form, which loads it as they type.
The build preloads the entry and its style sheet, and `main.tsx` draws once the sheet is on. The page
asks `GET /api/bootstrap?page`, which answers 204 without a session cookie; without `page` it stays a
401, on which an agent signs in again. Why: PageSpeed marked the entry's unused code, the style
sheet and the 401 red. A first visit loads 93.4 kB brotli, down from 111.9 kB, and a signed-in launch takes
as long as before. Cost: a sign-in form left open over a deploy asks for a reload. Instead of: a
sign-in page drawn on the server, which needs a second build and flashes light in dark mode.

### D-261: Enter sends on a computer, and only the Send button sends on a phone

Status: Accepted 2026-12-20 in #639, changed in #645 and #746. Changed in #954: the agent box and its `@` and `/` lists are gone (D-426).

On a computer Enter sends and Shift+Enter adds a line. On a phone, a `(pointer: coarse)` device,
return adds a line and only the Send button sends. Text still being composed never sends. No
placeholder shows the shortcut. Why: most chat apps and coding agents send on Enter, a phone's
keyboard has no comfortable Shift+Enter, and the hint added noise and took room in the box. Cost: a
stray Enter on a computer sends half a thought, and the box no longer names the key.
Instead of: Shift+Enter to send on a computer (#639); the "· Enter to send" hint (#645).

### D-262: "/" puts the cursor in the message box on a computer

Status: Accepted 2026-12-20 in #646. Changed in #954: only the chat box is left (D-426).

With no text field focused, "/" focuses the visible chat box and types nothing. It does nothing on a
touch screen (D-053), in a field, with a dialog or the launcher open, or with Cmd, Ctrl or Alt held.
Why: after reading a thread the keyboard had no quick way back to the box. Cost: Firefox's quick
find no longer opens on "/".

### D-263: The page runs on Preact under React's names

Status: Accepted 2026-12-22 in #661.

`package.json` installs `@preact/compat` as `react` and `react-dom`, so the code, its types and the
tests keep React's names. `client/src/preact.ts` focuses an `autoFocus` field whenever it appears
and runs effects before the next frame, as React does after a tap. Why: PageSpeed marked React's own
unused 30 KiB red. A first visit loads 44.4 kB brotli, down from 94.3 kB, and Lighthouse's phone LCP
is 1.25 s, down from 1.41 s. Signed in, on a CPU slowed four times, the chat list draws in 128 ms,
not 158. Cost: an edit in development reloads the page, since Preact's hot-reload plugins need
Babel; `StrictMode` does nothing; and React's types allow what Preact does differently, which
`client.md` lists. Instead of: Vite aliases, which leave the tests on React.

### D-264: GitHub posts nothing into a channel

Status: Accepted 2026-12-22. Ends the cards of D-050.

The server writes no pull request cards into channels and pushes none. A repository link names no
channel, so deleting a channel no longer unlinks one. Cards posted before stay in the history and
show as they did. Someone can still share a pull request by hand (D-042). Why: each card rang every
member of the team, whether or not the pull request was theirs, so the alerts disturbed people.
People follow their own pull requests through the pane's alerts, which they can turn off (D-034).
Cost: a member who has not connected GitHub hears of no pull request, and the Pull requests page
shows a teammate's change only at its next poll. Instead of: cards without a push, which still
count as unread and fill the channel.

### D-265: A bot is a persona the owner's agent runs

Status: Superseded by D-426 in #954. Accepted 2026-12-23 in #670. Changed in #747: each bot names a harness, model and effort, and may run on a non-`talk` harness. Changed in #763: a bot has no team (D-286). Changed in #767: it may look things up on one team's board (D-287). Changed in #785: it runs in a sandbox, and may get tools (D-290). Changed in #934 (K-455): an order that only stops something, such as sleep or removal, counts however late, and a late order wakes only a bot that a late one put to sleep. Changed in #922: Antigravity runs none (D-422).

A bot has a name, a job, a tone, a persona and optional `harness`, `model` and `effort`, and lives
in the agent on its owner's computer, up to `LIMITS.bots` per agent. It may use any linked harness
that declares the `bot` knob, in the sandbox of D-290. A bot gets its owner's chat with it, fenced,
and may read one board (D-287). Its answer is a reply and a talk to start with another of the
owner's bots. Everything travels in the sealed `bot` field. Why: the server cannot read what a bot
reads. Cost: bots stop while the computer sleeps. Instead of: bots on the server, or limiting bots
to Claude Code.

### D-266: Bots of two teammates talk through quiet messages in the team's channel

Status: Superseded by D-286 in #763: no bot talks with a teammate's bot. Accepted 2026-12-23 in #670.

A bot was announced to its team by a `team` note, and a talk between two teammates' bots went
through the team's oldest channel as signed `wire` messages, both of kind `sync`.

### D-267: The device keeps a sealed copy of the user's agent chats

Status: Superseded by D-426 in #954. Accepted 2026-12-24 in #699. It changes D-133. Changed in #719: chats with people keep their newest page (D-273).

The page saves the messages of each chat with the user's own agent in IndexedDB as the server sent
them, never opened. A new tab pages back only to the newest saved one and opens the rest from the
device, signatures checked again. The copy runs from the chat's start without a gap, so a page saves
only once it holds every row up to there, in one transaction that checks the newest saved id and the
account. It leaves out the 10 minutes before the newest message, by the server's times, since two
sends can commit out of order. Where ids or client ids differ from the server's, the page drops the
copy. Why: with 5,000 messages at 100 ms and 10 Mbit/s, the sidebar took 0.6 seconds instead of 3.6.
Cost: whoever reads the browser profile sees who wrote each message and when, next to the chat's
non-exportable key. Instead of: saving opened text, which is readable on the disk; loading only
recent days, which hides old drafts; sharing between tabs, which does not help the first.

### D-268: An agent's own questions are answered inside the running turn

Status: Superseded by D-426 in #954. Accepted 2026-12-24 in #701. Adds to D-120. Changed in #716: Antigravity asks too (R-132).

When Claude Code calls `AskUserQuestion`, or Antigravity `ask_question`, the permission question of
D-120 also carries `questions`: one to four, each with two to four options, one pick or several. The
page shows one at a time, in a session and in a card's run, with Back and Next, on a card of at most
half a phone's visible height, whose options scroll under "More below". The owner picks or writes
their own words, the answers go back in the call, and the same turn goes on. Skip denies the call. A
question the card cannot hold is denied at once, and a line in the session says what was asked. Why:
the owner saw raw JSON, or text that ended Antigravity's turn. An older page shows the questions as
text, and its Allow answers none. Cost: a turn can wait 7 days, option previews are dropped, only
own setup has the tools (D-165), a question past about 1 KB pushes as "New message" (D-017), and
Antigravity hears every no as "User Skipped". Codex's MCP servers ask too (D-283). Instead of:
asking only in the reply, which ends the turn and loses the choices, one list of all questions,
which filled a phone, and an `ask_owner` tool of WebChat's, which Hermes ends after 30 seconds.

### D-269: In its owner's chat, an agent's plain text is an answer

Status: Superseded by D-426 in #954. Accepted 2026-12-24 in #713 (K-167). It changes D-135 and D-165.

When a turn in the owner's direct chat ends with no error and no form, its text is the reply, whole
and with no options or drafts. That holds for a hand over's summary, which the owner edits first,
and for a turn Claude Code starts on its own (D-248). ACP agents still get their two reminders, and
Claude Code gives its own one. The text before the first reminder counts: real Claude Code, Hermes
and Antigravity all wrote about the form after it. Of that, the reply is the longest text and the
last one, since an answer can come before a sign-off or after a long remark. A wrong form still
fails, also one Claude Code refused each time, since its text may be a remark. So do JSON written as
text, no text, an error, and a mention, which every member would read. Why: the owner read "I could
not answer." over a good answer. Cost: choices and drafts are lost then, and a remark can show with
the answer. Instead of: the last text alone, which was the words about the form in all three turns
we recorded.

### D-270: CI tests in two jobs, and main trusts the merge queue

Status: Accepted 2026-12-25. Changed in #726. It changes D-076, D-224 and D-235. Changed in #954: no agent is built, so nothing runs on Electron's Node (D-426).

After the `changed` job, `test` runs `npm test`, three files at a time, while `build` builds the app
and holds its size budget. `checks`, which main's ruleset requires, only fails when one of them did
not pass. A push to main skips both when the merge queue passed the same commit; when GitHub does
not say so, they run.
Why: one job ran every file alone and took about 8 minutes, and each of the 30 pushes before this
ran a commit again that the queue had passed, while the deploy waited (D-211). Cost: a test that
measures time shares its runner with two other files, and a broken main shows only in the queue's
run.

### D-271: A session's end also ends what it left running

Status: Superseded by D-426 in #954. Accepted 2026-12-25 in #721, for K-172. It adds to D-248.

Each harness starts with its session's id in `WEBCHAT_SESSION`, which every program it starts
inherits. When the session ends, `endLeft` reads each process's environment from `ps` and sends
SIGTERM to those that hold the id. A session ends at a Stop with no turn running, a day with no
reply, a hand over, or the end of its card's run or pull request. Why: a session ran its servers with
`nohup … &`, whose shell is gone at once, and 555 MB ran on for 42 hours, past its pull request.
Cost: a server the owner asked for ends with its session too. It misses programs whose environment
the system hides: Apple's own on macOS, and all on Windows. Instead of: a process group, which the
harness's own shells leave; a program's folder, which the owner's own programs share.

### D-272: Delivery and check-ins cost the same however long the history grows

Status: Accepted 2026-12-25 in #719. It changes D-180 and D-201.

A check-in finds late commits (D-048) through an index on `created_at`, and a push counts unread
messages from each chat's read pointer. Both read the whole messages table before. The fingerprint
runs as a named statement, which Postgres plans once per connection. A committed transaction, such as
a message or a doc save, ends the 250 ms pause between two rounds of rings; a single statement, such
as a check-in or a read mark, waits it out. An API answer of 1,400 characters or more goes out in
brotli at quality 1 to a client that accepts it. Why: with 219,000 messages, a message reached the
other person's page after 165 ms and now after 19 ms, and a send took 10 ms and now 1.1 ms. An 87 kB
chat list takes 38 kB. Cost: a page of messages takes the server 0.3 ms longer, and the index grows
with the messages. Instead of: a larger connection pool, which gained nothing.

### D-273: The page starts from the device, then catches up

Status: Accepted 2026-12-25 in #719. Changed in #783 (K-198). It changes D-040, D-230 and D-267. Changed in #954: agents' chats are not saved apart, and leave the device once a list lacks them (D-426).

The service worker saves the page and its `/assets/` files, keeps the last version's for open tabs,
and answers `/` from them. At its first answer a page checks whether a deploy replaced it. The
device also keeps the chat list, within two seconds of a change, and the newest page of each chat it
loaded, sealed as the server sent them. A launch shows those, then applies the first answer as a
reload does, so only urgent messages alert. No API answer comes from the browser's cache, since a
browser fills a restored tab with old ones. Why: on a 100 ms link the chats show after 58 ms, not
539, on a slow phone after 234 ms, not 2,237, and with no network they show at all, also in Firefox
and in the iPhone simulator, iOS 27.3. Cost: the first launch after a deploy runs the old version
for about 30 seconds, an old list can show for a moment, a first visit takes as long as before, and
Firefox, which lacks `addRoutes`, starts a rested worker before a check-in: 38 ms, not 21. Instead
of: preloading the first answer in `index.html`, which gained 5% on a first visit; a reload that
skips the saved page, which shows an error page with no network; opened text, readable on the disk.

### D-274: Tests run on the laptop's Postgres when it has one

Status: Accepted 2026-12-25 in #723. Changed in #757 (K-179). It adds to D-006 and D-235.

`test/database.ts` gives each test app a fresh database on the Postgres at `localhost`, or at
`WEBCHAT_TEST_DATABASE_URL`, and drops it when the app closes. Its name holds the process id, so the
next run drops what a killed run left. Where no Postgres lets it create one, and on GitHub but for
D-235's tests, they use PGlite in memory, so both stay tested (D-006). Why: one PGlite takes about
800 MB as it starts, `npm test` runs three files at a time, and the owner's 8 GB laptop was
swapping. Postgres also runs queries side by side, as production does, which showed an agent reading
one message twice. Cost: a test can pass on a laptop and fail in CI. Instead of: Postgres in CI too,
which would leave most queries never run on PGlite.

### D-275: A Codex start ends on Stop, with its session or process and after 60 seconds

Status: Superseded by D-426 in #954. Accepted 2026-12-25 in #731, for K-163. #868 added the end of the session, for K-174, and
#870 the exit of the process, for K-381.

`open()` in `agent/codex.ts` races all a start waits for against the turn's signal, the end of its
session and a 60 s deadline, as `agent/acp.ts` does: `initialize`, `thread/start` or
`thread/resume`, and the lists for the session's details. Each one ends the process and fails the
turn, a Stop and a session's end as a cancelled run, and the deadline with "Codex did not start
within 60 seconds. Check that "codex" starts in your terminal." A process that exits fails it with
the exit code, and an error that Codex answers to a list only leaves that detail out. A start that
ended tells no details and stores no thread. Why: with a Codex that never answered its start, the
turn ran for good and Stop did nothing, a slow one answered in an ended session, and one that exited
at the lists still got its turn. Cost: a Codex that needs more than 60 s to start now fails where it
answered late. Instead of: a deadline on each request, which a new request could miss; Stop alone,
which leaves a turn nobody watches running for good.

### D-276: The files folder holds only what a row names

Status: Accepted 2026-12-25 in #728, for K-135. It adds to D-123.

The upload route writes a file only while its row exists. It checks before it reads the bytes and
again after it writes them, and removes what it wrote when the row went in between. Each sweep also
deletes a file in `FILES_DIR` that is named like a file id, has no row and was written more than 10
minutes ago, the life of an upload address. Why: an address outlived the deletion of its file, chat
or account, and the quotas and the sweep knew files only from their rows, so a member could fill the
disk that Postgres shares, about 4.4 GB a month. Cost: each upload address lists the folder and asks
the database for those ids. A server started on another database deletes the files that database
does not name at its first sweep. A file whose row goes between the last check and the answer stays
until the first sweep after 10 minutes. Instead of: the checks alone, which leave that file and any
from before this fix forever; the sweep alone, which keeps a deleted file's bytes for 10 minutes.

### D-277: A device refuses a chat whose member list is not its people's

Status: Accepted 2026-12-25 in #729, changed in #778 and #805. Fixes K-134. It adds to D-015 and D-020.

A chat's member list and `needs_new_key` come from the server unsigned. `admit` in
`shared/keyring.ts` marks each chat of a list as it arrives, on the page and the agent, so a mark
stays with the list it judged. It refuses a direct chat that asks for a new key, since nobody leaves
one, or that lists anyone but this account and one other, a channel that lists someone its team does
not, and a chat that is not what it was (D-312). A page also refuses as a direct chat what it knew
as a group or a channel before D-312. A refused chat opens no key, seals nothing, gets no new key
from this device and changes nothing it remembers, and a send says why. Why: a database writer who
added an account to a direct chat got the next key from the other person's page, and an agent sealed
its output with that account's key. Cost: such a chat is unreadable until its list is right again,
and so is a channel whose team one check-in read across a change, until the next. A new database
behind the same address needs the site's data cleared. A group has no second list, and a team's is
unsigned too: see D-285.

### D-278: Markdown and `diff` take time in proportion to the text

Status: Accepted 2026-12-25 in #730.

`Markdown` reads a table's rule cell by cell and wants one for each cell of the header. A text draws
at most 10,000 table cells, and the rows past them show as typed. A code, bold, italic or struck span
and a link's address end after 500 characters, a link's label holds no `[`, and at most 9 ticks open
code. `diff` builds a table of at most 1,000,000 cells: past that, all between the first and the last
change shows as removed, then added. Why: a doc section of 4,500 characters held a teammate's tab for
10 seconds, the 65,536 a comment on a pull request may hold took Node 7 seconds, and `diff` took 600
MB (K-136). Now the worst text of that length takes Node 41 ms. Cost: a longer span shows as typed,
a rule with another number of cells makes no table, and many such texts on one page add up, which
D-302 bounds. Instead of: showing a whole text past a set length as typed, which a long pull request
body would reach; a limit for each table, which many small tables pass; a `diff` in linear space,
which still takes the time.

### D-279: The `sslmode` in `DATABASE_URL` holds for every host

Status: Accepted 2026-12-25 in #740, for K-141. Changed in #791: a `host` or `ssl` in the query counts (K-176).
Changed in #821 and #833: `PGSSLMODE` and `PGSSLNEGOTIATION` do not (K-273, K-285).

`verify-full` and `verify-ca` both check the certificate and the host name, against
`DATABASE_CA_CERT` or else the public CAs that Node trusts. `require` encrypts. All three hold on
localhost too. Without `sslmode`, `ssl=0` stands for `disable`, `ssl=no-verify` for `require` and
any other `ssl` for `verify-full`. Without either, localhost and a Unix socket stay plain and another
host gets TLS without a check. `PGSSLMODE` and `PGSSLNEGOTIATION` in the environment change none of
this. The host is the one node-postgres connects to, so one in the query wins. A connection to
another host that is not verified logs one warning at the start. Why: a server with any certificate
got the login, and a remote `host` in the query got it in plain text. Cost: with a localhost Postgres
that has no TLS, or a Unix socket, WebChat no longer starts when the URL asks for TLS. It cannot use
a proxy that takes only direct TLS.
Instead of: `verify-ca` without the host name, which with a public CA trusts anyone who holds one of
its certificates; verifying by default, which is the owner's call.

### D-280: The install line keeps the pairing code out of every process's arguments

Status: Superseded by D-426 in #954. Accepted 2026-12-25 in #738, for K-137. It adds to D-155.

The Connect dialog's line pipes `set -- "<address>#<code>"` and the release's `install.sh` into
`sh`, and the script hands the code to setup in `WEBCHAT_PAIRING`, as the desktop app does (D-168).
Setup deletes the variable before it starts anything. Why: `ps` shows every account's arguments and
only an account's own environment, so on a shared machine another account could read the code during
the download and pair first. The server runs `main`, whose page names the last release, so the line
must work with a script already published: the code stays that script's first argument. Cost: the
program of 0.35.15 or older still shows the code for an instant as it starts, and so does a code
typed after `webchat-agent setup`. Instead of: the variable set in the line, which no published
script reads, so nobody could pair until the next release; a question on `/dev/tty`, which adds a
second paste.

### D-282: Each job of a release holds only the permissions it uses

Status: Accepted 2026-12-25 in #741, for K-145. It adds to D-168 and D-209.

`release-please.yml` gives its token nothing, and each job names what it uses. The job that runs
Release Please names nothing, since it acts with the queue App's token (D-055). `desktop.yml` names
no permissions: a release's call passes it `contents: write` for the upload, and a run by hand gets
the repository's default, which is read-only. Why: a job that installs packages runs their code, and
a permission it never uses helps only an attacker. A called workflow can lower what its caller
passes, never raise it, and `permissions` takes no expression. Cost: a run by hand can write again
if the repository's default changes. Instead of: `contents: read` in `desktop.yml`, which would stop
the release's upload; a separate job for the upload, which would pass every installer between jobs.

### D-283: What Codex's MCP servers ask goes to the owner

Status: Superseded by D-426 in #954. Accepted 2026-12-25 in #742, for K-165. It adds to D-120 and D-268.

Codex passes on what an MCP server asks as `mcpServer/elicitation/request`, and sends its own
approval of a tool call as the same request. One with no fields shows as a permission question, with
the call's input. Up to four fields, each a yes or no or one of two to four choices, show as D-268's
card. Words of the owner's own fit no choice, so the card comes again and says so. Anything else
gets a no and a line in the session: a typed field, several picks, a longer list, a link, or a text
past the limit. Why: a server or tool that asked heard a no, and the owner saw nothing. An allow
holds for one call, though Codex offers a session or for good (D-120). Cost: the card wants an
answer to each field, also an optional one, and shows no default. Codex's other two kinds
are D-385's. Instead of: a card with text fields and links, which waits until a real server
needs it.

### D-284: The push keys live in the settings, and a notification opens only WebChat or GitHub

Status: Accepted 2026-12-25 in #745, for K-140. It adds to D-003 and D-017.

`deploy/setup.sh` moves the Web Push pair the server made from `webchat.meta` to `/etc/webchat.env`,
restarts, and fails when the server then serves another key. Without a pair in its settings, the
server still makes one and keeps it in the database: in development, and until setup runs. A click
on a notification opens this origin or `https://github.com/`, and shows WebChat for any other
address. Why: a dump held the private key beside every subscription, which is all a push takes, and
the service worker opened any address. The pair moves because a new one breaks every subscription.
Cost: a dump no longer restores the keys, so the owner keeps a copy of the file, and dumps from
before still hold them. Anyone can write a page on github.com. Instead of: the pair encrypted in the
database, which needs a secret in the same file anyway.

### D-285: A page makes a group's or a team's key by itself only when it remembers who left

Status: Accepted 2026-12-25 in #759, changed in #778, #800, #805, #857 and #866. Fixes K-173 and K-200. It adds to D-019, D-044, D-112 and D-277.

Each device keeps the members of every group and channel, as it last saw them with no new key due.
When a chat needs a new key (D-369), one of them is gone and the device has proof of everyone listed
(D-365), the page makes it (D-044). Any other key of a group or a channel comes from a member's
click: also when it has no key, when its key does not follow the last (D-303) and when its copy
names no chat. Until then it shows its members and a button. A send makes a direct chat's key, for
the two people this device saw in it first (D-312). Where a chat's key changed, a line says whose
copy this device holds: the maker's, or for someone added later that of whoever added them. Why: a
database writer who added an account, and set `needs_new_key` or cleared `key_id`, got the next key
from any page. Cost: a chat waits for a click when no device that saw the leaver is left, and each
old group and channel does once. Instead of: a key only by hand, which stops every chat after each
leave; no button, which leaves a chat stuck for good.

### D-286: A bot is its owner's alone

Status: Superseded by D-426 in #954. Accepted 2026-12-25 in #763. It changes D-265 and replaces D-266. Changed in #767: a bot may read the board its owner picks (D-287).

A bot answers its owner, wakes at its set time and talks with the owner's other bots. It has no
team: it reads no channel, posts nowhere, wakes on no mention, and meets no teammate's bot. A bot
saved with a team goes on as a personal one and keeps its chat, with what it already said there of
its team. An old request to post reads as words the bot wrote, and `readBotNote` drops the other
team notes. `AGENT_LEVEL.bots` is a new bit, so the page asks for an update where an older agent
still runs bots with a team, and bit 8192 stays unused. Why: a teammate must never start a turn on
the owner's plan, since the terms of Anthropic, OpenAI and Antigravity forbid sharing one (D-182).
Cost: a bot cannot sum up a channel or ask a teammate's bot, so its owner brings what it should
know. Instead of: the team side behind a switch, whose checks everyone who edits it must then keep
right.

### D-287: A bot looks things up on the one board its owner picks

Status: Superseded by D-426 in #954. Accepted 2026-12-25 in #767. It changes D-265 and D-286, and builds on D-176.

A bot's owner picks one team's board for it, or none, the default. Each turn then holds one line per
open card: its id, the first word of its status and its title. The bot asks for more with `read` and
`search`, as in D-176, at most `LIMITS.botLookups` times in one session, and only its last answer is
sent. A search finds finished cards and held decisions too. It never changes a card. Why: this
repository's board is 345 KB in full and 4.5 KB as that list, and 57 of 72 turns of coding agents
that got such a list asked for no card (R-130). Five lookups, not D-176's two, since a bot has no
code to read instead, and a search matches exact letters, so it may need other words. Cost: a
message can take six requests to the model, which count as one of the bot's turns that day; a bot
misses a card whose title hides what it holds; cards go to the owner's AI provider, and one can
steer a harness that is not `talk`. An older agent drops the pick without a word, so the page offers
it only with `AGENT_LEVEL.botBoards`. Instead of: sending cards in full up to a size, most of which
nobody asked about; or a real tool, which a `talk` turn refuses (D-169).

### D-288: Every harness hears that WebChat started it

Status: Superseded by D-426 in #954. Accepted 2026-12-25 in #772.

WebChat gives Claude Code its name and version in `CLAUDE_AGENT_SDK_CLIENT_APP`, which adds
`client-app/webchat/<version>` to the User-Agent of its requests. Codex and the ACP agents already
got both in `clientInfo`. Why: Anthropic's Usage Policy bans services that "misrepresent the product
or client being used", and a run of WebChat's looked like any other script's. Cost: Anthropic can
tell WebChat's runs from the rest, and so limit them on their own; a program Claude Code starts
inherits the name; and the docs give the variable only for the Agent SDK, so `claude -p` may stop
reading it, which no test here would notice.
Instead of: `CLAUDE_CODE_ENTRYPOINT`, which also reaches the User-Agent but is in none of the docs.

### D-289: The desktop app keeps the computer awake while the agent works

Status: Superseded by D-426 in #954. Accepted 2026-12-25.

The agent pushes `busy` over the socket (`Room.busy`) while active work runs, excluding turns or
card runs waiting on the owner for a permission, question or folder clone; the updater's `busy`
method stays unchanged. While busy and enabled (on by default, stored in `userData` and toggled in
Settings through the bridge), the desktop app holds `powerSaveBlocker` (`prevent-app-suspension`),
releasing when work ends, the socket closes or the app quits. Why: sleep pauses a turn, while
waiting on the owner can last days. Cost: closing a laptop lid can still sleep the machine, and an
agent without the desktop app holds no blocker. Instead of: polling `busy` from the app, which
D-168 forbids for a `page`, or `prevent-display-sleep`.

### D-290: A bot runs in a sandbox, with only the tools its owner picked

Status: Superseded by D-426 in #954. Accepted 2026-12-25 in #785. It changes D-265. Changed in #922: Antigravity runs none (D-422).

A bot may get one folder to read and web search, and nothing else. The agent reads the folder itself,
through `list_files` and `read_file`, which refuse a path or a link that leads out, and it takes no
folder that holds its own keys. Each adapter runs a bot's turn (`Turn.bot`) with its harness's tools
off and none of the owner's setup, and ends it once it sees another tool. An `@` before a word reaches
a bot as `＠`, since Hermes opens what `@url:` names in a prompt without a tool call. Codex cannot hide
its patch tool, so its read-only sandbox refuses the write. On macOS the program also runs behind a
wall (`agent/wall.ts`): of the owner's files it reads only its own settings and sign-in, and it writes
only in WebChat's folder. Why: a bot works unwatched, a page or a card can steer it, and a tool that
is off is only a vendor's promise. Cost: a bot runs no command and writes no file; one with tools
needs a Mac; the network and the keychain stay open, since a sign-in the program cannot store would
sign the owner out; Hermes answers in 40 s after ten idle minutes, else in 12.
Instead of: the harnesses' own sandboxes, since Hermes has none, or a container, which few have.

### D-302: The texts of a page share what they may draw

Status: Accepted 2026-12-25 in #793. Fixes K-180. It adds to D-278.

A doc and a pull request's details give their texts one `room` of 10,000. An element takes one, a
diff's row four and half its characters, a character that can open a span a quarter, and code and
formulas at least a quarter of their length, drawn or not. Once it is used up, texts show as typed
and code stays plain. The page lays such a text out only near the screen, where the browser has
`content-visibility`. The details cut the description and each comment at 10,000 characters and link
to the rest. Why: 100 sections of 10,000 table cells held Chrome for 4.9 seconds in one task, and of
crafted formulas for 16. Now the longest takes 160 ms. Cost: one crafted text can leave all below it
as typed, and so can about 100 sections that each hold a table, code and a formula. Instead of:
drawing texts as they near the screen, which moves the page under the reader and leaves a print half
drawn; or one text a task, which still builds millions of elements.

### D-303: A device takes a chat's next key only when it follows the last

Status: Accepted 2026-12-25 in #800, changed in #832 and #836. Fixes K-229 and K-309. It adds to D-015, D-044, D-112 and D-285.

For each chat, an account on a device keeps the id of the last key it took and a mark, zeros sealed
under that key. It takes another key only when the links lead back to one that opens the mark. While
a chat has no key it keeps who was there, and takes a first key from them. It also takes a key it
made, while the last one is still the same, and an agent one its owner made. It never goes back to
an earlier key, and sends only while the key's maker is listed. With any other key it sends nothing,
and a group or a channel shows D-285's list and button. Before a page makes a chat's key, it claims
the id for all tabs in one step, or stops if there is a record. That id then takes only this key.
The record opens nothing and outlasts a sign-out. Why: only the links show that a key's maker held
the last one, and older pages and agents go on. Cost: a device trusts the first key it sees, as far
as its id allows (D-346). Where links were lost, as in a restored database, each member's device
asks for a click, and a direct chat stays refused; a first key from someone added later takes a
click too. A new database behind the same address needs the site's data cleared. Instead of:
refusing groups too, which no click could end.

### D-306: Password checks are limited per network and per name

Status: Accepted 2026-12-25 in #797, changed in #801: no upgrade (D-019), in #809: the key backup too, for K-259, and in #820: a sign-out leaves the cookie alone, for K-279. It builds on D-068.

Sign-in, key backup and pairing limits count an IPv6 client by its /64, because one customer holds
every address in it. A check on the owner's server showed that Funnel passes on the client's own
address. Sign-in and the key backup also take at most 50 failures per name in 15 minutes, together
and from all networks. A name nobody has is limited too, so a refusal does not say which names
exist. The name is stored under a salt made at each start, since people type passwords there. A
browser that signed in before has 50 of its own, so strangers on other networks cannot lock a person
out there. It sends `webchat_known`, an HMAC keyed by the account's password hash. Only a sign-up or
the right password at sign-in sets it, and a sign-out leaves it alone. It goes only to `/api/auth`,
so the page asks for the backup at `/api/auth/backup`, and `/api/keys/backup` stays for older pages.
Cost: while someone guesses from three or more networks, that person cannot sign in or unlock on a
new device, or in a browser with no sign-in since #797, where signing out does not help; sessions
end after 30 days, so that passes. The server sees at sign-in which account a browser used last, and
one IPv6 network shares a limit, as one IPv4 address does.
Instead of: a shorter window, which steady guessing keeps full; a few more tries per network, which
removes the cap; or keeping each account's networks, which tells the server more.

### D-307: A failed first connection names the setting, never its value

Status: Accepted 2026-12-25 in #798, for K-237.

`connect` in `server/app.ts` runs one query before anything else. When reading `DATABASE_URL` or that
query fails, the server stops with a message that names the setting, a code such as `ENOTFOUND` or
`28P01`, and the characters to escape in a password. It repeats nothing of the address, and neither
does the warning of D-279. Why: a password with an unescaped `/`, `?` or `#` can still parse, and part
of it is then the host, the port or the database, which errors of Node and Postgres repeat. No check
of the address can tell. After that query those parts are right, so later errors stay whole. Cost: the
operator looks up the host and the code's meaning.
Instead of: refusing an address with an `@` after the host, which some working addresses have.

### D-308: Code and formulas draw a bounded part in each task

Status: Accepted 2026-12-26 in #811. Fixes K-239. It adds to D-278 and D-302.

Code weighs its length, or the squares of its runs divided by 400 when that is more. A run is text
without punctuation, or one mark repeated; `$`, `_`, `-` and `\` count as text. Code stays plain past a
weight of 10,000, past 200,000 characters of HTML, and past 10 languages inside each other. A formula
weighs four times its length, and shows as typed when it defines commands or uses the inner ones of
KaTeX. A task draws up to 10,000 of weight and elements together, and the other blocks wait for the
next tasks. A message draws at most 2,500 elements, and any other text outside a page's `room` has a
room of 5,000. Why: highlight.js and KaTeX can take far longer than a text's length tells. Now the
slowest block found takes about 100 ms. Each limit is a size, so every reader sees the same. Cost: code
past a limit loses its colors, as 15 of 6,800 real files did, mostly tables of data, and the last
blocks of a long chat draw a moment late.
Instead of: a worker with a time limit, which would color a block for one reader and not another.

### D-309: The tokens of Bark phones and links are encrypted under a secret from the settings

Status: Accepted 2026-12-25 in #799, for K-191. Changed in #803: links too (K-249). It adds to D-054 and D-284.

`webchat.bark_devices` holds each phone's APNs token, and `webchat.bark_links` each link's token and
alert key, encrypted under keys derived from `BARK_TOKEN_SECRET`, which `deploy/setup.sh` makes once
and never prints. The first start with it encrypts what there is. Without it all stays plain: in
development, and until setup runs. Why: the key that signs a push to Bark is public, and a dump alone
must open no phone and no link. AES key wrap (RFC 5649) gives a token the same text each time, so a
phone that registers again is found. A link's token has its SHA-256 beside it, so its phone finds it
under any secret. Cost: with the secret lost or changed, a phone gets no alerts, and the dialog shows
no link, until Bark opens on it; encrypted alerts also need a new key from the dialog. No row goes, so
the right secret also brings them back. A build from before #803 refuses the links and sends no
encrypted alert until a newer one runs. Dumps from before still hold the plain values.
Instead of: D-033's random IV, which needs another column to find a token; a key derived from the Web
Push one, which older dumps hold; or only the hash of a link's token, which the dialog cannot show.

### D-311: The invite code and the files secret live in the settings

Status: Accepted 2026-12-25 in #802, for K-192. It adds to D-002, D-123 and D-284.

`FILES_SECRET` signs the addresses of files. `deploy/setup.sh` copies it and the invite code from
`webchat.meta` to `/etc/webchat.env` and restarts. The server deletes its row of each once it reads
the setting, and setup fails while a row is left. A code in the settings wins over the row. Without a
setting, the server still makes the value and keeps it in the database: in development, and until
setup runs. Why: a dump alone let anyone sign up, and download the ciphertext of each file it names.
The values move, so the code people have and the addresses that are out keep working. Setup deletes
no row itself, since a build that ignores the setting would then make a new secret. Cost: a dump no
longer restores the invite code, and dumps from before still hold both.
Instead of: new values, which end the addresses that are out and the code people were given.

### D-312: A device refuses a chat that is not what it was

Status: Accepted 2026-12-25 in #805, changed in #823. Fixes K-247 and K-283. It adds to D-015, D-025, D-277 and D-303.

For each chat, an account on a device keeps what the chat was when it first saw it: its kind, its
team and, for a direct chat, its two people. `Keyring.admit` compares every chat list with that, on
the page and the agent, and refuses a chat that differs, as in D-277, until it is itself again. It
also refuses a direct chat or a group that names a team. Only channels are a team's chats, and only
a whole number counts as an id or gets a key. A page writes the record of a chat it makes before the
key, and opens only the chat with the id it reserved, or a direct chat with the person picked. A new
team's #general is recorded with the teams the page has seen, and joins only another one. The record
outlasts a sign-out, and the owner agreed that it holds a direct chat's two account ids. Why: the
server never changes these, and they decide who gets a chat's key. Cost: a device trusts what it
sees first, as far as the key's id allows (D-346). In a database restored from before a chat was
made, its id can go to another chat, which this device then refuses until the site's data is
cleared. Instead of: D-277's ids alone, which name no team and no people; or a signed record, which
older pages would not write.

### D-317: A packaged desktop app ignores the switches that open a debugger

Status: Accepted 2026-12-26 in #807. Fixes K-152. It adds to D-178. Changed in #954: the app starts no agent (D-426).

`main.ts` takes `--remote-debugging-port` and `--remote-debugging-pipe` off a packaged app's command
line as it loads, before Electron looks for them. `electron-builder.yml` turns off the fuse
`enableNodeCliInspectArguments`, since Node reads `--inspect` and its other forms before any of our
code runs. The desktop job checks all of it on each app it builds (`test/packaged.test.ts`). Why:
D-178 kept `WEBCHAT_DESKTOP_DEBUG_PORT` from a packaged app, but a program of the owner could start
it with a switch and read every open chat, or run code in it. Cost: a fault that shows only in a
packaged app needs a build without these to debug.
Instead of: the fuse for `NODE_OPTIONS`, from which Electron already drops `--inspect` in a packaged
app.

### D-320: The browser's cache keeps no API answer

Status: Accepted 2026-12-26 in #816, for K-263. It adds to D-009 and D-273.

Every answer under `/api` says `Cache-Control: no-store`, set once in `server/app.ts`. Only the event
stream has a header of its own, and it carries no content. The page's requests use the cache mode
`reload`, which always asks the server and drops what the browser holds for that address. The tests'
server, `createTestApp`, fails a test when an answer says otherwise. Why: an answer names people,
teams and pull requests, and a device keeps chats only through D-267 and D-273, which a sign-out
clears. Cost: none measured. A chat list takes 7 ms in either mode, and a sign-out 0.1 s as before.
Instead of: `Clear-Site-Data: "cache"` on the sign-out, which made it take 2 s in Chrome 159 with 5,000
files in its cache and 12 to 14 s with 20,000; or the mode `no-store`, which replaces nothing.

### D-325: `DATABASE_URL` takes no TLS parameter but `sslmode` and `ssl`

Status: Accepted 2026-12-26 in #814. Fixes K-223. It adds to D-279.

With `sslrootcert`, `sslcert`, `sslkey` or `sslnegotiation` in `DATABASE_URL`, the server does not
start. Its message names the four, and `sslmode=verify-full` and `DATABASE_CA_CERT` to use instead. It
does not say which one it found, and repeats nothing of the address (D-307). Why: node-postgres builds
its own TLS settings from any of these and drops those of D-279. So `sslmode=disable` still used TLS,
`DATABASE_CA_CERT` did not count, and the log said that a checked connection was not. Cost: WebChat
cannot use a Postgres that asks for a client certificate, and an address with one of the four that
worked before needs an edit, even with the harmless `sslnegotiation=postgres`.
Instead of: honoring them, which needs a rule for two CAs at once and for a certificate next to
`disable` or localhost; or dropping them silently, which would stop a check that someone asked for.

### D-327: The Linux app packs on AppImage's static runtime

Status: Accepted 2026-12-26 in #819. Fixes K-154. It adds to D-168 and D-224.

`electron-builder.yml` pins `toolsets.appimage` to 1.0.3, which packs with zstd on a runtime that
brings its own FUSE library. electron-builder 26 calls it a beta and recommends it, and 27 makes it
the default. Why: the default of 26 starts only where `libfuse2` is installed, and Ubuntu ships
without it. Measured with 0.35.20 on GitHub's Linux runner, the download is 116 MB, not 124 MB, the
window shows 0.9 s after a cold start, not 1.8 s, and an installed app of either kind updates in
place. The desktop job starts the AppImage itself, on a system without `libfuse2`.
Cost: an app of the old kind downloads 108 MB for its first update to the new one, where updates
take 0.5 MB. Like the old kind, it needs `fusermount` and `/dev/fuse`.
Instead of: xz on the old runtime, 99 MB, whose window shows after 36 s.

### D-332: The open tabs of an account share what the device knows about keys

Status: Accepted 2026-12-26 in #832. Fixes K-287. It adds to D-018, D-285, D-303 and D-312.

The pins, the checked codes, the replaced keys and the members of each group are one record each for
all tabs. A tab takes in the pins, the codes and the members before it judges a list, and a send
asks the device whether its key was replaced. A tab saves only its own news, in one transaction with
what is there, and a pin that is there wins. The last key a chat took, and what a chat was, are
saved only while they are what the tab judged by. Otherwise it judges again. A key that a tab made
without following the last one counts only while no tab took another. After the user checks a code,
a `BroadcastChannel` tells the other tabs, and their warning ends too. Why: what one tab saw, or the
user checked there, has to count in all of them. Cost: with 300 people and 300 chats, a check-in
that brings news takes 4 ms instead of 3 in Chrome 159. Instead of: a Web Lock around each check-in,
with which one slow tab holds up the others; or a message for each change, which a frozen tab gets
late.

### D-334: On Linux the app keeps no folder of the AppImage's mount

Status: Accepted 2026-12-26 in #828. Fixes K-291. It adds to D-224 and D-327. Changed in #954: the app holds no agent (D-426).

An AppImage runs from a temporary folder, and its launcher puts parts of that folder on the app's
`PATH`, `LD_LIBRARY_PATH`, `XDG_DATA_DIRS` and `GSETTINGS_SCHEMA_DIR`. As it starts, the app takes
them off, and `APPDIR`, `ARGV0` and `OWD` with them (`leaveMount`), so an update in place and the
programs the app starts get the person's own environment. Why: the folder belongs to one run of the
app, not to the person's own setup.
Cost: a folder counts by its name, `.mount_…` or `appimage_extracted_…`. `test/packaged.test.ts`
fails in the desktop job if a new runtime names it otherwise.

### D-340: The list of chats draws six pairs of font size and weight

Status: Accepted 2026-12-26 in #831, for K-156. It adds to D-083 and D-249.

The title, a name, an unread name, previews with times, 12 px in 600 for initials and counts, and
10 px in 600 for the places and URGENT. An unread time stands out by its color. An avatar's letters
take a whole pixel size, in `rem`, so they share these pairs at every interface size.
Why: Chromium on a Mac holds about 1 MB for each size and weight of the system font it has drawn.
With 6 pairs, not 12, the page holds 46 MB, not 52 MB, in Chrome 159, and 48 MB, not 53 MB, in the
desktop app. WebKit holds 0.2 MB a pair, so Safari gains nothing. Cost: times are 1 px larger and
never bold, and on every screen an avatar's letters are a step lighter and move by up to half a
pixel. A touch phone's open search is a seventh pair: Safari zooms into a field under 16 px.
Instead of: Helvetica Neue on a Mac, which saves about 11 MB with every pair kept, but changes every
letter.

### D-342: The Windows app runs its agent on Electron and hides what the agent starts

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #834. Fixes K-151. It changes D-224.

On Windows too the app runs `webchat-agent.mjs` on its own Electron and ships no second Node. The
agent's `desktop` command sets `windowsHide` on each program it starts, through Node's channel
`child_process.spawn`. Why: `webchat-agent.exe` was a console program, so its window stood open
while it ran. Electron hides only a child whose streams are all pipes, such as git, so a harness,
which inherits stderr, would open one. On GitHub's Windows runner the installer went from 141 MB to
113 MB. Cost: Node documents the channel, not that a listener may change the options, so
`test/packaged.test.ts` looks for windows in the desktop job. No pull request runs that job, so run
it by hand after a change to how the agent starts or is started. A program that a harness starts
detached, or in a window of its own, still opens one, as before.
Instead of: `windowsHide` in each call, which a new call would forget.

### D-344: The server starts only with an `sslmode` it knows

Status: Accepted 2026-12-26 in #835, for K-311. It adds to D-279, D-307 and D-325.

`sslmode` in `DATABASE_URL` takes the six values of Postgres, which are `disable`, `allow`, `prefer`,
`require`, `verify-ca` and `verify-full`, and `no-verify` of node-postgres. With any other value, an
empty one or two different ones, the server does not start. Its message lists the seven and repeats
nothing of the address. `allow`, `prefer` and `no-verify` connect like an address with neither
`sslmode` nor `ssl`: plain on localhost and a Unix socket, and over TLS without a check to another
host. `ssl` keeps the rule of D-279. Why: `sslmode` says how much protection the operator wants, so
the server does not guess. Postgres's own client refuses an unknown or empty one too. Cost: an
address with such a value needs an edit.
Instead of: ignoring the case of the letters, which leaves every other typo; or reading an unknown
value as `verify-full`, whose failed check would not name the typo.

### D-346: A chat key's id names the kind of chat it is for

Status: Accepted 2026-12-26 in #841. Fixes K-315. It adds to D-111, D-112, D-303 and D-312.

`chatKeyId` makes a new key's id from the key: 8 characters from it alone, then 14 with the chat's
kind and, for a direct chat, its two people. The first 8 mark such an id, and `openOwnCopy` refuses
its key in a chat of another kind or pair. `admit` refuses a kind it does not know. Groups and
channels keep an old random id until their next key. A page sends nothing under one in a direct
chat: it makes a new key first, and at once in a chat with the user's agent. An agent makes none and
goes on with the one it took; with no records yet, it takes what its chats have, once. The new key
links the old one only when the other person made it or, by the copy this account made for them,
held it too. Why: copies, links and messages bind the id, so older versions open everything. Cost:
one more key per old direct chat, whose pushes show no text on a device until a page there has it,
and messages wait while the server cannot store it. Instead of: a new copy format.

### D-347: A sign-out lasts until the server has heard it

Status: Accepted 2026-12-26 in #839, for K-317. It adds to D-008, D-018 and D-072.

"Sign out" clears the device, shows the sign-in form and then tells the server, in one request that
outlives the page and also drops the push subscription. Until the server answers, the browser keeps
the account's id in localStorage. `finishSignOut` tells it again every 10 seconds while a page is
open, and at each launch, which loads no account. A sign-in or sign-up waits for it, so a late answer
never ends the new session. A 401 settles it, and a 409, when the session is another account's. The
service worker shows no push on a device without an account's keys, and chat keys and public keys are
saved only while it holds those of their account. Why: the session's cookie is HttpOnly (D-008), so
only the server's answer removes it. Cost: nobody signs in in that browser before the server answers,
until then the session stays open there, and a locked browser gets no pushes until it is unlocked.
Instead of: a cookie that the page can remove, which any script in the page could read.

### D-350: A page serves one account

Status: Accepted 2026-12-26 in #842, for K-323. It adds to D-008 and D-347, and changes D-051.

A page whose session ended serves no account again. Its requests name nobody, so the server refuses
them, `request` drops the answers that still come, and the next sign-in reloads the page before the
account starts. A message that waited is not sent, also when the same account comes back. A tab whose
account signed out in another tab reloads without the question about a message that is still sending.
Drafts and unsent messages are saved only while the device holds the keys of their account. Why:
what a page began belongs to the account that began it, and a reload ends all of it at once. Cost: a
sign-in after a sign-out in the same tab loads the page once more, 10 ms on a laptop in Chrome 159.
Instead of: a check wherever work waits, which new code would have to repeat; or a reload at the
sign-out, which needs the network where no service worker keeps the page.

### D-351: A device opens and saves a doc only for the chat it belongs to

Status: Accepted 2026-12-26 in #840. Fixes K-325. It adds to D-081, D-303 and D-312.

For each doc, an account on a device keeps the id of its chat, from the first title or section that
opened there with a member's signature, or from the page that makes the doc. In that chat alone,
`keyring.openDoc` shows its text and `keyring.sealDoc` seals a title, a section, a card or a context
entry. Listed in another chat, the doc shows as one that could not be decrypted, and a save says that
the server changed the chat's members. An open editor keeps what was typed. The doc works again once
the list is right. A doc of which nothing has opened on the device takes no text either. The record
outlasts a sign-out. Why: the chat decides who reads a doc, and the server never moves one. Cost: a
device trusts the first chat it sees, and a doc of which nothing opens can only be deleted.
Instead of: the signed sections alone, with no record, since any member of a chat can sign one.

### D-353: A device keeps which channel a team began with

Status: Accepted 2026-12-26 in #846. Fixes K-329. It adds to D-081, D-198, D-303 and D-312.

For each team, an account on a device keeps the id of its #general: the lowest channel id in the
first list that shows the team. `Keyring.admit` writes it once, for the page and the agent, and no
later list changes it. The page makes docs only there, and only a doc there counts as the team's
board or context. Elsewhere it is an ordinary doc on the page, and the agent leaves it out. While a
list lacks that channel, no new doc is made. The record outlasts a sign-out. Why: #general's key
opens the docs (D-081), and a team never gets another one (D-096). Cost: a device trusts the first
list it sees of a team, and one that updates takes the list it has then. In a database restored from
before a team was made, a new team can get its id. A device that knew the first one then makes no
docs there, finds no board and opens no chat when the team is picked, until the site's data is
cleared or the agent is paired again. Instead of: refusing a team's channels as in D-312, which
would stop adding and removing people.

### D-354: A file opens only as its author signed it

Status: Accepted 2026-12-26 in #847. Fixes K-331. It adds to D-016, D-123, D-197 and D-198.

`encryptFile` also returns the SHA-256 of the file's bytes. The author signs it beside the key, in a
message, a question to an agent or a team's entry, and `decryptFile` checks it. A file that differs,
or whose hash is malformed, is refused with the words for a damaged one. A team's entry with no hash
never loads: add it again. In a message or a question a missing hash passes until 31 January 2027,
00:00 UTC, for files from before #847, which are gone after 7 days, and for agents, which update
only with a release. From that day only such a file, from an older page or agent, stops opening.
Then `UNHASHED_FILES_UNTIL` and its check can go. The day comes from the clock of the device that
opens the file: one that is behind accepts a missing hash for longer, one that is ahead refuses it
early, and a file with a hash opens on any day. Cost: about 6 ms for 10 MB, and a new photo's name
ends at 170 characters, so its push keeps its envelope (D-017). Instead of: accepting a missing hash
forever, since nothing signs a message's time, so no reader can tell which files are old.

### D-357: The open tabs of an account share what the user read and dismissed

Status: Accepted 2026-12-26 in #850. Fixes K-288. It adds to D-332 and D-350.

The versions of the docs the user read, the last message read of each bot, and the dismissed urgent
alerts are one list each for all tabs. A tab adds only its own news, in one transaction with what is
there, and only while the device holds the keys of its account. Of two versions of a doc, the newer
one counts. A tab that starts drops a dismissed alert once the server no longer lists it, but keeps
one from after the server's answer. The lists that devices held before this go on as they are. Why:
what the user read in one tab is read. Cost: another open tab shows its dot until it reloads, and
after an older database is restored, a doc shows none until it passes the version last read.
Instead of: a message to the other tabs, which only takes a dot away sooner.

### D-364: A team's owner approves a skill in the window that shows its files

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #860, for K-351. It adds to D-198 and D-354.

A waiting skill's row has one button, Review. Its window shows every file of that version, as its
author signed it, `SKILL.md` first. A changed skill marks each file as new, changed, removed or
unchanged against the approved version. Files show as plain text, with characters that draw nothing
or turn the reading direction as their code. A file that is not text or is over 256 KB says so.
Approve and Reject stand only there. Approve waits for the files, and both check under the section's
lock that the newest and the approved version are still the window's. Why: the owner decides on what
the team's agents load. Cost: approving takes one more click, nobody has to open each fold, and
without the approved version's upload, which any member can delete, every file shows whole. Instead
of: files that unfold in the row, which leaves them little width on a phone.

### D-365: A page gives the next key by itself only to people who hold the last one

Status: Accepted 2026-12-26 in #857. Fixes K-201. It adds to D-025, D-039, D-044, D-285 and D-303.

For each key of a group or a channel, a device keeps who it knows to hold it: whoever signed a
message under it, made this device's copy, or got a copy from this device, which the user picked
them for or clicked for. The page makes the next key by itself only when that is everyone listed.
Someone it saw leave never counts again for that key. Otherwise the banner of D-285 names who has no
proof. A new channel or a removal is tried again after a 409 only when nobody new is listed. Why:
only the server says who is listed, but it cannot give anyone a key. An older key proves nothing,
since its holder may have been removed. Cost: a leave waits for a click in each chat where no open
page has proof of all who stay. That can be a person or an agent who wrote nothing there since its
last key, and anyone on a new device, after a sign-out or in a chat from before #857. The page that
made the last key, or added everyone, needs none. Instead of: trusting whom a device saw before,
which the server also decides; proof from a team's other channels, whose keys someone removed may
hold; or signed changes of members, which older chats lack.

### D-368: An agent repeats what it saved about each bot

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #859. Fixes K-161. It adds to D-133, D-265 and D-267.

Within every 100 notes about its bots, an agent sends each bot's `saved` note again, one at a time.
A new device loads the chat from its newest message back, so its first two requests, 250 messages,
name every bot, and the Bots page opens before the rest has arrived. The rest still loads, so no
draft or session is left out. Each repeat also holds the ids of all the bots in their order, or the
list on the page would turn with every part that arrives. Why: with 10,000 bot messages at 100 ms
and 10 Mbit/s, a new device showed the bots after 15 seconds, and now after 0.6. Cost: at most 12
more notes per 100, and none from an older agent. Many sessions between the notes push them further
back. The oldest session and draft still come after 15 seconds. Folder projects have D-378.
Instead of: loading only recent days, which hides old drafts (D-267); all the notes at once, which
can reach the limit of 30 messages in 10 seconds; or one note of a new kind, which older pages drop.

### D-369: A key ends once someone who had it is no longer listed

Status: Accepted 2026-12-26 in #866. Fixes K-361. It adds to D-044, D-112, D-285, D-303 and D-365.

For each chat key, a device keeps who had it: everyone a list showed with it and, on the page, also
who wrote a message under it and everyone the page made it for. Once one of them is no longer
listed, or the server asked for the next key, nothing more is sealed under it. The chat then needs
a new key as after a leave (D-044): the page makes it by itself or shows the button (D-285), and an
agent waits. The server reads a chat's key and its members in one statement, so a list never pairs
a new key with someone removed before it. The record outlasts a session that the server ends, not a
sign-out; a key due then waits for a click. Why: that people who left read nothing new is each
device's to hold. Cost: a new device, or a page after a sign-out, learns who left before only from
the server or from their messages. A list that arrives late can make the next leave wait for a
click. A restored database can cost each chat one more key.
Instead of: `group-members` (D-285), which names no key; `holders` (D-365), which also counts
someone whose add failed; or keeping the record after a sign-out, with a group's members in it.

### D-372: A browser takes a new agent as yours only once you say so

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #877. Fixes K-367. It adds to D-018, D-133, D-236 and D-332.

Which accounts are your agents is only the server's word, so each browser keeps their ids itself. It
trusts the first list it sees, as D-018 does for keys, so nobody pairs an agent again. After that,
only pairing in the browser, with an account it did not know, or its button "It is my agent" adds
one, so every other browser that already has a record asks once. Until then the account stays a
person: the page sends it nothing by itself, and its chat stays as it was. Remove takes an agent out,
and so does a list that shows it as removed. The tabs share the record, and it outlasts a sign-out.
Why: your agent gets your questions, files and card runs. Cost: that one click, and a new browser
believes its first list. The page saves none of a chat that waits, or a later start would take its
newest page for the whole history (D-267).
Instead of: pairing every agent again; or a signed note from the browser that paired it, which the
agents of today do not have.

### D-374: An agent whose record of keys and chats is missing or broken stops until it is paired again

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #885. Fixes K-371. It adds to D-018, D-085, D-303 and D-312.

What an agent remembers of people's keys and of chats is only in `laptop/account.json`, which its
first start after a pairing makes from the pairing's own file. When that record is missing or
broken, each start stops, sends nothing and writes no new one. `webchat-agent status` says why, and
that pairing again replaces the agent (D-236). `copied` in the pairing's file tells a first start
from a lost record: `false` from the pairing on, `true` once the record is made, and absent in one
from before this, whose missing record counts as a first start. A record of another pairing counts
as missing. One that cannot be read, as with too many files open, is not lost: the agent looks
again every second and goes on by itself.
Why: only this record tells the agent that a key or a chat changed. Cost: the owner pairs again and
loses the conversations with the old agent, and the app shows it as asleep, with no reason. Instead
of: a command that starts a new record, or a second copy, which lacks what came after it.

### D-376: The card of a Hermes or Antigravity call shows what the call sends

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #874, for K-375. It adds to D-120, D-135 and D-283.

When an ACP agent asks for its owner's permission, the card shows the command, with the machine when
Hermes names one, or the call's title and its whole input. It does the latter also for a command
with a field that can change how it runs, such as its folder. An MCP tool shows its server, its name
and its arguments, as Codex's card does. A line break inside a value is indented on both, so it
never looks like the next field. An edit shows each file's full path and not the new text, as for
Claude Code and Codex. "Allow for this run" covers exactly that text. When the agent sends no input,
or not all of it, as Hermes does for a scheduled job, the card says so. That card, and one whose
input Hermes shortened or masked, allows one call and no later one (`Ask.once`). A call too long for
the card gets a no, as any action does. Why: the owner decides on what the card shows. Cost: a tool
call with more than about 1,500 characters of input gets a no, and its owner sees no card for it.
Instead of: an input cut to fit, or the new text of an edit, which is often too long.

### D-378: An agent repeats its list of folder projects every 40 messages

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #867. Fixes K-359. It adds to D-185, D-267 and D-368.

Once 40 messages came after its sealed list in its owner's direct chat, an agent sends the list
again, so the newest page, 50 messages, holds it. A new device then needs one request for it, or two
when a message arrives during the first. The agent counts what its check-ins bring, its owner's
messages and its own, but no `events`, which history skips, and saves the count beside the cursor.
With no count, after an update or a new pairing, it sends the list once. Why: with 10,000 messages
at 100 ms and 10 Mbit/s, the form offered a folder after 10 seconds, and now after 0.7. Cost: one
more note per 40. An agent that is away repeats nothing: once its owner wrote about 200 more
messages, a new device waits for the whole chat, until 15 seconds after the agent is back. The form
sends such an agent nothing anyway. Instead of: a pointer to the list in every message, which the
owner's page would have to sign too; or a kind or a stored list the server can tell apart, which
shows it when the folders change.

### D-385: The owner answers Codex's own questions and gives it wider access for one turn

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #878. Fixes K-187. It adds to D-120, D-268 and D-283.

A question of Codex's shows as D-268's card, only in own setup, and waits for the owner, without its
terminal's two-minute limit. One that wants a secret, or that no card can hold, gets a line in the
session and no answer. So does Codex's own approval of an MCP tool when it comes as a question: it
names no input and offers to allow the tool for good. The card of wider access names each path,
whether Codex may change it, and the network, which opens local services and a Mac's keychain too. A
yes gives exactly that, for the turn, and the next request asks again. An unknown field, a pattern,
a link, a missing path, a subagent's request, or a path that a program could turn into a link gets a
no and a line. So does every request where Codex may write any folder, since a yes there gives more
than a card can say. A bot, a restricted or a plan-only turn gets no card. Cost: in a folder that
Codex trusts, its usual setup, no request gets a yes. A program that turn starts keeps the access
until it ends, so a folder it may write counts as writable until the computer restarts.
Instead of: `scope: session`, or a card that shows only the part we know.

### D-386: A Codex patch that failed halfway shows the files that hold it

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #875. Fixes K-373. It adds to D-222 and D-252.

Codex writes a patch file by file. When one cannot be written, the whole patch ends as `failed`, or
as `declined` when the owner denies the second try outside the sandbox. Its item names every file
and not which ones it wrote, so the agent looks. An edit shows when its file was written since the
patch began and holds the diff's new lines where they belong. A deleted or moved file has to be
gone. The agent reads only what the item names: a regular file of at most 10 MB, never a link, and
nothing for a bot. A step carries Codex's own diff, never text from the file. Why: the owner saw
nothing of a change on their disk. Cost: no edit shows for a file behind a link, one that something
else changed again before the look, or a move that wrote the new file and kept the old one.
Instead of: `turn/diff/updated`, which Codex 0.180.0 sends empty or not at all once a write failed;
or comparing with the files as the patch starts, which comes too late, since with full access the
patch can be over 2 ms later.

### D-389: The card of a Codex command says that it may leave the sandbox, and names another folder

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #880. Fixes K-401. It adds to D-120, D-376 and D-385.

The card starts with WebChat's own line: a yes may run the command outside Codex's sandbox, and in
which folder when that is not the session's. It says "may", since Codex 0.180.0 also asks before an
`rm -f` inside the sandbox and does not say which. "Allow for this run" covers exactly that text.
Text typed into a running program asks each time and shows Codex's own reason. A request with no
command, such as one for the network, which only managed settings turn on, gets a no and a line. So
does an unknown kind, another machine, added permissions, or a folder that is missing, fits no line
or lies behind a link, as in D-385. Only the session's own folder may lie behind one. Another
unknown field refuses nothing, or a Codex update could stop every command. Why: the owner decides on
what the card shows. Cost: a longer card, and a new field that widens a yes shows only once this
names it. Instead of: the model's reason, which can change with each call and ask again.

### D-391: The card of a Codex patch says what it does to each file, and where it moves one

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #884. Fixes K-405. It adds to D-120, D-376, D-385 and D-389.

Codex's request names no file, so the card is built from the patch's own item. A patch that only
edits still shows its paths alone. Any other shows a line for each file: `Edit`, `New file`,
`Replace`, `Delete`, or `Edit and move` with both paths, and whether that replaces a file there.
"Allow for this run" covers exactly that text. The new text stays out, as in D-376. A hook of
WebChat's own counts the changes in the whole patch just before Codex asks. Another number than the
card's, or none, gets a no and a line. So does an unknown kind, a move onto the same file, a path
behind a link other than the session's own folder, a name that fits no line and a long list. A card
that is no longer true after the yes gets a no. Nothing counts while Codex knows another machine or
runs under WebChat's own rules, which turn hooks off, so there each patch that asks gets a no. Why:
the owner decides on what the card shows. Cost: the same once hooks are off or a Codex update
changes them, and a no for an edit through a link or a rename of letter case only. Instead of:
Codex's raw items or session file, which do not always hold the whole patch.

### D-392: A Claude Code command's card says when it asks to leave the sandbox, and a `cd` holds for one command

Status: Superseded by D-426 in #954. Accepted 2026-12-26 in #882. Fixes K-407. It adds to D-120 and D-376, and changes D-165.

When Claude Code asks to run a command outside its sandbox, the card starts with WebChat's own
line, as Codex's does (D-389). It says "may", since WebChat does not know whether that sandbox is
on. So no line does not mean a sandbox: the owner may have it off, or have excluded the command.
"Allow for this run" covers exactly that text. In own setup a `cd` holds only for the command it is
in, so a later command for that folder names it again, as in `cd packages/site && npm test`. Claude
Code's `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR` does that. It goes in `--settings`, where it wins
over the project's settings and the owner's own. Why: the owner decides on what the card shows, and
Claude Code names no folder when it asks. Cost: this differs from the owner's terminal, also for an
owner who set that switch otherwise. Claude Code tells its model so. Instead of: a hook that tells
each command's folder, which owners' settings can turn off.

### D-395: A skill proves the agent by acting as its owner, on stand-ins

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #886. It adds to D-210. Changed 2026-12-27: `world.ts` moved to `test/`.

`test/world.ts` starts a server, a page and an agent of its own, and the skill `verify-agent` says
how to drive them in a headless browser: which steps an owner takes, and what shows that each
worked. The agent gets a home, a login shell and a PATH of its own, so each coding agent's name
leads to a stand-in or to nothing. `world.ts` checks that the way `desktop` settles its PATH, and
starts no agent otherwise. Why: the tests run the agent without its page, so nothing showed that it
all works for its owner. Cost: a stand-in repeats only what somebody wrote down, so a change in a
real program shows only to a person, from the list in `features/README.md`. The pages also need care
when the app's words change.
Instead of: a real coding agent for each harness, which uses its owner's login and money.

### D-396: A sealed mark note carries a chat's name, pin and snooze

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #891. It adds to D-253.

`MessageContent.mark` names a chat by the client id of its first message, `to`, and may hold a
`title`, `pinned` and `until`, a snooze's end. `threadsOf` counts only the owner's notes and keeps
the newest value of each field on its own. An empty title brings back the first message, and
`until: 0` ends a snooze. The reader drops a bad field, and a note with none. The agent ignores it.
Why: all three have to reach the owner's other devices, and the server must read none of them, so
it learns only that a message was sent. Cost: each change is one more message in the chat's history.
Instead of: more fields on `dismissed`, which an older page reads as settling the chat.

### D-397: A pull request's diff passes through the server, and its open files share what they draw

Status: Accepted 2026-12-27 in #892, for R-40. It adds to D-202 and D-302.

A changed file in a pull request's details opens to its diff. The first one opened loads the patches
of 50 files from GitHub's REST API with the viewer's own token, and Show more files loads the next.
The server keeps and logs none of the code. Each answer names the head commit, read after the files,
so a push in between shows as moved, and the page offers Load again instead of mixing two commits.
The open diffs have a `room` of 10,000 of their own, 300 to 400 rows of code: one past it shows its
start and links to GitHub. A person loads 60 such pages in 15 minutes. Why: the merge button is in
WebChat, and the code was not. Cost: the server sees that code (D-020), and a reader of long diffs
closes one to see the next. Instead of: one room with the texts, where a long description would hide
the code; or the raw diff in one answer, which was 7.5 MB for one pull request with a bundle in it.

### D-398: The page refuses every dropped file

Status: Accepted 2026-12-27 in #894. It adds to D-197 and D-258. Changed in #954: no part of the page takes a dropped file (D-426).

A browser opens a dropped file unless the page prevents both `dragover` and `drop`. `catchFiles` in
`client/src/drop.ts` does that at `window` for each drag of files that nothing below it took. Why: a
file that misses its target must not cost the owner the page. Cost: nobody can open a file by
dropping it on WebChat, and a new place for files must prevent both events itself.

### D-399: Sealed `changes`, `changeList` and `patch` carry what a chat changed

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #896.

The owner's `changes` asks for a chat's list of changed files, or with `file` for one diff. The
agent answers with `changeList` or `patch`, and an agent that does so sets `AGENT_LEVEL.changes`.
The list fits `fileListBytes` and the diff's text `patchBytes`, both as JSON, so one message holds
either. The reader leaves out a file with a bad path or count, and drops a list or diff over its
limit. Why: the server must read neither names nor code. Cost: a long diff arrives cut.
Instead of: the diff as an uploaded file, which spends the upload quota and expires.

### D-402: The agents sidebar searches the text of agent chats on the device

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #897, for R-33. It adds to D-133, D-247 and D-267.

`searchThreads` in `client/src/agents.ts` looks for the typed words as one phrase, in any letter
case, in what the page already holds: first in the code and the first 50 characters of the title,
then in each message, from the newest back. A chat found by its text shows a line of that message,
cut around the match, as plain text. Opening it scrolls there and stays until the reader scrolls.
While a chat's history is not all in, the list says that older messages are not searched yet. Why:
the server cannot read the chats and must not learn the words. With 5,000 messages of 5.2 million
characters, the search itself takes about 4 ms. Cost: one match for each chat, and nothing in the
agent's steps, which load with an open chat. Marks of Markdown show as typed and can split a phrase.
Instead of: a stored index, which is more to keep sealed; search on the server, against rule 1.

### D-404: A chat asks its agent to publish its branch with a signed `publish`

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #900, for R-47. It adds to D-102.

The owner's `publish` names the chat by its first message's client id and carries the title of the
pull request, at most 120 characters. An `answer` may name the pull request the agent opened, as a
repository and a number. An agent that opens one sets `AGENT_LEVEL.publishes`. Both are sealed
`prompt` content. Why: the server must not learn the title, and an older message reads as before.
Cost: an older agent ignores a `publish`, so a page must ask only an agent with that level.
Instead of: the pull request's address, which the reader can build from the two.

### D-403: A pin keeps a chat out of Settled, and a snooze ends at its time or at a turn for the owner

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #902, for R-35. It adds to D-247, D-253 and D-396.

A pinned chat stands first in its group, except in a search, and settles only by hand. A snoozed one
stands in Settled with its time. `threadsOf` drops the snooze when the agent answers, asks or fails,
and when the owner replies, answers or settles; progress, steps and a merge leave it. Of a settle and
a snooze the newest counts. A chat whose snooze ended stays in Done until a newer turn, like an
unsettled one. Each page reads its own clock, with one timer for the nearest end. The choices are
local: 18:00 today or three hours on, whichever is later, 9:00 tomorrow, and 9:00 next Monday. Pin,
Snooze and Rename share a menu beside Settle. Why: a chat of the whole week sank, and one that can
wait stayed in the way. Cost: late in the evening "later today" passes midnight; the menu shows it.
Instead of: a button for each, which leaves a row at 375 pixels no room for its title.

### D-405: An agent's schedules travel sealed, and a due chat needs the owner's schedule

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #901, for R-45.

The owner sends `schedule`, a task or its removal, and the agent answers with `scheduleState`, the
tasks it holds with the next and the last missed time. A task's chat starts with the agent's `due`
prompt. `threadsOf` shows it only from the chat's own agent and only for an id the owner sent a
schedule with; a later removal keeps the chat. Why: the server must not read a task, and an agent
must not start a chat for one its owner never set. An agent that does this sets
`AGENT_LEVEL.schedules`. Cost: a device shows the chat only once it holds the schedule's message.

### D-406: After a coding agent's update, its owner checks what a stand-in cannot show

Status: Superseded by D-426 in #954. Accepted 2026-12-27. It adds to D-210 and D-395.

A person tries the new version in the app and compares it with what the code expects:
- Claude Code: `error_max_structured_output_retries` after refused forms, `[structured-output-enforce]`
  (D-118, D-269), `unifiedWindows` (D-190), a `modelUsage` that runs over the session (D-424), the
  origin `task-notification` (D-248), the fields of its Bash tool, that a `cd` holds for one command
  (D-392), and `entrypoint` `cli` of a terminal (D-213).
- Codex, with `codex app-server generate-ts --experimental`: the fields of a command (D-389), a patch
  and `hook/completed` before its request (D-391), `_meta.tool_params` (D-283), its questions (D-385),
  `turn/steer`: its fields, a refusal once the turn has ended (D-408), source kind `cli` (D-213), and
  the fields of `account/rateLimits/read`, its `updated` and `thread/tokenUsage/updated` (D-424).
- A fork (D-420): `--resume-session-at` with an `assistant` `uuid`, `thread/fork` with `lastTurnId`.
- Hermes and Antigravity: what `session/request_permission` (D-376) and `elicitation/create` (D-268) hold.
- Claude Code and Codex: a bot's wall lets them keep their sign-in (`keeps`), or it signs the owner out.
Why: a stand-in repeats what somebody wrote down. Cost: nothing reminds the owner of an update.
### D-407: A list of messages stays at its end by itself

Status: Accepted 2026-12-27. It adds to D-259.

`useFollow` watches the size of the list and of each row, so a card, an image or late colors keep the
reader at the newest message, and no component says that it grew. What grows within 100 ms of a click
in the list was opened by the reader: it stays where they look, and the button to the newest message
shows. Why: a component that loads late had to send an event, and its author forgot. Cost: something
that loads by itself just after a click can leave the reader above the end. Instead of: the event.

### D-401: A chat can work in a worktree of its own

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #895. It changes D-102 and D-207. Changed in #907: a fork's worktree (D-420). Changed in #945: a copy with a submodule stays (D-423).

A new chat's signed prompt may say `worktree`. On its first turn the agent fetches the default
branch (D-207), makes a worktree of the owner's folder in its own home, on the branch `agent/<slug
of the chat's first words>`, saves it on the conversation, and runs every turn there, in the owner's
own setup (D-165). The page offers it only for a folder with a GitHub repository, to an agent whose
level names `AGENT_LEVEL.worktrees`, sent only when a linked harness runs own setup. A folder with
no Git, no GitHub repository or no commit gets one sentence and no turn. When the chat ends, the
worktree goes only if it is still on its branch with nothing uncommitted or untracked, and the
branch only if it has no commit of its own; a note in the chat says where work stays. Why: two chats
on one repository overwrote each other, and a chat changed files its owner was editing. Cost: files
Git ignores, such as `.env` and `node_modules`, are not in the copy, and those made there are
deleted with a clean copy, unnamed. A project's other folders stay shared.
Instead of: a worktree for every chat, which hides the owner's uncommitted work from a chat about it.

### D-400: The agent shows a chat's changes only from a list it computes again

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #898, for R-26. It adds to D-399, D-401 and D-195.

"See changes" asks with `changes`, and `to` picks the folder: a run's worktree, a chat's own copy
or the connected folder. `Bench.patch` computes the list of `Bench.changes` again and gives a diff only
for a path in it, inside that folder. Git runs without hooks, locks, external diffs, converters,
fetches or a submodule's settings, for 30 seconds at most, and the agent reads a new file itself, a
link as a link. A Git that fails gets words, never an empty list. Both answers are kind `events`.
Why: a review needs no editor, and a page must never name a file to read. Cost: two messages a look,
no counts where a clone lacks old versions, and a clean filter runs, also one from the repository's
own `.git/config`: Git cannot compare a working file without it, and `git status` runs it too.
Instead of: a path as the page sends it, which reads any file; `--no-index`, which follows links.

### D-409: A chat publishes its branch on its owner's press

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #906, for R-48. It changes D-092, D-102 and D-167. Changed in #945: submodules (D-423).

The owner's signed `publish` (D-404) makes the agent commit what is left in the chat's own worktree
(D-401), take the branch into its keep, have one turn of the session write the description, push,
and open a draft. It runs once, between turns, and never while a background task or a turn of Claude
Code's own runs (D-248). The branch and the repository come from the place saved with the worktree,
never from a message or the harness, and a folder that now names another repository stops it. The
work is in the keep before that turn, so nothing the turn does is pushed; its text becomes the body
and nothing else. GitHub says which pull request is the branch's: an open one gets the commits, and
a merged or closed one is followed by a new draft. The keep's branch moves only once GitHub took a
push, so a refused commit can be rewritten. When the chat ends, `Bench.retire` treats the branch as
any other. Why: a chat's good code needed the owner's terminal. Cost: every file that Git does not
ignore goes along. Instead of: the number kept on disk, which a crash would lose.

### D-408: A queued message joins the running turn only when the coding agent says it did

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #910, for R-50. It adds to D-102.

The owner's `steer` names a waiting reply of plain words: one with a file, a card, or its own mode,
model or effort needs its own turn. The agent takes it off the queue only once Codex names the
running turn as its holder, and tells the page with `took`. A refusal, or no answer in 10 seconds,
leaves it queued and sends empty `events`. A turn that ended holds its answer until then, or until
Stop. After a restart the chat names all the messages the turn worked on, and a first turn's next
prompt holds them. Only a harness with the knob `steers` has the button: Codex. Why: a reply that
leaves the queue first is lost when the turn ends at that moment. Cost: a yes after the 10 seconds
is answered twice. Instead of: stop the turn and ask again, which throws its work away.

### D-410: A signed schedule is the order for each of its runs

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #909, for R-46. It changes D-102 and adds to D-405. Changed in #934 (K-455): a pause or a removal counts however late, and a late resume undoes only a pause that came late too. Changed in #922: Antigravity runs none (D-422).

The owner signs a task once: its text, days, time, repository, harness, model, effort and permission
mode. The agent takes it like a prompt (D-102), keeps it in its own file, and starts each run with
no new signature, exactly as signed, in a worktree of its own (D-401) or not at all. It looks at its
clock right after each check-in, so a pause that waits on the server counts first, and offline it
starts nothing. A missed time runs once, within that day or 5 minutes, and a late chat says so; an
older one is skipped. A run waits while the task's last chat works, or `LIMITS.scheduledRuns` (3)
scheduled chats do, not counting those that wait for their owner: more could hit the send limit and
lose an answer. `scheduleState` names the version of each task the agent holds, so no lost change or
file shows as saved. The tasks end with the agent's account (D-236). Why: nobody is there to sign
when a task is due. Cost: the server sees when such a chat starts, and a task runs until its owner
stops it. Instead of: a timer, which could start a task before its pause came.

### D-424: The agent keeps what each turn spent and how full each plan is

Status: Superseded by D-426 in #954. Accepted 2026-12-28 in #919, for R-55. It changes D-190 and adds to D-421.

Agent settings has a Usage page: each coding agent's plan limits with the time they are from, and
what it spent today, in 7 and in 30 days, by model. The agent takes only what a coding agent says by
itself or answers on its own protocol: Claude Code's `rate_limit_event` and `result`, Codex's
`account/rateLimits/read`, `account/rateLimits/updated` and `thread/tokenUsage/updated`, and the
`cost` of an ACP `usage_update`, whose `used` is the context and not a spend. These totals run over
a session, so the agent keeps the last of each and counts what it grew by. When Claude Code's start
is unknown, as in a fork, the turn counts its own tokens and no cost. `usage.jsonl` holds each
turn's time, coding agent, models, tokens, duration and cost for `LIMITS.usageDays` (90), never a
word of a chat, and goes when the agent is paired with another account. A duration leaves out what a
turn waited for its owner, and a day is one of the agent's machine. The page gets sums, sealed in
`setupState`, with at most `LIMITS.usageModels` (6) rows for each coding agent, so they fit one
message. An older agent sends none, and the page says to update it. Why: an owner of several could
not see which had room left. Cost: work outside WebChat is not counted, but a session used in a
terminal between two turns counts into the next; a Claude Code turn that ends before its `result`,
as when a card is stopped, counts its time and no tokens; when Claude Code starts its totals again,
a turn that then spends more than the old total counts only the difference; the last limits stay
after a switch to an API key; Codex reports no cost, and a limit that is neither 5 hours nor a week
is only logged. Instead of: a price table of ours, which goes stale; a billing address asked with
the owner's sign-in, which is not ours to use; a `/usage` turn (D-190).

### D-421: A chat goes on when its usage limit resets, if its owner says so

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #913, for R-44. It changes D-102 and adds to D-190 and D-410. Changed in #919: Codex reports limits too (D-424).

After a turn failed while a limit of the plan is used up, the page offers "Continue at" the time
when each such limit has reset (D-190); Fable's counts only for a Fable model. The button sends a
`reply` with `startAt`. The agent refuses a time that has passed or is over 8 days away, and keeps
the reply on the conversation, outside the queue, also through a restart. It looks right after each
check-in, as for schedules, and starts at most `LIMITS.scheduledRuns` (3) such chats then, since one
limit stops them all. The chat is saved without the reply first, so it starts once, and `took` tells
the page. Any Stop or new message drops it, whatever the clock of its device says, and one over 10
minutes late if it is signed later. It ends with the agent's account (D-236). The page promises a
start only once the agent has the reply. Nothing tries again. Why: a limit often resets at night.
Cost: the server sees a chat go on with no message, which hints at the reset, and could hold back a
Stop; ACP agents report no limits. Instead of: trying again by itself, unasked.

### D-420: A fork copies the session up to an answer, or retells the chat when it cannot

Status: Superseded by D-426 in #954. Accepted 2026-12-27 in #907, for R-39. It changes D-102 and D-401.

A prompt's `fork` names a chat by its first message, and the last message to keep. The agent takes
it only for a chat it still holds in the same direct chat, and refuses any other. It keeps which
turn of which session gave each of a chat's last 200 answers. With the same harness and setup, the
session is a copy up to that turn. Otherwise, for an older answer or when the harness refuses, the
first brief quotes what both said, without a reply dropped as it waited (D-421), in the page's order
and the newest that fit in 100,000 bytes, and a `note` says so. Only a no is a refusal: in Claude
Code an end before its `init` line, in Codex an `RpcError`. Files attached up to there are saved
again. A chat in its own worktree forks into another, which starts as the first is now, uncommitted
files too, or from the branch an ended one left, or else, saying so, from the default branch. The
page asks `forkAt`: an older agent would start a chat that knows nothing. Why: one wrong turn colors
all that follows, and text alone loses what the agent read and ran. Cost: files stay as they are.

### D-423: The agent's own Git calls never look inside a submodule

Status: Superseded by D-426 in #954. Accepted 2026-12-28 in #945, for K-521. It adds to D-400, D-401 and D-409.

An agent can make a submodule in the folder it writes, with a configuration that names programs. Git
starts them outside that agent's sandbox and permissions when `status`, `add`, `diff-index` or
`worktree remove` looks for changes inside. So every call that can look passes
`--ignore-submodules=dirty`, which no `.gitmodules` file overrides. A moved submodule goes into a
publish with `update-index`, which reads only its commit, and no fetch or checkout enters one. A copy
in which a submodule is checked out stays when its chat ends. A fork gets each submodule at its
branch's commit. A repository of its own that is no submodule stops a publish, since Git would push
its commit without its files. Why: closing a chat ran what its agent had planted, and a submodule
whose server refused made every fetch fail. Cost: such a copy stays on disk until its owner deletes
it, and what is not committed inside a submodule shows nowhere. Instead of:
`diff.ignoreSubmodules=all`, which `ignore = none` undoes and `diff-index` does not read.
### D-422: Antigravity runs no bot, no task and no fix round without its owner

Status: Superseded by D-426 in #954. Accepted 2026-12-28 in #922. Fixes K-420. It changes D-254, D-265, D-290 and D-410.

A harness with the knob `attended`, today Antigravity, offers no `bot` knob, so it runs no bot. A
task that is due posts its chat with the reason and starts nothing; the owner's reply there runs it.
A failed check or a conflict on its draft is reported as a review is and waits for the owner's go,
once for each head and with no limit of three rounds. The page greys it out for bots and tasks. Why:
Antigravity's terms allow another interface over ACP, but Google's forum staff wrote on 2026-12-01
that they still act against "unattended background automation" on a personal login, and that a second
violation after an appeal ends the access for good. Cost: it holds for a Gemini API key too, since
the agent cannot tell which sign-in Antigravity uses. Three starts stay, each after an act of the
owner: a card run that waited for another draft (D-128), a reply set for later (D-421), and the check
of a card that a terminal session sends, which another agent there may send too.
Instead of: a warning, which leaves the risk to an owner who never reads the terms; or taking its
bot setup out, which D-290 checked and a word from Google may bring back.

### D-425: An agent's check-ins share one connection, and its answers come in brotli

Status: Superseded by D-426 in #954. Accepted 2026-12-28 in #951. It changes D-232 and adds to D-201 and D-272.

`Api` in `agent/api.ts` sends every check-in over one connection, which it keeps for two minutes of
silence. Node's own agent closes one after 5 seconds, so each check-in, 15 or 60 seconds after the
last, paid for a new TLS handshake. A kept connection can die unseen, as when a laptop sleeps or
changes its network. So a check-in that gets no answer on one within 10 seconds, or whose connection
drops, goes out once more on a new one. Only check-ins do, since the server may get the same one
twice; a message still fails and is sent again under its own id (D-061). The ring stream has a
connection of its own, without Node's probe of every idle second. The agent asks for brotli. Why, on
a test server over HTTPS: an idle check-in takes 0.8 kB down and 0.6 kB up, not 3.2 kB and 2.3 kB,
and a full answer with 25 people 4.5 kB, not 11.7 kB. Cost: a ring stream that dies is noticed after
a minute of silence, not after about 10 seconds, and until then the check-ins cover it; unpacking
holds 1 to 2 MB more. Instead of: one connection for every request, which could send a message twice.

### D-426: WebChat is a ticket manager, and its old agents are hidden, not deleted

Status: Accepted 2026-12-30 in #954, for R-136. It supersedes the decisions on coding agents, bots and card runs, and changes D-001. Changed in #961 (K-536): a line that a person wrote is not hidden.

WebChat keeps the board, chat and pull requests, with Docs, Decisions and the desktop app. A person
writes, moves and reviews each card, and none needs a check. No row or table went. `isPerson` and
`isShown` in `server/db/rows.ts` keep an agent, its seats and its direct chats out of every answer,
count and alert, and its session gets `403 agents_gone`. A list still names it, as deleted, with its
public keys, so what it signed opens. `withoutAgentLines` hides a line on a card only in a form that
the page wrote for an agent: `Checked:` with a verdict and a hash, or dated November or December
2026 and starting with "Read"; `Session:` with an id; and `Overlap with` a card or a pull request.
Any other line shows, since a person whose line is hidden thinks it is lost. A page that knew an
agent to hold a chat's key makes the next one without it (D-369). Where another entry says that the
agent does something too, only the page does. Why: agents were more than half of the code, and a
card needed one to reach the board. Cost: until R-138 their rows stay in the database and its dumps,
and a device that never saw an agent in a chat makes no new key by itself: there only the server
keeps new messages from it. An agent's early check that does not start with "Read" shows, and a
person's line in one of these forms does not. Instead of: deleting the rows now, which no dump older
than a week undoes; or a switch that turns agents off, which keeps the code.

### D-427: Any member gives a card to someone and moves it to any lane

Status: Accepted 2026-12-30 in #955, for R-137. It supersedes D-148, and changes D-147, D-149, D-150, D-158 and D-244.

A card's status is what its newest revision says, whoever wrote it. `Assignee: @bo` in its text
names the one member who does it; a name that is no member's stays text and counts as nobody. A card
that starts to run with no assignee goes to who moved it, and **Pick** offers only a card that is
free or already the user's. Only who opened a card deletes it. `cardDrag.ts` lifts a card with a
mouse after 6 pixels and with a finger after 300 ms, so a swipe still scrolls, and every element
with `data-lane` takes a drop, a phone's tabs too. Shift with an arrow key and **Move to…** do the
same. The page shows a move at once and takes it back when the save fails. Why: a team plans
together, and a card waited for one person who was away. Cost: a teammate can close or move back
anything, which its history shows; a move that D-148 refused, if it is a card's newest revision, now
stands; and an older page shows the gates until it reloads (D-040). Instead of: roles or a setting
per team, which a small team does not need; or a drag library, for one gesture.

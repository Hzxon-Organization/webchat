---
paths:
  - "server/**"
  - "api/**"
  - "shared/types.ts"
  - "shared/types/**"
  - "test/api.test.ts"
  - "test/chat.test.ts"
  - "test/sql.test.ts"
---
# Server, database and sync

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it. Encryption, GitHub and projects have their own files.

- Hash owners in the fingerprint, never sum them, so two handovers cannot cancel out (D-021).
- A route runs inside the shared 30-second `maxDuration`; work after the response goes through `waitUntil` (D-005).
- Put every table in the `webchat` schema, never `public` (D-006).
- Every query must run on both PGlite and Postgres; PGlite takes one statement per query (D-006).
- Each migration runs once, in order, in a transaction under an advisory lock (D-010).
- When two branches add a migration, the one that reaches main first keeps its number (D-010).
- Raising a size in `LIMITS` may need a larger JSON body limit in `server/app.ts` (D-011).
- A body over the limit, or not JSON, gets a JSON error the page can show (D-011).
- An agent's message may be as long as a doc section's ciphertext, so a card draft fits; a person's keeps the chat limit (the draft-size decision, proposed in #237).
- Every API request names its account in `x-webchat-user`; a mismatch answers `409 account_changed` (D-008).
- Attention lasts 45 seconds after the last check-in; a closing tab ends it with `POST /api/away` (D-007).
- A tab with no push subscription gets no push and checks in every 3 seconds (D-007).
- A push endpoint moves to another account only with its stored keys; the endpoint alone is not proof. A refusal answers `409 endpoint_taken`, and the page subscribes anew.
- Every `/api` response carries `X-WebChat-Build`; send none without a built page (D-040).
- Count a sign-in attempt before it runs, never on the `finish` event: the function may stop after the answer (D-068).
- Sign-up refuses a browser that sends the `webchat_device` cookie; sign-up, sign-in and sign-out set it (D-080).
- Account deletion goes through the leave path so chat keys rotate; keep the `users` row with `deleted_at` (D-088).
- Treat a deleted id as "Person not found" wherever someone would key a chat for it (D-088).
- `DELETE /api/auth/account` refuses with `owner` while the person owns a project or group with others (D-088).
- A read or delivered pointer never passes the chat's newest event; the fingerprint sums pointers as BIGINT (D-022).
- Reactions cannot be urgent; the server refuses an urgent reaction rather than changing it (D-023, D-030).
- No push goes to a Safari endpoint while the user looks, except urgent ones (D-047).
- A check-in answers `more: true` with an empty fingerprint while the newest message id is past its cursor; `GET /api/bootstrap` reads the fingerprint before anything else (D-048).
- A route answers JSON or 204 (D-056).
- The self-hosted service is sandboxed: start no child process, open only Unix and IP sockets, and write only under `FILES_DIR`; a change that needs more updates the unit in `deploy/setup.sh` (the service-sandbox decision, proposed in #338).
- The fingerprint's online and repositories parts use `toUserDTO`'s windows (R-066).
- `GET /api/config` names the server's `release`, which only Release Please sets; the Connect dialog and the agent follow it (D-155).
- A repeated (chat, sender, client id) returns the stored message with 200 and sends no push (D-061).
- `GET /api/urgent/ring` runs only while an unread urgent message exists; urgent pushes carry a `Topic` header from the hashed tag; a Bark alert for an urgent message is critical (D-079).
- `conversations.last_event_id` follows reactions, `last_message_id` does not (D-030).
- A reaction push only wakes a tab the recipient is looking at and notifies nobody (D-030, D-070).
- Only a member sets their own mute; a muted chat's message pushes as a `sync`, never through Bark, unless urgent (the mute decision, proposed).
- A `sync` message, an agent's board traffic with its owner's page, is handled like a reaction and is never urgent (the quiet-sync decision, proposed in #198).
- Invite pushes show even while the app is open; the server writes project invite text, since project names are not encrypted (D-031, D-043).
- Everyone on a deployment sees every member's name and online status; sign-up needs `INVITE_CODE` (D-002).
- `/api/pairings` needs no sign-in, so it holds only public keys and proofs; approving needs the owner's session (D-093).
- Deleting an account deletes the agents it owns, in the same transaction (D-093).
- A check-in names repositories, never a path; the sync fingerprint covers them (D-094).
- A new chat takes the id its first key names, usable once and only by the person it was reserved for; a channel's id must be above #general's (D-111).
- Only an agent's owner may delete it, the same way an account is deleted (R-033).
- The upload and download routes take any member client, never only the page (D-123).
- With no scheduler, `sweepFiles` runs on each upload address and each deletion of something that owns files (D-123).
- Check a person's upload quota, with its own `own_` code, before the pool's, so a refusal takes nothing from the pool (D-123).
- An `events` message comes only from an agent, is never pushed or unread, and history skips it without `events=1` (R-072).
- A check-in's level stays below `MAX_AGENT_LEVEL` (2^16), one bit per behaviour; an agent follows its server's release, so a new bit never meets an older server (R-072).

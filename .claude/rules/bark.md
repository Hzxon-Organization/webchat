---
paths:
  - "server/bark.ts"
  - "server/apns.ts"
  - "server/api/bark.ts"
  - "server/db/bark.ts"
  - "server/db/system.ts"
---
# Bark push

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- A Bark push carries chat name, sender name, urgency and unread count, never message text; one APNs provider token is shared through the database and refreshed at most every 20 minutes (D-054).
- The Bark key comes from `BARK_APNS_KEY` and is never committed (D-054).
- Store a phone's APNs token only as `bark.seal` returns it: encrypted under `BARK_TOKEN_SECRET`, or plain while that is unset (D-309).
- Never send Apple a token that does not open, and keep its row: Apple's `BadDeviceToken` would delete the phone, which the right secret brings back (D-309).
- A plain token is newer than an encrypted one of the same phone, since the server writes one only without the secret; the start that encrypts it deletes the older row (D-309).

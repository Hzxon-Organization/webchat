---
paths:
  - "server/api/projects.ts"
  - "server/db/projects.ts"
  - "server/api/conversations.ts"
  - "server/db/conversations.ts"
  - "client/src/chat/members.ts"
  - "client/src/components/MembersDialog.tsx"
  - "client/src/components/NewChatDialog.tsx"
  - "client/src/components/ProjectDialogs.tsx"
  - "test/channelName.test.ts"
  - "server/api/context.ts"
  - "server/api/helpers.ts"
  - "server/db/helpers.ts"
  - "client/src/chat/core.ts"
  - "client/src/components/AgentsView.tsx"
  - "client/src/components/Sidebar.tsx"
  - "shared/types/chat.ts"
---
# Projects, channels and groups

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- Text a person reads says "team"; code, routes, tables and push kinds keep `project` (D-187).
- Every project member is a member of every channel; there are no private channels (D-024).
- Never change a chat's `type` or `project_id`, or a direct chat's two members: every device and agent that knew the chat would refuse it (D-312).
- Pass the server's answer for a new group, channel or team through `asMade` before anything else reads it. A new direct chat may be one that exists, so `startDirectChat` compares its person instead (D-312).
- Take a team's chats only through `channelsOf`: a direct chat or a group is never one, whatever team it names (D-312).
- A new channel's key is wrapped for exactly the current members, by a member; adding people wraps every channel's current key for them, under the project's row lock (D-025).
- A stale view answers `409 stale_project` or `409 stale_group`; the page reloads and retries once, and shows a second conflict as an error (D-025, D-039, D-043). What makes keys for a list the user saw, a new channel or a removal, passes that list to `retryIfStale`, which stops when someone new is in it (D-365).
- The adder wraps its own opened copy of each key; each key links the one it replaced so newcomers read history; their read pointers start at the newest (D-026, D-043).
- Add at most 20 to a group at once; under the lock the server checks the copies cover exactly those added, the key is current and the adder is a member, for projects too (D-043).
- A group from before encryption with no key takes members without a key copy; a member's click keys it for everyone (D-043, D-285).
- Channel names go through `toChannelName` and `isChannelName` in `shared/types/chat.ts` on both sides; unique per project (D-027, D-065).
- Only the owner removes people, deletes or hands over; `created_by` names the owner (`ownerId` in the API); a group with no owner is open to any member (D-039, D-045).
- Only the owner deletes a channel, under the project's lock, and never #general: each device keeps the lowest channel id of the first list it saw for it, and its key opens the docs (D-081, D-096, D-353).
- Removal rekeys every chat of the project or group in the same request (D-039, D-044).
- A person's agents leave or are removed with them, in the same transaction; the page's `leavesWith` and the server's `withTheirAgents` must pick the same members. An agent joins only where its owner is (D-044).
- A project or group always has an owner among its members: the owner hands over before leaving, and the last member of a group deletes it (D-045).
- Only a person owns a project or group, never an agent; the dialog and the server both refuse it (D-114).
- Of being added, removed, leaving and handing over, only being added sends a notification (D-031, D-039, D-045).

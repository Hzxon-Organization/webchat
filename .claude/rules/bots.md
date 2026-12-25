---
paths:
  - "agent/bots.ts"
  - "client/src/bots.ts"
  - "client/src/components/BotsView.tsx"
  - "shared/types/bots.ts"
  - "test/bots.test.ts"
  - "test/botsPage.test.ts"
---

# Bots

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- A bot's turn goes through `BotTurn` with its `harness`, `model`, `effort` and `talkOnly`. Any bot with a `team`, and any teammate turn, runs talk-only (`talk: true`) on a `talk` harness; an owner-only bot with no team may run a non-`talk` harness only with `own: true`, `mode: 'plan'` and no `permit` in an empty scratch folder (D-265).
- Team bots and non-`talk` owner-only bots are isolated in `peers()` and in the Bots profile, so teammate text never reaches a harness with tools (D-265).
- An order counts only from the owner, signed within 10 minutes, once per client id, in their direct chat with the agent (D-265, D-102).
- A post, or a word to a teammate's bot, leaves only through `offer`, which asks the owner unless the bot is `free` (D-265).
- A turn that a teammate's words or bot started, and any turn in a talk with a teammate's bot, never holds the owner's chat with the bot (D-266).
- A turn that a teammate's words or bot started, and every turn in a talk with a teammate's bot, whoever started it, runs only on a login billed per use, with `noTalk` unset. One waking may hold the owner's words too: it is still a teammate's turn, or drops the teammate's words (D-266, D-182).
- A `wire` counts only from the agent the talk is with, and a refusal to a teammate's bot names nothing of the owner's computer (D-266).
- `team` and `wire` notes go as kind `sync`, and the chat view hides that kind; only `said` and `ask` count as unread (D-266).
- A new field of a bot note goes through `readBotNote` in `shared/e2ee.ts`, which drops a note that breaks a limit (D-265).
- The page sends no order while the agent is offline, and treats one the agent did not confirm in 10 minutes as lost (D-265).
- What is unread in a bot is kept per device, in `docsSeen`; the agent chat's read pointer moves from the Bots page only while no session's message is unread, and the Agents dot leaves bots out (D-265).

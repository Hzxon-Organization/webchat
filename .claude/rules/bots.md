---
paths:
  - "agent/bots.ts"
  - "agent/folder.ts"
  - "agent/wall.ts"
  - "client/src/bots.ts"
  - "client/src/components/BotsView.tsx"
  - "shared/types/bots.ts"
  - "test/bots.test.ts"
  - "test/botsPage.test.ts"
  - "test/sandbox.test.ts"
---

# Bots

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- A bot hears only its owner, the clock and its owner's other bots. No message from a channel or a teammate reaches a bot or starts its turn, and a bot writes only in its owner's chat with the agent. A talk that an older agent kept with a teammate's bot holds `agent`, and leaves no note in the bot's log (D-286).
- A bot's turn goes through `BotTurn` with its `harness`, `model` and `effort`, only on a harness that declares the `bot` knob, and only as `Turn.bot`, never with `own`, `talk` or a `permit`. `Turn.bot` names what the owner picked, and nothing else may give a bot a tool (D-265, D-290).
- A bot's folder and web search count only behind the wall: `LocalBench.turn` refuses them where `WALLED` is false, and the page offers them only with `AGENT_LEVEL.botTools` (D-290).
- A bot reads its folder only through `openFolder`, which refuses with an ordinary answer, never an error: Hermes 1.1.1 pauses a server for a minute after three failed calls (D-290).
- Everything a bot hears goes through `LocalBench.turn`, which writes the `@` before a word as `＠`: Hermes 1.1.1 fetches what `@url:` names in a prompt, with no tool call for a layer of the sandbox to see. An adapter adds no text of others to a bot's prompt after that (D-290).
- Behind the wall a harness must still store its sign-in, or a refresh signs the owner out: `keeps` names the files Claude Code 2.1.358 and Codex 0.180.0 lock and replace, and the keychain's folder stays writable. Check the names after an update of either (D-290).
- An ACP bot's home in the agent's folder serves one running bot at a time, and each bot works in its `work` folder: Hermes's gateway outlives the bot that started it and keeps that bot's wall. It starts from the environment its installer recorded, with `HERMES_INSTALL_STATE_DIR`, since the `hermes` command installs 750 MB of packages into each new home. A bot's process gets no `WEBCHAT_SESSION`, or `endLeft` would kill that gateway under the next bot (D-290).
- Of a team, a bot reads only the board its owner picked, and only while both the owner and the agent are in that team: the lines of `botBoard`, then what it looks up through `afterReads`, all fenced with `TEAMMATES`. Its lookups go on in the turn's own session, which ends after the last answer (D-287, D-169).
- The page shows a bot's board only through `botBoards` in `client/src/bots.ts`, since an agent without `AGENT_LEVEL.botBoards` drops the pick without a word (D-287).
- An order counts only from the owner, signed within 10 minutes, once per client id, in their direct chat with the agent (D-265, D-102).
- Of a bot's notes, only `said` goes as kind `message` and counts as unread (D-265).
- `tell` in `agent/bots.ts` repeats one bot's `saved` note at a time, so that the newest 250 messages name every bot, and `all` in it keeps the page's list in one order while older ones load. No note goes out while a repeat is on its way: one that lands after `removed` brings the bot back for good (D-368).
- A new field of a bot note goes through `readBotNote` in `shared/e2ee.ts`, which drops a note that breaks a limit. It still reads `post`, which names the bot in a channel's history, and an old `ask` as `said` (D-265, D-286).
- The page sends no order while the agent is offline, and treats one the agent did not confirm in 10 minutes as lost (D-265).
- What is unread in a bot is kept per device, in `docsSeen`; the agent chat's read pointer moves from the Bots page only while no session's message is unread, and the Agents dot leaves bots out (D-265).

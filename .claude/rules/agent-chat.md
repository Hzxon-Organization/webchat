---
paths:
  - "agent/conversations.ts"
  - "agent/approve.ts"
  - "agent/permits.ts"
  - "agent/pluginSchemas.ts"
  - "agent/client.ts"
  - "agent/room.ts"
  - "agent/plugin.ts"
  - "test/conversations.test.ts"
  - "test/permits.test.ts"
  - "test/agentChannel.ts"
  - "test/agentPrompts.ts"
  - "shared/types/agent.ts"
---
# Agent conversations, questions and sleep

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- A conversation message's sealed `prompt` names its client id, never the server's message id. The plugin heeds only its owner's, signed within 10 minutes, once per id: in their direct chat, or in a group or a channel it is in when the signed `agent` names it (D-102, D-089, K-47, D-169).
- A conversation keeps its session when its first turn ends with no answer: only a hand over gives it a new id. Its next turn resends the first brief with `Turn.resume` `'maybe'`, which every adapter must take for a session that may never have started (D-102).
- Replies sent while a turn runs queue in order up to `LIMITS.queuedReplies` when the agent's level has `AGENT_LEVEL.queues`; each last answer part, following draft, `failed` and `later` carries the waiting client ids in `queue`, a failure keeps the queue running, Stop and restarts drop waiting messages with one line, and a queued reply never closes an open question (D-102).
- A turn with no form answers with its text only through `plainReply`: in its owner's direct chat, and never with JSON written as text. A wrong form, a mention, a card run and a bot still fail (D-269).
- While `GROUPS.on` in `shared/types/agent.ts` is false, the default, `Conversations.handle` drops every message outside a direct chat and the page signs no mention, so the lines on mentions below hold only with it on. Answers in groups wait for a later version, and `test/agentSuite.ts` turns it on (D-169).
- A mention in a group or a channel, signed `agent`, gets only a talk-only turn, through `Conversations.talk`, the owner's own too unless their signed `groupOwn` is set: a member of a chat the owner is in too, signed, within 10 minutes, once per id, within `LIMITS.teammateAsksPerHour`, unless the owner's signed `noTalk` is set. It keeps no conversation, drafts nothing, and a failure tells the teammate nothing of the owner's laptop (D-169, R-079).
- A teammate's mention runs only on a harness whose `found()` says `subscription: false`; one that cannot tell counts as a subscription (D-182).
- A mention's turn reads at most one page (`LIMITS.pageSize`) of the chat since its last turn there, through `inChat`, fenced as teammates' text, and posts no drafts there (D-169, D-104).
- A restricted conversation runs in a scratch repository in the temp folder, never a worktree of the owner's checkout, whose `.git` it would share. Nothing from it is pushed (D-102, R-038).
- A chat works in a worktree only when its signed prompt says `worktree`, and only in own setup, which shares the owner's `.git` already: `converse` saves the place on the `Conversation` before the turn, and a folder that cannot have one fails with `NOT_APART`, never a turn in the owner's folder. The chat's end removes the worktree and its branch only through `Bench.retire`: it keeps a copy that left its branch or holds uncommitted or untracked files, and a branch with a commit, but files Git ignores go with a clean copy. What stays is named in a `note` that waits as `closing` on the `Conversation` until the server takes it, and a `note` never moves a thread's `last` (D-401).
- The keyholder forgets a folder only on its owner's signed `forget`, and removes its mark, never its files (D-101).
- While the `asleep` file exists the keyholder starts nothing. Only the owner's signed `sleep` or `webchat-agent sleep` writes it, and only `webchat-agent wake` removes it; neither command carries authority (D-113).
- The page asks only an agent whose check-in names `AGENT_LEVEL.answers` or above; older agents ignore prompts (D-103).
- A harness asks the owner only when the signed `asks` flag is set, since an older page never shows a question (D-120).
- An answer to a question counts once, from the owner, in their direct chat, within 10 minutes of signing, for the `seen` hash of what they saw (D-120).
- On the restricted path the agent allows nothing on its own but a command whose harness `sandboxed()` says cannot leave the sandbox, after `judge` passed its paths. A grant is exact-match and lasts only this run (D-120).
- The approval endpoint (`agent/approve.ts`) listens on 127.0.0.1 only, reads its token from a 0600 file, never arguments or the environment, and refuses a request with an `Origin`. Only the token of a bot's folder, which lets a caller read that folder and nothing else, goes in Codex's environment, since Codex takes it from no file (D-290). `--disallowedTools` hides it from the model (D-120).
- A question renders as plain text, never Markdown, since a command can hide in it. The lock screen shows only "Your agent asks your permission" (D-120), or "Your agent asks you a question" (D-268).
- Claude Code's `AskUserQuestion` and Antigravity's `ask_question` reach the owner as a permit question that also carries `questions`. An allow counts only with one answer to each and never becomes a grant; without them the agent gets a no, which tells Claude to ask in its reply. Its `detail` holds the questions as text, which is all an older page shows and all `seen` covers (D-268).
- The line that closes a question, such as "Stopped.", goes out beside the turn's own last line, and "I go to sleep now." goes out just after the agent fell asleep. Nothing waits for either: a test looks until the line is there, never just once (K-193, K-349).
- A form of a Codex MCP server takes only its own choices, so words of the owner's own bring the card again, never the server a value it did not offer (D-283).
- A question `questions` cannot carry goes to `Permits` as `unshown`: a `note` says what was asked, nobody waits, and it counts toward the run's limit (D-268). No allow for the run answers an `unshown` ask (D-391).
- An answer's or a planned run's `options` pass `readOptions` on both sides and show as plain text, only the newest while the thread waits; a pick sends its text as the owner's reply, never a signed field of its own (D-222).
- A session's steps reach its owner only when its signed prompt, or a card's signed request, says `events`. Runner steps cross the socket as data, through `readEvents` (R-072).
- A signed `card` mark asks for one new draft, or none when the check finds a duplicate or conflict, fenced as the owner's words; the agent keeps only that draft (R-071). On a conflict it asks whether the card changes it, and a yes puts a `Changes:` line in the draft (D-239).
- What a session runs with travels as the sealed `about` of its `events` messages. The runner's parts cross the socket as data, through `readAbout` (R-072).
- An answer from a turn Claude Code started on its own posts only through `Conversations.later`, after the owner's answer (`sent`) and the steps it follows, and only in a conversation that has not ended. A failed one goes through `failMention` outside the owner's direct chat, since its reason can name the laptop's folders. Stop with no owner's turn running ends the session (D-248).
- The runner rechecks a signed `model` and `effort` against `offers()`. A signed `mode` counts only in own setup; a restricted run keeps WebChat's mode (D-115, R-072).
- Pages show controls only with `AGENT_LEVEL.controls`, and the mode only with `AGENT_LEVEL.switches`. Pages offer no restricted setup, and show where a session ran only from its `about` (R-072, D-162, D-165).
- A hand over takes two signed replies: one naming the harness, then one carrying the summary as the owner edited it. A card run and its fix rounds never hand over (D-156).
- An own-setup turn in a connected folder makes no scratch copy that a later restricted turn would reuse (D-162).
- Terminal sessions are listed and resumed only in own setup in a connected folder, on the owner's signed ask, and checked as data by `readTerminalSessions` (R-072).
- While `TERMINAL.on` in `shared/types/agent.ts` is false, the default, the page offers no terminal session, and the agent lists none and fails a `resume`. It waits for a later version (D-213).
- A message the desktop app hands over goes only through `AgentClient.deliver`: opened and checked as a check-in's, once per sender and signed client id, never by the server's id, which the page process chose (D-168).
- A session's live steps and text (`LiveDTO`) go only to the desktop app's pages: never to the server, never stored. The page shows them only through `SessionSteps`, never as an answer, a draft or a card. An agent's reasoning is marked `thinking` and shows under a "Thinking" label (D-168, R-080).
- A prompt's `files` are saved only under the agent's `attachments/<conversation>/`, never a connected folder, after `downloadFile` checks their type; the conversation's end removes them (D-197).
- A `files` ask counts only from the owner, signed within 10 minutes. The `fileList` lists paths of a connected folder alone, through `Bench.files` in the runner, never the keyholder's own reads (D-195).
- A `changes` ask counts only from the owner, signed within 10 minutes, and its `to` picks the folder: a card run's worktree, a chat's own copy and never its folder instead, or a question's connected folder. `Bench.patch` computes the list again and gives a diff only for a path in it, and both name only what lies inside that folder. Its Git runs only through `changed` and `DIFF`, which start no program but a clean filter and fetch nothing. A new file goes through `newFile`, never `--no-index`, which follows a link to a folder. A Git call that fails throws, so it never reads as no change: accept only an exit of 1 where Git says "none" with it. Both answers go as kind `events` (D-400).
- A conversation loads a team's context only in own setup, written afresh each turn under the agent's `context/<session>`, never the owner's folders. Skills load only when the signed prompt's `skills` names them and its `approver` still owns the team, in the version that owner approved, and only for a harness whose `offers()` says `team`; any other gets only the files' place. Nobody approves the files, so Claude Code gets their folder as `permissions.additionalDirectories`, never `--add-dir`, which loads a `.claude` in it (D-198).

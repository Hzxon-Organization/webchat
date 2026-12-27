# Session

The owner asks a question, sees the steps and the answer, replies, stops a turn, and answers when the
agent asks for permission.

**How its owner gets there:** Agents, then **Ask your agent**. **Harness and model** picks the coding
agent.

## Drive it

Do this on Claude Code, then on the coding agent you changed.

1. `world say $W FAKE_CLAUDE_COMMIT=0 FAKE_CLAUDE_STEPS=1 'FAKE_CLAUDE_ANSWER={"reply":"In sum.js."}'`,
   and ask something. Then ask a follow-up.
2. `FAKE_CLAUDE_HOLD=$W/go` holds a turn for a minute. Ask, press **Stop**, then clear it.
3. Set this, ask twice, and answer the first card with **Allow it** and the second with **Deny it**,
   each time with **Submit**:
   `'FAKE_CLAUDE_ASK=[{"tool_name":"Bash","input":{"command":"npm test","dangerouslyDisableSandbox":true}}]' FAKE_CLAUDE_ANSWER=`
   Then take it back with `FAKE_CLAUDE_ASK=`, or every later turn asks.
4. On Codex, hold a turn, send a reply, and press **Send now** on it. Then make `$W/go`. Remove it,
   or the next turn is not held, and do it again with `FAKE_CODEX_STEER=ended`, which refuses. A held
   Claude Code turn shows no such button.
5. On Claude Code, use a limit up with
   `'FAKE_CLAUDE_LIMIT={"five_hour":{"utilization":1,"resetsAt":<seconds, some minutes from now>}}'`, ask,
   and press **Continue at**. Take the limit back, and restart the agent before that time. Do it again
   and press **Stop**.
6. Press **Fork from here** on the first of two answers, and ask. Press **Edit** on the second
   question, and send it. Then fork once more with `FAKE_CLAUDE_FORK=refuse`.

| | Answer | Hold | Ask |
| --- | --- | --- | --- |
| Codex | `FAKE_CODEX_ANSWER={"reply":"Hi.","drafts":null}` | `FAKE_CODEX_HOLD=$W/go` | `FAKE_CODEX_ASK=[{"method":"item/commandExecution/requestApproval","params":{"itemId":"c1","command":"npm test","cwd":"<$W>/app"}}]` |
| Antigravity, Hermes | `FAKE_ACP_ANSWERS=[[{"reply":"One."}],[{"reply":"Two."}]]` | `FAKE_ACP_HANG=1` | `FAKE_ACP_ASK=[{"toolCall":{"toolCallId":"t","kind":"execute","title":"npm test","rawInput":{"command":"npm test"}}}]` |

## It works when

- The answer stands under a line such as "Worked for 1 s · read a file and ran a command".
- `claude.log` shows the follow-up with the same `session`. `acp.log` shows a second `session/prompt`
  with no second `session/new`.
- A fork's line in `claude.log` holds `--resume-session-at` and a `heard` that ends at that answer, as
  the `turn/start` after `thread/fork` does in `codex.log`. The first chat still answers a follow-up.
  A refused fork says that it knows the text and not the steps.
- After Stop, the page says "I stopped, as you asked." and the held answer never comes.
- A message sent now moves up between the steps, and the one answer covers it. A refused one gets a turn
  of its own.
- A chat that continues says until when it waits. At that time, and not before, `claude.log` shows one more
  turn with the same `session`. After Stop it shows none.
- The card names the command, and for Claude Code starts with "Claude Code may run this outside its
  sandbox:" (D-392). `claude-asked.log` holds `allow`, then `deny`. In `acp.log` a yes is `ao`, never
  `aa`, which would allow it for good.

## Traps

- While a card waits, the message box answers nothing. Use the card.
- A Codex request that names no folder, or another one, gets a no and no card (D-389).

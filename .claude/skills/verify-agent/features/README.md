# What to verify

| You changed | Run |
| --- | --- |
| Pairing, linking, start, sign-in, folders | [Connect](connect.md) |
| Questions, steps, Stop, permission cards, plan limits and usage, a harness adapter | [Session](session.md) |
| Runs, claims, drafts, the board's run states | [Card run](card-run.md) |
| Bots, their clock, talks or page | [Bots](bots.md) |
| A bot's tools, its wall, who it hears | [What a bot must not do](bot-limits.md) |

Each needs Connect first. When a page's words change, change them here in the same pull request.

## For a person

This skill proves none of the points below, since a stand-in only repeats what somebody wrote down.
After an update of the real program, its owner looks at these in the app. D-406 of
`docs/decisions.md` says exactly what to compare.

- Claude Code: an answer still comes when it forgets or misfills its form (D-118, D-269).
- Claude Code and Codex: the usage chip and the limit bars show the numbers of `/usage` and `/status` (D-190, D-422).
- Claude Code and Codex: the Usage page counts a turn's tokens once, also after the agent restarted (D-422).
- Claude Code and Codex: a turn that a used-up limit ends shows 100% and **Continue at** the right time, and goes on from there (D-421).
- Claude Code: an answer to a command that ended in the background comes after the owner's (D-248).
- Claude Code: a card says when a command may leave the sandbox, and a `cd` holds for one command (D-392).
- Claude Code and Codex: a bot still answers a day later, with its owner still signed in (D-290).
- Claude Code and Codex: Sessions from your terminal lists a session that you started in a terminal
  of the connected folder, and none that WebChat started. A picked one knows what was said in the
  terminal, also in its second turn and after a hand over (D-213).
- Codex: a card shows the input of an MCP call, and waits as long as you do (D-283).
- Codex: the cards of wider access, a command and a patch say what a yes gives (D-385, D-389, D-391).
- Codex: its own questions become cards, and an offer to allow a tool for good does not (D-385).
- Hermes and Antigravity: a permission card shows all that a call sends (D-376).
- Antigravity: a question card's picks and own words arrive as you gave them (D-268).

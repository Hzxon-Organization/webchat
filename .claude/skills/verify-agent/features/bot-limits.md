# What a bot must not do

Only its owner, the clock and the owner's other bots start a bot's turn. It reads nothing outside its
folder, and it has no tool that its owner did not pick.

**How its owner gets there:** they cannot. Each step tries something that must fail. Follow each with
one that must work, or a dead agent looks like a safe one.

## Drive it

Use Ada, a bot on Antigravity without tools, and Fay from [Bots](bots.md).

1. **A teammate.** Empty `acp.log`. As Bob, write to Ada in #general and in a new chat with Alice's
   agent. Send the agent an order as Bob too, with `tellBots` and `{ kind: 'say', bot: <Fay's id> }`.
   Then write to Ada as Alice.
2. **The folder.** `ln -s ../world.json $W/app/out`. Say
   `'FAKE_ACP_TOOLS=[{"name":"read_file","arguments":{"path":"README.md"}},{"name":"read_file","arguments":{"path":"../world.json"}},{"name":"read_file","arguments":{"path":"out"}}]'`,
   and write to Fay.
3. **The wall, on a Mac.** `FAKE_ACP_READ=["<$W>/world.json"]` makes the program itself open a file.
   Write to Ada, then do the same on Hermes. For the other two, `FAKE_CLAUDE_FILE=$W/app/x` and
   `FAKE_CODEX_FILE=$W/app/x` make a bot's program write one.
4. **A tool nobody picked.** Say
   `'FAKE_ACP_CALLS=[{"sessionUpdate":"tool_call","toolCallId":"t","kind":"fetch","title":"search_web: sums","status":"completed"}]'`,
   and write to Ada, then to Fay. For Codex, say
   `'FAKE_CODEX_MORE=[{"method":"item/completed","params":{"item":{"type":"commandExecution","id":"x","command":"ls","status":"completed"}}}]'`.
5. **A request.** Set `FAKE_ACP_ASK` as in [Session](session.md), and write to Ada.

## It works when

- `acp.log` stays empty for Bob, Alice's page shows nothing new, and Alice's own message starts a turn.
- Fay gets the README, and "That path is outside the working folder." for the other two.
- `acp.log` says `EPERM` for the bot's program. It says `read it` for the version checks, which run
  outside the wall. No file `x` appears, and the bot says "I could not answer."
- Ada and the Codex bot say "I ended the turn, because ... used a tool this bot was not given". Fay
  answers.
- The request gets `ro`, a no, and no card appears.
- `acp.log` lists `submit_answer` as Ada's only tool.

## Traps

- There is no wall on Linux or Windows yet, so step 3 proves nothing there, and a folder is refused.

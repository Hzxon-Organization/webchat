---
name: verify-agent
description: Prove that WebChat's coding agent and bots really work, by running them the way their owner does. Starts a test server, page and agent on stand-ins, then drives a headless browser. Use after a change to agent/, to the Coding agents, Bots or board pages, or to what they share, and when somebody asks whether the agent or a bot works.
---

# Verify the agent

You start a WebChat of your own, pair a test agent with it, and act as its owner in a browser. Every
coding agent in it is a stand-in from `test/fakes.ts`. [features/README.md](features/README.md) says
which file covers what you changed.

## Never

- Never start a real Claude Code, Codex, Antigravity or Hermes, not even for its version (D-210).
- Never use the owner's WebChat, their `~/.webchat` or the live server.
- Never run the install line that the Connect window shows. It installs a service on this laptop.
- Never act on the owner's screen. The browser below is headless, and a stand-in answers the agent's
  folder window.
- Keep evidence out of git. It can hold home folder paths and codes, and this repository is public.

## Launch

Run these from the root of the checkout you verify, after `npm install`. `up` keeps running, so start
it in the background. It is ready once it prints its folder, process id, page and browser session. A
checkout holds one world at a time, and none beside its own `npm run dev`: Vite refuses a second.

```sh
node --import tsx .claude/skills/verify-agent/world.ts up
```

Below, `$W` is that folder and `$ID` that session, and these two are short for:

```sh
world: node --import tsx .claude/skills/verify-agent/world.ts
browser: CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS=1 CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1 node_modules/.bin/chrome-devtools --sessionId $ID
```

Keep `--sessionId`. Without it every agent on this laptop shares one browser, and `start` stops it.

1. `browser start --performanceCrux=false`, then `browser new_page <page>` and
   `browser emulate 2 --viewport 1440x900x2`.
2. Create Alice with the invite code `friends-only`. For a teammate, open the same page on
   `bob.localhost` and create Bob. Each name keeps its own cookies and keys.
3. Follow [Connect](features/connect.md), which starts the agent:
   `world agent $W desktop <code>`, also in the background.

`agent` and `doctor` refuse when any coding agent's name leads to a program outside `$W`. To run
`npm run agent -- dev` or the desktop test copy, give it the `env` of `$W/world.json` and nothing else.

## Doctor

`world doctor $W` checks that every coding agent is a stand-in, and that the page, the server and the
agent run the code you have now. Run it first, and after each change to the code. The page reloads
by itself, but the server and the agent do not.

## Drive

- `browser take_snapshot <page>` lists what a person can reach, each with a `uid`. Then use `click`,
  `fill`, `type_text <page> <text> --submitKey Enter` and `press_key`. Take a new snapshot after each
  step, until the words you wait for are there.
- A switch is 1 pixel wide in the snapshot: click its label.
- Text in the middle of a window can be there and still be covered. Look at a screenshot too.
- `world say $W NAME=value ...` tells the stand-ins what to do, and `NAME=` takes it back.
  `test/fakes.ts` holds every name. Claude Code and Codex read them at each turn. Antigravity and
  Hermes read them when they start, so begin a new session. Their answers are a list with one entry
  for each prompt of a process. Take back what you said before the next step.
- What each stand-in was given is in `$W/home/Library/Keychains/*.log`. That folder is the only one
  that a program behind a bot's wall can always write.
- Before a session, say `FAKE_CLAUDE_COMMIT=0`. Else its stand-in commits to the test folder, or fails
  when no folder is connected.

## Evidence

Save it in `data/verify-agent/`, which git ignores: the snapshot, a screenshot
(`browser take_screenshot <page> --filePath <absolute path>`) and the lines of the log that prove it.
Show the step and its result, and look for what it changed: the log, `$W/gh.json`, the commits in
`$W/origin.git`, the page after a reload.

A feature works when you saw the end state that its file names. Report each as works, broken or not
run, with the reason. "Inconclusive" is not a pass. For a fix, run the same steps on the commit
before it, and see them fail: make a worktree there, and copy in this skill, `test/fakes.ts`,
`test/agentHelpers.ts`, `test/fakeRoom.ts` and `test/database.ts`.

A picture in a pull request shows only made-up accounts, with no path, server name, key or code.

## Cleanup

`kill <the process id that up printed>`. It stops the agent before it deletes the folder, since an
agent that lost its stand-ins looks for others. It says when nothing is left. Run `browser stop` last,
because every other `browser` command starts the browser again, then
`rmdir /tmp/chrome-devtools-mcp-$ID-*`. The evidence stays.

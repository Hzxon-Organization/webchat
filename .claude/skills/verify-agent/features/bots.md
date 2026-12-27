# Bots

A bot has a name and a job, answers its owner, wakes at a set time and can talk to the owner's other
bots.

**How its owner gets there:** Bots, then **New bot**. A bot's profile has **Awake**, **Edit** and
**Remove**.

## Drive it

1. Make Ada on Hermes, with "A set time comes, every day" two minutes from now, and Ben on Hermes
   too. Say `'FAKE_ACP_ANSWERS=[[{"reply":"Good morning.","done":true}]]'`, and write to both.
2. Wait for Ada's time.
3. Make Cleo on Claude Code. Say
   `FAKE_CLAUDE_COMMIT=0 'FAKE_CLAUDE_ANSWER={"reply":"I asked Ben.","ask":{"bot":"Ben","title":"How much is left?","text":"How much?"}}'`,
   and write to Cleo.
4. For a change to Codex, make Dex on it, with `FAKE_CODEX_ANSWER={"reply":"Hi."}`.
5. Press **Remove** in Ada's profile, and once more to confirm. Reload the page. Restart the agent, and
   reload again.

## It works when

- Each bot answers in its own chat.
- Ada writes within a minute after her time, with no message of yours before it.
- The list shows "Cleo and Ben", and that talk holds both messages and how it ended.
- Ada is gone after both reloads, and the other bots are there.

## A folder and web search

No page offers these yet (R-134). So this part proves the agent, not the owner's way to it. Run it on
the page, with a repository that is connected:

```sh
browser evaluate_script "async () => { const { tellBots } = await import('/src/chat.ts'); const { store } = await import('/src/store.ts'); const agent = Object.values(store.get().users).find((u) => /agent/.test(u.displayName)); await tellBots(agent.id, { kind: 'save', bot: { id: 'aaaaaaaaaaaaaaaa', name: 'Fay', job: 'Reads the code', face: 1, tone: 'plain', persona: '', harness: 'Hermes', folder: 'acme/app', web: true } }, 'Save Fay'); }" --pageId 2
```

Say `'FAKE_ACP_TOOLS=[{"name":"list_files","arguments":{}},{"name":"read_file","arguments":{"path":"README.md"}}]'`
and write to Fay. `acp.log` then holds the names and the text of the file. The search is the stand-in's
word that it searched, never a real one: see [What a bot must not do](bot-limits.md).

## Traps

- One setting answers for Antigravity and Hermes alike.
- Antigravity is grey in the new bot form, since it runs only when its owner starts it (D-422).

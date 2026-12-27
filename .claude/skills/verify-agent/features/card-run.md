# Card run

The owner hands a card to their agent. It checks the card, claims it with a commit and a draft pull
request, works, and moves the card. The repository is a local one, and `gh` is a stand-in.

**How its owner gets there:** Team, then **Board**. The card's window has **Run with your agent**.

## Drive it

1. Press **New team**, and add Bob and the agent. On **Board** press **New bug**, and write a title
   and details. Once the board has a card, **New bug** is in the menu of **New card in Inbox**.
2. Say the draft that the check gives back, with your exact title and details, then press **Check
   card** and **Done**:
   `FAKE_CLAUDE_COMMIT=0 'FAKE_CLAUDE_ANSWER={"reply":"Clear.","drafts":[{"kind":"issue","title":"...","body":"...","sources":{"files":["README.md"],"decisions":[],"cards":[],"pulls":[]},"verdict":"clear"}]}'`
3. Say `FAKE_CLAUDE_COMMIT= FAKE_CLAUDE_ANSWER= FAKE_CLAUDE_HOLD=$W/go`. Open the card, and press
   **Mark ready**, **Run with your agent** and **Start**.
4. While it says "Editing sum.js", look at the board as Bob, then press **Stop** as Alice.
5. Clear the hold, and tell it what to change.
6. Make and run a second card, as in steps 1 to 3. Press **Stop**, then **Start over**.

## It works when

- `git --git-dir $W/origin.git log --all` shows the claim commit before any work, and `$W/gh.json` one
  draft whose body starts with `Claims K-1`.
- Bob sees the card under Running with "Runs it: Alice's agent", then under In review with the pull
  request.
- After Stop, the thread says that the run is paused and keeps the branch. Your words resume it.
- After **Start over**, `$W/gh.json` has `closed` on the second draft, the branch is still there, and
  the card is back in Ready.

## Traps

- **Start over** closes the draft at the agent's next look, up to a minute later.
- A hold ends by itself after a minute, and the run then finishes.
- In the new card form, the picker's tabs are cut off (K-413). Pick Claude Code under **Ask your
  agent** first, since the form starts with your last pick.
- **Run with your agent** takes your last pick from any page too: look at the harness beside **Start**.

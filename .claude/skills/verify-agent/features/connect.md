# Connect

The owner pairs an agent with their account, links coding agents and gives it a folder. A restart
keeps all three.

**How its owner gets there:** Agents, then **Connect agent**. **Agent options** holds the settings and
**New project**.

## Drive it

1. Press **Connect agent**. The window shows an install line with the code after the `#`. Do not run
   that line. Start the agent with the code: `world agent $W desktop <code>`.
2. The window lists four coding agents. Press **Approve**, then **Start a chat**.
3. Run `world agent $W connect`, which is `webchat-agent connect` in the test folder `acme/app`. Press
   **Approve connecting acme/app** on the page.
4. Stop the agent with `kill $(cut -d' ' -f1 $W/agent.pid)`. Start it again without a code, and reload
   the page.

## It works when

- The window says that the agent is connected, and names all four.
- After the restart, `world agent $W status` says `Working in acme/app` and `Linked:` with all four,
  and the page takes a question with no new code.

## Traps

- The code counts for 10 minutes, and once.
- The approval in step 3 takes up to 15 seconds to show.
- The page names `alice.localhost`, and the agent uses the server's own address. `world` swaps them.
- **New project** connects a folder too, but its window covers the approval (K-414): close it first.
  Use a world of its own, since a folder connected that way runs no card, and `connect` then
  refuses it.

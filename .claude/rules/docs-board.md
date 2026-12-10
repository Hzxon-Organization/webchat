---
paths:
  - "server/api/docs.ts"
  - "server/db/docs.ts"
  - "client/src/docs.ts"
  - "client/src/docTemplates.ts"
  - "client/src/board.ts"
  - "client/src/components/BoardView.tsx"
  - "client/src/components/BoardParts.tsx"
  - "client/src/components/CardPeek.tsx"
  - "client/src/components/CheckSummary.tsx"
  - "client/src/components/ContextDialog.tsx"
  - "client/src/components/DocView.tsx"
  - "shared/board.ts"
  - "agent/plugin.ts"
  - "agent/briefs.ts"
  - "agent/client.ts"
  - "test/board.test.ts"
---
# Docs and the board

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- Docs exist only in a channel, keyed by #general; a revision is sealed under the `webchat/doc/v1` header binding chat, key id, author, doc and section (D-081).
- A section save needs its `doc_locks` lock, which lapses 2 minutes after the last check-in; doc versions and held locks are in the sync fingerprint (D-081, D-021).
- A board is two docs marked by a `board` field in the sealed title. Pages write `Ready` and `Running:`. Only `readCard` reads the old `Next`, `Planned` and `In progress`, so no other code tests the old words (D-082, D-150).
- A card's opener counts only when its oldest revision's sealed content says `opened`, which only `addCard` writes (D-150).
- A card shows the newest revision whose author may set its status (`standing`); only its owner's removal stands. Write Roadmap cards only through `rewriteCard` or `takeCard`, from `text`; `written` is only for hashes (D-148).
- A run, a claim or a take starts only where `startable` allows. A card changes owner only through `takeCard` (D-148).
- A request on a card is a message in the asker's direct chat with the person asked, so it pushes only them (D-149).
- A review verdict counts only while its reviewer's newest revision holds it and is newer than the owner's. Only the owner answers a change (`reviewsOf`) (D-147).
- While a verdict stands, others' words stand only in Open, as a merge, or as the In review status it names (D-147).
- Only the review buttons change a review: moves, drafts, run reports and hand edits keep the lines that stand, an edit through `keepReviews` under its lock (D-147).
- A page numbers a new card only through `addCard`, under its column doc's `title` lock, from the cards loaded under that lock (D-116).
- A draft's `related` ids are only ones the brief held, or paths the keyholder's clone finds at the turn's fetched default branch, through `Keep.holds` (D-116, D-208).
- A check's text is `sourcesLine`'s, from the answer's `sources`; the page groups it with `readSources` and shows any other text as written (D-221).
- A card's check holds only while `checkHash` of its title and body matches its Checked line; only `withChecked` writes that line, and only for a draft with a verdict (D-175).
- A card goes on through `addCard`, is picked or taken, or runs only while `checkBlock` finds a clear check that holds; the agent's `cardRefusal` checks it too, and nothing overrides it (D-194).
- Nothing writes a board into a repository. The Pull requests page and `webchat-agent card` find a team's board through the repositories the team links, never a `repo` in a sealed title (D-191, D-050).
- `copyOf` in `shared/board.ts` is only Copy as Markdown (D-191).
- A card whose `After:` line names a card not Done or Fixed waits; no page writes a status for the wait (R-048).
- A card from the new card form goes on the board only through `addCard` when its owner presses Done (R-071).
- A team's context library is its oldest doc whose sealed title says `context`, on the page and the agent alike. A skill counts only in the team owner's own newest revision of its section that says `approved`, read through `libraryOf` (D-198).
- A conversation's rules go once, in `talkRules`, never on each reply; a terminal's session gets them on its first turn here, and a compacted one on its next, when its stream marked the compaction (R-101, K-119, K-122, D-217).

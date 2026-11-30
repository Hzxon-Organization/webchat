# Proposing roadmap and decision changes

`docs/roadmap.md` and `docs/decisions.md` are copies of the project's board in WebChat. The owner's
agent writes them on the `agent/board` branch, and CI fails a pull request from any other branch
that edits them (R-040, D-117). Propose a change as a file here, or under `docs/decisions/` for a
decision:

- A new entry is a file with a short name, such as `new-bark-banner.md`. It holds the card:
  `### K: Title` (or `### R:`, `### Q:` or `### D:`), then the `Status:` line and the body.
- A change to an entry is a file named by its id, such as `K-12.md` or `D-12.md`. It holds the
  whole entry as it should read: `### K-12: Title`, the `Status:` line and the body.

A roadmap entry says why it matters, what it covers and when it is done. A question that belongs to
an item goes under that item. Its status is one of Ready, Idea, Blocked, Running, In review, Done,
Fixed or Dropped. A dropped item keeps its number and says why. A decision entry is its current
state, why and what it costs, in at most 12 lines (D-090).

Never number an entry. Once a file is on main, the owner's agent hands it to the owner as a card
draft. The owner adds it on the board, which numbers it, and the next `agent/board` pull request
deletes the file and writes the card into the copy. A session that needs a new decision proposes it
and waits for the owner to add it.

On a laptop with the owner's agent, a session with no card runs `webchat-agent card <file>` instead
of merging the file. The agent checks it and sends it to the owner as a draft. Once the owner adds
it, the command prints the number, which the session then claims. Leave the file out of the pull
request: the board holds the card.

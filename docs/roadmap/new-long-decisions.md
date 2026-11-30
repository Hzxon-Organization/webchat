### K: 38 decisions run past the 12-line limit

Status: Idea. Found on 2026-11-30 in a review of main at 760f0ee.

Why: a decision entry is its current state, why and what it costs, in at most 12 lines (D-090).
Sessions read an entry by its number, so a short one costs little to read. Without their status
line, 38 of the 151 entries in `docs/decisions.md` are longer, such as D-076 (21 lines) and D-055,
D-088, D-121 and D-122 (20 each). So are 20 of the 48 proposal files under `docs/decisions/`.

What: `docs/decisions.md` is the board's copy, so only the owner can shorten those entries, on the
board. A proposal file can be cut before the owner adds it.

Done when: every decision on the board fits in 12 lines after its status line, or D-090 sets a
limit that the entries keep.

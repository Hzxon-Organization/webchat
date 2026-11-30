### K: Two tests read the board's copies, which a docs-only change never tests

Status: Idea. Found on 2026-11-30 in a review of main at 760f0ee.

Why: two tests in `test/boardCopy.test.ts` parse this repository's `docs/decisions.md` and
`docs/roadmap.md` (R-040). The `checks` job of `ci.yml` skips typecheck, tests and build when only
`docs/` or Markdown changed, and `.claude/rules/process.md` says no check may read those files
(D-076). An `agent/board` copy changes nothing else. So a copy the tests would refuse merges with
green checks, and the next pull request that changes code fails, though it changed neither file.

What: drop the two tests, move their check to a job that runs on docs changes, such as `doc-ids`,
or run the tests when a copy changes. Each way changes the CI line of `.claude/rules/process.md`,
which #320 changes now, so this waits for it.

Done when: no check that a docs-only change skips reads `docs/` or Markdown, and a copy the parser
refuses fails its own pull request.

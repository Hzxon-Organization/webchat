---
paths:
  - ".github/**"
  - "docs/**"
  - "package.json"
  - "vite.config.ts"
  - "tsconfig*.json"
  - "scripts/claim.sh"
  - "scripts/compress.ts"
  - "scripts/gen-icons.ts"
  - "scripts/ignore-build.sh"
  - "scripts/overlap.ts"
  - "scripts/release-upload.sh"
  - "scripts/restack.sh"
  - "scripts/size-budget.mjs"
---
# Process, release and tooling

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it. The process itself is in AGENTS.md.

- A claim pushes the tag `claim/K-12` (unpadded) before its draft opens, so a second claim fails; `claim-tag` deletes it when the pull request merges or closes (K-75).
- The `overlap` check warns, and never fails, when a pull request changes a file a lower-numbered open one changes, unless its body says `After #12` or `Stacked on #12`; files under `docs/roadmap/` and `docs/decisions/`, `agent/board` and Release Please never count (D-128).
- `scripts/claim.sh -t` writes the `Touches:` line on its own line after `Claims K-12`, never inside it; `overlap` reads it for a draft with no diff (D-128).
- Never use the union driver for `docs/roadmap.md`, where entries move (D-076).
- The `checks` job's id check reads only `docs/decisions.md` and `docs/roadmap.md`, where every entry lives (D-063, D-163).
- The same step fails a decision whose `Status:` line does not start with Proposed, Accepted, Superseded, Partly superseded, Dropped or Reverted (D-203).
- Cite a decision or roadmap item by its id, never by a file under `docs/decisions/` or `docs/roadmap/`: those were folded into the two files (D-163, D-203).
- A change to `docs/` or Markdown alone skips typecheck, tests and build, so none of those may read docs files; the id step runs first, on every change (D-076).
- "Protect main" takes pull requests through a merge queue that runs `checks` and `overlap` on top of main, squash only. A required check must also run on `merge_group`, or the queue waits for it forever (D-204).
- Marking a pull request ready queues it, through `auto-queue.yml` and an App's token; never queue with `GITHUB_TOKEN`, which starts no workflow. A push that fixes the conflict the queue dropped it for queues it again (D-205).
- A `pull_request_target` workflow never checks out or runs the pull request's code, and the queue App's key lives only in the `queue` environment, which only main may use (D-205).
- Every job runs on GitHub's runners, free for a public repository. Never run a pull request's code on the owner's machines (D-137, D-211).
- A release job uploads through `scripts/release-upload.sh`, which tries four times and replaces a half-sent file: one slow upload from the Mac runner dropped the Mac app from 0.19.0.
- Below 1.0.0, `fix` and `feat` bump the patch, and only `!` or `BREAKING CHANGE:` bumps the minor (D-055).
- Release Please acts with the queue App's token from the `queue` environment, so its pull request runs the checks the queue requires (D-055).
- Release Please creates a draft release with its tag; the `publish` job makes it public once every upload job ends. A new upload job goes in its `needs` (D-209).
- `publish` runs on `!cancelled()`, not `always()`, and needs the watchdog, so a cancelled run or a failed watchdog leaves the release a draft for the rerun; a new job that can wait in a queue stays out of the watchdog's skip list (D-220).
- A Release Please commit deploys, since `GET /api/config` names the version it sets; the ignore script skips only commits that change none of the app (D-058).
- Each agent binary is built on its own OS and processor and run with `--version` before it ships (D-155).
- `agent/install.sh` installs nothing that misses its `.sha256` in the release; the job replaces every `@BASE@` with the release's address (D-155).
- `npm run build:agent` needs Node from nodejs.org: Homebrew's has single executables disabled. On macOS the file is signed ad hoc, or the system kills it (D-155).
- A file under `docs/`, `test/`, `.github/`, `scripts/`, `deploy/` or `agent/`, or any Markdown, never ships; move a file the app reads at runtime out first (D-058).
- A change under `deploy/` reaches the server only when `deploy/setup.sh` runs there again: the deploy service runs the copy of `deploy.sh` it installed (D-003).
- The server deploys the newest push to main whose `ci` run passed, which it asks GitHub for (D-211): a new job in `ci.yml` that can fail on main blocks every deploy.
- `engines` pins Node 26.x; changing it also changes the requirement in `docs/hosting.md` (D-013).
- `allowScripts` in `package.json` keeps denying esbuild and fsevents install scripts (D-013).
- `browserTargets` in `vite.config.ts` keeps iOS 15.4 as the floor; raising it also changes the README line (D-052).
- Keep the CSP in `server/app.ts`, and the service worker at `Cache-Control: no-cache` (D-009).
- Tests in `test/chat.test.ts` run in order and share state (D-036).
- Never change or remove a line of `FROZEN_MIGRATIONS` in `test/rules.test.ts`; the hash skips SQL comments, so a comment may change (D-091).
- A new test that sends from Alice in `test/chat.test.ts` may hit her 30 sends per 10 seconds; clear the `send:` rate limit rows after it (D-091).
- `desktop/install.sh` and `install.ps1` ship as `install-desktop.*` with every release; the job replaces `@BASE@`, and the scripts read the version from the tag at its end (D-173).

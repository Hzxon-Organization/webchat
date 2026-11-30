---
paths:
  - ".github/**"
  - "scripts/**"
  - "docs/**"
  - "package.json"
  - "vercel.json"
  - "vite.config.ts"
  - "tsconfig*.json"
  - "client/tsconfig*.json"
  - "server/tsconfig*.json"
---
# Process, release and tooling

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it. The process itself is in AGENTS.md.

- A claim pushes the tag `claim/K-12` (unpadded) before its draft opens, so a second claim fails; `claim-tag` deletes it when the pull request merges or closes (docs/roadmap/new-atomic-claim.md).
- The `overlap` check blocks a pull request that changes a file a lower-numbered open one changes, unless its body says `After #12` or `Stacked on #12`; files under `docs/roadmap/` and `docs/decisions/`, `agent/board` and Release Please never count (docs/decisions/new-overlap-blocks.md).
- `scripts/claim.sh -t` writes the `Touches:` line on its own line after `Claims K-12`, never inside it; `overlap` reads it for a draft with no diff (docs/decisions/new-overlap-blocks.md).
- Never use the union driver for `docs/roadmap.md`, where entries move (D-076).
- The `checks` job's id check reads only `docs/decisions.md` and `docs/roadmap.md`, never `docs/roadmap/<id>.md` files, which change entries the copy has (D-063, D-117).
- A change to `docs/` or Markdown alone skips typecheck, tests and build, so none of those may read docs files; the id and board-copy steps run first, on every change (D-076).
- "Protect main" requires `checks`, `room` and `overlap` on the newest main, squash only, with no merge queue or auto-merge (D-076).
- CI runs on the owner's self-hosted runners and spends no Actions minutes; Release Please runs only on the Linux one (docs/decisions/self-hosted-ci.md).
- A self-hosted runner keeps its folders between jobs, so a job writes outside its checkout only under `$RUNNER_TEMP` (docs/decisions/self-hosted-ci.md).
- The release's `agent` job needs `gh` installed on both runners (docs/decisions/self-hosted-ci.md).
- Below 1.0.0, `!` or `BREAKING CHANGE:` bumps only the minor (D-055).
- Release Please needs "Allow GitHub Actions to create and approve pull requests" on (D-055).
- A Release Please commit deploys, since `GET /api/config` names the version it sets; the ignore script skips only commits that change none of the app (D-058).
- The Claude Code plugin ships from the `plugin` branch, which the release job builds from the tag; Release Please sets `plugin/.claude-plugin/plugin.json`'s version (D-092).
- Each agent binary is built on its own OS and processor and run with `--version` before it ships (docs/decisions/agent-install.md).
- `agent/install.sh` installs nothing that misses its `.sha256` in the release; the job replaces every `@BASE@` with the release's address (docs/decisions/agent-install.md).
- `npm run build:agent` needs Node from nodejs.org: Homebrew's has single executables disabled. On macOS the file is signed ad hoc, or the system kills it (docs/decisions/agent-install.md).
- A file under `docs/`, `test/`, `.github/`, `scripts/`, `deploy/`, `agent/` or `plugin/`, or any Markdown, never ships; move a file the app reads at runtime out first (D-058).
- A change under `deploy/` reaches the server only when `deploy/setup.sh` runs there again: cron runs the copy of `deploy.sh` it installed (D-003).
- Only main deploys from Git: keep `git.deploymentEnabled` and the Vercel Ignored Build Step (D-041).
- The function runs in `sin1` (`vercel.json`), the same region as the database (D-003).
- Hobby cron runs once a day, so nothing may depend on finer cron timing (D-003, D-034).
- `engines` pins Node 26.x; changing it also changes the README requirement (D-013).
- `tsconfig.json` keeps `typeRoots` spelled out for Vercel's temporary tsconfig (D-013).
- `allowScripts` in `package.json` keeps denying esbuild and fsevents install scripts (D-013).
- `browserTargets` in `vite.config.ts` keeps iOS 15.4 as the floor; raising it also changes the README line (D-052).
- Change the CSP in `vercel.json` and `server/app.ts` together; keep the service worker at `Cache-Control: no-cache` (D-009).
- Tests in `test/chat.test.ts` run in order and share state (D-036).
- Never change or remove a line of `FROZEN_MIGRATIONS` in `test/rules.test.ts`; the hash skips SQL comments, so a comment may change (D-091).
- A new test that sends from Alice in `test/chat.test.ts` may hit her 30 sends per 10 seconds; clear the `send:` rate limit rows after it (D-091).
- `test/room.real.test.ts` builds a real locked room with passwordless sudo; run it (`WEBCHAT_REAL_ROOM=1`) only on a machine you can spare (docs/decisions/locked-room.md).
- The `room` job runs only on the owner's self-hosted Linux runner, and only when `agent/**`, that test or `ci.yml` changes (docs/decisions/locked-room.md).

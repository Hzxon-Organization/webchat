# WebChat: start here

Read this file before you change anything in this repository, whether you are a person or an agent.
It holds only what the code cannot tell you. The code tells you the rest: read it.

WebChat is an end-to-end encrypted web chat for college students who run several group projects at
once: chats like WhatsApp, projects with channels like Slack, and a project board of decisions and
roadmap cards. People who connect GitHub follow their pull requests in it, and a coding agent can
run a card for its owner. The owner runs the only deployment, as
[docs/hosting.md](docs/hosting.md) describes. The [README](README.md) explains WebChat to its users.

## Where the knowledge lives

- `.claude/rules/` holds the constraints of each area of the code, one file per area, with the
  paths it applies to. Claude Code loads a file when you edit those paths. Any other agent or
  person reads the file for the area they touch. Each line names the decision behind it.
- [docs/decisions.md](docs/decisions.md) is the log of why. When a rule or a code comment names a
  decision, such as D-021, grep that number and read that entry. Do not read the file top to
  bottom.
- [docs/roadmap.md](docs/roadmap.md) lists features (R), known issues (K) and open questions (Q).
  Pick from it when you are asked what to do next.

Both files are the source of truth for WebChat's own work, edited by hand in this repository. No
board in WebChat writes them (D-163). Step 3 below says how to change them.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Installs dependencies. The engines field pins Node 26. |
| `npm run dev` | Runs the API on port 3000 and the Vite client on port 5173, with PGlite in `data/pglite`. |
| `npm test` | Runs the integration and crypto tests with an in-memory database. |
| `npm run typecheck` | Checks the server, client, service worker, and the tooling with the agent, each with its own tsconfig. |
| `npm run build` | Typechecks, then builds the client, the service worker and the server. |
| `npm start` | Runs the built app in one Node process. |
| `npm run build:agent` | Builds the agent as one file for this laptop, `dist/agent/webchat-agent`, with Node inside. Needs Node from nodejs.org. |
| `npm run agent -- dev …` | The agent's command line. `dev` runs the whole agent in one process, for working on WebChat (R-027, D-166). |
| `cd desktop && npm install && WEBCHAT_DESKTOP_URL=<local address> npm start` | Runs the desktop app against a local server, with the repository's agent inside (R-077). `npm run typecheck` checks it, and `npm run dist` packages it for this system, after `npm run build:agent`. |
| `WEBCHAT_DESKTOP_DEBUG_PORT=9333 WEBCHAT_AGENT_HOME=<empty folder> WEBCHAT_DESKTOP_URL=<local address> npm start` in `desktop` | Runs a test copy that a coding agent drives over DevTools, through `claude mcp add --scope user webchat-desktop -- npx -y chrome-devtools-mcp@1.13.0 --browserUrl http://127.0.0.1:9333 --no-usage-statistics --no-performance-crux`. `WEBCHAT_DESKTOP_PICK=<folder>` answers its folder window. A packaged app ignores all three (D-178). |
| `scripts/claim.sh -c "<checked>" [-t "<files>"] K-12 "<title>"` | Claims a roadmap item after the check that it still holds. `-t` lists the files you expect to change, which the `overlap` check reads. |

The server log prints the invite code. Set `INVITE_CODE` to choose one. To test with two accounts in
one browser, open the app on two hosts, such as `alice.localhost` and `bob.localhost`. Each host
keeps its own cookies and keys.

## Rules that must hold

These rules protect the product's promises. Rules 3, 6, 7 and 8 have a test that fails when they
are broken, in `test/rules.test.ts`, `test/chat.test.ts` and `test/github.test.ts` (D-091). The
others have no check, so breaking one is a bug even when every test passes. The decision behind
each rule explains why it exists.

1. The server never sees what users write. Text, quotes, reaction emoji and any future content are
   encrypted and signed in the browser. When a change makes new data visible to the server, list it
   in the section "What it does not protect against" of [docs/security.md](docs/security.md). See
   D-014 and D-020.
2. Bind into the signature every field that the server could change and the client relies on. Add a
   new field so that old messages still verify, the way `kind` was added. See D-016.
3. Migrations only grow at the end. Add a new numbered file under `server/migrations/`. Never edit,
   reorder or renumber an entry that has reached main. See D-010.
4. No connection stays open. Pages learn about changes from `POST /api/sync` and from Web Push. Any
   new state that pages must see has to change the sync fingerprint in `db.stamp`. See D-004 and
   D-021.
5. A chat key goes to exactly the chat's members. The server checks this under a lock: the
   project's for channels, and the group's when someone is added to it or removed from it. When
   someone leaves or is removed, the chat gets a new key they never get, and nothing is sent until
   it exists. See D-015, D-025, D-039, D-043 and D-044.
6. Read query strings with the WHATWG URL API, never with `req.query`. See D-012.
7. A push payload is at most 3,000 bytes and never holds the plain text of encrypted content. See
   D-017.
8. The GitHub token never reaches the browser. See D-033.

## How to work here

Several agents work on this repository at the same time, each in its own session, and each picks
its own roadmap item. Nothing coordinates them except what is on GitHub (D-062).

1. **Check that the item still holds, then claim it before you read code.** Read the entry, grep
   the decisions and the roadmap for its id and the modules it names, and look at main and the open
   pull requests. The fix may be on main, a later decision may settle it, another entry or pull
   request may cover it, or it may depend on a dropped item (D-107). If it no longer holds, claim
   nothing: open a small pull request that sets its status to Dropped or Done, with the reason.
   Otherwise fetch main, cut a branch named for the item, such as `claude/k12-bad-push-keys`, and
   run `scripts/claim.sh`. It opens a draft pull request whose body starts with `Claims K-12`. If
   it refuses, pick another item. Work that is
   not a roadmap item claims by hand: a draft first, with a title and body that say what it covers.
2. **Work on that branch** and push to the same pull request. Do not merge or rebase on main while
   you work. Merge main when the work is done, and again when GitHub says the branch is behind:
   main takes only a branch that holds the newest main and passed its checks there (D-076). A
   branch stacked on another runs `scripts/restack.sh <parent-branch>` when its parent lands,
   instead of merging main, because the squash makes the parent's own lines conflict (D-106).
3. **Edit the roadmap and decisions in place.** A pull request that finishes an item moves it to
   the Done table of `docs/roadmap.md` as one row that names the pull request. A new entry takes
   the next free number of its kind and goes under the section its status names. It holds
   `### K-12: Title`, the `Status:` line, then why it matters, what it covers and when it is done.
   A status is one of Ready, Idea, Blocked, Running, In review, Done, Fixed or Dropped. A dropped
   item keeps its number and says why. A new decision goes at the end of `docs/decisions.md`: its
   current state, why and what it costs, in at most 12 lines (D-090). When main takes your number
   first, CI's id check fails, so take the next one.
4. **Check before you mark ready.** Run `npm run typecheck`, `npm test` and `npm run build`. For a
   change people can see, also try it in a browser with two accounts, at desktop width and at 375
   pixels, in light and dark mode.
5. **Show the owner the evidence and wait for their go.** The pull request body says how the change
   was tested and how to undo it, with screenshots or a recording for a change people can see.
   Then mark the pull request ready. The owner merges. Main is squash-merged, and the squash
   commit's subject is the pull request title followed by "(#N)".
6. **Close what you abandon.** A draft you stop working on blocks its item for everyone else. Close
   it and say why in a comment.

Name scratch files outside the repository after the item, such as `k12-body.md`, because sessions
share the scratch directory.

Rules that hold throughout:

- Write commit messages as Conventional Commits. The subject has at most 50 characters, capitalizes
  the first word after the type, uses the imperative and has no final period. The body explains what
  changed and why, wrapped at 72 characters. Never add AI attribution, such as a `Co-Authored-By`
  line for an AI or a "Generated with" line.
- The type in the pull request title sets the next version: `fix` bumps the patch and `feat` the
  minor. Never edit the version or `CHANGELOG.md` by hand. Release Please does both (D-055).
- Write documentation in short, plain sentences with one idea each. Code comments explain why the
  code is the way it is, not what it does.

## Keep these documents alive

These files are the source of truth only while they stay current and short. Update them in the same
pull request as the change they describe.

- Add a decision you make to `docs/decisions.md` (step 3). When a decision changes, rewrite its
  entry to the new state and name the pull request; git keeps the history. When it replaces an
  older decision, mark the old one superseded and link the new one.
- When a decision adds a constraint that someone editing an area must hold, add one line to that
  area's file in `.claude/rules/`. Do the same when an agent does something wrong that the code
  could not have told it, or add the line here if it holds everywhere. Delete lines that stop
  earning their place.
- When you start, finish or set aside work, or find a gap or a bug you are not fixing, propose the
  roadmap change (step 3).
- When a document and the code disagree, the code is what runs. Fix the document, or record the bug
  in the roadmap.

The block below is written by `astryx init`. R-053 moved every screen to Astryx. D-181 now moves
them off it one at a time (R-083): its rules hold only in screens that still import Astryx, never
in `client/src/ui/`, a `.module.css` file or the markup that D-129 keeps.

<!-- ASTRYX:START -->
Astryx v0.7.16 · 174 components
CLI: run every command as `npx astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — start every page from a template, never from scratch:
1. `astryx build "<idea>"` — names the template to scaffold from and the parts it lacks.
2. `astryx template <name> <path>` — scaffold it; keep its frame, gap and padding; replace the content.
3. `astryx template <Block>` for parts it lacks; `astryx component <Name>` to read props before using one.
Changing an existing page? Keep it: skip step 2 and add blocks/components inside its sections.
Before you deliver a build, run `astryx doctor --built <dir>`; don't deliver it if it fails.

RULES:
- No <div> — components handle all layout and spacing.
- Read `astryx docs layout` before changing a template's frame.
- Dense data = rows (Table, List/Item), not Card-wrapped lists. Badge = counts only.
- Style with component props first, then tokens (var(--color-*|--spacing-*|--radius-*)). No raw hex/px. No StyleX/Tailwind compiler here — don't use xstyle/utility classes directly. Some templates use StyleX and need a compiler plugin; see `astryx docs styling-overview`.
- THEMES: palettes and custom colors go through the theme, never :root overrides. To make or change a theme (colors, fonts, corners, spacing, a look from a picture), prefer the experimental theme editor over hand-written theme files: `astryx experimental theme editor new <name> --like neutral`, then `editor set <name> <thing> <value>` or `editor how "<what you want>"`; wire it with `astryx theme add <name>`; after each change look at it with `astryx experimental theme editor show <name> --png` and open the PNGs it writes (changes nothing in the app); a theme change is not done until you have looked at the pictures. In code, extend an imported theme to customize it; `theme eject <slug>` only forks source. See `astryx docs theme`.
- SELF-CHECK: re-read the file; replace any raw <div>/<span>, imported .css/@apply, or hardcoded #hex/px with the component or a token.

`astryx help` lists every command. Key ones beyond the workflow:
  search "<query>"   find any component / hook / doc / template
  discover <words>   integrations you could add
  docs <topic>       getting-started, principles, tokens, theme … (`astryx docs` lists all)
  docs cli           commands and API reference
  docs authoring     build an integration package, and every field it holds
  upgrade --from <old version> --apply   run after a dependency bump
<!-- ASTRYX:END -->

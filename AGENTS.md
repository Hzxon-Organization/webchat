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
  paths it applies to. Claude Code loads a file when it reads or edits one of those paths. Any
  other agent or person reads the file for the area they touch. Each line names the decision behind
  it. A file lists its area's own files, never a folder that other areas share, since each file it
  loads lengthens the turn (K-113). A new source file goes into its area's list, and `test/rulePaths.test.ts` fails when it does not.
- [docs/decisions.md](docs/decisions.md) is the log of why. When a rule or a code comment names a
  decision, such as D-021, grep that number and read that entry. Do not read the file top to
  bottom.
- [docs/roadmap.md](docs/roadmap.md) lists features (R), known issues (K) and open questions (Q).
  Pick from it when you are asked what to do next. Finished ones are rows of
  [docs/roadmap-done.md](docs/roadmap-done.md).

These files are the source of truth for WebChat's own work, edited by hand in this repository. No
board in WebChat writes them (D-163). Step 3 below says how to change them.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Installs dependencies. The engines field pins Node 26. |
| `npm run dev` | Runs the API on port 3000 and the Vite client on port 5173, with PGlite in `data/pglite`. On a laptop with Postgres, run `createdb webchat_<branch>` and put `DATABASE_URL=postgres://localhost/webchat_<branch>` in `.env`, which cuts the server from about 980 MB to 120 MB. Each checkout needs its own database, since branches differ in their migrations (D-006). |
| `npm test` | Runs the integration and crypto tests, on a local Postgres when there is one and else in memory (D-274). |
| `node --test --test-force-exit --import tsx --test-name-pattern "<words>" test/agent.test.ts` | Runs only the agent tests whose name holds the words, a regular expression. Without `--test-force-exit`, a test that leaves something open never ends. When no name matches, node still reports one pass, so look for the test's name. The long test of a served agent is in `test/agent.serve.test.ts`. |
| `npm run typecheck` | Checks the server, client, service worker, and the tooling with the agent, each with its own tsconfig. |
| `npm run build` | Typechecks, then builds the client, the service worker and the server. |
| `npm start` | Runs the built app in one Node process. |
| `npm run build:agent` | Builds the agent as one file for this laptop, `dist/agent/webchat-agent`, with Node inside. Needs Node from nodejs.org. |
| `npm run agent -- dev …` | The agent's command line. `dev` runs the whole agent in one process, for working on WebChat (R-027, D-166). |
| `cd desktop && npm install && WEBCHAT_DESKTOP_URL=<local address> npm start` | Runs the desktop app against a local server, with the repository's agent inside (R-077). `npm run typecheck` checks it, and `npm run dist` packages it for this system, after `npm run build:agent`. |
| `WEBCHAT_DESKTOP_DEBUG_PORT=9333 WEBCHAT_AGENT_HOME=<empty folder> WEBCHAT_DESKTOP_URL=<local address> npm start` in `desktop` | Runs a test copy that a coding agent drives over DevTools, through `claude mcp add webchat-desktop -- npx -y chrome-devtools-mcp@1.13.0 --browserUrl http://127.0.0.1:9333 --no-usage-statistics --no-performance-crux`. `WEBCHAT_DESKTOP_PICK=<folder>` answers its folder window. A packaged app ignores all three (D-178). Keep the agent's folder short, such as one from `mktemp -d /tmp/wca.XXXX`: the app reaches its agent's socket only by a path of at most 104 bytes. |
| `node --import tsx .claude/skills/verify-agent/world.ts up` | Starts a server, page and agent of its own, to prove that the agent and the bots work as their owner sees them. The `verify-agent` skill in `.claude/skills/` says how to drive it. No test starts a real coding agent (D-210), and `npm run agent -- dev` and the desktop test copy look for one once paired, so pair them only with that skill's test home. |
| `scripts/claim.sh -c "<checked>" [-t "<files>"] K-12 "<title>"` | Claims a roadmap item after the check that it still holds. `-t` lists the files you expect to change, which the `overlap` check reads. |

The server log prints the invite code. Set `INVITE_CODE` to choose one. To test with two accounts in
one browser, open the app on two hosts, such as `alice.localhost` and `bob.localhost`. Each host
keeps its own cookies and keys.

## Rules that must hold

These rules protect the product's promises. Rules 2, 3, 4, 5, 6, 7 and 8 have a test that fails
when they are broken, in `test/rules.test.ts`, `test/rings.test.ts`, `test/chat.test.ts` and
`test/github.test.ts` (D-091). The tests cover the cases they name, and rule 1 has no check, so
breaking a rule is a bug even when every test passes. The decision behind
each rule explains why it exists.

1. The server never sees what users write. Text, quotes, reaction emoji and any future content are
   encrypted and signed in the browser. When a change makes new data visible to the server, list it
   in the section "What it does not protect against" of [docs/security.md](docs/security.md). See
   D-014 and D-020.
2. Bind into the signature every field that the server could change and the client relies on. Add a
   new field so that old messages still verify, the way `kind` was added. See D-016.
3. Migrations only grow at the end. Add a new numbered file under `server/migrations/`. Never edit,
   reorder or renumber an entry that has reached main. See D-010.
4. The only stream carries no content. A visible page and an agent hold `GET /api/events`, which
   writes `ring` when their account's fingerprint changes, and they then check in with
   `POST /api/sync`, the one road for content. Hidden pages learn from Web Push. Any new state that
   pages must see has to change the sync fingerprint in `db.stamp`. See D-004, D-021 and D-201.
5. A chat key goes to exactly the chat's members. The server checks this under a lock: the
   project's for channels, and the group's when someone is added to it or removed from it. When
   someone leaves or is removed, the chat gets a new key they never get, and nothing is sent until
   it exists. See D-015, D-025, D-039, D-043 and D-044.
6. Read query strings with the WHATWG URL API, never with `req.query`. See D-012.
7. A push payload is at most 3,000 bytes and never holds the plain text of encrypted content. See
   D-017.
8. The GitHub token never reaches the browser. See D-033.

## How to work here

Several agents may work on this repository at the same time, each in its own session, and each picks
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
   you work. Merge main when the work is done, and again when GitHub reports a conflict. The owner
   merges through a merge queue, which tests each pull request on top of main (D-204). A
   branch stacked on another runs `scripts/restack.sh <parent-branch>` when its parent lands,
   instead of merging main, because the squash makes the parent's own lines conflict (D-106).
3. **Edit the roadmap and decisions in place.** A pull request that finishes an item removes its
   entry and adds one row that names the pull request to `docs/roadmap-done.md`, where its id
   sorts: by letter, then by number (D-237). A new entry takes the next number of its kind that
   neither file uses. A Running or Ready entry goes under that section, and any
   other open entry under its kind. It holds
   `### K-12: Title`, the `Status:` line, then why it matters, what it covers and when it is done.
   A status is one of Ready, Idea, Blocked, Running, In review, Done, Fixed or Dropped. A dropped
   item keeps its number and says why. A new decision goes at the end of `docs/decisions.md`: its
   current state, why and what it costs, in at most 12 lines (D-090). Its status is Accepted when
   your pull request builds it, and Proposed only while nothing does. It may end with an
   `Instead of:` line that names what was ruled out and why (D-203). When main takes your number
   first, CI's id check fails, so take the next one.
4. **Check before you mark ready.** Run `npm run typecheck`, `npm test` and `npm run build` once the
   work is done. Until then run only the test files your change touches, since every session shares
   the owner's laptop. For a change people can see, also try it in a browser with two accounts, at
   desktop width and at 375 pixels, in light and dark mode.
5. **Show the owner the evidence and wait for their go.** The pull request body says how the change
   was tested, with screenshots or a recording for a change people can see.
   Marking the pull request ready puts it in the merge queue (D-205), so mark it ready only after
   the owner's go, or let the owner do it. Main is squash-merged, and the squash commit's subject
   is the pull request title followed by "(#N)".
6. **Close what you abandon.** A draft you stop working on blocks its item for everyone else. Close
   it and say why in a comment.

Name scratch files outside the repository after the item, such as `k12-body.md`, because sessions
share the scratch directory.

Rules that hold throughout:

- Never disturb the owner while you test: they work on the same screen. Never switch the window they
  are in, and never use their pointer or keyboard: click and type through DevTools or Playwright. A
  visible browser is fine when it opens behind their windows. Start the desktop app with
  `WEBCHAT_DESKTOP_DEBUG_PORT`, which opens it there (D-178).
- Write commit messages as Conventional Commits. The subject has at most 50 characters, capitalizes
  the first word after the type, uses the imperative and has no final period. The body explains what
  changed and why, wrapped at 72 characters. Never add AI attribution, such as a `Co-Authored-By`
  line for an AI or a "Generated with" line.
- The type in the pull request title sets the next version. Below 1.0.0, `fix` and `feat` bump the
  patch and only a breaking change bumps the minor. Never edit the version or `CHANGELOG.md` by
  hand. Release Please does both (D-055).
- Write documentation in short, plain sentences with one idea each. A code comment only states
  what we cannot change: how a browser, vendor, platform or protocol behaves. Our own reasons go
  in a decision, a rule line or a name (D-242).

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

## Building UI

Screens use plain elements and a `.module.css` next to the component, the shared controls in
`client/src/ui/` (Dialog, Menu, Banner, Field, List and the rest) and the global `.btn` classes in
`client/src/styles/base.css`. Colors come only from D-083's variables. WebChat has no component
library: D-181 replaced Astryx because it made a cold phone load miss the 2.5 s LCP target.

# WebChat

An end-to-end encrypted web chat with project boards and a coding agent. `README.md` explains it and
`package.json` holds the commands. Typecheck, `npm test` and CI hold every rule that a check can hold,
and a failing check says what to do instead. This file holds only what no check catches.

## Judgment

- `docs/decisions.md` says why the code is as it is, and holds limits that no check does. Before you
  change how something behaves, grep it for the symbol, the file and the words a person reads.
- The server never sees what users write: seal new content in the browser. When the server learns
  something new, list it in `docs/security.md` under "What it does not protect against".
- Sign every field that the server could change and the client relies on, so that old messages still
  verify, the way `kind` was added in `shared/e2ee.ts`. The server refuses a bad value and never
  corrects one.
- Before another person's public key wraps a chat key, opens one or checks a signature, ask
  `Keyring.pinned` about that exact key.
- `/api/pairings` needs no sign-in: it holds only public keys, proofs and what the code seals.
- A permission card names everything that a yes gives. What it cannot show whole gets a no, or a yes
  for that one call.
- Look up a name that a message, a file or an address holds in a `Map`, or after `Object.hasOwn`.
- A write that puts an account in a chat or a team, or keeps a row of its own, calls `lockLiveUsers`
  before it locks a project or a chat. Any other order leaves rows of a deleted account, or deadlocks.
- Until `begun` resolves in `client/src/chat/core.ts`, the page's store may be old: what deletes or
  counts as read waits for it.
- A form in `ui/Dialog` that would lose typed text asks with `confirmAction` in its `onClose`.
- State that pages must see goes into the fingerprint in `db.stamp`, or no page fetches it.
- A job in `ci.yml` that can fail on main stops every deploy, and a change under `deploy/` reaches the
  server only when its owner runs `deploy/setup.sh` there.
- A comment says only what we cannot change, such as how a browser or a vendor behaves.

## This is the owner's laptop, and the repository is public

- Never start a real Claude Code, Codex, Antigravity or Hermes, not even for its version: it uses the
  owner's login. `test/fakes.ts` has stand-ins.
- Never use `~/.webchat` or the live server, and never take the owner's windows, pointer or keyboard:
  a browser runs headless.
- No secret, server name, real person or home folder goes into a commit, pull request or screenshot.

## Work

1. Before you read code, claim the item on a branch of its own:
   `scripts/claim.sh -c "<what you checked>" -t "<files you expect to change>" K-12 "<title>"`.
   It opens the draft. Other agents work here too, so when it refuses, take another.
2. Run the test files you touch, and all of them once at the end. Try a change people can see with two
   accounts, on `alice.localhost` and `bob.localhost`, at desktop width and 375 pixels, light and dark.
3. Merge main only once the work is done. When a parent branch lands, run
   `scripts/restack.sh <parent's last commit>`.
4. A finished item leaves `docs/roadmap.md` for a row in `docs/roadmap-done.md`.
5. Leave the pull request a draft, with the evidence in its body. Ready means merged, and that is the
   owner's word to give. Close a draft you abandon, since it blocks its item.

---
paths:
  - "agent/browser.ts"
  - "agent/rulebook.ts"
  - "agent/permits.ts"
  - "agent/bench.ts"
  - "test/browser.test.ts"
  - "test/rulebook.test.ts"
---
# A run's browser and screenshots

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- The lab runs only on the restricted path, with `SANDBOX.on`. An own-setup turn gets no lab, so no `dev_server` (D-165).
- A run's dev server starts only through the `dev_server` tool, under `devProfile`, never as a plain process of the owner; it ends with the turn (D-122).
- `devProfile` reaches only the lab's two ports, writes only the working and lab temp folders, and reads no secret folder: its output goes to the model (D-122).
- Seatbelt matches a socket path as given and a `unix-socket` filter takes one path: give real paths, one rule per folder (D-122).
- Chrome comes only from chrome-devtools-mcp launching it, never `--browserUrl`, `--wsEndpoint` or `--autoConnect`, and every request goes through the lab's proxy, loopback included (D-122).
- `judge` allows a browser tool only from `BROWSER_TOOLS`, with a lab; add one only after reading its arguments. Path-named arguments are judged as paths, and a `url` passes only `onRunPort` (D-122).
- chrome-devtools-mcp is pinned by its exact version in package.json and the lockfile's integrity; a run never fetches it. Nothing installs it for a shipped agent, so shipping the restricted path means installing it first. It loads via `vm`, since a single executable cannot `import()` a file (D-122).
- An image reaches the owner only through `send_image`. `LocalBench.sender` checks the file's real path, never the path given, and `Permits.shot` checks the bytes as data and tells the model only the fixed `SHOT` sentences (D-125).
- An image is an ordinary message with a sealed `file`, in the owner's direct chat, with a `note` report that changes no state; the pane shows its text as plain text (D-125).

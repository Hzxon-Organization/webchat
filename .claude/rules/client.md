---
paths:
  - "client/src/**"
  - "test/store.test.ts"
  - "test/queue.test.ts"
  - "test/build.test.ts"
  - "test/ios.test.ts"
  - "test/ignoreBuild.test.ts"
  - "test/diff.test.ts"
---
# The page

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it. Encryption, GitHub and projects have their own files.

- Every API request names the account its tab shows in `x-webchat-user`; on `409 account_changed` the tab reloads (D-008).
- A tab with no push subscription checks in every 3 seconds; a closing tab sends `POST /api/away` (D-007).
- Reload a tab only when `/assets/` files changed, never while `holdReloadWhile` holds (K-63); a tab in use waits until hidden or idle 30 seconds (D-040).
- `client/src/viewport.ts` sets `--visible-height`; it runs only while the chat layout shows and leaves a pinch-zoomed page alone (D-053).
- Every hover style sits behind `@media (hover: hover)`; opening a chat on a touch screen does not focus the message box (D-053).
- Warm neutrals plus one orange accent; success uses `--ok`, never the accent; corners use `--radius`, `--radius-lg` for large surfaces, `50%` or `999px` for circles and pills, or a `calc` on a token; only the chat composer's raw radii stay (D-083, D-159); no font host (D-083).
- Colors and shapes change only in `styles/base.css`'s variables (D-083).
- Panels are flat with a 1px line; only dialogs, toasts and the reaction tray cast a shadow; inside the frame, sidebars and pane split by tone, not a line (D-083).
- A message alerts only when encrypted and above both the loaded cursor and the read pointer; urgent counts only with a valid signature (D-049, D-023, D-078).
- Drafts and unsent messages live in IndexedDB, are removed at sign-out, and a retry keeps the client id (D-051).
- A tab holds a Web Lock while it keeps unsent messages, and takes over only the messages of tabs with no lock (D-051).
- A 2xx with an unparseable body is a failed request in `request` (D-056).
- A chat's sends go through `keyedQueue`; a failed send does not block the ones behind it (D-075).
- A 401 on a check-in or first load ends the browser's push subscription (D-072).
- Every change the page makes to its chats or projects must go through the counted store actions, or a late check-in answer undoes it (D-069).
- `request` aborts when the answer has not started after 60 seconds (D-077).
- A reply quotes the id, sender and at most 160 characters; show the loaded original over the copy (D-029).
- A reaction is a `reaction` message; the newest per person and message wins, empty emoji removes it; it never counts as unread, reorders chats or sets the preview (D-030).
- A quote stands for the message at its id only when sender and text match; a reaction signs its target's sender and client id and shows only on a match (D-109).
- History paging goes from the oldest row fetched, not the oldest message shown, and continues while pages hold only reactions (D-030).
- Alerts on iPhones without Web Push go through the Bark app; `client/src/ios.ts` spots iOS before 16.4 (D-054).
- Bark link state is not in the sync fingerprint: fetch it once at load on iOS before 16.4, and have the bell dialog write each answer to the store (D-054, D-004).
- Chats with the user's own agents show only through the one `AgentThread`: in the Coding agents pane, and a card's run also in the board's peek; any new chat list leaves them out (D-103, D-127).
- A proposal draft waits until the owner's signed `added` or `dismissed` note names it; only the newest copy per card, or per kind and title, waits (D-132).
- Each chat with the user's own agent loads its whole history, or drafts past the first page stop waiting (D-133).
- While a conversation's turn runs, the pane offers Stop instead of Send, so each answer follows what it answers (D-103).
- A question signs its project and one of its repositories, or with No project one of the agent's folders or a `workspace` id from its sealed list; No folder goes only to an agent whose level has `anywhere` (D-103, D-104, D-185).
- A photo shows only from bytes decrypted and checked with `fileTypeOf`; any other file is only downloaded, never opened; uploads skip `request`, whose timer would cut them (D-123, D-077).
- The client's TypeScript lib is `es2022`, so typecheck rejects `toSorted`, `toReversed`, `toSpliced` and `with`, which iOS before 16 lacks and the build does not polyfill. `client/src/es2023.d.ts` types only the ES2023 methods Safari 15.4 has; add one there only after checking that (D-052, K-114).
- No Popover API or `:popover-open`: Safari before 17 lacks them, so menus and dialogs portal and position themselves (D-052, D-181).
- A new or rebuilt screen styles itself with a `.module.css` file whose rules sit in `@layer app` and name colors only through D-083's variables; `test/css-modules.test.ts` checks both (D-181).
- Everything after sign-in goes in `ChatLayout.tsx`, which loads lazily; `scripts/size-budget.mjs` fails CI past 120 kB brotli at start (D-181).
- Load global stylesheets only through `layers.css`: `styles/reset.css` in the `reset` layer under everything, `styles.css` in the `app` layer with every module. `index.html` names the layer order, ahead of every stylesheet, since the build may link a module first (D-181).
- `ui/Dialog`'s Escape and close button close it even after typing: a form that would lose typed text asks with `confirmAction` in its `onClose` (K-63).
- React's `autoFocus` does nothing inside `ui/Dialog`, which opens after render: mark the field `data-autofocus` (D-181).
- A session's steps are never thread messages: page them apart with `loadSteps` and show them only through `SessionSteps`. Its text and reasoning render as Markdown, like an answer; commands, edits and tool calls stay plain text, and a line names a command by its label, never its raw text (R-072). Edits and tool calls fold with reads and commands; the agent's words and plan stay open (D-222).
- A team's question offers only the workspaces the owner linked to it by a `link` note, and teammates never see one (D-196).
- The box offers attachments only to an agent with `AGENT_LEVEL.attaches`; they upload before the sealed prompt names them in `files` (D-197).
- The box asks for a folder's files only when `@` or `/` opens an offer, once a minute per folder, and only an agent with `AGENT_LEVEL.lists`; paths show as plain text (D-195).
- A team prompt names its skills from `tickedSkills`, the owner's newest `use` note per skill across their agents' chats; the agent ignores the notes (D-198).
- The Coding agents sidebar groups a session only through `threadGroup`, from its state and its pull request; no page stores a group (D-219).
- A box for a message never has `maxLength` and never slices what was typed: it keeps the text, shows `tooLong` and sends nothing until it fits (D-223).
- Markdown reads the characters U+0001 to U+0003 as a card change's marks; only `changeMarks` writes them, and it drops any the texts hold first (R-108).

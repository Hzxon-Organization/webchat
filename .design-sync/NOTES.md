# Notes for the next design system sync

WebChat is an app, not a component library. The design system holds the project board's parts,
built as a small library in `.design-sync/board-kit/`. Read this before a re-sync.

## Where it syncs to

- The Claude Design project is "WebChat Board", `https://claude.ai/design/p/6a3de211-0e03-4904-9467-24da6c9a40e0`.
  Its id is `projectId` in `config.json`. The first upload was on 2026-11-22: 18 components, 98 files.
  A re-sync on the same day followed #293, which changed `CardPeek`. #299 then redesigned the
  board's parts and the peek from the design canvas, and #PULL made the board one list of groups. No
  re-sync is recorded since, so the project in Claude Design still holds the lanes.

## How to build

- `npm ci`, then `npm run build:board-kit`. It writes `.design-sync/board-kit/dist/`: `index.js`,
  `style.css` and the types under `dist/types/`.
- The converter runs from the repository root:
  `node .ds-sync/package-build.mjs --config .design-sync/config.json --node-modules ./node_modules --entry ./.design-sync/board-kit/dist/index.js --out ./ds-bundle`
- The render check and the capture use the Chrome on the machine, not a downloaded Chromium:
  install `playwright` in `.ds-sync/` with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`, and set
  `DS_CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`.

## What the library is

- `.design-sync/board-kit/src/index.ts` re-exports the app's own components from `client/src/components/`.
  Only `BoardTheme` is written in the kit: it sets `data-theme` on the page, as `colorMode.ts` does.
- The stylesheet is the app's whole CSS (`client/src/layers.css`). So the bundle's CSS also holds chat and sidebar rules the board's parts do not use.
- Six icons are exported for use inside the parts but left out of the component list
  (`componentSrcMap` sets them to `null`).
- `Banner` and `IconButton` come from `client/src/ui/`; buttons are the global `.btn` classes
  (D-181).

## Previews

- Every component has its own preview in `.design-sync/previews/` but `CardRow`, `Face`,
  `PullNumber` and `StateChip`. `BoardGroup`, `BoardTheme`, `CardPeek` and the run parts are not
  graded yet.
- `cfg.provider` is `BoardTheme`, so every preview renders in the light palette.
- The dark palette is page-wide (`:root[data-theme='dark']`), and the preview's own wrapper sets
  light after any inner `BoardTheme`. So no preview shows dark. Do not add a "Dark" cell: it
  renders light.
- `CardPeek` is a modal dialog: its card is `cardMode: single` with a 1280x760 viewport.
- The components in `config.json` with `cardMode: column` have it, because their previews are wider than a grid cell.

## Known render warns

- The last sync's warns came from Astryx's `Theme` root and runtime tokens, which D-181 removed.
  Re-check this list on the next sync.

## Re-sync risks

- The parts are the app's components. A change to `BoardParts.tsx`, `CardPeek.tsx`,
  `RunPanel.tsx`, `PullTags.tsx`, `Avatar.tsx` or `Markdown.tsx` changes the design system at the
  next sync: rebuild the kit and re-run the driver.
- `.design-sync/conventions.md` names CSS variables and three class names
  (`board-card-run`, `agents-ended`, `doc-note`). Check them against the bundle's CSS if
  `client/src/styles/` changes.
- `CardPeek` always renders its right pane since #293, and `isEditing` is a required prop. Since
  #299 its `tools` are a list of `{ label, icon, onClick }`, not buttons, so the phone's ⋯ sheet
  can list them. The run parts take their look from the peek's `.peek-run` pane, so their previews
  wrap them in one. The card's editor (`SectionEditor`) is not in the kit.
- Not verified: the dark palette in a preview, and how the cards look in Claude Design itself.

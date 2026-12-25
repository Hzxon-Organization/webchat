---
paths:
  - "desktop/**"
  - "test/desktop.test.ts"
  - "test/packaged.test.ts"
  - "client/src/attention.ts"
  - "test/attention.test.ts"
---
# The desktop app

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- The app shows one origin, `ORIGIN` in `desktop/policy.ts`, and nothing else names it. A new address needs a new release (D-168).
- `WEBCHAT_DESKTOP_URL` points the app at a local server for work on it; a packaged app ignores it (D-168).
- DevTools (`debugPort`) and the stand-in folder window (`testPick`) are for work on the app only, and an unpackaged app keeps the `WebChat Dev` data folder, or the one `--user-data-dir` names. A packaged app never opens a DevTools port: it holds the owner's keys (D-178).
- A packaged app ignores the switches that open a debugger: `main.ts` removes Chromium's switches at its top level, since Electron reads them right after, and the fuse in `electron-builder.yml` turns off Node's. Give a new switch a case in `test/packaged.test.ts`, which the desktop job runs on the app it built (D-317).
- A packaged app's agent opens no debugger while it runs: `packagedAgent` starts it with Node's `--disable-sigusr1`. Never move that into `NODE_OPTIONS`, which every program the agent starts would inherit (D-317).
- Every rule of the window is a function in `desktop/policy.ts`, which imports no Electron, so `test/desktop.test.ts` reads it (D-168).
- The window keeps context isolation, the sandbox and no Node integration. The preload is a plain CommonJS script whose `require` loads only Electron (D-168).
- The bridge is offered only to the built-in origin, by the preload, and the main process checks the sender's origin again on every call (D-168).
- The bridge carries no authority of its own: what the page sends through it, the server could already deliver, and the agent checks it as one from the server (D-168, D-093). The one exception is `pickFolder`, where the page only opens the app's folder window and the owner's pick is the authority (D-177).
- Only the main process writes to its agent's stdin, and only a folder picked in its own folder window, one line each (D-177).
- The app starts no agent while another answers on the agent's socket and, on Windows, proves the pipe's key, since two would serve one account (D-085, D-168, D-215).
- The app starts its agent only with an account, the file `accountFile` names, or with a pairing code from the page: an agent with neither only waits, as one more process (D-227).
- On Windows the channel sends nothing but its hello, and passes on nothing the agent says, until the agent proves the pipe's key (D-215).
- The main process never awaits `app.whenReady()` at the top level: Electron gets ready only after the ESM entry has run.
- The app is built by `.github/workflows/desktop.yml`: the release calls it with its tag, and a run by hand builds a commit, uploads nothing to a release, and keeps the installers on the run for 7 days under the latest release's version, so their updater stays quiet. For a release it holds back no other job: nothing needs it, and it continues on error (D-168).
- A packaged app runs its agent as `webchat-agent.mjs` on its own Electron with `ELECTRON_RUN_AS_NODE`, on macOS the helper, which has no Dock icon (`packagedAgent`). Never turn off Electron's `runAsNode` fuse, and never ship a second Node for it (D-224).
- On Windows Electron has no console, so `desktop` in `agent/index.ts` hides every program the agent starts. Only the desktop job looks for their windows (`test/packaged.test.ts`), and no pull request runs it: run it by hand after a change to how the agent starts or is started (D-342).
- The window opens first: the agent and the channel start once the page stops loading, and `electron-updater` is imported only inside `updater()`, at the first check. Its 158 modules held the window back 0.1 s, and an agent that starts beside the page slows its load (D-224).
- `main.ts` calls `leaveMount` first: an AppImage's launcher puts folders of its own mount in the app's environment, which the agent and an update in place inherit. A new variable the launcher sets goes there too, but `APPIMAGE` stays, since `electron-updater` reads it (D-334).
- Never pack the Linux app on the default runtime of electron-builder 26 again (`toolsets.appimage`): it starts only where `libfuse2` is installed, so the update to it would stop the app everywhere else (D-327).
- `afterPack.mjs` takes Chromium's software Vulkan out of the Mac app, which the page never uses: it draws WebGL and WebGPU where no graphics card can. A page that starts to use either needs it back (D-228).
- On macOS the install line downloads `WebChat-<version>-arm64.tar.xz`, which the desktop job packs from the built app; the DMG and the zip stay for a download by hand and for the update feed. It copies the app through `aa -afsc lzbitmap`, which halves it on disk at no cost to a launch; LZVN, LZFSE and zlib (`--hfsCompression`) slow every launch by 0.1 to 0.4 s (D-224, D-229).
- The local channel is the main process's one connection to the agent's socket as a `page`, its own agent's or a login service's. A page may only `deliver` a stored message; the agent refuses every other method from it (D-168).
- What the agent says goes only to windows whose main frame shows the built-in origin (D-168).
- For work on the app, it runs the repository's agent through tsx's own program (`repoTs`), never `node --import tsx`: the agent starts itself again from a harness's folder, where a bare `tsx` does not resolve (D-168).
- `overrides` pins `tar` to 8 for electron-builder, which still asks for 7, because every fix for tar 7's advisories is in 8 only. Tar 8 dropped Node streams, so node-gyp's download of headers breaks: the app takes no native module while the override stands. Drop it once electron-builder asks for tar 8.
- On macOS, closing the window hides it and only Quit ends the app; the page keeps `backgroundThrottling: false` so it checks in while hidden. Windows and Linux quit on close, since there is no tray (D-179).
- A hidden window's page still reports itself visible and focused, so `attention.ts` heeds the bridge's `onShown`, which the main process sends on `hide` and `show`, and its `shown` at the page's start (D-179, D-234).
- On macOS a close tells the page first and hides the window 100 ms later, so the page can clear what it drew (`attention.ts`); once hidden, Chromium frees none of it. Never hide the window on a close directly (D-233).
- On macOS a hidden window's page is given up after `GIVE_UP_MS` with no ring, and with no window a ring or a new connection builds a hidden one. The app's own stream (`rings.ts`) opens at the close, long before the page is asked to go, and the page answers only after a check-in that followed the question: otherwise a ring falls in a gap (D-234).
- The app's stream only builds a page. The main process never checks in and never reads a message: only a page holds the keys (rule 4, D-234).
- A page is given up through `close()`, never `destroy()`: it may refuse the unload while a message goes out, and it hands its place over as it unloads. A refused unload clears `quitting` and `leaving`, or the next close would end the window, and with `quitting` the app (D-234, K-155).
- `window-all-closed` quits only off macOS, and `activate` and `second-instance` build the window again through `show` (D-234).
- A page asks `webchat:start` in the preload with `sendSync`, ahead of its code: whether its window shows, and what the page before it left, which is handed out once. `webchat:keep` is `sendSync` too: a message sent in an unload and not awaited may never leave (D-234).
- A hidden window whose page does not load is destroyed, since nobody presses Retry there; the next ring or connection builds one again (D-234).
- The menu is `menu` in `policy.ts`. No item takes Cmd+W or Ctrl+W, which the page reads to close a tab; on macOS Shift+Cmd+W closes the window. Quit asks first, since it stops the agent, so no item keeps Electron's `quit` role (D-241).
- The menu offers Reload and DevTools only in an unpackaged app; a packaged one holds the owner's keys (D-178).
- On macOS the app never updates through Squirrel.Mac and never loads `electron-updater`, which holds 4 MB: it reads the newest version from the release's `latest-mac.yml` (`feedVersion`), and Check for Updates… runs the release's `install-desktop.sh`, which installs only into ~/Applications (D-183, D-231).
- Electron's Node reaches a Unix socket only by a path of at most 104 bytes, to listen or to connect, so with a longer one the app's own agent never starts and the repository's, on Node 26, is never heard: `socketProblem` in `policy.ts` says so at start, since the channel retries in silence.
- On macOS the window has no title bar: the page draws it when the bridge says `titleBar`, and any page the window shows keeps a 40-pixel strip that drags it (D-186).
- With a DevTools port the app never comes to the front: `showBehind` opens it behind every other window, with no splash, whose view gets no frames there and never leaves. On macOS it launches as an `accessory` app, which macOS does not activate, and turns `regular` before its window opens, which would else lie over a full-screen app. Test a change to it from a full-screen app and from the app that starts it, since macOS treats the two differently (D-178).
- Every window opens on the primary display's work area, never a saved size; one built to show plays the splash over its page until the page loads (D-250).
- The main process holds `powerSaveBlocker` (`prevent-app-suspension`) only while enabled in `userData` and the agent's channel reports `busy: true`; closing the channel or quitting releases it, and an agent that sends no `busy` counts as not busy (D-289).

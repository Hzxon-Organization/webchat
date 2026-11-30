### D: The desktop app is Electron, shows the server's page and holds the agent

Status: Proposed. It changes D-004 and D-093.

WebChat ships a desktop app for macOS, Windows and Linux. It is Electron, and its window shows
the page of the one WebChat its owner runs, at an address built into the app. The agent runs in
the app's Node process. The page and the agent talk through the app, with no local port, in the
same signed, sealed messages they send through the server, which stays the path for other
devices. The app carries the pairing code from the page to the agent, and the owner approves with
one click. Why: Electron's Node runs the agent with no second program, its Chromium gives Web
Crypto, IndexedDB and the service worker one behaviour on every system, and T3 Code is a working
example. Tauri was considered: it adds Rust and three web engines to test.

Cost: a download of about 100 MiB, signing certificates for two systems, and a Windows machine to
build on. A local connection stays open, which D-004 forbade for the server only.

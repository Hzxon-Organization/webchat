// What the desktop app's window may load, open and offer, as functions with no Electron in them, so
// the tests read them (R-077, D-168). The window shows a page from a server, so it holds to the
// one origin built into the app.
import path from 'node:path';

/** The one WebChat this app shows. A new address needs a new release. */
export const ORIGIN = 'https://webchat.tailaf4844.ts.net';

/** GitHub's sign-in and app install, which the page sends the owner through and which return to it. */
const GITHUB = 'https://github.com';

/** The permissions the page uses: notifications, and copying a message or a line. */
const PERMISSIONS = new Set(['notifications', 'clipboard-sanitized-write']);

const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : '');

/** The origin the window shows: the built-in one, or for work on the app a local server; a packaged app ignores that. */
export const appOrigin = (local: string | undefined, packaged: boolean) => (!packaged && local ? originOf(local) || ORIGIN : ORIGIN);

/**
 * For work on the app, the port where Chromium's DevTools answers on this machine, so an MCP client
 * such as chrome-devtools-mcp can drive the window (D-178). A packaged app opens none: whoever
 * reached it could read every chat the page has open.
 */
export const debugPort = (port: string | undefined, packaged: boolean) => (!packaged && port && /^[1-9][0-9]{3,4}$/.test(port) ? port : undefined);

/** For work on the app, the folder the folder window answers with, since DevTools cannot reach a native window; a packaged app always asks (D-178). */
export const testPick = (dir: string | undefined, packaged: boolean) => (!packaged && dir && path.isAbsolute(dir) ? dir : undefined);

/**
 * Why the app cannot reach its agent's socket, if it cannot. Electron's Node reaches a Unix socket
 * only by a path of at most 104 bytes, to listen or to connect (measured on macOS with Electron's
 * Node 24), so with a long WEBCHAT_AGENT_HOME the app's own agent never starts, and the
 * repository's, on Node 26, listens where the page cannot hear it.
 */
export const socketProblem = (socket: string, platform: NodeJS.Platform) => {
  const bytes = Buffer.byteLength(socket);
  return platform !== 'win32' && bytes > 104 ? `The agent's socket, ${socket}, is ${bytes} bytes long, and this app reaches one of at most 104 bytes, so its page never hears its agent. Set WEBCHAT_AGENT_HOME to a shorter folder.` : undefined;
};

/**
 * How a packaged app starts its agent, which the build puts in `resources`: one script on the app's
 * own Electron as Node (D-224), on macOS its helper, which macOS gives no Dock icon. On Windows still
 * a program with Node inside: as Electron the agent would have no console, and Windows would open
 * one for each program it starts (K-151). `exe` is the app's own program.
 */
export const packagedAgent = (exe: string, resources: string, platform: NodeJS.Platform): { argv: string[]; env?: NodeJS.ProcessEnv } => {
  if (platform === 'win32') return { argv: [path.join(resources, 'webchat-agent.exe'), 'desktop'] };
  const helper = `${path.basename(exe)} Helper`;
  const node = platform === 'darwin' ? path.join(exe, '..', '..', 'Frameworks', `${helper}.app`, 'Contents', 'MacOS', helper) : exe;
  return { argv: [node, path.join(resources, 'webchat-agent.mjs'), 'desktop'], env: { ELECTRON_RUN_AS_NODE: '1' } };
};

/** Whether the window may go to the address, rather than stop. */
export const mayNavigate = (url: string, origin: string) => [origin, GITHUB].includes(originOf(url));

/** Whether a new window of the app may open at the address. */
export const mayOpenWindow = (url: string, origin: string) => originOf(url) === origin;

/** Whether an address the app keeps out goes to the system browser. */
export const opensOutside = (url: string) => URL.canParse(url) && ['https:', 'http:'].includes(new URL(url).protocol);

/** Whether a frame may use the bridge to the app: only the page of the built-in origin. */
export const mayBridge = (frameOrigin: string | undefined, origin: string) => frameOrigin === origin;

/** Whether a frame of that origin gets the permission. */
export const mayUse = (permission: string, requestingOrigin: string, origin: string) => PERMISSIONS.has(permission) && originOf(requestingOrigin) === origin;

/**
 * On macOS, how long a closed window keeps its page after the last ring before the app gives the
 * page up (R-110, D-234). A lively team rings more often than this, so its page stays, as before.
 */
export const GIVE_UP_MS = 2 * 60_000;

/** What a page may leave for the page after it: its own text, which the app holds and never reads (D-234). */
export const keeps = (state: unknown) => (typeof state === 'string' && state.length <= 100_000 ? state : undefined);

/** Where a new window opens: where the last page was, whose hash names the open chat and never reaches the server, or the app's origin. */
export const placeFor = (last: string | undefined, origin: string) => (last && originOf(last) === origin ? last : origin);

/** The pairing code the page hands over, `<origin>#<code>` as Connect coding agent shows it, when it names this app's origin (D-093). */
export const pairingFor = (text: unknown, origin: string) => {
  if (typeof text !== 'string') return undefined;
  const at = text.lastIndexOf('#');
  return text.slice(0, at) === origin && /^[0-9a-f]{4}(-[0-9a-f]{4}){7}$/.test(text.slice(at + 1)) ? text : undefined;
};

/** The page's background, `--bg` in client/src/styles/base.css, so the window paints it before the page loads. */
export const BACKGROUND = { light: '#ebeae5', dark: '#0d0c07' };

/** The unread count in a title the page sets, `(N) WebChat`, or none for a title that is not the count, such as an urgent message's flashing name. */
export const badgeCount = (title: string) => {
  if (title === 'WebChat') return 0;
  const count = /^\((\d+)\) WebChat$/.exec(title)?.[1];
  return count ? Number(count) : undefined;
};

/** The version a release's `latest-mac.yml` names. Only three plain numbers count, since it becomes part of the install line's address (D-231). */
export const feedVersion = (feed: string) => /^version: (\d+\.\d+\.\d+)$/m.exec(feed)?.[1];

/** Whether release `a` is later than release `b`: 0.35.10 is later than 0.35.4. */
export const laterVersion = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }) > 0;

/** What the window shows when the page does not load. Its link back is a navigation the window allows, so it needs no script. */
export const offlinePage = (origin: string) =>
  `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>WebChat is offline</title>
<style>
:root { color-scheme: light dark; --bg: ${BACKGROUND.light}; --text: #26251e; --muted: #6b6a62; --accent: #c2410c; --on-accent: #ffffff; }
@media (prefers-color-scheme: dark) { :root { --bg: ${BACKGROUND.dark}; --text: #edecec; --muted: #a3a199; --accent: #f97a3d; --on-accent: #14120b; } }
body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: center; padding: 24px; box-sizing: border-box; background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, sans-serif; text-align: center; }
h1 { font-size: 20px; margin: 0 0 8px; }
p { color: var(--muted); max-width: 26em; margin: 0 auto 20px; }
body::before { content: ''; position: fixed; inset: 0 0 auto; height: 40px; -webkit-app-region: drag; }
a { display: inline-block; padding: 8px 20px; border-radius: 6px; background: var(--accent); color: var(--on-accent); text-decoration: none; font-weight: 600; }
</style>
<h1>WebChat can’t reach its server</h1>
<p>Check your connection. WebChat runs over Tailscale, so if Tailscale is off, turn it on, then retry.</p>
<a href="${origin}/">Retry</a>`)}`;

/**
 * The app's menu. Cmd+W, or Ctrl+W, closes the page's open tab (R-113), so no item takes it: Close
 * Window is Shift+Cmd+W on macOS, and Electron's Window menu, which closes on Ctrl+W, is rebuilt
 * elsewhere. Quit is Cmd+Q, or Ctrl+Q, and asks first through `quit`; Cmd+H hides the app, as
 * Electron's app menu has it. Reload and DevTools only for work on the app, and Check for Updates…
 * only in a packaged one, which has an update feed (R-084): on macOS in the app menu, elsewhere in Help.
 */
export const menu = (packaged: boolean, mac: boolean, checkForUpdates: () => void, quit: () => void) => {
  const update = packaged ? [{ label: 'Check for Updates…', click: checkForUpdates }] : [];
  const quitItem = { label: mac ? 'Quit WebChat' : 'Quit', accelerator: 'CommandOrControl+Q', click: quit };
  return [
    ...(mac
      ? [
          {
            role: 'appMenu' as const,
            // Electron's own app menu, with Check for Updates… under About.
            submenu: [{ role: 'about' as const }, ...update, { type: 'separator' as const }, { role: 'services' as const }, { type: 'separator' as const }, { role: 'hide' as const }, { role: 'hideOthers' as const }, { role: 'unhide' as const }, { type: 'separator' as const }, quitItem],
          },
        ]
      : []),
    { label: 'File', submenu: [mac ? { role: 'close' as const, accelerator: 'Shift+Command+W' } : quitItem] },
    { role: 'editMenu' as const },
    {
      label: 'View',
      submenu: [
        ...(packaged ? [] : [{ role: 'reload' as const }, { role: 'toggleDevTools' as const }, { type: 'separator' as const }]),
        { role: 'resetZoom' as const },
        { role: 'zoomIn' as const },
        { role: 'zoomOut' as const },
        { type: 'separator' as const },
        { role: 'togglefullscreen' as const },
      ],
    },
    mac ? { role: 'windowMenu' as const } : { label: 'Window', submenu: [{ role: 'minimize' as const }, { role: 'zoom' as const }] },
    ...(!mac && packaged ? [{ role: 'help' as const, submenu: update }] : []),
  ];
};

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

/** The pairing code the page hands over, `<origin>#<code>` as Connect coding agent shows it, when it names this app's origin (D-093). */
export const pairingFor = (text: unknown, origin: string) => {
  if (typeof text !== 'string') return undefined;
  const at = text.lastIndexOf('#');
  return text.slice(0, at) === origin && /^[0-9a-f]{4}(-[0-9a-f]{4}){7}$/.test(text.slice(at + 1)) ? text : undefined;
};

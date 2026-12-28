import path from 'node:path';
import { withoutMounts } from '../agent/mount.ts';

export const ORIGIN = 'https://webchat.tailaf4844.ts.net';

const GITHUB = 'https://github.com';

const PERMISSIONS = new Set(['notifications', 'clipboard-sanitized-write']);

const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : '');

export const appOrigin = (local: string | undefined, packaged: boolean) => (!packaged && local ? originOf(local) || ORIGIN : ORIGIN);

export const debugPort = (port: string | undefined, packaged: boolean) => (!packaged && port && /^[1-9][0-9]{3,4}$/.test(port) ? port : undefined);

export const testPick = (dir: string | undefined, packaged: boolean) => (!packaged && dir && path.isAbsolute(dir) ? dir : undefined);

export const socketProblem = (socket: string, platform: NodeJS.Platform) => {
  const bytes = Buffer.byteLength(socket);
  return platform !== 'win32' && bytes > 104 ? `The agent's socket, ${socket}, is ${bytes} bytes long, and this app reaches one of at most 104 bytes, so its page never hears its agent. Set WEBCHAT_AGENT_HOME to a shorter folder.` : undefined;
};

// AppImage's runtime and electron-builder's AppRun set these. electron-updater reads APPIMAGE, so that one stays.
export const leaveMount = (env: NodeJS.ProcessEnv) => {
  for (const name of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']) {
    const dirs = withoutMounts(env[name] ?? '');
    if (dirs) env[name] = dirs;
    else delete env[name];
  }
  for (const name of ['APPDIR', 'ARGV0', 'OWD']) delete env[name];
};

export const packagedAgent = (exe: string, resources: string, platform: NodeJS.Platform): { argv: string[]; env?: NodeJS.ProcessEnv } => {
  const helper = `${path.basename(exe)} Helper`;
  const node = platform === 'darwin' ? path.join(exe, '..', '..', 'Frameworks', `${helper}.app`, 'Contents', 'MacOS', helper) : exe;
  return { argv: [node, '--disable-sigusr1', path.join(resources, 'webchat-agent.mjs'), 'desktop'], env: { ELECTRON_RUN_AS_NODE: '1' } };
};

export const mayNavigate = (url: string, origin: string) => [origin, GITHUB].includes(originOf(url));

export const mayOpenWindow = (url: string, origin: string) => originOf(url) === origin;

export const opensOutside = (url: string) => URL.canParse(url) && ['https:', 'http:'].includes(new URL(url).protocol);

export const mayBridge = (frameOrigin: string | undefined, origin: string) => frameOrigin === origin;

export const mayUse = (permission: string, requestingOrigin: string, origin: string) => PERMISSIONS.has(permission) && originOf(requestingOrigin) === origin;

export const GIVE_UP_MS = 2 * 60_000;

export const keeps = (state: unknown) => (typeof state === 'string' && state.length <= 100_000 ? state : undefined);

export const placeFor = (last: string | undefined, origin: string) => (last && originOf(last) === origin ? last : origin);

export const pairingFor = (text: unknown, origin: string) => {
  if (typeof text !== 'string') return undefined;
  const at = text.lastIndexOf('#');
  return text.slice(0, at) === origin && /^[0-9a-f]{4}(-[0-9a-f]{4}){7}$/.test(text.slice(at + 1)) ? text : undefined;
};

export const BACKGROUND = { light: '#ebeae5', dark: '#0d0c07' };

export const badgeCount = (title: string) => {
  if (title === 'WebChat') return 0;
  const count = /^\((\d+)\) WebChat$/.exec(title)?.[1];
  return count ? Number(count) : undefined;
};

export const feedVersion = (feed: string) => /^version: (\d+\.\d+\.\d+)$/m.exec(feed)?.[1];

export const laterVersion = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true }) > 0;

/** Of `curl … | sh` a shell reports only the end of `sh`, which runs nothing and succeeds after a failed download. */
export const INSTALL = 'script=$(curl -fsSL "$1") && sh -c "$script"';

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

export const menu = (packaged: boolean, mac: boolean, checkForUpdates: () => void, quit: () => void) => {
  const update = packaged ? [{ label: 'Check for Updates…', click: checkForUpdates }] : [];
  const quitItem = { label: mac ? 'Quit WebChat' : 'Quit', accelerator: 'CommandOrControl+Q', click: quit };
  return [
    ...(mac
      ? [
          {
            role: 'appMenu' as const,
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

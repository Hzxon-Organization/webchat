// WebChat's desktop app (R-077, D-168): one window that shows the page of the one WebChat its owner
// runs, and the owner's coding agent inside. The window is locked down, since it shows a page from a
// server: the rules are in policy.ts.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, session, shell } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { accountFile, agentSocket } from '../agent/socket.ts';
import { AppAgent, repoTs } from './agent.ts';
import { Channel } from './channel.ts';
import { appOrigin, BACKGROUND, badgeCount, debugPort, feedVersion, GIVE_UP_MS, keeps, laterVersion, mayBridge, mayNavigate, mayOpenWindow, mayUse, menu, offlinePage, opensOutside, packagedAgent, pairingFor, placeFor, socketProblem, testPick } from './policy.ts';
import { Rings } from './rings.ts';

// For work on the app, a local server; a packaged app ignores it.
const origin = appOrigin(process.env.WEBCHAT_DESKTOP_URL, app.isPackaged);
// For work on the app, a data folder of its own: the installed app's would hold its lock, so this copy
// would quit, and its sign-in and keys, which DevTools would reach (D-178). A test copy's
// --user-data-dir keeps a folder of its own, so test copies side by side do not share a lock.
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'WebChat Dev'));
// For work on the app, DevTools on this machine, for an MCP client (D-178); before ready, as switches must be.
const port = debugPort(process.env.WEBCHAT_DESKTOP_DEBUG_PORT, app.isPackaged);
if (port) app.commandLine.appendSwitch('remote-debugging-port', port);
// The agent's folder and socket, as agent/index.ts finds them.
const home = process.env.WEBCHAT_AGENT_HOME ?? path.join(os.homedir(), '.webchat');
const repo = path.join(app.getAppPath(), '..');
// Read at each connection: on Windows the agent names its pipe anew at each start (K-98).
const socket = () => process.env.WEBCHAT_SOCKET ?? agentSocket(home);
// The channel would retry in silence forever.
const unreachable = socketProblem(socket(), process.platform);
if (unreachable) console.error(unreachable);
const agent = new AppAgent({
  // The release's agent, which the build puts beside the app; for work on the app, the repository's.
  ...(app.isPackaged ? packagedAgent(process.execPath, process.resourcesPath, process.platform) : { argv: [...repoTs(repo), path.join(repo, 'agent', 'index.ts'), 'desktop'], cwd: repo }),
  socket,
  account: accountFile(home),
});

// Where the window was, so it opens there again.
const bounds = path.join(app.getPath('userData'), 'window.json');
let main: BrowserWindow | undefined;
let quitting = false;

// On macOS a closed window gives up its page (R-110, D-234). The page and what it drew hold 60 MB
// and more, and the app spends most of a day closed. From the close on the app holds a ring stream
// of its own. Once no ring came for a while it asks the page to go, and the page answers when it
// may. At the next ring the app builds a window it does not show, whose page checks in and alerts.
/** Set for the close that gives the page up, which the window lets through. */
let leaving = false;
/** A ring came since the page was asked to go. */
let rung = false;
/** What the last page left for the next one: its own text, and its address. */
let kept: string | undefined;
let place: string | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
const rings = new Rings({
  // Chromium's network stack, which sends the session's cookie without this file reading it.
  request: () => net.request({ url: `${origin}/api/events`, useSessionCookies: true }),
  ring: () => {
    // A page that lives checks in by itself, and stays while rings come. With none left, one is built.
    if (!main) return open(false);
    rung = true;
    wait();
  },
});

/** Asks the hidden window's page to go, once no ring came for a while. It answers with `webchat:mayGo`, or stays. */
function wait() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (!main) return;
    wait();
    // Only with the stream up, so that a ring after the page's last check-in is heard here.
    if (!rings.live) return;
    rung = false;
    main.webContents.send('webchat:leave');
  }, GIVE_UP_MS);
}

/** A window that shows keeps its page, which hears the rings itself. */
function stay() {
  clearTimeout(idle);
  rings.close();
}

/** Opens the window, or with `shown` false builds it hidden, for a page that only checks in and alerts. */
function open(shown = true) {
  // The page checks in as it starts, for every ring so far.
  rung = false;
  const saved = (() => {
    try {
      return JSON.parse(fs.readFileSync(bounds, 'utf8')) as Electron.Rectangle;
    } catch {
      return { width: 1280, height: 860 };
    }
  })();
  const window = (main = new BrowserWindow({
    ...saved,
    show: shown,
    // Wider than the page's phone layout, which starts at 760 pixels.
    minWidth: 800,
    minHeight: 560,
    // On macOS the page draws the title bar, under the traffic lights (D-186); TitleBar.module.css clears them.
    ...(process.platform === 'darwin' && { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 16, y: 14 } }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light,
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // The preload offers the bridge only on this origin.
      additionalArguments: [`--webchat-origin=${origin}`],
      // Hidden on macOS, the page still checks in every 10 seconds and shows its own alerts (D-179).
      backgroundThrottling: false,
      // Alerts sound from launch, before the first click a browser would wait for.
      autoplayPolicy: 'no-user-gesture-required',
    },
  }));
  // A page that did not load says so and offers Retry; -3 is a load the next one replaced.
  window.webContents.on('did-fail-load', (_event, code, _text, _url, mainFrame) => {
    if (!mainFrame || code === -3) return;
    if (window.isVisible()) void window.loadURL(offlinePage(origin));
    // Nobody would press Retry in a hidden window: it goes, and the next ring builds one again.
    else window.destroy();
  });
  // The agent names its account once, when the channel connects: a page that loads later hears it here.
  window.webContents.on('did-finish-load', () => {
    if (self && mayBridge(window.webContents.mainFrame.origin, origin)) window.webContents.send('webchat:agent', 'self', self);
  });
  // The Dock and taskbar show the unread count the page puts in its title.
  window.webContents.on('page-title-updated', (_event, title) => {
    const count = badgeCount(title);
    if (count !== undefined) app.setBadgeCount(count);
  });
  // Hidden, the page still calls itself visible and focused, since its throttling is off (D-179).
  window.on('hide', () => window.webContents.send('webchat:shown', false));
  window.on('show', () => {
    stay();
    window.webContents.send('webchat:shown', true);
  });
  // A page that refuses to unload, while a message goes out, keeps its window: neither the quit
  // nor the give-up that asked follows, so the next close only hides it again (K-155).
  window.webContents.on('will-prevent-unload', () => {
    quitting = false;
    leaving = false;
  });
  window.on('closed', () => {
    main = undefined;
    if (process.platform !== 'darwin' || quitting) return;
    leaving = false;
    // No page is left, so the stream is how the app hears of news. A ring that came as the page
    // went builds the next one now.
    rings.open();
    if (rung) open(false);
  });
  window.on('close', (event) => {
    fs.writeFileSync(bounds, JSON.stringify(window.getNormalBounds()));
    // On macOS closing only hides the window, so the agent and the alerts go on until Quit (D-179).
    if (process.platform === 'darwin' && !quitting && !leaving) {
      event.preventDefault();
      // The stream connects now, long before the page is asked to go, so no ring falls in a gap (D-234).
      rings.open();
      wait();
      // The page clears what it drew first, behind a clear window: hidden, Chromium frees none of
      // it, 20 MB and more (D-233).
      window.setOpacity(0);
      window.webContents.send('webchat:shown', false);
      setTimeout(() => {
        if (window.isDestroyed()) return;
        window.hide();
        window.setOpacity(1);
      }, 100);
    }
  });
  // A page built at a ring lives like one whose window was closed.
  if (shown) stay();
  else wait();
  void window.loadURL(placeFor(place, origin)).catch(() => undefined);
}

// The update feed is the GitHub release's (R-084, D-183). On macOS the app downloads nothing:
// Squirrel.Mac may refuse a release whose ad-hoc signature differs (K-99), so the owner's yes runs
// that release's install line, which replaces ~/Applications/WebChat.app, and the app restarts.
// Elsewhere a library downloads and installs it. It loads at the first check, after the page: its
// 158 modules would hold the window back (D-224).
const updater = async () => (await import('electron-updater')).default.autoUpdater;
const releases = 'https://github.com/Hzxon-Organization/webchat/releases';
const installed = path.join(os.homedir(), 'Applications', 'WebChat.app');

async function checkForUpdates(asked: boolean) {
  const say = async (message: string, buttons = ['OK']) => (await dialog.showMessageBox({ message, buttons, defaultId: 0, cancelId: buttons.length - 1 })).response === 0;
  let failure = '';
  const failed = (error: Error) => {
    console.error(error);
    // electron-updater's message can carry a stack and the whole feed after its first line.
    failure = error.message.split('\n')[0];
    return undefined;
  };
  // With nothing to install, only an owner who asked hears so.
  const none = async (checked: unknown) => {
    if (asked) await say(checked ? `You have the newest WebChat, ${app.getVersion()}.` : `WebChat could not check its releases on GitHub: ${failure}`);
  };
  if (process.platform !== 'darwin') {
    const autoUpdater = await updater();
    const result = await autoUpdater.checkForUpdates().catch(failed);
    if (!result?.isUpdateAvailable) return none(result);
    await result.downloadPromise;
    if (await say(`WebChat ${result.updateInfo.version} is ready. It installs when you quit.`, ['Restart now', 'Later'])) autoUpdater.quitAndInstall();
    return;
  }
  // macOS only asks which release is the newest, and its feed says so in one line. The library that
  // reads the feed elsewhere holds 4 MB once it is loaded (D-231).
  const version = await net
    .fetch(`${releases}/latest/download/latest-mac.yml`)
    .then(async (answer) => feedVersion(await answer.text()) ?? Promise.reject(new Error(`the Mac feed named no version (HTTP ${answer.status})`)))
    .catch(failed);
  if (!version || !laterVersion(version, app.getVersion())) return none(version);
  if (!(await say(`WebChat ${version} is out. You have ${app.getVersion()}.`, ['Update and restart', 'Later']))) return;
  // The install line puts the app only in ~/Applications, so an app elsewhere gets the release's page.
  if (!app.getPath('exe').startsWith(installed + path.sep)) return void shell.openExternal(`${releases}/tag/v${version}`);
  // The address is an argument, never part of the script, since the version comes from the feed.
  execFile('/bin/sh', ['-c', 'curl -fsSL "$1" | sh', 'sh', `${releases}/download/v${version}/install-desktop.sh`], (error, _out, err) => {
    if (!error) {
      app.relaunch();
      return app.quit();
    }
    void say(`WebChat ${version} did not install: ${err.trim().split('\n').at(-1) || error.message}. Run the install line from the README instead.`);
  });
}

// Quitting stops the agent and the alerts until the app opens again, so Cmd+Q asks first (R-113).
async function quit() {
  const options = { type: 'question' as const, message: 'Quit WebChat?', detail: 'Your coding agent stops, and you get no alerts until you open WebChat again.', buttons: ['Quit', 'Cancel'], defaultId: 0, cancelId: 1 };
  const shown = main?.isVisible() ? main : undefined;
  if ((await (shown ? dialog.showMessageBox(shown, options) : dialog.showMessageBox(options))).response === 0) app.quit();
}

Menu.setApplicationMenu(Menu.buildFromTemplate(menu(app.isPackaged, process.platform === 'darwin', () => void checkForUpdates(true), () => void quit())));

// A second copy would show a second window over the same agent.
const first = app.requestSingleInstanceLock();
if (!first) app.quit();
/** Shows the window, and builds it again when its page was given up (D-234). */
const show = () => (main ? main.show() : open());
app.on('second-instance', () => {
  if (main?.isMinimized()) main.restore();
  show();
  main?.focus();
});
app.on('activate', show);
app.on('before-quit', () => (quitting = true));

app.on('web-contents-created', (_event, contents) => {
  const keep = (event: Electron.Event<{ url: string }>) => {
    if (mayNavigate(event.url, origin)) return;
    event.preventDefault();
    if (opensOutside(event.url)) void shell.openExternal(event.url);
  };
  contents.on('will-navigate', keep);
  contents.on('will-redirect', keep);
  contents.setWindowOpenHandler(({ url }) => {
    if (mayOpenWindow(url, origin)) return { action: 'allow' };
    if (opensOutside(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
});

// The bridge: the page hands the agent its pairing code, which proves only what D-093 says. The
// owner still approves the agent in the page.
ipcMain.handle('webchat:pair', async (event, text: unknown) => {
  if (!mayBridge(event.senderFrame?.origin, origin)) throw new Error('Only WebChat’s own page may pair this app’s agent.');
  const code = pairingFor(text, origin);
  if (!code) throw new Error('That is no pairing code from this WebChat.');
  if (!(await agent.pair(code))) return { ok: false, text: 'An agent from the install line already runs on this machine, so this app runs none. To pair that one, run the line above.' };
  return { ok: true, text: 'This app’s agent has the code. Approve it here when it shows.' };
});

// Add folder in the app (R-082, D-177): the app's own folder window, so the folder is the owner's
// pick at this laptop, and the page only opens the window. The agent connects it with no approval.
ipcMain.handle('webchat:pickFolder', async (event) => {
  if (!mayBridge(event.senderFrame?.origin, origin)) throw new Error('Only WebChat’s own page may open a folder window.');
  const window = BrowserWindow.fromWebContents(event.sender);
  const options = { title: 'Choose a copy of a repository for your WebChat agent', properties: ['openDirectory' as const] };
  const picked = testPick(process.env.WEBCHAT_DESKTOP_PICK, app.isPackaged);
  const { canceled, filePaths } = picked ? { canceled: false, filePaths: [picked] } : await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  const dir = filePaths[0];
  if (canceled || !dir) return { ok: false, text: '' };
  // The agent reads one folder per line.
  if (/[\r\n]/.test(dir)) return { ok: false, text: 'That folder’s name holds a line break. Rename it, then pick it again.' };
  if (!agent.pick(dir)) return { ok: false, text: 'An agent from the install line runs on this machine, so this app runs none. In New project, pick that agent’s machine.' };
  // The folder as the agent lists it, home as ~ (`shown` in agent/pluginFiles.ts), so New project finds one it holds already (R-088).
  const folder = dir.startsWith(os.homedir() + path.sep) ? `~${dir.slice(os.homedir().length)}` : dir;
  return { ok: true, text: `Your agent connects ${path.basename(dir)} and says so in its chat.`, folder };
});

// What a page learns as it starts, ahead of its first check-in: whether its window shows, since a
// page built at a ring must not count as looked at, and what the page before it left. That text is
// handed on once, so no message alerts twice (D-234).
ipcMain.on('webchat:start', (event) => {
  const mine = mayBridge(event.senderFrame?.origin, origin);
  event.returnValue = mine ? { shown: BrowserWindow.fromWebContents(event.sender)?.isVisible() ?? true, kept } : {};
  if (mine) kept = undefined;
});

// A page leaves its place among the messages as it unloads, for the page the app builds next.
ipcMain.on('webchat:keep', (event, state: unknown) => {
  if (mayBridge(event.senderFrame?.origin, origin)) kept = keeps(state);
  // The page waits for this.
  event.returnValue = null;
});

// The page's answer to `webchat:leave`: a check-in since has brought everything, and it holds
// nothing that would be lost. Not after a ring, which it may not have checked in for yet.
ipcMain.on('webchat:mayGo', (event) => {
  if (event.sender !== main?.webContents || main.isVisible() || rung || !rings.live || !mayBridge(event.senderFrame?.origin, origin)) return;
  place = event.sender.getURL();
  leaving = true;
  // Through close(), never destroy(): the page may still refuse the unload, and it hands over in it.
  main.close();
});

// The local channel (R-077): what the agent says goes only to windows that show the built-in origin.
let self: unknown;
const channel = new Channel({
  socket,
  heard: (method, params) => {
    // Only this app's own agent is This computer: one from the install line takes no picks (D-177).
    if (method === 'self') {
      if (!agent.running) return;
      self = params;
    }
    for (const window of BrowserWindow.getAllWindows()) if (mayBridge(window.webContents.mainFrame.origin, origin)) window.webContents.send('webchat:agent', method, params);
  },
});

// The page hands its agent a message as the server stored it, which the server delivers too.
ipcMain.handle('webchat:deliver', (event, message: unknown) => {
  if (!mayBridge(event.senderFrame?.origin, origin)) throw new Error('Only WebChat’s own page may talk to this machine’s agent.');
  channel.deliver(message);
});

// On macOS the app lives on without a window: its page was given up (D-234), or only Quit ends it (D-179).
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('will-quit', () => {
  rings.close();
  channel.close();
  void agent.stop();
});

// Not a top-level await: the app gets ready only after this module has run (Electron's ESM guide).
// A second copy stops here: it opens no window and starts no agent.
if (first) void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, grant, details) => grant(mayUse(permission, details.requestingUrl, origin)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => mayUse(permission, requestingOrigin, origin));
  open();
  // The page comes first: an agent that starts beside it takes the processor and the server from its load (D-224).
  await new Promise<void>((resolve) => main!.webContents.once('did-stop-loading', () => resolve()));
  channel.open();
  await agent.start();
  // Elsewhere an update downloads and installs on the next quit; on macOS the owner is asked.
  if (app.isPackaged && process.platform === 'darwin') await checkForUpdates(false);
  else if (app.isPackaged) await (await updater()).checkForUpdatesAndNotify().catch((error: unknown) => console.error(error));
});

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, powerSaveBlocker, screen, session, shell, WebContentsView } from 'electron';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { accountFile, agentSocket } from '../agent/socket.ts';
import { AppAgent, repoTs } from './agent.ts';
import { KeepAwake } from './awake.ts';
import { Channel } from './channel.ts';
import { appOrigin, BACKGROUND, badgeCount, debugPort, feedVersion, GIVE_UP_MS, keeps, laterVersion, leaveMount, mayBridge, mayNavigate, mayOpenWindow, mayUse, menu, offlinePage, opensOutside, packagedAgent, pairingFor, placeFor, socketProblem, testPick } from './policy.ts';
import { Rings } from './rings.ts';
import { splashPage } from './splash.ts';

leaveMount(process.env);
const origin = appOrigin(process.env.WEBCHAT_DESKTOP_URL, app.isPackaged);
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'WebChat Dev'));
const awake = new KeepAwake(powerSaveBlocker, path.join(app.getPath('userData'), 'settings.json'));
if (app.isPackaged) for (const name of ['remote-debugging-port', 'remote-debugging-pipe']) app.commandLine.removeSwitch(name);
const port = debugPort(process.env.WEBCHAT_DESKTOP_DEBUG_PORT, app.isPackaged);
if (port) app.commandLine.appendSwitch('remote-debugging-port', port);
// macOS activates a regular app at launch when the app that started it is in front.
const quiet = port && process.platform === 'darwin';
if (quiet) app.setActivationPolicy('accessory');
const home = process.env.WEBCHAT_AGENT_HOME ?? path.join(os.homedir(), '.webchat');
const repo = path.join(app.getAppPath(), '..');
const socket = () => process.env.WEBCHAT_SOCKET ?? agentSocket(home);
const unreachable = socketProblem(socket(), process.platform);
if (unreachable) console.error(unreachable);
const agent = new AppAgent({
  ...(app.isPackaged ? packagedAgent(process.execPath, process.resourcesPath, process.platform) : { argv: [...repoTs(repo), path.join(repo, 'agent', 'index.ts'), 'desktop'], cwd: repo }),
  socket,
  account: accountFile(home),
});

let main: BrowserWindow | undefined;
let quitting = false;

let leaving = false;
let rung = false;
let kept: string | undefined;
let place: string | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
const rings = new Rings({
  request: () => net.request({ url: `${origin}/api/events`, useSessionCookies: true }),
  ring: () => {
    if (!main) return open(false);
    rung = true;
    wait();
  },
});

function wait() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    if (!main) return;
    wait();
    if (!rings.live) return;
    rung = false;
    main.webContents.send('webchat:leave');
  }, GIVE_UP_MS);
}

function stay() {
  clearTimeout(idle);
  rings.close();
}

function open(shown = true) {
  rung = false;
  const window = (main = new BrowserWindow({
    ...screen.getPrimaryDisplay().workArea,
    show: shown && !port,
    minWidth: 800,
    minHeight: 560,
    ...(process.platform === 'darwin' && { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 16, y: 14 } }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light,
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--webchat-origin=${origin}`],
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  }));
  // -3 is Chromium's ERR_ABORTED: a load the next one replaced.
  window.webContents.on('did-fail-load', (_event, code, _text, _url, mainFrame) => {
    if (!mainFrame || code === -3) return;
    if (window.isVisible()) void window.loadURL(offlinePage(origin));
    else window.destroy();
  });
  window.webContents.on('did-finish-load', () => {
    if (self && mayBridge(window.webContents.mainFrame.origin, origin)) window.webContents.send('webchat:agent', 'self', self);
  });
  window.webContents.on('page-title-updated', (_event, title) => {
    const count = badgeCount(title);
    if (count !== undefined) app.setBadgeCount(count);
  });
  window.on('hide', () => window.webContents.send('webchat:shown', false));
  window.on('show', () => {
    stay();
    window.webContents.send('webchat:shown', true);
  });
  window.webContents.on('will-prevent-unload', () => {
    quitting = false;
    leaving = false;
  });
  window.on('closed', () => {
    main = undefined;
    if (process.platform !== 'darwin' || quitting) return;
    leaving = false;
    rings.open();
    if (rung) open(false);
  });
  window.on('close', (event) => {
    if (process.platform === 'darwin' && !quitting && !leaving) {
      event.preventDefault();
      rings.open();
      wait();
      window.setOpacity(0);
      window.webContents.send('webchat:shown', false);
      setTimeout(() => {
        if (window.isDestroyed()) return;
        window.hide();
        window.setOpacity(1);
      }, 100);
    }
  });
  void window.loadURL(placeFor(place, origin)).catch(() => undefined);
  if (shown) {
    stay();
    if (port) showBehind(window);
    else splash(window);
  } else wait();
}

function showBehind(window: BrowserWindow) {
  window.showInactive();
  // On macOS blur() also orders the window behind every other app's.
  window.blur();
}

function splash(window: BrowserWindow) {
  const view = new WebContentsView();
  const { width, height } = window.getContentBounds();
  view.setBounds({ x: 0, y: 0, width, height });
  view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light);
  window.contentView.addChildView(view);
  void view.webContents.loadURL(splashPage);
  window.webContents.once('did-finish-load', () => {
    void view.webContents.executeJavaScript('leave()').finally(() => {
      if (!window.isDestroyed()) window.contentView.removeChildView(view);
      view.webContents.close();
    });
  });
}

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
  const version = await net
    .fetch(`${releases}/latest/download/latest-mac.yml`)
    .then(async (answer) => feedVersion(await answer.text()) ?? Promise.reject(new Error(`the Mac feed named no version (HTTP ${answer.status})`)))
    .catch(failed);
  if (!version || !laterVersion(version, app.getVersion())) return none(version);
  if (!(await say(`WebChat ${version} is out. You have ${app.getVersion()}.`, ['Update and restart', 'Later']))) return;
  if (!app.getPath('exe').startsWith(installed + path.sep)) return void shell.openExternal(`${releases}/tag/v${version}`);
  execFile('/bin/sh', ['-c', 'curl -fsSL "$1" | sh', 'sh', `${releases}/download/v${version}/install-desktop.sh`], (error, _out, err) => {
    if (!error) {
      app.relaunch();
      return app.quit();
    }
    void say(`WebChat ${version} did not install: ${err.trim().split('\n').at(-1) || error.message}. Run the install line from the README instead.`);
  });
}

async function quit() {
  const options = { type: 'question' as const, message: 'Quit WebChat?', detail: 'Your coding agent stops, and you get no alerts until you open WebChat again.', buttons: ['Quit', 'Cancel'], defaultId: 0, cancelId: 1 };
  const shown = main?.isVisible() ? main : undefined;
  if ((await (shown ? dialog.showMessageBox(shown, options) : dialog.showMessageBox(options))).response === 0) app.quit();
}

Menu.setApplicationMenu(Menu.buildFromTemplate(menu(app.isPackaged, process.platform === 'darwin', () => void checkForUpdates(true), () => void quit())));

const first = app.requestSingleInstanceLock();
if (!first) app.quit();
const show = () => (main ? main.show() : open());
app.on('second-instance', () => {
  if (port && main) return showBehind(main);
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

ipcMain.handle('webchat:pair', async (event, text: unknown) => {
  if (!mayBridge(event.senderFrame?.origin, origin)) throw new Error('Only WebChat’s own page may pair this app’s agent.');
  const code = pairingFor(text, origin);
  if (!code) throw new Error('That is no pairing code from this WebChat.');
  if (!(await agent.pair(code))) return { ok: false, text: 'An agent from the install line already runs on this machine, so this app runs none. To pair that one, run the line above.' };
  return { ok: true, text: 'This app’s agent has the code. Approve it here when it shows.' };
});

ipcMain.handle('webchat:pickFolder', async (event) => {
  if (!mayBridge(event.senderFrame?.origin, origin)) throw new Error('Only WebChat’s own page may open a folder window.');
  const window = BrowserWindow.fromWebContents(event.sender);
  const options = { title: 'Choose a copy of a repository for your WebChat agent', properties: ['openDirectory' as const] };
  const picked = testPick(process.env.WEBCHAT_DESKTOP_PICK, app.isPackaged);
  const { canceled, filePaths } = picked ? { canceled: false, filePaths: [picked] } : await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options));
  const dir = filePaths[0];
  if (canceled || !dir) return { ok: false, text: '' };
  if (/[\r\n]/.test(dir)) return { ok: false, text: 'That folder’s name holds a line break. Rename it, then pick it again.' };
  if (!agent.pick(dir)) return { ok: false, text: 'An agent from the install line runs on this machine, so this app runs none. In New project, pick that agent’s machine.' };
  const folder = dir.startsWith(os.homedir() + path.sep) ? `~${dir.slice(os.homedir().length)}` : dir;
  return { ok: true, text: `Your agent connects ${path.basename(dir)} and says so in its chat.`, folder };
});

ipcMain.on('webchat:start', (event) => {
  const mine = mayBridge(event.senderFrame?.origin, origin);
  event.returnValue = mine ? { shown: BrowserWindow.fromWebContents(event.sender)?.isVisible() ?? true, kept } : {};
  if (mine) kept = undefined;
});

ipcMain.on('webchat:keep', (event, state: unknown) => {
  if (mayBridge(event.senderFrame?.origin, origin)) kept = keeps(state);
  event.returnValue = null;
});

ipcMain.on('webchat:mayGo', (event) => {
  if (event.sender !== main?.webContents || main.isVisible() || rung || !rings.live || !mayBridge(event.senderFrame?.origin, origin)) return;
  place = event.sender.getURL();
  leaving = true;
  // Through close(), never destroy(): the page may still refuse the unload, and it hands over in it.
  main.close();
});

ipcMain.handle('webchat:getKeepAwake', (event) => {
  if (!mayBridge(event.senderFrame?.origin, origin)) throw new Error('Only WebChat’s own page may read this setting.');
  return awake.enabled;
});

ipcMain.handle('webchat:setKeepAwake', (event, on: unknown) => {
  if (!mayBridge(event.senderFrame?.origin, origin)) throw new Error('Only WebChat’s own page may change this setting.');
  if (typeof on !== 'boolean') throw new Error('Keep awake must be on or off.');
  awake.setEnabled(on);
  return awake.enabled;
});

let self: unknown;
const channel = new Channel({
  socket,
  heard: (method, params) => {
    if (method === 'busy') {
      awake.setBusy((params as { busy?: unknown } | undefined)?.busy === true);
      return;
    }
    if (method === 'closed') awake.setBusy(false);
    if (method === 'self') {
      if (!agent.running) return;
      self = params;
    }
    for (const window of BrowserWindow.getAllWindows()) if (mayBridge(window.webContents.mainFrame.origin, origin)) window.webContents.send('webchat:agent', method, params);
  },
});

ipcMain.handle('webchat:deliver', (event, message: unknown) => {
  if (!mayBridge(event.senderFrame?.origin, origin)) throw new Error('Only WebChat’s own page may talk to this machine’s agent.');
  channel.deliver(message);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('will-quit', () => {
  awake.stop();
  rings.close();
  channel.close();
  void agent.stop();
});

// Not a top-level await: the app gets ready only after this module has run (Electron's ESM guide).
if (first) void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, grant, details) => grant(mayUse(permission, details.requestingUrl, origin)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => mayUse(permission, requestingOrigin, origin));
  // An accessory app's window opens over another app's full screen.
  if (quiet) app.setActivationPolicy('regular');
  open();
  await new Promise<void>((resolve) => main!.webContents.once('did-stop-loading', () => resolve()));
  channel.open();
  await agent.start();
  if (app.isPackaged && process.platform === 'darwin') await checkForUpdates(false);
  else if (app.isPackaged) await (await updater()).checkForUpdatesAndNotify().catch((error: unknown) => console.error(error));
});

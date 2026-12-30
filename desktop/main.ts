import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, screen, session, shell, WebContentsView } from 'electron';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { appOrigin, BACKGROUND, badgeCount, debugPort, feedVersion, GIVE_UP_MS, INSTALL, keeps, laterVersion, leaveMount, mayBridge, mayNavigate, mayOpenWindow, mayUse, menu, offlinePage, opensOutside, placeFor } from './policy.ts';
import { Rings } from './rings.ts';
import { splashPage } from './splash.ts';

leaveMount(process.env);
const origin = appOrigin(process.env.WEBCHAT_DESKTOP_URL, app.isPackaged);
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), 'WebChat Dev'));
if (app.isPackaged) for (const name of ['remote-debugging-port', 'remote-debugging-pipe']) app.commandLine.removeSwitch(name);
const port = debugPort(process.env.WEBCHAT_DESKTOP_DEBUG_PORT, app.isPackaged);
if (port) app.commandLine.appendSwitch('remote-debugging-port', port);
// macOS activates a regular app at launch when the app that started it is in front.
const quiet = port && process.platform === 'darwin';
if (quiet) app.setActivationPolicy('accessory');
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
  execFile('/bin/sh', ['-c', INSTALL, 'sh', `${releases}/download/v${version}/install-desktop.sh`], (error, _out, err) => {
    if (!error) {
      app.relaunch();
      return app.quit();
    }
    void say(`WebChat ${version} did not install: ${err.trim().split('\n').at(-1) || error.message}. Run the install line from the README instead.`);
  });
}

async function quit() {
  const options = { type: 'question' as const, message: 'Quit WebChat?', detail: 'You get no alerts until you open WebChat again.', buttons: ['Quit', 'Cancel'], defaultId: 0, cancelId: 1 };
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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('will-quit', () => {
  rings.close();
});

// Not a top-level await: the app gets ready only after this module has run (Electron's ESM guide).
if (first) void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, grant, details) => grant(mayUse(permission, details.requestingUrl, origin)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => mayUse(permission, requestingOrigin, origin));
  // An accessory app's window opens over another app's full screen.
  if (quiet) app.setActivationPolicy('regular');
  open();
  await new Promise<void>((resolve) => main!.webContents.once('did-stop-loading', () => resolve()));
  if (app.isPackaged && process.platform === 'darwin') await checkForUpdates(false);
  else if (app.isPackaged) await (await updater()).checkForUpdatesAndNotify().catch((error: unknown) => console.error(error));
});

// The bridge from the page to the app (R-077), offered only to the page of the built-in origin. The
// main process checks the origin again on every call, and decides. A sandboxed preload is a plain
// script whose `require` loads only Electron, so this file has no import.
const electron = require('electron') as typeof import('electron');

const flag = '--webchat-origin=';
const origin = process.argv.find((arg) => arg.startsWith(flag))?.slice(flag.length);
if (location.origin === origin) {
  // Asked as the page starts, ahead of its code and so of its first check-in: whether the window
  // shows, and what the page before this one left for it (D-234).
  const start = electron.ipcRenderer.sendSync('webchat:start') as { shown?: boolean; kept?: string };
  electron.contextBridge.exposeInMainWorld('webchatDesktop', {
    pair: (text: string) => electron.ipcRenderer.invoke('webchat:pair', text),
    // Add folder (R-082): the app's own folder window.
    pickFolder: () => electron.ipcRenderer.invoke('webchat:pickFolder'),
    // The local channel (R-077): the page's stored messages to the agent, and what the agent says back.
    deliver: (message: unknown) => electron.ipcRenderer.invoke('webchat:deliver', message),
    onAgent: (listener: (method: string, params: unknown) => void) => electron.ipcRenderer.on('webchat:agent', (_event, method: string, params: unknown) => listener(method, params)),
    // Whether the window shows: hidden, the page still reports itself visible and focused (D-179).
    // On macOS the window hides its title bar, so the page draws its own (D-186).
    titleBar: process.platform === 'darwin',
    onShown: (listener: (shown: boolean) => void) => electron.ipcRenderer.on('webchat:shown', (_event, shown: boolean) => listener(shown)),
    shown: start.shown,
    // A closed window gives up its page (R-110): the app asks, the page says when it may go, and as
    // it unloads it leaves its place among the messages for the page the app builds at the next ring.
    kept: start.kept,
    onLeave: (listener: () => void) => electron.ipcRenderer.on('webchat:leave', () => listener()),
    mayGo: () => electron.ipcRenderer.send('webchat:mayGo'),
    // Sent as the page unloads, so it waits for the answer: a message sent and not awaited may never leave.
    keep: (state: string) => void electron.ipcRenderer.sendSync('webchat:keep', state),
  });
}

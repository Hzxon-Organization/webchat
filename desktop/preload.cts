// A sandboxed preload is a plain script whose `require` loads only Electron, so this file has no import.
const electron = require('electron') as typeof import('electron');

const flag = '--webchat-origin=';
const origin = process.argv.find((arg) => arg.startsWith(flag))?.slice(flag.length);
if (location.origin === origin) {
  const start = electron.ipcRenderer.sendSync('webchat:start') as { shown?: boolean; kept?: string };
  electron.contextBridge.exposeInMainWorld('webchatDesktop', {
    pair: (text: string) => electron.ipcRenderer.invoke('webchat:pair', text),
    pickFolder: () => electron.ipcRenderer.invoke('webchat:pickFolder'),
    deliver: (message: unknown) => electron.ipcRenderer.invoke('webchat:deliver', message),
    onAgent: (listener: (method: string, params: unknown) => void) => electron.ipcRenderer.on('webchat:agent', (_event, method: string, params: unknown) => listener(method, params)),
    titleBar: process.platform === 'darwin',
    onShown: (listener: (shown: boolean) => void) => electron.ipcRenderer.on('webchat:shown', (_event, shown: boolean) => listener(shown)),
    shown: start.shown,
    kept: start.kept,
    onLeave: (listener: () => void) => electron.ipcRenderer.on('webchat:leave', () => listener()),
    mayGo: () => electron.ipcRenderer.send('webchat:mayGo'),
    keep: (state: string) => void electron.ipcRenderer.sendSync('webchat:keep', state),
    getKeepAwake: () => electron.ipcRenderer.invoke('webchat:getKeepAwake'),
    setKeepAwake: (on: boolean) => electron.ipcRenderer.invoke('webchat:setKeepAwake', on),
  });
}

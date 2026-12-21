
import { contextBridge, ipcRenderer } from 'electron';
import type { BrowserBridge, BrowserState } from '../shared/browser';

const browser: BrowserBridge = {
  search: (tabId, query, page) => ipcRenderer.invoke('browser:search', tabId, query, page),
  suggest: (tabId, query) => ipcRenderer.invoke('browser:suggest', tabId, query),
  navigate: (address) => ipcRenderer.invoke('browser:command', 'navigate', address),
  reload: () => ipcRenderer.invoke('browser:command', 'reload'),
  command: (...command) => ipcRenderer.invoke('browser:command', ...command),
  state: () => ipcRenderer.invoke('browser:state'),
  subscribe(listener) {
    const receive = (_event: Electron.IpcRendererEvent, state: BrowserState) => listener(state);
    ipcRenderer.on('browser:changed', receive);
    return () => ipcRenderer.removeListener('browser:changed', receive);
  },
  onAddressFocus(listener) {
    const receive = () => listener();
    ipcRenderer.on('browser:focus-address', receive);
    return () => ipcRenderer.removeListener('browser:focus-address', receive);
  },
};
contextBridge.exposeInMainWorld('zovik', browser);

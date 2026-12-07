import { contextBridge, ipcRenderer } from 'electron';
import type { BrowserBridge, BrowserState } from '../shared/browser';

const browser: BrowserBridge = {
  navigate: (address) => ipcRenderer.invoke('browser:navigate', address),
  reload: () => ipcRenderer.invoke('browser:reload'),
  state: () => ipcRenderer.invoke('browser:state'),
  subscribe(listener) {
    const receive = (_event: Electron.IpcRendererEvent, state: BrowserState) => listener(state);
    ipcRenderer.on('browser:changed', receive);
    return () => ipcRenderer.removeListener('browser:changed', receive);
  },
};
contextBridge.exposeInMainWorld('zovik', browser);


const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('moieDesktop', Object.freeze({
  hide: () => ipcRenderer.send('moie:hide'),
  minimize: () => ipcRenderer.send('moie:minimize'),
  toggleMaximize: () => ipcRenderer.send('moie:maximize'),
  showFull: () => ipcRenderer.send('moie:show-full')
}));

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('storage', {
  load: () => ipcRenderer.invoke('load'),
  save: (data) => ipcRenderer.invoke('save', data),
  version: () => ipcRenderer.invoke('version'),
  setTheme: (mode) => ipcRenderer.invoke('set-theme', mode),
  focus: () => ipcRenderer.invoke('focus'),
});

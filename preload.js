const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('storage', {
  load: () => ipcRenderer.invoke('load'),
  save: (data) => ipcRenderer.invoke('save', data),
  version: () => ipcRenderer.invoke('version'),
  setTheme: (mode) => ipcRenderer.invoke('set-theme', mode),
  focus: () => ipcRenderer.invoke('focus'),
  exportFile: (text, defaultName) => ipcRenderer.invoke('export-file', text, defaultName),
  importFile: () => ipcRenderer.invoke('import-file'),
  fetchPage: (url) => ipcRenderer.invoke('fetch-page', url),
  updateStatus: () => ipcRenderer.invoke('update-status'),
  checkForUpdates: () => ipcRenderer.invoke('update-check'),
  installUpdate: () => ipcRenderer.invoke('update-install'),
  onUpdate: (cb) => ipcRenderer.on('update', (_e, status) => cb(status)),
});

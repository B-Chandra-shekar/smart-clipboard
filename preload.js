const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clipboardAPI', {
  getHistory: () => ipcRenderer.invoke('get-history'),
  copyToClipboard: (text) => ipcRenderer.invoke('copy-to-clipboard', text),
  copyAndPaste: (text) => ipcRenderer.invoke('copy-and-paste', text),
  deleteEntry: (id) => ipcRenderer.invoke('delete-entry', id),
  togglePin: (id) => ipcRenderer.invoke('toggle-pin', id),
  clearHistory: () => ipcRenderer.invoke('clear-history'),
  onClipboardUpdate: (callback) => {
    ipcRenderer.on('clipboard-update', (_, data) => callback(data));
  },
  windowMinimize: () => ipcRenderer.invoke('window-minimize'),
  windowClose: () => ipcRenderer.invoke('window-close'),
  appQuit: () => ipcRenderer.invoke('app-quit'),
  getShortcut: () => ipcRenderer.invoke('get-shortcut'),
  openUrl: (url) => ipcRenderer.invoke('open-url', url),
  formatJson: (id) => ipcRenderer.invoke('format-json', id),
  minifyJson: (id) => ipcRenderer.invoke('minify-json', id),
  uppercaseText: (id) => ipcRenderer.invoke('uppercase-text', id),
  lowercaseText: (id) => ipcRenderer.invoke('lowercase-text', id),
  getTheme: () => ipcRenderer.invoke('get-theme'),
  setTheme: (theme) => ipcRenderer.invoke('set-theme', theme),
  queueAdd: (id) => ipcRenderer.invoke('queue-add', id),
  queueRemove: (id) => ipcRenderer.invoke('queue-remove', id),
  queueClear: () => ipcRenderer.invoke('queue-clear'),
  queueGet: () => ipcRenderer.invoke('queue-get'),
  queueStart: () => ipcRenderer.invoke('queue-start'),
  queueStop: () => ipcRenderer.invoke('queue-stop'),
  onQueueUpdate: (callback) => {
    ipcRenderer.on('queue-update', (_, data) => callback(data));
  },
});

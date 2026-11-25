const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('arcade', {
  getInitialData: () => ipcRenderer.sendSync('arcade:initial-data'),
  scan: () => ipcRenderer.invoke('arcade:scan'),
  launch: (title, emulator) => ipcRenderer.invoke('arcade:launch', { title, emulator }),
  getSettings: () => ipcRenderer.invoke('arcade:get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('arcade:save-settings', settings),
  browseExecutable: () => ipcRenderer.invoke('arcade:browse-executable'),
  onPlaytime: (callback) => ipcRenderer.on('arcade:playtime', (_event, update) => callback(update)),
  saveLibrary: (data) => ipcRenderer.send('arcade:save-library', data),
  gameDetails: (title) => ipcRenderer.invoke('arcade:game-details', title),
  showInFolder: (title) => ipcRenderer.invoke('arcade:show-in-folder', title)
});

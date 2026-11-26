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
  showInFolder: (title) => ipcRenderer.invoke('arcade:show-in-folder', title),
  igdbSetKeys: (keys) => ipcRenderer.invoke('arcade:igdb-set-keys', keys),
  igdbFetch: (options) => ipcRenderer.invoke('arcade:igdb-fetch', options),
  igdbCandidates: (query, title) => ipcRenderer.invoke('arcade:igdb-candidates', { query, title }),
  igdbApply: (title, igdbId) => ipcRenderer.invoke('arcade:igdb-apply', { title, igdbId }),
  onIgdbProgress: (callback) => ipcRenderer.on('arcade:igdb-progress', (_event, p) => callback(p)),
  onGameUpdated: (callback) => ipcRenderer.on('arcade:game-updated', (_event, g) => callback(g)),
  openExternal: (url) => ipcRenderer.invoke('arcade:open-external', url),
  sgdbSetKey: (key) => ipcRenderer.invoke('arcade:sgdb-set-key', key),
  sgdbChoices: (title) => ipcRenderer.invoke('arcade:sgdb-choices', title),
  sgdbPick: (title, heroId) => ipcRenderer.invoke('arcade:sgdb-pick', { title, heroId }),
  compatibility: (title, refresh) => ipcRenderer.invoke('arcade:compatibility', { title, refresh })
});

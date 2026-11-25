const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { applyEmulatorPlaytime, gameId } = require('./emulator-playtime.cjs');

const ROM_ROOT = 'E:\\roms';
const defaultSettings = {
  romRoot: ROM_ROOT,
  emulators: {
    '3DS': 'C:\\Program Files\\Azahar\\azahar.exe',
    'GameCube': 'E:\\emulator\\Dolphin-x64\\Dolphin.exe',
    'Wii': 'E:\\emulator\\Dolphin-x64\\Dolphin.exe',
    'Wii U': 'E:\\emulator\\cemu-2.6-windows-x64\\Cemu_2.6\\Cemu.exe',
    'Switch': 'E:\\emulator\\eden\\eden.exe',
    'Switch 2 · Fritchii': 'E:\\emulator\\fritchii\\fritchii.exe',
    'Switch 2 · Lichii': 'E:\\emulator\\litchi\\lichii.exe',
    'RetroArch': 'E:\\emulator\\retroarch\\retroarch.exe',
    'RetroArch core': ''
  }
};
let win;
let dbFile;
let db = { games: [], favorites: [], recent: [], collections: [], settings: defaultSettings };
const running = new Map();

function readDb() {
  try {
    const saved = JSON.parse(fs.readFileSync(dbFile, 'utf8'));
    db = { ...db, ...saved, settings: { ...defaultSettings, ...saved.settings, emulators: { ...defaultSettings.emulators, ...(saved.settings?.emulators || {}) } } };
  } catch {}
}
function writeDb() {
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  fs.writeFileSync(dbFile, JSON.stringify(db, null, 2), 'utf8');
}
function cleanTitle(file) {
  return path.basename(file, path.extname(file))
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/[™®]/g, '')
    .replace(/\s*\+\s*(update|dlc)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}
const supported = {
  '3DS': new Set(['.cci', '.3ds', '.cia']),
  'GameCube': new Set(['.iso', '.ciso', '.gcm', '.rvz', '.gcz']),
  'Wii': new Set(['.iso', '.wbfs', '.rvz', '.gcz']),
  'Switch': new Set(['.xci', '.nsp']),
  'Switch 2': new Set(['.nup']),
  'Wii U': new Set(['.wud', '.wux'])
};
function walk(dir, visit) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || /^(updates? and dlcs?|updates?|dlcs?)$/i.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else visit(full);
  }
}
function scanRoms() {
  const root = db.settings.romRoot || ROM_ROOT;
  const folders = [
    ['3DS', '3DS'], ['GameCube', 'gamecube'], ['Wii', 'wii'],
    ['Switch', 'switch'], ['Switch 2', 'switch 2'], ['Wii U', 'wiiu']
  ];
  const found = [];
  for (const [platform, folder] of folders) {
    const base = path.join(root, folder);
    if (!fs.existsSync(base)) continue;
    if (platform === 'Wii U') {
      let dirs = [];
      try { dirs = fs.readdirSync(base, { withFileTypes: true }).filter(x => x.isDirectory()); } catch {}
      for (const dir of dirs) {
        const gameDir = path.join(base, dir.name);
        const codeDir = path.join(gameDir, 'code');
        let executables = [];
        try { executables = fs.readdirSync(codeDir).filter(f => f.toLowerCase().endsWith('.rpx')); } catch {}
        if (executables.length) found.push({
          title: dir.name.replace(/\s*\[[^\]]*\]/g, '').trim(), platform,
          path: gameDir, hours: 0, cover: ''
        });
      }
      continue;
    }
    walk(base, file => {
      const ext = path.extname(file).toLowerCase();
      if (!supported[platform].has(ext)) return;
      const title = cleanTitle(file);
      if (!title || /^(sxs-|update|dlc)/i.test(title)) return;
      found.push({ title, platform, path: file, hours: 0, cover: '' });
    });
  }
  const oldByPath = new Map(db.games.filter(g => g.path).map(g => [path.resolve(g.path).toLowerCase(), g]));
  const result = found.map(g => {
    const old = oldByPath.get(path.resolve(g.path).toLowerCase());
    return old ? { ...old, title: g.title, platform: g.platform, path: g.path } : g;
  });
  // Preserve manually added games which are not in scanned ROM folders.
  for (const old of db.games) if (!old.path || !found.some(g => g.path && path.resolve(g.path).toLowerCase() === path.resolve(old.path).toLowerCase())) result.push(old);
  db.games = result;
  importEmulatorPlaytime();
  writeDb();
  return result;
}
// Pulls in the playtime each emulator records itself, and adds games played there to Recent.
function importEmulatorPlaytime() {
  try {
    applyEmulatorPlaytime(db.games, { appData: app.getPath('appData'), documents: app.getPath('documents'), emulators: db.settings.emulators });
  } catch (error) { console.error('[emulator-playtime]', error); }
  const cleared = db.recentClearedAt || '';
  const lastPlayed = title => db.games.find(g => g.title === title)?.lastPlayed || '';
  const titles = new Set([...db.recent, ...db.games.filter(g => g.lastPlayed && g.lastPlayed > cleared).map(g => g.title)]);
  db.recent = [...titles].sort((a, b) => lastPlayed(b).localeCompare(lastPlayed(a))).slice(0, 20);
}
function initialData() {
  if (!db.games.length) scanRoms();
  else { importEmulatorPlaytime(); writeDb(); }
  return { games: db.games, favorites: db.favorites, recent: db.recent, collections: db.collections, settings: db.settings };
}
function makeWindow() {
  win = new BrowserWindow({
    width: 1480, height: 940, minWidth: 900, minHeight: 650,
    backgroundColor: '#141414',
    title: 'Arcade Library',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false }
  });
  win.webContents.on('console-message', details => {
    console.log(`[renderer:${details.level}] ${details.message}`);
  });
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[load-failed:${code}] ${description} (${url})`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[renderer-gone] ${details.reason}`);
  });
  win.loadFile(path.join(__dirname, '..', 'index.html'));
}

ipcMain.on('arcade:initial-data', event => { event.returnValue = initialData(); });
ipcMain.handle('arcade:scan', () => scanRoms());
ipcMain.handle('arcade:get-settings', () => db.settings);
ipcMain.handle('arcade:save-settings', (_event, settings) => {
  db.settings = { ...db.settings, ...settings, emulators: { ...db.settings.emulators, ...(settings.emulators || {}) } };
  writeDb();
  return db.settings;
});
// Emulator name for display, from its file name: azahar.exe -> Azahar.
function emulatorName(executable) {
  const name = path.basename(executable || '', path.extname(executable || ''));
  return name ? name[0].toUpperCase() + name.slice(1) : '';
}
function emulatorPaths(game) {
  const emulators = db.settings.emulators || {};
  const keys = game.platform === 'Switch 2' ? ['Switch 2 · Fritchii', 'Switch 2 · Lichii'] : [game.platform];
  return keys.map(k => emulators[k]).filter(Boolean);
}
function emulatorFor(game) {
  return emulatorPaths(game).map(emulatorName).join(' or ');
}
async function pathSize(target) {
  const info = await fs.promises.stat(target);
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const entry of await fs.promises.readdir(target, { withFileTypes: true })) {
    try { total += await pathSize(path.join(target, entry.name)); } catch {}
  }
  return total;
}
// File facts for the game page. Looks the game up by title, so the page can't ask about other files.
ipcMain.handle('arcade:game-details', async (_event, title) => {
  const game = db.games.find(g => g.title === title);
  if (!game) return null;
  const details = { exists: false, size: null, isFolder: false, titleId: null, emulator: emulatorFor(game), emulatorFound: emulatorPaths(game).some(p => fs.existsSync(p)) };
  if (!game.path) return details;
  try {
    const info = await fs.promises.stat(game.path);
    details.exists = true;
    details.isFolder = info.isDirectory();
    details.size = await pathSize(game.path);
    details.titleId = gameId(game);
  } catch {}
  return details;
});
ipcMain.handle('arcade:show-in-folder', (_event, title) => {
  const game = db.games.find(g => g.title === title);
  if (!game?.path || !fs.existsSync(game.path)) return false;
  shell.showItemInFolder(game.path);
  return true;
});
ipcMain.handle('arcade:browse-executable', async () => {
  const result = await dialog.showOpenDialog(win, { title: 'Choose emulator executable', properties: ['openFile'], filters: [{ name: 'Windows applications', extensions: ['exe'] }] });
  return result.canceled ? '' : result.filePaths[0];
});
ipcMain.on('arcade:save-library', (_event, data) => {
  db.favorites = data.favorites || [];
  db.recent = data.recent || [];
  db.collections = data.collections || [];
  if (data.recentClearedAt) db.recentClearedAt = data.recentClearedAt;
  for (const item of data.games || []) {
    const stored = db.games.find(g => (g.path && g.path === item.path) || (!g.path && g.title === item.title));
    if (stored) {
      stored.title = item.title; stored.platform = item.platform; stored.favorite = !!item.favorite;
      stored.cover = item.cover || stored.cover || '';
      for (const key of ['notes', 'runsRating', 'runsNote']) if (key in item) stored[key] = item[key];
      if (item.path) stored.path = item.path;
    } else db.games.push(item);
  }
  writeDb();
});
ipcMain.handle('arcade:launch', async (_event, { title, emulator: choice }) => {
  const game = db.games.find(g => g.title === title);
  if (!game) throw new Error('Game not found in library.');
  if (!game.path || !fs.existsSync(game.path)) throw new Error(`Game file could not be found:\n${game.path || 'No game path saved'}`);
  let key = game.platform;
  if (game.platform === 'Switch 2') key = choice === 'Lichii' ? 'Switch 2 · Lichii' : 'Switch 2 · Fritchii';
  const executable = db.settings.emulators[key];
  if (!executable || !fs.existsSync(executable)) throw new Error(`Set a valid ${key} executable in Settings first.`);
  let args = [game.path];
  if (game.platform === 'Wii U') args = ['-g', game.path];
  if (game.platform === 'RetroArch') {
    const core = db.settings.emulators['RetroArch core'];
    if (!core || !fs.existsSync(core)) throw new Error('Choose a RetroArch core DLL in Settings before launching this game.');
    args = ['-L', core, game.path];
  }
  const child = spawn(executable, args, { cwd: path.dirname(executable), windowsHide: false, detached: false, stdio: 'ignore' });
  // Mark the game as played now, so Recent stays right even if Arcade closes before the emulator.
  game.lastPlayed = new Date().toISOString();
  db.recent = [game.title, ...db.recent.filter(t => t !== game.title)].slice(0, 20);
  writeDb();
  const session = { game, startedAt: Date.now(), child };
  running.set(child.pid, session);
  child.once('error', error => {
    running.delete(child.pid);
    if (win && !win.isDestroyed()) dialog.showErrorBox('Could not launch emulator', error.message);
  });
  child.once('exit', () => {
    running.delete(child.pid);
    const elapsed = Math.max(0, Math.floor((Date.now() - session.startedAt) / 1000));
    game.playSeconds = (game.playSeconds || 0) + elapsed;
    game.hours = Number((game.playSeconds / 3600).toFixed(2));
    game.lastPlayed = new Date().toISOString();
    game.sessions = [...(game.sessions || []), { start: new Date(session.startedAt).toISOString(), seconds: elapsed, emulator: emulatorName(executable) }].slice(-100);
    db.recent = [game.title, ...db.recent.filter(t => t !== game.title)].slice(0, 20);
    importEmulatorPlaytime();
    writeDb();
    if (win && !win.isDestroyed()) win.webContents.send('arcade:playtime', { title: game.title, hours: game.hours, seconds: game.playSeconds, emulatorSeconds: game.emulatorSeconds || 0, lastPlayed: game.lastPlayed, sessions: game.sessions, recent: db.recent });
    if (BrowserWindow.getAllWindows().length === 0 && running.size === 0) app.quit();
  });
  return { started: true, pid: child.pid, emulator: key };
});

app.whenReady().then(() => {
  dbFile = path.join(app.getPath('userData'), 'library.json');
  readDb();
  makeWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) makeWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && running.size === 0) app.quit(); });

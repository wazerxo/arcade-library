const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { applyEmulatorPlaytime, gameId } = require('./emulator-playtime.cjs');
const { createIgdb } = require('./igdb.cjs');
const { createSteamGridDb } = require('./steamgriddb.cjs');
const { createCompatibility } = require('./compatibility.cjs');
const { searchTitle } = require('./igdb.cjs');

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
  return { games: db.games, favorites: db.favorites, recent: db.recent, collections: db.collections, settings: db.settings, igdb: igdbStatus() };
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
  win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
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

// ---------- IGDB game info ----------
// The Client Secret is encrypted with Windows' own protection (safeStorage) and never sent to the page.
function igdbKeys() {
  const saved = db.igdb || {};
  let clientSecret = '';
  try {
    if (saved.secretEncrypted && safeStorage.isEncryptionAvailable()) clientSecret = safeStorage.decryptString(Buffer.from(saved.secretEncrypted, 'base64'));
    else clientSecret = saved.secretPlain || '';
  } catch {}
  return { clientId: saved.clientId || '', clientSecret };
}
function igdbStatus() {
  const saved = db.igdb || {};
  return { clientId: saved.clientId || '', hasSecret: !!(saved.secretEncrypted || saved.secretPlain), hasSgdbKey: !!(db.sgdb?.keyEncrypted || db.sgdb?.keyPlain) };
}
// The SteamGridDB API key is stored the same way as the IGDB secret.
function sgdbKey() {
  const saved = db.sgdb || {};
  try {
    if (saved.keyEncrypted && safeStorage.isEncryptionAvailable()) return safeStorage.decryptString(Buffer.from(saved.keyEncrypted, 'base64'));
  } catch { return ''; }
  return saved.keyPlain || '';
}
let igdb = null, sgdb = null, igdbBusy = false;
const gameUpdate = g => ({ title: g.title, cover: g.cover || '', hero: g.hero || '', heroSource: g.heroSource || '', heroPinned: !!g.heroPinned, screenshots: g.screenshots || [], info: g.info || null });
ipcMain.handle('arcade:igdb-set-keys', async (_event, { clientId, clientSecret }) => {
  const saved = db.igdb || {};
  db.igdb = { ...saved, clientId: String(clientId || '').trim() };
  if (clientSecret) {
    delete db.igdb.secretEncrypted; delete db.igdb.secretPlain;
    if (safeStorage.isEncryptionAvailable()) db.igdb.secretEncrypted = safeStorage.encryptString(String(clientSecret).trim()).toString('base64');
    else db.igdb.secretPlain = String(clientSecret).trim();
  }
  writeDb();
  try { await igdb.test(); return { ok: true, ...igdbStatus() }; }
  catch (error) { return { ok: false, error: error.message, ...igdbStatus() }; }
});
ipcMain.handle('arcade:sgdb-set-key', async (_event, key) => {
  const value = String(key || '').trim();
  db.sgdb = {};
  if (value) {
    if (safeStorage.isEncryptionAvailable()) db.sgdb.keyEncrypted = safeStorage.encryptString(value).toString('base64');
    else db.sgdb.keyPlain = value;
  }
  writeDb();
  if (!value) return { ok: true, ...igdbStatus() };
  try { await sgdb.test(); return { ok: true, ...igdbStatus() }; }
  catch (error) { return { ok: false, error: error.message, ...igdbStatus() }; }
});
// Game info from IGDB first, then banners from SteamGridDB, for whichever keys are set.
ipcMain.handle('arcade:igdb-fetch', async (_event, { onlyMissing = true } = {}) => {
  if (igdbBusy) throw new Error('Game info is already being fetched.');
  const status = igdbStatus();
  if (!(status.clientId && status.hasSecret) && !status.hasSgdbKey) throw new Error('Add your IGDB keys or SteamGridDB key in Settings first.');
  igdbBusy = true;
  let saved = 0;
  const hooks = {
    onlyMissing,
    onProgress: p => win?.webContents.send('arcade:igdb-progress', p),
    onSaved: g => { win?.webContents.send('arcade:game-updated', gameUpdate(g)); if (++saved % 5 === 0) writeDb(); }
  };
  try {
    const result = { matched: 0, notFound: [], failed: [], banners: 0, noBanner: [], igdb: false, sgdb: false };
    if (status.clientId && status.hasSecret) Object.assign(result, await igdb.fetchAll(db.games, hooks), { igdb: true });
    if (status.hasSgdbKey) {
      const banners = await sgdb.fetchAll(db.games, hooks);
      Object.assign(result, { banners: banners.banners, noBanner: banners.noBanner, failed: [...result.failed, ...banners.failed], sgdb: true });
    }
    return result;
  } finally { igdbBusy = false; writeDb(); }
});
// How well a game runs, from the emulator's public compatibility list. Saved per game and rechecked weekly.
let compat = null;
// Bump when the sources change, so results saved by an older version are looked up again.
const COMPAT_VERSION = 4;
ipcMain.handle('arcade:compatibility', async (_event, { title, refresh = false }) => {
  const game = db.games.find(g => g.title === title);
  if (!game) return null;
  const fresh = game.compat?.v === COMPAT_VERSION && Date.now() - new Date(game.compat.checkedAt).getTime() < 7 * 24 * 60 * 60 * 1000;
  if (fresh && !refresh) return game.compat;
  try {
    const result = await compat.lookup(game.platform, { gameId: gameId(game), name: game.info?.name || searchTitle(game.title), sgdbId: game.sgdbId });
    game.compat = { ...(result || { none: true }), v: COMPAT_VERSION, checkedAt: new Date().toISOString() };
    writeDb();
    return game.compat;
  } catch (error) {
    // Offline or the site is down: keep showing the last result we had.
    if (game.compat) return { ...game.compat, stale: true };
    throw error;
  }
});
ipcMain.handle('arcade:sgdb-choices', async (_event, title) => {
  const game = db.games.find(g => g.title === title);
  if (!game) throw new Error('Game not found in library.');
  const choices = await sgdb.choices(game);
  writeDb();
  return choices;
});
ipcMain.handle('arcade:sgdb-pick', async (_event, { title, heroId }) => {
  const game = db.games.find(g => g.title === title);
  if (!game) throw new Error('Game not found in library.');
  if (heroId === 'none') { game.hero = ''; game.heroSource = ''; game.heroPinned = true; }
  else await sgdb.pick(game, heroId);
  writeDb();
  return gameUpdate(game);
});
ipcMain.handle('arcade:igdb-candidates', async (_event, { query, title }) => {
  const game = db.games.find(g => g.title === title);
  return igdb.candidates(String(query || title || ''), game?.platform);
});
ipcMain.handle('arcade:igdb-apply', async (_event, { title, igdbId }) => {
  const game = db.games.find(g => g.title === title);
  if (!game) throw new Error('Game not found in library.');
  await igdb.applyId(game, igdbId);
  writeDb();
  return gameUpdate(game);
});
// Opens only the IGDB and Twitch pages the app links to.
ipcMain.handle('arcade:open-external', (_event, url) => {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && ['dev.twitch.tv', 'www.igdb.com', 'igdb.com', 'api-docs.igdb.com', 'www.steamgriddb.com', 'steamgriddb.com', 'wiki.dolphin-emu.org', 'wiki.cemu.info', 'lichii.zortos.me'].includes(u.hostname)) { shell.openExternal(u.href); return true; }
  } catch {}
  return false;
});

app.whenReady().then(() => {
  dbFile = path.join(app.getPath('userData'), 'library.json');
  igdb = createIgdb({ getKeys: igdbKeys, mediaDir: path.join(app.getPath('userData'), 'media') });
  sgdb = createSteamGridDb({ getKey: sgdbKey, mediaDir: path.join(app.getPath('userData'), 'media') });
  compat = createCompatibility({ cacheDir: path.join(app.getPath('userData'), 'cache') });
  readDb();
  makeWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) makeWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && running.size === 0) app.quit(); });

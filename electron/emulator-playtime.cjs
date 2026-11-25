// Reads the playtime that each emulator records on its own, so games played
// outside Arcade still show their hours. Every reader is read-only and returns
// a Map of game ID -> { seconds, lastPlayed } (lastPlayed is an ISO string or null).
const fs = require('node:fs');
const path = require('node:path');

function readBytes(file, offset, length) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(length);
    return fs.readSync(fd, buf, 0, length, offset) === length ? buf : null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
const hex64 = buf => buf ? buf.readBigUInt64LE(0).toString(16).toUpperCase().padStart(16, '0') : null;
const ascii6 = buf => {
  const id = buf ? buf.toString('latin1') : '';
  return /^[A-Z0-9]{6}$/.test(id) ? id : null;
};

// ---------- Game IDs from the ROM files ----------
// 3DS: title ID in the NCSD header. Switch 2 (.nup): title ID at 0xB0.
// GameCube/Wii: 6-character disc ID at the start of the disc image.
// Switch and Wii U: the title ID written in the file or folder name.
function gameId(game) {
  if (!game.path) return null;
  const ext = path.extname(game.path).toLowerCase();
  const fromName = (path.basename(game.path).match(/\[([0-9a-f]{16})\]/i) || [])[1];
  switch (game.platform) {
    case '3DS': return ['.cci', '.3ds'].includes(ext) ? hex64(readBytes(game.path, 0x108, 8)) : null;
    case 'Switch 2': return (ext === '.nup' && hex64(readBytes(game.path, 0xB0, 8))) || fromName?.toUpperCase() || null;
    case 'Switch': return fromName?.toUpperCase() || null;
    case 'Wii U': return fromName?.toUpperCase() || null;
    case 'GameCube':
    case 'Wii': {
      const offset = { '.ciso': 0x8000, '.rvz': 0x58, '.wia': 0x58, '.wbfs': 0x200, '.iso': 0, '.gcm': 0 }[ext];
      return offset === undefined ? null : ascii6(readBytes(game.path, offset, 6));
    }
    default: return null;
  }
}

// ---------- Emulator record readers ----------
// Azahar and the Eden family (Eden, Fritchii, Lichii): pairs of u64 title ID + u64 seconds.
function readIdSecondPairs(file) {
  const out = new Map();
  let buf;
  try { buf = fs.readFileSync(file); } catch { return out; }
  for (let i = 0; i + 16 <= buf.length; i += 16) {
    const id = buf.readBigUInt64LE(i).toString(16).toUpperCase().padStart(16, '0');
    out.set(id, { seconds: Number(buf.readBigUInt64LE(i + 8)), lastPlayed: null });
  }
  return out;
}
// Eden family: cache/launched.json holds the last launch time of each title.
function addLaunchTimes(records, file) {
  let launched;
  try { launched = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
  for (const [id, info] of Object.entries(launched || {})) {
    const record = records.get(id.toUpperCase());
    if (record && Number(info?.timestamp) > 0) record.lastPlayed = new Date(info.timestamp * 1000).toISOString();
  }
}
// Dolphin: Config/TimePlayed.ini, one "GAMEID = 0x<milliseconds>" line per game.
function readDolphin(file) {
  const out = new Map();
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return out; }
  for (const [, id, value] of text.matchAll(/^\s*([A-Z0-9]{6})\s*=\s*(0x[0-9a-f]+|\d+)\s*$/gim)) {
    out.set(id.toUpperCase(), { seconds: Number(BigInt(value)) / 1000, lastPlayed: null });
  }
  return out;
}
// Cemu: the emulated Wii U's play statistics (PlayStats.dat). A u32 entry count, then
// 20-byte big-endian entries: title ID, minutes played, launch count, first and last
// launch day (days since 2000-01-01), padding.
function readCemu(file) {
  const out = new Map();
  let buf;
  try { buf = fs.readFileSync(file); } catch { return out; }
  if (buf.length < 4) return out;
  const count = Math.min(buf.readUInt32BE(0), Math.floor((buf.length - 4) / 20));
  for (let i = 0; i < count; i++) {
    const at = 4 + i * 20;
    const id = (buf.readUInt32BE(at).toString(16).padStart(8, '0') + buf.readUInt32BE(at + 4).toString(16).padStart(8, '0')).toUpperCase();
    const lastDay = buf.readUInt16BE(at + 16);
    out.set(id, {
      seconds: buf.readUInt32BE(at + 8) * 60,
      lastPlayed: lastDay ? new Date(Date.UTC(2000, 0, 1) + lastDay * 86400000).toISOString() : null
    });
  }
  return out;
}

// ---------- Where each emulator keeps its data ----------
// Portable folders next to the emulator first, then the usual per-user folders.
function existingDirs(candidates) {
  const seen = new Set();
  return candidates.filter(Boolean).map(d => path.resolve(d)).filter(d => {
    const key = d.toLowerCase();
    if (seen.has(key) || !fs.existsSync(d)) return false;
    seen.add(key);
    return true;
  });
}
function cemuMlcDirs(dirs) {
  const result = [];
  for (const dir of dirs) {
    try {
      const custom = (fs.readFileSync(path.join(dir, 'settings.xml'), 'utf8').match(/<mlc_path>([^<]+)<\/mlc_path>/) || [])[1];
      if (custom) result.push(custom.trim());
    } catch {}
    result.push(path.join(dir, 'mlc01'));
  }
  return result;
}

// Returns { platform -> Map(id -> { seconds, lastPlayed }) }. When several emulators
// know the same game, the largest playtime wins: Fritchii and Lichii start from a copy
// of Eden's data, so adding them up would count the copied hours twice.
function collectEmulatorPlaytime({ appData, documents, emulators = {} }) {
  const exeDir = key => emulators[key] ? path.dirname(emulators[key]) : null;
  const sources = [];

  for (const dir of existingDirs([exeDir('3DS') && path.join(exeDir('3DS'), 'user'), ...['Azahar', 'Lime3DS', 'Citra'].map(n => path.join(appData, n))])) {
    sources.push({ platforms: ['3DS'], records: readIdSecondPairs(path.join(dir, 'sysdata', 'play_time.bin')) });
  }
  const dolphinExe = exeDir('GameCube') || exeDir('Wii');
  for (const dir of existingDirs([dolphinExe && path.join(dolphinExe, 'User'), path.join(appData, 'Dolphin Emulator'), documents && path.join(documents, 'Dolphin Emulator')])) {
    sources.push({ platforms: ['GameCube', 'Wii'], records: readDolphin(path.join(dir, 'Config', 'TimePlayed.ini')) });
  }
  const cemuDirs = existingDirs([exeDir('Wii U'), exeDir('Wii U') && path.join(exeDir('Wii U'), 'portable'), path.join(appData, 'Cemu')]);
  for (const mlc of existingDirs(cemuMlcDirs(cemuDirs))) {
    sources.push({ platforms: ['Wii U'], records: readCemu(path.join(mlc, 'usr', 'save', 'system', 'pdm', '80000001', 'PlayStats.dat')) });
  }
  const switchExes = ['Switch', 'Switch 2 · Fritchii', 'Switch 2 · Lichii'].map(exeDir);
  const switchNames = ['eden', 'fritchii', 'lichii', 'yuzu', 'sudachi', 'citron'];
  for (const dir of existingDirs([...switchExes.map(d => d && path.join(d, 'user')), ...switchNames.map(n => path.join(appData, n))])) {
    const records = new Map();
    let files = [];
    try { files = fs.readdirSync(path.join(dir, 'play_time')).filter(f => f.toLowerCase().endsWith('.bin')); } catch {}
    for (const f of files) {
      // Separate .bin files are separate user profiles, so their time adds up.
      for (const [id, r] of readIdSecondPairs(path.join(dir, 'play_time', f))) {
        records.set(id, { seconds: (records.get(id)?.seconds || 0) + r.seconds, lastPlayed: null });
      }
    }
    addLaunchTimes(records, path.join(dir, 'cache', 'launched.json'));
    sources.push({ platforms: ['Switch', 'Switch 2'], records });
  }

  const byPlatform = {};
  for (const { platforms, records } of sources) {
    for (const platform of platforms) {
      const merged = byPlatform[platform] ||= new Map();
      for (const [id, r] of records) {
        const old = merged.get(id);
        merged.set(id, {
          seconds: Math.max(old?.seconds || 0, r.seconds),
          lastPlayed: [old?.lastPlayed, r.lastPlayed].filter(Boolean).sort().pop() || null
        });
      }
    }
  }
  return byPlatform;
}

// Writes emulatorSeconds (and a newer lastPlayed) onto each game. Returns true if anything changed.
function applyEmulatorPlaytime(games, options) {
  const byPlatform = collectEmulatorPlaytime(options);
  let changed = false;
  for (const game of games) {
    const id = gameId(game);
    const record = id ? byPlatform[game.platform]?.get(id) : null;
    const seconds = record ? Math.round(record.seconds) : 0;
    if ((game.emulatorSeconds || 0) !== seconds) { game.emulatorSeconds = seconds; changed = true; }
    if (record?.lastPlayed && (!game.lastPlayed || record.lastPlayed > game.lastPlayed)) { game.lastPlayed = record.lastPlayed; changed = true; }
  }
  return changed;
}

module.exports = { applyEmulatorPlaytime, gameId };

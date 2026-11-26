// Fetches wide "hero" banners from SteamGridDB (https://www.steamgriddb.com/api/v2) and saves them locally.
// Uses the user's own API key, sent as a Bearer token.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { searchTitle, similarity } = require('./igdb.cjs');

const API = 'https://www.steamgriddb.com/api/v2';
// Banner sizes made for a launcher header (about 3:1); 1920x620 first, as it is the lightest.
const HERO_SIZES = ['1920x620', '3840x1240', '1600x650'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function createSteamGridDb({ getKey, mediaDir, fetchImpl = fetch }) {
  let lastRequest = 0;

  async function request(route, attempt = 0) {
    const key = getKey();
    if (!key) throw new Error('Add your SteamGridDB API key in Settings first.');
    const wait = lastRequest + 150 - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    const res = await fetchImpl(`${API}${route}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
    if (res.status === 401) throw new Error('SteamGridDB rejected the API key. Check it in Settings.');
    if (res.status === 404) return { success: false, data: [] };
    if (res.status === 429 && attempt < 4) { await sleep(1000 * (attempt + 1)); return request(route, attempt + 1); }
    if (!res.ok) throw new Error(`SteamGridDB request failed (error ${res.status}).`);
    return res.json();
  }

  // Finds the SteamGridDB entry for a game, by its IGDB name when known.
  async function findGame(game) {
    if (game.sgdbId) return game.sgdbId;
    const name = game.info?.name || searchTitle(game.title);
    const { data = [] } = await request(`/search/autocomplete/${encodeURIComponent(name)}`);
    const year = game.info?.released ? Number(game.info.released.slice(0, 4)) : null;
    let best = null;
    for (const entry of data) {
      const entryYear = entry.release_date ? new Date(entry.release_date * 1000).getUTCFullYear() : null;
      const score = similarity(name, entry.name) + (year && entryYear === year ? 0.1 : 0);
      if (!best || score > best.score) best = { entry, score };
    }
    return best && best.score >= 0.6 ? best.entry.id : null;
  }

  async function heroes(sgdbId) {
    const { data = [] } = await request(`/heroes/game/${Number(sgdbId)}?dimensions=${HERO_SIZES.join(',')}&types=static&nsfw=false&humor=false`);
    const sizeRank = h => { const i = HERO_SIZES.indexOf(`${h.width}x${h.height}`); return i < 0 ? HERO_SIZES.length : i; };
    return [...data].sort((a, b) => (b.score || 0) - (a.score || 0) || sizeRank(a) - sizeRank(b));
  }

  async function saveHero(game, hero) {
    const res = await fetchImpl(hero.url);
    if (!res.ok) throw new Error(`Banner download failed (error ${res.status}).`);
    const ext = (path.extname(new URL(hero.url).pathname) || '.png').toLowerCase();
    const dir = path.join(mediaDir, 'banners');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${game.sgdbId}-${hero.id}${ext}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    // Remove the game's previous banner file, if it was ours.
    if (game.heroSource === 'SteamGridDB' && game.hero) {
      try {
        const oldFile = path.resolve(fileURLToPath(game.hero));
        if (path.dirname(oldFile) === path.resolve(dir) && oldFile !== path.resolve(file)) fs.rmSync(oldFile, { force: true });
      } catch {}
    }
    game.hero = pathToFileURL(file).href;
    game.heroSource = 'SteamGridDB';
    game.heroId = hero.id;
    return game;
  }

  return {
    async test() { await request('/search/autocomplete/zelda'); return true; },
    // Gives each game the best-rated banner. Games with no banner fall back to a blurred cover.
    // Banners the user picked by hand are kept.
    async fetchAll(games, { onlyMissing = true, onProgress = () => {}, onSaved = () => {} } = {}) {
      const todo = games.filter(g => !g.heroPinned && (!onlyMissing || g.heroSource !== 'SteamGridDB'));
      const result = { banners: 0, noBanner: [], failed: [] };
      for (const [i, game] of todo.entries()) {
        onProgress({ done: i, total: todo.length, title: game.title, phase: 'banners' });
        try {
          game.sgdbId = await findGame(game);
          const best = game.sgdbId ? (await heroes(game.sgdbId))[0] : null;
          if (best) { await saveHero(game, best); result.banners++; }
          else {
            result.noBanner.push(game.title);
            if (game.heroSource !== 'SteamGridDB') { game.hero = ''; game.heroSource = ''; }
          }
          onSaved(game);
        } catch (error) {
          if (/API key/i.test(error.message)) throw error;
          result.failed.push(`${game.title}: ${error.message}`);
        }
      }
      onProgress({ done: todo.length, total: todo.length, title: '', phase: 'banners' });
      return result;
    },
    // Banner choices for the picker, with small thumbnails.
    async choices(game) {
      game.sgdbId = await findGame(game);
      if (!game.sgdbId) return [];
      return (await heroes(game.sgdbId)).map(h => ({ id: h.id, thumb: h.thumb, url: h.url, width: h.width, height: h.height, current: h.id === game.heroId }));
    },
    async pick(game, heroId) {
      const hero = (await this.choices(game)).find(h => h.id === Number(heroId));
      if (!hero) throw new Error('That banner is no longer available.');
      await saveHero(game, hero);
      game.heroPinned = true;
      return game;
    }
  };
}

module.exports = { createSteamGridDb };

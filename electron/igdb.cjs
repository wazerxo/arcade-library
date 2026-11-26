// Fetches game art and details from IGDB (https://api-docs.igdb.com) and saves the images locally.
// Sign-in uses the user's own Twitch app keys (Client ID + Client Secret).
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const API = 'https://api.igdb.com/v4';
const IMAGE = (size, id) => `https://images.igdb.com/igdb/image/upload/t_${size}/${id}.jpg`;
// IGDB platform slugs for the consoles Arcade scans.
const PLATFORM_SLUGS = { '3DS': '3ds', 'Wii': 'wii', 'Wii U': 'wiiu', 'GameCube': 'ngc', 'Switch': 'switch', 'Switch 2': 'switch-2' };
const GAME_FIELDS = 'name,summary,first_release_date,genres.name,involved_companies.company.name,involved_companies.developer,involved_companies.publisher,total_rating,cover.image_id,screenshots.image_id,platforms,url';
const MAX_SCREENSHOTS = 6;

// "Legend of Zelda, The - A Link Between Worlds" -> "The Legend of Zelda: A Link Between Worlds"
function searchTitle(title) {
  return title
    .replace(/^(.+?), (The|A|An)\b/i, '$2 $1')
    .replace(/\s+-\s+/g, ': ')
    .replace(/[™®©]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
function norm(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}
// 1 for the same words, 0 for nothing in common.
function similarity(a, b) {
  const x = new Set(norm(a).split(' ').filter(Boolean)), y = new Set(norm(b).split(' ').filter(Boolean));
  if (!x.size || !y.size) return 0;
  if (norm(a) === norm(b)) return 1;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared++;
  return shared / new Set([...x, ...y]).size;
}
const quote = text => `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function createIgdb({ getKeys, mediaDir, fetchImpl = fetch }) {
  let token = null, tokenExpires = 0, tokenFor = '', platformIds = null, lastRequest = 0;

  async function authenticate() {
    const { clientId, clientSecret } = getKeys();
    if (!clientId || !clientSecret) throw new Error('Add your IGDB Client ID and Client Secret in Settings first.');
    if (token && tokenFor === clientId && Date.now() < tokenExpires) return { clientId, token };
    const url = `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}&grant_type=client_credentials`;
    const res = await fetchImpl(url, { method: 'POST' });
    if (!res.ok) throw new Error(res.status === 400 || res.status === 403 ? 'Twitch rejected the Client ID or Client Secret. Check them in Settings.' : `Could not sign in to Twitch (error ${res.status}).`);
    const data = await res.json();
    token = data.access_token; tokenFor = clientId;
    tokenExpires = Date.now() + Math.max(0, (Number(data.expires_in) || 0) - 300) * 1000;
    return { clientId, token };
  }

  // One request at a time, at most 4 per second, retrying when IGDB says to slow down.
  async function query(endpoint, body, attempt = 0) {
    const auth = await authenticate();
    const wait = lastRequest + 260 - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    const res = await fetchImpl(`${API}/${endpoint}`, {
      method: 'POST',
      headers: { 'Client-ID': auth.clientId, Authorization: `Bearer ${auth.token}`, Accept: 'application/json' },
      body
    });
    if (res.status === 429 && attempt < 4) { await sleep(1000 * (attempt + 1)); return query(endpoint, body, attempt + 1); }
    if (res.status === 401 && attempt < 1) { token = null; return query(endpoint, body, attempt + 1); }
    if (!res.ok) throw new Error(`IGDB request failed (error ${res.status}).`);
    return res.json();
  }

  async function platformId(platform) {
    if (!platformIds) {
      const rows = await query('platforms', `fields id,slug; where slug = (${Object.values(PLATFORM_SLUGS).map(quote).join(',')}); limit 50;`);
      platformIds = Object.fromEntries(rows.map(r => [r.slug, r.id]));
    }
    return platformIds[PLATFORM_SLUGS[platform]] || null;
  }

  async function search(text, platform, limit = 10) {
    const pid = platform ? await platformId(platform) : null;
    const base = `search ${quote(text)}; fields ${GAME_FIELDS}; limit ${limit};`;
    let rows = pid ? await query('games', `${base} where platforms = (${pid});`) : [];
    // Some games are listed under another console (for example a Switch 2 edition), so widen the search.
    if (!rows.length) rows = await query('games', base);
    return rows.map(row => ({ ...row, onPlatform: !!(pid && row.platforms?.includes(pid)) }));
  }

  function bestMatch(title, rows) {
    let best = null;
    for (const row of rows) {
      const score = similarity(searchTitle(title), row.name) + (row.onPlatform ? 0.15 : 0);
      if (!best || score > best.score) best = { row, score };
    }
    // Ask for a fairly close name, so a wrong game isn't attached silently.
    return best && best.score >= 0.6 ? best.row : null;
  }

  async function download(url, file) {
    const res = await fetchImpl(url);
    if (!res.ok) throw new Error(`Image download failed (error ${res.status}).`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    return pathToFileURL(file).href;
  }

  // Saves the IGDB entry's images and details onto the game.
  async function apply(game, row) {
    const dir = path.join(mediaDir, String(row.id));
    const companies = row.involved_companies || [];
    const company = role => companies.filter(c => c[role]).map(c => c.company?.name).filter(Boolean).join(', ');
    game.cover = row.cover?.image_id ? await download(IMAGE('cover_big_2x', row.cover.image_id), path.join(dir, 'cover.jpg')) : (game.cover || '');
    // Banners come from SteamGridDB. IGDB's artwork is a mix of logos and screenshots, so drop any banner it supplied before.
    if (game.heroSource !== 'SteamGridDB') { game.hero = ''; game.heroSource = ''; }
    try { fs.rmSync(path.join(dir, 'hero.jpg'), { force: true }); } catch {}
    game.screenshots = [];
    for (const [i, shot] of (row.screenshots || []).slice(0, MAX_SCREENSHOTS).entries()) {
      game.screenshots.push(await download(IMAGE('screenshot_big', shot.image_id), path.join(dir, `screenshot-${i + 1}.jpg`)));
    }
    game.info = {
      source: 'IGDB', igdbId: row.id, name: row.name, url: row.url || '',
      summary: row.summary || '',
      released: row.first_release_date ? new Date(row.first_release_date * 1000).toISOString().slice(0, 10) : '',
      genres: (row.genres || []).map(g => g.name).filter(Boolean),
      developer: company('developer'), publisher: company('publisher'),
      rating: row.total_rating ? Math.round(row.total_rating) : null,
      fetchedAt: new Date().toISOString()
    };
    return game;
  }

  return {
    // Signs in once, to check the keys.
    async test() { token = null; await authenticate(); await platformId('Switch'); return true; },
    // Finds and saves info for each game. onlyMissing skips games that already have info.
    async fetchAll(games, { onlyMissing = true, onProgress = () => {}, onSaved = () => {} } = {}) {
      const todo = games.filter(g => !onlyMissing || !g.info?.igdbId);
      const result = { matched: 0, notFound: [], failed: [] };
      for (const [i, game] of todo.entries()) {
        onProgress({ done: i, total: todo.length, title: game.title });
        try {
          const row = bestMatch(game.title, await search(searchTitle(game.title), game.platform));
          if (row) { await apply(game, row); result.matched++; onSaved(game); }
          else result.notFound.push(game.title);
        } catch (error) {
          if (/Client ID|Client Secret|sign in/i.test(error.message)) throw error;
          result.failed.push(`${game.title}: ${error.message}`);
        }
      }
      onProgress({ done: todo.length, total: todo.length, title: '' });
      return result;
    },
    // Candidates for fixing a match by hand, with small remote thumbnails.
    async candidates(text, platform) {
      const rows = await search(text, platform, 12);
      return rows.map(r => ({
        id: r.id, name: r.name, onPlatform: r.onPlatform,
        year: r.first_release_date ? new Date(r.first_release_date * 1000).getUTCFullYear() : null,
        thumb: r.cover?.image_id ? IMAGE('cover_small_2x', r.cover.image_id) : ''
      }));
    },
    async applyId(game, igdbId) {
      const [row] = await query('games', `fields ${GAME_FIELDS}; where id = ${Number(igdbId)};`);
      if (!row) throw new Error('That IGDB game could not be found.');
      return apply(game, row);
    }
  };
}

module.exports = { createIgdb, searchTitle, similarity };

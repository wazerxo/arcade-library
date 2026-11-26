// Looks up how well a game runs, from each emulator project's public compatibility data:
//   3DS      -> Azahar's compatibility list (by title ID)
//   GameCube -> Dolphin wiki (by disc ID): star rating, known problems, latest test report
//   Wii      -> same as GameCube
//   Wii U    -> Cemu wiki (by game name): rating
//   Switch 2 -> Lichii's community reports (by SteamGridDB ID): result, report count, latest report
// Switch (Eden) has no public list, so it returns null.
const fs = require('node:fs');
const path = require('node:path');
const { similarity } = require('./igdb.cjs');

const USER_AGENT = 'ArcadeLibrary/0.1 (personal game launcher)';
const AZAHAR_LIST = 'https://raw.githubusercontent.com/azahar-emu/compatibility-list/master/compatibility_list.json';
const AZAHAR = { 0: ['Perfect', 'great'], 1: ['Great', 'great'], 2: ['Okay', 'okay'], 3: ['Bad', 'bad'], 4: ['Intro / menu only', 'bad'], 5: ["Won't boot", 'broken'], 99: ['Not tested yet', 'unknown'] };
const DOLPHIN = { 5: ['Perfect', 'great'], 4: ['Playable', 'great'], 3: ['Runs, with problems', 'okay'], 2: ['Starts, then breaks', 'bad'], 1: ['Broken', 'broken'] };
const CEMU = { perfect: 'great', playable: 'great', runs: 'okay', loads: 'bad', unplayable: 'broken' };
// Lichii's site uses the same five words, plus "Untested".
const LICHII_SITE = 'https://lichii.zortos.me';

const DAY = 24 * 60 * 60 * 1000;

// Plain text from a bit of wiki markup.
function plain(text) {
  return String(text || '')
    .replace(/(^|\n)\s*[*#:]+\s*/g, '$1')
    .replace(/<ref[\s\S]*?<\/ref>/gi, '').replace(/<[^>]+>/g, ' ')
    .replace(/\{\{(?:issue|revision)\|([^}|]+)\}\}/gi, '$1')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\[https?:\/\/\S+\s+([^\]]+)\]/g, '$1').replace(/\[https?:\/\/[^\]]+\]/g, '')
    .replace(/'''?/g, '').replace(/\{\{|\}\}/g, '').replace(/\s+/g, ' ').trim();
}
// "=== Title ===" headings (and their first sentence) inside a "== Problems ==" or "== Known issues ==" section.
function problems(wikitext) {
  const start = wikitext.search(/^==\s*(Problems|Known issues)\s*==\s*$/im);
  if (start < 0) return [];
  const rest = wikitext.slice(start).replace(/^.*\n/, '');
  const end = rest.search(/^==[^=].*==\s*$/m);
  const section = end < 0 ? rest : rest.slice(0, end);
  return [...section.matchAll(/^===\s*([^=]+?)\s*===\s*$\n([\s\S]*?)(?=^===|$(?![\s\S]))/gm)].slice(0, 6).map(m => {
    const detail = plain(m[2]).replace(/^\}\}$/, '');
    return { title: plain(m[1]), detail: detail.length > 220 ? detail.slice(0, 217).replace(/\s+\S*$/, '') + '…' : detail };
  });
}

function createCompatibility({ cacheDir, fetchImpl = fetch }) {
  async function getJson(url) {
    const host = new URL(url).hostname;
    let res;
    try { res = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } }); }
    catch { throw new Error(`couldn't reach ${host}. The site may be down for a moment.`); }
    if (!res.ok) throw new Error(`${host} answered with error ${res.status}.`);
    return res.json();
  }

  // Azahar's whole list is one file; keep a copy for a day.
  let azahar = null;
  async function azaharList() {
    const file = path.join(cacheDir, 'azahar-compatibility.json');
    if (azahar && Date.now() - azahar.at < DAY) return azahar.list;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Date.now() - saved.at < DAY) { azahar = saved; return saved.list; }
    } catch {}
    try {
      const list = await getJson(AZAHAR_LIST);
      azahar = { at: Date.now(), list };
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(azahar));
      return list;
    } catch (error) {
      try { azahar = JSON.parse(fs.readFileSync(file, 'utf8')); return azahar.list; } catch { throw error; }
    }
  }

  // By title ID first. The list often only has the US release, so fall back to the official name.
  async function forAzahar(titleId, name) {
    const id = String(titleId || '').toUpperCase(), list = await azaharList();
    let entry = list.find(e => (e.releases || []).some(r => String(r.id).toUpperCase() === id));
    if (!entry && name) entry = list.map(e => ({ e, s: similarity(name, e.title) })).filter(x => x.s >= 0.85).sort((a, b) => b.s - a.s)[0]?.e;
    if (!entry) return { source: 'Azahar', label: 'Not in the list', level: 'unknown', problems: [] };
    const [label, level] = AZAHAR[entry.compatibility] || AZAHAR[99];
    return { source: 'Azahar', label, level, problems: [], listedAs: entry.title };
  }

  async function wikiPage(base, page) {
    const data = await getJson(`${base}/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext|categories&redirects=1&format=json`);
    if (!data.parse) return null;
    return { title: data.parse.title, wikitext: data.parse.wikitext?.['*'] || '', categories: (data.parse.categories || []).map(c => c['*']) };
  }

  async function forDolphin(discId) {
    const page = await wikiPage('https://wiki.dolphin-emu.org', String(discId || '').toUpperCase());
    if (!page) return { source: 'Dolphin wiki', label: 'Not on the wiki', level: 'unknown', problems: [] };
    const stars = Number((page.categories.map(c => c.match(/^(\d)_stars?_\(Rating\)$/i)).find(Boolean) || [])[1]) || 0;
    const [label, level] = DOLPHIN[stars] || ['Not rated yet', 'unknown'];
    const tests = [...page.wikitext.matchAll(/\{\{testing\/entry\|([^}]*)\}\}/g)].map(m => Object.fromEntries(m[1].split('|').map(p => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; })));
    const last = tests.at(-1);
    return {
      source: 'Dolphin wiki', label: stars ? `${stars}/5 · ${label}` : label, level,
      url: `https://wiki.dolphin-emu.org/index.php?title=${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
      problems: problems(page.wikitext),
      lastTest: last ? { version: last.revision ? `Dolphin ${last.revision}` : '', system: [last.OS, last.CPU, last.GPU].filter(Boolean).join(' · '), result: plain(last.result).slice(0, 400), tester: last.tester || '' } : null
    };
  }

  async function forCemu(name) {
    const search = await getJson(`https://wiki.cemu.info/api.php?action=query&list=search&srsearch=${encodeURIComponent(name)}&srlimit=5&format=json`);
    let best = null;
    for (const hit of search.query?.search || []) {
      const score = similarity(name, hit.title);
      if (!best || score > best.score) best = { title: hit.title, score };
    }
    if (!best || best.score < 0.6) return { source: 'Cemu wiki', label: 'Not on the wiki', level: 'unknown', problems: [] };
    const page = await wikiPage('https://wiki.cemu.info', best.title);
    const rating = plain((page?.wikitext.match(/\|\s*rating\s*=\s*([^\n|}]+)/i) || [])[1]);
    return {
      source: 'Cemu wiki', label: rating || 'Not rated yet', level: CEMU[rating.toLowerCase()] || 'unknown',
      url: `https://wiki.cemu.info/wiki/${encodeURIComponent(best.title.replace(/ /g, '_'))}`,
      problems: page ? problems(page.wikitext) : []
    };
  }

  // Lichii's community reports for Switch 2 games. The site identifies games by their SteamGridDB ID.
  // It runs on small hardware, so this makes just two requests and the result is saved for a week.
  async function forLichii(sgdbId, name) {
    const found = await getJson(`${LICHII_SITE}/api/games?q=${encodeURIComponent(name || '')}`);
    const list = found.games || [];
    let hit = sgdbId ? list.find(g => g.sgdbId === Number(sgdbId)) : null;
    if (!hit && name) hit = list.map(g => ({ g, s: similarity(name, g.title) })).filter(x => x.s >= 0.6).sort((a, b) => b.s - a.s)[0]?.g;
    if (!hit) return { source: 'Lichii', label: 'Not on the list yet', level: 'unknown', problems: [] };
    const label = hit.status || 'Untested';
    const result = {
      source: 'Lichii', label, level: CEMU[label.toLowerCase()] || 'unknown',
      url: `${LICHII_SITE}/games/${encodeURIComponent(hit.slug)}`,
      summary: hit.reportCount ? `${hit.reportCount} report${hit.reportCount === 1 ? '' : 's'}${hit.median ? ` · most say ${hit.median}` : ''}` : '',
      best: hit.best?.setup ? `Best result (${hit.best.outcome}) on ${hit.best.setup}` : '',
      problems: [], lastTest: null
    };
    if (hit.reportCount) {
      const { reports = [] } = await getJson(`${LICHII_SITE}/api/reports?gameId=${hit.sgdbId}&page=1`);
      const r = reports[0];
      if (r) {
        const build = (String(r.build || '').match(/build[- ]?(\d+)/i) || [])[1];
        result.lastTest = {
          version: [build ? `Lichii build ${build}` : r.build, r.outcome, r.createdAt ? new Date(r.createdAt).toISOString().slice(0, 10) : ''].filter(Boolean).join(' · '),
          system: [r.gpu, r.os, r.graphicsApi].filter(Boolean).join(' · '),
          result: [r.summary, r.details].filter(Boolean).join(' ').slice(0, 400),
          tester: r.name || ''
        };
      }
    }
    return result;
  }

  return {
    // gameId: title ID or disc ID read from the ROM file. name: the game's official name if known.
    // sgdbId: the game's SteamGridDB ID, which Lichii's list uses.
    async lookup(platform, { gameId, name, sgdbId }) {
      if (platform === 'Switch 2') return sgdbId || name ? forLichii(sgdbId, name) : null;
      if (platform === '3DS') return gameId || name ? forAzahar(gameId, name) : null;
      if (platform === 'GameCube' || platform === 'Wii') return gameId ? forDolphin(gameId) : null;
      if (platform === 'Wii U') return name ? forCemu(name) : null;
      return null;
    }
  };
}

module.exports = { createCompatibility, problems, plain };

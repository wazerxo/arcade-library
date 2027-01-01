// The top of the library. The stage: recently played games stand side by side, one of them opened out to its banner.
// The console shelf: every console in the library in front of a wall of its games, in one of four looks, pinned
// ones first, then the newest; one click shows only its games. Loaded before app.js, whose globals it uses only when it runs.

// ---------- Consoles: the year each came out, and its maker ----------
const SYSTEMS = {
  'Arcade': [1971, 'Arcade'], 'Channel F': [1976, 'Fairchild'], 'Atari 2600': [1977, 'Atari'], 'Odyssey 2': [1978, 'Magnavox'], 'Intellivision': [1979, 'Mattel'],
  'Game & Watch': [1980, 'Nintendo'], 'Commodore 64': [1982, 'Commodore'], 'ColecoVision': [1982, 'Coleco'], 'Atari 5200': [1982, 'Atari'], 'Vectrex': [1982, 'GCE'],
  'NES': [1983, 'Nintendo'], 'SG-1000': [1983, 'Sega'], 'Amstrad CPC': [1984, 'Amstrad'], 'Amiga': [1985, 'Commodore'], 'Atari ST': [1985, 'Atari'], 'Master System': [1985, 'Sega'],
  'Famicom Disk System': [1986, 'Nintendo'], 'Atari 7800': [1986, 'Atari'], 'PC Engine': [1987, 'NEC'], 'Genesis': [1988, 'Sega'], 'Game Boy': [1989, 'Nintendo'], 'Atari Lynx': [1989, 'Atari'],
  'SNES': [1990, 'Nintendo'], 'Game Gear': [1990, 'Sega'], 'Neo Geo': [1990, 'SNK'], 'Supervision': [1992, 'Watara'], 'Atari Jaguar': [1993, 'Atari'], 'Mega Duck': [1993, 'Welback'],
  'Sega 32X': [1994, 'Sega'], 'PS1': [1994, 'Sony'], 'Satellaview': [1995, 'Nintendo'], 'Virtual Boy': [1995, 'Nintendo'], 'N64': [1996, 'Nintendo'], 'Game Boy Color': [1998, 'Nintendo'],
  'Naomi': [1998, 'Sega'], 'Neo Geo Pocket': [1998, 'SNK'], 'Neo Geo Pocket Color': [1999, 'SNK'], 'WonderSwan': [1999, 'Bandai'], 'WonderSwan Color': [2000, 'Bandai'], 'Naomi 2': [2000, 'Sega'],
  'PS2': [2000, 'Sony'], 'Game Boy Advance': [2001, 'Nintendo'], 'GameCube': [2001, 'Nintendo'], 'GameCube / Wii': [2001, 'Nintendo'], 'Pokémon Mini': [2001, 'Nintendo'], 'Xbox': [2001, 'Microsoft'],
  'Atomiswave': [2003, 'Sammy'], 'DS': [2004, 'Nintendo'], 'Xbox 360': [2005, 'Microsoft'], 'Wii': [2006, 'Nintendo'], 'PS3': [2006, 'Sony'], 'Uzebox': [2008, 'Uzebox'],
  '3DS': [2011, 'Nintendo'], 'Wii U': [2012, 'Nintendo'], 'Switch': [2017, 'Nintendo'], 'TIC-80': [2017, 'TIC-80'], 'Switch 2': [2025, 'Nintendo'],
  // Consoles the player can add (emulators.js)
  'ZX Spectrum': [1982, 'Sinclair'], 'MSX': [1983, 'ASCII'], 'PC Engine CD': [1988, 'NEC'], 'CD-i': [1990, 'Philips'], 'Sega CD': [1991, 'Sega'], '3DO': [1993, 'Panasonic'],
  'Neo Geo CD': [1994, 'SNK'], 'Saturn': [1994, 'Sega'], 'Dreamcast': [1998, 'Sega'], 'PSP': [2004, 'Sony'], 'PICO-8': [2015, 'Lexaloffle'],
};
const MAKER_HUES = { Nintendo: 24, Sega: 252, Atari: 52, Sony: 278, Microsoft: 145, SNK: 88, NEC: 350, Bandai: 195, Commodore: 225, Arcade: 320, Sammy: 300, Coleco: 210, Mattel: 40, GCE: 170, Amstrad: 130 };
const makerHue = platform => MAKER_HUES[SYSTEMS[platform]?.[1]] ?? 235;

// A game with no cover: a cartridge with its name on the label
function labelHTML(g) {
  const name = sideKey(g), longest = name.split(/\s+/).reduce((n, w) => Math.max(n, w.length), 0);
  const size = Math.min(name.length < 12 ? 17 : name.length < 24 ? 13.5 : name.length < 44 ? 11 : 9, 118 / longest);
  return `<div class="cover-fallback" style="--mh:${makerHue(g.platform)};--fs:${size.toFixed(1)}cqw"><div><span>${esc(g.platform)}</span><b>${esc(name)}</b></div></div>`;
}
// The game's box on its page: the front, and the spine in the case's own plastic (inspect.js knows the cases)
function boxHTML(g) {
  const spec = window.caseSpecFor?.(g) || { w: 135, d: 14, plastic: '#1c1c1f' };
  return `<div class="gbox" style="--plastic:${spec.plastic};--depth:${Math.max(.1, Math.min(.2, spec.d / spec.w)).toFixed(3)}"><div class="gbox-front">${coverHTML(g)}</div><div class="gbox-spine${spec.light ? ' light' : ''}"><b>${esc(sideKey(g))}</b></div></div>`;
}

// ---------- The stage ----------
let stageOpen = '', stageList = [];
const stageGame = () => stageList.find(g => g.title === stageOpen);
function stageAmbient() { if (currentPage === 'library') ambient.game(stageGame() || null); }
// Before anything has been played, a hand of the library's own covers, one console after another
function fanHTML() {
  const seen = new Set(), covers = games.filter(g => g.cover), picks = [];
  for (const g of covers) if (!seen.has(g.platform) && seen.add(g.platform)) picks.push(g);
  for (const g of covers) { if (picks.length >= 7) break; if (!picks.includes(g)) picks.push(g); }
  const hand = picks.slice(0, 7);
  return hand.length < 3 ? '' : `<div class="stage-fan">${hand.map((g, i) => `<button type="button" data-fan="${esc(g.title)}" aria-label="${esc(sideKey(g))}" style="--i:${i - (hand.length - 1) / 2}">${coverHTML(g)}</button>`).join('')}</div>`;
}
function renderStage() {
  stageList = recent.map(n => byTitle().get(n)).filter(Boolean).sort(byLastPlayed);
  if (!stageGame()) stageOpen = stageList[0]?.title || '';
  const icon = n => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  setHTML('#recent', stageList.map(g => {
    const played = playSeconds(g), name = sideKey(g), liked = favorites.has(g.title), wide = g.hero || g.screenshots?.[0] || g.cover;
    return `<article class="slab" data-title="${esc(g.title)}" tabindex="0" aria-label="${esc(name)}">
      <div class="slab-cover">${coverHTML(g)}</div>
      ${wide ? `<img class="slab-wide${g.hero ? '' : ' soft'}" src="${esc(wide)}" alt="" data-hide-broken>` : ''}
      <div class="slab-info"><p>${esc(g.platform)}<span>${played > 0 ? `${hrs(g.hours, played)} played` : 'Not played yet'}</span><span>${/^(Today|Yesterday)$/.test(lastPlayedText(g.lastPlayed)) ? lastPlayedText(g.lastPlayed) : `Last played ${lastPlayedText(g.lastPlayed)}`}</span></p>
        <h2 class="${name.length > 34 ? 'long' : ''}">${esc(name)}</h2>
        <div class="slab-actions"><button type="button" class="play-big" data-slab="play">${icon('play')}Play</button><button type="button" class="glass" data-slab="open">See the game</button><button type="button" class="glass square${liked ? ' on' : ''}" data-slab="like" aria-label="${liked ? 'Remove from Favorites' : 'Add to Favorites'}">${icon('heart')}</button></div></div>
    </article>`;
  }).join('') || `<div class="stage-empty"><h2>${games.length ? 'Play something' : 'Your shelf is empty'}</h2><p>${games.length ? 'The games you play line up here, ready to pick up again.' : 'Choose your game folder in Settings, then scan for games.'}</p><button type="button" class="play-big" data-slab="${games.length ? 'lucky' : 'settings'}">${games.length ? `${icon('dice')}Pick a game for me` : 'Open Settings'}</button>${fanHTML()}</div>`);
  openSlab(stageOpen, false);
}
function openSlab(title, scroll = true) {
  stageOpen = title;
  const box = $('#recent'), i = stageList.findIndex(g => g.title === title);
  let on = null;
  box.querySelectorAll('.slab').forEach(s => { const it = s.dataset.title === title; s.classList.toggle('on', it); s.querySelectorAll('button').forEach(b => { b.tabIndex = it ? 0 : -1; }); if (it) on = s; });
  $('#recent-count').textContent = stageList.length ? `Recently played, ${i + 1} of ${stageList.length}` : '';
  $('.stage-foot').classList.toggle('hidden', !stageList.length);
  $('#recent-prev').disabled = i <= 0;
  $('#recent-next').disabled = i >= stageList.length - 1;
  // Closed slabs all have one width, so the place to scroll to is known before the opening has finished
  if (scroll && on) { const closed = [...box.querySelectorAll('.slab')].find(s => s !== on && s.offsetWidth < 200)?.offsetWidth || 112; box.scrollTo({ left: Math.max(0, i - 1) * (closed + 10), behavior: 'smooth' }); }
  stageAmbient();
}
{
  const box = document.getElementById('recent');
  const step = d => { const i = stageList.findIndex(g => g.title === stageOpen) + d; if (stageList[i]) openSlab(stageList[i].title); };
  box.addEventListener('click', e => {
    const act = e.target.closest('[data-slab]')?.dataset.slab, slab = e.target.closest('.slab');
    const fan = e.target.closest('[data-fan]');
    if (fan) return openGame(fan.dataset.fan);
    if (act === 'settings') return setPage('settings');
    if (act === 'lucky') return document.getElementById('lucky-button').click();
    if (!slab) return;
    const title = slab.dataset.title;
    if (!slab.classList.contains('on')) openSlab(title);
    else if (act === 'play') launch(title);
    else if (act === 'like') { favorites.has(title) ? favorites.delete(title) : favorites.add(title); save(); render(); }
    else openGame(title);
  });
  box.addEventListener('keydown', e => {
    const slab = e.target.closest('.slab');
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1); box.querySelector('.slab.on')?.focus({ preventScroll: true }); }
    else if (e.key === 'Enter' && e.target === slab) slab.classList.contains('on') ? openGame(slab.dataset.title) : openSlab(slab.dataset.title);
  });
  box.addEventListener('contextmenu', e => { const slab = e.target.closest('.slab'); if (!slab) return; e.preventDefault(); contextMenu.dataset.title = slab.dataset.title; showContext(e.clientX, e.clientY, slab.dataset.title); });
  document.getElementById('recent-prev').onclick = () => step(-1);
  document.getElementById('recent-next').onclick = () => step(1);
}

// ---------- The console shelf ----------
function systemsLine(p) {
  const line = $('#systems-line'), all = libraryCounts();
  const counts = games.length;
  if (!p) { line.textContent = `${Object.keys(all).length} consoles, ${counts.toLocaleString()} games`; return; }
  const [year, maker] = SYSTEMS[p] || [], n = all[p] || 0;
  line.innerHTML = `<b>${esc(p)}</b>${maker && maker !== p ? ` ${esc(maker)}, ${year}` : year ? ` ${year}` : ''}<span>${n.toLocaleString()} ${n === 1 ? 'game' : 'games'}</span>`;
}
// Each console's own colour, behind its picture on the shelf
const CONSOLE_COLOURS = {
  'Switch 2': '#b01a26', 'Switch': '#e5232e', 'Wii U': '#0f9fd0', 'Wii': '#62b8d2', '3DS': '#d3223a', 'DS': '#8b95a5', 'GameCube': '#8f86dc', 'GameCube / Wii': '#8f86dc', 'PS3': '#4c6188', 'PS2': '#2f56d6', 'PS1': '#8f929c', 'Xbox 360': '#7dbb30', 'Xbox': '#2f9a34',
  'NES': '#c0242e', 'SNES': '#8070c4', 'N64': '#2f9450', 'Game Boy': '#8f9e3a', 'Game Boy Color': '#e6b11f', 'Game Boy Advance': '#b3a6f0', 'Virtual Boy': '#7a2026', 'Pokémon Mini': '#f0c63a', 'Game & Watch': '#3d8a66', 'Famicom Disk System': '#e6bd38', 'Satellaview': '#4260c0',
  'Genesis': '#3b66d0', 'Master System': '#d63c3c', 'Game Gear': '#2ca2aa', 'Sega 32X': '#e0a322', 'SG-1000': '#5a9ae6', 'Naomi': '#4a88ee', 'Naomi 2': '#f08a30', 'Atomiswave': '#38bccc', 'Arcade': '#e8a424',
  'PC Engine': '#e26c3c', 'Neo Geo': '#d2a232', 'Neo Geo Pocket': '#8ca4c8', 'Neo Geo Pocket Color': '#3e84d6', 'WonderSwan': '#c9a85a', 'WonderSwan Color': '#565ca6',
  'Atari 2600': '#cc6420', 'Atari 5200': '#3f80c8', 'Atari 7800': '#8c93a4', 'Atari Jaguar': '#c4202a', 'Atari Lynx': '#e8942e', 'Atari ST': '#5ca270', 'Amiga': '#da4e3e', 'Commodore 64': '#6262cc', 'Amstrad CPC': '#3ea660',
  'ColecoVision': '#3f9fd6', 'Channel F': '#d8aa30', 'Intellivision': '#33826f', 'Vectrex': '#2f80c0', 'Mega Duck': '#4ea6dc', 'Supervision': '#e0b236', 'TIC-80': '#6cc49c', 'Uzebox': '#bcb43e', 'PSP': '#5a6478', 'Dreamcast': '#e0702a', 'Saturn': '#4a62b8', 'Sega CD': '#2f6fb0', 'PC Engine CD': '#d85a3a', 'Neo Geo CD': '#c8963a', '3DO': '#a8862e', 'CD-i': '#4a8a9a', 'MSX': '#3a6cc0', 'ZX Spectrum': '#c23a3a', 'PICO-8': '#e04a78', 'Recomp': '#dc7430', 'Steam': '#2a6eae', 'Epic Games': '#6a6e7a',
};
const consolePicture = p => p === 'GameCube / Wii' ? 'gamecube' : CONSOLE_COLOURS[p] ? p.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-') : '';
// Pinned consoles stand first, in the order they were pinned (kept on this PC); Big Picture puts them first too
let pinnedConsoles = [];
try { pinnedConsoles = (JSON.parse(localStorage.getItem('arcade.pinnedConsoles')) || []).filter(p => typeof p === 'string'); } catch {}
function pinConsole(p) {
  const on = !pinnedConsoles.includes(p);
  pinnedConsoles = on ? [...pinnedConsoles, p] : pinnedConsoles.filter(x => x !== p);
  try { localStorage.setItem('arcade.pinnedConsoles', JSON.stringify(pinnedConsoles)); } catch {}
  render();
  if (on) document.getElementById('systems').scrollTo({ left: 0, behavior: 'smooth' });
}
// The games a console is known by, best first: their boxes stand for it on the shelf. Games you played come before them.
const FAMOUS = {
  'Arcade': /^ms\. pac-man|^galaga \(|^donkey kong \(|street fighter ii : the/i, 'Atari 2600': /pitfall|^asteroids|^adventure|space invaders|river raid/i, 'Atari 5200': /river raid|pac-man|rescue on/i,
  'Atari 7800': /ninja golf|midnight mutants|alien brigade/i, 'Atari Jaguar': /tempest 2000|^doom|alien vs|rayman/i, 'Atari Lynx': /california games|chip'?s challenge|gauntlet|warbirds/i, 'Atari ST': /populous|dungeon master|lemmings/i,
  'Amiga': /lemmings|worms|monkey island|simcity|another world/i, 'Commodore 64': /maniac mansion|impossible mission|international football|jupiter lander/i, 'Amstrad CPC': /gryzor|sorcery|cauldron|batman/i,
  'ColecoVision': /donkey kong|zaxxon|smurf|pitfall ii/i, 'Intellivision': /shark! shark|tron deadly|astrosmash|microsurgeon/i, 'Vectrex': /^mine storm|star trek|clean sweep/i, 'Game & Watch': /^donkey kong|^mario bros|^egg/i,
  'NES': /^super mario bros\. \(|^legend of zelda, the$|^mega man 2|^super mario bros\. 3|^metroid|^castlevania/i, 'Famicom Disk System': /zelda|metroid|kaettekita|mario/i,
  'SNES': /^super mario world \(|a link to the past|^super metroid|^chrono trigger|^donkey kong country 2/i, 'Satellaview': /zelda|super mario usa|f-zero/i, 'N64': /^super mario 64|ocarina of time$|^goldeneye|^mario kart 64/i,
  'Game Boy': /pokemon - (red|blue|yellow)|link's awakening|^super mario land/i, 'Game Boy Color': /pokemon - (crystal|gold|silver)|oracle of/i, 'Game Boy Advance': /pokemon - (emerald|firered)|minish cap|^metroid fusion/i,
  'Virtual Boy': /wario land|mario'?s tennis|mario clash|red alarm/i, 'Pokémon Mini': /pinball|party|zany/i, 'Genesis': /^sonic the hedgehog (\(|2|3)|^streets of rage 2|^gunstar/i, 'Master System': /^sonic the hedgehog|alex kidd in miracle|outrun|phantasy star/i,
  'Game Gear': /^sonic|shinobi ii|columns/i, 'Sega 32X': /chaotix|virtua racing|star wars arcade/i, 'SG-1000': /girl's garden|monaco gp|ninja princess/i, 'Naomi': /crazy taxi|ikaruga|typing of the dead/i, 'Naomi 2': /virtua fighter 4$|initial d|wild riders/i,
  'Atomiswave': /metal slug 6|king of fighters xi|guilty gear/i, 'PC Engine': /bonk|r-type|legendary axe|castlevania|bomberman/i, 'Neo Geo': /^metal slug|samurai shodown|king of fighters '98|fatal fury/i,
  'Neo Geo Pocket': /king of fighters|samurai/i, 'Neo Geo Pocket Color': /metal slug|match of the millennium|sonic/i, 'WonderSwan': /digimon|clock tower|gunpey/i, 'WonderSwan Color': /rockman|final fantasy|chocobo/i,
  'DS': /^mario kart|^new super mario|heartgold/i, '3DS': /^mario kart 7|between worlds|^pokemon x/i, 'GameCube': /wind waker|sunshine|double dash/i, 'Wii U': /wind waker|color splash|twilight/i, 'Switch 2': /mario kart world|bananza|ocarina/i,
  'Switch': /tears of the kingdom|super mario|splatoon 3/i, 'Supervision': /penguin|super kong|jaguar/i, 'TIC-80': /panda|mario/i, 'Uzebox': /boulder|joyrider|gorillas/i,
};
// How well known a game is there: the place of the first name it matches, counted from the end
const famousList = {};
function fame(p, title) {
  const list = famousList[p] ||= (FAMOUS[p]?.source.match(/(?:\([^)]*\)|\\.|[^|(])+/g) || []).map(x => new RegExp(x, 'i'));
  const i = list.findIndex(x => x.test(title));
  return i < 0 ? 0 : 100 - i;
}
// The games each console is known by, best first: what you played most there, then what it is famous for, then
// anything with a cover. The first three stand on its card, all of them make the wall behind it.
const WALL_GAMES = 18;
function consoleGames() {
  const best = {}, bare = {};
  for (const g of games) {
    const played = playSeconds(g);
    for (const p of gameConsoles(g)) {
      if (!g.cover) { if ((bare[p] ||= []).length < WALL_GAMES) bare[p].push(g); continue; }
      const list = best[p] ||= [], score = played > 0 ? 1e6 + played : fame(p, g.title);
      if (list.length === WALL_GAMES && list.at(-1).score >= score) continue;
      if (list.some(x => x.g.cover === g.cover)) continue;
      let at = list.length;
      while (at && list[at - 1].score < score) at--;
      list.splice(at, 0, { g, score });
      list.length = Math.min(WALL_GAMES, list.length);
    }
  }
  const out = {};
  for (const p of new Set([...Object.keys(best), ...Object.keys(bare)])) out[p] = [...(best[p] || []).map(x => x.g), ...(bare[p] || [])].slice(0, WALL_GAMES);
  return out;
}
// The pictures for a wall of these games: covers, then screenshots when there are few covers, then plain names
function wallPictures(list = []) {
  const out = list.filter(g => g.cover).map(g => ({ src: g.cover }));
  if (out.length < 8) for (const g of list) for (const src of (g.screenshots || []).slice(0, 4)) if (out.length < 12) out.push({ src, wide: true });
  if (out.length < 8) for (const g of list) if (!g.cover && out.length < 12) out.push({ text: sideKey(g) });
  return out;
}
let shownGames = {};
const consoleWall = p => wallPictures(shownGames[p]);

// ---------- The looks of the shelf ----------
// Four ways to show the consoles, chosen in Settings or beside "Your consoles" and kept on this PC
const SHELF_LOOKS = { cards: ['Cards', 'The console on a wall of its games'], games: ['Cards with games', 'The console beside three of its games'], sides: ['Box sides', 'Wide boxes that slide open'], boxes: ['Turning boxes', 'Boxes that turn to show their front'] };
let shelfLook = 'cards';
try { const saved = localStorage.getItem('arcade.shelfLook'); if (SHELF_LOOKS[saved]) shelfLook = saved; } catch {}
function setShelfLook(look) {
  if (!SHELF_LOOKS[look]) return;
  shelfLook = look;
  try { localStorage.setItem('arcade.shelfLook', look); } catch {}
  document.getElementById('systems').scrollLeft = 0;
  render();
  markLooks();
}
function markLooks() {
  document.querySelectorAll('[data-look]').forEach(b => { const on = b.dataset.look === shelfLook; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
}
// A console's logo, or its name written out where there is none. CONSOLE_LOGOS is in consoles-art.js.
function consoleLogo(p) {
  const file = consolePicture(p), how = CONSOLE_LOGOS[file];
  return how ? `<img class="c-logo ${how[1]}" src="consoles/logo/${file}.${how[0]}" alt="" decoding="async">` : `<span class="c-name">${esc(p)}</span>`;
}
const consolePhoto = (p, big) => CONSOLE_PHOTOS.has(consolePicture(p)) ? `consoles/${big ? 'big/' : ''}${consolePicture(p)}.webp` : '';
const consoleColour = p => CONSOLE_COLOURS[p] || `oklch(.6 .12 ${makerHue(p)})`;
const consoleFacts = p => { const [year, maker] = SYSTEMS[p] || []; return maker && maker !== p ? `${maker}, ${year}` : year ? String(year) : ''; };
function consoleHTML(p, count, look, pinned, still) {
  const photo = consolePhoto(p), boxes = (shownGames[p] || []).filter(g => g.cover).slice(0, 3);
  const logo = consoleLogo(p), wall = `<i class="c-wall" data-wall="${esc(p)}"></i>`;
  const pic = photo ? `<img class="c-pic" src="${photo}" alt="" loading="lazy" decoding="async">` : boxes[0] && /sides|boxes/.test(look) ? `<img class="c-pic cover" src="${esc(boxes[0].cover)}" alt="" loading="lazy" decoding="async" data-hide-broken>` : '';
  const covers = `<span class="c-games n${boxes.length}">${boxes.map(g => `<img src="${esc(g.cover)}" alt="" loading="lazy" decoding="async" data-hide-broken>`).join('')}</span>`;
  const n = count.toLocaleString(), word = count === 1 ? 'game' : 'games', facts = consoleFacts(p);
  const face = {
    cards: () => `<span class="c-card">${wall}<i class="c-tint"></i>${logo}${pic || covers}<span class="c-count">${n} ${word}</span></span>`,
    games: () => `<span class="c-card">${wall}<i class="c-tint"></i>${logo}${pic}${covers}<span class="c-count">${n} ${word}</span></span>`,
    sides: () => `<span class="c-card">${wall}<i class="c-tint"></i><i class="c-band"></i>${logo}<span class="c-facts"><span>${facts}</span><span>${n} ${word}</span></span>${pic}${covers}<span class="c-count">${n} ${word}</span></span>`,
    boxes: () => `<span class="c-box"><span class="c-spine">${wall}<i class="c-tint"></i>${logo}${pic}<span class="c-foot"><span>${n}<br>${word}</span></span></span><span class="c-front">${wall}<i class="c-tint"></i><span class="c-top">${logo}</span>${pic}<span class="c-base">${covers}<span class="c-facts"><span>${n} ${word}</span><span>${facts}</span></span></span></span></span>`,
  }[look]();
  if (still) return `<span class="console${photo ? '' : ' nopic'}" style="--c:${consoleColour(p)}"><span class="console-open">${face}</span></span>`;
  return `<div class="console${photo ? '' : ' nopic'}" data-system="${esc(p)}" style="--c:${consoleColour(p)}"><button type="button" class="console-open" aria-label="${esc(p)}, ${n} ${word}">${face}</button><button type="button" class="console-pin${pinned ? ' on' : ''}" aria-pressed="${pinned}" title="${pinned ? 'Unpin' : 'Pin to the front'}" aria-label="${pinned ? 'Unpin' : 'Pin'} ${esc(p)}"><svg class="i" aria-hidden="true"><use href="#i-pin"/></svg></button></div>`;
}
// Box sides and turning boxes: one stands open, the one last pointed at. Opening one closes another by exactly as
// much, so the pointer always stays on the one it opened.
let openedConsole = '', openTimer = 0;
function openConsole(p) {
  openedConsole = p;
  document.querySelectorAll('#systems .console').forEach(c => c.classList.toggle('open', c.dataset.system === p));
}
// Settings: each look, shown with your own consoles
function renderLooks() {
  const box = document.getElementById('shelf-looks');
  if (!box) return;
  const first = [...document.querySelectorAll('#systems .console')].map(c => c.dataset.system).slice(0, 4), counts = libraryCounts();
  box.innerHTML = Object.entries(SHELF_LOOKS).map(([id, [name, about]]) => `<button type="button" class="look" data-look="${id}"><span class="look-view" aria-hidden="true"><span class="systems look-${id}"><span class="consoles">${first.map(p => consoleHTML(p, counts[p] || 0, id, false, true)).join('')}</span></span></span><b>${name}</b><small>${about}</small></button>`).join('');
  box.querySelectorAll('.consoles').forEach(c => c.children[1]?.classList.add('open'));
  walls.fill(box, consoleWall);
  markLooks();
}
// The arrows, and which decade is in view
function shelfEnds() {
  const box = $('#systems'), end = box.scrollWidth - box.clientWidth;
  if (!box.clientWidth) return; // on another page: measured again when the library opens (setPage)
  $('#systems-prev').disabled = box.scrollLeft < 4;
  $('#systems-next').disabled = box.scrollLeft > end - 4;
  $('.systems-foot').classList.toggle('hidden', end < 8);
  let at = null;
  for (const d of box.children) if (!at || d.offsetLeft - box.offsetLeft <= box.scrollLeft + 60) at = d.dataset.decade;
  if (end > 8 && box.scrollLeft > end - 4) at = box.lastElementChild?.dataset.decade;
  document.querySelectorAll('#decades button').forEach(b => b.classList.toggle('on', b.dataset.to === at));
}
let countsCache = null;
function libraryCounts() {
  if (!countsCache) { countsCache = {}; for (const g of games) for (const p of gameConsoles(g)) countsCache[p] = (countsCache[p] || 0) + 1; }
  return countsCache;
}
function renderHome(q) {
  countsCache = null;
  const counts = libraryCounts(), names = Object.keys(counts);
  $('#home-top').classList.toggle('searching', !!q || !!activeCollection);
  $('#systems-section').classList.toggle('hidden', names.length < 2);
  // By decade, the newest first; what has no year of its own (Steam, Epic Games, recomps) stands at the end
  const decades = new Map(), year = p => SYSTEMS[p]?.[0] || 0;
  const hobby = p => p === 'TIC-80' || p === 'Uzebox', decade = p => Math.floor(year(p) / 10); // homemade consoles stand last in their decade
  names.sort((a, b) => decade(b) - decade(a) || hobby(a) - hobby(b) || year(b) - year(a) || platforms.indexOf(a) - platforms.indexOf(b));
  const pins = pinnedConsoles.filter(p => names.includes(p));
  if (pins.length) decades.set('Pinned', pins);
  for (const p of names) { if (pins.includes(p)) continue; const d = year(p) ? `${decade(p) * 10}s` : 'PC'; if (!decades.has(d)) decades.set(d, []); decades.get(d).push(p); }
  shownGames = consoleGames();
  setHTML('#systems', [...decades].map(([d, list]) => `<div class="decade" data-decade="${d}"><h3>${d}</h3><div class="consoles">${list.map(p => consoleHTML(p, counts[p], shelfLook, pins.includes(p))).join('')}</div></div>`).join(''));
  setHTML('#decades', [...decades.keys()].map(d => `<button type="button" data-to="${d}">${d}</button>`).join(''));
  const box = $('#systems');
  box.className = `systems look-${shelfLook}`;
  box.classList.toggle('picked', activePlatform !== 'all');
  walls.fill(box, consoleWall);
  openConsole(activePlatform !== 'all' ? activePlatform : names.includes(openedConsole) ? openedConsole : box.querySelector('.console')?.dataset.system || '');
  box.querySelectorAll('.console').forEach(b => { const on = b.dataset.system === activePlatform; b.classList.toggle('on', on); b.firstElementChild.setAttribute('aria-pressed', on); });
  shelfEnds();
  systemsLine(activePlatform === 'all' ? '' : activePlatform);
  const filtered = activePlatform !== 'all' || !!activeCollection || !!q;
  $('#library-title').textContent = q ? `Results for “${$('#search').value.trim()}”` : activeCollection || (activePlatform === 'all' ? 'All games' : activePlatform);
  $('#clear-filter').classList.toggle('hidden', !filtered);
}
{
  const box = document.getElementById('systems');
  box.addEventListener('click', e => {
    const b = e.target.closest('.console');
    if (!b) return;
    if (e.target.closest('.console-pin')) return pinConsole(b.dataset.system);
    activeCollection = '';
    activePlatform = activePlatform === b.dataset.system ? 'all' : b.dataset.system;
    render();
    if (activePlatform !== 'all') document.getElementById('systems-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  const hover = e => { const b = e.target.closest('.console'); systemsLine(b ? b.dataset.system : activePlatform === 'all' ? '' : activePlatform); };
  box.addEventListener('mouseover', hover);
  box.addEventListener('focusin', hover);
  box.addEventListener('mouseover', e => { const p = e.target.closest('.console')?.dataset.system; clearTimeout(openTimer); if (p && p !== openedConsole) openTimer = setTimeout(() => openConsole(p), 110); });
  box.addEventListener('mouseleave', () => clearTimeout(openTimer));
  box.addEventListener('focusin', e => { const c = e.target.closest('.console'); if (c && e.target.matches(':focus-visible')) openConsole(c.dataset.system); });
  document.addEventListener('click', e => { const b = e.target.closest('[data-look]'); if (b) setShelfLook(b.dataset.look); });
  box.addEventListener('mouseleave', hover);
  box.addEventListener('contextmenu', e => { const b = e.target.closest('.console'); if (!b) return; e.preventDefault(); contextMenu.dataset.title = ''; showContext(e.clientX, e.clientY, '', -1, b.dataset.system); });
  const glide = left => box.scrollTo({ left, behavior: 'smooth' });
  document.getElementById('systems-prev').onclick = () => glide(box.scrollLeft - box.clientWidth * .8);
  document.getElementById('systems-next').onclick = () => glide(box.scrollLeft + box.clientWidth * .8);
  document.getElementById('decades').addEventListener('click', e => { const to = e.target.closest('button')?.dataset.to, d = to && [...box.children].find(x => x.dataset.decade === to); if (d) glide(d.offsetLeft - box.offsetLeft - parseFloat(getComputedStyle(box).paddingLeft)); });
  let endsFrame = 0;
  const ends = () => { cancelAnimationFrame(endsFrame); endsFrame = requestAnimationFrame(shelfEnds); };
  box.addEventListener('scroll', ends, { passive: true });
  addEventListener('resize', ends);
  document.getElementById('clear-filter').onclick = () => { activePlatform = 'all'; activeCollection = ''; $('#search').value = ''; render(); };
  document.getElementById('side-new-collection').onclick = () => openCollectionDialog();
  // Cover size, kept on this PC
  const size = document.getElementById('card-size'), grid = document.getElementById('games');
  size.value = localStorage.getItem('arcade.cardSize') || 168;
  const apply = () => { grid.style.setProperty('--card', `${size.value}px`); size.style.setProperty('--at', `${(size.value - size.min) / (size.max - size.min) * 100}%`); };
  size.addEventListener('input', () => { apply(); try { localStorage.setItem('arcade.cardSize', size.value); } catch {} });
  apply();
  // Ctrl K or / goes to the search, Esc in it clears it
  addEventListener('keydown', e => {
    const search = document.getElementById('search');
    if (document.querySelector('dialog[open]') || document.body.classList.contains('bp-on')) return;
    if ((e.ctrlKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName))) { e.preventDefault(); search.focus(); search.select(); }
    else if (e.key === 'Escape' && document.activeElement === search) { if (search.value) { search.value = ''; render(); } search.blur(); }
  });
  // The box on a game's page turns a little towards the pointer
  const hero = document.getElementById('game-hero');
  hero.addEventListener('pointermove', e => { const r = hero.getBoundingClientRect(); hero.style.setProperty('--rx', ((e.clientY - r.top) / r.height - .5).toFixed(3)); hero.style.setProperty('--ry', ((e.clientX - r.left) / r.width - .3).toFixed(3)); });
  hero.addEventListener('pointerleave', () => { hero.style.removeProperty('--rx'); hero.style.removeProperty('--ry'); });
}

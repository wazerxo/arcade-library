// Big Picture: the library as shelves of game boxes, one shelf per console, made for a TV and a controller.
// Boxes stand spine-out; the selected one slides off the shelf and turns to show its cover. Only that box is
// built in 3D, the others are flat spines, so big libraries stay smooth. Opening a box uses the Inspect view.
// Uses app.js globals (games, platforms, recent, favorites, esc, paletteFor, sideName, hrs, playSeconds,
// lastPlayedText, launch) and inspect.js's openInspect / caseSpecFor.
(() => {
  const root = document.createElement('div');
  root.id = 'bigpicture';
  root.className = 'bp hidden';
  root.tabIndex = -1; // so it can take the focus from the desktop page's inputs
  root.innerHTML = `
    <div class="bp-bg" id="bp-bg-a"></div><div class="bp-bg" id="bp-bg-b"></div><div class="bp-shade"></div>
    <div class="bp-stage" id="bp-stage"><div class="bp-world" id="bp-world"></div></div>
    <header class="bp-top"><div class="bp-logo"><span class="brand-mark">A</span> ARCADE</div><nav class="bp-tabs" id="bp-tabs"></nav><button type="button" class="bp-shelves-button" id="bp-shelves-button">SHELVES</button><div class="bp-art" id="bp-art"></div><div class="bp-clock" id="bp-clock"></div></header>
    <section class="bp-info" id="bp-info"></section>
    <footer class="bp-hints" id="bp-hints"></footer>
    <div class="bp-panel hidden" id="bp-panel"><div class="bp-panel-card"><span class="bp-panel-eyebrow">SHELVES</span><div class="bp-panel-head"><h2>Choose the consoles to show</h2><button type="button" class="bp-panel-all" id="bp-panel-all"></button></div><div class="bp-panel-list" id="bp-panel-list"></div><div class="bp-panel-hint" id="bp-panel-hint"></div></div></div>
    <div class="bp-empty hidden" id="bp-empty">Nothing on the shelves. Add games in Settings, or press Y / S to choose the consoles to show.</div>`;
  document.body.appendChild(root);
  const el = id => document.getElementById(id), world = el('bp-world');

  let on = false, rows = [], ri = 0, sel = [], pulled = null, bgFlip = false, clockTimer = 0;
  const SWAP_BACK = 380;   // ms: how long a box takes to slide back onto the shelf (.bp-pose.back in the CSS)

  // ---------- Shelves ----------
  // Consoles the player unticked in the Shelves panel (saved per PC)
  let hiddenShelves = new Set();
  try { hiddenShelves = new Set(JSON.parse(localStorage.getItem('arcade.bpHidden')) || []); } catch {}
  const RECENT = 'Recently played';
  const recentGames = () => recent.map(t => byTitle().get(t)).filter(Boolean);
  // What the Recently played shelf shows: its games on consoles whose shelves aren't hidden
  const recentShown = () => recentGames().filter(g => !hiddenShelves.has(g.platform));
  // The shelves the panel lists: Recently played (when there is something in it), then each console
  function allConsoles() {
    const have = new Set(games.flatMap(gameConsoles));
    return [...(recentGames().length ? [RECENT] : []), ...platforms.filter(p => have.has(p)), ...[...have].filter(p => !platforms.includes(p))];
  }
  function collect() {
    const out = [], byPlatform = {};
    const rec = recentShown();
    if (rec.length && !hiddenShelves.has(RECENT)) out.push({ label: RECENT, games: rec });
    for (const g of games) for (const p of gameConsoles(g)) (byPlatform[p] ||= []).push(g);
    const order = [...platforms, ...Object.keys(byPlatform).filter(p => !platforms.includes(p))];
    for (const p of order) if (byPlatform[p]?.length && !hiddenShelves.has(p)) out.push({ label: p, games: byPlatform[p].sort(bySideName) });
    return out;
  }
  // A DVD case is about a third of the screen's height
  const scale = () => Math.min(innerHeight * .36 / 191, innerWidth * .16 / 135);
  function dims(g) {
    const s = window.caseSpecFor ? window.caseSpecFor(g) : { w: 135, h: 190, d: 14, plastic: '#1c1c1f', label: '' }, k = scale();
    return { w: s.w * k, h: s.h * k, d: Math.max(9, s.d * k), spec: s };
  }
  const artOf = g => (g.caseArt && !g.caseArt.none ? g.caseArt : {});
  const url = u => `url("${String(u).replace(/["\\\n]/g, '\\$&')}")`;
  const name = g => g.info?.name || g.title;

  // A face's picture: a slice of the full printed sleeve (back | spine | front), its own scan, or nothing.
  function sleeve(g, part, m) {
    const a = artOf(g);
    if (a.full) {
      const x = { back: 0, spine: -m.w, front: -(m.w + m.d) }[part];
      return `background-image:${esc(url(a.full))};background-size:${m.w * 2 + m.d}px ${m.h}px;background-position:${x}px 0`;
    }
    const src = part === 'front' ? (a.front || g.cover) : a[part];
    return src ? `background-image:${esc(url(src))};background-size:cover;background-position:center` : '';
  }
  function spineHTML(g, m, cls = '') {
    const a = artOf(g), p = paletteFor(g);
    if (a.full) return `<div class="bp-face bp-spine ${cls}" style="${sleeve(g, 'spine', m)}"></div>`;
    // A landscape spine scan is turned upright once it loads (no inline handlers: the page's CSP forbids them).
    if (a.spine) return `<div class="bp-face bp-spine ${cls}"><img src="${esc(a.spine)}" alt=""></div>`;
    return `<div class="bp-face bp-spine drawn ${cls}" style="--plastic:${m.spec.plastic};--c1:${p[0]};--c2:${p[1]}">
      <span>${esc(m.spec.label || g.platform)}</span><b>${esc(name(g))}</b>
      ${g.cover ? `<i style="background-image:${esc(url(g.cover))}"></i>` : ''}</div>`;
  }
  function boxHTML(g, m) {
    const p = paletteFor(g), front = sleeve(g, 'front', m), back = sleeve(g, 'back', m);
    return `<div class="bp-box">
      <div class="bp-face bp-front" style="${front}">${front ? '' : `<div class="drawn-front" style="--c1:${p[0]};--c2:${p[1]}"><span>${esc(m.spec.label || g.platform)}</span><b>${esc(name(g))}</b></div>`}<i class="bp-sheen"></i></div>
      <div class="bp-face bp-back" style="${back || `background:linear-gradient(${p[0]},${p[1]})`}"></div>
      ${spineHTML(g, m, 'side')}
      <div class="bp-face bp-edge side" style="background:${m.spec.plastic}"></div>
      <div class="bp-face bp-cap top" style="background:${m.spec.plastic}"></div>
      <div class="bp-face bp-cap bottom" style="background:${m.spec.plastic}"></div>
    </div>`;
  }

  // Only the boxes around each shelf's selected game exist (NEAR on each side), so a shelf of thousands of games
  // stays quick: the others are made as they come near and dropped as they move away.
  const NEAR = 40;
  function build() {
    const keep = rows.length ? rows[ri]?.games[sel[ri]]?.title : null, keepLabel = rows[ri]?.label;
    rows = collect();
    el('bp-empty').classList.toggle('hidden', rows.length > 0);
    world.innerHTML = '';
    pulled = null;
    returning.clear();
    if (!rows.length) { el('bp-info').innerHTML = ''; return; }
    // Come back to the same shelf and game, or start on the first shelf
    ri = Math.max(0, rows.findIndex(r => r.label === keepLabel));
    sel = rows.map((r, i) => Math.max(0, i === ri && keep ? r.games.findIndex(g => g.title === keep) : 0));
    const shelves = document.createElement('div');
    shelves.className = 'bp-shelves';
    rows.forEach((r, i) => {
      r.dims = r.games.map(dims);
      // Where each flat spine starts, so a move only places the boxes near the selection (not every game)
      r.prefix = new Float64Array(r.dims.length + 1);
      r.dims.forEach((m, j) => { r.prefix[j + 1] = r.prefix[j] + m.d + 3; });
      const tallest = r.dims.reduce((h, m) => Math.max(h, m.h), 0);
      const row = document.createElement('div');
      row.className = 'bp-row';
      r.height = tallest + 92; // kept, so laying the shelves out never has to measure them
      row.style.height = `${r.height}px`;
      row.innerHTML = `<div class="bp-label"><b>${esc(r.label)}</b><span>${r.games.length.toLocaleString()} ${r.games.length === 1 ? 'game' : 'games'}</span></div>
        <div class="bp-track"></div><div class="bp-plank"><i class="bp-plank-top"></i><i class="bp-plank-front"></i></div>`;
      row._slots = new Map();
      shelves.appendChild(row);
    });
    world.appendChild(shelves);
    update(true);
  }
  function makeSlot(row, i, j) {
    const g = rows[i].games[j], m = rows[i].dims[j], slot = document.createElement('div');
    slot.className = 'bp-slot';
    slot.dataset.r = i; slot.dataset.i = j;
    slot.innerHTML = `<div class="bp-pose" style="width:${m.w}px;height:${m.h}px;--w:${m.w}px;--h:${m.h}px;--d:${m.d}px">${spineHTML(g, m, 'flat')}</div>`;
    Object.assign(slot, { _g: g, _m: m });
    row._slots.set(j, slot);
    row.querySelector('.bp-track').appendChild(slot);
    return slot;
  }

  // Turns a slot's flat spine into a 3D box (pulled out) or back again. Only the box that was just put back
  // animates; any older one still on its way back snaps into place, so boxes never pile up when moving quickly.
  const returning = new Set();
  function flatten(slot) {
    clearTimeout(slot._t);
    returning.delete(slot);
    const pose = slot.firstElementChild;
    pose.classList.remove('back');
    pose.style.transition = 'none';
    pose.style.transform = '';
    pose.innerHTML = spineHTML(slot._g, slot._m, 'flat');
    pose.offsetWidth;
    pose.style.transition = '';
  }
  function pull(slot) {
    if (pulled === slot) return;
    for (const r of returning) if (r !== slot) flatten(r);
    if (pulled) {
      const old = pulled, pose = old.firstElementChild;
      if (pose.querySelector('.bp-box')) {
        pose.classList.add('back');
        pose.style.transform = 'rotateY(90deg)';
        pose.querySelector('.bp-box').classList.remove('sway');
        returning.add(old);
        clearTimeout(old._t);
        old._t = setTimeout(() => { if (pulled !== old) flatten(old); }, SWAP_BACK);
      }
    }
    pulled = slot;
    if (!slot) return;
    clearTimeout(slot._t);
    returning.delete(slot);
    const pose = slot.firstElementChild;
    pose.classList.remove('back');
    if (!pose.querySelector('.bp-box')) {
      pose.style.transition = 'none';
      pose.style.transform = 'rotateY(90deg)';
      pose.innerHTML = boxHTML(slot._g, slot._m);
      pose.offsetWidth; // start the slide from the spine-out pose
      pose.style.transition = '';
    }
    pose.style.transform = 'translateZ(140px) translateY(-24px) rotateY(-12deg)';
    pose.querySelector('.bp-box')?.classList.add('sway');
  }

  // While moving quickly (holding the d-pad, or several presses in a row) boxes aren't pulled out: the selected
  // spine just lifts a little, and the box comes out once the movement stops.
  let browsing = false, browseTimer = 0, lastMove = 0;
  function moved() {
    const now = performance.now(), quick = now - lastMove < 200;
    lastMove = now;
    clearTimeout(browseTimer);
    if (quick) {
      browsing = true;
      browseTimer = setTimeout(() => { browsing = false; update(); }, 170);
    }
  }

  function update(instant) {
    // A delayed redraw (after quick moves) can arrive once Big Picture has closed: nothing to draw then
    const shelves = world.firstElementChild;
    if (!on || !rows.length || !shelves) return;
    if (instant) world.classList.add('still');
    let y = 0, focusY = 0;
    [...shelves.children].forEach((row, i) => {
      const focused = i === ri;
      row.classList.toggle('dim', !focused);
      const r = rows[i], pick = sel[i], from = Math.max(0, pick - NEAR), to = Math.min(pick + NEAR, r.dims.length - 1);
      for (const [j, slot] of row._slots) {
        if ((j < from || j > to) && slot !== pulled && !returning.has(slot)) { slot.remove(); row._slots.delete(j); }
      }
      // The pulled-out box is wider than a spine; the boxes after it move along by the difference
      const opened = focused && !browsing, mp = r.dims[pick];
      const width = (j, m) => opened && j === pick ? m.w + 90 : m.d + 3;
      const extra = mp ? width(pick, mp) - (mp.d + 3) : 0;
      const xAt = j => r.prefix[j] + (j > pick ? extra : 0);
      const cx = mp ? xAt(pick) + width(pick, mp) / 2 : 0;
      for (let j = from; j <= to; j++) if (!row._slots.has(j)) makeSlot(row, i, j);
      for (const [j, slot] of row._slots) {
        const m = r.dims[j], picked = focused && j === pick, out = picked && !browsing, W = width(j, m);
        slot.style.left = `${xAt(j)}px`;
        slot.style.width = `${W}px`;
        const pose = slot.firstElementChild;
        pose.style.left = `${(W - m.w) / 2}px`;
        // A flat spine faces front as it is; a 3D box shows its spine when turned a quarter
        if (!out && slot !== pulled && !returning.has(slot)) pose.style.transform = picked ? 'translateZ(30px) translateY(-14px)' : '';
      }
      row.querySelector('.bp-track').style.transform = `translateX(${-cx}px)`;
      if (focused) focusY = y + rows[i].height * .56;
      y += rows[i].height;
    });
    shelves.style.transform = `translateY(${innerHeight * .44 - focusY}px)`;
    pull(browsing ? null : shelves.children[ri]._slots.get(sel[ri]) || null);
    if (instant) requestAnimationFrame(() => requestAnimationFrame(() => world.classList.remove('still')));
    info();
  }

  function info() {
    clearTimeout(artTimer);
    artTimer = setTimeout(fetchMissingArt, 400);
    const g = current();
    if (!g) return;
    const r = rows[ri];
    el('bp-info').innerHTML = `<div class="bp-where"><span class="bp-chip">${esc(g.platform)}</span>${esc(r.label)} · ${sel[ri] + 1} / ${r.games.length}${favorites.has(g.title) ? ' · <b class="bp-fav">★ Favorite</b>' : ''}</div>
      <h1>${esc(name(g))}</h1>
      <div class="bp-meta"><span>${esc(hrs(0, playSeconds(g)))} played</span><span>Last played: ${esc(lastPlayedText(g.lastPlayed))}</span>${g.info?.year ? `<span>${esc(g.info.year)}</span>` : ''}</div>`;
    el('bp-tabs').innerHTML = rows.map((row, i) => `<button type="button" data-row="${i}" class="${i === ri ? 'on' : ''}">${esc(row.label === 'Recently played' ? 'Recent' : row.label)}</button>`).join('');
    el('bp-tabs').querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    // The background: the game's hero image or cover, blurred, cross-faded
    const src = g.hero || g.screenshots?.[0] || g.cover;
    const [a, b] = bgFlip ? ['bp-bg-a', 'bp-bg-b'] : ['bp-bg-b', 'bp-bg-a'];
    if (el(b).dataset.src !== (src || '')) {
      bgFlip = !bgFlip;
      el(a).dataset.src = src || '';
      el(a).style.backgroundImage = src ? url(src) : '';
      el(a).classList.add('on');
      el(b).classList.remove('on');
    }
  }
  const current = () => rows[ri]?.games[sel[ri]];

  // ---------- Box scans ----------
  // Games whose box scans were never looked up get them in the background, one at a time, shelf by shelf, so the
  // spines turn into the real ones. The desktop app saves what it finds (or that there is nothing) in the library,
  // so each game is only looked up once. It carries on when Big Picture is closed.
  let artQueue = [], artBusy = false, artTimer = 0, artNow = '';
  // Only games near the selection are looked up (ART_NEAR on each side, nearest first), and the list follows the
  // selection, so a shelf of thousands never queues thousands of downloads.
  const ART_NEAR = 15;
  function fetchMissingArt() {
    if (!window.arcade?.caseArt || !rows.length) return;
    const r = rows[ri], at = sel[ri], want = [];
    for (let d = 0; d <= ART_NEAR; d++) for (const j of d ? [at + d, at - d] : [at]) {
      const g = r.games[j];
      if (g && !g.caseArt && g.title !== artNow && !want.includes(g.title)) want.push(g.title); // not the one downloading now
    }
    artQueue = want;
    artStatus();
    if (!artBusy) nextArt();
  }
  async function nextArt() {
    const title = artQueue.shift();
    if (!title) { artBusy = false; artNow = ''; artStatus(); return; }
    artNow = title;
    artBusy = true;
    try {
      const found = await window.arcade.caseArt(title, false);
      const game = games.find(x => x.title === title);
      if (game && found) { game.caseArt = found; repaint(game); }
    } catch (error) { console.warn(`Box scans for ${title}:`, error); }
    artStatus();
    setTimeout(nextArt, 250);
  }
  function artStatus() {
    const left = artQueue.length + (artBusy ? 1 : 0);
    el('bp-art').textContent = left ? `Getting box art · ${left} left` : '';
  }
  // Redraws a game's boxes on the shelves with its new scans.
  function repaint(game) {
    if (!on) return;
    for (const slot of world.querySelectorAll('.bp-slot')) {
      if (slot._g !== game) continue;
      const pose = slot.firstElementChild, box = pose.querySelector('.bp-box');
      if (box) {
        pose.innerHTML = boxHTML(game, slot._m);
        pose.querySelector('.bp-box').classList.toggle('sway', box.classList.contains('sway'));
      } else pose.innerHTML = spineHTML(game, slot._m, 'flat');
    }
  }

  // ---------- Moving ----------
  function move(dx, dy) {
    if (!rows.length) return;
    if (dy) ri = Math.max(0, Math.min(rows.length - 1, ri + dy));
    if (dx) sel[ri] = Math.max(0, Math.min(rows[ri].games.length - 1, sel[ri] + dx));
    moved();
    update();
  }
  function inspect() { const g = current(); if (g && window.openInspect) window.openInspect(g.title); }
  function play() { const g = current(); if (g) launch(g.title); }

  let fullBefore;
  function open() {
    if (on) return;
    on = true;
    document.body.classList.add('bp-on');
    root.classList.remove('hidden');
    build();
    fetchMissingArt();
    hints();
    const clock = () => { el('bp-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    clock(); clockTimer = setInterval(clock, 10000);
    root.focus?.();
    // Big Picture fills the screen; closing it puts the window back how it was.
    fullBefore = window.arcade?.setFullscreen?.(true).catch(console.error);
  }
  function close() {
    if (!on) return;
    if (panelOn) { panelOn = false; el('bp-panel').classList.add('hidden'); }
    on = false;
    clearInterval(clockTimer);
    root.classList.add('hidden');
    document.body.classList.remove('bp-on');
    world.innerHTML = '';
    fullBefore?.then(was => { if (was === false && !on) window.arcade.setFullscreen(false).catch(console.error); });
  }
  // The hints show the controller's own buttons after a controller was used, and keys after the keyboard or mouse.
  // ---------- Shelves panel ----------
  let panelOn = false, panelAt = 0, panelChanged = false;
  function openPanel() {
    panelOn = true; panelAt = 0; panelChanged = false;
    el('bp-panel').classList.remove('hidden');
    drawPanel();
  }
  function closePanel() {
    panelOn = false;
    el('bp-panel').classList.add('hidden');
    if (panelChanged) build();
    hints();
  }
  function drawPanel() {
    const list = allConsoles();
    panelAt = Math.max(0, Math.min(list.length - 1, panelAt));
    el('bp-panel-list').innerHTML = list.map((p, i) => {
      const count = p === RECENT ? recentShown().length : games.filter(g => gameConsoles(g).includes(p)).length;
      return `<button type="button" class="${i === panelAt ? 'at' : ''}" data-shelf="${esc(p)}"><i class="bp-tick ${hiddenShelves.has(p) ? '' : 'on'}"></i><span>${esc(p)}</span><small>${count.toLocaleString()}</small></button>`;
    }).join('');
    el('bp-panel-list').querySelector('.at')?.scrollIntoView({ block: 'nearest' });
    const allOn = list.every(p => !hiddenShelves.has(p));
    el('bp-panel-all').innerHTML = `${pad.active ? padGlyph('X') : '<kbd class="bp-key">A</kbd>'}${allOn ? 'UNTICK ALL' : 'TICK ALL'}`;
    el('bp-panel-hint').innerHTML = hintItem('A', 'SHOW / HIDE', 'Enter') + hintItem('X', allOn ? 'UNTICK ALL' : 'TICK ALL', 'A') + hintItem('B', 'DONE', 'Esc');
  }
  function saveShelves() {
    try { localStorage.setItem('arcade.bpHidden', JSON.stringify([...hiddenShelves])); } catch {}
    panelChanged = true;
    drawPanel();
  }
  // Untick all (to then tick just a few), or tick all again
  function toggleAllShelves() {
    const list = allConsoles(), allOn = list.every(p => !hiddenShelves.has(p));
    for (const p of list) allOn ? hiddenShelves.add(p) : hiddenShelves.delete(p);
    saveShelves();
  }
  function toggleShelf(p) {
    hiddenShelves.has(p) ? hiddenShelves.delete(p) : hiddenShelves.add(p);
    try { localStorage.setItem('arcade.bpHidden', JSON.stringify([...hiddenShelves])); } catch {}
    panelChanged = true;
    drawPanel();
  }
  function panelKey(k) {
    const list = allConsoles();
    if (k === 'up') panelAt = Math.max(0, panelAt - 2);
    else if (k === 'down') panelAt = Math.min(list.length - 1, panelAt + 2);
    else if (k === 'left') panelAt = Math.max(0, panelAt - 1);
    else if (k === 'right') panelAt = Math.min(list.length - 1, panelAt + 1);
    else if (k === 'all') return toggleAllShelves();
    else if (k === 'toggle') return toggleShelf(list[panelAt]);
    else if (k === 'close') return closePanel();
    else return;
    drawPanel();
  }
  el('bp-panel-list').addEventListener('click', e => { const b = e.target.closest('[data-shelf]'); if (b) { panelAt = allConsoles().indexOf(b.dataset.shelf); toggleShelf(b.dataset.shelf); } });
  el('bp-panel').addEventListener('click', e => { if (e.target.id === 'bp-panel') closePanel(); });
  el('bp-shelves-button').addEventListener('click', openPanel);
  for (const bar of ['bp-hints', 'bp-panel-hint']) {
    el(bar).addEventListener('click', e => { const b = e.target.closest('[data-hint]'); if (b) { e.stopPropagation(); padPress(b.dataset.hint); } });
  }
  el('bp-panel-all').addEventListener('click', toggleAllShelves);

  // A hint: the controller's button or the key, and what it does. Clicking it does the same.
  const hintItem = (button, text, keyName) => `<button type="button" class="bp-hint" data-hint="${button}">${pad.active ? padGlyph(button) : `<kbd class="bp-key">${keyName}</kbd>`}${text}</button>`;
  function hints() {
    el('bp-hints').innerHTML = `<span class="bp-hint-pair"><button type="button" class="bp-hint" data-hint="LB" title="Shelf above">${pad.active ? padGlyph('LB') : '<kbd class="bp-key">↑</kbd>'}</button><button type="button" class="bp-hint" data-hint="RB" title="Shelf below">${pad.active ? padGlyph('RB') : '<kbd class="bp-key">↓</kbd>'}</button>SHELF</span><span class="bp-gap"></span>`
      + hintItem('A', 'OPEN', 'Enter') + hintItem('X', 'PLAY', 'Space') + hintItem('Y', 'SHELVES', 'S') + hintItem('B', 'EXIT', 'Esc');
  }

  // ---------- Controller or keyboard ----------
  // Shared with inspect.js: window.pad says whether a controller was used last and which kind,
  // window.padGlyph draws a button the way that controller labels it.
  const pad = window.pad = { active: false, playstation: false };
  // Controller buttons as small drawings: PlayStation's outlined symbols, Xbox's coloured letters, shoulder
  // buttons as tabs, and the stick and d-pad as little pictures of themselves.
  const FACE = 'cx="12" cy="12" r="11" fill="#1b1c20" stroke="rgba(255,255,255,.18)"';
  const PS_FACE = {
    A: '<path d="M7.5 7.5l9 9M16.5 7.5l-9 9" stroke="#7da9ff" stroke-width="2" stroke-linecap="round"/>',
    B: '<circle cx="12" cy="12" r="5" fill="none" stroke="#ff6b6b" stroke-width="2"/>',
    X: '<rect x="7.3" y="7.3" width="9.4" height="9.4" rx="1" fill="none" stroke="#f08ad6" stroke-width="2"/>',
    Y: '<path d="M12 6.6l5.4 9.4H6.6z" fill="none" stroke="#3fd6a4" stroke-width="2" stroke-linejoin="round"/>'
  };
  const XB_FACE = { A: '#5fd35f', B: '#ff5a52', X: '#3d9cff', Y: '#ffc23d' };
  const svg = (w, body) => `<svg viewBox="0 0 ${w} 24" width="${w}" height="24" aria-hidden="true">${body}</svg>`;
  const tab = text => svg(34, `<rect x="1" y="4" width="32" height="16" rx="5" fill="#2c2e33" stroke="rgba(255,255,255,.2)"/><text x="17" y="16" text-anchor="middle" font-size="10" font-weight="800" fill="#fff" font-family="Segoe UI, Arial, sans-serif">${text}</text>`);
  window.padGlyph = b => {
    const ps = pad.playstation;
    let body;
    if (PS_FACE[b]) body = ps ? svg(24, `<circle ${FACE}/>${PS_FACE[b]}`)
      : svg(24, `<circle ${FACE}/><text x="12" y="16.5" text-anchor="middle" font-size="13" font-weight="800" fill="${XB_FACE[b]}" font-family="Segoe UI, Arial, sans-serif">${b}</text>`);
    else if (b === 'LB' || b === 'RB') body = tab(ps ? (b === 'LB' ? 'L1' : 'R1') : b);
    else if (b === 'Start') body = ps ? tab('≡') : svg(24, `<circle ${FACE}/><path d="M8 9h8M8 12h8M8 15h8" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/>`);
    else if (b === 'stick') body = svg(24, '<circle cx="12" cy="12" r="10" fill="#2c2e33" stroke="rgba(255,255,255,.25)"/><circle cx="12" cy="12" r="5.5" fill="#45484f"/><text x="12" y="15" text-anchor="middle" font-size="8" font-weight="800" fill="#fff" font-family="Segoe UI, Arial, sans-serif">L</text>');
    else if (b === 'dpad') body = svg(24, '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="#2c2e33" stroke="rgba(255,255,255,.3)" stroke-linejoin="round"/><path d="M12 5.5l1.6 2h-3.2zM12 18.5l1.6-2h-3.2zM5.5 12l2-1.6v3.2zM18.5 12l-2-1.6v3.2z" fill="#fff"/>');
    else body = esc(b);
    return `<i class="pad-glyph">${body}</i>`;
  };
  function padMode(active, playstation = pad.playstation) {
    if (pad.active === active && pad.playstation === playstation) return;
    Object.assign(pad, { active, playstation });
    document.body.classList.toggle('pad-mode', active);
    if (on) hints();
    dispatchEvent(new Event('arcade:padmode'));
  }
  addEventListener('mousemove', e => { if (pad.active && (e.movementX || e.movementY)) padMode(false); });
  addEventListener('keydown', e => { if (pad.active && e.isTrusted) padMode(false); }, true);

  // ---------- Input ----------
  const blocked = () => !on || document.querySelector('dialog[open]') || window.bootScreen?.active();
  addEventListener('keydown', e => {
    if (blocked()) return;
    const k = e.key;
    if (panelOn) {
      const what = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'toggle', ' ': 'toggle', a: 'all', A: 'all', Escape: 'close', Backspace: 'close', s: 'close', S: 'close' }[k];
      if (what) { e.preventDefault(); e.stopImmediatePropagation(); panelKey(what); }
      return;
    }
    if (k === 's' || k === 'S') { e.preventDefault(); openPanel(); return; }
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], PageUp: [0, -1], PageDown: [0, 1] };
    if (dirs[k]) { e.preventDefault(); move(...dirs[k]); }
    else if (k === 'Home' || k === 'End') { e.preventDefault(); move(k === 'Home' ? -1e6 : 1e6, 0); }
    else if (k === 'Enter') { e.preventDefault(); inspect(); }
    else if (k === ' ') { e.preventDefault(); play(); }
    else if (k === 'Escape' || k === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); close(); }
  }, true);
  // A click on the chosen box opens Inspect a moment later, so a double-click can play instead
  let clickTimer = 0;
  world.addEventListener('click', e => {
    const slot = e.target.closest('.bp-slot');
    if (!slot) return;
    const r = +slot.dataset.r, i = +slot.dataset.i;
    clearTimeout(clickTimer);
    if (r === ri && i === sel[ri]) clickTimer = setTimeout(inspect, 250);
    else { ri = r; sel[r] = i; update(); }
  });
  world.addEventListener('dblclick', e => { if (e.target.closest('.bp-slot')) { clearTimeout(clickTimer); play(); } });
  let wheelAt = 0;
  root.addEventListener('wheel', e => {
    if (panelOn) return; // the panel's list scrolls normally
    e.preventDefault();
    if (performance.now() - wheelAt < 60) return;
    wheelAt = performance.now();
    // Shift+wheel changes shelf (Chromium turns it into deltaX); otherwise the bigger direction moves along the shelf
    if (e.shiftKey) move(0, Math.sign(e.deltaY || e.deltaX));
    else move(Math.sign(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY), 0);
  }, { passive: false });
  el('bp-tabs').addEventListener('click', e => { const b = e.target.closest('[data-row]'); if (b) { ri = +b.dataset.row; update(); } });
  world.addEventListener('load', e => {
    const img = e.target;
    if (img.tagName === 'IMG' && img.naturalWidth > img.naturalHeight) img.classList.add('turned');
  }, true);
  let resizeTimer = 0;
  addEventListener('resize', () => { if (on) { clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 150); } });

  // Controller. Start (or the home button) opens Big Picture from anywhere in Arcade. While the Inspect view is
  // open the buttons are passed on to it as keys: A opens the case, B goes back, X takes the disc out,
  // Y reads the manual, LB turns the case over, and the d-pad turns it.
  // In the desktop app the pads are read natively (controller.rs) and arrive as "arcade:pad" events, with the
  // d-pad already repeating while held; in a plain browser the Gamepad API is polled instead.
  function key(target, k) { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); }
  const DIRS = { left: [-1, 0, 'ArrowLeft'], right: [1, 0, 'ArrowRight'], up: [0, -1, 'ArrowUp'], down: [0, 1, 'ArrowDown'] };
  function padPress(n) {
    // The launch screen is up: A or B closes it (the game still starts), nothing else goes underneath
    if (window.bootScreen?.active()) { if (n === 'A' || n === 'B') window.bootScreen.stop(); return; }
    const dialog = document.querySelector('dialog[open]');
    if (!on) { if ((n === 'Start' || n === 'Home') && !dialog) open(); return; }
    if (dialog?.id === 'inspect' && window.inspectPad) { window.inspectPad(n); return; }
    if (panelOn) { panelKey({ up: 'up', down: 'down', left: 'left', right: 'right', A: 'toggle', X: 'all', B: 'close', Y: 'close', Start: 'close' }[n]); return; }
    if (n === 'Y' && !dialog) { openPanel(); return; }
    // Other dialogs (Play's emulator-or-recomp choice): the d-pad moves between buttons, A presses, B closes.
    // Made-up key presses can't do that, the browser ignores them for focus and clicks.
    if (dialog && (DIRS[n] || n === 'A' || n === 'B')) {
      const buttons = [...dialog.querySelectorAll('button:not([disabled])')].filter(b => b.offsetParent);
      const at = buttons.indexOf(document.activeElement);
      if (n === 'B') dialog.close();
      else if (n === 'A') (at >= 0 ? buttons[at] : buttons[0])?.click();
      else if (buttons.length) buttons[at < 0 ? 0 : (at + (DIRS[n][0] + DIRS[n][1] > 0 ? 1 : buttons.length - 1)) % buttons.length].focus();
      return;
    }
    if (dialog) {
      const target = dialog.contains(document.activeElement) ? document.activeElement : dialog;
      const k = DIRS[n]?.[2] || { A: 'Enter', B: 'Escape', X: 'd', Y: 'm', LB: 'f' }[n];
      if (k) key(target, k);
      return;
    }
    if (DIRS[n]) move(DIRS[n][0], DIRS[n][1]);
    else if (n === 'A') inspect();
    else if (n === 'X') play();
    else if (n === 'B' || n === 'Start') close();
    else if (n === 'LB') move(0, -1);
    else if (n === 'RB') move(0, 1);
  }
  if (window.arcade?.onPad) {
    window.arcade.onPad(p => { padMode(true, !!p.playstation); padPress(p.button); });
    // The home button also brings the window to the front (controller.rs)
    window.arcade.onHomeButton?.(() => { padMode(true); padPress('Home'); }); // a controller's button: its glyphs
  } else {
    const repeat = {}, held = {};
    const poll = t => {
      const gp = [...(navigator.getGamepads?.() || [])].find(Boolean);
      if (gp) {
        const b = i => !!gp.buttons[i]?.pressed, ax = gp.axes;
        if (gp.buttons.some(x => x.pressed) || ax.some(a => Math.abs(a) > .5)) padMode(true, /054c|dualsense|dualshock|wireless controller/i.test(gp.id));
        ['A', 'B', 'X', 'Y', 'LB', 'RB'].forEach((n, i) => { if (b(i) && !held[n]) padPress(n); held[n] = b(i); });
        for (const [n, i] of [['Start', 9], ['Home', 16]]) { if (b(i) && !held[n]) padPress(n); held[n] = b(i); }
        const down = { left: b(14) || ax[0] < -.5, right: b(15) || ax[0] > .5, up: b(12) || ax[1] < -.5, down: b(13) || ax[1] > .5 };
        for (const [n, d] of Object.entries(down)) {
          if (!d) { repeat[n] = 0; continue; }
          if (!repeat[n]) { padPress(n); repeat[n] = t + 380; }
          else if (t > repeat[n]) { padPress(n); repeat[n] = t + (n === 'up' || n === 'down' ? 220 : 90); }
        }
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  }

  document.getElementById('bigpicture-button')?.addEventListener('click', open);
  // A game changed while Big Picture is open (app.js): its art and details are redrawn; when it was played the
  // shelves are laid out again (Recently played moves), a moment later and once for several changes.
  let rebuildTimer = 0;
  function refresh(title, played) {
    if (!on) return;
    const g = games.find(x => x.title === title);
    if (g) repaint(g);
    if (played) { clearTimeout(rebuildTimer); rebuildTimer = setTimeout(() => { if (on && !panelOn) build(); }, 300); }
    else info();
  }
  window.bigPicture = { open, close, refresh };
})();

// Big Picture: the library as shelves of game boxes, one shelf per console, made for a TV and a controller.
// Boxes stand spine-out; the selected one slides off the shelf and turns to show its cover. Only that box is built
// in 3D, the others are small flat pictures and only exist while on screen, so big libraries stay smooth. Opening a box uses the Inspect view.
// Uses app.js globals (games, platforms, recent, favorites, esc, paletteFor, sideName, hrs, playSeconds,
// lastPlayedText, launch) and inspect.js's openInspect / caseSpecFor.
(() => {
  const root = document.createElement('div');
  root.id = 'bigpicture';
  root.className = 'bp hidden';
  root.tabIndex = -1; // so it can take the focus from the desktop page's inputs
  root.innerHTML = `
    <div class="bp-bgs" id="bp-bgs"></div><div class="bp-shade"></div>
    <div class="bp-stage" id="bp-stage"><div class="bp-world" id="bp-world"></div></div>
    <header class="bp-top"><div class="bp-logo brand"><svg viewBox="0 0 28 28" width="26" height="26" aria-hidden="true"><path class="b1" d="M3 4h5v20H3z"/><path class="b2" d="M10 8h5v16h-5z"/><path class="b3" d="m17.2 7.6 4.8-1.3 4.7 17.4-4.9 1.3z"/></svg>Arcade</div><nav class="bp-tabs" id="bp-tabs"></nav><button type="button" class="bp-shelves-button" id="bp-look-button"></button><button type="button" class="bp-shelves-button" id="bp-shelves-button">Shelves</button><div class="bp-art" id="bp-art"></div><div class="bp-clock" id="bp-clock"></div></header>
    <section class="bp-home" id="bp-home"><div class="bp-walls" id="bp-walls"></div><div class="bp-veil"></div><div class="bp-show" id="bp-show"></div><nav class="bp-menu" aria-label="Consoles"><div id="bp-menu"></div></nav></section>
    <section class="bp-info" id="bp-info"></section>
    <footer class="bp-hints" id="bp-hints"></footer>
    <div class="bp-panel hidden" id="bp-panel"><div class="bp-panel-card"><span class="bp-panel-eyebrow">Shelves</span><div class="bp-panel-head"><h2>Choose the consoles to show</h2><button type="button" class="bp-panel-all" id="bp-panel-all"></button></div><div class="bp-panel-list" id="bp-panel-list"></div><div class="bp-panel-hint" id="bp-panel-hint"></div></div></div>
    <div class="bp-empty hidden" id="bp-empty">Nothing on the shelves. Add games in Settings, or press Y / S to choose the consoles to show.</div>`;
  document.body.appendChild(root);
  const el = id => document.getElementById(id), world = el('bp-world');

  let on = false, rows = [], ri = 0, sel = [], clockTimer = 0;

  // ---------- Shelves ----------
  // Consoles the player unticked in the Shelves panel (saved per PC)
  let hiddenShelves = new Set();
  try { hiddenShelves = new Set((JSON.parse(localStorage.getItem('arcade.bpHidden')) || []).filter(p => typeof p === 'string')); } catch {}
  const RECENT = 'Recently played';
  const recentGames = () => recent.map(t => byTitle().get(t)).filter(Boolean);
  // What the Recently played shelf shows: its games on consoles whose shelves aren't hidden
  const recentShown = () => recentGames().filter(g => !hiddenShelves.has(g.platform));
  // The shelves the panel lists: Recently played (when there is something in it), then each console
  function allConsoles() {
    const have = new Set(games.flatMap(gameConsoles));
    return [...(recentGames().length ? [RECENT] : []), ...[...new Set([...pinnedConsoles, ...platforms, ...have])].filter(p => have.has(p))];
  }
  function collect() {
    const out = [], byPlatform = {};
    const rec = recentShown();
    if (rec.length && !hiddenShelves.has(RECENT)) out.push({ label: RECENT, games: rec });
    for (const g of games) for (const p of gameConsoles(g)) (byPlatform[p] ||= []).push(g);
    const order = [...new Set([...pinnedConsoles, ...platforms, ...Object.keys(byPlatform)])]; // pinned consoles first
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

  // A box: its front and spine are pictures made ahead of time, so nothing pops in while it turns. The back is never seen.
  function boxHTML(g, m) {
    const p = paletteFor(g), a = artOf(g), drawn = !(a.full || a.front || g.cover);
    return `<div class="bp-face bp-front"><div class="drawn-front" style="--c1:${p[0]};--c2:${p[1]}">${drawn ? `<span>${esc(m.spec.label || g.platform)}</span><b>${esc(name(g))}</b>` : ''}</div><canvas></canvas><i class="bp-sheen"></i></div>
      <canvas class="bp-face bp-spine side"></canvas>
      <div class="bp-face bp-edge side" style="background:${m.spec.plastic}"></div>
      <div class="bp-face bp-cap top" style="background:${m.spec.plastic}"></div>
      <div class="bp-face bp-cap bottom" style="background:${m.spec.plastic}"></div>`;
  }

  // ---------- Spine pictures ----------
  // Every spine is one small canvas. The big scans and covers are opened off the main thread, cut down to the few
  // pixels a spine needs, and kept that small, so nothing large is ever decoded while the shelves move.
  const thumbs = new Map(), jobs = new Map();
  let working = 0;
  const dpr = () => Math.min(2, devicePixelRatio || 1);
  // What a spine shows: which picture, which part of it, and at what size
  function spineArt(g, m) {
    const a = artOf(g), k = dpr(), w = Math.max(1, Math.round(m.d * k)), h = Math.round(m.h * k);
    const kind = a.full ? 'full' : a.spine ? 'spine' : g.cover ? 'cover' : '';
    const src = a.full || a.spine || g.cover;
    return { kind, src, w, h, key: kind && `${kind}|${w}|${h}|${src}` };
  }
  async function bitmapOf(src, options) {
    try { return await createImageBitmap(await (await fetch(src)).blob(), options); }
    catch { const img = new Image(); img.src = src; await img.decode(); return createImageBitmap(img, options); } // pictures from the web
  }
  async function cut({ kind, src, w, h }, m) {
    const big = await bitmapOf(src), W = big.width, H = big.height, out = document.createElement('canvas'), c = out.getContext('2d');
    try {
      const small = (sx, sy, sw, sh, tw, th) => createImageBitmap(big, Math.round(sx), Math.round(sy), Math.max(1, Math.round(sw)), Math.max(1, Math.round(sh)), { resizeWidth: tw, resizeHeight: th, resizeQuality: 'medium' });
      const put = picture => { c.drawImage(picture, 0, 0); picture.close(); };
      if (kind === 'cover') { // a square from the middle of the cover
        const s = Math.min(W, H);
        out.width = out.height = w;
        put(await small((W - s) / 2, (H - s) / 2, s, s, w, w));
      } else if (kind === 'full') {
        const total = m.w * 2 + m.d;
        out.width = w; out.height = h;
        put(await small(W * m.w / total, 0, W * m.d / total, H, w, h));
      } else if (kind === 'front' || kind === 'sleeve') { // the cover, or the front part of a full printed sleeve
        const total = m.w * 2 + m.d, left = kind === 'sleeve' ? W * (m.w + m.d) / total : 0, room = W - left;
        const s = kind === 'sleeve' ? 0 : Math.min(room / w, H / h), sw = s ? w * s : room, sh = s ? h * s : H;
        out.width = w; out.height = h;
        c.imageSmoothingQuality = 'high';
        c.drawImage(big, left + (room - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, w, h);
      } else if (W > H) { // a spine scanned lying down is stood up
        out.width = w; out.height = h;
        c.translate(w, 0); c.rotate(Math.PI / 2);
        put(await small(0, 0, W, H, h, w));
      } else {
        const s = Math.min(W / w, H / h), sw = w * s, sh = h * s;
        out.width = w; out.height = h;
        put(await small((W - sw) / 2, (H - sh) / 2, sw, sh, w, h));
      }
    } finally { big.close(); }
    return out;
  }
  // The nearest spines first; a picture whose spine has left the shelf again is not opened at all
  function work() {
    while (working < (browsing ? 2 : 4) && jobs.size) {
      let best = null, far = Infinity;
      for (const job of jobs.values()) {
        const r = rows[job.i];
        if (r !== job.row || !r.el || !r.slots.has(job.j)) { jobs.delete(job.art.key); continue; }
        const d = Math.abs(job.i - ri) * 1000 + Math.abs(job.j - sel[job.i]);
        if (d < far) { far = d; best = job; }
      }
      if (!best) return;
      jobs.delete(best.art.key);
      working++;
      cut(best.art, best.m).catch(() => null).then(picture => {
        working--;
        thumbs.set(best.art.key, picture);
        if (thumbs.size > 1500) thumbs.delete(thumbs.keys().next().value);
        const slot = best.row.slots.get(best.j);
        if (slot && picture) paintSpine(slot, best.row.games[best.j], best.m);
        if (on) work();
      });
    }
  }
  // The fronts of the selected game and its neighbours, at the size they are shown
  const fronts = new Map();
  function frontOf(g, m) {
    const a = artOf(g), src = a.full || a.front || g.cover;
    if (!src) return null;
    const k = dpr() * 1.1, art = { kind: a.full ? 'sleeve' : 'front', src, w: Math.round(m.w * k), h: Math.round(m.h * k) }, key = `${art.w}|${art.h}|${src}`;
    let front = fronts.get(key);
    if (!front) {
      front = { picture: null };
      front.ready = cut(art, m).then(picture => (front.picture = picture)).catch(() => null);
      fronts.set(key, front);
      if (fronts.size > 40) fronts.delete(fronts.keys().next().value);
    }
    return front;
  }
  function paintBox(box, g, m) {
    box.pose.innerHTML = boxHTML(g, m);
    paintSpine(box.pose.querySelector('.bp-spine'), g, m);
    const front = frontOf(g, m), canvas = box.pose.querySelector('.bp-front canvas');
    if (!front) return;
    const show = () => { const p = front.picture; if (!p) return; canvas.width = p.width; canvas.height = p.height; canvas.getContext('2d').drawImage(p, 0, 0); canvas.classList.add('on'); };
    if (front.picture) { canvas.style.transition = 'none'; show(); } else front.ready.then(show);
  }
  const FONT = '"Archivo", "Segoe UI", Arial, sans-serif';
  function paintSpine(canvas, g, m) {
    const art = spineArt(g, m), { w, h } = art, k = dpr(), picture = thumbs.get(art.key);
    canvas.width = w; canvas.height = h; // also clears it
    const c = canvas.getContext('2d');
    if (picture && art.kind !== 'cover') c.drawImage(picture, 0, 0);
    else {
      const p = paletteFor(g), fill = c.createLinearGradient(0, 0, 0, h);
      fill.addColorStop(0, p[0]); fill.addColorStop(1, p[1]);
      c.fillStyle = fill; c.fillRect(0, 0, w, h);
      // Text runs down the spine
      const write = (text, y, room, size, weight, colour) => {
        c.save();
        c.translate(w / 2, y); c.rotate(Math.PI / 2);
        c.font = `${weight} ${size * k}px ${FONT}`; c.fontStretch = 'semi-condensed';
        c.fillStyle = colour; c.textBaseline = 'middle';
        if (c.measureText(text).width > room) { while (text.length > 1 && c.measureText(`${text}…`).width > room) text = text.slice(0, -1); text = `${text.trimEnd()}…`; }
        const width = c.measureText(text).width;
        c.fillText(text, 0, size * k * .06);
        c.restore();
        return width;
      };
      const small = Math.max(7, Math.min(10, m.d * .3)), big = Math.max(8, Math.min(17, m.d * .48)), pad = 6 * k;
      const label = m.spec.label || g.platform;
      c.font = `800 ${small * k}px ${FONT}`; c.fontStretch = 'semi-condensed';
      const band = Math.min(h * .34, c.measureText(label).width + pad * 2);
      c.fillStyle = m.spec.plastic; c.fillRect(0, 0, w, band);
      write(label, pad, band - pad * 1.5, small, 800, m.spec.light ? 'rgba(0,0,0,.7)' : 'rgba(255,255,255,.78)');
      const foot = g.cover ? w : 0;
      write(name(g), band + pad, h - band - foot - pad * 2, big, 800, '#fff');
      if (picture) c.drawImage(picture, 0, h - w);
    }
    c.fillStyle = 'rgba(255,255,255,.1)'; c.fillRect(0, 0, k, h);
    c.fillStyle = 'rgba(0,0,0,.4)'; c.fillRect(w - k, 0, k, h);
    return art;
  }

  // ---------- Drawing the shelves ----------
  // Only what is on screen exists: the shelves around the selected one, and on each the spines that fit the window.
  // The spines of a shelf are flat and move as one layer; just the boxes that are out are 3D.
  // Everything moves on the same spring: as one box closes the next opens by exactly as much, so the room they take
  // stays the same and the shelf around them only glides along. Holding a direction leafs through the boxes.
  const GAP = 90, STIFF = 13;
  const spring = (x = 0, to = x) => ({ x, v: 0, to });
  let Y = spring(), frame = 0, last = 0;
  function build() {
    const keep = rows.length ? rows[ri]?.games[sel[ri]]?.title : null, keepLabel = rows[ri]?.label;
    rows = collect();
    el('bp-empty').classList.toggle('hidden', rows.length > 0);
    world.innerHTML = '<div class="bp-shelves"></div>';
    jobs.clear();
    tabsFor = -1; menuFor = null;
    if (!rows.length) { el('bp-info').innerHTML = ''; el('bp-tabs').innerHTML = ''; el('bp-home').classList.add('hidden'); return; }
    el('bp-home').classList.remove('hidden');
    // Come back to the same shelf and game, or start on the first shelf
    ri = Math.max(0, rows.findIndex(r => r.label === keepLabel));
    sel = rows.map((r, i) => Math.max(0, i === ri && keep ? r.games.findIndex(g => g.title === keep) : 0));
    let y = 0;
    for (const r of rows) {
      r.dims = r.games.map(dims);
      // Where each spine starts, so a move only looks at the ones near the selection
      r.prefix = new Float64Array(r.dims.length + 1);
      r.dims.forEach((m, j) => { r.prefix[j + 1] = r.prefix[j] + m.d + 3; });
      r.height = r.dims.reduce((h, m) => Math.max(h, m.h), 0) + 92;
      r.y = y; y += r.height;
      r.el = null; r.slots = new Map(); r.boxes = new Map(); r.X = spring(); r.lit = spring(.38);
    }
    update(true);
  }
  // ---------- The consoles, one at a time ----------
  // What Big Picture opens with, unless its shelves were chosen instead: the consoles' logos in a list, the chosen
  // one's picture large in front of a wall of its games. Opening it goes to its shelf, and back comes here again.
  let home = false, menuFor = null, homeAt = -1, wallTimer = 0, wallNow = null;
  const LOOKS = { consoles: ['One console at a time', 'The console on a wall of its games, then its shelf'], shelves: ['Shelves', 'Every shelf at once, box by box'] };
  let bpLook = 'consoles';
  try { const saved = localStorage.getItem('arcade.bpLook'); if (LOOKS[saved]) bpLook = saved; } catch {}
  function setHome(yes) {
    home = yes;
    root.classList.toggle('at-home', yes);
    el('bp-look-button').classList.toggle('hidden', !yes && bpLook === 'consoles'); // from a shelf, back goes to the consoles
    el('bp-shelves-button').textContent = yes ? 'Choose consoles' : 'Shelves';
    hints();
  }
  function setLook(look) {
    if (!LOOKS[look]) return;
    bpLook = look;
    try { localStorage.setItem('arcade.bpLook', look); } catch {}
    looks();
    if (on) { setHome(look === 'consoles'); homeAt = -1; update(true); }
  }
  // Settings, and the button at the top of Big Picture
  function looks() {
    const box = document.getElementById('bp-looks');
    if (box) box.innerHTML = Object.entries(LOOKS).map(([id, [title, about]]) => `<button type="button" class="look${id === bpLook ? ' on' : ''}" data-bp-look="${id}" aria-pressed="${id === bpLook}"><span class="look-view"><img src="consoles/look-${id}.webp" alt=""></span><b>${title}</b><small>${about}</small></button>`).join('');
    el('bp-look-button').textContent = bpLook === 'consoles' ? 'Switch to shelves' : 'Switch to consoles';
  }
  document.addEventListener('click', e => { const b = e.target.closest?.('[data-bp-look]'); if (b) setLook(b.dataset.bpLook); });
  el('bp-look-button').addEventListener('click', () => { setLook(bpLook === 'consoles' ? 'shelves' : 'consoles'); el('bp-look-button').blur(); });

  function drawHome(instant) {
    const menu = el('bp-menu'), r = rows[ri], p = r.label, recentRow = p === RECENT;
    if (menuFor !== rows) {
      menuFor = rows; homeAt = -1;
      menu.innerHTML = rows.map((x, i) => `<button type="button" data-row="${i}" tabindex="-1" aria-label="${esc(x.label)}">${x.label === RECENT ? `<span class="c-name">${RECENT}</span>` : consoleLogo(x.label)}</button>`).join('');
    }
    if (homeAt === ri) return;
    menu.children[homeAt]?.classList.remove('on');
    const from = homeAt;
    homeAt = ri;
    menu.children[ri].classList.add('on');
    menu.style.transition = instant ? 'none' : '';
    menu.style.setProperty('--at', ri);
    root.style.setProperty('--c', recentRow ? 'oklch(.5 .02 260)' : consoleColour(p));
    // Its picture: a photo, or the box of its best known game where there is none
    const list = recentRow ? r.games.slice(0, 18) : (shownGames[p] || []), cover = list.find(g => g.cover)?.cover, photo = !recentRow && consolePhoto(p, true);
    const facts = [recentRow ? '' : consoleFacts(p), `${r.games.length.toLocaleString()} ${r.games.length === 1 ? 'game' : 'games'}`].filter(Boolean);
    el('bp-show').innerHTML = `<div class="bp-photo ${ri < from ? 'up' : 'down'}">${photo ? `<img src="${photo}" alt="">` : cover ? `<img class="cover" src="${esc(cover)}" alt="">` : '<svg class="bp-nopic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-pad"/></svg>'}</div><p>${facts.map(f => `<span>${f}</span>`).join('')}</p>`;
    for (const d of [1, -1, 2]) { const n = rows[ri + d]; if (n && consolePhoto(n.label, true)) new Image().src = consolePhoto(n.label, true); }
    // The wall follows when the list stops: the small one from the shelf at once if it is made, then a sharp one
    clearTimeout(wallTimer);
    const items = wallPictures(list);
    const swap = url => {
      if (!on || homeAt !== ri || rows[ri]?.label !== p) return;
      const old = wallNow;
      wallNow = null;
      if (url) {
        wallNow = document.createElement('i');
        wallNow.style.backgroundImage = `url("${url}")`;
        el('bp-walls').append(wallNow);
        wallNow.offsetWidth;
        wallNow.classList.add('on');
      }
      if (old) { old.classList.remove('on'); setTimeout(() => old.remove(), 700); }
    };
    wallNow?.classList.remove('on');
    wallTimer = setTimeout(() => {
      walls.wall(items, 1500, 1000, 200).ready.then(swap);
      for (const d of [1, -1]) { const n = rows[ri + d]; if (n) walls.wall(wallPictures(n.label === RECENT ? n.games.slice(0, 18) : shownGames[n.label]), 1500, 1000, 200); }
    }, instant ? 0 : 170);
  }
  function enterShelf() { if (rows.length) { setHome(false); update(true); fetchMissingArt(); } }
  function backHome() { cancelAnimationFrame(frame); frame = 0; setHome(true); homeAt = -1; drawHome(true); }

  function makeRow(r, i) {
    const row = document.createElement('div');
    row.className = 'bp-row';
    row.style.cssText = `height:${r.height}px;top:${r.y}px`;
    row.innerHTML = `<div class="bp-label"><b>${esc(r.label)}</b><span>${r.games.length.toLocaleString()} ${r.games.length === 1 ? 'game' : 'games'}</span></div>
      <div class="bp-plank"><i class="bp-plank-top"></i><i class="bp-plank-front"></i></div><div class="bp-track"><div class="bp-spines"></div></div>`;
    r.el = row; r.track = row.querySelector('.bp-track'); r.spines = row.querySelector('.bp-spines');
    row.dataset.r = i;
    r.slots = new Map(); r.boxes = new Map();
    r.X.x = r.X.to; r.X.v = 0;
    r.lit = spring(i === ri ? 1 : .38);
    r.spines.style.opacity = r.lit.x;
    place(r);
    world.firstElementChild.append(row);
  }
  const dropRow = r => { r.el.remove(); r.el = r.track = r.spines = null; r.slots = new Map(); r.boxes = new Map(); };
  // How far each box really is: slow to leave and slow to arrive, and together always as open as one box
  const ease = o => { o = Math.max(0, Math.min(1, o)); return o * o * (3 - 2 * o); };
  function share(r) {
    let all = 0, eased = 0;
    for (const b of r.boxes.values()) { all += b.open.x; eased += b.u = ease(b.open.x); }
    if (eased) for (const b of r.boxes.values()) b.u *= ease(all) / eased;
  }
  // How much wider an open box is than its spine, and where things stand with the boxes as open as they are now
  const extra = (r, j) => r.dims[j].w + GAP - r.dims[j].d - 3;
  const spineX = (r, j) => { let x = r.prefix[j]; for (const [k, b] of r.boxes) if (k < j) x += extra(r, k) * b.u; return x; };
  // The view follows a point on the closed shelf; passing an open box it takes that box's width along
  function camera(r) {
    let x = r.X.x;
    for (const [k, b] of r.boxes) x += extra(r, k) * b.u * Math.max(0, Math.min(1, (r.X.x - r.prefix[k]) / (r.dims[k].d + 3)));
    return x;
  }
  const place = r => { r.track.style.transform = `translate3d(${-camera(r).toFixed(2)}px,0,0)`; };
  function poseSpine(r, j, canvas) {
    const x = spineX(r, j);
    if (Math.abs((canvas._x ?? 1e9) - x) > .04) { canvas._x = x; canvas.style.transform = `translate(${x.toFixed(2)}px,0)`; }
    const gone = r.boxes.has(j);
    if (canvas._gone !== gone) { canvas._gone = gone; canvas.style.visibility = gone ? 'hidden' : ''; }
  }
  // An open box turned to show its cover, a closed one standing exactly where its spine is; in between it comes
  // forward while it turns. Once open it sways a little, growing from nothing, so there is never a jump.
  function poseBox(r, j, b, now) {
    const o = b.u, m = r.dims[j], calm = Math.max(0, Math.min(1, b.sway));
    const x = spineX(r, j) + (m.d + 3 + extra(r, j) * o) / 2 - m.w / 2 - 1.5 * (1 - o);
    const z = -m.w / 2 * (1 - o) + 130 * o + 40 * Math.sin(Math.PI * Math.max(0, Math.min(1, o))), t = (now - b.since) / 1000;
    const turn = 90 * (1 - o) - 11 * o + Math.sin(t * .85) * 7 * calm, tilt = Math.sin(t * .85 + .9) * 1.6 * calm;
    b.el.style.transform = `translate3d(${x.toFixed(2)}px,${(-20 * o).toFixed(2)}px,${z.toFixed(2)}px) rotateX(${tilt.toFixed(3)}deg) rotateY(${turn.toFixed(3)}deg)`;
    b.shadow.style.transform = `translateX(${(x + m.w / 2).toFixed(2)}px) scaleX(${(m.w * (.25 + .8 * o) / 100).toFixed(3)})`;
    b.shadow.style.opacity = Math.max(0, o * o).toFixed(3);
  }
  function makeSpine(r, i, j) {
    const canvas = document.createElement('canvas'), m = r.dims[j], g = r.games[j];
    canvas.className = 'bp-slot';
    canvas.dataset.i = j;
    canvas.style.cssText = `width:${m.d}px;height:${m.h}px`;
    const art = paintSpine(canvas, g, m);
    poseSpine(r, j, canvas);
    r.slots.set(j, canvas);
    r.spines.append(canvas);
    if (art.key && !thumbs.has(art.key)) jobs.set(art.key, { art, m, row: r, i, j });
  }
  // The first and last spine near the window, wherever the shelf is on its way to
  function reach(r) {
    const room = innerWidth * .62, a = Math.min(r.X.x, r.X.to) - room - GAP - 400, b = Math.max(r.X.x, r.X.to) + room;
    const find = x => { let lo = 0, hi = r.dims.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; r.prefix[mid] <= x ? lo = mid : hi = mid - 1; } return lo; };
    return [find(a), find(b)];
  }
  // Makes the missing spines from the selection outwards, a few milliseconds' worth per frame. True when done.
  function fill(r, i, until) {
    const [from, to] = reach(r), at = Math.max(from, Math.min(to, sel[i]));
    for (const [j, canvas] of r.slots) if (j < from || j > to) { canvas.remove(); r.slots.delete(j); }
    for (let d = 0; at - d >= from || at + d <= to; d++) for (const j of d ? [at + d, at - d] : [at]) {
      if (j < from || j > to || r.slots.has(j)) continue;
      if (performance.now() > until) return false;
      makeSpine(r, i, j);
    }
    return true;
  }
  function advance(s, dt, fine = .2) {
    const d = s.x - s.to;
    if (Math.abs(d) < fine && Math.abs(s.v) < fine * 13) { if (!d) return false; s.x = s.to; s.v = 0; return true; }
    const t = (s.v + STIFF * d) * dt, e = Math.exp(-STIFF * dt);
    s.v = (s.v - STIFF * t) * e;
    s.x = s.to + (d + t) * e;
    return true;
  }
  function moveRow(r, dt, now) {
    let moving = advance(r.X, dt), opening = false, alive = false;
    if (advance(r.lit, dt, .003)) { moving = true; r.spines.style.opacity = r.lit.x.toFixed(3); for (const b of r.boxes.values()) b.el.style.setProperty('--lit', r.lit.x.toFixed(3)); }
    for (const [j, b] of r.boxes) {
      if (advance(b.open, dt, .0008)) opening = true;
      if (!b.open.to && b.open.x < .01) { // back on the shelf: its spine takes over, in the very same place
        r.boxes.delete(j); b.el.remove(); b.shadow.remove(); opening = true; continue;
      }
      if (covered) continue;
      if (b.open.to && b.open.x > .97) b.sway = Math.min(1, b.sway + dt / 1.6);
      else b.sway = Math.max(0, b.sway - dt * 6);
      if (b.open.to) alive = true;
    }
    if (opening) share(r);
    if (moving || opening) place(r);
    if (opening) for (const [j, canvas] of r.slots) poseSpine(r, j, canvas);
    if (opening || alive) for (const [j, b] of r.boxes) poseBox(r, j, b, now);
    return moving || opening || alive;
  }
  function tick(now) {
    frame = 0;
    if (!on || home || !rows.length) return;
    const dt = Math.max(0, Math.min(.04, (now - last) / 1000 || 0)), until = performance.now() + 5;
    last = now;
    let busy = advance(Y, dt);
    if (busy) world.firstElementChild.style.transform = `translate3d(0,${-Y.x.toFixed(2)}px,0)`;
    // The shelves in the window, or about to be
    const top = Math.min(Y.x, Y.to) - innerHeight * .25, bottom = Math.max(Y.x, Y.to) + innerHeight * 1.2;
    const near = [];
    rows.forEach((r, i) => {
      const seen = i === ri || (r.y + r.height > top && r.y < bottom);
      if (!seen) { if (r.el) dropRow(r); return; }
      near.push(i);
    });
    near.sort((a, b) => Math.abs(a - ri) - Math.abs(b - ri));
    for (const i of near) {
      const r = rows[i];
      if (!r.el) {
        if (i !== ri && performance.now() > until) { busy = true; continue; }
        makeRow(r, i);
        r.el.classList.toggle('dim', i !== ri);
      }
      if (moveRow(r, dt, now)) busy = true;
      if (!fill(r, i, until)) busy = true;
    }
    work();
    if (busy) frame = requestAnimationFrame(tick); else last = 0;
  }
  let covered = false; // the Inspect view is open over the shelves
  const wake = () => { if (!frame) { last = performance.now(); frame = requestAnimationFrame(tick); } };

  // Takes the selected box out and sends any other back
  function pull(instant) {
    rows.forEach((r, i) => { if (r.el) for (const [j, b] of r.boxes) b.open.to = i === ri && j === sel[i] ? 1 : 0; });
    const r = rows[ri], j = sel[ri], m = r.dims[j], g = r.games[j];
    if (!r.boxes.has(j)) {
      const el = document.createElement('div'), shadow = document.createElement('i');
      el.className = 'bp-out';
      el.dataset.i = j;
      el.style.cssText = `width:${m.w}px;height:${m.h}px;--w:${m.w}px;--h:${m.h}px;--d:${m.d}px;--lit:${r.lit.x}`;
      shadow.className = 'bp-under';
      const b = { el, pose: el, shadow, open: spring(instant ? 1 : 0, 1), sway: 0, since: performance.now() };
      paintBox(b, g, m);
      r.boxes.set(j, b);
      share(r);
      r.track.append(shadow, el);
      const canvas = r.slots.get(j);
      if (canvas) poseSpine(r, j, canvas);
    }
    // The neighbours' covers, ready before they are needed
    for (const d of [1, -1, 2, -2, 3, -3, 4, -4]) { const n = r.games[j + d]; if (n) frontOf(n, r.dims[j + d]); }
    const below = rows[ri + 1], above = rows[ri - 1];
    for (const [n, i] of [[below, ri + 1], [above, ri - 1]]) if (n) frontOf(n.games[sel[i]], n.dims[sel[i]]);
  }

  // While moving quickly the colours, the backdrop and downloads wait until the movement stops
  let browsing = false, browseTimer = 0, lastMove = 0;
  function moved() {
    const now = performance.now(), quick = now - lastMove < 240;
    lastMove = now;
    clearTimeout(browseTimer);
    if (quick) {
      browsing = true;
      browseTimer = setTimeout(() => { browsing = false; info(); }, 200);
    }
  }

  function update(instant) {
    // A delayed redraw (after quick moves) can arrive once Big Picture has closed: nothing to draw then
    if (!on || !rows.length || !world.firstElementChild) return;
    if (home) return drawHome(instant);
    const aim = (s, to, room) => {
      s.to = to;
      if (instant) { s.x = to; s.v = 0; }
      else if (Math.abs(s.x - to) > room) s.x = to + Math.sign(s.x - to) * room; // a long jump only shows its end
    };
    aim(Y, rows[ri].y + rows[ri].height * .56 - innerHeight * .44, innerHeight * 1.5);
    rows.forEach((r, i) => {
      const m = r.dims[sel[i]];
      const to = r.prefix[sel[i]] + (m.d + 3) / 2;
      if (!r.el) { r.X.to = r.X.x = to; r.X.v = 0; return; }
      aim(r.X, to, innerWidth);
    });
    if (instant) world.firstElementChild.style.transform = `translate3d(0,${-Y.x.toFixed(2)}px,0)`;
    if (!rows[ri].el) makeRow(rows[ri], ri);
    pull(instant);
    rows.forEach((r, i) => {
      r.lit.to = i === ri ? 1 : .38;
      if (!r.el) return;
      r.el.classList.toggle('dim', i !== ri);
      if (instant) { r.lit.x = r.lit.to; r.spines.style.opacity = r.lit.x; }
      place(r);
      for (const [j, canvas] of r.slots) poseSpine(r, j, canvas);
      for (const [j, b] of r.boxes) poseBox(r, j, b, performance.now());
    });
    wake();
    info();
  }

  // ---------- The selected game ----------
  let lookTimer = 0, tabsFor = -1, infoFor = null;
  function info() {
    clearTimeout(artTimer);
    artTimer = setTimeout(fetchMissingArt, 400);
    const g = current();
    if (!g) return;
    const r = rows[ri];
    el('bp-info').classList.toggle('calm', !browsing);
    if (infoFor === g && !browsing && el('bp-info').firstChild) { afterMove(g); return; }
    infoFor = g;
    el('bp-info').innerHTML = `<div class="bp-where"><span class="bp-chip">${esc(g.platform)}</span>${r.label === g.platform ? '' : `${esc(r.label)} · `}${(sel[ri] + 1).toLocaleString()} / ${r.games.length.toLocaleString()}${favorites.has(g.title) ? ' · <b class="bp-fav">★ Favorite</b>' : ''}</div>
      <h1>${esc(name(g))}</h1>
      <div class="bp-meta"><span>${esc(hrs(0, playSeconds(g)))} played</span><span>Last played: ${esc(lastPlayedText(g.lastPlayed))}</span>${g.info?.year ? `<span>${esc(g.info.year)}</span>` : ''}</div>`;
    if (tabsFor !== ri) {
      const tabs = el('bp-tabs');
      if (tabsFor < 0) tabs.innerHTML = rows.map((row, i) => `<button type="button" data-row="${i}">${esc(row.label === RECENT ? 'Recent' : row.label)}</button>`).join('');
      else tabs.children[tabsFor]?.classList.remove('on');
      tabsFor = ri;
      const tab = tabs.children[ri];
      tab.classList.add('on');
      tabs.scrollTo({ left: tab.offsetLeft - tabs.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2 });
    }
    afterMove(g);
  }
  // The colour and the backdrop follow once the movement stops
  function afterMove(g) {
    clearTimeout(lookTimer);
    if (!browsing) lookTimer = setTimeout(() => look(g), 140);
  }
  // The backdrop is the game's art drawn very small and blurred once, then only stretched: no live blur to pay for
  let backdrop = null, lookAt = null;
  async function look(g) {
    lookAt = g;
    ambient.colour(g).then(colour => {
      if (on && lookAt === g && document.documentElement.dataset.theme === 'match') root.style.setProperty('--accent', colour);
    });
    const src = g.hero || g.screenshots?.[0] || g.cover || '';
    if (backdrop?._src === src) return;
    let next = null;
    if (src) {
      const small = await bitmapOf(src, { resizeWidth: 96, resizeQuality: 'medium' }).catch(() => null);
      if (!on || lookAt !== g) return;
      if (small) {
        next = document.createElement('canvas');
        next.className = 'bp-bg'; next.width = 64; next.height = 36;
        const c = next.getContext('2d'), k = Math.max(64 / small.width, 36 / small.height) * 1.12, w = small.width * k, h = small.height * k;
        c.filter = 'blur(2.5px) saturate(1.7) brightness(.55)';
        c.drawImage(small, (64 - w) / 2, (36 - h) / 2, w, h);
        small.close();
        next._src = src;
        el('bp-bgs').append(next);
        next.offsetWidth; // starts the fade
        next.classList.add('on');
      }
    }
    const old = backdrop;
    backdrop = next;
    if (old) { old.classList.remove('on'); setTimeout(() => old.remove(), 900); }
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
    if (!window.arcade?.caseArt || !rows.length || home) return;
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
    rows.forEach((r, i) => {
      for (const [j, canvas] of r.slots) {
        if (r.games[j] !== game) continue;
        const m = r.dims[j], art = paintSpine(canvas, game, m);
        if (art.key && !thumbs.has(art.key)) jobs.set(art.key, { art, m, row: r, i, j });
      }
    });
    rows.forEach(r => { for (const [j, b] of r.boxes) if (r.games[j] === game) paintBox(b, game, r.dims[j]); });
    work();
  }

  // ---------- Moving ----------
  function move(dx, dy) {
    if (!rows.length) return;
    if (home) { ri = Math.max(0, Math.min(rows.length - 1, ri + (dy || dx))); drawHome(); return; }
    if (dy) ri = Math.max(0, Math.min(rows.length - 1, ri + dy));
    if (dx) sel[ri] = Math.max(0, Math.min(rows[ri].games.length - 1, sel[ri] + dx));
    moved();
    update();
  }
  function inspect() {
    if (home) return enterShelf();
    const g = current();
    if (!g || !window.openInspect) return;
    window.openInspect(g.title);
    // The shelves rest while the box is being looked at
    covered = true;
    document.getElementById('inspect').addEventListener('close', () => { covered = false; wake(); }, { once: true });
  }
  function play() { if (home) return enterShelf(); const g = current(); if (g) launch(g.title); }
  // Back: from a shelf to the consoles, and from there out of Big Picture
  function back() { !home && bpLook === 'consoles' && rows.length ? backHome() : close(); }

  let fullBefore, behind = [];
  function open() {
    if (on) return;
    on = true;
    document.body.classList.add('bp-on');
    root.classList.remove('hidden');
    if (document.documentElement.dataset.theme !== 'match') root.style.removeProperty('--accent');
    setHome(bpLook === 'consoles'); homeAt = -1;
    build();
    fetchMissingArt();
    hints();
    looks();
    const clock = () => { el('bp-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
    clock(); clockTimer = setInterval(clock, 10000);
    // Tab stays in Big Picture: the page behind it can't take the focus
    behind = [...document.body.children].filter(x => x !== root && x.id !== 'boot' && x.tagName !== 'DIALOG' && !x.inert);
    for (const x of behind) x.inert = true;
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
    clearTimeout(browseTimer); clearTimeout(lookTimer); clearTimeout(wallTimer); clearTimeout(clickTimer);
    for (const x of behind) x.inert = false;
    behind = [];
    el('bp-walls').replaceChildren(); wallNow = null; browsing = false;
    cancelAnimationFrame(frame); frame = 0;
    for (const r of rows) { r.el = null; r.slots = new Map(); r.boxes = new Map(); }
    covered = false; infoFor = null; jobs.clear(); fronts.clear();
    world.innerHTML = '';
    currentPage === 'game' ? ambient.game(byTitle().get(currentGame)) : stageAmbient();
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
    el('bp-panel-all').innerHTML = `${pad.active ? padGlyph('X') : '<kbd class="bp-key">A</kbd>'}${allOn ? 'Untick all' : 'Tick all'}`;
    el('bp-panel-hint').innerHTML = hintItem('A', 'Show / hide', 'Enter') + hintItem('X', allOn ? 'Untick all' : 'Tick all', 'A') + hintItem('B', 'Done', 'Esc');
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
    if (!p) return; // no shelves to choose from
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
    if (home) {
      el('bp-hints').innerHTML = `<span class="bp-hint-pair">${pad.active ? padGlyph('dpad') : '<kbd class="bp-key">↑</kbd><kbd class="bp-key">↓</kbd>'} Console</span><span class="bp-gap"></span>` + hintItem('A', 'Show its games', 'Enter') + hintItem('Y', 'Choose consoles', 'S') + hintItem('B', 'Exit', 'Esc');
      return;
    }
    el('bp-hints').innerHTML = `<span class="bp-hint-pair"><button type="button" class="bp-hint" data-hint="LB" title="Shelf above">${pad.active ? padGlyph('LB') : '<kbd class="bp-key">↑</kbd>'}</button><button type="button" class="bp-hint" data-hint="RB" title="Shelf below">${pad.active ? padGlyph('RB') : '<kbd class="bp-key">↓</kbd>'}</button>Shelf</span><span class="bp-gap"></span>`
      + hintItem('A', 'Open', 'Enter') + hintItem('X', 'Play', 'Space') + hintItem('Y', 'Shelves', 'S') + hintItem('B', bpLook === 'consoles' ? 'Consoles' : 'Exit', 'Esc');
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
    if (on) { hints(); if (panelOn) drawPanel(); }
    dispatchEvent(new Event('arcade:padmode'));
  }
  addEventListener('mousemove', e => { if (pad.active && (e.movementX || e.movementY)) padMode(false); });
  addEventListener('keydown', e => { if (pad.active && e.isTrusted) padMode(false); }, true);

  // ---------- Input ----------
  const blocked = () => !on || document.querySelector('dialog[open]') || window.bootScreen?.active();
  addEventListener('keydown', e => {
    if (blocked()) return;
    const k = e.key;
    // A button reached with Tab takes Enter and Space itself
    if ((k === 'Enter' || k === ' ') && !panelOn && document.activeElement?.matches('#bigpicture button:focus-visible')) return;
    if (panelOn) {
      const what = { Tab: e.shiftKey ? 'left' : 'right', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'toggle', ' ': 'toggle', a: 'all', A: 'all', Escape: 'close', Backspace: 'close', s: 'close', S: 'close' }[k];
      if (what) { e.preventDefault(); e.stopImmediatePropagation(); panelKey(what); }
      return;
    }
    if (k === 's' || k === 'S') { e.preventDefault(); openPanel(); return; }
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], PageUp: [0, -1], PageDown: [0, 1] };
    if (dirs[k]) { e.preventDefault(); move(...dirs[k]); }
    else if (k === 'Home' || k === 'End') { e.preventDefault(); move(k === 'Home' ? -1e6 : 1e6, 0); }
    else if (k === 'Enter') { e.preventDefault(); inspect(); }
    else if (k === ' ') { e.preventDefault(); play(); }
    else if (k === 'Escape' || k === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); back(); }
  }, true);
  // A click on the chosen box opens Inspect a moment later, so a double-click can play instead
  let clickTimer = 0;
  world.addEventListener('click', e => {
    const row = e.target.closest('.bp-row'), slot = e.target.closest('.bp-slot'), box = e.target.closest('.bp-out');
    if (!row || (!slot && !box)) return;
    const r = +row.dataset.r, i = +(slot || box).dataset.i;
    clearTimeout(clickTimer);
    if (r === ri && i === sel[ri]) clickTimer = setTimeout(inspect, 250);
    else { ri = r; sel[r] = i; update(); }
  });
  world.addEventListener('dblclick', e => { if (e.target.closest('.bp-slot, .bp-out')) { clearTimeout(clickTimer); play(); } });
  let wheelAt = 0;
  root.addEventListener('wheel', e => {
    if (panelOn) return; // the panel's list scrolls normally
    e.preventDefault();
    if (performance.now() - wheelAt < 60) return;
    wheelAt = performance.now();
    if (home) return move(0, Math.sign(e.deltaY || e.deltaX));
    // Shift+wheel changes shelf (Chromium turns it into deltaX); otherwise the bigger direction moves along the shelf
    if (e.shiftKey) move(0, Math.sign(e.deltaY || e.deltaX));
    else move(Math.sign(Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY), 0);
  }, { passive: false });
  el('bp-tabs').addEventListener('click', e => { const b = e.target.closest('[data-row]'); if (b) { ri = +b.dataset.row; update(); } });
  // A click on a console in the list chooses it, a click on the chosen one or on its picture opens it
  el('bp-home').addEventListener('click', e => {
    const b = e.target.closest('[data-row]');
    if (b && +b.dataset.row !== ri) { ri = +b.dataset.row; drawHome(); }
    else if (b || e.target.closest('.bp-photo, .bp-show p')) enterShelf();
  });
  let resizeTimer = 0;
  addEventListener('resize', () => { if (on) { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (on) build(); }, 150); } });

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
    else if (n === 'B') back();
    else if (n === 'Start') close();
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
    if (g && !home) repaint(g);
    if (played) { clearTimeout(rebuildTimer); rebuildTimer = setTimeout(() => { if (!on) return; if (panelOn) { panelChanged = true; drawPanel(); } else build(); }, 300); }
    else if (!home) { infoFor = null; info(); }
  }
  looks();
  window.bigPicture = { open, close, refresh, looks };
})();

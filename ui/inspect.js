// Inspect: the game's case in 3D. Turn it over, open it, take out the disc or cartridge, and read the manual.
// Real box scans (GameTDB / LaunchBox) and manuals (Internet Archive) come from the desktop app. Without them the
// case is drawn from the cover, screenshots and description Arcade already has, so every game can be inspected.
(() => {
  // Case sizes in millimetres, the plastic's colours, and what's inside.
  const CASES = {
    'Switch': { w: 105, h: 170, d: 11, plastic: '#d7121c', inside: '#bf0f18', media: 'cart', cart: { w: 21, h: 31, color: '#2b2b2d', x: .6, y: .1 }, label: 'NINTENDO SWITCH' },
    'Switch 2': { w: 105, h: 170, d: 11, plastic: '#d7121c', inside: '#bf0f18', media: 'cart', cart: { w: 21, h: 31, color: '#b3121f', x: .6, y: .1 }, label: 'NINTENDO SWITCH 2' },
    '3DS': { w: 137, h: 125, d: 14, plastic: '#eeeeee', inside: '#dedede', light: true, media: 'cart', cart: { w: 35, h: 33, color: '#8d9196', x: .58, y: .12 }, label: 'NINTENDO 3DS' },
    'DS': { w: 137, h: 125, d: 14, plastic: '#1c1d21', inside: '#27282d', media: 'cart', cart: { w: 33, h: 35, color: '#62666c', x: .58, y: .12 }, label: 'NINTENDO DS' },
    'Wii U': { w: 135, h: 190, d: 14, plastic: '#1c8fd1', inside: '#177bb5', media: 'disc', disc: 120, label: 'Wii U' },
    'Wii': { w: 135, h: 190, d: 14, plastic: '#f2f2f2', inside: '#e2e2e2', light: true, media: 'disc', disc: 120, label: 'Wii' },
    'GameCube': { w: 136, h: 191, d: 14, plastic: '#1c1c1f', inside: '#26262a', media: 'disc', disc: 80, label: 'NINTENDO GAMECUBE' },
    // PS2 DVDs have a blue-purple data side; PS3 games come in shorter Blu-ray cases; Xbox 360 cases are green.
    'PS2': { w: 135, h: 190, d: 14, plastic: '#141416', inside: '#1f2024', media: 'disc', disc: 120, under: 'blue', label: 'PlayStation 2' },
    'PS3': { w: 135, h: 171, d: 13, plastic: '#121317', inside: '#1d1e23', media: 'disc', disc: 120, label: 'PlayStation 3' },
    'Xbox': { w: 135, h: 190, d: 14, plastic: '#131513', inside: '#1e211e', media: 'disc', disc: 120, label: 'XBOX' },
    'Xbox 360': { w: 135, h: 190, d: 14, plastic: '#4c9a2a', inside: '#3f8423', media: 'disc', disc: 120, label: 'XBOX 360' },
    // RetroArch consoles: cartridge games in cardboard boxes (or plastic clamshells for Sega), discs in jewel cases
    'NES': { w: 127, h: 178, d: 30, plastic: '#141414', inside: '#d9d4c7', media: 'cart', cart: { w: 120, h: 133, color: '#8d8d92', x: .03, y: .12 }, label: 'NES' },
    'Famicom Disk System': { w: 100, h: 125, d: 12, plastic: '#c9a227', inside: '#e8d9a8', light: true, media: 'cart', cart: { w: 76, h: 90, color: '#d4b13a', x: .12, y: .14 }, label: 'DISK SYSTEM' },
    'SNES': { w: 180, h: 128, d: 38, plastic: '#d6d6dc', inside: '#e6e4dc', light: true, media: 'cart', cart: { w: 136, h: 87, color: '#9fa0a8', x: .12, y: .16 }, label: 'SUPER NINTENDO' },
    'Satellaview': { w: 180, h: 128, d: 38, plastic: '#d6d6dc', inside: '#e6e4dc', light: true, media: 'cart', cart: { w: 64, h: 48, color: '#5a5f6a', x: .32, y: .3 }, label: 'SATELLAVIEW' },
    'N64': { w: 180, h: 128, d: 38, plastic: '#141414', inside: '#d9d4c7', media: 'cart', cart: { w: 116, h: 75, color: '#55565c', x: .18, y: .2 }, label: 'NINTENDO 64' },
    'Game Boy': { w: 127, h: 127, d: 28, plastic: '#5b5f99', inside: '#e6e4dc', media: 'cart', cart: { w: 57, h: 65, color: '#9a9aa0', x: .28, y: .22 }, label: 'GAME BOY' },
    'Game Boy Color': { w: 127, h: 127, d: 28, plastic: '#3f6fb4', inside: '#e6e4dc', media: 'cart', cart: { w: 57, h: 65, color: '#2b2b2f', x: .28, y: .22 }, label: 'GAME BOY COLOR' },
    'Game Boy Advance': { w: 127, h: 127, d: 28, plastic: '#3a2f6e', inside: '#e6e4dc', media: 'cart', cart: { w: 57, h: 35, color: '#55576a', x: .28, y: .35 }, label: 'GAME BOY ADVANCE' },
    'Virtual Boy': { w: 180, h: 128, d: 38, plastic: '#7d0d0d', inside: '#1b1b1b', media: 'cart', cart: { w: 70, h: 90, color: '#2b2b2b', x: .3, y: .14 }, label: 'VIRTUAL BOY' },
    'Genesis': { w: 135, h: 190, d: 22, plastic: '#141414', inside: '#1f1f22', media: 'cart', cart: { w: 110, h: 67, color: '#1b1b1b', x: .09, y: .3 }, label: 'GENESIS' },
    'Master System': { w: 135, h: 190, d: 22, plastic: '#141414', inside: '#1f1f22', media: 'cart', cart: { w: 100, h: 68, color: '#1b1b1b', x: .13, y: .3 }, label: 'MASTER SYSTEM' },
    'Game Gear': { w: 127, h: 127, d: 22, plastic: '#141414', inside: '#1f1f22', media: 'cart', cart: { w: 60, h: 50, color: '#1b1b1b', x: .26, y: .3 }, label: 'GAME GEAR' },
    'Sega 32X': { w: 135, h: 190, d: 22, plastic: '#141414', inside: '#1f1f22', media: 'cart', cart: { w: 110, h: 67, color: '#1b1b1b', x: .09, y: .3 }, label: '32X' },
    'PS1': { w: 142, h: 125, d: 10, plastic: '#0e0e10', inside: '#1a1a1d', media: 'disc', disc: 120, label: 'PlayStation' },
    'PC Engine': { w: 142, h: 125, d: 10, plastic: '#0e0e10', inside: '#1a1a1d', media: 'cart', cart: { w: 54, h: 85, color: '#c9c9cc', x: .31, y: .16 }, label: 'PC ENGINE' },
    'Atari 2600': { w: 140, h: 180, d: 38, plastic: '#141414', inside: '#d9d4c7', media: 'cart', cart: { w: 80, h: 95, color: '#1b1b1b', x: .21, y: .2 }, label: 'ATARI 2600' },
    'Arcade': { w: 135, h: 190, d: 14, plastic: '#1a1a1d', inside: '#26262a', media: 'disc', disc: 120, label: 'ARCADE' },
    'Neo Geo': { w: 140, h: 190, d: 45, plastic: '#111', inside: '#1f1f22', media: 'cart', cart: { w: 120, h: 125, color: '#1b1b1b', x: .07, y: .15 }, label: 'NEO GEO' },
    'Other': { w: 135, h: 190, d: 14, plastic: '#202023', inside: '#29292d', media: 'disc', disc: 120, label: '' }
  };
  const desktop = () => !!window.arcade?.caseArt;
  const canFindManuals = () => !!window.arcade?.manualSearch;

  const dlg = document.createElement('dialog');
  dlg.id = 'inspect';
  dlg.className = 'inspect';
  dlg.tabIndex = -1;
  dlg.innerHTML = `
    <div class="inspect-stage" id="inspect-stage">
      <div class="inspect-floor" id="inspect-floor"></div>
      <div class="inspect-turn" id="inspect-turn">
        <div class="case" id="inspect-case">
          <div class="tray">
            <div class="face back" id="inspect-back"></div>
            <div class="face inside right"><div class="hub"></div><div class="slot" id="inspect-slot"></div></div>
            <div class="side spine" id="inspect-spine"></div>
            <div class="side edge right"></div>
            <div class="side edge top"></div>
            <div class="side edge bottom"></div>
          </div>
          <div class="lid">
            <div class="face front" id="inspect-front"></div>
            <div class="face inside left"><i class="clip"></i><i class="clip low"></i><button type="button" class="booklet" id="inspect-booklet"></button></div>
          </div>
        </div>
      </div>
      <div class="media-view hidden" id="inspect-media"><div class="media-flip" id="inspect-media-flip"></div></div>
      <div class="reader hidden" id="inspect-reader"><div class="zoomer" id="inspect-zoomer"><div class="book" id="inspect-book"></div></div></div>
      <div class="manual-pick hidden" id="inspect-pick">
        <div class="pick-head"><span class="eyebrow">INTERNET ARCHIVE</span><h3>Find the manual</h3><p>Scanned manuals uploaded by collectors. Pick one to download its pages.</p></div>
        <form class="pick-search" id="inspect-pick-form"><input id="inspect-pick-query" autocomplete="off" spellcheck="false" aria-label="Game name"><button class="primary">SEARCH</button></form>
        <div class="pick-results" id="inspect-pick-results"></div>
      </div>
    </div>
    <div class="inspect-caption"><span class="inspect-state" id="inspect-state"></span><h2 id="inspect-title"></h2><p class="inspect-status" id="inspect-status"></p></div>
    <div class="inspect-bar" id="inspect-bar"></div>
    <div class="inspect-source" id="inspect-source"></div>
    <button type="button" class="inspect-close" id="inspect-close" title="Close (Esc)">✕</button>`;
  document.body.appendChild(dlg);
  const el = id => document.getElementById(id);

  let g = null, spec = CASES.Other, mode = 'closed', from = 'closed';
  let spinning = true;
  try { spinning = localStorage.getItem('arcade.discSpin') !== '0'; } catch {}
  let ry = -28, rx = 8, zoom = 1, mediaZoom = 1, flipped = false, size = { w: 0, h: 0, d: 0 };
  let art = {}, natural = {}, status = '', statusError = false, artBusy = false;
  let spread = 0, turning = false, bookZoom = 1, bookPan = { x: 0, y: 0 }, pickResults = null, pickBusy = false, manualBusy = null, resetRun = 0;

  // ---------- Which case, and what goes on it ----------
  function specFor(game) {
    let p = game.platform;
    if (p === 'GameCube / Wii') p = /^[GD]/.test(gameDetails[game.title]?.titleId || '') ? 'GameCube' : 'Wii';
    return CASES[p] || CASES.Other;
  }
  const url = u => `url("${String(u).replace(/["\\\n]/g, '\\$&')}")`;
  function loadSize(src) {
    if (!src) return Promise.resolve(null);
    if (natural[src]) return Promise.resolve(natural[src]);
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve(natural[src] = { w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }
  // The case's shape in millimetres. A full printed sleeve or a front scan sets the exact proportions.
  function shape() {
    const s = { w: spec.w, h: spec.h, d: spec.d };
    const full = art.full && natural[art.full];
    if (full) {
      const spine = full.h * (spec.d / spec.h), face = (full.w - spine) / 2;
      if (face > 0) return { w: s.h * face / full.h, h: s.h, d: s.h * spine / full.h };
    }
    const front = natural[art.front || g?.cover];
    if (front) {
      const ratio = front.w / front.h, want = s.w / s.h;
      if (ratio > want * .82 && ratio < want * 1.22) s.w = s.h * ratio;
    }
    return s;
  }
  function layout() {
    if (!g) return;
    const mm = shape();
    const open = mode !== 'closed';
    const scale = Math.min(innerHeight * .58 / mm.h, (innerWidth * (open ? .4 : .34)) / mm.w);
    size = { w: mm.w * scale, h: mm.h * scale, d: Math.max(6, mm.d * scale) };
    const c = el('inspect-case');
    c.style.setProperty('--w', `${size.w}px`);
    c.style.setProperty('--h', `${size.h}px`);
    c.style.setProperty('--d', `${size.d}px`);
    turn();
  }
  function turn() {
    const open = mode !== 'closed';
    const t = el('inspect-turn');
    // ry is a whole turn when open, so opening and closing never spin the case all the way round
    t.style.transform = open ? `scale(${zoom * .92}) rotateX(${rx}deg) rotateY(${ry}deg)` : `scale(${zoom}) rotateX(${rx}deg) rotateY(${ry}deg)`;
    const floor = el('inspect-floor');
    floor.style.width = `${(open ? size.w * 2 : size.w) * 1.15 * zoom}px`;
    floor.style.transform = `translateY(${size.h * zoom / 2 + 18}px)`;
  }

  function face(node, src, generated) {
    node.innerHTML = '';
    node.style.backgroundImage = src ? url(src) : '';
    node.style.backgroundSize = node.style.backgroundPosition = '';
    node.classList.toggle('drawn', !src);
    if (!src) node.innerHTML = generated;
  }
  function paint() {
    const c = el('inspect-case'), info = g.info || {}, p = paletteFor(g);
    c.style.setProperty('--plastic', spec.plastic);
    c.style.setProperty('--inside', spec.inside);
    c.classList.toggle('light', !!spec.light);
    const name = esc(info.name || g.title), label = esc(spec.label || g.platform);
    // Front
    const front = el('inspect-front');
    face(front, art.full ? null : (art.front || g.cover), `<div class="drawn-front" style="--c1:${p[0]};--c2:${p[1]}"><span>${label}</span><b>${name}</b></div>`);
    // Back: the scan, or the game's screenshots and description
    const shots = (g.screenshots || []).slice(0, 4).map(s => `<i style="background-image:${esc(url(s))}"></i>`).join('');
    const summary = esc((info.summary || '').slice(0, 420)) + ((info.summary || '').length > 420 ? '…' : '');
    face(el('inspect-back'), art.full ? null : art.back, `<div class="drawn-back"><b>${name}</b>${shots ? `<div class="drawn-shots">${shots}</div>` : ''}<p>${summary || 'No description yet. Get game info in Settings to fill the back of the box.'}</p><small>${[info.developer, info.publisher].filter(Boolean).map(esc).join(' · ')}</small><span>${label}</span></div>`);
    // Spine
    const spine = el('inspect-spine');
    face(spine, art.full ? null : art.spine, `<div class="drawn-spine"><span>${label}</span><b>${name}</b></div>`);
    const sp = natural[art.spine];
    if (!art.full && art.spine && sp && sp.w > sp.h) { spine.style.backgroundImage = ''; spine.innerHTML = `<img class="turned" src="${esc(art.spine)}" alt="">`; }
    // A full printed sleeve: back | spine | front, cut by background position
    if (art.full) {
      const all = 'calc(var(--w) * 2 + var(--d)) var(--h)';
      for (const [node, x] of [[el('inspect-back'), '0px'], [spine, 'calc(var(--w) * -1)'], [front, 'calc(var(--w) * -1 - var(--d))']]) {
        node.innerHTML = '';
        node.classList.remove('drawn');
        node.style.backgroundImage = url(art.full);
        node.style.backgroundSize = all;
        node.style.backgroundPosition = `${x} 0`;
      }
    }
    // Inside: the disc or cartridge, and the manual in the clips
    const slot = el('inspect-slot');
    slot.className = `slot ${spec.media}`;
    if (spec.media === 'disc') {
      slot.style.setProperty('--size', `${spec.disc / spec.w * 100}%`);
      slot.innerHTML = discHTML(false);
    } else {
      slot.style.setProperty('--cw', `${spec.cart.w / spec.w * 100}%`);
      slot.style.setProperty('--ch', `${spec.cart.h / spec.h * 100}%`);
      slot.innerHTML = cartHTML(false);
    }
    el('inspect-case').querySelector('.hub').classList.toggle('hidden', spec.media !== 'disc');
    const booklet = el('inspect-booklet'), cover = manualPages()[0];
    booklet.className = `booklet${cover ? '' : ' empty'}`;
    booklet.innerHTML = cover ? `<img src="${esc(cover)}" alt="">` : (canFindManuals() ? '<span>No manual yet<br><b>Find one</b></span>' : '<span>No manual</span>');
    booklet.title = cover ? 'Read the manual (M)' : 'Find the manual (M)';
    renderSource();
  }
  function discHTML(big) {
    const hole = spec.disc === 80 ? 9.5 : 6.4;
    const top = art.disc ? `<div class="disc-art" style="background-image:${esc(url(art.disc))}"></div>`
      : `<div class="disc-art drawn" style="background-image:${g.cover ? esc(url(g.cover)) : 'none'}"></div><div class="disc-ring"></div>`;
    return `<div class="disc-face top" style="--hole:${hole}%">${top}<div class="disc-shine"></div></div>${big ? `<div class="disc-face under${spec.under ? ` tint-${spec.under}` : ''}" style="--hole:${hole}%"></div>` : ''}`;
  }
  function cartHTML(big) {
    const color = spec.cart.color;
    const top = art.cart ? `<div class="cart-art" style="background-image:${esc(url(art.cart))}"></div>`
      : `<div class="cart-body" style="--cart:${color}"><div class="cart-label" style="background-image:${g.cover ? esc(url(g.cover)) : 'none'}"></div></div>`;
    return `<div class="cart-face top">${top}</div>${big ? `<div class="cart-face under" style="--cart:${color}"><div class="cart-pins"></div><span>${esc(spec.label)}</span></div>` : ''}`;
  }
  function manualPages() { return (g?.manual?.pages || []).filter(Boolean); }

  function renderSource() {
    const bits = [];
    if (art.source) bits.push(`Box scans from <button type="button" class="link-button" data-external="${esc(art.sourceUrl || '')}">${esc(art.source)}</button>`);
    else if (art.none) bits.push('No box scans found, so Arcade drew this case');
    if (desktop() && !artBusy) bits.push(`<button type="button" class="link-button" data-inspect="refresh">${art.source || art.none ? 'Look again' : 'Find box scans'}</button>`);
    if (g.manual) bits.push(`Manual from <button type="button" class="link-button" data-external="${esc(g.manual.url || '')}">${esc(g.manual.source || 'Internet Archive')}</button>${g.manual.missing ? ` (${g.manual.missing} page${g.manual.missing === 1 ? '' : 's'} missing, <button type="button" class="link-button" data-inspect="retry-manual">download them</button>)` : ''}`);
    if (g.manual && canFindManuals()) bits.push('<button type="button" class="link-button" data-inspect="change-manual">Choose another manual</button>', '<button type="button" class="link-button" data-inspect="remove-manual">Remove manual</button>');
    el('inspect-source').innerHTML = bits.join('<span class="sep">·</span>');
  }

  // ---------- Modes: closed, open, media (disc or cartridge out), manual, pick ----------
  const KEYS = {
    closed: () => [['p', 'P', 'Play'], ['drag', 'Drag', 'Turn'], ['wheel', 'Scroll', 'Zoom'], ['f', 'F', 'Turn over'], ['o', 'O', 'Open case'], ...manualKey(), ['esc', 'Esc', 'Close']],
    open: () => [['p', 'P', 'Play'], ['o', 'O', 'Close case'], ['d', 'D', spec.media === 'disc' ? 'Take out disc' : 'Take out cartridge'], ...manualKey(), ['esc', 'Esc', 'Close']],
    media: () => [['f', 'F', 'Turn over'], ...(spec.media === 'disc' ? [['s', 'S', spinning ? 'Stop spinning' : 'Spin'], ...(spinning ? [] : [['r', 'R', 'Reset position']])] : []), ['wheel', 'Scroll', 'Zoom'], ['esc', 'Esc', spec.media === 'disc' ? 'Put disc back' : 'Put cartridge back']],
    manual: () => [['arrows', '← →', 'Turn page'], ['wheel', 'Scroll', 'Zoom'], ...(canFindManuals() ? [['c', 'C', 'Other manual']] : []), ['esc', 'Esc', 'Put manual back']],
    pick: () => [['esc', 'Esc', 'Back']]
  };
  const manualKey = () => manualPages().length ? [['m', 'M', 'Read manual']] : canFindManuals() ? [['m', 'M', 'Find manual']] : [];
  // The same actions on a controller: [button, text, action key]. Shown instead of the keys after a controller
  // was used (bigpicture.js keeps window.pad and draws the buttons with window.padGlyph).
  const PAD = {
    closed: () => [['A', 'Open case', 'o'], ['X', 'Play', 'p'], ...padManual(), ['LB', 'Turn over', 'f'], ['stick', 'Turn'], ['B', 'Close', 'esc']],
    open: () => [['A', spec.media === 'disc' ? 'Take out disc' : 'Take out cartridge', 'd'], ['X', 'Play', 'p'], ...padManual(), ['B', 'Close case', 'esc']],
    media: () => [['LB', 'Turn over', 'f'], ...(spec.media === 'disc' ? [['Y', spinning ? 'Stop spinning' : 'Spin', 's'], ...(spinning ? [] : [['X', 'Reset position', 'r']])] : []), ['B', spec.media === 'disc' ? 'Put disc back' : 'Put cartridge back', 'esc']],
    manual: () => [['dpad', 'Turn page'], ...(canFindManuals() ? [['Y', 'Other manual', 'c']] : []), ['B', 'Put manual back', 'esc']],
    pick: () => [['dpad', 'Choose'], ['A', 'Select'], ['B', 'Back', 'esc']]
  };
  const padManual = () => manualKey().map(([key, , text]) => ['Y', text, key]);
  const usingPad = () => !!(window.pad?.active && window.padGlyph);
  // A controller button pressed while Inspect is open (sent by bigpicture.js)
  window.inspectPad = button => {
    if (!dlg.open) return;
    // The manual picker: the d-pad moves between its buttons (Search, View, Use this), A presses one
    if (mode === 'pick' && ['up', 'down', 'left', 'right', 'A'].includes(button)) {
      const list = [...el('inspect-pick').querySelectorAll('button:not([disabled])')].filter(b => b.offsetParent);
      const at = list.indexOf(document.activeElement);
      if (button === 'A') { (at >= 0 ? list[at] : el('inspect-pick').querySelector('[data-use]:not([disabled])'))?.click(); return; }
      const next = list[at < 0 ? 0 : (at + (button === 'down' || button === 'right' ? 1 : list.length - 1)) % list.length];
      next?.focus();
      next?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const arrows = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };
    if (arrows[button]) { dlg.dispatchEvent(new KeyboardEvent('keydown', { key: arrows[button], bubbles: true, cancelable: true })); return; }
    const hit = PAD[mode]().find(([b, , key]) => b === button && key);
    if (hit) actions[hit[2]]?.();
  };
  addEventListener('arcade:padmode', () => { if (dlg.open) renderBar(); });
  function renderBar() {
    if (usingPad()) {
      el('inspect-bar').innerHTML = PAD[mode]().map(([button, text, key]) => key
        ? `<button type="button" class="hint" data-key="${key}">${window.padGlyph(button)}${text}</button>`
        : `<span class="hint">${window.padGlyph(button)}${text}</span>`).join('');
      return;
    }
    el('inspect-bar').innerHTML = KEYS[mode]().map(([key, chip, text]) => {
      const passive = ['drag', 'wheel', 'arrows'].includes(key);
      return `<${passive ? 'span' : 'button type="button"'} class="hint" ${passive ? '' : `data-key="${key}"`}><kbd>${chip}</kbd>${text}</${passive ? 'span' : 'button'}>`;
    }).join('');
  }
  function caption() {
    const pages = g.manual?.pages?.length || 0;
    const states = {
      closed: 'CLOSED', open: 'OPEN', media: spec.media === 'disc' ? 'DISC' : 'CARTRIDGE', pick: 'MANUAL',
      manual: spread === 0 ? `COVER · ${pages} PAGES` : spread * 2 >= pages ? `PAGE ${pages} OF ${pages}` : `PAGES ${spread * 2}–${spread * 2 + 1} OF ${pages}`
    };
    el('inspect-state').textContent = states[mode];
    el('inspect-title').textContent = g.info?.name || g.title;
    el('inspect-status').textContent = status;
    el('inspect-status').classList.toggle('error', statusError);
  }
  function setMode(next) {
    // The manual picker is a detour: what it returns to is kept, and it is never returned to itself
    if (next !== mode && mode !== 'pick') from = mode;
    endDrag(); // a drag still held when the mode changes ends with it
    mode = next;
    const c = el('inspect-case');
    c.classList.toggle('open', ['open', 'media'].includes(mode) || (mode === 'manual' || mode === 'pick') && from !== 'closed');
    el('inspect-turn').classList.toggle('away', ['manual', 'pick', 'media'].includes(mode));
    el('inspect-floor').classList.toggle('away', ['manual', 'pick', 'media'].includes(mode));
    el('inspect-media').classList.toggle('hidden', mode !== 'media');
    el('inspect-reader').classList.toggle('hidden', mode !== 'manual');
    el('inspect-pick').classList.toggle('hidden', mode !== 'pick');
    el('inspect-slot').classList.toggle('taken', mode === 'media');
    el('inspect-booklet').classList.toggle('taken', mode === 'manual');
    if (mode === 'closed' || mode === 'open') { rx = mode === 'open' ? 6 : rx; layout(); }
    renderBar();
    caption();
  }
  function say(text, error = false) { status = text; statusError = error; caption(); }

  function turnOver() {
    if (mode === 'media') { flipped = !flipped; el('inspect-media').classList.toggle('flipped', flipped); return; }
    if (mode !== 'closed') return;
    ry = Math.round(ry / 180) * 180 + 180;
    turn();
  }
  function toggleOpen() {
    if (mode === 'closed') { ry = Math.round(ry / 360) * 360; setMode('open'); }
    else if (mode === 'open') { ry = Math.round(ry / 360) * 360 + 24; rx = 8; setMode('closed'); }
  }
  // Something that waits for the case to open: dropped when Inspect closes, or opens another game, before then
  let soonTimer = 0;
  const soon = fn => { clearTimeout(soonTimer); soonTimer = setTimeout(() => { if (g && dlg.open) fn(); }, 650); };
  function takeOut() {
    if (mode === 'closed') { toggleOpen(); soon(takeOut); return; }
    if (mode !== 'open') return;
    flipped = false;
    mediaZoom = 1;
    el('inspect-media').style.setProperty('--zoom', 1);
    const view = el('inspect-media'), flip = el('inspect-media-flip');
    view.classList.remove('flipped');
    view.className = `media-view ${spec.media}${spinning ? '' : ' still'}`;
    const big = Math.min(innerHeight * .6, innerWidth * .5, 560);
    if (spec.media === 'disc') { view.style.setProperty('--mw', `${big}px`); view.style.setProperty('--mh', `${big}px`); flip.innerHTML = discHTML(true); }
    else { const h = big * .9, w = h * spec.cart.w / spec.cart.h; view.style.setProperty('--mw', `${w}px`); view.style.setProperty('--mh', `${h}px`); flip.innerHTML = cartHTML(true); }
    flip.style.transform = '';
    setMode('media');
  }
  // Starts the game, closing Inspect first (Big Picture stays open behind it)
  function play() {
    const title = g.title;
    close();
    launch(title);
  }
  function back() {
    if (mode === 'pick') {
      // Back to the manual only if there still is one (it may have been removed meanwhile)
      const to = from === 'manual' && !manualPages().length ? 'open' : from;
      setMode(to);
      if (mode === 'manual') renderBook();
      return;
    }
    if (mode === 'manual' || mode === 'media') { setMode('open'); return; }
    if (mode === 'open') { toggleOpen(); return; }
    close();
  }

  // ---------- The manual ----------
  function readManual() {
    if (!g.manual?.pages?.some(Boolean)) { openPick(); return; }
    if (mode === 'closed') { toggleOpen(); soon(readManual); return; }
    spread = 0;
    bookZoom = 1;
    bookPan = { x: 0, y: 0 };
    setMode('manual');
    renderBook();
  }
  function pageSize() {
    const firstPage = manualPages()[0], n = natural[firstPage] || { w: 3, h: 4 };
    const ratio = n.w / n.h;
    const h = Math.min(innerHeight * .68, (innerWidth * .86 / 2) / ratio);
    return { w: h * ratio, h };
  }
  function pageHTML(i) {
    const pages = g.manual.pages;
    if (i < 0 || i >= pages.length) return '';
    return pages[i] ? `<img src="${esc(pages[i])}" alt="Page ${i + 1}" draggable="false">` : `<div class="missing">${g.manual.downloading ? `Page ${i + 1} is downloading…` : `Page ${i + 1} didn't download`}</div>`;
  }
  const spreads = () => 1 + Math.ceil((g.manual.pages.length - 1) / 2);
  const sides = s => s === 0 ? [-1, 0] : [s * 2 - 1, s * 2];
  function renderBook() {
    const book = el('inspect-book'), first = manualPages()[0];
    const game = g;
    const draw = () => {
      if (g !== game || !g?.manual) return; // closed, or another game, before the page was measured
      const p = pageSize(), [l, r] = sides(spread);
      book.style.setProperty('--pw', `${p.w}px`);
      book.style.setProperty('--ph', `${p.h}px`);
      book.classList.toggle('at-cover', spread === 0);
      book.classList.toggle('at-end', r >= g.manual.pages.length);
      book.innerHTML = `<div class="page left${l < 0 ? ' blank' : ''}">${pageHTML(l)}</div><div class="page right${r >= g.manual.pages.length ? ' blank' : ''}">${pageHTML(r)}</div>`;
      zoomBook();
      caption();
    };
    if (first && !natural[first]) loadSize(first).then(draw);
    draw();
  }
  function zoomBook() {
    const z = el('inspect-zoomer');
    z.style.transformOrigin = '0 0';
    z.style.transform = `translate(${bookPan.x}px, ${bookPan.y}px) scale(${bookZoom})`;
  }
  function turnPage(dir) {
    if (mode !== 'manual' || turning) return;
    const next = spread + dir;
    if (next < 0 || next >= spreads()) return;
    const book = el('inspect-book'), [l, r] = sides(spread), [nl, nr] = sides(next);
    turning = true;
    const leaf = document.createElement('div');
    leaf.className = `leaf ${dir > 0 ? 'fwd' : 'back'}`;
    leaf.innerHTML = dir > 0 ? `<div class="leaf-face a">${pageHTML(r)}</div><div class="leaf-face b">${pageHTML(nl)}</div>`
      : `<div class="leaf-face a">${pageHTML(l)}</div><div class="leaf-face b">${pageHTML(nr)}</div>`;
    // Under the turning page, the page it uncovers is already there.
    const under = book.querySelector(dir > 0 ? '.page.right' : '.page.left');
    under.innerHTML = pageHTML(dir > 0 ? nr : nl);
    under.classList.toggle('blank', dir > 0 ? nr >= g.manual.pages.length : nl < 0);
    book.appendChild(leaf);
    book.classList.toggle('at-cover', next === 0);
    book.classList.toggle('at-end', nr >= g.manual.pages.length);
    requestAnimationFrame(() => requestAnimationFrame(() => leaf.classList.add('go')));
    const game = g;
    setTimeout(() => { turning = false; if (g !== game || mode !== 'manual') return; spread = next; renderBook(); }, 720);
  }

  async function openPick(query) {
    if (!canFindManuals()) { say('Manuals can\'t be downloaded here.', true); return; }
    setMode('pick');
    const input = el('inspect-pick-query');
    input.value = query || g.info?.name || g.title;
    await searchManuals(input.value);
  }
  async function searchManuals(query) {
    const box = el('inspect-pick-results'), title = g.title;
    pickBusy = true;
    box.innerHTML = '<p class="pick-note">Searching the Internet Archive…</p>';
    try {
      const list = await window.arcade.manualSearch(title, query);
      if (g?.title !== title) return;
      pickResults = list;
      box.innerHTML = list.length ? list.map((c, i) => `<div class="pick-row"><img src="${esc(c.thumb)}" alt="" loading="lazy" data-hide-broken><div><b>${esc(c.title)}</b><span>${[c.pages ? `${c.pages} pages` : '', c.language ? esc(c.language) : ''].filter(Boolean).join(' · ') || 'Internet Archive'}</span></div><button type="button" class="link-button" data-external="${esc(c.url)}">View</button><button type="button" class="primary" data-use="${i}">USE THIS</button></div>`).join('')
        : `<p class="pick-note">No scanned manual found for “${esc(query)}”.${/Switch|3DS|Wii U/.test(g.platform) ? ` Most ${esc(g.platform)} games had their manual built into the game instead of a paper booklet, so there is often nothing to scan. You can still try another name above.` : ' Try a shorter or different name above.'}</p>`;
    } catch (error) {
      if (g?.title !== title) return;
      box.innerHTML = `<p class="pick-note error">${esc(String(error))}</p>`;
    } finally { pickBusy = false; }
  }
  // While a manual downloads, its pages arrive one by one: the reader opens with the cover and fills in the rest.
  let pending = null;
  async function useManual(choice) {
    if (manualBusy) return;
    const game = g, title = g.title, before = g.manual;
    manualBusy = title;
    pending = { id: choice.id, title: choice.title, source: 'Internet Archive', url: choice.url || '', pages: [], downloading: true };
    el('inspect-pick-results').querySelectorAll('button').forEach(b => { b.disabled = true; });
    say('Downloading the manual…');
    try {
      const manual = await window.arcade.manualGet(title, choice.id, choice.title);
      game.manual = manual;
      if (!window.arcade) try { localStorage.setItem('arcade.games', JSON.stringify(games)); } catch {}
      if (g === game) {
        say(manual.missing ? `${manual.missing} page${manual.missing === 1 ? '' : 's'} didn't download. You can try them again below.` : '');
        paint();
        if (mode === 'manual') renderBook();
        else { from = 'open'; readManual(); }
      }
    } catch (error) {
      game.manual = before;
      if (g === game) {
        say(`The manual could not be downloaded: ${error}`, true);
        paint();
        if (mode === 'manual') setMode('open');
        el('inspect-pick-results').querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    } finally { manualBusy = null; pending = null; }
  }
  function pageArrived(p) {
    if (!pending || p.title !== manualBusy) return;
    const game = games.find(x => x.title === p.title);
    if (!game) return;
    if (p.total && pending.pages.length !== p.total) pending.pages = Array.from({ length: p.total }, (_, i) => pending.pages[i] || null);
    if (p.index == null || !p.url) return;
    pending.pages[p.index] = p.url;
    game.manual = pending;
    if (g !== game) return;
    if (mode === 'pick') { paint(); from = 'open'; readManual(); return; }
    if (mode === 'manual' && !turning && sides(spread).includes(p.index)) renderBook();
    if (p.index === 0) paint();
  }
  async function removeManual() {
    if (!g.manual || !confirm('Remove this manual from the game? You can choose another one afterwards.')) return;
    const game = g;
    await window.arcade?.manualClear?.(game.title);
    delete game.manual;
    if (!window.arcade) try { localStorage.setItem('arcade.games', JSON.stringify(games)); } catch {}
    if (g !== game) return;
    if (mode === 'manual') setMode('open');
    paint();
  }

  // ---------- Box scans ----------
  async function fetchArt(refresh) {
    if (!desktop() || artBusy) return;
    const title = g.title;
    artBusy = true;
    say(refresh ? 'Looking for box scans again…' : 'Looking for box scans…');
    renderSource();
    try {
      const found = await window.arcade.caseArt(title, refresh);
      // Downloaded again into the same file: a new address, so the old picture isn't shown from memory
      if (refresh && found) for (const k of ['full', 'front', 'back', 'spine', 'disc', 'cart']) if (typeof found[k] === 'string') found[k] += `?v=${Date.now()}`;
      const game = games.find(x => x.title === title);
      if (game) { game.caseArt = found; window.bigPicture?.refresh(title); if (!window.arcade) try { localStorage.setItem('arcade.games', JSON.stringify(games)); } catch {} }
      if (g?.title === title) {
        art = found || {};
        say(found?.none ? 'No box scans found for this game, so Arcade drew the case from its cover.' : '');
        await preload();
      }
    } catch (error) {
      if (g?.title === title) say(`Box scans could not be downloaded: ${error}`, true);
    } finally {
      artBusy = false;
      if (g?.title === title) renderSource();
      else if (g && dlg.open && !g.caseArt) fetchArt(false); // another game was opened meanwhile
    }
  }
  async function preload() {
    const game = g;
    await Promise.all([art.full, art.front || g.cover, art.spine].map(loadSize));
    if (g !== game) return;
    paint();
    layout();
  }
  const mb = n => `${Math.round(n / 1048576)} MB`;
  window.arcade?.onCaseProgress?.(p => {
    if (!dlg.open || g?.title !== p.title || !artBusy) return;
    say(p.total ? `${p.stage} · ${mb(p.done)} of ${mb(p.total)}` : `${p.stage}…`);
  });
  window.arcade?.onManualProgress?.(p => {
    pageArrived(p);
    if (!dlg.open || g?.title !== p.title) return;
    say(p.total ? `${p.stage} · ${p.done} of ${p.total}` : `${p.stage}…`);
  });

  // ---------- Open and close ----------
  function open(title) {
    const game = games.find(x => x.title === title);
    if (!game) return;
    clearTimeout(soonTimer);
    g = game;
    spec = specFor(g);
    art = g.caseArt && !g.caseArt.none ? g.caseArt : (g.caseArt || {});
    ry = 24; rx = 8; zoom = 1; mode = 'closed'; from = 'closed'; spread = 0;
    status = ''; statusError = false;
    el('inspect-case').classList.remove('open');
    paint();
    // The description and screenshots for the back of the box may still need fetching
    gameExtras(game).then(filled => { if (filled && g === game && dlg.open) paint(); });
    if (!dlg.open) dlg.showModal();
    dlg.focus(); // not the first button inside, which would show a focus ring on the case
    dlg.classList.remove('shown');
    requestAnimationFrame(() => dlg.classList.add('shown'));
    setMode('closed');
    preload();
    if (!g.caseArt && desktop()) fetchArt(false);
  }
  function close() {
    clearTimeout(soonTimer);
    dlg.classList.remove('shown');
    dlg.close();
    g = null;
  }
  window.openInspect = open;
  window.caseSpecFor = specFor;

  // ---------- Input ----------
  const stage = el('inspect-stage');
  let drag = null;
  stage.addEventListener('pointerdown', e => {
    if (mode !== 'closed' || e.button !== 0 || e.target.closest('button, input, .manual-pick')) return;
    drag = { x: e.clientX, y: e.clientY, ry, rx };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('dragging');
    el('inspect-turn').classList.add('live');
  });
  stage.addEventListener('pointermove', e => {
    if (!drag) return;
    ry = drag.ry + (e.clientX - drag.x) * .45;
    rx = Math.max(-40, Math.min(40, drag.rx - (e.clientY - drag.y) * .3));
    turn();
  });
  const endDrag = () => { if (!drag) return; drag = null; stage.classList.remove('dragging'); el('inspect-turn').classList.remove('live'); };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  stage.addEventListener('wheel', e => {
    if (mode === 'pick') return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    if (mode === 'manual') {
      // Zooms toward the pointer: the spot under it stays under it, and the book never leaves its own place
      // (from its place before zooming, not its on-screen box, which is mid-animation while zooming quickly)
      const z = el('inspect-zoomer'), p = z.offsetParent?.getBoundingClientRect() || { left: 0, top: 0 }, old = bookZoom;
      bookZoom = Math.max(1, Math.min(3, bookZoom * step));
      const w = z.offsetWidth, h = z.offsetHeight, left = p.left + z.offsetLeft, top = p.top + z.offsetTop;
      const pan = (at, base, moved, size) => Math.max(size - size * bookZoom, Math.min(0, at - base - (at - base - moved) * bookZoom / old));
      bookPan = bookZoom === 1 ? { x: 0, y: 0 } : { x: pan(e.clientX, left, bookPan.x, w), y: pan(e.clientY, top, bookPan.y, h) };
      zoomBook();
    } else if (mode === 'media') {
      mediaZoom = Math.max(.6, Math.min(1.8, mediaZoom * step));
      el('inspect-media-flip').parentElement.style.setProperty('--zoom', mediaZoom);
    } else { zoom = Math.max(.55, Math.min(2.2, zoom * step)); turn(); }
  }, { passive: false });
  stage.addEventListener('click', e => {
    if (mode === 'manual' && !e.target.closest('button')) {
      const r = el('inspect-book').getBoundingClientRect();
      turnPage(e.clientX < r.left + r.width / 2 && el('inspect-book').classList.contains('at-cover') === false ? -1 : 1);
      return;
    }
    if (e.target.closest('#inspect-booklet')) { readManual(); return; }
    if (mode === 'open' && e.target.closest('#inspect-slot')) { takeOut(); return; }
    const use = e.target.closest('[data-use]');
    if (use && pickResults) useManual(pickResults[Number(use.dataset.use)]);
  });
  el('inspect-pick-form').addEventListener('submit', e => { e.preventDefault(); if (!pickBusy) searchManuals(el('inspect-pick-query').value.trim()); });
  // A taken-out disc spins slowly; S stops it where it is (remembered for next time) or starts it again.
  function toggleSpin() {
    if (mode !== 'media' || spec.media !== 'disc') return;
    spinning = !spinning;
    try { localStorage.setItem('arcade.discSpin', spinning ? '1' : '0'); } catch {}
    el('inspect-media').classList.toggle('still', !spinning);
    renderBar();
  }
  // R turns a stopped disc back upright (the short way round), face up and at normal size.
  function resetDisc() {
    if (mode !== 'media' || spec.media !== 'disc' || spinning) return;
    const face = el('inspect-media-flip').querySelector('.disc-face.top'), spin = face?.getAnimations()[0];
    if (flipped) turnOver();
    mediaZoom = 1;
    el('inspect-media-flip').parentElement.style.setProperty('--zoom', 1);
    if (!spin) return;
    const run = ++resetRun; // pressing R again takes over from the turn still going
    const turn = 24000, from = Number(spin.currentTime) || 0, past = from % turn, to = from - past + (past > turn / 2 ? turn : 0), start = performance.now();
    const step = now => {
      if (run !== resetRun || mode !== 'media') return;
      const t = Math.min(1, (now - start) / 450), ease = 1 - (1 - t) ** 3;
      spin.currentTime = from + (to - from) * ease;
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const actions = { p: play, f: turnOver, o: toggleOpen, d: takeOut, m: readManual, c: () => openPick(), s: toggleSpin, r: resetDisc, esc: back };
  el('inspect-bar').addEventListener('click', e => { const b = e.target.closest('[data-key]'); if (b) actions[b.dataset.key]?.(); });
  el('inspect-close').onclick = close;
  el('inspect-source').addEventListener('click', e => {
    const b = e.target.closest('[data-inspect]');
    if (!b) return;
    const what = b.dataset.inspect;
    if (what === 'refresh') fetchArt(true);
    else if (what === 'change-manual') openPick();
    else if (what === 'remove-manual') removeManual();
    else if (what === 'retry-manual' && g.manual) useManual({ id: g.manual.id, title: g.manual.title });
  });
  dlg.addEventListener('cancel', e => { e.preventDefault(); back(); });
  dlg.addEventListener('mouseup', e => { if (e.button === 3) { e.preventDefault(); e.stopPropagation(); back(); } });
  dlg.addEventListener('keydown', e => {
    // Escape is handled here, not by the dialog's cancel event: Chromium closes a dialog on a second Escape
    // without a click in between, even when cancel is prevented.
    if (e.key === 'Escape') { e.preventDefault(); back(); return; }
    if (e.target.closest('input, textarea')) return;
    const k = e.key.toLowerCase();
    if (mode === 'manual' && (k === 'arrowright' || k === 'arrowleft' || k === 'pagedown' || k === 'pageup' || k === ' ')) { e.preventDefault(); turnPage(k === 'arrowleft' || k === 'pageup' ? -1 : 1); return; }
    if (mode === 'closed' && (k === 'arrowright' || k === 'arrowleft')) { e.preventDefault(); ry += k === 'arrowright' ? 45 : -45; turn(); return; }
    if (mode === 'closed' && (k === 'arrowup' || k === 'arrowdown')) { e.preventDefault(); rx = Math.max(-40, Math.min(40, rx + (k === 'arrowup' ? 12 : -12))); turn(); return; }
    if (k === '+' || k === '=' || k === '-') { stage.dispatchEvent(new WheelEvent('wheel', { deltaY: k === '-' ? 1 : -1, clientX: innerWidth / 2, clientY: innerHeight / 2, cancelable: true })); return; }
    if (k === 'enter' && mode === 'closed' && !e.target.closest('button')) { toggleOpen(); return; } // a focused button clicks itself
    const action = actions[k];
    // Reading or choosing a manual takes only its own keys (P doesn't start the game, M doesn't reopen the cover)
    const own = mode === 'manual' || mode === 'pick' ? KEYS[mode]().map(([key]) => key) : null;
    if (action && k !== 'esc' && !(k === 'c' && mode !== 'manual') && (!own || own.includes(k))) { e.preventDefault(); action(); }
  });
  addEventListener('resize', () => { if (!dlg.open) return; layout(); if (mode === 'manual') renderBook(); });

  // The game page's Inspect button, its poster, and the I key.
  el('game-inspect').onclick = () => open(currentGame);
  el('game-poster').addEventListener('click', () => open(currentGame));
  el('game-poster').title = 'Inspect the case';
  document.addEventListener('keydown', e => {
    if (e.key.toLowerCase() === 'i' && !e.ctrlKey && !e.altKey && !e.metaKey && currentPage === 'game' && !document.body.classList.contains('bp-on') && !window.bootScreen?.active() && !document.querySelector('dialog[open]') && !['TEXTAREA', 'INPUT', 'SELECT'].includes(document.activeElement?.tagName)) open(currentGame);
  });
})();

// Storage: how much space each console's games take, and removing many games at once, like Steam's Storage page.
// Consoles on the left (biggest first), the chosen console's games on the right with their size, last played and
// playtime. Tick games (or all of them) to take them out of the library, or to send their files to the Recycle Bin.
// Sorted by size on disk unless the player picks another order. Uses app.js globals (games, favorites, recent,
// collections, removedCount, platforms, esc, hrs, playSeconds, lastPlayedText, paletteFor, save, render, $).
(() => {
  const page = document.createElement('section');
  page.id = 'storage-page';
  page.className = 'storage-page hidden';
  page.innerHTML = `
    <div class="sg-head"><h1>Storage</h1><button type="button" class="bar-button" id="sg-refresh">Measure again</button></div>
    <div class="sg-drive">
      <div class="sg-drive-line"><svg class="sg-drive-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" d="M1.7 3.6a1 1 0 0 1 1-1h3.1l1.6 1.8h5.9a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H2.7a1 1 0 0 1-1-1z"/></svg><b id="sg-root"></b><span class="sg-gap"></span><span id="sg-space"></span></div>
      <div class="sg-bar" id="sg-bar"></div>
      <div class="sg-legend" id="sg-legend"></div>
    </div>
    <div class="sg-body">
      <nav class="sg-consoles" id="sg-consoles"></nav>
      <div class="sg-games">
        <div class="sg-tools">
          <label class="sg-all"><input type="checkbox" id="sg-all"><span>Select all</span></label>
          <span class="sg-items" id="sg-items"></span><span class="sg-gap"></span>
          <input id="sg-search" placeholder="Find a game…" autocomplete="off" spellcheck="false">
          <select id="sg-sort" aria-label="Sort by">
            <option value="size">Size on disk</option><option value="name">Name</option><option value="last">Last played</option><option value="played">Most played</option>
          </select>
        </div>
        <div class="sg-list" id="sg-list"></div>
        <div class="sg-foot"><span id="sg-picked">Tick games to remove them</span><span class="sg-gap"></span>
          <button type="button" class="bar-button" id="sg-remove" disabled>Remove from library</button>
          <button type="button" class="primary danger" id="sg-delete" disabled>Delete files</button></div>
      </div>
    </div>`;
  document.getElementById('settings-page').before(page);

  const confirmDlg = document.createElement('dialog');
  confirmDlg.className = 'remove-dialog';
  confirmDlg.innerHTML = `<div class="dialog-top"><div><span class="eyebrow" id="stc-eyebrow"></span><h2 id="stc-title"></h2></div><button type="button" class="icon-button" id="stc-close"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button></div>
    <p class="remove-text" id="stc-text"></p>
    <div class="dialog-actions"><button type="button" class="quiet" id="stc-cancel">Cancel</button><button type="button" class="primary danger" id="stc-go"></button></div>`;
  document.body.appendChild(confirmDlg);
  const el = id => document.getElementById(id);

  let sizes = null, info = {}, current = '', chosen = new Set(), shown = 0, busy = false;
  const BATCH = 200;
  const COLORS = ['#1a9fff', '#3bd16f', '#c46cf0', '#ffc83d', '#ff7a45', '#35c9c1', '#ff5d8f', '#9aa7ff'];
  try { el('sg-sort').value = localStorage.getItem('arcade.storageSort') || 'size'; } catch {}

  function bytes(n) {
    if (n == null) return '—';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(n >= 10 ? 1 : 2)} ${u[i]}`;
  }
  // The "All" entry at the top of the console list shows every game together
  const ALL = '*all*';
  const sizeOf = g => sizes?.[g.title] ?? null;
  const order = p => { const i = platforms.indexOf(p); return i < 0 ? platforms.length : i; };
  function consoles() {
    const by = {};
    for (const g of games) (by[g.platform] ||= { name: g.platform, count: 0, size: 0 }), by[g.platform].count++, by[g.platform].size += sizeOf(g) || 0;
    return Object.values(by).sort((a, b) => b.size - a.size || order(a.name) - order(b.name));
  }

  let measuring = 0;
  // quiet: the sizes known so far stay up meanwhile
  async function measure(quiet = false) {
    if (!window.arcade?.storage) { sizes = {}; info = {}; draw(); return; }
    const run = ++measuring; // only the newest measurement is kept
    if (!quiet || sizes === null) { sizes = null; draw(); }
    try {
      const r = await window.arcade.storage();
      if (run !== measuring) return;
      sizes = r.sizes || {};
      info = r;
    } catch (error) {
      if (run !== measuring || (quiet && sizes !== null)) return;
      sizes = {};
      info = { error: String(error) };
    }
    draw();
  }
  // Measured when the page opens, and again when games were added since
  // Ticks are for this visit: leaving the page forgets them, so old ticks never come back on their own
  let visiting = false;
  new MutationObserver(() => { if (document.getElementById('storage-page')?.classList.contains('hidden')) visiting = false; }).observe(document.getElementById('storage-page'), { attributes: true, attributeFilter: ['class'] });
  window.renderStorage = () => { if (!visiting) { visiting = true; chosen.clear(); } if (sizes !== null && games.some(g => !(g.title in sizes)) || sizes === null && !measuring) measure(); else draw(); };

  function draw() {
    const list = consoles(), total = list.reduce((a, c) => a + c.size, 0);
    if (current !== ALL && !list.some(c => c.name === current)) current = ALL;
    el('sg-root').textContent = info.root || 'Your game folder';
    el('sg-space').textContent = sizes === null ? 'Measuring your games…' : info.error ? info.error
      : info.total ? `${bytes(info.free)} free of ${bytes(info.total)}` : `${bytes(total)} of games`;
    // The bar: each console's share of the drive (the biggest ones in colour), then free space
    const whole = info.total || total || 1, top = list.slice(0, COLORS.length);
    const rest = list.slice(COLORS.length).reduce((a, c) => a + c.size, 0);
    const used = info.total ? Math.max(0, info.total - info.free - total) : 0;
    el('sg-bar').innerHTML = sizes === null ? '<i class="sg-loading"></i>'
      : top.map((c, i) => `<i style="width:${c.size / whole * 100}%;background:${COLORS[i]}" title="${esc(c.name)} · ${bytes(c.size)}"></i>`).join('')
        + (rest ? `<i style="width:${rest / whole * 100}%;background:#8a8f96" title="Other consoles · ${bytes(rest)}"></i>` : '')
        + (used ? `<i style="width:${used / whole * 100}%;background:#3a3d42" title="Other files · ${bytes(used)}"></i>` : '');
    el('sg-legend').innerHTML = sizes === null ? '' : top.map((c, i) => `<span><i style="background:${COLORS[i]}"></i>${esc(c.name)} <b>${bytes(c.size)}</b></span>`).join('')
      + (rest ? `<span><i style="background:#8a8f96"></i>Other consoles <b>${bytes(rest)}</b></span>` : '')
      + (info.total ? `<span><i class="free"></i>Free <b>${bytes(info.free)}</b></span>` : '');
    const everything = { name: ALL, label: 'All', count: games.length, size: total };
    el('sg-consoles').innerHTML = (list.length ? [everything, ...list] : []).map(c => `<button type="button" class="${c.name === current ? 'on' : ''}" data-sg-console="${esc(c.name)}">
      <span>${esc(c.label || c.name)}</span><small>${c.count.toLocaleString()} ${c.count === 1 ? 'game' : 'games'}</small><b>${sizes === null ? '…' : bytes(c.size)}</b></button>`).join('')
      || '<p class="sg-empty">No games in your library yet.</p>';
    drawGames();
  }

  function rows() {
    const q = el('sg-search').value.trim().toLowerCase(), sort = el('sg-sort').value;
    const list = games.filter(g => (current === ALL || g.platform === current) && (!q || g.title.toLowerCase().includes(q)));
    const by = {
      size: (a, b) => (sizeOf(b) ?? -1) - (sizeOf(a) ?? -1) || a.title.localeCompare(b.title),
      name: (a, b) => a.title.localeCompare(b.title),
      last: (a, b) => (Date.parse(b.lastPlayed) || 0) - (Date.parse(a.lastPlayed) || 0) || a.title.localeCompare(b.title),
      played: (a, b) => playSeconds(b) - playSeconds(a) || a.title.localeCompare(b.title)
    };
    return list.sort(by[sort] || by.size);
  }
  function rowHTML(g) {
    const p = paletteFor(g), played = playSeconds(g);
    const cover = g.cover ? `<img src="${esc(g.cover)}" alt="" loading="lazy">` : `<span style="background:linear-gradient(135deg,${p[0]},${p[1]})">${esc(g.title.slice(0, 1))}</span>`;
    return `<label class="sg-row"><i class="sg-cover">${cover}</i>
      <span class="sg-name"><b>${esc(sideKey(g))}</b><small>Last played ${esc(lastPlayedText(g.lastPlayed))}${played ? ` · Played ${esc(hrs(0, played))}` : ''}</small></span>
      <span class="sg-size">${sizes === null ? '…' : bytes(sizeOf(g))}</span>
      <input type="checkbox" data-sg-title="${esc(g.title)}" ${chosen.has(g.title) ? 'checked' : ''}></label>`;
  }
  let listed = [];
  function drawGames() {
    listed = rows();
    shown = 0;
    el('sg-list').innerHTML = '';
    el('sg-list').scrollTop = 0;
    more();
    el('sg-items').textContent = `${listed.length.toLocaleString()} ${listed.length === 1 ? 'game' : 'games'}`;
    foot();
  }
  // Long lists are drawn BATCH rows at a time, the next ones as the end scrolls into view
  const watcher = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { root: null, rootMargin: '600px' });
  function more() {
    const box = el('sg-list');
    box.querySelector('.sg-more')?.remove();
    box.insertAdjacentHTML('beforeend', listed.slice(shown, shown + BATCH).map(rowHTML).join('') + (shown + BATCH < listed.length ? '<i class="sg-more"></i>' : ''));
    shown += BATCH;
    const m = box.querySelector('.sg-more');
    if (m) watcher.observe(m);
    if (!listed.length) box.innerHTML = '<p class="sg-empty">No game matches.</p>';
  }
  function foot() {
    const picked = games.filter(g => chosen.has(g.title));
    const size = picked.reduce((a, g) => a + (sizeOf(g) || 0), 0);
    el('sg-picked').textContent = picked.length ? `${picked.length.toLocaleString()} selected · ${bytes(size)}` : 'Tick games to remove them';
    el('sg-remove').disabled = el('sg-delete').disabled = !picked.length || busy;
    const here = listed.length && listed.every(g => chosen.has(g.title));
    el('sg-all').checked = !!here;
    el('sg-all').indeterminate = !here && listed.some(g => chosen.has(g.title));
  }

  // ---- Removing ----
  let pendingFiles = false;
  function ask(files) {
    const picked = games.filter(g => chosen.has(g.title)), n = picked.length;
    if (!n) return;
    pendingFiles = files;
    const size = picked.reduce((a, g) => a + (sizeOf(g) || 0), 0);
    el('stc-eyebrow').textContent = files ? 'Delete files' : 'Remove from library';
    el('stc-title').textContent = n === 1 ? picked[0].title : `${n.toLocaleString()} games`;
    el('stc-text').textContent = files
      ? `Their files (${sizes === null ? 'size still being measured' : bytes(size)}) go to the ${TRASH_NAME}, and they leave your library with their playtime.`
      : 'They leave your library with their playtime. Their files stay, and scans skip them until you bring them back in Settings.';
    el('stc-go').textContent = files ? 'Delete files' : 'Remove';
    confirmDlg.showModal();
    el('stc-cancel').focus();
  }
  async function go() {
    const titles = games.filter(g => chosen.has(g.title)).map(g => g.title);
    if (!titles.length || busy) return;
    busy = true;
    el('stc-go').disabled = true;
    try {
      if (window.arcade?.deleteGames) removedCount = await window.arcade.deleteGames(titles, pendingFiles);
    } catch (error) {
      el('stc-text').textContent = String(error);
      return;
    } finally {
      busy = false;
      el('stc-go').disabled = false;
    }
    confirmDlg.close();
    const gone = new Set(titles);
    games = games.filter(g => !gone.has(g.title));
    for (const t of titles) { favorites.delete(t); delete sizes?.[t]; }
    recent = recent.filter(t => !gone.has(t));
    for (const c of collections) c.games = c.games.filter(t => !gone.has(t));
    chosen.clear();
    window.infoGone?.();
    if (pendingFiles && window.arcade?.storage) measure(true); // the drive's free space changed
    updateRemovedNote?.();
    save();
    render();
    draw();
  }

  // ---- Input ----
  el('sg-consoles').addEventListener('click', e => { const b = e.target.closest('[data-sg-console]'); if (b) { current = b.dataset.sgConsole; el('sg-search').value = ''; draw(); } });
  el('sg-list').addEventListener('change', e => { const t = e.target.dataset?.sgTitle; if (t === undefined) return; e.target.checked ? chosen.add(t) : chosen.delete(t); foot(); });
  el('sg-all').addEventListener('change', e => { for (const g of listed) e.target.checked ? chosen.add(g.title) : chosen.delete(g.title); el('sg-list').querySelectorAll('[data-sg-title]').forEach(c => { c.checked = e.target.checked; }); foot(); });
  el('sg-sort').addEventListener('change', () => { try { localStorage.setItem('arcade.storageSort', el('sg-sort').value); } catch {} drawGames(); });
  let typing = 0;
  el('sg-search').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(drawGames, 120); });
  el('sg-refresh').onclick = () => measure();
  el('sg-remove').onclick = () => ask(false);
  el('sg-delete').onclick = () => ask(true);
  el('stc-go').onclick = go;
  el('stc-close').onclick = el('stc-cancel').onclick = () => confirmDlg.close();
})();

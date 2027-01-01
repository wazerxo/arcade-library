// Picking which games to add. A scan that finds more than 10 new games at once adds none of them and asks:
// add them all, or choose. The picker lists them by console, with a search; games left out are remembered as
// skipped, so the next scan doesn't ask about them again. Settings' "Choose games to add" opens the same picker
// with every game in the ROM folders that isn't in the library, skipped ones included.
// Uses app.js globals (games, platforms, esc, render, renderSidebar, $).
(() => {
  if (!window.arcade?.scanAdd) return;

  const dlg = document.createElement('dialog');
  dlg.className = 'pick-dialog';
  dlg.innerHTML = `
    <div class="pick-ask" id="pick-ask">
      <div class="dialog-top"><div><span class="eyebrow">New games</span><h2 id="pick-ask-title"></h2></div><button type="button" class="icon-button" data-pick="close"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button></div>
      <p class="pick-ask-text" id="pick-ask-text"></p>
      <div class="pick-ask-consoles" id="pick-ask-consoles"></div>
      <div class="dialog-actions"><button type="button" class="quiet" data-pick="close">Not now</button><button type="button" class="bar-button" data-pick="choose">Choose games</button><button type="button" class="primary" data-pick="all" id="pick-all"></button></div>
    </div>
    <div class="pick-main hidden" id="pick-main">
      <div class="dialog-top"><div><span class="eyebrow" id="pick-eyebrow">Choose games</span><h2 id="pick-title"></h2></div><button type="button" class="icon-button" data-pick="close"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button></div>
      <div class="pick-body">
        <nav class="pick-consoles" id="pick-consoles"></nav>
        <div class="pick-list-wrap">
          <div class="pick-tools"><input id="pick-search" placeholder="Search these games…" autocomplete="off" spellcheck="false"><button type="button" class="bar-button" data-pick="toggle-shown" id="pick-toggle-shown"></button></div>
          <div class="pick-list" id="pick-list"></div>
        </div>
      </div>
      <div class="pick-foot"><span id="pick-count"></span><span class="pick-gap"></span><button type="button" class="quiet" data-pick="close">Cancel</button><button type="button" class="bar-button" data-pick="all" id="pick-all-main"></button><button type="button" class="primary" data-pick="add" id="pick-add"></button></div>
    </div>`;
  document.body.appendChild(dlg);
  const el = id => document.getElementById(id);

  let list = [], from = 'scan', chosen = new Set(), current = '', busy = false;
  const SHOW = 400; // rows drawn at once in the list; the search narrows the rest
  const num = n => n.toLocaleString();
  const order = p => { const i = platforms.indexOf(p); return i < 0 ? platforms.length : i; };
  const consolesOf = () => [...new Set(list.map(g => g.platform))].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const of = p => list.filter(g => g.platform === p);

  // from: 'scan' (new games a scan held back: ask first, skip the ones left out) 'settings' (pick by hand from the folders) or 'store' (from Steam and Epic Games)
  window.pickGames = (found, kind = 'scan') => {
    list = found.slice().sort((a, b) => a.title.localeCompare(b.title));
    from = kind;
    chosen = new Set();
    current = consolesOf()[0] || '';
    el('pick-search').value = '';
    if (from === 'scan') {
      el('pick-ask-title').textContent = `${num(list.length)} new games found`;
      el('pick-ask-text').textContent = 'That is a lot at once. Add them all to your library, or choose the ones you want? Games you leave out are remembered, so the next scan won’t ask about them again.';
      el('pick-ask-consoles').innerHTML = consolesOf().map(p => `<span><b>${num(of(p).length)}</b> ${esc(p)}</span>`).join('');
      el('pick-all').textContent = `Add all ${num(list.length)}`;
      show('ask');
    } else show('main');
    if (!dlg.open) dlg.showModal();
  };
  function show(part) {
    el('pick-ask').classList.toggle('hidden', part !== 'ask');
    el('pick-main').classList.toggle('hidden', part !== 'main');
    if (part === 'main') {
      el('pick-eyebrow').textContent = from === 'scan' ? 'New games' : 'Add games';
      el('pick-title').textContent = from === 'scan' ? 'Choose the games to add' : `${num(list.length)} ${from === 'store' ? 'installed ' : ''}${list.length === 1 ? 'game' : 'games'}${from === 'store' ? '' : ' in your folders'} ${list.length === 1 ? 'isn’t' : 'aren’t'} in your library`;
      draw();
      el('pick-search').focus();
    }
  }

  function shown() {
    const q = el('pick-search').value.trim().toLowerCase();
    return q ? list.filter(g => g.title.toLowerCase().includes(q)) : of(current);
  }
  // list: false keeps the rows as they are (a tick only changes the counts), so focus and scroll stay put
  function draw(withList = true) {
    const q = el('pick-search').value.trim();
    el('pick-consoles').innerHTML = consolesOf().map(p => {
      const all = of(p), picked = all.filter(g => chosen.has(g.path)).length;
      const state = picked === 0 ? '' : picked === all.length ? 'all' : 'some';
      return `<button type="button" class="${p === current && !q ? 'on' : ''}" data-console="${esc(p)}">
        <i class="pick-box ${state}" data-tick-console="${esc(p)}" title="${state === 'all' ? 'Untick' : 'Tick'} every ${esc(p)} game"></i>
        <span>${esc(p)}</span><small>${picked ? `${num(picked)} / ` : ''}${num(all.length)}</small></button>`;
    }).join('');
    const rows = shown();
    if (withList) {
      el('pick-list').innerHTML = rows.slice(0, SHOW).map(g => `<label class="pick-row"><input type="checkbox" data-path="${esc(g.path)}" ${chosen.has(g.path) ? 'checked' : ''}><span>${esc(g.title)}</span>${q ? `<small>${esc(g.platform)}</small>` : ''}</label>`).join('')
        + (rows.length > SHOW ? `<p class="pick-more">${num(rows.length - SHOW)} more — search to find them, or use “Tick all ${num(rows.length)}”.</p>` : '')
        + (rows.length ? '' : '<p class="pick-more">No game matches.</p>');
    }
    const allOn = rows.length > 0 && rows.every(g => chosen.has(g.path));
    el('pick-toggle-shown').textContent = allOn ? `UNTICK ALL ${num(rows.length)}` : `TICK ALL ${num(rows.length)}`;
    el('pick-toggle-shown').disabled = !rows.length;
    el('pick-count').textContent = chosen.size ? `${num(chosen.size)} ${chosen.size === 1 ? 'game' : 'games'} ticked` : 'Tick the games to add';
    el('pick-add').textContent = chosen.size ? `Add ${num(chosen.size)} ${chosen.size === 1 ? 'game' : 'games'}` : 'Add';
    el('pick-add').disabled = !chosen.size || busy;
    el('pick-all-main').textContent = `Add all ${num(list.length)}`;
    el('pick-all-main').disabled = busy;
  }

  async function add(paths) {
    if (busy) return;
    busy = true;
    el('pick-add').disabled = true;
    el('pick-all').disabled = true;
    el('pick-all-main').disabled = true;
    const keep = new Set(paths);
    // From a scan, the games offered but not picked are remembered as skipped
    const skip = from === 'scan' ? list.filter(g => !keep.has(g.path)).map(g => g.path) : [];
    try {
      const result = await window.arcade.scanAdd(paths, skip);
      takeScan(result);
      render();
      renderSidebar?.();
      window.renderStores?.();
      dlg.close();
      const note = document.getElementById('scan-status');
      if (note) note.textContent = `Added ${num(paths.length)} ${paths.length === 1 ? 'game' : 'games'} · ${num(games.length)} games in your library.`;
    } catch (error) {
      alert(String(error));
    } finally {
      busy = false;
      el('pick-all').disabled = false;
      draw();
    }
  }

  dlg.addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    const box = e.target.closest('[data-tick-console]');
    if (box) {
      e.stopPropagation();
      const all = of(box.dataset.tickConsole), on = all.every(g => chosen.has(g.path));
      for (const g of all) on ? chosen.delete(g.path) : chosen.add(g.path);
      draw();
      return;
    }
    const c = e.target.closest('[data-console]');
    if (c) { current = c.dataset.console; el('pick-search').value = ''; draw(); el('pick-list').scrollTop = 0; return; }
    if (!b) return;
    const what = b.dataset.pick;
    if (what === 'close') { if (!busy) dlg.close(); } // not while the games are being added
    else if (what === 'choose') show('main');
    else if (what === 'all') add(list.map(g => g.path));
    else if (what === 'add') add([...chosen]);
    else if (what === 'toggle-shown') {
      const rows = shown(), on = rows.every(g => chosen.has(g.path));
      for (const g of rows) on ? chosen.delete(g.path) : chosen.add(g.path);
      draw();
    }
  });
  dlg.addEventListener('change', e => {
    const p = e.target.dataset?.path;
    if (p === undefined) return;
    e.target.checked ? chosen.add(p) : chosen.delete(p);
    draw(false);
  });
  dlg.addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  let typing = 0;
  el('pick-search').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(draw, 120); });

  // Settings: pick from every game in the folders that isn't in the library
  const scanButton = document.getElementById('scan-games');
  if (scanButton) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'bar-button';
    more.id = 'choose-games';
    more.textContent = 'Choose games to add';
    scanButton.before(more);
    more.onclick = async () => {
      const note = document.getElementById('scan-status');
      if (note) note.textContent = 'Looking through your game folders…';
      try {
        const found = await window.arcade.scanChoices();
        if (note) note.textContent = found.length ? '' : 'Every game in your folders is already in your library.';
        if (found.length) window.pickGames(found, 'settings');
      } catch (error) {
        if (note) note.textContent = String(error);
      }
    };
  }

  // A first scan (an empty library) can hold games back too
  const first = window.arcade.getInitialData?.()?.pending;
  if (first?.length) setTimeout(() => window.pickGames(first, 'scan'), 800);
})();

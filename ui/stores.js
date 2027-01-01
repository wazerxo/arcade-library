// Steam and Epic Games: what Arcade sees of them on this PC, in Settings, and an offer on the home page to add
// installed games that aren't in the library yet. Uses app.js globals, emulators.js' tiles and picker.js' window.
(() => {
  const SEEN = 'arcade.storeOffer'; // the games "Not now" was pressed for, by path
  const el = id => document.getElementById(id), n = k => `${k.toLocaleString()} ${k === 1 ? 'game' : 'games'}`;
  const tile = p => `<span class="emu-tile" style="--c:${consoleColour(p)}">${consoleLogo(p)}</span>`;
  let stores = [], busy = false, asked = 0;
  if (!window.arcade?.storeGames) return;

  window.renderStores = async function () {
    const turn = ++asked;
    let list;
    try { list = await window.arcade.storeGames(); } catch (error) { console.error(error); return; }
    if (turn !== asked) return;
    stores = list;
    draw();
  };
  const offered = () => { const seen = new Set(getSaved(SEEN, [])); return stores.flatMap(s => s.missing).filter(g => g.new && !seen.has(g.path)); };
  function draw() {
    el('stores-card').classList.remove('hidden');
    el('store-list').innerHTML = stores.map(s => {
      const k = s.missing.length, state = !s.here ? 'Not found on this PC' : !s.installed ? 'No installed games' : !k ? `${n(s.installed)} installed, all in your library` : k === s.installed ? `${n(k)} installed, not in your library yet` : `${n(s.installed)} installed, ${k} not in your library yet`;
      return `<div class="store-row">${tile(s.name)}<span class="emu-text"><b>${esc(s.name)}</b><small>${state}</small></span>${k ? `<button type="button" class="quiet" data-store-choose="${esc(s.name)}"${busy ? ' disabled' : ''}>Choose games</button><button type="button" class="bar-button" data-store-add="${esc(s.name)}"${busy ? ' disabled' : ''}>Add ${k === 1 ? 'it' : `all ${k}`}</button>` : ''}</div>`;
    }).join('');
    const list = offered(), names = [...new Set(list.map(g => g.platform))], box = el('store-offer');
    box.classList.toggle('hidden', !list.length);
    box.innerHTML = list.length ? `${names.map(tile).join('')}<span class="emu-text"><b>${n(list.length)} from ${names.join(' and ')} ${list.length === 1 ? 'is' : 'are'} installed on this PC</b><small>${busy ? 'Adding them to your library…' : 'Add them to your library to see and start them here.'}</small></span><button type="button" class="quiet" data-offer="no"${busy ? ' disabled' : ''}>Not now</button><button type="button" class="quiet" data-offer="choose"${busy ? ' disabled' : ''}>Choose games</button><button type="button" class="primary" data-offer="add"${busy ? ' disabled' : ''}>Add ${list.length === 1 ? 'it' : 'them'}</button>` : '';
  }
  async function add(list) {
    if (busy || !list.length) return;
    busy = true;
    el('store-note').textContent = `Adding ${n(list.length)}…`;
    draw();
    try {
      takeScan(await window.arcade.scanAdd(list.map(g => g.path), []));
      el('store-note').textContent = `${n(list.length)} added to your library.`;
    } catch (error) {
      el('store-note').textContent = error.message || String(error);
      if (currentPage === 'library') alert(error.message || String(error));
    }
    busy = false;
    render();
    draw(); // the buttons work again even if looking at the stores fails
    renderStores();
  }
  el('store-list').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const list = stores.find(s => s.name === (b.dataset.storeAdd || b.dataset.storeChoose)).missing;
    b.dataset.storeAdd ? add(list) : window.pickGames(list, 'store');
  });
  el('store-offer').addEventListener('click', e => {
    const what = e.target.closest('[data-offer]')?.dataset.offer, list = offered();
    if (what === 'add') add(list);
    else if (what === 'choose') window.pickGames(list, 'store');
    else if (what === 'no') { localStorage.setItem(SEEN, JSON.stringify([...new Set([...getSaved(SEEN, []), ...list.map(g => g.path)])])); draw(); }
  });
  // Once the page has settled: looking costs a moment of disk reading
  setTimeout(renderStores, 1200);
})();

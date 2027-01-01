// "Pick for me": a reel of covers spins and stops on a game. It draws from what the library is showing, so with
// one console (or a search, or a collection) picked it chooses from that. Uses app.js globals (cardList, games…).
(() => {
  const el = id => document.getElementById(id), dialog = el('lucky-dialog'), strip = el('lucky-strip'), result = el('lucky-result');
  const STOPS = 30, TARGET = 26;
  let picked = null, spin = null;
  const random = list => list[Math.floor(Math.random() * list.length)];

  function go() {
    const from = cardList.length ? cardList : games;
    if (!from.length) return;
    // Games with a cover first, when there are enough of them: a reel of covers is the fun of it
    const covers = from.filter(g => g.cover), pool = covers.length >= 8 ? covers : from;
    const last = picked;
    do picked = random(pool); while (pool.length > 1 && picked === last);
    strip.innerHTML = Array.from({ length: STOPS }, (_, i) => `<div class="reel-stop${i === TARGET ? ' target' : ''}">${coverHTML(i === TARGET ? picked : random(pool)).replace(' loading="lazy"', '')}</div>`).join('');
    result.classList.remove('shown');
    el('lucky-platform').textContent = picked.platform;
    el('lucky-title').textContent = sideKey(picked);
    if (!dialog.open) dialog.showModal();
    strip.classList.remove('landed');
    const stop = strip.children[TARGET], first = strip.children[2];
    const at = s => el('lucky-reel').clientWidth / 2 - s.offsetLeft - s.offsetWidth / 2;
    spin?.cancel();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    spin = strip.animate([{ transform: `translateX(${at(first)}px)` }, { transform: `translateX(${at(stop)}px)` }], { duration: still ? 1 : 3400, easing: 'cubic-bezier(.12,.68,.12,1)', fill: 'forwards' });
    const mine = picked;
    spin.finished.then(() => { if (picked !== mine || !dialog.open) return; strip.classList.add('landed'); result.classList.add('shown'); ambient.game(mine); el('lucky-play').focus(); }).catch(() => {});
  }
  const close = () => dialog.close();
  dialog.addEventListener('close', () => { spin?.cancel(); strip.innerHTML = ''; ambient.game(currentPage === 'game' ? byTitle().get(currentGame) : stageGame() || null); });
  dialog.addEventListener('click', e => { if (e.target === dialog) close(); });
  el('lucky-button').onclick = go;
  el('lucky-again').onclick = go;
  el('lucky-close').onclick = close;
  el('lucky-play').onclick = () => { const t = picked.title; close(); launch(t); };
  el('lucky-open').onclick = () => { const t = picked.title; close(); openGame(t); };
})();

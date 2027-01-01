// Getting game info: the top bar's progress with Pause, the panel it opens (what's downloading, time left),
// and the list of games that need a look. Uses app.js globals (games, esc, igdbState, igdbStatus, openGame).
(() => {
  const el = id => document.getElementById(id);
  const box = el('topbar-activity'), panel = el('download-panel'), dialog = el('failed-dialog');
  const PAUSE = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M2 1h3v10H2zM7 1h3v10H7z"/></svg>';
  const PLAY = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M2.5 1 11 6l-8.5 5z"/></svg>';
  const REASONS = { match: 'No match on IGDB', banner: 'No banner', download: 'Download failed' };
  const clean = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  const n = value => value.toLocaleString();
  const many = (count, one) => `${n(count)} ${one}${count === 1 ? '' : 's'}`;

  // ---------- Games that need a look (kept between launches) ----------
  const STORE = 'arcade.infoProblems';
  const problems = new Map();
  const keyOf = p => `${p.why}|${p.title}`;
  try { for (const p of JSON.parse(localStorage.getItem(STORE)) || []) problems.set(keyOf(p), p); } catch {}
  let storeTimer = 0;
  function store() {
    clearTimeout(storeTimer); storeTimer = 0;
    try { localStorage.setItem(STORE, JSON.stringify([...problems.values()])); } catch {}
  }
  const storeSoon = () => { storeTimer ||= setTimeout(store, 3000); };
  // One game can have two (no match and no banner), so games are counted, not entries.
  const problemCount = () => new Set([...problems.values()].map(p => p.title)).size;
  // The library remembers games IGDB had no match for and games with no banner, so the list comes back
  // even when browser storage doesn't (it is read once the games have loaded).
  let seeded = false;
  function seed() {
    if (seeded || !games.length) return;
    seeded = true;
    for (const g of games) {
      if (g.infoMiss && !g.info?.igdbId && !problems.has(`match|${g.title}`)) problems.set(`match|${g.title}`, { title: g.title, platform: g.platform, why: 'match', detail: '' });
      if (g.heroMiss && !g.heroPinned && g.heroSource !== 'SteamGridDB' && !problems.has(`banner|${g.title}`)) problems.set(`banner|${g.title}`, { title: g.title, platform: g.platform, why: 'banner', detail: '' });
    }
  }

  // ---------- The run that's going on ----------
  let run = null, panelOpen = false, hideTimer = 0, frame = 0;

  // Time left, from how fast the last minute and a half went. Said only once there's enough to go on.
  function timeLeft() {
    const s = run.samples, first = s[0], last = s.at(-1);
    if (s.length < 5 || last.t - first.t < 5000 || last.done <= first.done) return 'Estimating…';
    const seconds = (run.total - last.done) / ((last.done - first.done) / ((last.t - first.t) / 1000));
    if (seconds < 60) return 'Less than a minute left';
    const minutes = Math.round(seconds / 60), hours = Math.floor(minutes / 60);
    return hours ? `About ${hours} h ${minutes % 60} min left` : `About ${minutes} min left`;
  }
  const stepName = () => run.phase === 'banners' ? 'Banners' : 'Game info';

  function draw() {
    frame = 0;
    seed();
    const count = problemCount();
    const settingsButton = el('show-failed-settings');
    settingsButton.classList.toggle('hidden', !count);
    settingsButton.textContent = `Show failed games (${n(count)})`;
    if (!run) return;
    const going = run.state === 'running' || run.state === 'paused', paused = run.state === 'paused';
    const fraction = run.state === 'done' ? 1 : run.total ? run.done / run.total : 0;
    const left = paused ? 'Paused' : going ? (run.total ? timeLeft() : 'Starting…') : '';
    const at = run.total ? `${n(Math.min(run.done + 1, run.total))} / ${n(run.total)}` : '';

    el('ta-text').textContent = going ? (at ? `${stepName()} ${at}` : 'Getting game info…') : run.state === 'done' ? 'Game info done' : 'Game info stopped';
    el('ta-eta').textContent = going ? left : run.state === 'stopped' ? 'Click to see why' : count ? `${many(count, 'game')} need${count === 1 ? 's' : ''} a look` : `${n(run.updated.info)} updated`;
    el('ta-fill').style.width = `${Math.round(fraction * 100)}%`;
    box.classList.toggle('paused', paused);
    box.classList.toggle('done', run.state === 'done');
    box.classList.toggle('stopped', run.state === 'stopped');
    panel.classList.toggle('paused', paused);
    for (const b of document.querySelectorAll('[data-pause]')) {
      b.classList.toggle('hidden', !going);
      if (b.dataset.icon !== String(paused)) { b.dataset.icon = String(paused); b.innerHTML = paused ? PLAY : PAUSE; }
      b.title = paused ? 'Resume' : 'Pause';
      b.setAttribute('aria-label', b.title);
    }

    el('dp-step').textContent = going && run.steps > 1 ? `Step ${run.phase === 'banners' ? 2 : 1} of 2 · ${stepName()}` : 'Get game info';
    el('dp-title').textContent = paused ? 'Paused' : going ? 'Downloading…' : run.state === 'done' ? 'Done' : 'Stopped';
    el('dp-fill').style.width = el('ta-fill').style.width;
    el('dp-now').textContent = paused ? 'What was downloaded is saved. Resume carries on from here.'
      : going ? (run.title ? `${stepName()}: ${run.title}` : 'Starting…') : run.message;
    el('dp-percent').textContent = `${Math.floor(fraction * 100)}%`;
    el('dp-left').textContent = going ? left.replace('About ', '~').replace(' left', '') : '—';
    el('dp-updated').textContent = n(going ? run.updated[run.phase] : Math.max(run.updated.info, run.updated.banners));
    el('dp-failed').textContent = n(count);
    const show = el('dp-show');
    show.classList.toggle('hidden', !count);
    show.textContent = `Show failed games (${n(count)})`;
  }
  const drawSoon = () => { frame ||= requestAnimationFrame(draw); };

  // ---------- Panel ----------
  function place() {
    const r = box.getBoundingClientRect();
    panel.style.top = `${r.bottom + 10}px`;
    panel.style.left = `${Math.max(8, Math.min(r.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8))}px`;
  }
  function openPanel() {
    panelOpen = true; clearTimeout(hideTimer);
    panel.classList.remove('hidden'); el('ta-open').setAttribute('aria-expanded', 'true');
    draw(); place();
  }
  function closePanel() {
    if (!panelOpen) return;
    panelOpen = false;
    panel.classList.add('hidden'); el('ta-open').setAttribute('aria-expanded', 'false');
    // A finished download leaves the top bar once it has been looked at
    if (run && (run.state === 'done' || run.state === 'stopped')) box.classList.add('hidden');
  }
  el('ta-open').addEventListener('click', () => panelOpen ? closePanel() : openPanel());
  document.addEventListener('pointerdown', e => { if (panelOpen && !box.contains(e.target) && !panel.contains(e.target)) closePanel(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && panelOpen) { e.preventDefault(); e.stopImmediatePropagation(); closePanel(); } }, true);
  addEventListener('resize', () => { if (panelOpen) place(); });
  el('dp-settings').addEventListener('click', () => { closePanel(); setPage('settings'); });

  // ---------- Pause ----------
  document.addEventListener('click', async e => {
    if (!e.target.closest('[data-pause]') || !run || (run.state !== 'running' && run.state !== 'paused')) return;
    const paused = run.state === 'running';
    run.state = paused ? 'paused' : 'running';
    run.samples = []; // time spent paused says nothing about speed
    draw();
    try { await window.arcade.igdbPause(paused); } catch (error) { console.error(error); }
  });

  // ---------- Starting a run ----------
  async function start({ titles = null, onlyMissing = true } = {}) {
    if (run && (run.state === 'running' || run.state === 'paused')) return;
    if (!window.arcade) { igdbStatus('Available in the desktop app.'); return; }
    const hasIgdb = !!(igdbState.clientId && igdbState.hasSecret);
    if (!hasIgdb && !igdbState.hasSgdbKey) { igdbStatus('Save your keys first.'); return; }
    // A retry replaces the problems of the games it retries; a normal run retries failed downloads but skips
    // games IGDB had no match for before, so those stay listed; refetching everything starts the list over.
    seed();
    if (titles) { const again = new Set(titles); for (const [k, p] of problems) if (again.has(p.title)) problems.delete(k); }
    else if (onlyMissing) { for (const [k, p] of problems) if (p.why === 'download') problems.delete(k); }
    else problems.clear();
    store();
    run = { state: 'running', phase: hasIgdb ? 'info' : 'banners', steps: hasIgdb && igdbState.hasSgdbKey ? 2 : 1, done: 0, total: 0, title: '', updated: { info: 0, banners: 0 }, samples: [], message: '' };
    clearTimeout(hideTimer); box.classList.remove('hidden');
    el('igdb-fetch').disabled = true; igdbStatus('Starting…'); draw();
    const mine = run;
    try {
      const r = await window.arcade.igdbFetch({ onlyMissing, titles });
      mine.updated = { info: r.matched, banners: r.banners };
      const parts = [];
      if (r.igdb) parts.push(`${many(r.matched, 'game')} updated from IGDB.`);
      if (r.sgdb) parts.push(`${many(r.banners, 'banner')} from SteamGridDB.`);
      const count = problemCount();
      if (count) parts.push(`${many(count, 'game')} need${count === 1 ? 's' : ''} a look.`);
      if (r.skipped) parts.push(`Skipped ${many(r.skipped, 'game')} IGDB had no match for before (tick the box in Settings to try them again).`);
      if (!r.matched && !r.banners && !count && !r.failed.length) parts.splice(0, parts.length, 'Every game is already up to date. Tick the box in Settings to refetch.');
      mine.state = 'done'; mine.message = parts.join(' ');
      igdbStatus(`Done. ${mine.message}`);
    } catch (error) {
      mine.state = 'stopped'; mine.message = clean(error);
      igdbStatus(mine.message);
    } finally {
      el('igdb-fetch').disabled = false; store(); draw();
      if (dialog.open) drawList();
      // With nothing to look at, the top bar clears itself
      if (mine.state === 'done' && !problemCount() && !panelOpen) hideTimer = setTimeout(() => box.classList.add('hidden'), 8000);
    }
  }
  el('igdb-fetch').addEventListener('click', () => start({ onlyMissing: !el('igdb-refresh-all').checked }));

  window.arcade?.onIgdbProgress?.(p => {
    if (!run || !p.total) return;
    const phase = p.phase === 'banners' ? 'banners' : 'info';
    run.updated[phase] = p.updated || 0;
    if (p.done >= p.total) { run.done = p.done; drawSoon(); return; } // a step finished: drawn once more
    if (phase !== run.phase) { run.phase = phase; run.samples = []; }
    run.done = p.done; run.total = p.total; run.title = p.title;
    const now = Date.now();
    run.samples.push({ t: now, done: p.done });
    while (run.samples.length > 2 && now - run.samples[0].t > 90000) run.samples.shift();
    if (run.state === 'running') igdbStatus(`${stepName()} ${n(p.done + 1)} of ${n(p.total)}: ${p.title}…`);
    drawSoon();
  });
  // Problems remember the step they came from: a banner download that failed is no IGDB match problem
  let listTimer = 0;
  window.arcade?.onIgdbProblem?.(p => {
    problems.set(keyOf(p), { ...p, step: run?.phase || '' });
    storeSoon(); drawSoon();
    // An open list follows along (at most a few times a second)
    if (dialog.open) listTimer ||= setTimeout(() => { listTimer = 0; fillConsoles(); drawList(); }, 300);
  });
  const bannerProblem = p => p.why === 'banner' || (p.why === 'download' && p.step === 'banners');

  // ---------- The list ----------
  let shown = 100;
  function filtered() {
    const words = el('fail-search').value.trim().toLowerCase(), console_ = el('fail-console').value, why = el('fail-why').value;
    return [...problems.values()].filter(p => (!words || p.title.toLowerCase().includes(words)) && (!console_ || p.platform === console_) && (!why || p.why === why));
  }
  function drawList() {
    const list = filtered(), count = problemCount();
    el('fail-title').textContent = count ? `${many(count, 'game')} need${count === 1 ? 's' : ''} a look` : 'No games need a look';
    el('fail-list').innerHTML = list.slice(0, shown).map(p =>
      `<div class="fail-row"><div><b>${esc(p.title)}</b><span>${esc([p.platform, p.detail].filter(Boolean).join(' · '))}</span></div><em class="${p.why === 'download' ? 'bad' : ''}">${REASONS[p.why] || ''}</em><button type="button" class="bar-button" data-fail-${bannerProblem(p) ? 'open' : 'find'}="${esc(p.title)}">${bannerProblem(p) ? 'Open game' : 'Find on IGDB'}</button></div>`).join('')
      + (list.length > shown ? `<button type="button" class="bar-button fail-more" data-fail-more>Show more (${n(list.length - shown)} left)</button>` : list.length ? '' : '<p class="empty-note">No games here.</p>');
    const retry = el('fail-retry');
    retry.classList.toggle('hidden', ![...problems.values()].some(p => p.why === 'download'));
    retry.disabled = !!run && (run.state === 'running' || run.state === 'paused');
    retry.title = retry.disabled ? 'Wait for the current download to finish' : '';
  }
  // The console filter's choices, keeping the one picked
  function fillConsoles() {
    const was = el('fail-console').value;
    const consoles = [...new Set([...problems.values()].map(p => p.platform).filter(Boolean))].sort();
    el('fail-console').innerHTML = '<option value="">Every console</option>' + consoles.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    el('fail-console').value = consoles.includes(was) ? was : '';
  }
  function openList() {
    closePanel();
    el('fail-console').value = ''; fillConsoles();
    el('fail-search').value = ''; el('fail-why').value = ''; el('fail-message').textContent = '';
    shown = 100; drawList(); dialog.showModal(); el('fail-list').scrollTop = 0;
  }
  el('dp-show').addEventListener('click', openList);
  el('show-failed-settings').addEventListener('click', openList);
  el('fail-close').addEventListener('click', () => dialog.close());
  for (const id of ['fail-search', 'fail-console', 'fail-why']) {
    for (const type of ['input', 'change']) el(id).addEventListener(type, () => { shown = 100; drawList(); });
  }
  el('fail-list').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('failMore' in b.dataset) { shown += 100; drawList(); return; }
    const title = b.dataset.failFind ?? b.dataset.failOpen;
    if (!games.some(g => g.title === title)) { el('fail-message').textContent = 'That game is no longer in your library.'; return; }
    if (b.dataset.failFind !== undefined) openMatch(title);
    else { dialog.close(); openGame(title); }
  });
  el('fail-retry').addEventListener('click', () => {
    const titles = [...new Set([...problems.values()].filter(p => p.why === 'download').map(p => p.title))];
    if (!titles.length) return;
    dialog.close();
    start({ titles, onlyMissing: false });
    openPanel();
  });
  el('fail-copy').addEventListener('click', () => {
    const text = filtered().map(p => `${p.platform}\t${p.title}\t${REASONS[p.why] || ''}`).join('\n');
    navigator.clipboard.writeText(text).then(() => { el('fail-message').textContent = 'Copied.'; }, () => { el('fail-message').textContent = 'Copying didn’t work.'; });
  });
  // A game matched by hand no longer needs a look.
  window.infoFixed = title => {
    let gone = problems.delete(`match|${title}`);
    for (const [k, p] of problems) if (k === `download|${title}` && !bannerProblem(p)) gone = problems.delete(k);
    if (!gone) return;
    store(); draw();
    if (dialog.open) drawList();
  };
  // A banner picked by hand (or "no banner" chosen) no longer needs a look.
  window.bannerFixed = title => {
    let gone = problems.delete(`banner|${title}`);
    for (const [k, p] of problems) if (k === `download|${title}` && bannerProblem(p)) gone = problems.delete(k);
    if (!gone) return;
    store(); draw();
    if (dialog.open) drawList();
  };
  // Games that left the library don't need a look any more
  window.infoGone = () => {
    const have = new Set(games.map(g => g.title));
    let gone = false;
    for (const [k, p] of problems) if (!have.has(p.title)) gone = problems.delete(k);
    if (!gone) return;
    store(); draw();
    if (dialog.open) { fillConsoles(); drawList(); }
  };
  window.addEventListener('beforeunload', store);
  draw();
})();

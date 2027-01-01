// Updates: a few seconds after Arcade opens it asks GitHub whether a newer version is out. If so, a banner offers
// to install it; Arcade downloads it, checks it was signed with Arcade's key, installs it and restarts.
// Settings shows the version and has a Check for updates button. "What's new" shows the release's patch notes.
// When Arcade opens and finds an update, the patch notes open by themselves with Update now, Remind me later
// (asks again next time Arcade opens) and Skip this version (not offered again until a newer one is out).
(() => {
  if (!window.arcade?.updateCheck) return;

  const banner = document.createElement('div');
  banner.className = 'update-banner hidden';
  banner.innerHTML = `<i class="update-dot"></i><div class="update-text"><b id="update-title"></b><span id="update-sub"></span></div>
    <div class="update-bar hidden" id="update-bar"><i id="update-fill"></i></div>
    <button type="button" class="link-button" id="update-notes">What's new</button>
    <button type="button" class="primary" id="update-now">Update now</button>
    <button type="button" class="update-later" id="update-later" title="Remind me next time">Later</button>`;
  document.querySelector('main').prepend(banner);

  const card = document.createElement('div');
  card.className = 'settings-card';
  card.innerHTML = `<div class="settings-card-head"><div><h2>Updates</h2><p id="update-version">Arcade version …</p></div><button type="button" class="bar-button" id="update-check">Check for updates</button></div><p class="settings-note" id="update-status">Arcade checks for a new version each time it opens.</p>`;
  document.getElementById('settings-page').appendChild(card);
  const $u = id => document.getElementById(id);

  let found = null, installing = false;
  const SKIP = 'arcade.skipVersion';
  const skipped = () => { try { return localStorage.getItem(SKIP) || ''; } catch { return ''; } };
  // Patch notes: "What's new" opens them in a window. They are also kept when an update is installed, and shown
  // once when the new version first opens. Notes are plain text: "## " starts a heading, "- " a bullet.
  const notesDialog = document.createElement('dialog');
  notesDialog.className = 'notes-dialog';
  notesDialog.innerHTML = `<div class="dialog-top"><div><span class="eyebrow" id="notes-eyebrow">What's new</span><h2 id="notes-title"></h2></div><button type="button" class="icon-button" id="notes-close"><svg class="i" aria-hidden="true"><use href="#i-close"/></svg></button></div>
    <div class="notes-body" id="notes-body"></div>
    <div class="dialog-actions" id="notes-actions"></div>`;
  document.body.appendChild(notesDialog);
  function notesHTML(text) {
    const out = [];
    let list = false;
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      const line = raw.trim();
      const bullet = /^[-*•]\s+/.test(line);
      if (list && !bullet) { out.push('</ul>'); list = false; }
      if (!line) continue;
      if (bullet) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${esc(line.replace(/^[-*•]\s+/, ''))}</li>`); }
      else if (/^#{1,3}\s+/.test(line)) out.push(`<h3>${esc(line.replace(/^#{1,3}\s+/, ''))}</h3>`);
      else out.push(`<p>${esc(line)}</p>`);
    }
    if (list) out.push('</ul>');
    return out.join('') || '<p>No notes for this version.</p>';
  }
  function showNotes(version, notes, installed) {
    $u('notes-eyebrow').textContent = installed ? 'Updated' : found && !installing ? `Update available · you have ${found.current}` : "WHAT'S NEW";
    $u('notes-title').textContent = installed ? `Arcade is now on ${version}` : `What's new in Arcade ${version}`;
    $u('notes-body').innerHTML = notesHTML(notes);
    $u('notes-actions').innerHTML = !installed && found && !installing
      ? '<button type="button" class="quiet" id="notes-skip">Skip this version</button><span class="notes-gap"></span><button type="button" class="quiet" id="notes-later">Remind me later</button><button type="button" class="primary" id="notes-update">Update now</button>'
      : '<button type="button" class="primary" id="notes-ok">OK</button>';
    for (const id of ['notes-later', 'notes-ok']) { const b = $u(id); if (b) b.onclick = () => notesDialog.close(); }
    const skip = $u('notes-skip');
    if (skip) skip.onclick = () => {
      try { localStorage.setItem(SKIP, version); } catch {}
      notesDialog.close();
      banner.classList.add('hidden');
    };
    const u = $u('notes-update');
    if (u) u.onclick = () => { notesDialog.close(); install(); };
    if (!notesDialog.open) notesDialog.showModal();
  }
  // Never over a game starting, Big Picture or another window: it waits until they are closed
  const whenFree = fn => document.querySelector('dialog[open]') || document.body.classList.contains('bp-on') || window.bootScreen?.active() ? setTimeout(whenFree, 2000, fn) : fn();
  $u('notes-close').onclick = () => notesDialog.close();
  // After an update: the notes kept before installing, shown once on the new version
  window.arcade.appVersion().then(v => {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem('arcade.updateNotes')); } catch {}
    if (!kept) return;
    localStorage.removeItem('arcade.updateNotes');
    if (kept.version === v) setTimeout(whenFree, 1500, () => showNotes(v, kept.notes, true));
  }).catch(() => {});

  window.arcade.appVersion().then(v => { $u('update-version').textContent = `You have Arcade ${v}.`; }).catch(() => {});

  function show(info) {
    found = info;
    $u('update-title').textContent = `Arcade ${info.version} is available`;
    $u('update-sub').textContent = `You have ${info.current}. Updating takes a few seconds and restarts Arcade.`;
    $u('update-notes').classList.toggle('hidden', !info.notes);
    banner.classList.remove('hidden');
  }
  async function check(byHand) {
    // While an update downloads, a check (on startup or by hand) would cover its progress
    if (installing) { if (byHand) $u('update-status').textContent = 'Arcade is updating now.'; return; }
    if (byHand) $u('update-status').textContent = 'Checking…';
    try {
      const info = await window.arcade.updateCheck();
      if (installing) return; // Update now was pressed while this check was on its way
      // A version the player skipped stays quiet on startup; checking by hand still offers it
      if (info && !byHand && info.version === skipped()) return;
      if (info && !byHand) { show(info); whenFree(() => { if (!installing) showNotes(info.version, info.notes, false); }); return; }
      if (info) { show(info); if (byHand) $u('update-status').textContent = `Arcade ${info.version} is available. Use the banner at the top to install it.`; }
      else if (byHand) $u('update-status').textContent = 'You have the newest version.';
    } catch (error) {
      // Offline or GitHub unreachable: say so only when asked, never nag on startup
      if (byHand) $u('update-status').textContent = String(error);
    }
  }
  async function install() {
    if (installing || !found) return;
    installing = true;
    $u('update-now').disabled = true;
    $u('update-later').classList.add('hidden');
    $u('update-fill').style.width = '0%';
    $u('update-bar').classList.remove('hidden');
    $u('update-sub').textContent = 'Downloading…';
    try { localStorage.setItem('arcade.updateNotes', JSON.stringify({ version: found.version, notes: found.notes || '' })); } catch {}
    try {
      await window.arcade.updateInstall(); // Arcade restarts when this finishes
      installing = 'done';
      $u('update-sub').textContent = 'Installing… Arcade will open again in a moment.';
    } catch (error) {
      installing = false;
      $u('update-now').disabled = false;
      $u('update-later').classList.remove('hidden');
      $u('update-bar').classList.add('hidden');
      $u('update-sub').textContent = String(error);
    }
  }
  window.arcade.onUpdateProgress(p => {
    if (installing !== true) return; // a late event after a failed try
    const pct = p.total ? Math.min(100, Math.round(p.done / p.total * 100)) : 0;
    $u('update-fill').style.width = `${pct}%`;
    $u('update-sub').textContent = p.total ? `Downloading… ${pct}%` : 'Downloading…';
    if (p.total && p.done >= p.total) $u('update-sub').textContent = 'Installing… Arcade will open again in a moment.';
  });
  $u('update-now').onclick = install;
  $u('update-later').onclick = () => banner.classList.add('hidden');
  // alert() shows nothing in the desktop app's window, so the notes get a window of their own
  $u('update-notes').onclick = () => found && showNotes(found.version, found.notes, false);
  $u('update-check').onclick = () => check(true);
  setTimeout(() => check(false), 4000);
})();

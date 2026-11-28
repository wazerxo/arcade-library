// Updates: a few seconds after Arcade opens it asks GitHub whether a newer version is out. If so, a banner offers
// to install it; Arcade downloads it, checks it was signed with Arcade's key, installs it and restarts.
// Settings shows the version and has a Check for updates button.
(() => {
  if (!window.arcade?.updateCheck) return; // the Electron version has no updater

  const banner = document.createElement('div');
  banner.className = 'update-banner hidden';
  banner.innerHTML = `<i class="update-dot"></i><div class="update-text"><b id="update-title"></b><span id="update-sub"></span></div>
    <div class="update-bar hidden" id="update-bar"><i id="update-fill"></i></div>
    <button type="button" class="link-button" id="update-notes">What's new</button>
    <button type="button" class="primary" id="update-now">UPDATE NOW</button>
    <button type="button" class="update-later" id="update-later" title="Remind me next time">Later</button>`;
  document.querySelector('main').prepend(banner);

  const card = document.createElement('div');
  card.className = 'settings-card';
  card.innerHTML = `<div class="settings-card-head"><div><h2>Updates</h2><p id="update-version">Arcade version …</p></div><button type="button" class="bar-button" id="update-check">CHECK FOR UPDATES</button></div><p class="settings-note" id="update-status">Arcade checks for a new version each time it opens.</p>`;
  document.getElementById('settings-page').appendChild(card);
  const $u = id => document.getElementById(id);

  let found = null, installing = false;
  window.arcade.appVersion().then(v => { $u('update-version').textContent = `You have Arcade ${v}.`; }).catch(() => {});

  function show(info) {
    found = info;
    $u('update-title').textContent = `Arcade ${info.version} is available`;
    $u('update-sub').textContent = `You have ${info.current}. Updating takes a few seconds and restarts Arcade.`;
    $u('update-notes').classList.toggle('hidden', !info.notes);
    banner.classList.remove('hidden');
  }
  async function check(byHand) {
    if (byHand) $u('update-status').textContent = 'Checking…';
    try {
      const info = await window.arcade.updateCheck();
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
    $u('update-bar').classList.remove('hidden');
    $u('update-sub').textContent = 'Downloading…';
    try {
      await window.arcade.updateInstall(); // Arcade restarts when this finishes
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
    const pct = p.total ? Math.round(p.done / p.total * 100) : 0;
    $u('update-fill').style.width = `${pct}%`;
    $u('update-sub').textContent = p.total ? `Downloading… ${pct}%` : 'Downloading…';
    if (p.total && p.done >= p.total) $u('update-sub').textContent = 'Installing… Arcade will open again in a moment.';
  });
  $u('update-now').onclick = install;
  $u('update-later').onclick = () => banner.classList.add('hidden');
  $u('update-notes').onclick = () => alert(`What's new in Arcade ${found.version}\n\n${found.notes}`);
  $u('update-check').onclick = () => check(true);
  setTimeout(() => check(false), 4000);
})();

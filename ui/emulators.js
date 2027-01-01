// Settings › Consoles and emulators: the player's own list. An emulator is any program, for any consoles, and a
// console Arcade doesn't know can be added by name. Kept in appSettings.launchers and appSettings.consoles (see
// src-tauri/src/launchers.rs). Loaded before app.js, whose globals it uses only when it runs.

// Consoles Arcade doesn't scan by itself, with the files their games come in
const MORE_CONSOLES = {
  'PSP': ['iso', 'cso', 'chd', 'pbp'], 'Dreamcast': ['gdi', 'cdi', 'chd', 'cue', 'm3u'], 'Saturn': ['cue', 'chd', 'mds', 'ccd', 'm3u'], 'Sega CD': ['cue', 'chd', 'm3u'],
  'PC Engine CD': ['cue', 'chd', 'm3u'], 'Neo Geo CD': ['cue', 'chd'], '3DO': ['iso', 'cue', 'chd'], 'CD-i': ['cue', 'chd'], 'MSX': ['rom', 'mx1', 'mx2', 'dsk'],
  'ZX Spectrum': ['tzx', 'tap', 'z80', 'sna'], 'PICO-8': ['p8'],
};
// Other names people search for
const CONSOLE_ALIASES = {
  'PS1': 'playstation psx ps one', 'PS2': 'playstation 2', 'PS3': 'playstation 3', 'PSP': 'playstation portable', 'DS': 'nintendo ds nds', '3DS': 'nintendo 3ds', 'N64': 'nintendo 64',
  'NES': 'nintendo famicom', 'SNES': 'super nintendo famicom', 'Genesis': 'sega mega drive megadrive', 'Switch': 'nintendo switch', 'Switch 2': 'nintendo switch 2', 'Wii': 'nintendo', 'Wii U': 'nintendo',
  'GameCube': 'nintendo gamecube ngc', 'Game Boy Advance': 'gba', 'Game Boy Color': 'gbc', 'Game Boy': 'gb', 'PC Engine': 'turbografx 16', 'Arcade': 'mame fbneo', 'Sega CD': 'mega cd',
  'Xbox': 'microsoft', 'Xbox 360': 'microsoft', 'Dreamcast': 'sega', 'Saturn': 'sega', 'Master System': 'sega', 'Game Gear': 'sega', 'ZX Spectrum': 'sinclair', 'CD-i': 'philips cdi',
};
const NO_EMULATOR = new Set(['Steam', 'Epic Games', 'Recomp', 'Other', 'GameCube / Wii', 'RetroArch']);

const launchers = () => Array.isArray(appSettings.launchers) ? appSettings.launchers : [];
const launchersFor = p => launchers().filter(l => l.exe && ((l.consoles || []).includes(p) || (p === 'GameCube / Wii' && l.consoles?.some(c => c === 'GameCube' || c === 'Wii'))));
// The same names library.rs gives: azahar.exe -> Azahar
function emulatorName(exe) {
  const stem = String(exe || '').split(/[\\/]/).pop().replace(/\.(exe|appimage|bat|cmd)$/i, ''), s = stem.toLowerCase();
  return { 'pcsx2-qt': 'PCSX2', pcsx2: 'PCSX2', rpcs3: 'RPCS3', melonds: 'melonDS', xemu: 'xemu', xenia: 'Xenia', xenia_canary: 'Xenia', xenia_canary_mousehook: 'Xenia', retroarch: 'RetroArch' }[s] || stem.slice(0, 1).toUpperCase() + stem.slice(1);
}
// Every console seen so far joins the app's list, so the ones the player added show like any other
function knowConsoles() {
  const names = [...(appSettings.consoles || []).map(c => c.name), ...new Set(games.map(g => g.platform))];
  for (const p of names) if (p && !platforms.includes(p)) platforms.splice(platforms.indexOf('Recomp'), 0, p);
}

(() => {
  const $e = id => document.getElementById(id);
  const isRetroArch = l => !!l.retroarch || /retroarch[^\\/]*$/i.test(l.exe || '');
  const ownConsole = p => (appSettings.consoles || []).find(c => c.name === p);
  const builtIn = p => SYSTEMS[p] && !MORE_CONSOLES[p];
  const tile = p => `<span class="emu-tile" style="--c:${consoleColour(p)}">${consoleLogo(p)}</span>`;
  // Beside its name: a console with no logo shows a picture of a controller instead of the name again
  const pickTile = p => CONSOLE_LOGOS[consolePicture(p)] ? tile(p) : `<span class="emu-tile" style="--c:${consoleColour(p)}"><svg class="i" aria-hidden="true"><use href="#i-pad"/></svg></span>`;
  let note = '';

  let saving = false;
  async function save() {
    if (window.arcade) appSettings = await window.arcade.saveSettings(appSettings);
    forgetDetails(); // the emulator a game page shows may have changed
    knowConsoles();
  }

  // ---------- The list in Settings ----------
  window.renderEmulators = function () {
    const count = {};
    for (const g of games) count[g.platform] = (count[g.platform] || 0) + 1;
    const order = p => { const i = platforms.indexOf(p); return i < 0 ? 999 : i; };
    $e('emulator-list').innerHTML = launchers().map(l => {
      // The consoles with games first
      const list = (l.consoles || []).filter(c => c !== 'RetroArch').sort((a, b) => !!count[b] - !!count[a] || order(a) - order(b)), shown = list.slice(0, list.length > 5 ? 4 : 5);
      return `<button type="button" class="emu-row" data-emu="${esc(l.id)}"><span class="emu-text"><b>${esc(emulatorName(l.exe))}</b><small>${esc(l.exe)}</small><small class="emu-missing hidden">Not found on this PC. Click to choose where it is now.</small></span><span class="emu-tiles">${shown.map(tile).join('')}${list.length > shown.length ? `<span class="emu-more">+${list.length - shown.length}</span>` : ''}</span><span class="emu-edit">Edit</span></button>`;
    }).join('') || '<p class="emu-none">No emulators yet. Press Add a console, choose the console, then choose the program that runs it.</p>';
    const without = Object.keys(count).filter(p => !NO_EMULATOR.has(p) && !launchersFor(p).length).sort((a, b) => order(a) - order(b));
    $e('emulator-without').classList.toggle('hidden', !without.length);
    $e('emulator-without').innerHTML = without.length ? `<h3>Games with no emulator yet</h3><div class="emu-tiles">${without.map(p => `<button type="button" class="emu-add" data-emu-for="${esc(p)}" aria-label="Choose an emulator for ${esc(p)}" title="Choose an emulator for ${esc(p)}">${tile(p)}</button>`).join('')}</div>` : '';
    $e('emulator-note').innerHTML = note;
    $e('recomp-launcher').value = appSettings.emulators?.['Recomp Launcher'] || '';
    markMissing();
  };
  // A program that isn't there any more (moved or uninstalled) is marked, never removed
  async function markMissing() {
    if (!window.arcade?.pathsExist) return;
    const list = launchers().slice();
    try {
      const found = await window.arcade.pathsExist(list.map(l => l.exe));
      list.forEach((l, i) => document.querySelector(`[data-emu="${CSS.escape(l.id)}"] .emu-missing`)?.classList.toggle('hidden', found[i]));
    } catch {}
  }
  $e('emulator-list').addEventListener('click', e => { const b = e.target.closest('[data-emu]'); if (b) edit(launchers().find(l => l.id === b.dataset.emu)); });
  $e('emulator-without').addEventListener('click', e => { const b = e.target.closest('[data-emu-for]'); if (b) edit(null, b.dataset.emuFor); });
  $e('emulator-note').addEventListener('click', e => { if (e.target.closest('[data-scan]')) { note = ''; $e('scan-games').click(); renderEmulators(); } });
  $e('add-emulator').onclick = () => edit(null);
  $e('recomp-launcher').addEventListener('change', async e => { (appSettings.emulators ||= {})['Recomp Launcher'] = e.target.value.trim(); try { await save(); } catch (error) { $e('emulator-note').textContent = error.message || String(error); } });
  $e('browse-recomp').onclick = async () => {
    const file = await window.arcade?.browseExecutable();
    if (file) { $e('recomp-launcher').value = file; $e('recomp-launcher').dispatchEvent(new Event('change')); }
  };

  // ---------- Adding one, or changing it ----------
  const dialog = $e('emulator-dialog');
  let editing = null, chosen = new Set(), keepBoth = false, folders = {}, types = {}, cores = {};

  function edit(l, console) {
    editing = l || null;
    chosen = new Set(l ? l.consoles : console ? [console] : []);
    keepBoth = false; folders = {}; types = {}; cores = coresOf(l);
    $e('emu-eyebrow').textContent = l ? 'Emulator' : console ? 'No emulator set yet' : 'Consoles and emulators';
    $e('emu-title').textContent = l ? emulatorName(l.exe) : console ? `Choose how to play ${console}` : 'Add a console';
    $e('emu-search').value = '';
    $e('emu-exe').value = l?.exe || '';
    $e('emu-args').value = l?.args || '';
    $e('emu-advanced').open = !!l?.args || Object.keys(cores).length > 0;
    $e('emu-remove').classList.toggle('hidden', !l);
    $e('emu-save').textContent = l ? 'Save' : 'Add';
    $e('emu-error').textContent = '';
    drawConsoles(); drawRest();
    dialog.showModal();
    $e('emu-consoles').scrollTop = 0;
    (l || console ? $e('emu-browse') : $e('emu-search')).focus();
  }
  window.openEmulator = console => edit(null, console);

  // RetroArch's core per console. Arcade 3.0.1 kept one for all of them: it stays with the consoles it can be meant
  // for (launchers.rs core_for)
  function coresOf(l) {
    const own = { ...(l?.cores || {}) }, list = (l?.consoles || []).filter(c => c !== 'RetroArch');
    if (l?.core) for (const c of list) if (!own[c] && (list.length === 1 || !retroConsoles().includes(c))) own[c] = l.core;
    return own;
  }
  const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  function drawConsoles() {
    const typed = $e('emu-search').value.trim(), q = plain(typed);
    const all = [...new Set([...platforms.filter(p => !NO_EMULATOR.has(p)), ...Object.keys(MORE_CONSOLES), ...chosen])].filter(p => p !== 'RetroArch');
    const hits = all.filter(p => !q || plain(p).includes(q) || (CONSOLE_ALIASES[p] || '').includes(q));
    // The ticked ones stay first as they were when the dialog opened, so nothing jumps while ticking
    const first = new Set(editing ? editing.consoles : []);
    hits.sort((a, b) => first.has(b) - first.has(a));
    $e('emu-consoles').innerHTML = hits.map(p => `<button type="button" class="emu-pick${chosen.has(p) ? ' on' : ''}" aria-pressed="${chosen.has(p)}" data-pick="${esc(p)}" title="${esc(p)}">${pickTile(p)}<span>${esc(p)}</span></button>`).join('') +
      (q && !hits.length ? reserved(q) ? `<p class="emu-none">${reserved(q)}</p>` : `<button type="button" class="emu-pick emu-new" data-pick="${esc(typed)}"><span class="emu-tile"><svg class="i" aria-hidden="true"><use href="#i-plus"/></svg></span><span>Add “${esc(typed)}”</span></button>` : '');
  }
  // Names Arcade uses for something else can't be a console of their own
  function reserved(q) {
    const p = [...NO_EMULATOR].find(p => plain(p) === q);
    return !p ? '' : isStore(p) ? `${p} games don’t need an emulator. Add them under Steam and Epic Games, in Settings.` : p === 'RetroArch' ? 'RetroArch is a program, not a console. Choose the consoles it should run, then choose RetroArch as the program.' : p === 'GameCube / Wii' ? 'Choose GameCube and Wii: they are two consoles here.' : `“${p}” is a name Arcade uses for something else. Please type another one.`;
  }
  // What depends on the ticked consoles and the program: new consoles' games, other emulators, RetroArch's core
  function others() {
    const before = new Set(editing?.consoles || []), added = [...chosen].filter(c => !before.has(c));
    return launchers().filter(l => l !== editing && l.consoles?.some(c => added.includes(c)));
  }
  function drawRest() {
    $e('emu-error').textContent = '';
    const own = [...chosen].filter(p => p !== 'RetroArch' && !builtIn(p));
    $e('emu-own').innerHTML = own.map(p => {
      const c = ownConsole(p), folder = folders[p] ?? c?.folder ?? '', ext = types[p] ?? (c?.extensions || MORE_CONSOLES[p] || []).map(x => x.replace(/^\./, '')).join(', ');
      return `<fieldset data-own="${esc(p)}"><legend>Where are your ${esc(p)} games?</legend><div class="path-picker"><input data-folder value="${esc(folder)}" placeholder="${esc(`The ${p} folder inside your games folder`)}" aria-label="Folder of ${esc(p)} games"><button type="button" data-browse-folder>Browse</button></div><label class="settings-field">File types of the games<input data-types value="${esc(ext)}" placeholder="iso, chd, zip"></label></fieldset>`;
    }).join('');
    const list = others(), box = $e('emu-others');
    box.classList.toggle('hidden', !list.length);
    if (list.length) {
      const shared = [...chosen].filter(c => c !== 'RetroArch' && list.some(l => l.consoles.includes(c)) && !editing?.consoles.includes(c)), names = [...new Set(list.map(l => emulatorName(l.exe)))].join(' and ');
      box.innerHTML = `<p>${esc(names)} already ${list.length > 1 ? 'run' : 'runs'} ${esc(shared.length > 3 ? `${shared.length} of these consoles` : shared.join(', '))}.</p><div class="st-seg"><button type="button" data-both="" class="${keepBoth ? '' : 'on'}" aria-pressed="${!keepBoth}">Use the new one instead</button><button type="button" data-both="1" class="${keepBoth ? 'on' : ''}" aria-pressed="${keepBoth}">Keep both and ask me</button></div>`;
    }
    const retro = isRetroArch({ exe: $e('emu-exe').value, retroarch: editing?.retroarch && editing.exe === $e('emu-exe').value });
    $e('emu-core-field').classList.toggle('hidden', !retro);
    if (retro && own.length) $e('emu-advanced').open = true;
    if (retro) drawCores();
    $e('emu-retro').classList.toggle('hidden', !retro || retroConsoles().every(p => chosen.has(p)));
  }
  // A core for each console that needs one chosen, or has one; the others use the best one installed
  function drawCores() {
    const list = [...chosen].filter(p => p !== 'RetroArch'), known = retroConsoles(), rows = list.filter(p => p in cores || !known.includes(p));
    $e('emu-cores').innerHTML = rows.map(p => `<label class="settings-field">RetroArch core for ${esc(p)}<div class="path-picker"><input data-core="${esc(p)}" value="${esc(cores[p] || '')}" autocomplete="off" spellcheck="false" placeholder="${known.includes(p) ? 'Best installed one' : 'The core that runs it'}"><button type="button" data-browse-core="${esc(p)}">Browse</button></div></label>`).join('');
    const more = list.filter(p => !rows.includes(p));
    $e('emu-core-add').classList.toggle('hidden', !more.length);
    $e('emu-core-add').innerHTML = '<option value="">Choose another core for a console…</option>' + more.map(p => `<option>${esc(p)}</option>`).join('');
  }
  $e('emu-core-add').addEventListener('change', e => { const p = e.target.value; if (!p) return; cores[p] = ''; drawCores(); $e('emu-cores').querySelector(`[data-browse-core="${CSS.escape(p)}"]`).focus(); });
  $e('emu-cores').addEventListener('input', e => { cores[e.target.dataset.core] = e.target.value; });
  $e('emu-cores').addEventListener('click', async e => {
    const p = e.target.dataset.browseCore;
    if (!p) return;
    e.preventDefault();
    const file = await window.arcade?.browseCore();
    if (file) { cores[p] = file; drawCores(); }
  });
  // The consoles RetroArch has a core for: in app.js's list they go from NES to Atomiswave
  const retroConsoles = () => platforms.slice(platforms.indexOf('NES'), platforms.indexOf('Atomiswave') + 1);
  $e('emu-retro').onclick = () => { retroConsoles().forEach(p => chosen.add(p)); drawConsoles(); drawRest(); };
  $e('emu-search').addEventListener('input', drawConsoles);
  // Enter ticks the only match, or adds the typed console
  $e('emu-search').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const list = $e('emu-consoles').querySelectorAll('.emu-pick'); if ($e('emu-search').value.trim() && list.length === 1) list[0].click(); } });
  $e('emu-consoles').addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    const p = b.dataset.pick;
    if (b.classList.contains('emu-new')) { chosen.add(p); $e('emu-search').value = ''; drawConsoles(); $e('emu-consoles').querySelector(`[data-pick="${CSS.escape(p)}"]`)?.scrollIntoView({ block: 'nearest' }); }
    else { chosen.has(p) ? chosen.delete(p) : chosen.add(p); b.classList.toggle('on', chosen.has(p)); b.setAttribute('aria-pressed', chosen.has(p)); }
    drawRest();
  });
  $e('emu-others').addEventListener('click', e => { const b = e.target.closest('[data-both]'); if (b) { keepBoth = !!b.dataset.both; drawRest(); $e('emu-others').querySelector('.on').focus(); } });
  $e('emu-own').addEventListener('input', e => { const p = e.target.closest('[data-own]').dataset.own; if (e.target.matches('[data-folder]')) folders[p] = e.target.value; else types[p] = e.target.value; $e('emu-error').textContent = ''; });
  $e('emu-own').addEventListener('click', async e => {
    if (!e.target.closest('[data-browse-folder]')) return;
    const box = e.target.closest('[data-own]'), folder = await window.arcade?.browseFolder();
    if (folder) { folders[box.dataset.own] = folder; box.querySelector('[data-folder]').value = folder; }
  });
  $e('emu-exe').addEventListener('input', drawRest);
  $e('emu-browse').onclick = async () => { const file = await window.arcade?.browseExecutable(); if (file) { $e('emu-exe').value = file; $e('emu-error').textContent = ''; drawRest(); } };
  $e('emu-close').onclick = $e('emu-cancel').onclick = () => dialog.close();

  // Takes consoles from these emulators; one left with none is removed
  function take(list, consoles) {
    for (const l of list) l.consoles = l.consoles.filter(c => !consoles.includes(c));
    appSettings.launchers = launchers().filter(l => !list.includes(l) || l.consoles.some(c => c !== 'RetroArch'));
  }
  function forgetUnused() {
    if (!appSettings.consoles) return;
    const used = new Set(launchers().flatMap(l => l.consoles)), have = new Set(games.map(g => g.platform));
    appSettings.consoles = appSettings.consoles.filter(c => used.has(c.name) || have.has(c.name));
  }
  const fail = (text, el) => { $e('emu-error').textContent = text; el.focus(); };
  // Runs a change on a copy of the settings. One that can't be saved leaves everything as it was.
  async function change(make) {
    if (saving) return;
    saving = true;
    const before = appSettings, id = editing?.id, buttons = [$e('emu-save'), $e('emu-remove')];
    const pick = () => { if (id) editing = launchers().find(l => l.id === id) || null; };
    buttons.forEach(b => { b.disabled = true; });
    try {
      appSettings = structuredClone(appSettings);
      pick();
      const text = make();
      forgetUnused();
      await save();
      note = text;
    } catch (error) {
      appSettings = before;
      pick();
      $e('emu-error').textContent = error.message || String(error);
      return;
    } finally {
      saving = false;
      buttons.forEach(b => { b.disabled = false; });
    }
    dialog.close();
    renderEmulators();
    render();
    if (currentPage === 'game' && currentGame) renderGame?.();
  }
  $e('emulator-form').addEventListener('submit', async e => {
    e.preventDefault();
    const exe = $e('emu-exe').value.trim().replace(/^"(.*)"$/, '$1'), args = $e('emu-args').value.trim();
    const real = [...chosen].filter(c => c !== 'RetroArch');
    const picked = $e('emu-core-field').classList.contains('hidden') ? {} : Object.fromEntries(real.filter(p => cores[p]?.trim()).map(p => [p, cores[p].trim()]));
    if (!real.length) return fail('Choose at least one console.', $e('emu-search'));
    if (!exe) return fail('Choose the program that runs it.', $e('emu-browse'));
    if (window.arcade?.pathsExist && !(await window.arcade.pathsExist([exe]))[0]) return fail('That program isn’t there. Check where it is, or press Browse.', $e('emu-exe'));
    const own = real.filter(p => !builtIn(p)), kinds = p => (types[p] ?? (ownConsole(p)?.extensions || MORE_CONSOLES[p] || []).join(',')).split(/[\s,;]+/).map(x => x.replace(/^[*.]+/, '').toLowerCase()).filter(Boolean);
    const empty = own.find(p => !kinds(p).length);
    if (empty) return fail(`Type which files are ${empty} games, like iso or zip.`, $e('emu-own').querySelector(`[data-own="${CSS.escape(empty)}"] [data-types]`));
    await change(() => {
    let changed = false; // whether there may be games to look for
    for (const p of own) {
      const next = { name: p, folder: (folders[p] ?? ownConsole(p)?.folder ?? '').trim(), extensions: kinds(p) };
      if (JSON.stringify(next) === JSON.stringify(ownConsole(p))) continue;
      changed = true;
      appSettings.consoles = [...(appSettings.consoles || []).filter(c => c.name !== p), next];
    }
    const over = others(), added = [...chosen].filter(c => !editing?.consoles.includes(c));
    if (!keepBoth) take(over, added);
    if (editing) Object.assign(editing, { retroarch: !!editing.retroarch && editing.exe === exe, exe, args, core: '', cores: picked, consoles: [...chosen] });
    else {
      // The same program set up the same way gains the consoles instead of being listed twice
      const same = launchers().find(l => l.exe.toLowerCase() === exe.toLowerCase() && (l.args || '') === args);
      if (same) { same.cores = { ...coresOf(same), ...picked }; same.core = ''; same.consoles = [...new Set([...same.consoles, ...chosen])]; }
      else {
        const used = new Set(launchers().map(l => l.id));
        let n = 1; while (used.has('e' + n)) n++;
        appSettings.launchers = [...launchers(), { id: 'e' + n, exe, consoles: [...chosen], args, cores: picked }];
      }
    }
    const names = real.length > 2 ? `${real.length} consoles` : real.join(' and ');
    return `${esc(names)} ${real.length > 1 ? 'play' : 'plays'} in ${esc(emulatorName(exe))}.` + (changed || real.some(p => !games.some(g => g.platform === p)) ? ' <button type="button" class="link-button" data-scan>Scan for games now</button>' : '');
    });
  });
  $e('emu-remove').onclick = () => {
    const name = emulatorName(editing.exe);
    change(() => {
      appSettings.launchers = launchers().filter(l => l !== editing);
      return `${esc(name)} was taken off the list. The program itself and your games are still there.`;
    });
  };
})();

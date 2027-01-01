// Gives the page its window.arcade API, backed by the Rust side's commands, then starts app.js.
// Linux has a Trash instead of a Recycle Bin, and its programs have no .exe.
window.ARCADE_LINUX = /Linux/.test(navigator.userAgent);
window.TRASH_NAME = window.ARCADE_LINUX ? 'Trash' : 'Recycle Bin';
document.querySelectorAll('[data-trash]').forEach((e) => { e.textContent = window.TRASH_NAME; });
(async () => {
  const tauri = window.__TAURI__;
  if (tauri && !window.arcade) {
    const { invoke } = tauri.core, { listen } = tauri.event;
    const on = name => callback => { listen(name, event => callback(event.payload)); };
    let initial = null;
    try { initial = await invoke('initial_data'); }
    catch (error) { console.error(error); alert(`Arcade could not load your library:\n${error}`); }
    window.arcade = {
      getInitialData: () => initial,
      scan: () => invoke('scan'),
      scanAdd: (add, skip) => invoke('scan_add', { add, skip }),
      storeGames: () => invoke('store_games'),
      scanChoices: () => invoke('scan_choices'),
      launch: (title, emulator) => invoke('launch', { title, emulator: emulator ?? null }),
      getSettings: () => invoke('get_settings'),
      pathsExist: paths => invoke('paths_exist', { paths }),
      saveSettings: settings => invoke('save_settings', { settings }),
      browseExecutable: () => invoke('browse_executable'),
      browseCore: () => invoke('browse_core'),
      browseFolder: () => invoke('browse_folder'),
      onPlaytime: on('arcade:playtime'),
      saveLibrary: data => { if (initial) invoke('save_library', { data }).catch(console.error); }, // never overwrite a library that failed to load
      gameDetails: title => invoke('game_details', { title }),
      gameExtras: title => invoke('game_extras', { title }),
      showInFolder: title => invoke('show_in_folder', { title }),
      deleteGame: (title, deleteFiles) => invoke('delete_game', { title, deleteFiles: !!deleteFiles }),
      deleteGames: (titles, deleteFiles) => invoke('delete_games', { titles, deleteFiles: !!deleteFiles }),
      storage: () => invoke('storage'),
      restoreRemoved: () => invoke('restore_removed'),
      igdbSetKeys: keys => invoke('igdb_set_keys', { clientId: keys?.clientId ?? '', clientSecret: keys?.clientSecret ?? '' }),
      igdbFetch: options => invoke('igdb_fetch', { onlyMissing: options?.onlyMissing ?? true, titles: options?.titles ?? null }),
      igdbPause: paused => invoke('igdb_pause', { paused }),
      onIgdbProblem: on('arcade:igdb-problem'),
      gameAddons: title => invoke('game_addons', { title }),
      igdbCandidates: (query, title) => invoke('igdb_candidates', { query, title }),
      igdbApply: (title, igdbId) => invoke('igdb_apply', { title, igdbId }),
      onIgdbProgress: on('arcade:igdb-progress'),
      onGameUpdated: on('arcade:game-updated'),
      openExternal: url => invoke('open_external', { url }),
      sgdbSetKey: key => invoke('sgdb_set_key', { key }),
      sgdbChoices: title => invoke('sgdb_choices', { title }),
      sgdbPick: (title, heroId) => invoke('sgdb_pick', { title, heroId }),
      compatibility: (title, refresh) => invoke('compatibility', { title, refresh: !!refresh }),
      caseArt: (title, refresh) => invoke('case_art', { title, refresh: !!refresh }),
      onCaseProgress: on('arcade:case-progress'),
      manualSearch: (title, query) => invoke('manual_search', { title, query: query || null }),
      manualGet: (title, id, label) => invoke('manual_get', { title, id, label }),
      manualClear: title => invoke('manual_clear', { title }),
      onManualProgress: on('arcade:manual-progress'),
      updateCheck: () => invoke('update_check'),
      updateInstall: () => invoke('update_install'),
      onUpdateProgress: on('arcade:update-progress'),
      onHomeButton: on('arcade:home-button'),
      onPad: on('arcade:pad'),
      setFullscreen: full => invoke('set_fullscreen', { full }),
      appVersion: () => tauri.app.getVersion()
    };
    // No browser menu (Back, Reload, Inspect…) on right-click, except in text fields for copy and paste.
    // F11 turns full screen on and off.
    addEventListener('keydown', e => { if (e.key === 'F11') { e.preventDefault(); invoke('toggle_fullscreen').catch(console.error); } });
    document.addEventListener('contextmenu', e => { if (!e.target.closest?.('input, textarea')) e.preventDefault(); });
  }
  // ambient.js, consoles.js, stats.js, walls.js, consoles-art.js, home.js and emulators.js (used by app.js), app.js, then inspect.js, which builds on it.
  for (const src of ['ambient.js', 'consoles.js', 'stats.js', 'walls.js', 'consoles-art.js', 'home.js', 'emulators.js', 'app.js', 'downloads.js', 'picker.js', 'stores.js', 'storage.js', 'inspect.js', 'bigpicture.js', 'boot.js', 'selects.js', 'lucky.js', 'update.js']) {
    const script = document.createElement('script');
    script.src = src;
    script.async = false;
    document.body.appendChild(script);
  }
})();

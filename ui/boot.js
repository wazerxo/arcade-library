// The launch screen: pressing Play fills the window with the console's colours, the game's box, "Booting
// GameCube · Starting in Dolphin" and a progress bar while the emulator starts, then fades to black as its
// window opens. Click or press Esc to skip it; the game still starts.
(() => {
  const LOOKS = {
    'GameCube': { name: 'GameCube', theme: 'gamecube', emblem: '<div class="boot-cube"><i></i><i></i><i></i><i></i><i></i><i></i></div>' },
    'Wii': { name: 'Wii', theme: 'wii', emblem: '<div class="boot-remote"><i></i><b></b></div>' },
    'Wii U': { name: 'Wii U', theme: 'wiiu', emblem: '<div class="boot-pad"><i></i></div>' },
    'Switch': { name: 'Switch', theme: 'switch', emblem: '<div class="boot-joycons"><i></i><b></b><i></i></div>' },
    'Switch 2': { name: 'Switch 2', theme: 'switch2', emblem: '<div class="boot-joycons"><i></i><b></b><i></i></div>' },
    '3DS': { name: '3DS', theme: 'n3ds', emblem: '<div class="boot-3ds"><i></i><b></b></div>' },
    'DS': { name: 'DS', theme: 'nds', emblem: '<div class="boot-3ds silver"><i></i><b></b></div>' },
    'PS2': { name: 'PlayStation 2', theme: 'ps2', emblem: '<div class="boot-ps2"><i></i><b></b></div>' },
    'PS3': { name: 'PlayStation 3', theme: 'ps3', emblem: '<div class="boot-ps3"><i></i></div>' },
    'Xbox': { name: 'Xbox', theme: 'xbox', emblem: '<div class="boot-xbox"><i></i></div>' },
    'Xbox 360': { name: 'Xbox 360', theme: 'xbox360', emblem: '<div class="boot-x360"><i></i><b></b></div>' },
    // PC games started through their store
    'Steam': { name: 'Steam', theme: 'steam', verb: 'OPENING', emblem: '<div class="boot-pc"><i></i><b></b></div>' },
    'Epic Games': { name: 'Epic Games', theme: 'epic', verb: 'OPENING', emblem: '<div class="boot-pc"><i></i><b></b></div>' },
    'RetroArch': { name: 'RetroArch', theme: 'retro', emblem: '<div class="boot-disc"></div>' },
    'Recomp': { name: 'Recomp', theme: 'retro', emblem: '<div class="boot-disc"></div>' },
    'Other': { name: 'Game', theme: 'retro', emblem: '<div class="boot-disc"></div>' }
  };
  const SHOW_MS = 4200;   // how long the screen stays before fading to black
  const LAUNCH_AT = 900;  // when the emulator is started, so the screen is seen before its window opens

  const el = document.createElement('div');
  el.id = 'boot';
  el.className = 'boot hidden';
  el.innerHTML = `<div class="boot-wall" id="boot-wall"></div><div class="boot-box" id="boot-box"></div>
    <div class="boot-text"><span class="boot-eyebrow" id="boot-eyebrow"></span><h1 id="boot-console"></h1><h2 id="boot-title"></h2><p id="boot-status"></p><div class="boot-bar"><i id="boot-bar"></i></div></div>
    <div class="boot-emblem" id="boot-emblem"></div><div class="boot-black"></div>`;
  document.body.appendChild(el);
  const $b = id => document.getElementById(id);
  let timers = [], running = null, skipWait = null;

  function looksFor(g) {
    let p = g.platform;
    if (p === 'GameCube / Wii') p = /^[GD]/.test(gameDetails[g.title]?.titleId || '') ? 'GameCube' : 'Wii';
    // RetroArch's consoles (NES, PS1, Game Boy…) by their own name, on the plain theme
    return LOOKS[p] || (p && p !== 'Other' ? { ...LOOKS.Other, name: p } : LOOKS.Other);
  }
  // The box: the front scan, the front third of a full printed sleeve, or the cover.
  function boxHTML(g) {
    const art = g.caseArt || {};
    if (art.front) return `<img src="${esc(art.front)}" alt="">`;
    // Quotes, backslashes and line breaks percent-encoded, so a title like "Luigi's Mansion" can't end the url()
    if (art.full) return `<div class="boot-sleeve" style="background-image:url(&quot;${esc(String(art.full).replace(/["'\\\n]/g, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')))}&quot;)"></div>`;
    return g.cover ? `<img src="${esc(g.cover)}" alt="">` : `<div class="boot-nocover">${esc(g.info?.name || g.title)}</div>`;
  }
  // The GameCube turns once as it comes in: 66 pictures of a model measured from a real one (consoles/spin)
  let spin = 0, turns = null;
  async function turnCube(box, turning) {
    const count = 66;
    turns ||= Promise.all(Array.from({ length: count }, (_, i) => { const m = new Image(); m.src = `consoles/spin/${String(i).padStart(3, '0')}.webp`; return m.decode().then(() => m); }));
    const pictures = await turns.catch(() => (turns = null));
    if (!pictures || turning !== spin) return;
    const canvas = document.createElement('canvas'), c = canvas.getContext('2d'), began = performance.now();
    canvas.className = 'boot-photo turning'; canvas.width = 640; canvas.height = 528;
    let shown = -1;
    const step = now => {
      if (turning !== spin) return;
      const i = Math.max(0, Math.min(count - 1, Math.floor((now - began) / 33)));
      if (i !== shown) { shown = i; c.clearRect(0, 0, 640, 528); c.drawImage(pictures[i], 0, 0); }
      if (i < count - 1) requestAnimationFrame(step);
    };
    step(began);
    box.replaceChildren(canvas);
  }
  const later = (ms, fn) => timers.push(setTimeout(fn, ms));
  function stop() {
    timers.forEach(clearTimeout);
    timers = [];
    skipWait?.(); // skipped while waiting to launch: the launch still goes ahead
    el.classList.remove('shown', 'black');
    later(450, () => { el.classList.add('hidden'); spin++; });
    running = null;
  }

  const startingIn = name => !name ? 'Starting…' : isStore(name) ? `${name} is starting it` : `Starting in ${name}`;

  async function boot(title, emulator) {
    const g = games.find(x => x.title === title);
    if (!window.arcade || !g) return realLaunch(title, emulator);
    if (running) return;
    const look = looksFor(g);
    timers.forEach(clearTimeout);
    timers = [];
    el.className = `boot theme-${look.theme}`;
    $b('boot-box').innerHTML = boxHTML(g);
    // The console's own picture when there is one, otherwise its flat emblem, over a wall of its games
    let platform = g.platform;
    if (platform === 'GameCube / Wii') platform = look.name === 'Wii' ? 'Wii' : 'GameCube';
    const photo = consolePhoto(platform, true), turning = ++spin;
    $b('boot-emblem').innerHTML = photo ? `<img class="boot-photo" src="${photo}" alt="">` : look.emblem;
    if (platform === 'GameCube') turnCube($b('boot-emblem'), turning);
    $b('boot-emblem').classList.toggle('model', !!photo);
    el.classList.toggle('has-model', !!photo);
    el.style.cssText = look.theme === 'retro' && CONSOLE_COLOURS[platform] ? `--c:${consoleColour(platform)};--bg1:oklch(from var(--c) min(l, .5) c h);--bg2:oklch(from var(--c) .28 calc(c * .8) h);--bg3:oklch(from var(--c) .13 calc(c * .5) h)` : '';
    $b('boot-wall').style.backgroundImage = '';
    $b('boot-wall').classList.remove('on');
    walls.wall(wallPictures(shownGames[platform] || shownGames[g.platform])).ready.then(url => { if (url && turning === spin) { $b('boot-wall').style.backgroundImage = `url("${url}")`; $b('boot-wall').classList.add('on'); } });
    $b('boot-eyebrow').textContent = `${look.verb || 'BOOTING'} ${look.name.toUpperCase()}`;
    $b('boot-console').textContent = look.name;
    $b('boot-console').classList.toggle('long', look.name.length > 9); // "PlayStation 2" needs a smaller size to fit
    $b('boot-title').textContent = g.info?.name || title;
    // The emulator's own name ("Azahar"), from the game's details; the launch itself only answers with the console.
    let emu = playChoices(g).find(c => c.value === emulator)?.name || gameDetails[title]?.emulator;
    $b('boot-status').textContent = startingIn(emu);
    $b('boot-status').classList.remove('error');
    $b('boot-bar').style.transition = 'none';
    $b('boot-bar').style.width = '0%';
    running = title;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (running !== title || turning !== spin) return; // closed again before it was shown
      el.classList.add('shown');
      $b('boot-bar').style.transition = `width ${SHOW_MS - 300}ms cubic-bezier(.3,.6,.4,1)`;
      $b('boot-bar').style.width = '100%';
    }));
    if (!emu) window.arcade.gameDetails?.(title).then(d => { if (!d?.emulator) return; emu = d.emulator; if (running === title) $b('boot-status').textContent = startingIn(emu); }).catch(() => {});
    const started = Date.now();
    await new Promise(r => { skipWait = r; later(LAUNCH_AT, r); });
    skipWait = null;
    if (running !== title) return realLaunch(title, emulator); // skipped before the launch: still start the game
    try {
      const result = await window.arcade.launch(title, emulator ?? null);
      markPlayed(title);
      const name = emu || result.emulator;
      $('#scan-status').textContent = isStore(g.platform) ? `Started in ${name}.` : `Launched with ${name}. Playtime will be saved when the emulator closes.`;
      if (running !== title) return;
      $b('boot-status').textContent = startingIn(name);
      later(Math.max(0, SHOW_MS - (Date.now() - started)), () => {
        el.classList.add('black');
        later(1400, stop);
      });
    } catch (error) {
      if (running !== title) { alert(error.message || String(error)); return; }
      timers.forEach(clearTimeout);
      timers = [];
      $b('boot-bar').style.transition = 'none';
      $b('boot-status').textContent = `${error.message || error} · Click to close`;
      $b('boot-status').classList.add('error');
      running = 'error';
    }
  }

  // Arcade's launches all go through launchWithEmulator (Play buttons, the right-click menu, the choice between emulators).
  const realLaunch = launchWithEmulator;
  launchWithEmulator = boot;
  el.addEventListener('click', stop);
  // For Big Picture (bigpicture.js): its keys and buttons wait while the launch screen is up, and A or B closes it
  window.bootScreen = { active: () => !!running || el.classList.contains('shown'), stop };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && window.bootScreen.active()) { e.stopImmediatePropagation(); stop(); } }, true);
})();

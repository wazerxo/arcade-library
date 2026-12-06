// Colour themes: the accent colour of buttons, highlights and selections, with a faint tint of the backgrounds
// (style.css, :root[data-theme]). Loaded in <head>, so the saved theme is on before the page is drawn. The
// choice is kept in localStorage for that, and in Arcade's settings so it survives a reinstall.
(() => {
  const THEMES = [
    ['blue', 'Blue', '#1a9fff'], ['red', 'Red', '#f2404d'], ['orange', 'Orange', '#ff8a2a'], ['gold', 'Gold', '#f2c230'],
    ['green', 'Green', '#2fc46b'], ['teal', 'Teal', '#22c3b5'], ['purple', 'Purple', '#9b6bff'], ['pink', 'Pink', '#ff5fa8'],
    ['mono', 'Mono', '#c9ccd0'],
  ];
  const known = name => THEMES.some(t => t[0] === name);
  let current = 'blue';

  function apply(name) {
    current = known(name) ? name : 'blue';
    if (current === 'blue') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = current;
    try { localStorage.setItem('arcade.theme', current); } catch {}
    document.querySelectorAll('.theme-swatch').forEach(b => {
      b.classList.toggle('on', b.dataset.theme === current);
      b.setAttribute('aria-pressed', b.dataset.theme === current);
    });
  }
  try { apply(localStorage.getItem('arcade.theme')); } catch { apply('blue'); }

  // Picked in Settings: on at once, and saved with Arcade's settings
  async function choose(name) {
    apply(name);
    try {
      if (window.arcade?.saveSettings) {
        const saved = await window.arcade.saveSettings({ theme: current });
        if (typeof appSettings === 'object' && saved) appSettings.theme = current;
      }
    } catch (error) { console.warn('Theme not saved:', error); }
  }

  function swatches() {
    const box = document.getElementById('theme-swatches');
    if (!box) return;
    box.innerHTML = THEMES.map(([id, name, color]) =>
      `<button type="button" class="theme-swatch" data-theme="${id}" style="--sw:${color};--sw-hi:color-mix(in srgb, ${color} 70%, #fff)" title="${name}"><i></i>${name}</button>`).join('');
    box.addEventListener('click', e => { const b = e.target.closest('.theme-swatch'); if (b) choose(b.dataset.theme); });
    apply(current);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', swatches);
  else swatches();

  window.arcadeTheme = {
    // app.js, once the saved settings are in: a theme saved there (another install, cleared storage) wins
    adopt(name) { if (name && known(name) && name !== current) apply(name); },
    get: () => current,
  };
})();

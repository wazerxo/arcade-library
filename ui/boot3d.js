// The launch screen's 3D console (console3d.js): made the first time a game starts, drawn only while the
// launch screen is shown. boot.js calls window.boot3d; consoles without a model keep their flat emblem.
import { createStage } from './console3d.js';

// The light behind each console, matching its launch screen colours
const RIM = {
  'GameCube': '#a99cff', 'Wii': '#9fdcff', 'Wii U': '#7fd3ff', 'Switch': '#ff9aa4', 'Switch 2': '#8fb8ff', '3DS': '#8ec9ff', 'DS': '#e3e8ee',
  'PS2': '#7aa2ff', 'PS3': '#9fb0ff', 'Xbox': '#9dff7a', 'Xbox 360': '#c8ff9a', 'NES': '#ff9c9c', 'SNES': '#c9c2ff', 'N64': '#ffd34d',
  'Game Boy': '#e1ff8a', 'Game Boy Advance': '#bdb2ff', 'Genesis': '#ff6b6b', 'PS1': '#d8d4e6',
};
// Consoles drawn with another's model
const SAME = { 'Game Boy Color': 'Game Boy' };

let stage = null, canvas = null;
window.boot3d = {
  // Puts the console's model into the given box; false when there is none for it (or no WebGL)
  show(platform, box) {
    const name = SAME[platform] || platform;
    if (!RIM[name]) return false;
    try {
      if (!stage) {
        canvas = document.createElement('canvas');
        canvas.className = 'boot-model';
        stage = createStage(canvas);
        // The GPU was reset (a full-screen emulator can do that): this canvas can't draw any more, so the next
        // launch makes a new one.
        const lost = canvas;
        lost.addEventListener('webglcontextlost', () => {
          if (canvas !== lost) return;
          stage?.pause();
          stage = null;
          canvas = null;
        });
      }
      box.replaceChildren(canvas);
      stage.show(name, RIM[name]);
      stage.play();
      return true;
    } catch (error) {
      console.warn('3D console unavailable:', error);
      return false;
    }
  },
  hide() { stage?.pause(); },
};

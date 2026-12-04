// The launch screen's console models: real 3D consoles, built from shapes in code (no downloaded models),
// lit like a product shot (studio reflections, a soft key light and shadow), swaying slowly.
// Units: 1 = 100 mm, so each console keeps its real proportions. Every model stands on y = 0, front towards +z.
import * as THREE from './vendor/three/three.module.min.js';
import { RoundedBoxGeometry } from './vendor/three/RoundedBoxGeometry.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';

// ---------- Building blocks ----------
// A fine noise used as a roughness map: moulded plastic never reflects perfectly evenly
const GRAIN = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), img = g.createImageData(256, 256);
  for (let i = 0; i < img.data.length; i += 4) { const v = 196 + Math.random() * 59; img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(5, 5);
  return t;
})();
const M = {
  // Glossy plastic with a clear coat, satin and matte plastic, metal, lights, screens and clear plastic
  gloss: (color, rough = .32, coat = .7) => new THREE.MeshPhysicalMaterial({ color, roughness: rough, roughnessMap: GRAIN, metalness: 0, clearcoat: coat, clearcoatRoughness: .18 }),
  matte: (color, rough = .62) => new THREE.MeshStandardMaterial({ color, roughness: rough, roughnessMap: GRAIN, metalness: 0 }),
  metal: (color, rough = .28) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: .95 }),
  glow: (color, power = 2.2) => { const m = new THREE.MeshStandardMaterial({ color: '#111', emissive: color, emissiveIntensity: power, roughness: .4 }); m.userData.glow = power; return m; },
  glass: (map, power = .9) => new THREE.MeshPhysicalMaterial({ color: '#05070a', roughness: .06, clearcoat: 1, clearcoatRoughness: .05, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: power }),
  clear: (color = '#d9e4ee') => new THREE.MeshPhysicalMaterial({ color, roughness: .08, transmission: .85, thickness: .2, ior: 1.45, transparent: true }),
};
const BLACK = M.matte('#040405', .9);
const rbox = (w, h, d, r, mat, seg = 5) => new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, Math.max(.001, Math.min(r, Math.min(w, h, d) / 2 - .002))), mat);
const cyl = (rTop, rBottom, h, mat, seg = 56) => new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat);
const torus = (r, tube, mat, arc = Math.PI * 2) => new THREE.Mesh(new THREE.TorusGeometry(r, tube, 16, 96, arc), mat);
const sphere = (r, mat) => new THREE.Mesh(new THREE.SphereGeometry(r, 40, 24), mat);
function at(o, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { o.position.set(x, y, z); o.rotation.set(rx, ry, rz); return o; }
const squash = (o, x, y, z) => { o.scale.set(x, y, z); return o; };
function group(...items) { const g = new THREE.Group(); items.flat(2).forEach(i => i && g.add(i)); return g; }
// A rounded rectangle outline (for shapes, frames and holes)
function rr(Ctor, w, h, r, cx = 0, cy = 0) {
  const s = new Ctor(), x = cx - w / 2, y = cy - h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
function extrude(shape, depth, mat, bevel = .015, center = true) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 36 });
  if (center) g.center();
  return new THREE.Mesh(g, mat);
}
// A front-facing button: a short cylinder lying on the +z face
const knob = (r, h, mat, seg = 40) => { const m = cyl(r, r, h, mat, seg); m.rotation.x = Math.PI / 2; return m; };
// Something on a face pointing +x (a side): turned a quarter so +z becomes +x
const onSide = (o, x, y, z, dir = 1) => at(group(o), x, y, z, 0, dir * Math.PI / 2);
// Something lying on a top face (+y)
const onTop = (o, x, y, z) => at(group(o), x, y, z, -Math.PI / 2);

// A connector: a rim around a dark opening, with its contacts inside (faces +z)
function port(w, h, rim, pins = true) {
  const r = Math.min(w, h) * .3;
  return group(
    at(rbox(w + .05, h + .05, .02, r + .02, rim), 0, 0, 0),
    at(rbox(w, h, .02, r, BLACK), 0, 0, .006),
    pins && at(rbox(w * .6, h * .22, .012, .004, M.metal('#a3a8b0', .35)), 0, 0, .012),
  );
}
// A flush seam line on a face (+z)
const seam = (w, h, mat = BLACK) => rbox(w, h, .008, Math.min(w, h) / 2.2, mat);
// Vent slots in a row (faces +z)
const slots = (n, len, gap, mat = BLACK, thick = .02) => group(...Array.from({ length: n }, (_, i) => at(rbox(thick, len, .012, thick / 2.2, mat), (i - (n - 1) / 2) * gap, 0, 0)));
// A grid of small holes, like a speaker (faces +z)
const holes = (cols, rows, gap, r, mat = BLACK) => group(...Array.from({ length: cols * rows }, (_, i) => at(knob(r, .01, mat, 12), (i % cols - (cols - 1) / 2) * gap, (Math.floor(i / cols) - (rows - 1) / 2) * gap, 0)));
// A cross-shaped d-pad (faces +z)
// An analog stick: a ring, the shaft and a cap with a grip ring (faces +z)
// An analog stick seen from the front: a dark well, the shaft, and the cap with a raised rim and a dished,
// ridged top (faces +z). Its colour is a hex string.
const capTops = new Map();
function capTop(color) {
  if (!capTops.has(color)) capTops.set(color, canvasTex(256, 256, (g, W) => {
    const c = W / 2, gr = g.createRadialGradient(c, c * .85, 6, c, c, c);
    gr.addColorStop(0, shade(color, 1.35)); gr.addColorStop(.65, color); gr.addColorStop(1, shade(color, .55));
    g.fillStyle = gr; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.4)'; g.lineWidth = 4;
    for (let i = 0; i < 36; i++) { const a = i / 36 * Math.PI * 2; g.beginPath(); g.moveTo(c + Math.cos(a) * c * .74, c + Math.sin(a) * c * .74); g.lineTo(c + Math.cos(a) * c * .97, c + Math.sin(a) * c * .97); g.stroke(); }
  }));
  return capTops.get(color);
}
const stick = (r, color = '#2c2e33') => {
  const mat = M.gloss(color, .5, .25);
  return group(
    at(knob(r * 1.34, .012, M.matte('#050506', .85), 48), 0, 0, 0),
    at(torus(r * 1.3, r * .06, M.matte('#1a1b1e', .5)), 0, 0, .008),
    at(knob(r * .42, .06, M.matte(color, .5), 24), 0, 0, .035),
    at(cyl(r, r * .92, .05, mat, 48), 0, 0, .075, Math.PI / 2),
    at(torus(r * .88, r * .1, mat), 0, 0, .1),
    at(new THREE.Mesh(new THREE.CircleGeometry(r * .86, 48), new THREE.MeshStandardMaterial({ map: capTop(color), roughness: .75 })), 0, 0, .1005),
  );
};
// Letters and symbols printed on buttons
const glyphs = new Map();
function glyph(text, ink) {
  const k = text + ink;
  if (!glyphs.has(k)) glyphs.set(k, canvasTex(128, 128, (g, W) => {
    g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `700 ${text.length > 1 ? 52 : 80}px "Segoe UI", "Segoe UI Symbol", Arial`; g.fillText(text, W / 2, W / 2 + 4);
  }));
  return glyphs.get(k);
}
// A round button: the gap around it, a short body and a gently domed cap, with its letter or symbol (faces +z)
function button(r, mat, mark = null, ink = '#d6d8de', spin = 0) {
  const h = r * .55;
  return group(
    at(knob(r * 1.15, .006, M.matte('#050506', .85), 40), 0, 0, 0),
    at(knob(r, h, mat, 40), 0, 0, h / 2),
    squash(at(sphere(r * .995, mat), 0, 0, h), 1, 1, .3),
    mark && at(plane(r * 1.15, r * 1.15, new THREE.MeshStandardMaterial({ map: glyph(mark, ink), transparent: true, depthWrite: false, roughness: .5 })), 0, 0, h + r * .3 + .003, 0, 0, spin),
  );
}
// A cross-shaped d-pad: the gap around it, four arms with soft edges, and the dimple in the middle (faces +z)
const dpad = (s, mat) => {
  const gap = M.matte('#050506', .85), t = s * .24;
  return group(
    at(rbox(s * 1.08, s * .38, .012, .03, gap), 0, 0, 0), at(rbox(s * .38, s * 1.08, .012, .03, gap), 0, 0, 0),
    at(rbox(s, s * .32, t, s * .08, mat), 0, 0, t / 2), at(rbox(s * .32, s, t, s * .08, mat), 0, 0, t / 2),
    squash(at(sphere(s * .09, M.matte('#08080a', .6)), 0, 0, t), 1, 1, .25),
  );
};

// A picture drawn on a canvas (screens, labels)
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const plane = (w, h, mat) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
function label(text, w, h, { color = '#ffffff', font = '700', size = .6, opacity = 1, italic = false, spacing = 0 } = {}) {
  const t = canvasTex(1024, Math.max(32, Math.round(1024 * h / w)), (g, W, H) => {
    g.fillStyle = color; g.globalAlpha = opacity; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `${italic ? 'italic ' : ''}${font} ${Math.round(H * size)}px "Segoe UI", Arial, sans-serif`;
    if (spacing) g.letterSpacing = `${spacing}px`;
    g.fillText(text, W / 2, H / 2 + H * .03);
  });
  return plane(w, h, new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: .5, depthWrite: false }));
}
const shade = (hex, k = .55) => { const n = parseInt(hex.slice(1), 16); const c = [n >> 16, n >> 8 & 255, n & 255].map(v => Math.min(255, Math.round(v * k))); return `rgb(${c})`; };
// Screens: a home menu with game tiles, or a little game scene
const screenPic = (draw, w = 640, h = 400) => canvasTex(w, h, draw);
function homeUI({ bg = ['#f5f5f5', '#dde1e6'], ink = '#3a3a3a', select = '#00b4ff', tiles = ['#e60012', '#00a0e9', '#ffb400', '#2fb36b', '#8a5cf6'] } = {}) {
  return screenPic((g, W, H) => {
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]); g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = ink; g.globalAlpha = .75;
    for (let i = 0; i < 3; i++) { g.beginPath(); g.arc(34 + i * 34, 34, 12, 0, 7); g.fill(); }
    g.font = '600 22px Segoe UI, Arial'; g.textAlign = 'right'; g.fillText('12:00', W - 28, 42);
    const size = (W - 60) / tiles.length - 12;
    tiles.forEach((c, i) => {
      const x = 30 + i * (size + 12), y = 96, t = g.createLinearGradient(x, y, x + size, y + size);
      t.addColorStop(0, c); t.addColorStop(1, shade(c)); g.globalAlpha = 1; g.fillStyle = t; g.beginPath(); g.roundRect(x, y, size, size, 12); g.fill();
      g.globalAlpha = .22; g.fillStyle = '#fff'; g.beginPath(); g.roundRect(x + 8, y + 8, size - 16, size * .3, 8); g.fill();
    });
    g.globalAlpha = 1; g.strokeStyle = select; g.lineWidth = 5; g.beginPath(); g.roundRect(25, 91, size + 10, size + 10, 14); g.stroke();
    g.fillStyle = ink; g.globalAlpha = .9; g.font = '700 22px Segoe UI, Arial'; g.textAlign = 'left'; g.fillText('Your game', 30, 96 + size + 40);
    ['#e60012', '#00a0e9', '#ffb400', '#2fb36b', '#ff6699', '#8a5cf6', '#777'].forEach((c, i) => { g.globalAlpha = .85; g.fillStyle = c; g.beginPath(); g.arc(W / 2 + (i - 3) * 62, H - 46, 20, 0, 7); g.fill(); });
  });
}
function gameScene({ sky = ['#3fa9f5', '#bfe8ff'], hills = ['#3cb043', '#2a8a35'], sun = '#ffe066' } = {}) {
  return screenPic((g, W, H) => {
    const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, sky[0]); gr.addColorStop(1, sky[1]); g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = sun; g.beginPath(); g.arc(W * .8, H * .25, 40, 0, 7); g.fill();
    g.fillStyle = '#ffffff'; g.globalAlpha = .9; [[.2, .2], [.45, .14]].forEach(([x, y]) => { g.beginPath(); g.ellipse(W * x, H * y, 52, 18, 0, 0, 7); g.fill(); });
    g.globalAlpha = 1; hills.forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W; x += 16) g.lineTo(x, H * (.62 + i * .12) + Math.sin(x / (90 - i * 30) + i) * 22); g.lineTo(W, H); g.fill(); });
    g.fillStyle = '#e8403a'; g.fillRect(W * .32, H * .62, 26, 30); g.fillStyle = '#ffd7b0'; g.fillRect(W * .32 + 4, H * .62 - 18, 18, 18); g.fillStyle = '#e8403a'; g.fillRect(W * .32, H * .62 - 22, 26, 8);
  });
}

// ---------- The consoles ----------
const BUILD = {
  // Nintendo GameCube (150 × 110 × 161 mm), indigo satin plastic.
  // Top: the round disc lid with the cube emblem and "NINTENDO GAMECUBE", and along the front edge reset,
  // the open button, and power with its light. Back: the carrying handle on two mounts, leaning back over the
  // rear edge. Front: memory card doors A and B above four controller ports (dark sockets, rounded on top and
  // flat at the bottom, set into the front with the grey plug inside). Left side: the fan vent.
  GameCube() {
    const indigo = M.gloss('#3d338f', .5, .28), lidMat = M.gloss('#3a308a', .42, .38), btnMat = M.gloss('#443a99', .4, .35), deep = M.matte('#2b2470', .55), seamMat = M.matte('#1d184f', .6);
    const w = 1.5, h = 1.1, d = 1.61, f = d / 2;
    // the port outline: flat bottom, generously rounded top
    const portShape = (pw, ph, Ctor = THREE.Shape) => {
      const p = new Ctor(), r = pw * .36, b = .012;
      p.moveTo(-pw / 2 + b, -ph / 2); p.lineTo(pw / 2 - b, -ph / 2); p.quadraticCurveTo(pw / 2, -ph / 2, pw / 2, -ph / 2 + b);
      p.lineTo(pw / 2, ph / 2 - r); p.quadraticCurveTo(pw / 2, ph / 2, pw / 2 - r, ph / 2); p.lineTo(-pw / 2 + r, ph / 2);
      p.quadraticCurveTo(-pw / 2, ph / 2, -pw / 2, ph / 2 - r); p.lineTo(-pw / 2, -ph / 2 + b); p.quadraticCurveTo(-pw / 2, -ph / 2, -pw / 2 + b, -ph / 2);
      return p;
    };
    // a socket set into the front: a thin darker lip around a black opening, the grey plug inside
    const gcPort = () => {
      const lip = portShape(.25, .185); lip.holes.push(portShape(.215, .155, THREE.Path));
      return group(
        at(extrude(lip, .004, deep, .004), 0, 0, .004),
        at(extrude(portShape(.22, .16), .002, BLACK, 0), 0, 0, .002),
        at(rbox(.12, .05, .008, .01, M.matte('#8f929c', .45)), 0, -.015, .006),
        at(rbox(.045, .016, .01, .005, BLACK), 0, -.005, .008),
      );
    };
    const lidArt = canvasTex(1024, 1024, (g, W) => {
      const cx = W / 2, cy = W * .44, s = 118, P = a => [cx + s * Math.cos(a), cy + s * Math.sin(a)];
      const hex = [...Array(6)].map((_, i) => P(-Math.PI / 2 + i * Math.PI / 3));
      g.globalAlpha = .82; g.strokeStyle = g.fillStyle = '#cfc8ff'; g.lineWidth = 20; g.lineJoin = 'round';
      g.beginPath(); hex.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke();
      g.beginPath(); [hex[1], hex[3], hex[5]].forEach(([x, y]) => { g.moveTo(cx, cy); g.lineTo(x, y); }); g.stroke();
      const k = .42, q = a => [cx + s * k * Math.cos(a), cy + s * k * Math.sin(a) + s * .2];
      const c0 = [cx, cy + s * .2]; g.globalAlpha = .9; g.beginPath(); g.moveTo(...c0); g.lineTo(...q(Math.PI / 6)); g.lineTo(...q(Math.PI / 2 + Math.PI)); g.lineTo(...q(Math.PI * 5 / 6)); g.closePath(); g.fill();
      g.globalAlpha = .55; g.font = '700 58px "Segoe UI", Arial'; g.textAlign = 'center'; g.letterSpacing = '16px'; g.fillText('NINTENDO GAMECUBE', cx, cy + s + 120);
    });
    const gc = group(
      at(rbox(w, h, d, .1, indigo, 6), 0, h / 2, 0),
      // top: the lid with its seam and printing, then reset, open and power along the front edge
      at(cyl(.6, .6, .026, lidMat, 128), 0, h + .01, -.05),
      at(torus(.6, .007, seamMat), 0, h + .023, -.05, Math.PI / 2),
      at(new THREE.Mesh(new THREE.CircleGeometry(.58, 96), new THREE.MeshStandardMaterial({ map: lidArt, transparent: true, roughness: .45, depthWrite: false })), 0, h + .0245, -.05, -Math.PI / 2),
      onTop(button(.085, btnMat), 0, h, .66),
      onTop(button(.06, btnMat), -.48, h, .66), onTop(button(.06, btnMat), .48, h, .66),
      at(sphere(.014, M.glow('#4dff7a', 3)), .33, h + .004, .67),
      // the handle on its two mounts
      ...[-.52, .52].map(x => at(rbox(.14, .1, .2, .04, indigo), x, h - .05, -f + .03)),
      at(extrude((() => { const s = rr(THREE.Shape, 1.24, .46, .15); s.holes.push(rr(THREE.Path, 1.0, .24, .07)); return s; })(), .07, indigo, .018), 0, h - .02, -f - .14, -.95),
      // front: memory card doors with a finger notch and their letter, a groove, then the four ports
      ...[['A', -.36], ['B', .36]].map(([letter, x]) => group(
        at(rbox(.52, .24, .01, .05, seamMat), x, .74, f + .002),
        at(rbox(.5, .22, .02, .045, indigo), x, .74, f + .004),
        at(rbox(.12, .022, .01, .01, seamMat), x, .645, f + .015),
        at(label(letter, .06, .06, { color: '#cfc8ff', size: .8, opacity: .7 }), x - .2, .8, f + .015),
      )),
      at(seam(w - .24, .008, seamMat), 0, .5, f + .001),
      ...[-.5, -.17, .17, .5].map(x => at(gcPort(), x, .3, f)),
      // rubber feet and the fan vent on the left side
      ...[[-.6, -.65], [.6, -.65], [-.6, .65], [.6, .65]].map(([x, z]) => at(cyl(.06, .06, .02, M.matte('#141417', .9), 24), x, -.005, z)),
      onSide(slots(11, .42, .055, seamMat), -w / 2 - .001, .55, -.25, -1),
    );
    gc.userData.lift = 1.6; // seen a little more from above, so the lid and handle show
    return gc;
  },

  // Wii: the slim white tower on its stand, blue light along the disc slot, the SD card door, "Wii" on the side
  Wii() {
    const white = M.gloss('#f3f5f7', .2, .9), grey = M.matte('#ccd1d7', .4), y0 = .07;
    const w = .44, h = 1.57, d = 2.15, f = d / 2;
    return group(
      at(rbox(.95, .05, 1.35, .025, M.clear('#cfd8e2')), 0, .025, 0),
      at(rbox(.6, .07, .95, .03, grey), 0, .035, 0),
      at(rbox(w, h, d, .06, white), 0, y0 + h / 2, 0),
      // front: power with its light, reset, the slot and its glow, the SD card door
      at(rbox(.22, .07, .02, .02, white), 0, y0 + 1.47, f + .008), at(sphere(.016, M.glow('#4cff6a', 3)), 0, y0 + 1.47, f + .02),
      at(rbox(.15, .05, .02, .02, white), 0, y0 + 1.37, f + .008),
      at(rbox(.06, 1.02, .02, .02, BLACK), 0, y0 + .8, f + .002),
      at(rbox(.014, .96, .01, .005, M.glow('#45b6ff', 2.6)), 0, y0 + .8, f + .012),
      at(rbox(.36, .2, .016, .03, M.gloss('#eef0f2', .25, .6)), 0, y0 + .16, f + .006),
      at(seam(.38, .006, grey), 0, y0 + .275, f + .012),
      // the logo on the side and a few vents near the back
      onSide(label('Wii', 1.1, .42, { color: '#bfc5cc', font: '600', size: .9, opacity: .9 }), w / 2 + .002, y0 + .85, .25),
      onSide(slots(6, .3, .06, grey), w / 2 + .001, y0 + .35, -.8),
    );
  },

  // Wii U: the GamePad, slightly tilted back, screen on, sensor bar and camera, speakers, two sticks at the
  // top, d-pad and A B X Y below them, + and −, and TV, HOME and power under the screen
  'Wii U'() {
    const black = M.gloss('#16181c', .25, .9), grip = M.matte('#101215', .55), btn = M.gloss('#25282e', .3, .6), f = .095, ink = '#c8ccd4';
    const pad = group(
      at(rbox(2.55, 1.33, .19, .14, black), 0, 0, 0),
      at(rbox(2.3, .36, .24, .12, grip), 0, -.34, -.12),
      at(rbox(1.47, .86, .012, .03, M.gloss('#08090b', .1, 1)), 0, .03, f),
      at(plane(1.37, .77, M.glass(homeUI({ bg: ['#e9f4fb', '#bfe0f3'], select: '#00a8e8' }))), 0, .03, f + .008),
      at(rbox(.42, .05, .01, .02, M.gloss('#050607', .1, 1)), 0, .56, f + .002), at(knob(.018, .01, M.gloss('#26343f', .1)), .27, .56, f + .004),
      at(holes(6, 3, .035, .008), -.98, -.5, f + .002), at(holes(6, 3, .035, .008), .98, -.5, f + .002),
      at(stick(.11, '#2a2d33'), -.98, .36, f), at(stick(.11, '#2a2d33'), .98, .36, f),
      at(dpad(.25, btn), -.98, -.13, f),
      ...[['X', 0, .105], ['B', 0, -.105], ['A', .105, 0], ['Y', -.105, 0]].map(([l, x, y]) => at(button(.05, btn, l, ink), .98 + x, -.13 + y, f)),
      at(button(.028, btn, '+', ink), .74, -.3, f), at(button(.028, btn, '−', ink), .74, -.42, f),
      at(button(.028, btn, 'TV', ink), -.16, -.54, f), at(button(.04, btn, '⌂', ink), 0, -.54, f),
      at(button(.032, btn, '⏻', ink), .8, -.54, f), at(sphere(.012, M.glow('#4da3ff', 2)), .9, -.54, f + .006),
      at(label('Wii U', .3, .08, { color: '#5d6470', size: .8 }), -.62, -.55, f + .002),
      at(rbox(.5, .08, .22, .04, btn), -.95, .69, -.02), at(rbox(.5, .08, .22, .04, btn), .95, .69, -.02),
    );
    return at(pad, 0, .75, 0, -.22);
  },

  Switch() { return switchModel({ body: 1.73, height: 1.02, left: '#00b6f0', right: '#ff4b5c', screen: homeUI(), accent: null }); },
  'Switch 2'() { return switchModel({ body: 2.0, height: 1.16, left: '#26282c', right: '#26282c', screen: homeUI({ bg: ['#1b1c20', '#2a2d34'], ink: '#e8e8ea', select: '#4fc3ff' }), accent: ['#2ba8ff', '#ff4655'] }); },

  '3DS'() { return clamshell({ shell: '#1d64b3', inner: '#121418', kind: '3ds', topPic: gameScene(), bottomPic: homeUI({ bg: ['#f3f6f9', '#d3dde7'], tiles: ['#2a6fb0', '#ff8a00', '#38b000', '#e63946'] }) }); },
  DS() { return clamshell({ shell: '#e6e8ea', inner: '#d6d9dd', kind: 'ds', topPic: gameScene({ sky: ['#6a4cff', '#ffb0d0'], hills: ['#ffcc00', '#ff8800'] }), bottomPic: homeUI({ tiles: ['#1e4a8a', '#3fa34d', '#d1495b', '#edae49'] }) }); },

  // PlayStation 2: the black slab: raised ribs on the left of the top, the split front, the disc tray with
  // its logo, reset (green) and eject (blue), the ports bottom left, vents on the side
  PS2() {
    const black = M.matte('#16171b', .48), rib = M.matte('#26282e', .32), port_ = M.matte('#23252b', .45);
    const w = 3.01, h = .78, d = 1.82, f = d / 2;
    return group(
      at(rbox(w, h, d, .03, black), 0, h / 2, 0),
      ...Array.from({ length: 15 }, (_, i) => at(rbox(.032, .03, d - .12, .012, rib), -w / 2 + .1 + i * .062, h + .012, 0)),
      at(seam(w - .02, .012), 0, .42, f + .001),
      // disc tray with the logo
      at(rbox(1.86, .3, .02, .02, M.matte('#1c1d22', .4)), .5, .6, f + .004),
      at(label('PlayStation 2', .9, .12, { color: '#6f8bd0', size: .62 }), .2, .6, f + .016),
      // reset and eject with their lights
      at(rbox(.16, .07, .02, .015, port_), 1.3, .66, f + .006), at(rbox(.05, .012, .01, .003, M.glow('#38ff6a', 3)), 1.3, .66, f + .018),
      at(rbox(.16, .07, .02, .015, port_), 1.3, .54, f + .006), at(rbox(.05, .012, .01, .003, M.glow('#3aa0ff', 3)), 1.3, .54, f + .018),
      // controller ports and memory card slots, a vertical PS mark beside them
      ...[-1.25, -.9].map(x => [at(port(.24, .1, port_), x, .2, f), at(rbox(.26, .05, .02, .015, BLACK), x, .34, f + .002)]),
      at(label('PS2', .18, .07, { color: '#5b6070', size: .8, font: '800' }), -.55, .27, f + .002),
      at(port(.11, .045, port_, false), .95, .2, f), at(port(.11, .045, port_, false), 1.12, .2, f), at(port(.07, .045, port_, false), 1.3, .2, f),
      onSide(slots(10, .4, .07), w / 2 + .001, .4, 0),
    );
  },

  // PlayStation 3: the curved piano-black original: silver front strip, slot, touch buttons, side vents
  PS3() {
    const w = 3.25, d = 2.74, f = d / 2;
    const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, .62); s.bezierCurveTo(w / 2, 1.08, -w / 2, 1.08, -w / 2, .62); s.lineTo(-w / 2, 0);
    const shell = extrude(s, d, M.gloss('#0c0d10', .12, 1), .03); shell.position.y = .47;
    return group(
      shell,
      at(rbox(w + .04, .1, .04, .02, M.metal('#cfd3d8', .22)), 0, .07, f + .02),
      at(rbox(1.5, .02, .01, .008, BLACK), -.25, .5, f + .035),
      at(label('PLAYSTATION 3', .9, .1, { color: '#c9ccd2', size: .5, font: '400', spacing: 4 }), -.25, .66, f + .036),
      at(rbox(.16, .03, .01, .01, M.glow('#33ff66', 2.4)), 1.35, .36, f + .035),
      at(rbox(.16, .03, .01, .01, M.glow('#3a9bff', 1.6)), 1.35, .24, f + .035),
      // the USB ports on the lower left
      ...[-1.42, -1.25, -1.08, -.91].map(x => at(port(.1, .045, M.gloss('#16171b', .2, .8), false), x, .25, f + .025)),
      ...[1, -1].map(s => onSide(slots(14, .36, .06, M.matte('#1d1f24', .5)), s * (w / 2 + .03), .38, -.1, s)),
    );
  },

  // Xbox: the big black box, the green jewel on top, the tray, and four ports
  Xbox() {
    const black = M.matte('#1a1b1d', .5), sculpt = M.matte('#202124', .42), rim = M.matte('#2b2c30', .4);
    const w = 3.24, h = 1.04, d = 2.58, f = d / 2;
    const diag = Math.atan2(d, w), len = Math.hypot(w, d) - 1.05;
    const bar = r => at(rbox(.42, .06, .02, .02, M.glow('#7dff3a', 2.6)), 0, 0, 0, 0, 0, r);
    return group(
      at(rbox(w, h, d, .16, black), 0, h / 2, 0),
      // the X sculpted across the top, corner to corner
      ...[diag, -diag].map(a => at(rbox(len, .07, .5, .035, sculpt), 0, h + .015, 0, 0, a, 0)),
      // the jewel: a dark plinth, the green dome and its glowing X
      at(cyl(.52, .58, .08, M.matte('#232427', .35), 64), 0, h + .05, 0),
      squash(at(sphere(.44, M.gloss('#0f4a14', .12, 1)), 0, h + .08, 0), 1, .3, 1),
      at(group(bar(Math.PI / 4), bar(-Math.PI / 4)), 0, h + .215, 0, -Math.PI / 2),
      // front: tray with its green edge light, power and eject, the four ports
      at(rbox(1.7, .24, .03, .05, M.matte('#101113', .5)), 0, .74, f),
      at(seam(1.6, .012, M.glow('#4bd61f', .7)), 0, .6, f + .005),
      at(knob(.07, .03, M.matte('#2d2e31', .4)), 1.25, .76, f + .01), at(torus(.075, .012, M.glow('#7dff3a', 2.2)), 1.25, .76, f + .022),
      at(knob(.05, .03, rim), 1.25, .56, f + .01),
      ...[-1.3, -.92, .92, 1.3].map(x => at(port(.24, .12, rim), x, .24, f)),
      onSide(slots(9, .5, .08), w / 2 + .001, .52, -.4),
    );
  },

  // Xbox 360: white, its top and bottom curving in, the grey tray, the ring of light, vents on the sides
  'Xbox 360'() {
    const w = 3.09, h = .83, d = 2.58, f = d / 2, grey = M.gloss('#c8ccd0', .3, .5);
    const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.quadraticCurveTo(0, .07, w / 2, 0); s.lineTo(w / 2, h); s.quadraticCurveTo(0, h - .07, -w / 2, h); s.lineTo(-w / 2, 0);
    const shell = extrude(s, d, M.gloss('#f1f2f3', .24, .7), .04); shell.position.y = h / 2;
    const ring = group(...[0, 1, 2, 3].map(i => at(torus(.12, .016, M.glow('#55ff55', 2.6), Math.PI / 2 - .25), 0, 0, 0, 0, 0, i * Math.PI / 2 + .12)));
    const vent = () => group(...Array.from({ length: 40 }, (_, i) => at(rbox(.12, .035, .012, .012, M.matte('#8e949a', .6)), (i % 8 - 3.5) * .16, (Math.floor(i / 8) - 2) * .09, 0)));
    return group(
      shell,
      at(rbox(1.7, .2, .04, .04, grey), -.55, .52, f + .03),
      at(label('XBOX 360', .5, .08, { color: '#7a8088', size: .7, font: '600', spacing: 3 }), -.55, .52, f + .052),
      at(ring, 1.18, .5, f + .04), at(knob(.09, .03, M.gloss('#f7f7f7', .2)), 1.18, .5, f + .045), at(knob(.035, .02, M.gloss('#dfe2e5', .25)), 1.42, .5, f + .035),
      at(rbox(.7, .18, .03, .03, M.gloss('#d8dbde', .3)), .95, .17, f + .03),
      ...[1, -1].map(s => onSide(vent(), s * (w / 2 + .045), h / 2, -.1, s)),
    );
  },

  // NES: two-tone grey, the cartridge door with its label, the dark band with power, reset, red light
  // and two ports, ridges across the back of the top
  NES() {
    const light = M.matte('#c8c8c6', .55), dark = M.matte('#3f3f43', .55), mid = M.matte('#a6a6a4', .5);
    const w = 2.56, h = .9, d = 2.03, f = d / 2;
    return group(
      at(rbox(w, h, d, .05, light), 0, h / 2, 0),
      at(rbox(w + .01, .34, .03, .02, dark), 0, .22, f),
      at(seam(w, .02), 0, .4, f + .006),
      at(rbox(1.62, .4, .03, .02, mid), -.15, .64, f + .005),
      at(rbox(1.52, .32, .02, .015, light), -.15, .64, f + .02),
      at(label('Nintendo Entertainment System', 1.2, .08, { color: '#3a3a3e', size: .62, font: '700' }), -.15, .7, f + .032),
      at(rbox(.5, .04, .01, .01, mid), -.15, .56, f + .032),
      ...Array.from({ length: 8 }, (_, i) => at(rbox(w - .3, .03, .05, .01, dark), 0, h + .01, -.35 - i * .09)),
      at(rbox(.22, .1, .04, .02, light), -1.0, .22, f + .02), at(rbox(.22, .1, .04, .02, light), -.68, .22, f + .02),
      at(rbox(.05, .03, .02, .01, M.glow('#ff2a2a', 3)), -1.17, .22, f + .03),
      at(port(.15, .12, light, false), .78, .22, f + .02), at(port(.15, .12, light, false), 1.05, .22, f + .02),
    );
  },

  // Super Nintendo (PAL / Super Famicom): soft grey, the raised cartridge slot, darker power, reset and
  // eject, the four coloured dots, two ports
  SNES() {
    const light = M.gloss('#d4d4d8', .5, .25), dark = M.matte('#8d8d96', .5), slot = M.matte('#3a3a40', .6);
    const w = 2.0, h = .72, d = 2.42, f = d / 2, top = h * .8;
    return group(
      at(rbox(w, top, d, .1, light), 0, top / 2, 0),
      at(rbox(1.15, .14, .7, .06, light), 0, top + .02, -.25),
      at(rbox(.85, .03, .12, .015, slot), 0, top + .1, -.25),
      at(rbox(.24, .08, .14, .04, dark), -.62, top + .01, .5), at(rbox(.24, .08, .14, .04, dark), .62, top + .01, .5),
      at(rbox(.18, .06, .1, .03, dark), 0, top + .01, .55),
      ...['#d7263d', '#f2c14e', '#2e933c', '#3066be'].map((c, i) => onTop(knob(.032, .01, M.gloss(c, .3)), -.78 + i * .08, top + .002, .82)),
      onTop(label('SUPER NINTENDO', .6, .06, { color: '#5c5c66', size: .7, font: '800', italic: true }), -.36, top + .002, .95),
      at(port(.2, .11, dark, false), -.35, .16, f), at(port(.2, .11, dark, false), .35, .16, f),
      at(sphere(.022, M.glow('#ff3030', 3)), -.75, .34, f + .01),
    );
  },

  // Nintendo 64 (260 × 190 × 73 mm), charcoal. Seen from the front: low wings curving up into the raised
  // middle. On top of the middle: the cartridge slot with its two flaps toward the back, and at the front
  // power, the expansion cover and reset. On the front: the logo and name, the power light, four ports.
  N64() {
    const char = M.gloss('#2a2b30', .48, .3), dark = M.matte('#141518', .6), grey = M.matte('#64666e', .45);
    const w = 2.6, d = 1.9;
    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, .2);
    s.quadraticCurveTo(w / 2 - .02, .36, .95, .4);
    s.quadraticCurveTo(.64, .42, .6, .56);
    s.quadraticCurveTo(.57, .62, .48, .62);
    s.lineTo(-.48, .62);
    s.quadraticCurveTo(-.57, .62, -.6, .56);
    s.quadraticCurveTo(-.64, .42, -.95, .4);
    s.quadraticCurveTo(-w / 2 + .02, .36, -w / 2, .2);
    s.lineTo(-w / 2, 0);
    const body = extrude(s, d - .1, char, .05);
    body.geometry.computeBoundingBox();
    const bb = body.geometry.boundingBox, H = bb.max.y - bb.min.y, f = bb.max.z;
    body.position.y = -bb.min.y;
    const top = H, logo = group(...[['#ff3b30', -1, 1], ['#ffcc00', 1, 1], ['#34c759', -1, -1], ['#1e7bff', 1, -1]].map(([c, sx, sy]) => at(rbox(.06, .06, .02, .012, M.gloss(c, .3)), sx * .033, sy * .033, 0)));
    return group(
      body,
      // the cartridge slot with its two flaps, toward the back of the top
      at(rbox(.84, .02, .3, .015, dark), 0, top + .004, -.3),
      at(rbox(.8, .012, .13, .01, M.matte('#232428', .5)), 0, top + .012, -.37), at(rbox(.8, .012, .13, .01, M.matte('#232428', .5)), 0, top + .012, -.23),
      // at the front of the top: power, the expansion cover with its grip lines, reset
      at(rbox(.42, .016, .3, .02, M.matte('#202125', .5)), 0, top + .002, .5), ...[0, 1, 2].map(i => at(rbox(.26, .01, .014, .005, dark), 0, top + .012, .44 + i * .05)),
      at(rbox(.13, .045, .17, .025, grey), -.37, top + .012, .48), at(rbox(.13, .045, .17, .025, grey), .37, top + .012, .48),
      // the front: logo, name, power light and four ports
      at(logo, 0, top - .16, f + .002), at(label('NINTENDO 64', .46, .06, { color: '#9a9ca4', size: .72, font: '700' }), 0, top - .27, f + .002),
      at(sphere(.018, M.glow('#ff2d2d', 3)), .38, top - .17, f + .004),
      ...[-.48, -.16, .16, .48].map(x => at(port(.2, .1, grey), x, .17, f)),
    );
  },

  // Game Boy: the grey brick, the green screen in its dark bezel, domed magenta A and B, the speaker lines
  'Game Boy'() {
    const grey = M.matte('#c5c4c0', .55), bezel = M.matte('#5b5c66', .45), dark = M.matte('#26262b', .5), mag = M.gloss('#a0225e', .3, .5), f = .16, ink = '#2b2f7a';
    const scr = screenPic((g, W, H) => { g.fillStyle = '#9bbc0f'; g.fillRect(0, 0, W, H); g.fillStyle = '#306230'; g.font = '700 64px monospace'; g.textAlign = 'center'; g.fillText('PRESS START', W / 2, H / 2 + 20); g.fillStyle = '#8bac0f'; for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 1); });
    const pill = (x, y) => at(rbox(.11, .035, .03, .017, M.matte('#8e8f99', .5)), x, y, f + .01, 0, 0, .45);
    const gb = group(
      at(rbox(.9, 1.48, .32, .05, grey), 0, 0, 0),
      at(rbox(.78, .62, .02, .03, bezel), 0, .34, f),
      at(label('DOT MATRIX WITH STEREO SOUND', .6, .04, { color: '#c9c9d6', size: .75, font: '600' }), 0, .62, f + .012),
      at(plane(.47, .42, new THREE.MeshStandardMaterial({ map: scr, emissive: '#ffffff', emissiveMap: scr, emissiveIntensity: .35, roughness: .4 })), .03, .32, f + .012),
      at(sphere(.016, M.glow('#ff2a2a', 3)), -.32, .4, f + .01), at(label('BATTERY', .12, .03, { color: '#c9c9d6', size: .8 }), -.32, .35, f + .012),
      at(label('Nintendo GAME BOY', .62, .07, { color: ink, size: .7, font: '800', italic: true }), -.06, -.02, f + .002),
      at(dpad(.26, dark), -.22, -.24, f),
      at(button(.068, mag), .3, -.17, f), at(button(.068, mag), .12, -.25, f),
      at(label('A', .05, .05, { color: ink, size: .8 }), .3, -.27, f + .002), at(label('B', .05, .05, { color: ink, size: .8 }), .12, -.35, f + .002),
      pill(-.06, -.5), pill(.08, -.5),
      at(label('SELECT  START', .26, .03, { color: ink, size: .8 }), .01, -.56, f + .002, 0, 0, .45),
      ...Array.from({ length: 6 }, (_, i) => at(rbox(.025, .2, .02, .01, M.matte('#8d8c88', .6)), .18 + i * .045, -.6, f + .005, 0, 0, .45)),
    );
    return at(gb, 0, .76, 0, -.12);
  },

  // Game Boy Advance: indigo, wide, the screen in the middle, d-pad, A and B, shoulders, speaker
  'Game Boy Advance'() {
    const body = M.gloss('#4a3a9c', .35, .5), dark = M.matte('#2a2240', .5), btn = M.gloss('#cfc9e8', .3), f = .16;
    const gba = group(
      extrude(rr(THREE.Shape, 1.44, .82, .3), .24, body, .03),
      at(rbox(.8, .58, .02, .05, dark), 0, .03, f),
      at(plane(.6, .4, M.glass(gameScene(), .85)), 0, .05, f + .012),
      at(label('GAME BOY ADVANCE', .4, .035, { color: '#b9b4d8', size: .8, font: '700' }), 0, -.22, f + .012),
      at(dpad(.2, dark), -.53, .05, f), at(knob(.05, .04, btn), .56, .1, f + .01), at(knob(.05, .04, btn), .46, .0, f + .01),
      at(knob(.025, .02, dark), -.5, -.22, f), at(knob(.025, .02, dark), -.42, -.22, f),
      at(holes(4, 3, .03, .007), .52, -.22, f),
      at(rbox(.36, .06, .1, .03, dark), -.48, .4, 0), at(rbox(.36, .06, .1, .03, dark), .48, .4, 0),
    );
    return at(gba, 0, .46, 0, -.18);
  },

  // Mega Drive / Genesis: black, the big circle on top with the cartridge slot and "16-BIT", sliders, ports
  Genesis() {
    const black = M.gloss('#111214', .4, .45), slider = M.matte('#2a2b2f', .45);
    const w = 2.8, h = .62, d = 2.12, f = d / 2;
    return group(
      at(rbox(w, h, d, .08, black), 0, h / 2, 0),
      at(cyl(.75, .8, .06, M.gloss('#18191c', .35), 96), .35, h + .03, -.1),
      at(torus(.77, .02, M.matte('#c41e3a', .4)), .35, h + .04, -.1, Math.PI / 2),
      at(rbox(.9, .05, .2, .02, BLACK), .35, h + .07, -.1),
      onTop(label('16-BIT', .55, .1, { color: '#f2f2f2', size: .75, font: '800' }), .35, h + .062, .3),
      at(rbox(.2, .07, .12, .03, slider), -.95, h + .02, .6), at(rbox(.2, .07, .12, .03, slider), -.6, h + .02, .6),
      at(port(.22, .11, slider), -1.0, .25, f), at(port(.22, .11, slider), -.65, .25, f),
      at(knob(.03, .02, BLACK), 1.05, .3, f), at(rbox(.22, .05, .02, .02, slider), .8, .3, f),
      at(sphere(.02, M.glow('#ff2a2a', 3)), -1.25, .45, f + .005),
    );
  },

  // PlayStation: the grey original, the round disc lid with its logo, open, power and reset, ports
  PS1() {
    const grey = M.matte('#bdbbb6', .5), dark = M.matte('#57575c', .5), port_ = M.matte('#8d8b86', .5);
    const w = 2.7, h = .6, d = 1.88, f = d / 2;
    return group(
      at(rbox(w, h, d, .06, grey), 0, h / 2, 0),
      at(cyl(.66, .66, .03, M.matte('#c4c2bd', .45), 96), .45, h + .015, -.05),
      at(torus(.66, .012, dark), .45, h + .02, -.05, Math.PI / 2),
      onTop(label('PlayStation', .72, .12, { color: '#55555c', size: .6, font: '700' }), .45, h + .032, .15),
      // reset, power with its light, and the big open button, in a row on the left of the top
      at(cyl(.06, .06, .025, M.matte('#a9a7a2', .45), 40), -1.08, h + .012, .45),
      at(cyl(.075, .075, .025, M.matte('#a9a7a2', .45), 40), -.86, h + .012, .45), at(sphere(.018, M.glow('#38ff6a', 3)), -.86, h + .005, .3),
      at(cyl(.12, .12, .03, M.matte('#cfcdc8', .4), 48), -.56, h + .015, .45), at(torus(.12, .008, dark), -.56, h + .03, .45, Math.PI / 2),
      ...[-.95, -.55].map(x => [at(port(.24, .1, port_), x, .2, f), at(rbox(.26, .05, .02, .015, BLACK), x, .42, f + .002)]),
    );
  },
};
BUILD['GameCube / Wii'] = BUILD.GameCube;

// A Joy-Con outline: straight on the side that meets the screen, well rounded on the outer side
function joyShape(w, h, r) {
  const s = new THREE.Shape(), x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2, ri = .012;
  s.moveTo(x1 - ri, y0); s.quadraticCurveTo(x1, y0, x1, y0 + ri); s.lineTo(x1, y1 - ri); s.quadraticCurveTo(x1, y1, x1 - ri, y1);
  s.lineTo(x0 + r, y1); s.quadraticCurveTo(x0, y1, x0, y1 - r); s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0); s.lineTo(x1 - ri, y0);
  return s;
}
// The Switch family: the screen between two Joy-Cons. Left: minus, stick, four arrow buttons, capture.
// Right: plus, A B X Y, stick, home (and C on the Switch 2).
function switchModel({ body, height, left, right, screen, accent }) {
  const black = M.gloss('#1b1c20', .25, .9), btn = M.gloss('#26282d', .3, .6), jw = .38, d = .14, f = d / 2 + .012, ink = '#c9ccd3';
  const joy = (color, side) => { const m = extrude(joyShape(jw, height, .17), d, M.gloss(color, .3, .55), .012); if (side > 0) m.scale.x = -1; return at(m, side * (body / 2 + jw / 2 - .005), 0, 0); };
  const L = -body / 2 - jw / 2, R = body / 2 + jw / 2, r = .036;
  return at(group(
    at(rbox(body, height, d, .05, black), 0, 0, 0),
    at(rbox(body - .2, height - .14, .006, .03, M.gloss('#050506', .1, 1)), 0, 0, d / 2 + .002),
    at(plane(body - .3, height - .22, M.glass(screen, .95)), 0, 0, d / 2 + .007),
    at(rbox(body * .45, .012, .07, .006, M.matte('#050506', .6)), -body * .1, height / 2 + .001, 0),
    ...[-1, 1].map(s => at(rbox(.3, .05, .11, .025, btn), s * (body / 2 + jw / 2), height / 2 + .015, -.005)),
    joy(left, -1), joy(right, 1),
    at(rbox(.02, height - .02, d + .01, .008, M.matte('#0b0b0c', .6)), -body / 2 - .005, 0, 0), at(rbox(.02, height - .02, d + .01, .008, M.matte('#0b0b0c', .6)), body / 2 + .005, 0, 0),
    // left Joy-Con
    at(rbox(.07, .02, .02, .01, btn), L + .07, height / 2 - .1, f),
    at(stick(.075, '#2d2f34'), L, .2, f - .012),
    ...[[0, .085, 0], [0, -.085, Math.PI], [.085, 0, -Math.PI / 2], [-.085, 0, Math.PI / 2]].map(([x, y, a]) => at(button(r, btn, '▲', ink, a), L + x, -.16 + y, f - .012)),
    at(rbox(.06, .06, .02, .012, btn), L + .05, -.4, f), at(knob(.016, .022, M.matte('#111', .6)), L + .05, -.4, f + .002),
    // right Joy-Con
    at(group(at(rbox(.07, .02, .02, .01, btn), 0, 0, 0), at(rbox(.02, .07, .02, .01, btn), 0, 0, 0)), R - .07, height / 2 - .1, f),
    ...[['X', 0, .085], ['B', 0, -.085], ['A', .085, 0], ['Y', -.085, 0]].map(([l, x, y]) => at(button(r, btn, l, ink), R + x, .2 + y, f - .012)),
    at(stick(.075, '#2d2f34'), R, -.16, f - .012),
    at(button(.034, M.gloss('#3a3d44', .3, .6), '⌂', ink), R - .05, -.4, f - .012), at(torus(.04, .005, M.metal('#9da2aa', .3)), R - .05, -.4, f - .004),
    accent && [
      at(button(.026, btn, 'C', ink), R - .05, -.5, f - .012),
      at(torus(.1, .008, M.glow(accent[0], 1.1)), L, .2, f - .008), at(torus(.1, .008, M.glow(accent[1], 1.1)), R, -.16, f - .008),
      at(rbox(.018, height - .14, .02, .008, M.glow(accent[0], 1)), -body / 2 - .02, 0, d / 2 + .004), at(rbox(.018, height - .14, .02, .008, M.glow(accent[1], 1)), body / 2 + .02, 0, d / 2 + .004),
    ],
  ), 0, height / 2 + .1, 0, -.18);
}

// The DS family: an open clamshell with the hinge at the back, the top screen leaning back
function clamshell({ shell, inner, kind, topPic, bottomPic }) {
  const is3ds = kind === '3ds', outer = M.gloss(shell, .25, .9), face = M.matte(inner, .45), btn = M.gloss(is3ds ? '#2a2c30' : '#b9bdc3', .3);
  const w = is3ds ? 1.34 : 1.33, d = .74, t = .1, under = -t / 2 - .006;
  // the lid, built flat with its inner face down (-y), then opened about the hinge
  const lid = group(
    at(rbox(w, t, d, .05, outer), 0, 0, d / 2),
    at(rbox(w - .06, .01, d - .06, .02, face), 0, -t / 2 - .002, d / 2),
    at(rbox(is3ds ? .9 : .7, .006, .56, .02, M.gloss('#050506', .1, 1)), 0, under, d / 2 + .02),
    at(plane(is3ds ? .84 : .64, .5, M.glass(topPic)), 0, under - .004, d / 2 + .02, Math.PI / 2),
    ...[-1, 1].map(s => at(group(...Array.from({ length: 6 }, (_, i) => at(cyl(.008, .008, .01, BLACK, 10), (i % 2) * .03, 0, Math.floor(i / 2) * .03))), s * (is3ds ? .52 : .45) - .015, under, d / 2 - .02)),
    is3ds && at(cyl(.012, .012, .01, M.gloss('#1d2a38', .1), 16), 0, under, d - .06),
    is3ds && at(rbox(.025, .01, .14, .01, M.matte('#a9adb3', .4)), .55, under, d / 2 + .14),
  );
  lid.position.set(0, t * 2, -d / 2); lid.rotation.x = -Math.PI / 2 - .32;
  const top = t + .002;
  const bottom = group(
    at(rbox(w, t, d, .05, outer), 0, t / 2, 0),
    at(rbox(w - .06, .01, d - .06, .02, face), 0, top, 0),
    at(rbox(.7, .006, .55, .02, M.gloss('#050506', .1, 1)), 0, top + .004, -.04),
    at(plane(.64, .48, M.glass(bottomPic)), 0, top + .008, -.04, -Math.PI / 2),
    is3ds ? [at(cyl(.075, .075, .03, btn), -.5, top + .015, -.18), onTop(dpad(.16, btn), -.5, top, .12)] : onTop(dpad(.16, btn), -.48, top, -.06),
    ...[[0, -.065], [0, .065], [.065, 0], [-.065, 0]].map(([x, z]) => at(cyl(.028, .028, .02, btn), (is3ds ? .5 : .48) + x, top + .012, (is3ds ? -.1 : -.06) + z)),
    is3ds ? at(rbox(.6, .012, .05, .02, btn), 0, top + .006, .3) : [at(cyl(.02, .02, .015, btn), .44, top + .008, .2), at(cyl(.02, .02, .015, btn), .52, top + .008, .2)],
    // the hinge along the back
    at(cyl(.055, .055, w * .82, outer), 0, t + .03, -d / 2 + .02, 0, 0, Math.PI / 2),
  );
  return group(bottom, lid);
}

// ---------- Stage: renderer, studio light, shadow, turntable ----------
export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  scene.environmentIntensity = .55;
  const camera = new THREE.PerspectiveCamera(26, 1, .1, 100);
  const key = new THREE.DirectionalLight('#ffffff', 2.2); key.position.set(3, 7, 5); key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048); Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: .5, far: 20 }); key.shadow.radius = 6; key.shadow.bias = -.0004;
  const rim = new THREE.DirectionalLight('#8f7bff', 1.1); rim.position.set(-5, 3, -5);
  const fill = new THREE.HemisphereLight('#ffffff', '#202030', .5);
  scene.add(key, rim, fill);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShadowMaterial({ opacity: .32 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const turn = new THREE.Group(); scene.add(turn);
  let model = null, glows = [], shownAt = 0, sway = .5, running = false;

  function show(name, rimColor) {
    // Free the old console's materials and textures too (its 1024px lid art and labels), not only its shapes
    if (model) {
      turn.remove(model);
      model.traverse(o => {
        o.geometry?.dispose();
        for (const m of [].concat(o.material || [])) {
          for (const v of Object.values(m)) if (v?.isTexture && v !== GRAIN) v.dispose(); // the shared grain stays
          m.dispose();
        }
      });
    }
    const build = BUILD[name] || BUILD.GameCube;
    model = build();
    model.userData.lift ??= { PS1: 1.2, Genesis: 1.2, N64: 1.1, SNES: 1, Xbox: 1, NES: .6, PS2: .6 }[name] || 0;
    glows = [];
    model.traverse(o => { if (o.isMesh) { o.castShadow = !o.material.transparent; o.receiveShadow = true; if (o.material.userData.glow) glows.push(o.material); } });
    // Fit: about 2.7 units across, standing on the floor, centred on the turntable
    const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const scale = 2.7 / Math.max(size.x, size.z * .9, size.y * 1.25);
    model.scale.setScalar(scale);
    model.position.set(-c.x * scale, -box.min.y * scale, -c.z * scale);
    turn.add(model);
    const h = size.y * scale;
    camera.position.set(0, 1.5 + h * .4 + (model.userData.lift || 0), 9.6);
    camera.lookAt(0, h * .45, 0);
    if (rimColor) rim.color.set(rimColor);
    // Flat handhelds only sway a little, so they never turn edge-on; consoles show more of their sides
    sway = size.z * 3 < Math.max(size.x, size.y) ? .3 : .55;
    shownAt = performance.now();
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ease = x => 1 - Math.pow(1 - x, 3);
  function frame(now) {
    const t = now / 1000, k = ease(Math.min(1, (now - shownAt) / 1100));
    // comes in turning and rising, then sways slowly around a three-quarter front view, floating a little
    turn.rotation.y = -.35 + Math.sin(t * .45) * sway + (1 - k) * 1.4;
    turn.position.y = .18 + Math.sin(t * 1.3) * .045 - (1 - k) * .35;
    turn.scale.setScalar(.82 + .18 * k);
    for (const m of glows) m.emissiveIntensity = m.userData.glow * (.75 + .25 * Math.sin(t * 3.2));
    renderer.render(scene, camera);
    if (running) requestAnimationFrame(frame);
  }
  new ResizeObserver(resize).observe(canvas); resize();
  // Only draws while shown: the launch screen starts it and stops it
  const play = () => { if (!running) { running = true; resize(); requestAnimationFrame(frame); } };
  const pause = () => { running = false; };
  // For checking the models side by side: one still picture of a console, from a given angle
  function still(name, angle = -.35) {
    show(name); turn.rotation.y = angle; turn.position.y = .18; turn.scale.setScalar(1);
    renderer.setSize(960, 720, false); camera.aspect = 4 / 3; camera.updateProjectionMatrix();
    renderer.render(scene, camera); const pic = canvas.toDataURL('image/png');
    resize(); return pic;
  }
  return { show, still, play, pause, has: name => !!BUILD[name] };
}

// The launch screen's console models: procedural 3D consoles built in code with photographic studio
// softbox lighting, PBR micro-textures, and grounded shadows.
// Units: 1 = 100 mm, true hardware proportions. Every model stands on y = 0, front towards +z.
import * as THREE from './vendor/three/three.module.min.js';
import { RoundedBoxGeometry } from './vendor/three/RoundedBoxGeometry.js';

// ---------- Photographic Studio Softbox Environment (PMREM) ----------
function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#090b10');

  const panel = (w, h, color, intensity, pos, look = [0, 0, 0]) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(...pos);
    mesh.lookAt(...look);
    envScene.add(mesh);
  };

  panel(12, 8, '#ffffff', 1.45, [1.5, 13, -3.5], [0, 0, 0]);
  panel(10, 9, '#fff6eb', 2.1, [11, 6, 10], [0, 0, 0]);
  panel(9, 10, '#d8e8ff', 1.15, [-12, 4, 8], [0, 0, 0]);
  panel(16, 4.5, '#e8f1ff', 2.6, [0, 6.5, -12], [0, 0, 0]);
  panel(24, 24, '#1a1e28', 0.55, [0, -6, 0], [0, 0, 0]);
  panel(8, 8, '#050608', 1.0, [-9, 1, -2], [0, 0, 0]);
  panel(8, 8, '#050608', 1.0, [9, 1, -2], [0, 0, 0]);

  const rt = pmrem.fromScene(envScene, 0.025);
  envScene.traverse(o => {
    if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); }
  });
  pmrem.dispose();
  return rt.texture;
}

// ---------- Shared Procedural Micro-Textures (never disposed on model switch) ----------
function makeNoiseTex(size, minV, maxV, repeat = 6) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), img = g.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = minV + Math.random() * (maxV - minV);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  return t;
}

const ABS_ROUGH = makeNoiseTex(256, 212, 252, 8);
const ABS_BUMP = makeNoiseTex(256, 110, 146, 10);
const MATTE_BUMP = makeNoiseTex(256, 95, 160, 14);

const BRUSHED = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#d0d0d0'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const v = 188 + Math.floor(Math.random() * 58);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(0, y, 256, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  return t;
})();

const HALO_TEX = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 1, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,0.95)');
  gr.addColorStop(0.2, 'rgba(255,255,255,0.52)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.12)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const SHADOW_TEX = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 18, 128, 128, 122);
  gr.addColorStop(0, 'rgba(0,0,0,0.56)');
  gr.addColorStop(0.45, 'rgba(0,0,0,0.24)');
  gr.addColorStop(0.8, 'rgba(0,0,0,0.05)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
})();

const SHARED_TEXTURES = new Set([ABS_ROUGH, ABS_BUMP, MATTE_BUMP, BRUSHED, HALO_TEX, SHADOW_TEX]);
const capTops = new Map();
const glyphs = new Map();

// ---------- Realistic PBR Material Presets ----------
const M = {
  piano: (color, rough = .08, coat = 1.0, coatRough = .04) => new THREE.MeshPhysicalMaterial({
    color, roughness: rough, metalness: 0, clearcoat: coat, clearcoatRoughness: coatRough, reflectivity: .9,
  }),
  metallicPaint: (color, rough = .22, metal = .52, coat = 1.0) => new THREE.MeshPhysicalMaterial({
    color, roughness: rough, roughnessMap: ABS_ROUGH, bumpMap: ABS_BUMP, bumpScale: .0015,
    metalness: metal, clearcoat: coat, clearcoatRoughness: .06,
  }),
  abs: (color, rough = .42, coat = .18, bump = .003) => new THREE.MeshPhysicalMaterial({
    color, roughness: rough, roughnessMap: ABS_ROUGH, bumpMap: ABS_BUMP, bumpScale: bump,
    metalness: 0, clearcoat: coat, clearcoatRoughness: .38,
  }),
  matteAbs: (color, rough = .62, bump = .005) => new THREE.MeshStandardMaterial({
    color, roughness: rough, roughnessMap: ABS_ROUGH, bumpMap: MATTE_BUMP, bumpScale: bump, metalness: 0,
  }),
  rubber: (color, rough = .88) => new THREE.MeshStandardMaterial({
    color, roughness: rough, roughnessMap: ABS_ROUGH, bumpMap: MATTE_BUMP, bumpScale: .007, metalness: 0,
  }),
  metal: (color, rough = .26, metalness = .92) => new THREE.MeshStandardMaterial({
    color, roughness: rough, roughnessMap: BRUSHED, bumpMap: BRUSHED, bumpScale: .002, metalness,
  }),
  brass: () => new THREE.MeshStandardMaterial({ color: '#c9a654', roughness: .32, metalness: .95 }),
  ledCore: (color, power = 2.6) => {
    const m = new THREE.MeshStandardMaterial({ color: '#111114', emissive: color, emissiveIntensity: power, roughness: .25 });
    m.userData.glow = power;
    return m;
  },
  screenGlass: (map, power = .88) => new THREE.MeshPhysicalMaterial({
    color: '#030508', roughness: .04, metalness: .05, clearcoat: 1.0, clearcoatRoughness: .03,
    emissive: '#ffffff', emissiveMap: map, emissiveIntensity: power,
  }),
  acrylic: (color = '#dce8f5', opacity = .42, rough = .12) => new THREE.MeshPhysicalMaterial({
    color, roughness: rough, metalness: 0, transmission: .72, thickness: .18, ior: 1.49,
    transparent: true, opacity, clearcoat: .8, clearcoatRoughness: .08,
  }),
  // Compatibility aliases for classic console builders
  gloss: (color, rough = .3, coat = .65) => new THREE.MeshPhysicalMaterial({
    color, roughness: rough, roughnessMap: ABS_ROUGH, bumpMap: ABS_BUMP, bumpScale: .002, metalness: 0, clearcoat: coat, clearcoatRoughness: .16,
  }),
  matte: (color, rough = .6) => new THREE.MeshStandardMaterial({
    color, roughness: rough, roughnessMap: ABS_ROUGH, bumpMap: MATTE_BUMP, bumpScale: .004, metalness: 0,
  }),
  glow: (color, power = 2.4) => {
    const m = new THREE.MeshStandardMaterial({ color: '#111114', emissive: color, emissiveIntensity: power, roughness: .28 });
    m.userData.glow = power;
    return m;
  },
  glass: (map, power = .88) => new THREE.MeshPhysicalMaterial({
    color: '#040609', roughness: .05, clearcoat: 1, clearcoatRoughness: .04, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: power,
  }),
  clear: (color = '#d9e4ee') => new THREE.MeshPhysicalMaterial({
    color, roughness: .1, transmission: .8, thickness: .2, ior: 1.48, transparent: true,
  }),
};

const VOID = M.matteAbs('#040406', .94, .001);
const BLACK = VOID;
const SHARED_MATERIALS = new Set([VOID]);

// ---------- Geometry Helpers ----------
const rbox = (w, h, d, r, mat, seg = 5) => new THREE.Mesh(
  new RoundedBoxGeometry(w, h, d, seg, Math.max(.001, Math.min(r, Math.min(w, h, d) / 2 - .0012))),
  mat
);
const cyl = (rt, rb, h, mat, seg = 56) => new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
const torus = (r, tube, mat, arc = Math.PI * 2) => new THREE.Mesh(new THREE.TorusGeometry(r, tube, 16, 96, arc), mat);
const sphere = (r, mat, seg = 36) => new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.round(seg * .6)), mat);
const plane = (w, h, mat) => new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
function at(o, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { o.position.set(x, y, z); o.rotation.set(rx, ry, rz); return o; }
const squash = (o, x, y, z) => { o.scale.set(x, y, z); return o; };
function group(...items) { const g = new THREE.Group(); items.flat(3).forEach(i => i && g.add(i)); return g; }

function rr(Ctor, w, h, r, cx = 0, cy = 0) {
  const s = new Ctor(), x = cx - w / 2, y = cy - h / 2;
  const rad = Math.min(r, w / 2 - .001, h / 2 - .001);
  s.moveTo(x + rad, y); s.lineTo(x + w - rad, y); s.quadraticCurveTo(x + w, y, x + w, y + rad);
  s.lineTo(x + w, y + h - rad); s.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  s.lineTo(x + rad, y + h); s.quadraticCurveTo(x, y + h, x, y + h - rad);
  s.lineTo(x, y + rad); s.quadraticCurveTo(x, y, x + rad, y);
  return s;
}

function extrude(shape, depth, mat, bevel = .012, center = true, seg = 36) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: seg,
  });
  if (center) g.center();
  return new THREE.Mesh(g, mat);
}

const knob = (r, h, mat, seg = 40) => { const m = cyl(r, r, h, mat, seg); m.rotation.x = Math.PI / 2; return m; };
const onSide = (o, x, y, z, dir = 1) => at(group(o), x, y, z, 0, dir * Math.PI / 2);
const onTop = (o, x, y, z) => at(group(o), x, y, z, -Math.PI / 2);

function glowHalo(color, w, h = w, opacity = .42) {
  const mat = new THREE.MeshBasicMaterial({
    map: HALO_TEX, color, transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  mat.userData.halo = opacity;
  return plane(w, h, mat);
}

function led(r, color, power = 2.6, haloSize = r * 4.5, haloOpacity = .42) {
  return group(
    sphere(r, M.ledCore(color, power), 20),
    at(glowHalo(color, haloSize, haloSize, haloOpacity), 0, 0, r * .85),
  );
}

function port(w, h, rim, pins = true, usb = false) {
  const r = Math.min(w, h) * .22;
  return group(
    at(rbox(w + .042, h + .042, .02, r + .014, rim), 0, 0, 0),
    at(rbox(w, h, .022, r, VOID), 0, 0, .006),
    usb && at(rbox(w - .012, h - .012, .018, r * .6, M.metal('#9aa0aa', .32)), 0, 0, .008),
    usb && at(rbox(w - .022, h - .022, .018, r * .5, VOID), 0, 0, .01),
    pins && at(rbox(w * .64, h * .22, .012, .003, usb ? M.matteAbs('#1e222a', .5) : M.metal('#a6acb6', .3)), 0, usb ? h * .14 : 0, .014),
  );
}

const seam = (w, h, mat = VOID) => rbox(w, h, .007, Math.min(w, h) / 2.2, mat);
const slots = (n, len, gap, mat = VOID, thick = .018) => group(
  ...Array.from({ length: n }, (_, i) => at(rbox(thick, len, .014, thick / 2.2, mat), (i - (n - 1) / 2) * gap, 0, 0))
);
const holes = (cols, rows, gap, r, mat = VOID) => group(
  ...Array.from({ length: cols * rows }, (_, i) => at(knob(r, .01, mat, 12), (i % cols - (cols - 1) / 2) * gap, (Math.floor(i / cols) - (rows - 1) / 2) * gap, 0))
);

function fanBlades(radius, bladeCount = 7) {
  const mat = M.matteAbs('#181a20', .58);
  return group(
    at(cyl(radius * .28, radius * .28, .02, mat, 24), 0, 0, 0, Math.PI / 2),
    ...Array.from({ length: bladeCount }, (_, i) => {
      const a = (i / bladeCount) * Math.PI * 2;
      return at(rbox(radius * .72, radius * .26, .01, .008, mat), Math.cos(a) * radius * .45, Math.sin(a) * radius * .45, 0, .25, 0, a);
    })
  );
}

// ---------- Canvas Texture Helpers ----------
const shade = (hex, k = .55) => {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.min(255, Math.round(v * k)));
  return `rgb(${c})`;
};

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function label(text, w, h, { color = '#ffffff', font = '700', size = .62, opacity = 1, italic = false, spacing = 0 } = {}) {
  const t = canvasTex(1024, Math.max(40, Math.round(1024 * h / w)), (g, W, H) => {
    g.fillStyle = color; g.globalAlpha = opacity; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `${italic ? 'italic ' : ''}${font} ${Math.round(H * size)}px "Segoe UI", Arial, sans-serif`;
    if (spacing) g.letterSpacing = `${spacing}px`;
    g.fillText(text, W / 2, H / 2 + H * .03);
  });
  return plane(w, h, new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: .42, depthWrite: false }));
}

function capTop(color) {
  if (!capTops.has(color)) {
    const tex = canvasTex(256, 256, (g, W) => {
      const c = W / 2;
      const gr = g.createRadialGradient(c, c * .85, 6, c, c, c);
      gr.addColorStop(0, shade(color, .72));
      gr.addColorStop(.58, color);
      gr.addColorStop(.84, shade(color, 1.25));
      gr.addColorStop(1, shade(color, .5));
      g.fillStyle = gr; g.beginPath(); g.arc(c, c, c, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 3;
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        g.beginPath();
        g.moveTo(c + Math.cos(a) * c * .75, c + Math.sin(a) * c * .75);
        g.lineTo(c + Math.cos(a) * c * .97, c + Math.sin(a) * c * .97);
        g.stroke();
      }
      g.strokeStyle = 'rgba(255,255,255,.08)'; g.lineWidth = 2;
      g.beginPath(); g.arc(c, c, c * .68, 0, Math.PI * 2); g.stroke();
    });
    SHARED_TEXTURES.add(tex);
    capTops.set(color, tex);
  }
  return capTops.get(color);
}

function stick(r, color = '#24262b', collarColor = null) {
  const mat = M.rubber(color, .82);
  return group(
    at(knob(r * 1.38, .014, VOID, 48), 0, 0, 0),
    at(torus(r * 1.34, r * .055, M.matteAbs('#16181d', .5)), 0, 0, .009),
    collarColor && at(knob(r * 1.12, .016, M.abs(collarColor, .42, .2), 40), 0, 0, .01),
    at(knob(r * .42, .068, collarColor ? M.abs(collarColor, .45, .15) : M.matteAbs('#1d1f24', .55), 24), 0, 0, .036),
    at(cyl(r * 1.02, r * .86, .05, mat, 48), 0, 0, .078, Math.PI / 2),
    at(torus(r * .9, r * .1, mat), 0, 0, .102),
    at(new THREE.Mesh(new THREE.CircleGeometry(r * .88, 48), new THREE.MeshStandardMaterial({ map: capTop(color), roughness: .84 })), 0, 0, .103),
  );
}

function glyph(text, ink) {
  const k = text + '|' + ink;
  if (!glyphs.has(k)) {
    const tex = canvasTex(128, 128, (g, W) => {
      g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `700 ${text.length > 1 ? 48 : 76}px "Segoe UI", "Segoe UI Symbol", Arial`;
      g.fillText(text, W / 2, W / 2 + 4);
    });
    SHARED_TEXTURES.add(tex);
    glyphs.set(k, tex);
  }
  return glyphs.get(k);
}

function button(r, mat, mark = null, ink = '#d6dae2', spin = 0) {
  const h = r * .5;
  return group(
    at(knob(r * 1.18, .007, VOID, 40), 0, 0, 0),
    at(knob(r, h, mat, 40), 0, 0, h / 2),
    squash(at(sphere(r * .995, mat, 32), 0, 0, h), 1, 1, .26),
    mark && at(plane(r * 1.14, r * 1.14, new THREE.MeshStandardMaterial({ map: glyph(mark, ink), transparent: true, depthWrite: false, roughness: .4 })), 0, 0, h + r * .26 + .003, 0, 0, spin),
  );
}

const dpad = (s, mat) => {
  const t = s * .22;
  return group(
    at(rbox(s * 1.1, s * .39, .012, .028, VOID), 0, 0, 0),
    at(rbox(s * .39, s * 1.1, .012, .028, VOID), 0, 0, 0),
    at(rbox(s, s * .32, t, s * .065, mat), 0, 0, t / 2),
    at(rbox(s * .32, s, t, s * .065, mat), 0, 0, t / 2),
    squash(at(sphere(s * .09, M.matteAbs('#08090c', .55), 24), 0, 0, t), 1, 1, .2),
  );
};

// ---------- Screen Textures ----------
const screenPic = (draw, w = 640, h = 400) => canvasTex(w, h, draw);
function realisticHomeUI({ dark = true, select = '#00b4ff', accent = '#ff4757', title = 'Your game', subtitle = 'Ready to play' } = {}) {
  return canvasTex(1024, 576, (g, W, H) => {
    const bg = g.createLinearGradient(0, 0, 0, H);
    if (dark) { bg.addColorStop(0, '#181a20'); bg.addColorStop(1, '#101217'); }
    else { bg.addColorStop(0, '#eef1f6'); bg.addColorStop(1, '#dce2eb'); }
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const ink = dark ? '#eef1f6' : '#252932', sub = dark ? '#8a92a4' : '#656e80';
    g.fillStyle = accent; g.beginPath(); g.arc(54, 48, 22, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = '700 20px "Segoe UI", Arial'; g.textAlign = 'center'; g.fillText('A', 54, 55);
    g.fillStyle = ink; g.font = '600 24px "Segoe UI", Arial'; g.textAlign = 'right';
    g.fillText('12:00', W - 122, 56);
    g.strokeStyle = ink; g.lineWidth = 3; g.strokeRect(W - 96, 36, 44, 22);
    g.fillStyle = ink; g.fillRect(W - 52, 42, 5, 10);
    g.fillStyle = '#38d86b'; g.fillRect(W - 91, 41, 34, 12);
    const cards = [
      ['#1a659e', '#0c2d48', '#f7c948', 'BOTW'],
      ['#d62828', '#6a040f', '#ffbe0b', 'MKW'],
      ['#2d6a4f', '#081c15', '#95d5b2', 'AC'],
      ['#7209b7', '#240046', '#f72585', 'S3'],
      ['#e76f51', '#7f2912', '#f4a261', 'DK'],
    ];
    const size = 166, gap = 22, y0 = 132;
    cards.forEach(([c1, c2, hi, tag], i) => {
      const x = 52 + i * (size + gap);
      const cg = g.createLinearGradient(x, y0, x + size, y0 + size);
      cg.addColorStop(0, c1); cg.addColorStop(1, c2);
      g.fillStyle = cg; g.beginPath(); g.roundRect(x, y0, size, size, 12); g.fill();
      g.fillStyle = hi; g.globalAlpha = .25;
      g.beginPath(); g.arc(x + size * .65, y0 + size * .38, size * .34, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#000'; g.globalAlpha = .22;
      g.beginPath(); g.moveTo(x, y0 + size); g.lineTo(x + size * .45, y0 + size * .55); g.lineTo(x + size, y0 + size); g.fill();
      g.globalAlpha = 1;
      g.fillStyle = '#ffffff'; g.font = '800 28px "Segoe UI", Arial'; g.textAlign = 'left';
      g.fillText(tag, x + 16, y0 + size - 18);
    });
    g.strokeStyle = select; g.lineWidth = 5;
    g.beginPath(); g.roundRect(45, y0 - 7, size + 14, size + 14, 16); g.stroke();
    g.fillStyle = select; g.font = '700 26px "Segoe UI", Arial'; g.textAlign = 'left';
    g.fillText(title, 52, y0 - 24);
    g.fillStyle = sub; g.font = '500 18px "Segoe UI", Arial';
    g.fillText(subtitle, 52, y0 + size + 36);
    ['#e63946', '#ff9f1c', '#2ec4b6', '#3a86ff', '#8338ec', '#7c8594'].forEach((c, i) => {
      const cx = W / 2 + (i - 2.5) * 86, cy = H - 72;
      g.fillStyle = dark ? '#252933' : '#ffffff';
      g.beginPath(); g.arc(cx, cy, 28, 0, Math.PI * 2); g.fill();
      g.fillStyle = c; g.beginPath(); g.arc(cx, cy, 12, 0, Math.PI * 2); g.fill();
    });
    const sheen = g.createLinearGradient(0, 0, W * .7, H);
    sheen.addColorStop(0, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0.0)');
    sheen.addColorStop(1, 'rgba(255,255,255,0.03)');
    g.fillStyle = sheen; g.fillRect(0, 0, W, H);
  });
}

function gameScene({ sky = ['#1d6fd8', '#6ec6ff', '#d2f0ff'], hills = ['#2b6cb0', '#2c8f4e', '#1e6e38'], sun = '#fff5b8' } = {}) {
  return screenPic((g, W, H) => {
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, sky[0]); gr.addColorStop(.55, sky[1] || sky[0]); gr.addColorStop(1, sky[2] || sky[1] || sky[0]);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = sun; g.beginPath(); g.arc(W * .78, H * .22, 36, 0, Math.PI * 2); g.fill();
    hills.forEach((c, i) => {
      g.fillStyle = c; g.beginPath(); g.moveTo(0, H);
      for (let x = 0; x <= W; x += 12) g.lineTo(x, H * (.58 + i * .09) + Math.sin(x / (85 - i * 18) + i * 1.4) * 20);
      g.lineTo(W, H); g.fill();
    });
  }, 640, 384);
}

// ---------- The Consoles ----------
const BUILD = {
  GameCube() {
    const indigo = M.abs('#3f3494', .42, .22, .0035);
    const indigoDark = M.matteAbs('#292263', .58, .003);
    const frontGrey = M.abs('#d2d3da', .46, .16, .003);
    const frontRecess = M.matteAbs('#afb0b9', .58, .002);
    const btnGrey = M.abs('#bdbec7', .38, .24, .002);
    const seamMat = M.matteAbs('#1a1540', .68, .002);
    const jewelBlack = M.piano('#07070a', .06, 1.0, .03);
    const w = 1.5, h = 1.1, d = 1.61, f = d / 2;

    const gcPort = () => {
      const r = .092;
      const pins = [-.028, 0, .028].flatMap(px => [-.013, .013].map(py => at(knob(.0055, .008, M.brass(), 10), px, py, .011)));
      return group(
        at(torus(r + .008, .011, frontRecess), 0, 0, .004),
        at(knob(r, .012, VOID, 36), 0, 0, .003),
        at(rbox(.064, .018, .014, .004, frontGrey), 0, r - .005, .005),
        at(rbox(.112, .054, .012, .009, M.matteAbs('#60636d', .52)), 0, 0, .006),
        ...pins,
      );
    };

    const portDots = count => group(
      ...Array.from({ length: count }, (_, i) => at(knob(.011, .008, frontRecess, 12), (i - (count - 1) / 2) * .032, 0, 0))
    );

    const jewelTex = canvasTex(512, 512, (g, W) => {
      const cx = W / 2, cy = W * .44, s = 88;
      const P = a => [cx + s * Math.cos(a), cy + s * Math.sin(a)];
      const hex = [...Array(6)].map((_, i) => P(-Math.PI / 2 + i * Math.PI / 3));
      const bg = g.createRadialGradient(cx, cy * .72, 16, cx, cy, W * .5);
      bg.addColorStop(0, '#1c1b29'); bg.addColorStop(1, '#060609');
      g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, W * .49, 0, Math.PI * 2); g.fill();
      g.strokeStyle = g.fillStyle = '#c4c2eb'; g.lineWidth = 16; g.lineJoin = 'round';
      g.beginPath(); hex.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke();
      g.beginPath(); [hex[1], hex[3], hex[5]].forEach(([x, y]) => { g.moveTo(cx, cy); g.lineTo(x, y); }); g.stroke();
      const k = .42, q = a => [cx + s * k * Math.cos(a), cy + s * k * Math.sin(a) + s * .2];
      g.fillStyle = '#e8e6ff';
      g.beginPath(); g.moveTo(cx, cy + s * .2); g.lineTo(...q(Math.PI / 6)); g.lineTo(...q(Math.PI * 1.5)); g.lineTo(...q(Math.PI * 5 / 6)); g.closePath(); g.fill();
      g.fillStyle = '#d6d5e6'; g.font = '700 30px "Segoe UI", Arial'; g.textAlign = 'center'; g.letterSpacing = '5px';
      g.fillText('NINTENDO GAMECUBE', cx, cy + s + 64);
    });

    const topButton = (r, x, z, caption) => group(
      at(cyl(r * 1.16, r * 1.16, .008, seamMat, 40), x, h + .001, z),
      at(cyl(r, r * 1.02, .036, btnGrey, 40), x, h + .018, z),
      at(torus(r * .98, .005, btnGrey), x, h + .035, z, Math.PI / 2),
      onTop(label(caption, .22, .042, { color: '#b9b4e4', size: .75, font: '700', opacity: .8 }), x, h + .003, z + r + .055),
    );

    const gc = group(
      at(rbox(w, h - .07, d, .075, indigo, 6), 0, h / 2 + .035, 0),
      at(rbox(w - .05, .09, d - .05, .035, indigoDark, 4), 0, .045, 0),
      at(cyl(.61, .62, .02, indigo, 96), 0, h + .007, -.06),
      at(torus(.618, .006, seamMat), 0, h + .018, -.06, Math.PI / 2),
      at(cyl(.305, .318, .022, jewelBlack, 72), 0, h + .018, -.06),
      at(plane(.58, .58, new THREE.MeshPhysicalMaterial({ map: jewelTex, transparent: true, roughness: .05, clearcoat: 1, depthWrite: false })), 0, h + .031, -.06, -Math.PI / 2),
      topButton(.076, -.5, .58, 'POWER'),
      topButton(.044, -.6, .34, 'RESET'),
      topButton(.08, .5, .58, 'OPEN'),
      at(rbox(.064, .024, .064, .008, M.acrylic('#ffcf96', .78, .18)), 0, h + .006, .63),
      at(led(.015, '#ff8000', 3.0, .18, .48), 0, h + .018, .63, -Math.PI / 2),
      ...[-.52, .52].map(x => at(rbox(.13, .11, .22, .032, indigo), x, h - .05, -f + .02)),
      at(extrude((() => { const s = rr(THREE.Shape, 1.24, .46, .15); s.holes.push(rr(THREE.Path, 1.0, .24, .07)); return s; })(), .062, indigo, .016), 0, h - .03, -f - .15, -.9),
      at(rbox(w - .12, .82, .016, .048, seamMat, 4), 0, .54, f - .005),
      at(rbox(w - .145, .795, .026, .042, frontGrey, 5), 0, .54, f - .001),
      at(seam(w - .16, .008, frontRecess), 0, .44, f + .013),
      ...[-.48, -.16, .16, .48].map((x, i) => group(
        at(gcPort(), x, .63, f + .012),
        at(portDots(i + 1), x, .785, f + .014),
      )),
      ...[['SLOT A', -.34], ['SLOT B', .34]].map(([txt, x]) => group(
        at(rbox(.52, .19, .012, .03, frontRecess), x, .28, f + .008),
        at(rbox(.485, .162, .018, .024, frontGrey), x, .28, f + .012),
        at(rbox(.11, .016, .01, .006, frontRecess), x, .35, f + .02),
        at(label(txt, .2, .04, { color: '#6b6d78', size: .78, font: '700' }), x, .275, f + .022),
      )),
      onSide(group(
        at(rbox(.72, .52, .014, .04, VOID), 0, 0, -.008),
        at(fanBlades(.21, 7), 0, 0, -.002),
        slots(11, .45, .058, indigoDark, .024),
      ), -w / 2 - .002, .56, -.12, -1),
      onSide(group(
        at(rbox(.72, .52, .014, .04, VOID), 0, 0, -.008),
        slots(11, .45, .058, indigoDark, .024),
      ), w / 2 + .002, .56, -.12, 1),
      at(group(
        at(rbox(1.18, .26, .014, .03, indigoDark), 0, .24, -f - .002),
        at(port(.18, .07, indigoDark, true, false), -.34, .24, -f - .006),
        at(port(.18, .07, indigoDark, true, false), 0, .24, -f - .006),
        at(port(.11, .09, indigoDark, false, false), .34, .24, -f - .006),
      ), 0, 0, 0),
      ...[[-.58, -.62], [.58, -.62], [-.58, .62], [.58, .62]].map(([x, z]) => at(cyl(.062, .062, .02, M.rubber('#121216', .92), 24), x, .005, z)),
    );
    gc.userData.lift = 1.38;
    return gc;
  },

  Wii() {
    const white = M.piano('#f2f4f7', .08, 1.0, .04);
    const silver = M.metal('#c2c8d2', .28, .88);
    const grey = M.matteAbs('#bfc5ce', .45, .002);
    const w = .44, h = 1.58, d = 2.16, f = d / 2;

    const tower = group(
      at(rbox(w, h, d, .028, white, 5), 0, h / 2, 0),
      at(seam(w - .05, .006, grey), 0, h + .001, -.12, Math.PI / 2),
      at(seam(w - .05, .006, grey), 0, h + .001, .42, Math.PI / 2),
      at(rbox(.145, .056, .016, .012, white), -.085, 1.44, f + .005),
      at(led(.012, '#3ef562', 2.6, .1, .38), -.12, 1.44, f + .016),
      at(rbox(.11, .044, .016, .01, white), -.085, 1.35, f + .005),
      at(rbox(.095, .044, .016, .01, white), .11, 1.44, f + .005),
      at(rbox(.046, 1.04, .018, .014, VOID), .06, .8, f + .002),
      at(rbox(.013, .98, .012, .005, M.ledCore('#2cb4ff', 2.8)), .06, .8, f + .011),
      at(glowHalo('#38beff', .2, 1.28, .44), .06, .8, f + .02),
      at(rbox(.36, .22, .014, .016, M.piano('#eceff3', .12, .8)), 0, .18, f + .005),
      at(seam(.38, .006, grey), 0, .3, f + .011),
      onSide(label('Wii', 1.12, .42, { color: '#a8b0bc', font: '600', size: .92, opacity: .95 }), w / 2 + .003, .88, .22),
      onSide(slots(6, .34, .058, grey), w / 2 + .002, .35, -.78),
    );
    at(tower, 0, .09, 0, -.18);

    const stand = group(
      at(rbox(1.08, .036, 1.5, .016, M.acrylic('#dce8f4', .45, .14)), 0, .018, .06),
      at(rbox(.62, .11, 1.12, .025, silver), 0, .072, .04, -.06),
      at(rbox(.56, .16, .07, .02, silver), 0, .14, .58, -.18),
    );
    return group(stand, tower);
  },

  'Wii U'() {
    const piano = M.piano('#101216', .09, 1.0, .04);
    const rearMatte = M.matteAbs('#16181e', .6, .004);
    const btn = M.abs('#23262e', .28, .45);
    const bezel = M.piano('#050608', .05, 1.0, .03);
    const irGlass = M.piano('#1e080b', .05, 1.0, .03);
    const f = .098, ink = '#d2d6e0';

    const pad = group(
      at(rbox(2.58, 1.34, .192, .155, piano, 6), 0, 0, 0),
      at(rbox(2.38, .96, .12, .12, rearMatte, 5), 0, -.12, -.09),
      ...[-.97, .97].map(x => squash(at(sphere(.38, rearMatte, 32), x, -.24, -.12), .82, 1.15, .52)),
      at(rbox(1.5, .88, .014, .03, bezel), 0, .04, f),
      at(plane(1.39, .78, M.screenGlass(realisticHomeUI({ dark: false, select: '#009fe3', accent: '#009fe3', title: 'The Wind Waker HD', subtitle: 'Wii U Menu' }), .88)), 0, .04, f + .009),
      at(rbox(.44, .054, .012, .02, irGlass), 0, .57, f + .002),
      at(knob(.02, .012, M.piano('#152230', .04, 1)), 0, .57, f + .006),
      at(holes(7, 3, .031, .007), -.98, -.5, f + .003),
      at(holes(7, 3, .031, .007), .98, -.5, f + .003),
      at(stick(.11, '#262930'), -.98, .37, f),
      at(stick(.11, '#262930'), .98, .37, f),
      at(dpad(.25, btn), -.98, -.13, f),
      ...[['X', 0, .106], ['B', 0, -.106], ['A', .106, 0], ['Y', -.106, 0]].map(([l, x, y]) => at(button(.051, btn, l, ink), .98 + x, -.13 + y, f)),
      at(button(.028, btn, '+', ink), .73, -.3, f),
      at(button(.028, btn, '−', ink), .73, -.42, f),
      at(button(.028, btn, 'TV', ink), -.2, -.54, f),
      at(button(.044, btn, '⌂', ink), 0, -.54, f),
      at(torus(.05, .005, M.metal('#8b93a2', .3)), 0, -.54, f + .006),
      at(button(.032, btn, '⏻', ink), .8, -.54, f),
      at(led(.011, '#30a4ff', 2.4, .09, .38), .91, -.54, f + .006),
      at(label('Wii U', .31, .082, { color: '#6b7382', size: .82 }), -.62, -.55, f + .003),
      ...[-1, 1].map(s => group(
        at(rbox(.48, .072, .165, .032, btn), s * .94, .69, -.01),
        at(rbox(.38, .12, .11, .042, rearMatte), s * .94, .46, -.16, .25),
      )),
      at(cyl(.022, .022, .04, M.abs('#2e313a', .35), 20), .62, .675, -.03),
    );
    return at(pad, 0, .76, 0, -.2);
  },

  Switch() {
    return buildSwitch({
      body: 1.78, height: 1.03, jw: .365, d: .138,
      leftColor: '#00a8e8', rightColor: '#eb4453',
      accent: null,
      screen: realisticHomeUI({ dark: false, select: '#00a8e8', accent: '#e63946', title: 'Super Mario Bros. Wonder', subtitle: 'Nintendo Switch OLED' }),
      isV2: false,
    });
  },
  'Switch 2'() {
    return buildSwitch({
      body: 2.04, height: 1.17, jw: .39, d: .142,
      leftColor: '#23252a', rightColor: '#23252a',
      accent: ['#1e9ee8', '#e64652'],
      screen: realisticHomeUI({ dark: true, select: '#34b8ff', accent: '#e64652', title: 'Mario Kart World', subtitle: 'Nintendo Switch 2' }),
      isV2: true,
    });
  },

  '3DS'() {
    const aqua = M.metallicPaint('#1372a3', .18, .55, 1.0);
    const aquaDark = M.abs('#0c4969', .42, .35);
    const deck = M.piano('#111419', .12, .9, .05);
    const bezel = M.piano('#040507', .04, 1.0, .03);
    const btn = M.abs('#24272f', .28, .45);
    const circlePad = M.rubber('#8b909c', .84);
    const w = 1.36, d = .75, t = .105, under = -t / 2 - .006;

    const topPic = gameScene();
    const bottomPic = realisticHomeUI({ dark: false, select: '#009fe3', accent: '#1277a8', title: 'Ocarina of Time 3D', subtitle: 'Nintendo 3DS' });

    const lid = group(
      at(rbox(w, t * .66, d, .04, aqua, 5), 0, .016, d / 2),
      at(rbox(w - .028, t * .44, d - .028, .028, deck, 4), 0, -.026, d / 2),
      at(rbox(w - .095, .008, d - .095, .022, bezel), 0, under, d / 2 + .01),
      at(plane(.86, .51, M.screenGlass(topPic, .88)), 0, under - .005, d / 2 + .01, Math.PI / 2),
      ...[-1, 1].map(s => at(holes(3, 2, .028, .0062, VOID), s * .54, under - .002, d / 2 + .01, Math.PI / 2)),
      at(cyl(.014, .014, .01, M.piano('#142230', .04, 1), 20), 0, under - .002, d - .055),
      at(rbox(.022, .008, .155, .007, M.matteAbs('#323640', .5)), .58, under - .003, d / 2 + .08),
      at(rbox(.034, .015, .034, .007, M.metal('#c8ced8', .22)), .58, under - .006, d / 2 + .12),
      at(led(.008, '#30f564', 2.4, .065, .36), .58, under - .005, d / 2 + .2, Math.PI / 2),
      ...[-.18, .18].map(x => group(
        at(cyl(.028, .028, .01, M.metal('#c0c8d4', .22), 24), x, t * .33 + .016, d * .74),
        at(cyl(.018, .018, .012, M.piano('#0c1522', .04, 1), 24), x, t * .33 + .018, d * .74),
      )),
    );
    lid.position.set(0, t * 1.95, -d / 2 + .01);
    lid.rotation.x = -Math.PI / 2 - .28;

    const top = t + .004;
    const bottom = group(
      at(rbox(w - .05, t * .44, d - .05, .035, aquaDark, 4), 0, t * .22, 0),
      at(rbox(w, t * .56, d, .04, aqua, 5), 0, t * .66, 0),
      at(rbox(w - .048, .012, d - .048, .022, deck, 4), 0, top, 0),
      at(rbox(.72, .008, .54, .018, bezel), 0, top + .005, -.035),
      at(plane(.65, .48, M.screenGlass(bottomPic, .85)), 0, top + .01, -.035, -Math.PI / 2),
      at(cyl(.092, .092, .012, VOID, 36), -.51, top + .006, -.16),
      at(cyl(.078, .072, .023, circlePad, 36), -.51, top + .018, -.16),
      onTop(dpad(.165, btn), -.51, top + .006, .13),
      ...[['X', 0, -.068], ['B', 0, .068], ['A', .068, 0], ['Y', -.068, 0]].map(([l, x, z]) => onTop(button(.028, btn, l, '#cfd4de'), .51 + x, top + .006, -.08 + z)),
      at(rbox(.64, .013, .05, .016, M.abs('#1d2028', .32, .35)), 0, top + .008, .295),
      at(led(.008, '#36a4ff', 2.4, .07, .38), .56, top + .01, .28, -Math.PI / 2),
      at(cyl(.053, .053, w * .84, aqua, 36), 0, t + .03, -d / 2 + .02, 0, 0, Math.PI / 2),
      ...[-1, 1].map(s => at(cyl(.055, .055, .022, M.metal('#cfd6e0', .22), 36), s * w * .41, t + .03, -d / 2 + .02, 0, 0, Math.PI / 2)),
    );
    const ds = group(bottom, lid);
    ds.userData.lift = .48;
    return ds;
  },

  DS() {
    return clamshell({
      shell: '#e6e8ea', inner: '#d6d9dd', kind: 'ds',
      topPic: gameScene({ sky: ['#6a4cff', '#ffb0d0'], hills: ['#ffcc00', '#ff8800'] }),
      bottomPic: realisticHomeUI({ dark: false, select: '#1e4a8a', accent: '#3fa34d', title: 'Mario Kart DS', subtitle: 'Nintendo DS' }),
    });
  },

  PS2() {
    const black = M.matteAbs('#14161b', .58, .005);
    const ribMat = M.matteAbs('#1e2129', .46, .003);
    const trayMat = M.abs('#191c22', .38, .22, .003);
    const portRim = M.matteAbs('#22252e', .52, .003);
    const w = 3.01, h = .78, d = 1.82, f = d / 2;

    const psLogoTex = canvasTex(128, 128, (g, W) => {
      g.fillStyle = '#0c0e13'; g.fillRect(0, 0, W, W);
      g.font = '900 72px "Segoe UI", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = '#df2935'; g.fillText('P', W * .44, W * .44);
      g.fillStyle = '#2d7dd2'; g.fillText('S', W * .62, W * .66);
      g.fillStyle = '#f4b942'; g.fillRect(24, 92, 34, 8);
      g.fillStyle = '#2eb872'; g.fillRect(62, 92, 40, 8);
    });

    const ps2 = group(
      at(rbox(w, .38, d, .018, black, 4), 0, .19, 0),
      at(rbox(2.08, .44, d, .018, black, 4), .465, .56, 0),
      at(rbox(.98, .34, d - .04, .016, black, 4), -1.01, .51, 0),
      ...Array.from({ length: 14 }, (_, i) => at(rbox(.028, .038, d - .08, .008, ribMat), -1.45 + i * .064, .69, 0)),
      at(rbox(.96, .3, .012, .01, VOID), -1.0, .55, f - .002),
      ...Array.from({ length: 6 }, (_, i) => at(rbox(.96, .02, .018, .006, ribMat), -1.0, .43 + i * .048, f + .004)),
      onTop(label('PS2', .74, .26, { color: '#39569a', font: '800', size: .82 }), .62, .785, .15),
      at(rbox(1.76, .28, .026, .016, trayMat), .44, .58, f + .006),
      at(label('PlayStation 2', .86, .11, { color: '#6b90e8', size: .65 }), .22, .58, f + .021),
      at(rbox(.11, .11, .014, .012, M.piano('#0b0d12', .1, .9)), -.28, .58, f + .02),
      at(plane(.092, .092, new THREE.MeshStandardMaterial({ map: psLogoTex, roughness: .35 })), -.28, .58, f + .028),
      at(rbox(.17, .07, .024, .012, portRim), 1.38, .65, f + .008),
      at(rbox(.052, .012, .012, .003, M.ledCore('#2bf064', 2.8)), 1.38, .65, f + .022),
      at(glowHalo('#2bf064', .12, .07, .38), 1.38, .65, f + .029),
      at(rbox(.17, .07, .024, .012, portRim), 1.38, .53, f + .008),
      at(rbox(.052, .012, .012, .003, M.ledCore('#2d8eff', 2.8)), 1.38, .53, f + .022),
      at(glowHalo('#2d8eff', .12, .07, .38), 1.38, .53, f + .029),
      ...[-1.24, -.86].map(x => group(
        at(port(.24, .096, portRim, true, false), x, .155, f + .004),
        at(rbox(.26, .046, .018, .01, VOID), x, .285, f + .004),
      )),
      at(port(.11, .048, portRim, true, true), .92, .18, f + .004),
      at(port(.11, .048, portRim, true, true), 1.1, .18, f + .004),
      at(port(.068, .046, portRim, false, true), 1.28, .18, f + .004),
      onSide(slots(10, .4, .07, VOID), w / 2 + .002, .4, 0),
      at(group(at(rbox(.46, .46, .012, .03, VOID), -.65, .42, -f - .002), at(fanBlades(.2, 7), -.65, .42, -f - .005)), 0, 0, 0),
    );
    ps2.userData.lift = .72;
    return ps2;
  },

  PS3() {
    const w = 3.25, d = 2.74, f = d / 2;
    const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, .62); s.bezierCurveTo(w / 2, 1.08, -w / 2, 1.08, -w / 2, .62); s.lineTo(-w / 2, 0);
    const shell = extrude(s, d, M.piano('#0c0d10', .08, 1), .03); shell.position.y = .47;
    return group(
      shell,
      at(rbox(w + .04, .1, .04, .02, M.metal('#cfd3d8', .22)), 0, .07, f + .02),
      at(rbox(1.5, .02, .01, .008, VOID), -.25, .5, f + .035),
      at(label('PLAYSTATION 3', .9, .1, { color: '#c9ccd2', size: .5, font: '400', spacing: 4 }), -.25, .66, f + .036),
      at(led(.016, '#33ff66', 2.4, .1, .38), 1.35, .36, f + .035),
      at(led(.016, '#3a9bff', 1.8, .1, .35), 1.35, .24, f + .035),
      ...[-1.42, -1.25, -1.08, -.91].map(x => at(port(.1, .045, M.gloss('#16171b', .2, .8), true, true), x, .25, f + .025)),
      ...[1, -1].map(side => onSide(slots(14, .36, .06, M.matteAbs('#1d1f24', .5)), side * (w / 2 + .03), .38, -.1, side)),
    );
  },

  Xbox() {
    const black = M.matteAbs('#1a1b1d', .54), sculpt = M.matteAbs('#202124', .45), rim = M.matteAbs('#2b2c30', .42);
    const w = 3.24, h = 1.04, d = 2.58, f = d / 2;
    const diag = Math.atan2(d, w), len = Math.hypot(w, d) - 1.05;
    const bar = r => at(rbox(.42, .06, .02, .02, M.ledCore('#7dff3a', 2.5)), 0, 0, 0, 0, 0, r);
    return group(
      at(rbox(w, h, d, .16, black), 0, h / 2, 0),
      ...[diag, -diag].map(a => at(rbox(len, .07, .5, .035, sculpt), 0, h + .015, 0, 0, a, 0)),
      at(cyl(.52, .58, .08, M.matteAbs('#232427', .35), 64), 0, h + .05, 0),
      squash(at(sphere(.44, M.piano('#0f4a14', .1, 1)), 0, h + .08, 0), 1, .3, 1),
      at(group(bar(Math.PI / 4), bar(-Math.PI / 4)), 0, h + .215, 0, -Math.PI / 2),
      at(rbox(1.7, .24, .03, .05, M.matteAbs('#101113', .5)), 0, .74, f),
      at(seam(1.6, .012, M.ledCore('#4bd61f', .8)), 0, .6, f + .005),
      at(knob(.07, .03, M.matteAbs('#2d2e31', .4)), 1.25, .76, f + .01),
      at(torus(.075, .012, M.ledCore('#7dff3a', 2.2)), 1.25, .76, f + .022),
      at(knob(.05, .03, rim), 1.25, .56, f + .01),
      ...[-1.3, -.92, .92, 1.3].map(x => at(port(.24, .12, rim), x, .24, f)),
      onSide(slots(9, .5, .08), w / 2 + .001, .52, -.4),
    );
  },

  'Xbox 360'() {
    const w = 3.09, h = .83, d = 2.58, f = d / 2, grey = M.abs('#c8ccd0', .3, .4);
    const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.quadraticCurveTo(0, .07, w / 2, 0); s.lineTo(w / 2, h); s.quadraticCurveTo(0, h - .07, -w / 2, h); s.lineTo(-w / 2, 0);
    const shell = extrude(s, d, M.abs('#f1f2f3', .24, .65), .04); shell.position.y = h / 2;
    const ring = group(...[0, 1, 2, 3].map(i => at(torus(.12, .016, M.ledCore('#55ff55', 2.5), Math.PI / 2 - .25), 0, 0, 0, 0, 0, i * Math.PI / 2 + .12)));
    const vent = () => group(...Array.from({ length: 40 }, (_, i) => at(rbox(.12, .035, .012, .012, M.matteAbs('#8e949a', .6)), (i % 8 - 3.5) * .16, (Math.floor(i / 8) - 2) * .09, 0)));
    return group(
      shell,
      at(rbox(1.7, .2, .04, .04, grey), -.55, .52, f + .03),
      at(label('XBOX 360', .5, .08, { color: '#7a8088', size: .7, font: '600', spacing: 3 }), -.55, .52, f + .052),
      at(ring, 1.18, .5, f + .04), at(knob(.09, .03, M.abs('#f7f7f7', .2, .5)), 1.18, .5, f + .045), at(knob(.035, .02, M.abs('#dfe2e5', .25, .4)), 1.42, .5, f + .035),
      at(rbox(.7, .18, .03, .03, M.abs('#d8dbde', .3, .3)), .95, .17, f + .03),
      ...[1, -1].map(side => onSide(vent(), side * (w / 2 + .045), h / 2, -.1, side)),
    );
  },

  NES() {
    const light = M.matteAbs('#c8c8c6', .55), dark = M.matteAbs('#3f3f43', .55), mid = M.matteAbs('#a6a6a4', .5);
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
      at(rbox(.05, .03, .02, .01, M.ledCore('#ff2a2a', 3)), -1.17, .22, f + .03),
      at(port(.15, .12, light, false), .78, .22, f + .02), at(port(.15, .12, light, false), 1.05, .22, f + .02),
    );
  },

  SNES() {
    const light = M.abs('#d4d4d8', .5, .22), dark = M.matteAbs('#8d8d96', .5), slot = M.matteAbs('#3a3a40', .6);
    const w = 2.0, h = .72, d = 2.42, f = d / 2, top = h * .8;
    return group(
      at(rbox(w, top, d, .1, light), 0, top / 2, 0),
      at(rbox(1.15, .14, .7, .06, light), 0, top + .02, -.25),
      at(rbox(.85, .03, .12, .015, slot), 0, top + .1, -.25),
      at(rbox(.24, .08, .14, .04, dark), -.62, top + .01, .5), at(rbox(.24, .08, .14, .04, dark), .62, top + .01, .5),
      at(rbox(.18, .06, .1, .03, dark), 0, top + .01, .55),
      ...['#d7263d', '#f2c14e', '#2e933c', '#3066be'].map((c, i) => onTop(knob(.032, .01, M.abs(c, .3, .4)), -.78 + i * .08, top + .002, .82)),
      onTop(label('SUPER NINTENDO', .6, .06, { color: '#5c5c66', size: .7, font: '800', italic: true }), -.36, top + .002, .95),
      at(port(.2, .11, dark, false), -.35, .16, f), at(port(.2, .11, dark, false), .35, .16, f),
      at(led(.02, '#ff3030', 2.8, .1, .4), -.75, .34, f + .01),
    );
  },

  N64() {
    const char = M.abs('#272930', .48, .22, .004);
    const dark = M.matteAbs('#111216', .68, .003);
    const grey = M.abs('#6c707a', .44, .18, .003);
    const w = 2.62, d = 1.92;

    const s = new THREE.Shape();
    s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, .2);
    s.quadraticCurveTo(w / 2 - .02, .38, .94, .42);
    s.quadraticCurveTo(.64, .44, .58, .58);
    s.quadraticCurveTo(.54, .65, .45, .65);
    s.lineTo(-.45, .65);
    s.quadraticCurveTo(-.54, .65, -.58, .58);
    s.quadraticCurveTo(-.64, .44, -.94, .42);
    s.quadraticCurveTo(-w / 2 + .02, .38, -w / 2, .2);
    s.lineTo(-w / 2, 0);

    const body = extrude(s, d - .12, char, .055, true, 40);
    body.geometry.computeBoundingBox();
    const bb = body.geometry.boundingBox, H = bb.max.y - bb.min.y, f = bb.max.z;
    body.position.y = -bb.min.y;

    const foot = x => squash(at(sphere(.36, char, 32), x, .2, f - .18), 1.05, .62, .9);

    const n64Prism = (() => {
      const red = M.piano('#e52521', .12, .9), blue = M.piano('#0055bf', .12, .9);
      const green = M.piano('#009e49', .12, .9), yellow = M.piano('#fbd000', .12, .9);
      const p = .028, ht = .115, sp = .044;
      return at(group(
        at(rbox(p, ht, p, .004, blue), -sp, 0, sp),
        at(rbox(p, ht, p, .004, red), sp, 0, sp),
        at(rbox(p, ht, p, .004, green), -sp, 0, -sp),
        at(rbox(p, ht, p, .004, yellow), sp, 0, -sp),
        at(rbox(p * .9, ht * 1.15, p * .9, .003, yellow), 0, 0, sp, 0, 0, -.68),
        at(rbox(p * .9, ht * 1.15, p * .9, .003, green), sp, 0, 0, .68, 0, 0),
        at(rbox(p * .9, ht * 1.15, p * .9, .003, red), -sp, 0, 0, -.68, 0, 0),
      ), 0, H - .145, f + .018, .2, .45, 0);
    })();

    const n64 = group(
      body,
      foot(-.96), foot(.96),
      at(rbox(.88, .025, .32, .014, dark), 0, H + .004, -.28),
      at(rbox(.82, .014, .135, .009, M.matteAbs('#1e2026', .55)), 0, H + .013, -.355),
      at(rbox(.82, .014, .135, .009, M.matteAbs('#1e2026', .55)), 0, H + .013, -.205),
      at(rbox(.44, .018, .32, .02, M.matteAbs('#1c1e24', .55)), 0, H + .003, .48),
      ...[0, 1, 2, 3].map(i => at(rbox(.28, .012, .014, .004, dark), 0, H + .014, .4 + i * .05)),
      at(rbox(.13, .048, .18, .022, grey), -.38, H + .014, .47),
      at(rbox(.13, .048, .18, .022, grey), .38, H + .014, .47),
      n64Prism,
      at(label('NINTENDO 64', .48, .062, { color: '#a8acb8', size: .74, font: '700' }), 0, H - .275, f + .004),
      at(led(.017, '#ff2424', 2.9, .14, .42), .39, H - .17, f + .006),
      ...[-.48, -.16, .16, .48].map(x => at(port(.2, .105, grey, true, false), x, .17, f + .002)),
    );
    n64.userData.lift = 1.02;
    return n64;
  },

  'Game Boy'() {
    const grey = M.matteAbs('#c5c4c0', .55), bezel = M.matteAbs('#5b5c66', .45), dark = M.matteAbs('#26262b', .5), mag = M.abs('#a0225e', .3, .45), f = .16, ink = '#2b2f7a';
    const scr = screenPic((g, W, H) => { g.fillStyle = '#9bbc0f'; g.fillRect(0, 0, W, H); g.fillStyle = '#306230'; g.font = '700 64px monospace'; g.textAlign = 'center'; g.fillText('PRESS START', W / 2, H / 2 + 20); g.fillStyle = '#8bac0f'; for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 1); });
    const pill = (x, y) => at(rbox(.11, .035, .03, .017, M.matteAbs('#8e8f99', .5)), x, y, f + .01, 0, 0, .45);
    const gb = group(
      at(rbox(.9, 1.48, .32, .05, grey), 0, 0, 0),
      at(rbox(.78, .62, .02, .03, bezel), 0, .34, f),
      at(label('DOT MATRIX WITH STEREO SOUND', .6, .04, { color: '#c9c9d6', size: .75, font: '600' }), 0, .62, f + .012),
      at(plane(.47, .42, new THREE.MeshStandardMaterial({ map: scr, emissive: '#ffffff', emissiveMap: scr, emissiveIntensity: .35, roughness: .4 })), .03, .32, f + .012),
      at(led(.014, '#ff2a2a', 2.8, .08, .38), -.32, .4, f + .01), at(label('BATTERY', .12, .03, { color: '#c9c9d6', size: .8 }), -.32, .35, f + .012),
      at(label('Nintendo GAME BOY', .62, .07, { color: ink, size: .7, font: '800', italic: true }), -.06, -.02, f + .002),
      at(dpad(.26, dark), -.22, -.24, f),
      at(button(.068, mag), .3, -.17, f), at(button(.068, mag), .12, -.25, f),
      at(label('A', .05, .05, { color: ink, size: .8 }), .3, -.27, f + .002), at(label('B', .05, .05, { color: ink, size: .8 }), .12, -.35, f + .002),
      pill(-.06, -.5), pill(.08, -.5),
      at(label('SELECT  START', .26, .03, { color: ink, size: .8 }), .01, -.56, f + .002, 0, 0, .45),
      ...Array.from({ length: 6 }, (_, i) => at(rbox(.025, .2, .02, .01, M.matteAbs('#8d8c88', .6)), .18 + i * .045, -.6, f + .005, 0, 0, .45)),
    );
    return at(gb, 0, .76, 0, -.12);
  },

  'Game Boy Advance'() {
    const body = M.abs('#4a3a9c', .35, .45), dark = M.matteAbs('#2a2240', .5), btn = M.abs('#cfc9e8', .3, .35), f = .16;
    const gba = group(
      extrude(rr(THREE.Shape, 1.44, .82, .3), .24, body, .03),
      at(rbox(.8, .58, .02, .05, dark), 0, .03, f),
      at(plane(.6, .4, M.screenGlass(gameScene(), .85)), 0, .05, f + .012),
      at(label('GAME BOY ADVANCE', .4, .035, { color: '#b9b4d8', size: .8, font: '700' }), 0, -.22, f + .012),
      at(dpad(.2, dark), -.53, .05, f), at(knob(.05, .04, btn), .56, .1, f + .01), at(knob(.05, .04, btn), .46, .0, f + .01),
      at(knob(.025, .02, dark), -.5, -.22, f), at(knob(.025, .02, dark), -.42, -.22, f),
      at(holes(4, 3, .03, .007), .52, -.22, f),
      at(rbox(.36, .06, .1, .03, dark), -.48, .4, 0), at(rbox(.36, .06, .1, .03, dark), .48, .4, 0),
    );
    return at(gba, 0, .46, 0, -.18);
  },

  Genesis() {
    const black = M.abs('#111214', .38, .42), slider = M.matteAbs('#2a2b2f', .45);
    const w = 2.8, h = .62, d = 2.12, f = d / 2;
    return group(
      at(rbox(w, h, d, .08, black), 0, h / 2, 0),
      at(cyl(.75, .8, .06, M.abs('#18191c', .35, .4), 96), .35, h + .03, -.1),
      at(torus(.77, .02, M.matteAbs('#c41e3a', .4)), .35, h + .04, -.1, Math.PI / 2),
      at(rbox(.9, .05, .2, .02, VOID), .35, h + .07, -.1),
      onTop(label('16-BIT', .55, .1, { color: '#f2f2f2', size: .75, font: '800' }), .35, h + .062, .3),
      at(rbox(.2, .07, .12, .03, slider), -.95, h + .02, .6), at(rbox(.2, .07, .12, .03, slider), -.6, h + .02, .6),
      at(port(.22, .11, slider), -1.0, .25, f), at(port(.22, .11, slider), -.65, .25, f),
      at(knob(.03, .02, VOID), 1.05, .3, f), at(rbox(.22, .05, .02, .02, slider), .8, .3, f),
      at(led(.018, '#ff2a2a', 2.8, .1, .4), -1.25, .45, f + .005),
    );
  },

  PS1() {
    const grey = M.matteAbs('#bdbbb6', .5), dark = M.matteAbs('#57575c', .5), port_ = M.matteAbs('#8d8b86', .5);
    const w = 2.7, h = .6, d = 1.88, f = d / 2;
    return group(
      at(rbox(w, h, d, .06, grey), 0, h / 2, 0),
      at(cyl(.66, .66, .03, M.matteAbs('#c4c2bd', .45), 96), .45, h + .015, -.05),
      at(torus(.66, .012, dark), .45, h + .02, -.05, Math.PI / 2),
      onTop(label('PlayStation', .72, .12, { color: '#55555c', size: .6, font: '700' }), .45, h + .032, .15),
      at(cyl(.06, .06, .025, M.matteAbs('#a9a7a2', .45), 40), -1.08, h + .012, .45),
      at(cyl(.075, .075, .025, M.matteAbs('#a9a7a2', .45), 40), -.86, h + .012, .45),
      at(led(.016, '#38ff6a', 2.6, .09, .38), -.86, h + .005, .3),
      at(cyl(.12, .12, .03, M.matteAbs('#cfcdc8', .4), 48), -.56, h + .015, .45),
      at(torus(.12, .008, dark), -.56, h + .03, .45, Math.PI / 2),
      ...[-.95, -.55].map(x => [at(port(.24, .1, port_), x, .2, f), at(rbox(.26, .05, .02, .015, VOID), x, .42, f + .002)]),
    );
  },
};
BUILD['GameCube / Wii'] = BUILD.GameCube;

function joyShape(w, h, r) {
  const s = new THREE.Shape(), x0 = -w / 2, x1 = w / 2, y0 = -h / 2, y1 = h / 2, ri = .012;
  s.moveTo(x1 - ri, y0); s.quadraticCurveTo(x1, y0, x1, y0 + ri); s.lineTo(x1, y1 - ri); s.quadraticCurveTo(x1, y1, x1 - ri, y1);
  s.lineTo(x0 + r, y1); s.quadraticCurveTo(x0, y1, x0, y1 - r); s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0); s.lineTo(x1 - ri, y0);
  return s;
}

function buildSwitch({ body, height, jw, d, leftColor, rightColor, accent, screen, isV2 }) {
  const chassis = M.matteAbs('#181a1f', .56, .0045);
  const bezel = M.piano('#040507', .04, 1.0, .03);
  const btn = M.abs('#24272e', .28, .45);
  const f = d / 2 + .012, ink = '#d2d6e0';
  const L = -body / 2 - jw / 2, R = body / 2 + jw / 2, r = .037;

  const joy = (color, side) => {
    const mat = isV2 ? M.matteAbs(color, .54, .0045) : M.abs(color, .38, .22, .003);
    const m = extrude(joyShape(jw, height, .175), d, mat, .014);
    if (side > 0) m.scale.x = -1;
    return at(m, side * (body / 2 + jw / 2 - .004), 0, 0);
  };

  return at(group(
    at(rbox(body, height, d, .042, chassis, 5), 0, 0, 0),
    at(rbox(body - .18, height * .46, .008, .022, M.matteAbs('#121418', .62)), 0, -height * .2, -d / 2 - .002),
    at(rbox(body - .16, height - .12, .008, .024, bezel), 0, 0, d / 2 + .002),
    at(plane(body - .24, height - .19, M.screenGlass(screen, .88)), 0, 0, d / 2 + .008),
    at(rbox(body * .42, .014, .064, .006, VOID), -body * .08, height / 2 + .002, 0),
    at(rbox(.16, .015, .04, .007, btn), -body * .35, height / 2 + .005, 0),
    at(rbox(.07, .015, .04, .007, btn), -body * .44, height / 2 + .005, 0),
    isV2 && at(rbox(.095, .012, .036, .012, M.metal('#8b919c', .3)), body * .24, height / 2 + .003, 0),
    ...[-1, 1].map(s => group(
      at(rbox(.31, .05, .112, .024, btn), s * (body / 2 + jw / 2), height / 2 + .016, -.005),
      at(rbox(.26, .11, .068, .028, M.matteAbs('#1c1e24', .52)), s * (body / 2 + jw / 2), height / 2 - .12, -d / 2 - .024, .2),
    )),
    joy(leftColor, -1), joy(rightColor, 1),
    at(rbox(.022, height - .02, d + .01, .007, VOID), -body / 2 - .004, 0, 0),
    at(rbox(.022, height - .02, d + .01, .007, VOID), body / 2 + .004, 0, 0),
    at(rbox(.072, .019, .02, .009, btn), L + .075, height / 2 - .105, f),
    at(stick(.08, '#222429', accent?.[0] || null), L, .21, f - .012),
    ...[[0, .09, 0], [0, -.09, Math.PI], [.09, 0, -Math.PI / 2], [-.09, 0, Math.PI / 2]].map(([x, y, a]) =>
      at(button(r, btn, '▲', ink, a), L + x, -.16 + y, f - .012)
    ),
    at(rbox(.062, .062, .02, .01, btn), L + .052, -.41, f),
    at(knob(.016, .022, VOID), L + .052, -.41, f + .002),
    at(group(at(rbox(.072, .019, .02, .009, btn), 0, 0, 0), at(rbox(.019, .072, .02, .009, btn), 0, 0, 0)), R - .075, height / 2 - .105, f),
    ...[['X', 0, .09], ['B', 0, -.09], ['A', .09, 0], ['Y', -.09, 0]].map(([l, x, y]) =>
      at(button(r, btn, l, ink), R + x, .21 + y, f - .012)
    ),
    at(stick(.08, '#222429', accent?.[1] || null), R, -.16, f - .012),
    at(button(.035, M.abs('#343740', .32, .35), '⌂', ink), R - .052, -.4, f - .012),
    at(torus(.042, .005, M.metal('#9ea4b0', .28)), R - .052, -.4, f - .004),
    isV2 && [
      at(button(.028, btn, 'C', ink), R - .052, -.5, f - .012),
      at(rbox(.02, height - .1, d - .01, .006, M.abs(accent[0], .38, .25)), -body / 2 - .014, 0, 0),
      at(rbox(.02, height - .1, d - .01, .006, M.abs(accent[1], .38, .25)), body / 2 + .014, 0, 0),
    ],
  ), 0, height / 2 + .1, 0, -.15);
}

function clamshell({ shell, inner, topPic, bottomPic }) {
  const outer = M.piano(shell, .14, .95), face = M.matteAbs(inner, .48), btn = M.abs('#b9bdc3', .32, .3);
  const w = 1.33, d = .74, t = .1, under = -t / 2 - .006;
  const lid = group(
    at(rbox(w, t, d, .05, outer), 0, 0, d / 2),
    at(rbox(w - .06, .01, d - .06, .02, face), 0, -t / 2 - .002, d / 2),
    at(rbox(.7, .006, .56, .02, M.piano('#050506', .06, 1)), 0, under, d / 2 + .02),
    at(plane(.64, .5, M.screenGlass(topPic)), 0, under - .004, d / 2 + .02, Math.PI / 2),
    ...[-1, 1].map(s => at(group(...Array.from({ length: 6 }, (_, i) => at(cyl(.008, .008, .01, VOID, 10), (i % 2) * .03, 0, Math.floor(i / 2) * .03))), s * .45 - .015, under, d / 2 - .02)),
  );
  lid.position.set(0, t * 2, -d / 2); lid.rotation.x = -Math.PI / 2 - .32;
  const top = t + .002;
  const bottom = group(
    at(rbox(w, t, d, .05, outer), 0, t / 2, 0),
    at(rbox(w - .06, .01, d - .06, .02, face), 0, top, 0),
    at(rbox(.7, .006, .55, .02, M.piano('#050506', .06, 1)), 0, top + .004, -.04),
    at(plane(.64, .48, M.screenGlass(bottomPic)), 0, top + .008, -.04, -Math.PI / 2),
    onTop(dpad(.16, btn), -.48, top, -.06),
    ...[[0, -.065], [0, .065], [.065, 0], [-.065, 0]].map(([x, z]) => at(cyl(.028, .028, .02, btn), .48 + x, top + .012, -.06 + z)),
    [at(cyl(.02, .02, .015, btn), .44, top + .008, .2), at(cyl(.02, .02, .015, btn), .52, top + .008, .2)],
    at(cyl(.055, .055, w * .82, outer), 0, t + .03, -d / 2 + .02, 0, 0, Math.PI / 2),
  );
  return group(bottom, lid);
}

// ---------- Stage: Photographic Studio Lighting, Shadow & Turntable ----------
export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.environment = createStudioEnvironment(renderer);
  scene.environmentIntensity = .95;

  const camera = new THREE.PerspectiveCamera(22, 1, .1, 100);
  const key = new THREE.DirectionalLight('#fff8ee', 2.25);
  key.position.set(3.8, 7.6, 5.4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: .5, far: 22 });
  key.shadow.radius = 4.5;
  key.shadow.bias = -.0003;

  const rim = new THREE.DirectionalLight('#8f7bff', 1.35);
  rim.position.set(-5.4, 3.6, -5.2);
  const kicker = new THREE.DirectionalLight('#d8eaff', .6);
  kicker.position.set(4.8, 2.4, -4.6);
  const fill = new THREE.HemisphereLight('#f6f8ff', '#161a24', .45);
  scene.add(key, rim, kicker, fill);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.ShadowMaterial({ opacity: .38 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 3.6),
    new THREE.MeshBasicMaterial({ map: SHADOW_TEX, transparent: true, opacity: .78, depthWrite: false })
  );
  contact.rotation.x = -Math.PI / 2;
  contact.position.y = .003;
  scene.add(contact);

  const turn = new THREE.Group();
  scene.add(turn);

  let model = null, glows = [], halos = [], shownAt = 0, sway = .5, running = false, raf = 0;

  function disposeModel(m) {
    m.traverse(o => {
      o.geometry?.dispose();
      for (const mat of [].concat(o.material || [])) {
        if (SHARED_MATERIALS.has(mat)) continue;
        for (const v of Object.values(mat)) {
          if (v?.isTexture && !SHARED_TEXTURES.has(v)) v.dispose();
        }
        mat.dispose();
      }
    });
  }

  function show(name, rimColor) {
    if (model) { turn.remove(model); disposeModel(model); model = null; }
    const build = BUILD[name] || BUILD.GameCube;
    model = build();
    model.userData.lift ??= { PS1: 1.15, Genesis: 1.15, N64: 1.02, SNES: .95, Xbox: .95, NES: .6, PS2: .72 }[name] || 0;
    glows = []; halos = [];
    model.traverse(o => {
      if (o.isMesh) {
        const mats = [].concat(o.material || []);
        // See-through parts and printed decals (labels, button glyphs: a picture on a clear plane) cast no shadow
        o.castShadow = !mats.every(m => m.transparent && (m.opacity < 0.5 || (m.map && m.depthWrite === false)));
        o.receiveShadow = true;
        for (const mat of mats) {
          if (mat.userData?.glow) glows.push(mat);
          if (mat.userData?.halo) halos.push(mat);
        }
      }
    });

    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const scale = 2.75 / Math.max(size.x, size.z * .9, size.y * 1.25);
    model.scale.setScalar(scale);
    model.position.set(-c.x * scale, -box.min.y * scale, -c.z * scale);
    turn.add(model);

    const h = size.y * scale;
    contact.scale.set(Math.max(.65, size.x * scale * .48), Math.max(.55, size.z * scale * .48), 1);
    camera.position.set(0, 1.55 + h * .42 + (model.userData.lift || 0), 10.8);
    camera.lookAt(0, h * .46, 0);
    if (rimColor) rim.color.set(rimColor);
    sway = size.z * 3 < Math.max(size.x, size.y) ? .34 : .56;
    // The model's own box, upright and unturned, for framing it while it sways
    turn.rotation.y = 0;
    turn.position.y = 0;
    turn.scale.setScalar(1);
    turn.updateMatrixWorld(true);
    bounds = new THREE.Box3().setFromObject(model);
    frame_(camera.aspect);
    shownAt = performance.now();
  }

  // Frames the console in the middle of the canvas, as big as fits, wherever its sway takes it: the corners
  // of its box at every angle it turns through, seen by the camera, give the part of the picture to show.
  let bounds = null;
  const FILL = .8;
  function frame_(aspect) {
    camera.clearViewOffset();
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    if (!bounds) return;
    const p = new THREE.Vector3();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i <= 12; i++) {
      const a = -.35 + sway * (i / 6 - 1), cos = Math.cos(a), sin = Math.sin(a);
      for (const bob of [.14 - .035, .14 + .035]) {
        for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
          p.set(x * cos + z * sin, y + bob, -x * sin + z * cos).project(camera);
          x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
        }
      }
    }
    // In a 1000-unit tall picture (NDC runs -1..1 each way): the window around that part, the canvas's shape
    const H = 1000, W = H * aspect;
    const w = Math.max((x1 - x0) / 2 * W / FILL, (y1 - y0) / 2 * H / FILL * aspect), h = w / aspect;
    const cx = (x0 + x1) / 4 * W + W / 2, cy = H / 2 - (y0 + y1) / 4 * H;
    camera.setViewOffset(W, H, cx - w / 2, cy - h / 2, w, h);
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    frame_(w / h);
  }

  const ease = x => 1 - Math.pow(1 - x, 3);
  function frame(now) {
    if (!running) return;
    const t = now / 1000, k = ease(Math.min(1, (now - shownAt) / 1050));
    turn.rotation.y = -.35 + Math.sin(t * .42) * sway + (1 - k) * 1.35;
    turn.position.y = .14 + Math.sin(t * 1.2) * .035 - (1 - k) * .3;
    turn.scale.setScalar(.84 + .16 * k);
    const pulse = .85 + .15 * Math.sin(t * 2.6);
    for (const m of glows) m.emissiveIntensity = m.userData.glow * pulse;
    for (const m of halos) m.opacity = m.userData.halo * (.88 + .12 * Math.sin(t * 2.6));
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }

  new ResizeObserver(resize).observe(canvas);
  resize();

  const play = () => { if (!running) { running = true; resize(); raf = requestAnimationFrame(frame); } };
  const pause = () => { running = false; if (raf) { cancelAnimationFrame(raf); raf = 0; } };

  function still(name, angle = -.35) {
    show(name);
    turn.rotation.y = angle;
    turn.position.y = .14;
    turn.scale.setScalar(1);
    renderer.setSize(960, 720, false);
    frame_(4 / 3);
    renderer.render(scene, camera);
    const pic = canvas.toDataURL('image/png');
    resize();
    return pic;
  }

  return { show, play, pause, still };
}

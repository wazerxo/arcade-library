// The app takes on the colour of the game in front of you. The art of the open game (or of the one opened on the
// home shelf) is drawn onto a tiny canvas: its strongest colour becomes the accent, and the picture itself, already
// blurred by being so small, lies behind the top of the page. The shades all come from the accent in style.css.
// With a fixed colour picked in Settings (theme.js) the accent stays that colour and only the picture changes.
const ambient = (() => {
  const W = 40, H = 24, known = new Map();
  const box = document.getElementById('backdrop');
  let shown = '', layer = null;

  function oklab(r, g, b) {
    const f = v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
    r = f(r); g = f(g); b = f(b);
    const l = Math.cbrt(.4122 * r + .5363 * g + .0815 * b), m = Math.cbrt(.2119 * r + .6807 * g + .1074 * b), s = Math.cbrt(.0883 * r + .2817 * g + .63 * b);
    return [.2105 * l + .7936 * m - .0041 * s, 1.978 * l - 2.4286 * m + .4506 * s, .0259 * l + .7828 * m - .8087 * s];
  }
  // The hue most of the picture's vivid pixels share (not the average, which turns to mud)
  function strongest(data) {
    const bins = Array.from({ length: 24 }, () => ({ w: 0, a: 0, b: 0 }));
    let vivid = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [L, a, b] = oklab(data[i], data[i + 1], data[i + 2]), c = Math.hypot(a, b);
      if (L < .2 || L > .96 || c < .035) continue;
      const w = c * c * (1 - Math.abs(L - .62)), bin = bins[Math.floor((Math.atan2(b, a) / Math.PI + 1) * 11.999)];
      bin.w += w; bin.a += a * w; bin.b += b * w; vivid++;
    }
    if (vivid < W * H * .04) return null;
    const best = bins.reduce((x, y) => y.w > x.w ? y : x);
    return { h: (Math.atan2(best.b, best.a) * 180 / Math.PI + 360) % 360, c: Math.hypot(best.a, best.b) / best.w };
  }
  // The picture cut down to a few pixels off the main thread, so opening a large banner never holds the page up
  async function small(src) {
    try { return await createImageBitmap(await (await fetch(src)).blob(), { resizeWidth: 80, resizeQuality: 'medium' }); }
    catch { const img = new Image(); img.crossOrigin = 'anonymous'; img.src = src; await img.decode(); return img; }
  }
  function read(src) {
    if (known.has(src)) return known.get(src);
    const job = small(src).then(img => {
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      // Fills the canvas like object-fit: cover, from a little above the middle
      const k = Math.max(W / img.width, H / img.height), w = img.width * k, h = img.height * k;
      ctx.filter = 'blur(2px)';
      ctx.drawImage(img, (W - w) / 2 - 2, (H - h) * .35 - 2, w + 4, h + 4);
      img.close?.();
      return { canvas, colour: strongest(ctx.getImageData(0, 0, W, H).data) };
    }).catch(() => null);
    if (known.size > 60) known.delete(known.keys().next().value);
    known.set(src, job);
    return job;
  }
  // One lightness for every hue, so the dark text on accent buttons always reads
  const css = colour => `oklch(.8 ${(colour ? Math.min(.15, Math.max(.06, colour.c * 1.15)) : .012).toFixed(3)} ${(colour?.h ?? 80).toFixed(1)})`;
  const own = (g, art) => css(art ? art.colour : g ? { h: makerHue(g.platform), c: .11 } : null);
  // Just the colour of a game, for Big Picture, which colours itself and leaves the page behind it alone
  async function colour(g) { const src = g?.cover || g?.hero; return own(g, src ? await read(src) : null); }
  async function game(g) {
    const src = g?.cover || g?.hero || '';
    const key = src || g?.platform || '';
    if (key === shown) return;
    shown = key;
    const art = src ? await read(src) : null;
    if (shown !== key) return; // another game was opened meanwhile
    document.documentElement.style.setProperty('--art', own(g, art));
    const old = layer;
    layer = art ? art.canvas.cloneNode() : null;
    if (layer) {
      const ctx = layer.getContext('2d');
      ctx.filter = 'saturate(1.7) brightness(.72)'; // deeper, so pale art doesn't turn the page grey
      ctx.drawImage(art.canvas, 0, 0);
      box.append(layer);
      layer.offsetWidth; // starts the fade
      layer.classList.add('on');
    }
    if (old) { old.classList.remove('on'); setTimeout(() => old.remove(), 900); }
  }
  addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 40), { passive: true });
  return { game, colour };
})();

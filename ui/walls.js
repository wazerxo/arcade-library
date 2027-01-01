// Walls of game covers: the picture behind each console on the shelf, in Big Picture and on the launch screen.
// A console's best known covers are cut down small, laid out tilted and drawn once into a single picture, which is
// kept for as long as Arcade is open. Only walls that are on screen, or about to be, are made.
(() => {
  const made = new Map(); // which covers at which size -> { url, ready }
  let working = 0;
  const waiting = [];
  const turn = () => new Promise(go => { waiting.push(go); next(); });
  function next() { while (working < 2 && waiting.length) { working++; waiting.shift()(); } }

  async function bitmap(src, width) {
    const blob = await (await fetch(src)).blob();
    return createImageBitmap(blob, { resizeWidth: Math.round(width), resizeQuality: 'medium' });
  }
  // A game with no picture: its name on a label, so a console never stands in front of nothing
  function label(c, text, x, y, w, h) {
    c.fillStyle = '#ffffff2e';
    c.fillRect(x, y, w, h);
    c.fillStyle = '#ffffffd0';
    c.font = `700 ${Math.round(w * .13)}px "Archivo", "Segoe UI", sans-serif`;
    let line = '', at = y + w * .24;
    for (const word of text.split(/\s+/)) {
      if (line && c.measureText(`${line} ${word}`).width > w * .8) { c.fillText(line, x + w * .1, at, w * .8); line = word; at += w * .16; if (at > y + h * .9) return; }
      else line = line ? `${line} ${word}` : word;
    }
    c.fillText(line, x + w * .1, at, w * .8);
  }
  async function draw(items, width, height, tile) {
    const pictures = [];
    for (let i = 0; i < items.length; i += 4) pictures.push(...await Promise.all(items.slice(i, i + 4).map(x => x.src ? bitmap(x.src, x.wide ? tile * 2.6 : tile).catch(() => null) : { text: x.text })));
    const good = pictures.filter(Boolean);
    if (!good.length) return '';
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const c = canvas.getContext('2d'), gap = tile * .11, high = tile * 1.42;
    const cols = Math.ceil(width * 1.16 / (tile + gap)) + 1, rows = Math.ceil(height * 1.35 / (high + gap)) + 1;
    c.imageSmoothingQuality = 'high';
    c.translate(width / 2, height / 2);
    c.rotate(-8 * Math.PI / 180);
    c.translate(-cols * (tile + gap) / 2, -rows * (high + gap) / 2);
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const p = good[(i * rows + j + i) % good.length], x = i * (tile + gap), y = j * (high + gap) + (i % 2 ? high * .32 : 0);
      c.save();
      c.beginPath(); c.roundRect(x, y, tile, high, tile * .045); c.clip();
      if (p.text) label(c, p.text, x, y, tile, high);
      else { const s = Math.min(p.width / tile, p.height / high), w = tile * s, h = high * s; c.drawImage(p, (p.width - w) / 2, (p.height - h) / 2, w, h, x, y, tile, high); }
      c.restore();
    }
    for (const p of good) p.close?.();
    const blob = await new Promise(done => canvas.toBlob(done, 'image/webp', .84));
    return blob ? URL.createObjectURL(blob) : '';
  }
  // The wall for a list of games' pictures: { url } at once when it is made already, { ready } when it isn't
  function wall(items, width = 840, height = 560, tile = 112) {
    if (!items?.length) return { url: '', ready: Promise.resolve('') };
    const key = `${width}|${height}|${tile}|${items.map(x => x.src || x.text).join('|')}`;
    let w = made.get(key);
    if (!w) {
      w = { url: '' };
      w.ready = turn().then(() => draw(items, width, height, tile)).catch(() => '').then(url => { w.url = url; working--; next(); return url; });
      made.set(key, w);
      // The oldest ones go; whatever still shows one keeps it until it is drawn again
      if (made.size > 160) { const [old, x] = made.entries().next().value; made.delete(old); x.ready.then(u => u && setTimeout(() => URL.revokeObjectURL(u), 60000)); }
    }
    return w;
  }

  const show = (el, url, fade) => { if (!url) return; el.style.backgroundImage = `url("${url}")`; if (!fade) el.style.transition = 'none'; el.classList.add('on'); };
  const items = new WeakMap(); // element -> { list, key, at }: the wall it should have, and when it got the one it shows
  const seen = new IntersectionObserver(list => {
    for (const e of list) if (e.isIntersecting) { seen.unobserve(e.target); const it = items.get(e.target); wall(it.list).ready.then(url => { if (items.get(e.target) !== it) return; it.at = performance.now(); show(e.target, url, true); }); }
  }, { rootMargin: '300px 700px' });
  window.walls = {
    wall,
    // Gives every [data-wall] in the box its console's wall
    fill(box, picturesOf) {
      box.querySelectorAll('[data-wall]').forEach(el => {
        const list = picturesOf(el.dataset.wall), key = wallKey(list), was = items.get(el), have = made.get(key);
        if (was?.key === key) return;
        // New covers (game info being downloaded): a wall that is up is drawn again at most every 20 seconds
        if (!have?.url && el.classList.contains('on') && performance.now() - was.at < 20000) { again ||= setTimeout(() => { again = 0; if (box.isConnected) window.walls.fill(box, picturesOf); }, 20000); return; }
        items.set(el, { list, key, at: performance.now() });
        have?.url ? show(el, have.url, el.classList.contains('on')) : (seen.unobserve(el), seen.observe(el));
      });
    },
  };
  let again = 0;
  const wallKey = list => `840|560|112|${(list || []).map(x => x.src || x.text).join('|')}`;
})();

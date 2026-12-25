// The cloth: a linen band where your measured breathing is cross-stitched in red as it happens.
// In the kitchen the house pricks its own rhythm ahead of you in grey and you stitch over it.
// The ornament along the edges fills as the room goes well. No reading, no stitches.
import { pacer, houseRate } from './game.js';

const LINEN = '#e4ddc6', WEAVE = 'rgba(120,108,80,.16)', RED = '#c5281c', DARK = '#23302c', PENCIL = '#8c9a92';
// One repeat of a Poltava-style lozenge border, 8 x 5.
const BORDER = ['...x....', '..x.x...', '.x.x.x.x', '..x.x...', '...x....'];

function cloth(ctx, x, y, w, h, c) {
  ctx.fillStyle = LINEN;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = WEAVE;
  for (let i = 0; i < w; i += c) ctx.fillRect(x + i, y, 1, h);
  for (let j = 0; j < h; j += c) ctx.fillRect(x, y + j, w, 1);
}
function crosses(ctx, cells, x, y, c, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.2, c * 0.34);
  ctx.lineCap = 'round';
  ctx.beginPath();
  const a = c * 0.2, b = c * 0.8;
  for (const [i, j] of cells) {
    const px = x + i * c, py = y + j * c;
    ctx.moveTo(px + a, py + a); ctx.lineTo(px + b, py + b);
    ctx.moveTo(px + b, py + a); ctx.lineTo(px + a, py + b);
  }
  ctx.stroke();
}

/** The live band. Newest breath sits at two thirds; the last third shows the house's rhythm to come. */
export function band(ctx, x, y, w, h, g, { rows = 15, clock = 0 } = {}) {
  const c = h / rows, cols = Math.floor(w / c), now = Math.floor(cols * 0.68), step = 0.16e6;
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  cloth(ctx, x, y, w, h, c);
  const edge = [], done = [], filled = g ? Math.round(cols * (g.stage === 'won' ? 1 : g.progress)) : 0;
  // a running tooth along both edges: outlined first, stitched dark as the room goes well
  for (let i = 0; i < cols; i++) { const k = [0, 1, 2, 1][i % 4]; for (const j of [k / 2 + 0.1, rows - 1.1 - k / 2]) (i < filled ? done : edge).push([i, j]); }
  crosses(ctx, edge, x, y, c, 'rgba(35,48,44,.18)');
  crosses(ctx, done, x, y, c, DARK);
  const last = g?.trace.at(-1);
  if (last) {
    // When readings stop, the linen keeps moving and stays bare. `clock` is absent once the round is over.
    const silent = clock ? Math.max(0, clock - last.at - 1500) * 1000 : 0;
    const head = Math.floor((last.t + silent) / step), mid = (rows - 1) / 2, reach = mid - 3;
    const row = (v) => Math.round(mid - v * reach);
    if (g.stage === 'kitchen' && !g.pulseOnly) {
      const plan = [];
      let before = null;
      for (let i = 0; i < cols; i++) {
        const r = row(pacer(((head - now + i) * step) / 1e6, houseRate(g)));
        for (let j = Math.min(r, before ?? r); j <= Math.max(r, before ?? r); j++) if (j === r || Math.abs(j - r) < Math.abs(r - before)) plan.push([i, j]);
        before = r;
      }
      crosses(ctx, plan, x, y, c, PENCIL);
    }
    const bins = new Map();
    for (const p of g.trace) { const i = Math.floor(p.t / step) - head + now; if (i >= 0) bins.set(i, p.v); }
    // One thread between neighbouring measurements up to half a second apart. A real gap stays bare cloth.
    const at = [...bins.keys()].sort((a, b) => a - b);
    at.forEach((i, n) => { const j = at[n + 1]; if (j - i > 1 && j - i <= 3) for (let m = i + 1; m < j; m++) bins.set(m, bins.get(i) + ((bins.get(j) - bins.get(i)) * (m - i)) / (j - i)); });
    const vs = [...bins.values()], lo = Math.min(...vs), hi = Math.max(...vs), mine = [];
    let before = null;
    for (let i = 0; i <= now; i++) {
      if (!bins.has(i)) { before = null; continue; }
      const r = row(hi > lo ? (((bins.get(i) - lo) / (hi - lo)) * 2 - 1) * g.matchSign : 0);
      const from = before === null ? r : before + Math.sign(r - before);
      for (let j = Math.min(r, from); j <= Math.max(r, from); j++) mine.push([i, j]);
      before = r;
    }
    crosses(ctx, mine, x, y, c, RED);
    if (mine.length && mine.at(-1)[0] > now - 3) { // the needle
      const [i, j] = mine.at(-1);
      ctx.strokeStyle = DARK; ctx.lineWidth = Math.max(1.5, c * 0.25);
      ctx.beginPath(); ctx.moveTo(x + (i + 1) * c, y + (j + 0.5) * c); ctx.lineTo(x + (i + 5) * c, y + (j - 2.5) * c); ctx.stroke();
    }
  }
  ctx.restore();
}

/** The whole round as one towel: breathing in red, pulse above your own rest in black. */
export function towel(ctx, x, y, w, h, log) {
  const c = Math.max(3, h / 44), cols = Math.floor(w / c), rows = Math.floor(h / c);
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  cloth(ctx, x, y, w, h, c);
  const red = [], dark = [];
  for (let i = 0; i < cols; i++) for (const top of [1, rows - 6]) for (let j = 0; j < 5; j++) if (BORDER[j][i % 8] === 'x') (i % 16 < 8 ? red : dark).push([i, top + j]);
  if (log.length > 8) { // both threads run on the same time, left to right; what was not measured stays bare cloth
    const per = log.length / cols, mid = Math.floor(rows * 0.40), reach = Math.floor(rows * 0.17), base = rows - 9;
    let before = null;
    for (let i = 0; i < cols; i++) {
      const at = Math.floor(i * per), p = log[at];
      if (p.stage !== 'baseline') for (let j = 0; j <= Math.max(0, Math.min(rows * 0.24, p.over)); j++) dark.push([i, base - j]);
      if (p.v === null) { before = null; continue; }
      const near = log.slice(Math.max(0, at - 24), at + 24).filter((q) => q.v !== null).map((q) => q.v);
      const lo = Math.min(...near), hi = Math.max(...near), r = hi > lo ? Math.round(mid - (((p.v - lo) / (hi - lo)) * 2 - 1) * reach) : mid;
      const from = before === null ? r : before + Math.sign(r - before);
      for (let j = Math.min(r, from); j <= Math.max(r, from); j++) red.push([i, j]);
      before = r;
    }
  }
  crosses(ctx, dark, x, y, c, DARK);
  crosses(ctx, red, x, y, c, RED);
  ctx.restore();
}

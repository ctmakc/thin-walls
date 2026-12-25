// Stage direction: where the lantern is, what he is doing, what the room does with your readings.
// Everything a reading changes here uses a real, fresh reading. No reading: the lamp sinks and time stops.
import { createPress, ROOM_W, ROOM_H } from './press.js';
import { livePulse, liveBreath, pacer, houseRate, chest, calmLimit } from './game.js';

export const ART = [
  ['facade', 2], ['keep-walk1', 3], ['keep-walk2', 3], ['dom-listen', 3],
  ['stairs', 2], ['dom-sleep', 3], ['dom-stir', 3], ['dom-angry', 3],
  ['boiler', 2], ['kitchen', 2], ['table', 3], ['dom-wary', 3], ['dom-ear', 3], ['dom-content', 3], ['keep-sit', 3],
];
const INK = { facade: [0.034, 0.062, 0.088], stairs: [0.036, 0.078, 0.070], boiler: [0.080, 0.045, 0.036], kitchen: [0.040, 0.066, 0.078] };
// heights of the figures in drawing units; the caretaker is a grown person against a 330-unit door
const TALL = { 'keep-walk1': 268, 'keep-walk2': 268, 'keep-sit': 268, 'dom-sleep': 128, 'dom-stir': 171, 'dom-listen': 196, 'dom-angry': 236, 'dom-wary': 268, 'dom-ear': 268, 'dom-content': 268 };
const TREADS = [[330, 756], [470, 740], [572, 694], [628, 648], [683, 602], [738, 556], [775, 512]];
const WINDOWS = [[1146, 723], [761, 516], [1138, 497], [761, 259], [1129, 217], [928, 250]];

// where the lantern hangs inside each drawing of the caretaker, as a share of its box
const LAMP = { 'keep-walk1': [0.827, 0.425], 'keep-walk2': [0.877, 0.424], 'keep-sit': [0.877, 0.64] };

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const rnd = (i) => { const s = Math.sin(i * 127.1) * 43758.5453; return s - Math.floor(s); };

export function createScene() {
  const glass = document.createElement('canvas');
  const press = createPress(glass);
  if (!press) return null;
  const s = {
    place: 'facade', want: 'facade', dim: 0, at: 0, last: 0, beat: 0, beats: 0, glow: 1, shake: 0, camX: null, camY: null,
    keeper: { x: -80, y: 800 }, shown: 'dom-sleep', shownAt: 0, wake: 0, needle: 0, step: 0, puffs: [], lastChest: 0,
    marks: {}, clock: 0, ready: false,
  };

  async function load(base, onProgress = () => {}) {
    let done = 0;
    // The house front first, so the page has a picture while the rest arrives.
    await press.load(...[ART[0][0], base, ART[0][1]]); onProgress(++done / ART.length);
    const rest = ART.slice(1), worker = async () => { for (let a; (a = rest.shift());) { await press.load(a[0], base, a[1]); onProgress(++done / ART.length); } };
    await Promise.all([worker(), worker(), worker()]);
    s.ready = true;
  }

  const mark = (name) => { s.marks[name] = s.clock; };
  const since = (name) => (name in s.marks ? s.clock - s.marks[name] : 1e9);

  /** Rules events that change the picture. */
  function cue(name) {
    mark(name);
    if (name === 'boiler') s.shake = 1;
    if (name === 'knock') s.shake = 0.6;
    if (name === 'creak') s.shake = 0.18;
  }

  function figure(name, x, y, more = {}) {
    const h = (more.tall ?? TALL[name]) * (more.sy ?? 1), w = ((more.tall ?? TALL[name]) / press.ratio(name)) * (more.sx ?? 1);
    return { ...more, name, x: x - w / 2, y: y - h, w, h };
  }

  /**
   * ctx: 2D context of the visible scene canvas. result: null while playing, else won | lost | dawn | stopped.
   */
  function draw(ctx, g, now, { result = null, still = false, attract = false } = {}) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (glass.width !== W || glass.height !== H) { glass.width = W; glass.height = H; }
    const dt = Math.min(0.5, (now - (s.last || now)) / 1000); // a slow phone skips pictures, not time
    s.last = now;
    const paused = !!g?.pause && !result;
    if (!paused) s.clock += dt;
    const t = s.clock;

    // ---- readings turned into light ----
    const pulse = g && livePulse(g, now), breath = g && liveBreath(g, now);
    const over = g?.base.pulse && pulse ? pulse - g.base.pulse : 0;
    if (pulse && !paused) { s.beat += (dt * pulse) / 60; if (s.beat >= 1) { s.beat -= 1; s.beats++; } }
    const thump = pulse && !paused ? Math.exp(-s.beat * 6) + 0.55 * Math.exp(-Math.abs(s.beat - 0.28) * 14) : 0;
    const air = g && !paused ? chest(g) : 0;                       // -1 empty, +1 full, from the live chest trace
    s.air = mix(s.air ?? 0, air, 0.25);
    const hot = clamp(over / 12);
    s.wake = mix(s.wake, g?.wake ?? 0, 0.08);

    // ---- which room, with a black-out between rooms ----
    const want = result === 'lost' || result === 'dawn' || result === 'stopped' ? 'facade' : result === 'won' ? 'kitchen' : !g || g.stage === 'baseline' ? 'facade' : g.stage === 'won' ? 'kitchen' : g.stage === 'lost' ? 'facade' : g.stage;
    if (want !== s.place) { s.dim = Math.max(0, s.dim - dt * 2.4); if (s.dim === 0) { s.place = want; s.at = t; s.camX = s.camY = null; s.puffs = []; } }
    else s.dim = Math.min(1, s.dim + dt * 1.6);
    const age = t - s.at;
    s.glow = mix(s.glow, paused ? 0.22 : 1, 0.12);                 // no reading: the lamp sinks
    const power = s.dim * s.glow;

    const p = g?.progress ?? 0, items = [], lights = [], after = [];
    let ambient = [0.2, 0.25, 0.3], swell = s.air * 0.010, shade = null, focus = [624, 416], tallView = 760, key = INK[s.place];
    // The lantern beats with the measured pulse and shivers when it runs above your own resting pace.
    const flutter = 1 + 0.16 * thump + hot * 0.13 * Math.sin(t * 31) * Math.sin(t * 17);
    const lantern = (who, r = 330, k = 1) => {
      const [u, v] = LAMP[who.name], x = who.x + (who.flip ? 1 - u : u) * who.w, y = who.y + v * who.h;
      lights.push({ x, y, r: r * flutter, c: [1.5 * k, (1.12 - 0.42 * hot) * k, (0.58 - 0.38 * hot) * k] });
      after.push(() => glowAt(ctx, x, y, 13 + 5 * thump, hot));
    };

    if (s.place === 'facade') {
      const lost = result === 'lost', dawn = result === 'dawn' || result === 'stopped';
      const lit = attract || !g ? 1 : lost ? 0 : dawn ? 1 : Math.floor(p * 5.99) + 1;
      ambient = dawn ? [0.62, 0.50, 0.46] : [0.27, 0.36, 0.46];
      if (dawn) lights.push({ x: 200, y: 700, r: 900, c: [0.75, 0.42, 0.22] });
      const order = [5, 0, 1, 2, 3, 4];                            // the stair window is always the first
      if (!lost) order.slice(0, attract ? 2 : lit).forEach((w, i) => i < 4 && lights.push({ x: WINDOWS[w][0], y: WINDOWS[w][1], r: w === 5 ? 150 : 112, flat: w === 5 ? 0.62 : 0.7, c: w === 5 ? [1.9, 1.5, 0.8] : [1.3, 1.0, 0.5] }));
      const walk = attract || !g ? 0.8 : lost ? 0.94 : clamp(p * 1.05);
      const kx = mix(250, 735, walk), ky = 806;
      const moving = g && !paused && !result && walk < 1;
      const pose = moving ? (Math.floor(t * 2.2) % 2 ? 'keep-walk2' : 'keep-walk1') : lost ? 'keep-walk2' : 'keep-walk1';
      items.push({ name: 'facade', x: 0, y: 0, w: ROOM_W, h: ROOM_H, wall: true });
      if (!dawn || result === 'dawn') { const who = figure(pose, kx, ky, { tall: 190, flip: lost }); items.push(who); lantern(who, 280, lost ? 0.55 : 1); }
      // his shadow in the stair window
      const near = lost ? 1.35 : 1 + 0.035 * thump, sway = Math.sin(t * 0.5) * 10;
      const sn = lost ? 'dom-angry' : 'dom-listen';
      if (!dawn && s.ready) shade = { name: sn, x: 928 - 52 * near + sway * (lost ? 0 : 1), y: lost ? 168 : 196, w: 104 * near, h: 150 * near, a: 0.97 };
      if (lost) lights.push({ x: 928, y: 250, r: 190, flat: 0.62, c: [2.4, 0.9, 0.35] });
      // The camera walks with the caretaker, then looks up to the window.
      focus = g && !result && !attract ? [mix(kx + 150, 925, ease(clamp((p - 0.5) / 0.35))), mix(600, 385, ease(clamp((p - 0.5) / 0.35)))] : [920, 470];
      tallView = attract || !g ? 780 : 600;
      if (g && !result && !paused && age < 4.5) { focus = [928, 300]; tallView = 520; }              // first the window, and who is in it
      if (lost) { focus = [850, 420]; tallView = 780; }
      after.push(() => snow(ctx, t, still ? 0 : 1));
      swell = s.air * 0.007;
    }

    if (s.place === 'stairs') {
      ambient = [0.20, 0.27, 0.30];
      lights.push({ x: 1010, y: 300, r: 210, c: [0.62, 0.54, 0.40] });   // enough to find him by
      lights.push({ x: 562, y: 230, r: 330, c: [0.42, 0.62, 0.78] });                   // snow light in the window
      const k = clamp(p) * (TREADS.length - 1), i = Math.min(TREADS.length - 2, Math.floor(k)), f = clamp((k - i) * 1.5);
      const [ax, ay] = TREADS[i], [bx, by] = TREADS[i + 1];
      const x = mix(ax, bx, ease(f)), y = mix(ay, by, ease(clamp(f * 1.4))) - Math.sin(f * Math.PI) * 7;
      if (i !== s.step) { s.step = i; s.onStep?.(hot); }
      const halt = g?.creak === 'on' || paused;
      const pose = halt ? 'keep-walk2' : f > 0 && f < 1 ? 'keep-walk2' : 'keep-walk1';
      Object.assign(s.keeper, { x, y });
      const mood = domMood(g, t);
      const dx = 1000, dy = 392, snore = mood === 'dom-sleep' ? Math.sin(t * 1.5) * 0.025 : 0;
      items.push({ name: 'stairs', x: 0, y: 0, w: ROOM_W, h: ROOM_H, wall: true });
      const dom = figure(mood, dx, dy, { sy: 1 + snore + (mood === 'dom-angry' ? 0.03 * Math.sin(t * 23) : 0), gain: 1.5 });
      items.push(dom);
      const who = figure(pose, x, y, { gain: 1.45 }), lx = who.x + who.w * 0.85;
      items.push(who);
      lantern(who, 370);
      // the more he hears, the larger he stands on the wall
      const big = 1.25 + s.wake * 2.1, sw = dom.w * big, sh = dom.h * big;
      shade = { name: mood, x: dx - sw / 2 + clamp((dx - lx) * 0.35, -120, 130) * (0.5 + s.wake), y: dy - sh * 1.02 - 14, w: sw, h: sh, a: 0.62 + 0.3 * s.wake };
      if (mood === 'dom-angry') lights.push({ x: dx - 40, y: dy - 170, r: 330, c: [1.5, 0.5, 0.26] });
      focus = [clamp(x + 195, 530, 850), clamp(y - 150, 330, 480)]; tallView = 740;
      if (age < 2.4 && p < 0.2 && !paused) focus = [930, 400];                                      // first a look at who is lying up there
      frost(x + 40, y - 214, dt, t, g, paused);
      after.push(() => { puffs(ctx); if (mood === 'dom-sleep') zed(ctx, dx - 30, dy - 128, t); });
    }

    if (s.place === 'boiler') {
      const dark = clamp(since('boiler') / 0.25), done = p >= 1 ? 1 : 0;
      ambient = [0.17, 0.13, 0.13];
      const fire = 0.85 + 0.12 * Math.sin(t * 9) * Math.sin(t * 5.3) + hot * 0.8 + 0.14 * thump;
      lights.push({ x: 594, y: 610, r: 380 + hot * 220, flat: 1.1, c: [1.35 * fire, 0.62 * fire, 0.26 * fire] });
      lights.push({ x: 606, y: 157, r: 96, c: [1.2, 1.1, 0.85] });
      lights.push({ x: 978, y: 80, r: 760, flat: 0.8, c: [1.25 * p * p, 1.05 * p * p, 0.66 * p * p] });   // the bulb comes back as you settle
      const x = mix(330, 1010, ease(clamp(p * 1.02))), y = 792;
      const moving = !paused && p > 0.02 && p < 0.98 && over <= calmLimit(g);
      const pose = since('knock') < 1.1 || since('boiler') < 1.6 || !moving ? 'keep-walk2' : Math.floor(t * 2.6) % 2 ? 'keep-walk2' : 'keep-walk1';
      items.push({ name: 'boiler', x: 0, y: 0, w: ROOM_W, h: ROOM_H, wall: true });
      const lost = clamp(s.wake * 1.5);
      shade = { name: 'dom-listen', x: 860 - 120 * lost, y: 560 - 470 * (0.35 + lost * 0.65), w: 330 * (0.45 + lost * 0.75), h: 470 * (0.4 + lost * 0.7), a: 0.25 + 0.6 * lost };
      const who = figure(pose, x, y, { tall: 330, gain: 1.45 });
      items.push(who);
      lantern(who, 290, 0.75 + 0.2 * dark * p);
      s.needle = mix(s.needle, clamp(over, -8, 22), 0.1);
      after.push(() => { gauge(ctx, 606, 157, s.needle, g); eyes(ctx, 322, 104, lost, t); steam(ctx, 700, 150, t, hot, since('knock') < 2 || since('boiler') < 2); });
      focus = [clamp((606 + x) / 2 + 20, 430, 830), 400]; tallView = 800;
      if (done) lights.push({ x: 1160, y: 420, r: 300, c: [1, 0.9, 0.6] });
    }

    if (s.place === 'kitchen') {
      const his = g && !g.pulseOnly && !paused && !result ? pacer(now / 1000, houseRate(g)) : Math.sin(t * 1.1);
      const won = result === 'won' || g?.stage === 'won', dawn = won ? clamp(since('won') / 4) : 0;
      ambient = [mix(0.24, 0.5, dawn), mix(0.27, 0.42, dawn), mix(0.31, 0.42, dawn)];
      lights.push({ x: 640, y: 290, r: 330, c: [mix(0.32, 1.1, dawn), mix(0.5, 0.72, dawn), mix(0.66, 0.5, dawn)] });
      lights.push({ x: 651, y: 112, r: 470 + 90 * his + p * 130, flat: 0.9, c: [1.12 + 0.2 * his, 0.88 + 0.14 * his, 0.46] });   // his breath is the lamp
      const mood = won || g?.told > 1 ? 'dom-content' : g?.told ? 'dom-ear' : 'dom-wary', closer = 26 * ease(p);
      swell = his * 0.008;
      items.push({ name: 'kitchen', x: 0, y: 0, w: ROOM_W, h: ROOM_H, wall: true });
      const dom = figure(mood, 436 + closer, 706, { sy: 1 + 0.045 * his, sx: 1 + 0.02 * his, tall: 384, gain: 1.7 });
      lights.push({ x: 545, y: 410, r: 290, c: [1.12 + 0.16 * his, 0.88 + 0.12 * his, 0.52] });   // your lantern, on his face
      const guest = figure('keep-sit', 800 - closer * 0.4, 640, { sy: 1 + 0.04 * s.air, tall: 330, gain: 1.45, flip: true });
      items.push(dom, guest);
      lantern(guest, 230 + 60 * s.air, 0.8);
      items.push({ name: 'table', x: 388, y: 462, w: 508, h: 334, gain: 1.3 });
      shade = { name: mood, x: dom.x - 40, y: dom.y - 90, w: dom.w * 1.3, h: dom.h * 1.25, a: 0.5 };
      after.push(() => steam(ctx, 176, 380, t, clamp((g?.kettle ?? 0) * 1.3), false));
      after.push(() => { ctx.beginPath(); ctx.rect(476, 142, 150, 128); ctx.rect(662, 142, 144, 128); ctx.clip(); snow(ctx, t * 0.7, still ? 0 : 1); });
      if (won) after.push(() => sparks(ctx, t));
      focus = [612, 440]; tallView = ROOM_H;
    }

    // ---- camera ----
    s.shake = Math.max(0, s.shake - dt * 1.7);
    const aspect = W / H, frame = Math.min(ROOM_H, aspect > 1.15 ? ROOM_W / aspect : tallView, ROOM_W / aspect);
    s.frame = s.camX === null || s.aspect !== aspect ? frame : mix(s.frame, frame, 0.05); s.aspect = aspect;
    const vh = s.frame, z = H / vh, vw = W / z;
    const cx = clamp(focus[0], vw / 2, ROOM_W - vw / 2), cy = clamp(focus[1], vh / 2, ROOM_H - vh / 2);
    s.camX = s.camX === null ? cx : mix(s.camX, cx, 0.06); s.camY = s.camY === null ? cy : mix(s.camY, cy, 0.06);
    s.camX = clamp(s.camX, vw / 2, ROOM_W - vw / 2); s.camY = clamp(s.camY, vh / 2, ROOM_H - vh / 2);
    const jolt = still ? 0 : s.shake * s.shake;
    const view = { x: s.camX + jolt * 16 * Math.sin(t * 61), y: s.camY + jolt * 11 * Math.sin(t * 47), z };

    for (const l of lights) l.c = l.c.map((c) => c * power);
    press.print({ view, key, ambient: ambient.map((a) => a * mix(0.4, 1, s.dim) * mix(0.75, 1, s.glow) * (s.dim > 0 ? s.dim : 0)), lights, items, swell: still ? 0 : swell, shade });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(glass, 0, 0);
    ctx.setTransform(z, 0, 0, z, W / 2 - view.x * z, H / 2 - view.y * z);
    ctx.globalAlpha = s.dim;
    for (const f of after) { ctx.save(); f(); ctx.restore(); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  // Which of his poses to show. Changes are held for a moment so he does not flicker between two.
  function domMood(g, t) {
    const w = g?.wake ?? 0, on = g?.creak === 'on';
    const want = w > 0.72 ? 'dom-angry' : w > 0.42 ? 'dom-listen' : w > 0.14 || on || since('creak') < 1 ? 'dom-stir' : 'dom-sleep';
    if (want !== s.shown && t - s.shownAt > 0.7) { s.shown = want; s.shownAt = t; }
    return s.shown;
  }

  // ---- small things cut on top of the print ----
  function glowAt(ctx, x, y, r, hot) {
    ctx.globalCompositeOperation = 'lighter';
    const grad = ctx.createRadialGradient(x, y, 1, x, y, r * 2.6);
    grad.addColorStop(0, hot > 0.4 ? 'rgba(255,170,90,.95)' : 'rgba(255,226,150,.95)');
    grad.addColorStop(0.3, hot > 0.4 ? 'rgba(238,96,40,.5)' : 'rgba(246,180,70,.45)');
    grad.addColorStop(1, 'rgba(246,160,60,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - r * 3, y - r * 3, r * 6, r * 6);
  }
  // A gouge mark: a short sliver, thick in the middle.
  function sliver(ctx, x, y, len, wide, ang) {
    const c = Math.cos(ang), n = Math.sin(ang);
    ctx.beginPath();
    ctx.moveTo(x - c * len, y - n * len);
    ctx.quadraticCurveTo(x - n * wide, y + c * wide, x + c * len, y + n * len);
    ctx.quadraticCurveTo(x + n * wide, y - c * wide, x - c * len, y - n * len);
    ctx.fill();
  }
  function snow(ctx, t, move) {
    ctx.fillStyle = '#dce8ea';
    for (let i = 0; i < 90; i++) {
      const v = 34 + rnd(i) * 46, y = (rnd(i + 200) * 900 + t * v * move) % 880 - 24, x = (rnd(i + 400) * 1320 + Math.sin(t * 0.5 + i) * 16 + y * 0.12) % 1280;
      const r = 1.6 + rnd(i + 600) * 2.8;
      sliver(ctx, x, y, r * 1.5, r * 1.7, 0.9 + rnd(i) * 1.5);
    }
  }
  function frost(x, y, dt, t, g, paused) {
    // One puff per measured breath, at the turn of the chest trace.
    const rising = s.air > s.lastChest;
    if (!paused && g?.trace.length && s.rising && !rising && s.air > 0.2) s.puffs.push({ x, y, at: t });
    s.rising = rising; s.lastChest = s.air;
    s.puffs = s.puffs.filter((q) => t - q.at < 2.2);
  }
  function puffs(ctx) {
    ctx.fillStyle = '#cfe3e4';
    for (const q of s.puffs) {
      const a = (s.clock - q.at) / 2.2;
      ctx.globalAlpha = (1 - a) * 0.75 * s.dim;
      for (let i = 0; i < 7; i++) sliver(ctx, q.x + a * (34 + i * 9) + rnd(i) * 12, q.y - a * 26 + (i - 3) * 5 * (0.5 + a), 5 + a * 9, 2.4 * (1 - a) + 0.6, -0.25 + (i - 3) * 0.12);
    }
  }
  function zed(ctx, x, y, t) {
    ctx.fillStyle = '#d6dccb';
    for (let i = 0; i < 3; i++) {
      const a = ((t * 0.32 + i / 3) % 1);
      ctx.globalAlpha = Math.sin(a * Math.PI) * 0.8 * s.dim;
      const k = 5 + a * 8, px = x - a * 34 + Math.sin(a * 6) * 6, py = y - a * 62;
      sliver(ctx, px, py - k, k, 1.8, 0.05); sliver(ctx, px, py, k * 1.25, 1.8, -0.75); sliver(ctx, px, py + k, k, 1.8, 0.05);
    }
  }
  function gauge(ctx, x, y, over, g) {
    // The dial is your pulse against your own baseline. Green ends where the rules do.
    const ang = (v) => -Math.PI / 2 + (v / 24) * 2.3, lim = calmLimit(g), arc = (from, to, wide, colour, r) => { ctx.lineWidth = wide; ctx.strokeStyle = colour; ctx.beginPath(); ctx.arc(x, y, r, from, to); ctx.stroke(); };
    ctx.fillStyle = '#0d0807'; ctx.beginPath(); ctx.arc(x, y, 58, 0, 7); ctx.fill();
    ctx.fillStyle = '#efe6cc'; ctx.beginPath(); ctx.arc(x, y, 52, 0, 7); ctx.fill();
    arc(ang(-10), ang(lim), 13, '#2f7d5b', 41); arc(ang(lim), ang(22), 13, '#d03a22', 41);
    for (let v = -8; v <= 20; v += 4) { const a = ang(v); ctx.lineWidth = 2.5; ctx.strokeStyle = '#17201d'; ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * 26, y + Math.sin(a) * 26); ctx.lineTo(x + Math.cos(a) * 33, y + Math.sin(a) * 33); ctx.stroke(); }
    ctx.fillStyle = '#17201d';
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang(over)); ctx.beginPath(); ctx.moveTo(-14, -5); ctx.lineTo(45, -1.2); ctx.lineTo(45, 1.2); ctx.lineTo(-14, 5); ctx.fill(); ctx.restore();
    ctx.beginPath(); ctx.arc(x, y, 7.5, 0, 7); ctx.fill();
  }
  function eyes(ctx, x, y, open, t) {
    if (open < 0.12) return;
    const blink = Math.sin(t * 0.9) > 0.97 ? 0.1 : 1, h = 8 * clamp(open * 1.4) * blink;
    for (const d of [-13, 13]) {
      ctx.fillStyle = '#f0e2a4'; ctx.beginPath(); ctx.ellipse(x + d, y, 8.5, h, d > 0 ? -0.2 : 0.2, 0, 7); ctx.fill();
      ctx.fillStyle = '#1a0e0a'; ctx.beginPath(); ctx.arc(x + d + 1.5, y + 1, Math.min(h, 3.4), 0, 7); ctx.fill();
    }
  }
  function steam(ctx, x, y, t, level, burst) {
    const k = clamp(level + (burst ? 1 : 0));
    if (k < 0.05) return;
    ctx.fillStyle = '#e9ead9';
    for (let i = 0; i < 16; i++) {
      const a = (t * (0.7 + k) + rnd(i)) % 1;
      ctx.globalAlpha = (1 - a) * 0.7 * k * s.dim;
      sliver(ctx, x + a * 90 * (0.4 + k) + (rnd(i + 9) - 0.5) * 40 * a, y - a * 110 * k - rnd(i + 5) * 16, 6 + a * 18, 2.2 + a * 3, -0.9 + (rnd(i + 3) - 0.5) * 0.9);
    }
  }
  function sparks(ctx, t) {
    ctx.fillStyle = '#f4d9a0';
    for (let i = 0; i < 26; i++) {
      const a = (t * 0.06 + rnd(i)) % 1;
      ctx.globalAlpha = Math.sin(a * Math.PI) * 0.6 * s.dim;
      sliver(ctx, 470 + rnd(i + 3) * 360 + Math.sin(t * 0.4 + i) * 14, 420 - a * 260, 3, 1.4, i);
    }
  }

  return { load, draw, cue, state: s, set onStep(f) { s.onStep = f; } };
}

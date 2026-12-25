// The sound of the house, all of it synthesised here. The microphone is never used.
// The heartbeat plays at the measured pulse and is silent without one.
let ctx, out, tap, hiss, beds = {}, nextBeat = 0, nextTick = 0, nextSnore = 0, whistle;
export let muted = false;

export function unlock() {
  if (ctx) return ctx.resume();
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  const squash = ctx.createDynamicsCompressor(); // phone speakers: loud things must not crackle
  out = ctx.createGain();
  out.gain.value = muted ? 0 : 0.85;
  out.connect(squash).connect(ctx.destination);
  tap = ctx.createMediaStreamDestination();
  squash.connect(tap);
  hiss = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
  const d = hiss.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  beds.wind = bed('bandpass', 420, 0.7, 0.13);
  beds.fire = bed('lowpass', 170, 0.4, 0.4);
  beds.room = bed('lowpass', 520, 0.2, 0.05);
  const hum = ctx.createOscillator(); // the boiler's one note
  hum.type = 'triangle'; hum.frequency.value = 58; hum.connect(beds.fire.filter); hum.start();
  whistle = ctx.createOscillator();
  whistle.type = 'sine'; whistle.frequency.value = 1500;
  whistle.level = ctx.createGain(); whistle.level.gain.value = 0;
  whistle.connect(whistle.level).connect(out); whistle.start();
  return ctx.resume();
}
function bed(type, freq, q, sway) {
  const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain(), lfo = ctx.createOscillator(), depth = ctx.createGain();
  src.buffer = hiss; src.loop = true;
  filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
  gain.gain.value = 0;
  lfo.frequency.value = sway; depth.gain.value = freq * 0.45;
  lfo.connect(depth).connect(filter.frequency);
  src.connect(filter).connect(gain).connect(out);
  src.start(); lfo.start();
  return { filter, gain };
}
export const stream = () => tap.stream;
export function toggleMute() {
  muted = !muted;
  if (out) out.gain.value = muted ? 0 : 0.85;
  return muted;
}

function tone(freq, when, length, level, type = 'sine', slide = 0.5) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, when);
  o.frequency.exponentialRampToValueAtTime(freq * slide, when + length);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(level, when + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, when + length);
  o.connect(g).connect(out);
  o.start(when); o.stop(when + length + 0.05);
}
function brush(when, length, level, freq, q = 1, to = freq) {
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = hiss; f.type = 'bandpass'; f.Q.value = q;
  f.frequency.setValueAtTime(freq, when); f.frequency.exponentialRampToValueAtTime(to, when + length);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(level, when + length * 0.3);
  g.gain.exponentialRampToValueAtTime(0.0001, when + length);
  s.connect(f).connect(g).connect(out);
  s.start(when, Math.random() * 2); s.stop(when + length + 0.05);
}

/** Room tone, called every tick. `hold` is a pause: the house goes quiet and so does the heart. */
export function room(place, { hold = false, asleep = false, kettle = 0 } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime, k = hold ? 0.15 : 1, set = (p, v) => p.setTargetAtTime(v, t, 0.5);
  set(beds.wind.gain.gain, k * ({ baseline: 0.34, stairs: 0.10, kitchen: 0.05 }[place] ?? 0.2));
  set(beds.fire.gain.gain, k * ({ boiler: 0.55, stairs: 0.05 }[place] ?? 0.02));
  set(beds.room.gain.gain, k * 0.05);
  set(whistle.level.gain, place === 'kitchen' && !hold ? Math.max(0, kettle - 0.55) * 0.05 : 0);
  set(whistle.frequency, 1250 + kettle * 700);
  if (hold) return;
  if (place === 'kitchen' && t > nextTick) { nextTick = t + 1; brush(t, 0.03, 0.12, 2600, 6); }
  if (place === 'stairs' && t > nextTick) { nextTick = t + 2.2 + Math.random() * 3; tone(900 + Math.random() * 500, t, 0.05, 0.05, 'triangle', 0.8); } // radiator
  if (place === 'stairs' && asleep && t > nextSnore) { nextSnore = t + 4.19; brush(t, 1.5, 0.22, 190, 3, 320); brush(t + 1.9, 1.5, 0.10, 520, 2, 240); }
}
export function heartbeat(bpm, over = 0) {
  if (!ctx || !bpm || ctx.currentTime < nextBeat) return;
  const t = ctx.currentTime, loud = Math.min(1, 0.42 + Math.max(0, over) * 0.04);
  tone(66, t, 0.14, loud); tone(52, t + 0.18, 0.16, loud * 0.7);
  nextBeat = t + 60 / bpm;
}
export function footstep(hot) {
  if (!ctx) return;
  const t = ctx.currentTime;
  tone(95, t, 0.09, 0.16 + hot * 0.4, 'triangle', 0.6); brush(t, 0.08, 0.10 + hot * 0.2, 700, 1.2);
}
export function cue(name) {
  if (!ctx) return;
  const t = ctx.currentTime;
  if (name === 'creak') { [0, 0.09, 0.17, 0.29].forEach((d, i) => tone(310 + i * 60, t + d, 0.12, 0.13, 'sawtooth', 1.35)); brush(t, 0.45, 0.2, 900, 5, 1500); }
  if (name === 'settled') brush(t, 1.3, 0.25, 420, 1.5, 180);
  if (name === 'boiler' || name === 'knock') {
    const k = name === 'boiler' ? 1 : 0.6;
    tone(150, t, 0.7, 0.9 * k, 'square', 0.25); tone(410, t, 0.5, 0.28 * k, 'triangle', 0.92); tone(618, t + 0.02, 0.9, 0.18 * k, 'sine', 0.97);
    brush(t + 0.1, 1.6, 0.4 * k, 3200, 0.8, 900);
  }
  if (name === 'kitchen') { brush(t, 0.9, 0.3, 2400, 0.7, 700); tone(130, t + 0.5, 0.35, 0.4, 'triangle', 0.6); }
  if (name === 'ear') tone(294, t, 0.7, 0.12, 'triangle', 1);
  if (name === 'bread') [294, 370].forEach((f, i) => tone(f, t + i * 0.22, 0.9, 0.14, 'triangle', 1));
  if (name === 'won') [294, 370, 440, 587].forEach((f, i) => tone(f, t + i * 0.32, 1.8, 0.16, 'triangle', 1));
  if (name === 'lost') { tone(82, t, 1.6, 0.7, 'sawtooth', 0.5); brush(t + 0.5, 0.25, 0.9, 300, 0.7, 90); }
  if (name === 'dawn') [220, 294].forEach((f, i) => tone(f, t + i * 0.5, 2.2, 0.12, 'triangle', 1));
}
/** iOS suspends sound on a call or a tab switch. */
export const wakeUp = () => ctx?.state !== 'running' && ctx?.resume();

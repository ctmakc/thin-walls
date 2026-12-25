// The playing screen, shared by the local game and the recording page.
import { livePulse, liveBreath, chest } from './game.js';
import { createScene } from './scene.js';
import { ROOM, END, HELD, HELD_RU, line, fix, finding, plain, plainRu } from './words.js';
import { band } from './stitch.js';
import * as audio from './audio.js';

const $ = (id) => document.getElementById(id);
const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const still = matchMedia('(prefers-reduced-motion: reduce)');

export function createScreen({ russian = () => false } = {}) {
  const scene = createScene();
  if (!scene) return null;
  const canvas = $('scene'), ctx = canvas.getContext('2d', { alpha: false }), cloth = $('cloth'), cctx = cloth.getContext('2d', { alpha: false });
  const said = {};
  let quality = 1;
  scene.onStep = (hot) => audio.footstep(hot);

  function fit(el, maxArea, sharp = Math.min(2, devicePixelRatio || 1)) {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return;
    const k = Math.min(sharp, Math.sqrt(maxArea / (r.width * r.height)));
    const w = Math.round(r.width * k), h = Math.round(r.height * k);
    if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
  }
  const view = {
    scene, canvas, said,
    /** 1 is full sharpness; the recorder lowers it when a phone cannot keep up with its camera. */
    set quality(q) { quality = q; }, get quality() { return quality; },
    since: (name) => (name in said ? (performance.now() - said[name]) / 1000 : 1e9),
    reset() { for (const k in said) delete said[k]; },
    cue(name) { said[name] = performance.now(); scene.cue(name); audio.cue(name); },

    /** Current words: {room, en, ru, held}. The recorder prints the same ones into the video. */
    words(g, now, { hint = '', offline = false, result = null } = {}) {
      const pulse = livePulse(g, now), over = g.base.pulse && pulse ? pulse - g.base.pulse : 0;
      if (result) return { room: ROOM[result], en: END[result][0], ru: END[result][1], held: false };
      const warming = g.stage === 'baseline' && (g.pause ? g.stageMs < 500 : pulse === null) && !offline;
      if (warming) { const f = g.pause === 'validation' && hint ? [plain(hint), plainRu(hint, finding[1])] : finding; return { room: ROOM.baseline, en: f[0], ru: f[1], held: false }; }
      if (g.pause) { const f = fix(g, hint, offline, g.backAt && now - g.backAt < 25000); return { room: ROOM[g.stage], en: f[0], ru: f[1], held: true }; }
      const [en, ru] = line(g, over, view.since);
      return { room: ROOM[g.stage], en, ru, held: false };
    },

    draw(g, now, state = {}) {
      fit(canvas, 1_000_000 * quality);
      fit(cloth, 400_000);
      scene.draw(ctx, g, now, { result: state.result, still: still.matches });
      band(cctx, 0, 0, cloth.width, cloth.height, g, { clock: state.result ? 0 : now });
      const w = view.words(g, now, state);
      put($('room'), w.room);
      $('held').hidden = !w.held;
      if (w.held) { put($('heldFix'), w.en); put($('heldRu'), russian() ? w.ru : ''); }
      put($('en'), w.held ? HELD[0] : w.en);
      put($('ru'), !russian() ? '' : w.held ? HELD_RU[0] : w.ru);
      reading($('pulse'), $('pulseNote'), state?.result ? g.base.pulse : livePulse(g, now), g.base.pulse, 'pulse', g.rules.pulseSlack, !!state?.result);
      reading($('breath'), $('breathNote'), state?.result ? g.base.breath : g.pulseOnly || g.pause === 'breath' ? null : liveBreath(g, now), g.base.breath, g.pulseOnly && !state?.result ? 'breath off' : 'breath', g.rules.breathSlack, !!state?.result);
    },

    sound(g, now) {
      const pulse = livePulse(g, now), over = g.base.pulse && pulse ? pulse - g.base.pulse : 0;
      audio.room(g.stage, { hold: !!g.pause, asleep: g.wake < 0.14, kettle: g.kettle });
      if (!g.pause) audio.heartbeat(pulse, over);
    },
  };
  return view;
}

/** When the round is over the sensor is off, so the last picture shows the measured rest and says so. */
export const OVER = 'your rest tonight';
export function against(value, base, name, over = false) {
  if (over) return base === null ? `${name}: not measured` : `${name}, ${OVER}`;
  if (value === null) return `${name}: no reading`;
  if (base === null) return name;
  const d = Math.round(value - base);
  return d === 0 ? `${name}, same as rest` : `${name}, ${Math.abs(d)} ${d > 0 ? 'above' : 'below'} rest`;
}
function reading(num, note, value, base, name, slack, over = false) {
  put(num, value === null ? '\u2013' : String(Math.round(value)));
  put(note, name === 'breath off' ? 'breath not counted' : against(value, base, name, over));
  note.classList.toggle('up', value !== null && base !== null && value - base > slack);
}
export { chest };

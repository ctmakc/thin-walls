// Pure game rules: no DOM, no timers, no randomness. Tested in test/game.test.mjs.
// Every decision compares the player with the baseline measured on that same player.

export const RULES = {
  pulseFreshMs: 6000, breathFreshMs: 12000, traceFreshMs: 4000, breathWaitMs: 10000, breathWaitAgainMs: 4000,
  // SDK confidence runs 0-100. Early breathing rates arrive with confidence 0 and are ignored.
  minPulseConfidence: 25, minBreathConfidence: 10,
  baselineMs: 35000, baselineMaxMs: 50000,
  stairsQuietSec: 18, creakAt: 0.42, creakHoldSec: 3.5,
  boilerHoldSec: 9, boilerMinSec: 10, knockAt: 0.55,
  kitchenMatchSec: 16, kettleSec: 9,
  pulseSlack: 4, breathSlack: 2, matchThreshold: 0.45,
};

export const STAGES = ['baseline', 'stairs', 'boiler', 'kitchen'];

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function createGame(overrides) {
  return {
    rules: { ...RULES, ...overrides },
    stage: 'baseline', stageMs: 0, progress: 0, wake: 0, pause: null, pulseOnly: false,
    base: { pulse: null, breath: null }, samples: { pulse: [], breath: [] },
    pulse: null, breath: null, trace: [], validation: 0, noBreathMs: 0, alone: false, offline: false, backAt: 0, match: 0, matchSign: 1, holdSec: 0,
    creak: 'ahead', knocked: false, kettle: 0, together: false, told: 0, log: [], logMs: 0,
  };
}

/** Accepts one packet from the SDK. `now` is the local clock in ms. Nothing is ever filled in. */
export function ingest(g, packet, now) {
  const { pulse, breath, trace } = packet;
  if (pulse && pulse.value > 0 && pulse.confidence >= g.rules.minPulseConfidence) {
    g.pulse = { value: pulse.value, at: now };
    // Early unsettled readings would inflate the baseline, so only stable ones count towards it.
    if (g.stage === 'baseline' && !g.pause && pulse.stable !== false) g.samples.pulse.push(pulse.value);
  }
  if (breath && breath.value > 0 && breath.confidence >= g.rules.minBreathConfidence) {
    g.breath = { value: breath.value, at: now };
    if (g.stage === 'baseline' && !g.pause) g.samples.breath.push(breath.value);
  }
  if (trace?.length) {
    g.trace.push(...trace.map((p) => ({ t: p.t, v: p.v, at: now })));
    if (g.trace.length > 600) g.trace.splice(0, g.trace.length - 600);
  }
}

/** How far above the resting pulse still counts as calm, for the dial and the rules alike. */
export const calmLimit = (g) => g?.rules.pulseSlack ?? RULES.pulseSlack;

/** Where the player's own chest is right now, -1 to 1, scaled to their last 12 s. 0 without a trace. */
export function chest(g) {
  const last = g.trace.at(-1);
  if (!last) return 0;
  let lo = Infinity, hi = -Infinity;
  for (const p of g.trace) if (last.t - p.t <= 12e6) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); }
  return hi > lo ? (((last.v - lo) / (hi - lo)) * 2 - 1) * g.matchSign : 0;
}

/** The line dropped: the clock stops at once, and readings from before the break are not used after it. */
export function dropped(g) { g.offline = true; g.pulse = g.breath = null; }
export function rejoined(g, now) { if (g.offline) { g.offline = false; g.backAt = now; } }

const fresh = (reading, now, maxAge) => (reading && now - reading.at <= maxAge ? reading.value : null);
export const livePulse = (g, now) => fresh(g.pulse, now, g.rules.pulseFreshMs);
export const liveBreath = (g, now) => fresh(g.breath, now, g.rules.breathFreshMs);

// SDK validation codes. 7 = chest not visible, which only affects breathing. 11 = low frame rate: it flickers
// around 25 a second while graded readings keep coming, so the clock stops when the readings do.
const BLOCKING = new Set([1, 2, 3, 4, 5, 6, 12, 13, 14, 15, 16, 17]);

function pauseReason(g, now) {
  if (g.offline) return 'offline';
  if (BLOCKING.has(g.validation)) return 'validation';
  if (livePulse(g, now) === null) return 'pulse';
  const needsBreath = !g.pulseOnly && (g.stage === 'stairs' || g.stage === 'kitchen');
  if (needsBreath && g.base.breath !== null) {
    if (g.stage === 'stairs' && liveBreath(g, now) === null) return 'breath';
    const last = g.trace.at(-1);
    if (g.stage === 'kitchen' && (!last || now - last.at > g.rules.traceFreshMs)) return 'breath';
  }
  return null;
}

// Subtracts the least-squares line, so a slow lean towards the camera is not read as breathing.
function detrend(ts, vs) {
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const tm = mean(ts), vm = mean(vs);
  let tv = 0, tt = 0;
  ts.forEach((t, i) => { tv += (t - tm) * (vs[i] - vm); tt += (t - tm) ** 2; });
  const slope = tt > 0 ? tv / tt : 0;
  return vs.map((v, i) => v - vm - slope * (ts[i] - tm));
}

/** Where the house is in its own breath: -1 empty, +1 full. */
export const pacer = (tSec, perMinute) => -Math.cos((2 * Math.PI * tSec * perMinute) / 60);
export const houseRate = (g) => Math.min(14, Math.max(6, (g.base.breath ?? 14) - 3));

/**
 * How well the measured chest trace keeps the rhythm of the house over the last 10 s:
 * the strongest correlation, either sign, within 2 s of lag, after removing slow drift.
 * Either sign because the direction of the chest trace depends on the camera view.
 * Trace times are capture times in µs.
 */
export const breathMatch = (trace, perMinute) => Math.abs(breathFit(trace, perMinute));

/** The same with its sign, so the picture can move the way the player's chest does. */
export function breathFit(trace, perMinute) {
  const last = trace.at(-1);
  if (!last) return 0;
  const win = trace.filter((p) => last.t - p.t <= 10e6);
  if (win.length < 30 || last.t - win[0].t < 6e6) return 0;
  const flat = detrend(win.map((p) => p.t / 1e6), win.map((p) => p.v));
  let best = 0;
  for (let lag = 0; lag <= 2; lag += 0.25) {
    const ref = win.map((p) => pacer(p.t / 1e6 - lag, perMinute));
    const rMean = ref.reduce((s, v) => s + v, 0) / ref.length;
    let ab = 0, aa = 0, bb = 0;
    flat.forEach((a, i) => {
      const b = ref[i] - rMean;
      ab += a * b; aa += a * a; bb += b * b;
    });
    const r = aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
    if (Math.abs(r) > Math.abs(best)) best = r;
  }
  return best;
}

function enter(g, stage) {
  g.stage = stage; g.stageMs = 0; g.progress = 0; g.holdSec = 0; g.match = 0; g.together = false;
  // Breath gets a new chance in every room, if there is a measured rest to compare it with.
  g.noBreathMs = 0; g.pulseOnly = g.base.breath === null;
}

const clamp01 = (x) => Math.min(1, Math.max(0, x));

/** Advances the game by dtMs. Time stands still while the signal is missing. */
export function step(g, dtMs, now) {
  const events = [];
  if (g.stage === 'won' || g.stage === 'lost') return events;
  let reason = pauseReason(g, now);
  // A chest the SDK cannot read for ten seconds is left out of this room, and the player is told so.
  // If that has happened before, four seconds are enough to know.
  if (reason === 'breath' && (g.noBreathMs += dtMs) >= (g.alone ? g.rules.breathWaitAgainMs : g.rules.breathWaitMs)) { g.pulseOnly = g.alone = true; events.push('alone'); reason = pauseReason(g, now); }
  if (reason !== g.pause) events.push(reason ? 'pause' : 'resume');
  g.pause = reason;
  if (reason) return events;

  const dt = dtMs / 1000;
  g.stageMs += dtMs;
  const pulse = livePulse(g, now);
  const breath = liveBreath(g, now);
  const dPulse = g.base.pulse === null ? 0 : pulse - g.base.pulse;
  const dBreath = g.base.breath === null || breath === null || g.pulseOnly ? 0 : breath - g.base.breath;

  if (g.stage === 'baseline') {
    // Two breathing readings end it early; otherwise wait longer and take what there is.
    const need = g.samples.breath.length >= 2 ? g.rules.baselineMs : g.rules.baselineMaxMs;
    const haveBreath = g.samples.breath.length >= 1;
    g.progress = clamp01(g.stageMs / need);
    if (g.progress >= 1 && g.samples.pulse.length >= 5) {
      g.base.pulse = median(g.samples.pulse);
      g.base.breath = haveBreath ? median(g.samples.breath) : null;
      enter(g, 'stairs'); events.push('stairs');
    }
  } else if (g.stage === 'stairs') {
    const noise = Math.max(0, dPulse - g.rules.pulseSlack) / 6 + Math.max(0, dBreath - g.rules.breathSlack) / 4;
    g.calm = noise === 0;
    if (g.creak === 'on') {
      // The loose stair. You stand still until you have been calm for a few seconds in a row.
      if (noise === 0) g.holdSec += dt; else { g.holdSec = 0; g.wake += dt * 0.08 * Math.min(noise, 2); }
      if (g.holdSec >= g.rules.creakHoldSec) { g.creak = 'past'; events.push('settled'); }
    } else if (noise === 0) {
      g.progress += (dt / g.rules.stairsQuietSec) * (dBreath <= -2 ? 1.35 : 1);
      g.wake -= dt * 0.03;
    } else {
      g.progress += dt / (g.rules.stairsQuietSec * 3);
      g.wake += dt * 0.036 * Math.min(noise, 2);
    }
    if (g.creak === 'ahead' && g.progress >= g.rules.creakAt) {
      g.creak = 'on'; g.holdSec = 0; g.wake = Math.max(g.wake, 0.2); events.push('creak'); // the stair woke him a little, not you
    }
    if (g.progress >= 1) { enter(g, 'boiler'); events.push('boiler'); }
  } else if (g.stage === 'boiler') {
    if (dPulse <= g.rules.pulseSlack) g.holdSec += dt;
    else { g.holdSec = Math.max(0, g.holdSec - dt); g.wake += dt * 0.035 * Math.min(dPulse / g.rules.pulseSlack, 2); }
    g.progress = clamp01(g.holdSec / g.rules.boilerHoldSec);
    if (!g.knocked && g.progress >= g.rules.knockAt) { g.knocked = true; events.push('knock'); }
    if (g.progress >= 1 && g.stageMs >= g.rules.boilerMinSec * 1000) { enter(g, 'kitchen'); events.push('kitchen'); }
  } else if (g.stage === 'kitchen') {
    if (g.pulseOnly) g.together = dPulse <= g.rules.pulseSlack;
    else {
      const fit = breathFit(g.trace, houseRate(g));
      g.match = Math.abs(fit); g.matchSign = fit < 0 ? -1 : 1;
      g.together = g.match >= g.rules.matchThreshold;
    }
    // The kettle warms while you are out of step. Only once it sings does he start to mind.
    if (g.together) { g.progress += dt / g.rules.kitchenMatchSec; g.wake -= dt * 0.02; g.kettle -= dt * 0.2; }
    else { g.kettle += dt / g.rules.kettleSec; if (g.kettle >= 1) g.wake += dt * 0.022; }
    const was = g.kettle; g.kettle = clamp01(g.kettle);
    if (was >= 1 && !g.sang) { g.sang = true; events.push('kettle'); } else if (g.kettle < 0.5) g.sang = false;
    const told = g.progress >= 0.66 ? 2 : g.progress >= 0.33 ? 1 : 0;
    if (told > g.told) { g.told = told; events.push(told === 1 ? 'ear' : 'bread'); }
    if (g.progress >= 1) { g.progress = 1; g.stage = 'won'; events.push('won'); }
  }

  // The cloth of the round: what was really measured, four times a second. Nothing is logged in a pause.
  g.logMs += dtMs;
  if (g.logMs >= 250) { g.logMs = 0; const l = g.trace.at(-1); g.log.push({ stage: g.stage, v: l && now - l.at <= 1500 ? l.v : null, over: Math.round(dPulse), together: g.together }); }

  g.wake = clamp01(g.wake);
  if (g.wake >= 1) { g.stage = 'lost'; events.push('lost'); }
  return events;
}

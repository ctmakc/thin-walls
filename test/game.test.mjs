import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, ingest, step, pacer, houseRate, breathMatch, breathFit, chest, calmLimit, dropped, rejoined, RULES } from '../web/game.js';

// Test inputs are synthetic numbers for checking the rules. They are not measurements.
function run(g, seconds, feed, clock) {
  const events = [];
  for (let i = 0; i < seconds * 10; i++) {
    clock.now += 100;
    const packet = feed(clock.now);
    if (packet) ingest(g, packet, clock.now);
    events.push(...step(g, 100, clock.now));
  }
  return events;
}
const at = (pulse, breath) => (now) => ({
  pulse: { value: pulse, confidence: 90 },
  breath: breath && { value: breath, confidence: 90 },
  trace: [{ t: now * 1000, v: pacer(now / 1000, 11) }],
});
const baselined = (pulse = 70, breath = 14) => {
  const g = createGame(), clock = { now: 0 };
  run(g, 36, at(pulse, breath), clock);
  return { g, clock };
};

test('baseline is the player\'s own median', () => {
  const { g } = baselined(92, 18);
  assert.equal(g.stage, 'stairs');
  assert.deepEqual(g.base, { pulse: 92, breath: 18 });
  assert.equal(houseRate(g), 14);
});

test('losing the signal pauses the clock and invents nothing', () => {
  const { g, clock } = baselined();
  run(g, 3, at(70, 14), clock);
  run(g, RULES.pulseFreshMs / 1000 + 1, () => null, clock);
  const { progress, stageMs, wake } = g;
  run(g, 30, () => null, clock);
  assert.equal(g.pause, 'pulse');
  assert.deepEqual([g.progress, g.stageMs, g.wake], [progress, stageMs, wake]);
  run(g, 1, at(70, 14), clock);
  assert.equal(g.pause, null);
});

test('low confidence readings are ignored', () => {
  const g = createGame();
  ingest(g, { pulse: { value: 180, confidence: 5 } }, 1);
  assert.equal(g.pulse, null);
});

test('unsettled pulse readings stay out of the baseline', () => {
  const g = createGame();
  ingest(g, { pulse: { value: 95, confidence: 40, stable: false } }, 1);
  ingest(g, { pulse: { value: 72, confidence: 80, stable: true } }, 2);
  assert.deepEqual(g.samples.pulse, [72]);
});

test('a lost face pauses, a hidden chest alone does not', () => {
  const { g, clock } = baselined();
  g.validation = 1; run(g, 1, at(70, 14), clock); assert.equal(g.pause, 'validation');
  g.validation = 7; run(g, 1, at(70, 14), clock); assert.equal(g.pause, null);
});

test('running hot wakes the domovyk; the same numbers are calm for a faster baseline', () => {
  const slow = baselined(70, 14);
  run(slow.g, 60, at(95, 20), slow.clock);
  assert.equal(slow.g.stage, 'lost');
  const fast = baselined(95, 20);
  run(fast.g, 24, at(95, 20), fast.clock); // 18 s of stairs and 3.5 s on the loose one
  assert.equal(fast.g.stage, 'boiler');
  assert.equal(fast.g.wake, 0);
});

test('a calm player finishes the round', () => {
  const { g, clock } = baselined(70, 14);
  const events = run(g, 90, at(70, 11), clock);
  assert.equal(g.stage, 'won');
  assert.ok(events.includes('boiler') && events.includes('kitchen'));
});

test('breath match follows the house and rejects a flat or fast chest', () => {
  const series = (fn) => Array.from({ length: 300 }, (_, i) => ({ t: (i / 30) * 1e6, v: fn(i / 30) }));
  assert.ok(breathMatch(series((t) => pacer(t - 0.5, 11)), 11) > 0.9);
  assert.ok(breathMatch(series((t) => -pacer(t, 11)), 11) > 0.9);
  assert.ok(breathMatch(series((t) => pacer(t, 11) + t / 4), 11) > 0.9);
  assert.ok(breathMatch(series(() => 3), 11) < 0.01);
  assert.ok(breathMatch(series((t) => t), 11) < RULES.matchThreshold);
  assert.ok(breathMatch(series((t) => pacer(t, 24)), 11) < RULES.matchThreshold);
});

test('without a readable chest the round runs on pulse alone', () => {
  const g = createGame(), clock = { now: 0 };
  run(g, 51, at(70, null), clock);
  assert.equal(g.pulseOnly, true);
  run(g, 60, at(70, null), clock);
  assert.equal(g.stage, 'won');
});

test('the loose stair stops you until you have been calm for a few seconds', () => {
  const { g, clock } = baselined(70, 14);
  const events = run(g, 9, at(70, 14), clock);
  assert.ok(events.includes('creak'));
  assert.equal(g.creak, 'on');
  const { progress } = g;
  run(g, 6, at(84, 14), clock);
  assert.equal(g.creak, 'on');
  assert.equal(g.progress, progress);
  assert.ok(g.wake > 0.25);
  assert.ok(run(g, 5, at(70, 14), clock).includes('settled'));
  assert.ok(run(g, 14, at(70, 14), clock).includes('boiler'));
});

test('the boiler kicks once more on the way down and the needle has to stay in the green', () => {
  const { g, clock } = baselined(70, 14);
  run(g, 24, at(70, 14), clock);
  assert.equal(g.stage, 'boiler');
  run(g, 12, at(70 + calmLimit(g) + 3, 14), clock);
  assert.equal(g.stage, 'boiler');
  assert.equal(g.progress, 0);
  const events = run(g, 11, at(70, 14), clock);
  assert.equal(events.filter((e) => e === 'knock').length, 1);
  assert.ok(events.includes('kitchen'));
});

test('in the kitchen the kettle sings before he minds, and the round can still be lost there', () => {
  const { g, clock } = baselined(70, 14);
  while (g.stage !== 'kitchen') run(g, 1, at(70, 14), clock);
  const fast = (now) => ({ ...at(70, 14)(now), trace: [{ t: now * 1000, v: pacer(now / 1000, 26) }] });
  const wake = g.wake;
  assert.ok(!run(g, 6, fast, clock).includes('lost'));
  assert.ok(g.wake <= wake);
  assert.ok(run(g, 10, fast, clock).includes('kettle'));
  run(g, 60, fast, clock);
  assert.equal(g.stage, 'lost');
});

test('the cloth holds measured points only and stays put in a pause', () => {
  const { g, clock } = baselined(70, 14);
  assert.ok(g.log.length > 100 && g.log.every((p) => p.v === null || Number.isFinite(p.v)));
  g.validation = 1;
  const n = g.log.length;
  run(g, 5, at(70, 14), clock);
  assert.equal(g.log.length, n);
});

test('the chest is scaled to the player and follows the sign of the match', () => {
  const g = createGame();
  assert.equal(chest(g), 0);
  g.trace = [{ t: 0, v: 4, at: 0 }, { t: 1e6, v: 8, at: 0 }];
  assert.equal(chest(g), 1);
  g.matchSign = -1;
  assert.equal(chest(g), -1);
  const flipped = Array.from({ length: 300 }, (_, i) => ({ t: (i / 30) * 1e6, v: -pacer(i / 30, 11) }));
  assert.ok(breathFit(flipped, 11) < -0.9);
});

test('breath lost for ten seconds is left out of that room and comes back in the next', () => {
  const { g, clock } = baselined(70, 14);
  const events = run(g, RULES.breathFreshMs / 1000 + 9, at(70, null), clock);
  assert.equal(g.pause, 'breath');
  const { progress } = g;
  events.push(...run(g, 2, at(70, null), clock));
  assert.equal(events.filter((e) => e === 'alone').length, 1);
  assert.equal(g.pulseOnly, true);
  assert.ok(g.progress > progress);
  while (g.stage === 'stairs') run(g, 1, at(70, 14), clock);
  assert.equal(g.stage, 'boiler');
  assert.equal(g.pulseOnly, false);
});

test('the frame rate warning stops the clock only when the readings stop', () => {
  const { g, clock } = baselined();
  g.validation = 11;
  run(g, 3, at(70, 14), clock); assert.equal(g.pause, null);
  run(g, RULES.pulseFreshMs / 1000 + 1, () => null, clock); assert.equal(g.pause, 'pulse');
});

test('a dropped line stops the clock at once and old readings do not survive it', () => {
  const { g, clock } = baselined();
  run(g, 3, at(70, 14), clock);
  const { progress } = g;
  dropped(g); run(g, 2, () => null, clock);
  assert.equal(g.pause, 'offline'); assert.equal(g.progress, progress);
  rejoined(g, clock.now); run(g, 1, () => null, clock);
  assert.equal(g.pause, 'pulse'); assert.equal(g.progress, progress);
  run(g, 1, at(70, 14), clock); assert.equal(g.pause, null);
});

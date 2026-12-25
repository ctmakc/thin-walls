// The local game: camera -> server on this computer -> SmartSpectra -> readings.
import { createGame, ingest, step, livePulse, pacer, houseRate } from './game.js';
import { openSignal } from './signal.js';
import { createScreen } from './screen.js';
import { porch } from './porch.js';
import { END, ROOM } from './words.js';
import { towel } from './stitch.js';
import * as audio from './audio.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const SIM = params.has('sim');
if (SIM) { $('label').hidden = false; $('label').textContent = 'Simulated signals, not a measurement'; }
if (params.get('source') === 'clip') { $('label').hidden = false; $('label').textContent = 'Recorded clip as input, not a live player'; }

const screen = createScreen();
let game = null, signal = null, loop = 0, frame = 0, last = 0, ending = null, sim = null, hint = '', wake = null;
const street = porch(screen, 'art/');

function show(name) {
  for (const id of ['intro', 'live', 'done']) $(id).hidden = id !== name;
  document.body.classList.toggle('live', name === 'live');
  scrollTo(0, 0);
  if (name === 'intro') street.start(); else street.stop();
}

function onMessage(msg) {
  if (!game) return;
  if (msg.type === 'validation') { game.validation = msg.code; hint = msg.code ? msg.hint : ''; }
  if (msg.type === 'metrics') ingest(game, msg, performance.now());
  // A retryable error is left to the SDK: readings go stale and the game stops its own clock.
  if (msg.type === 'error') { if (msg.retryable) hint = msg.message; else finish('stopped', msg.message); }
}

async function begin() {
  audio.unlock();
  $('start').disabled = true;
  $('status').textContent = 'Opening the camera';
  try {
    await street.loaded;
    game = createGame(); hint = ''; ending = null; screen.reset();
    if (SIM) startSim(); else signal = await openSignal($('video'), onMessage);
  } catch (e) {
    game = null;
    $('start').disabled = false;
    $('status').textContent = e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in the address bar and press again.'
      : e.name === 'NotFoundError' ? 'No camera found on this computer.' : e.message;
    return;
  }
  if (!game) return;
  $('status').textContent = '';
  navigator.wakeLock?.request('screen').then((w) => { wake = w; }).catch(() => {});
  show('live');
  last = performance.now();
  loop = setInterval(tick, 100);
  draw();
}

function off() {
  clearInterval(loop);
  signal?.close(); signal = null; sim = null; window.onkeydown = null;
  wake?.release().catch(() => {}); wake = null;
  $('start').disabled = false;
}

function finish(result, text) {
  if (!game || ending) return;
  ending = result;
  off(); // the camera goes off the moment the round is decided
  if (result !== 'stopped') screen.cue(result);
  setTimeout(() => {
    cancelAnimationFrame(frame);
    const { log, base } = game;
    game = null;
    show('done');
    $('doneTitle').textContent = ROOM[result];
    $('doneText').textContent = [text ?? END[result][0], base.pulse ? `You rested at ${Math.round(base.pulse)} beats${base.breath ? ` and ${Math.round(base.breath)} breaths` : ''} a minute.` : '', 'The camera is off and nothing was saved.'].join(' ');
    const c = $('towel'), r = c.getBoundingClientRect(), k = Math.min(2, devicePixelRatio);
    c.width = r.width * k; c.height = r.height * k;
    towel(c.getContext('2d'), 0, 0, c.width, c.height, log);
  }, result === 'stopped' ? 0 : 5000);
}

function tick() {
  if (!game || ending) return;
  const now = performance.now(), dt = Math.min(250, now - last);
  last = now;
  if (SIM) { feedSim(now); if (dev.hold) return; }
  for (const name of step(game, dt, now)) {
    if (name === 'won' || name === 'lost') return finish(name);
    if (name !== 'pause' && name !== 'resume') screen.cue(name);
  }
  screen.sound(game, now);
}
function draw() {
  frame = requestAnimationFrame(draw);
  if (game) screen.draw(game, performance.now(), { hint, result: ending });
}

// Development aid, only with ?sim=1. Arrow keys move the invented values; the screen says so.
function startSim() {
  sim = { pulse: 72, breath: 14, lost: false, at: 0 };
  window.onkeydown = (e) => {
    if (e.key === 'ArrowUp') sim.pulse += 4;
    if (e.key === 'ArrowDown') sim.pulse -= 4;
    if (e.key === 'ArrowRight') sim.breath += 2;
    if (e.key === 'ArrowLeft') sim.breath -= 2;
    if (e.key === 'l') sim.lost = !sim.lost;
  };
}
function feedSim(now) {
  if (!sim || sim.lost || now - sim.at < 60) return;
  sim.at = now;
  const rate = game.stage === 'kitchen' && !sim.astray ? houseRate(game) : sim.breath;
  ingest(game, {
    pulse: { value: sim.pulse, confidence: 100 }, breath: { value: sim.breath, confidence: 100 },
    trace: [{ t: now * 1000, v: pacer(now / 1000, rate) }],
  }, now);
}
if (SIM) window.dev = { hold: false, get game() { return game; }, get sim() { return sim; }, screen, finish };

$('start').onclick = begin;
$('again').onclick = () => show('intro');
$('stop').onclick = () => finish('stopped');
addEventListener('pagehide', off);
document.addEventListener('visibilitychange', () => { if (!document.hidden) audio.wakeUp(); });

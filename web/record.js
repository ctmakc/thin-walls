// Recording mode: camera -> our server -> SmartSpectra, and the game, the player's face and the
// readings composed into one video that the page sends back. Needs server/public.mjs.
import { createGame, ingest, step, livePulse, liveBreath, dropped, rejoined } from './game.js';
import { createScreen, against } from './screen.js';
import { porch } from './porch.js';
import { HELD } from './words.js';
import { band, towel } from './stitch.js';
import * as audio from './audio.js';

const $ = (id) => document.getElementById(id);
const TEST = new URLSearchParams(location.search).has('test');

// A shorter round than the local game: rest plus three rooms fit in about 100 seconds.
const ROUND = { baselineMs: 32000, baselineMaxMs: 42000, stairsQuietSec: 14, creakHoldSec: 3, boilerHoldSec: 7, boilerMinSec: 8, kitchenMatchSec: 13, breathSlack: 3 };
const CAP_MS = 150_000, END_MS = 6500;

let lang = 'ru';
try { lang = localStorage.lang === 'en' ? 'en' : 'ru'; } catch { /* private mode */ }
const t = (ru, en) => (lang === 'ru' ? ru : en);
function speak() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-ru]')) el.innerHTML = el.dataset[lang];
  $('lang').textContent = lang === 'ru' ? 'English' : 'По-русски'; $('lang').lang = lang === 'ru' ? 'en' : 'ru';
}
speak();
$('lang').onclick = () => {
  lang = lang === 'ru' ? 'en' : 'ru';
  try { localStorage.lang = lang; } catch { /* private mode */ }
  speak(); tell();
};
let told = () => '';
/** The line above the button. Takes a function, so it follows the language switch. */
function tell(words = told) { told = words; $('status').textContent = words(); }

const screen = createScreen({ russian: () => lang === 'ru' });
const street = porch(screen, 'art/');
const video = $('video'), film = document.createElement('canvas'), ctx = film.getContext('2d', { alpha: false });
let game, ws, round = null, cam, wake, left = false, withdrawn = false, recorder, mime, chunks = [], started = 0, last = 0;
let drawn = 0, tickTimer, frame = 0, ending = null, endedAt = 0, hint = '', shape = 0, gap = 30, seen = 0, busy = 0, offline = false, simulated = false, safe = false, sent = 0;

// ---------- storage, so a finished video survives a dropped network or a reload ----------
const db = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('thinwalls', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('rec');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
async function store(op, key, value) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction('rec', op === 'get' ? 'readonly' : 'readwrite');
    const req = op === 'put' ? tx.objectStore('rec').put(value, key) : tx.objectStore('rec')[op](key);
    tx.oncomplete = () => { d.close(); resolve(req.result); };
    tx.onerror = () => { d.close(); reject(tx.error); };
  });
}

// ---------- start ----------
const CAMERA = {
  NotAllowedError: /android/i.test(navigator.userAgent)
    ? ['Камера не разрешена. Нажмите значок слева от адреса, «Разрешения», Камера, «Разрешить». Потом нажмите еще раз.', 'The camera is not allowed. Tap the icon left of the address, Permissions, Camera, Allow. Then press again.']
    : /iphone|ipad/i.test(navigator.userAgent)
      ? ['Камера не разрешена. Нажмите значок слева от адреса, «Настройки веб-сайта», Камера, «Разрешить». Потом нажмите еще раз.', 'The camera is not allowed. Tap the icon left of the address, Website Settings, Camera, Allow. Then press again.']
      : ['Камера не разрешена. Разрешите ее в значке слева от адреса страницы и нажмите еще раз.', 'The camera is not allowed. Allow it in the icon left of the page address, then press again.'],
  NotFoundError: ['Камера не найдена.', 'No camera found.'],
  NotReadableError: ['Камеру держит другая программа. Закройте ее и нажмите еще раз.', 'Another app is holding the camera. Close it and press again.'],
};
const trouble = (ru, en) => Object.assign(new Error(en), { both: [ru, en] });
async function begin() {
  $('start').disabled = true;
  tell(() => t('Включаю камеру', 'Turning on the camera'));
  audio.unlock(); // must happen inside the tap for iOS
  try {
    if (!window.MediaRecorder || !film.captureStream) throw trouble('Этот браузер не умеет записывать видео. Откройте ссылку в Safari или Chrome.', 'This browser cannot record video. Open the link in Safari or Chrome.');
    cam = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false,
    });
    video.srcObject = cam;
    await video.play();
    tell(() => t('Открываю дом', 'Opening the house'));
    await Promise.all([street.loaded, ...['900 40px Knife', '400 20px Sofia', '700 20px Sofia'].map((f) => document.fonts.load(f))]);
    game = createGame(ROUND);
    const tall = innerHeight > innerWidth;
    film.width = tall ? 720 : 1280;
    film.height = tall ? 1280 : 720;
    await connect();
  } catch (e) {
    cam?.getTracks().forEach((t) => t.stop());
    $('start').disabled = false;
    const both = CAMERA[e.name] ?? e.both ?? [e.message, e.message];
    tell(() => t(...both));
  }
}

function connect() {
  return new Promise((resolve, reject) => {
    ws = new WebSocket(new URL('signal', location.href.split('?')[0]).href.replace(/^http/, 'ws'));
    ws.onopen = () => ws.send(JSON.stringify({ type: 'start', round }));
    ws.onerror = () => reject(trouble('Нет связи с сервером. Проверьте интернет и нажмите еще раз.', 'No connection to the server. Check the internet and press again.'));
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'ready') { round = msg.round; simulated = !!msg.simulated; offline = false; hint = ''; if (!recorder) run(); else rejoined(game, performance.now()); resolve(); }
      else if (msg.type === 'refused') { if (recorder) finish('stopped'); else reject(trouble(msg.ru ?? msg.message, msg.message)); }
      else if (msg.type === 'limit') finish('dawn');
      else if (msg.type === 'validation') { game.validation = msg.code; hint = msg.code ? msg.hint : ''; }
      else if (msg.type === 'metrics') ingest(game, msg, performance.now());
      else if (msg.type === 'error' && msg.retryable) hint = msg.message;
    };
    ws.onclose = () => {
      reject(trouble('Сервер закрыл соединение. Нажмите еще раз.', 'The server closed the connection. Press again.'));
      if (recorder && !ending) { offline = true; dropped(game); setTimeout(() => { if (!ending) connect().catch(() => {}); }, 1500); }
    };
  });
}

const keepAwake = () => navigator.wakeLock?.request('screen').then((w) => { wake = w; }).catch(() => {});

function run() {
  street.stop();
  $('intro').hidden = true;
  $('live').hidden = false;
  document.body.classList.add('live');
  scrollTo(0, 0);
  if (TEST || simulated) { $('label').hidden = false; $('label').textContent = simulated ? 'Simulated signals' : 'Test with a recorded clip'; }
  keepAwake();
  started = last = performance.now();
  draw();

  const tracks = [...film.captureStream(30).getVideoTracks(), ...audio.stream().getAudioTracks()];
  mime = ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m));
  recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: mime, videoBitsPerSecond: 2_600_000 });
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = saveAndSend;
  recorder.start(1000);

  sendFrames();
  tickTimer = setInterval(tick, 100);
  watchPace();
}

// SmartSpectra needs 25 camera frames a second. The camera comes first: if this phone falls behind, the house is
// drawn softer and less often, 30 pictures a second down to 12, and comes back once the phone keeps up. A camera that is slow by itself (a dim room)
// is not a reason to spoil the picture, so we look for signs that the drawing is to blame.
let turns = 0, best = 0; // screen refreshes: how many now, and the most this phone has shown since the page opened
(function turn() { turns++; requestAnimationFrame(turn); })();
let lastTurns = 0;
setInterval(() => { if (!document.hidden) best = Math.max(best, turns - lastTurns); lastTurns = turns; }, 1000);
function watchPace() {
  let before = { sent, seen, busy, turns };
  const EVERY = 2;
  let good = 0, wait = 2, raised = false; // a second stumble after coming back doubles the wait, so it does not swing to and fro
  const id = setInterval(() => {
    if (ending) return clearInterval(id);
    const rate = (sent - before.sent) / EVERY, missed = (seen - before.seen) / EVERY - rate, load = (busy - before.busy) / EVERY, choppy = (turns - before.turns) / EVERY < best * 0.8;
    before = { sent, seen, busy, turns };
    if (offline || performance.now() - started < 3000) { good = 0; return; } // the start itself is always a stumble
    if (rate < 27 && (missed > 1 || load > 300 || choppy || !seen)) {
      screen.quality = Math.max(0.3, screen.quality * 0.7); gap = Math.min(82, gap * 1.3);
      if (raised) wait = Math.min(8, wait * 2);
      good = 0; raised = false;
    } else if (rate < 27 || missed > 1 || load > 400 || choppy) good = 0;
    else if (++good >= wait && (gap > 30 || screen.quality < 1)) {
      screen.quality = Math.min(1, screen.quality / 0.7); gap = Math.max(30, gap / 1.3);
      good = 0; raised = true;
    }
  }, EVERY * 1000);
}

// One JPEG per camera frame, long side 640. A hole in the capture times stops the SDK session, so a
// frame waits in the queue (a few seconds at most) instead of being thrown away at the first hiccup.
function sendFrames() {
  const c = document.createElement('canvas'), x = c.getContext('2d');
  const worker = window.OffscreenCanvas && window.createImageBitmap ? new Worker('encode.js') : null;
  let inFlight = 0;
  const post = (jpeg) => { // [float64 capture time in µs][JPEG]
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(jpeg);
  };
  if (worker) worker.onmessage = ({ data }) => { inFlight--; if (!data.failed) post(data.packet); };
  // Some WebKit builds stop announcing video frames for a live stream. A plain timer takes over then.
  let heard = 0;
  const onFrame = (_, meta) => { heard = performance.now(); seen = meta?.presentedFrames ?? 0; video.requestVideoFrameCallback(onFrame); one(); };
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
  const timer = setInterval(() => { if (ending || performance.now() - heard > 250) one(); }, 33);
  const one = () => {
    if (ending) { clearInterval(timer); worker?.terminate(); return; }
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw || ws.readyState !== WebSocket.OPEN || inFlight > 30 || ws.bufferedAmount > 5_000_000) return;
    // The frame size is fixed for the round. A turned phone is fitted inside it, so the SDK sees one steady format.
    if (!sent) { const k = Math.min(1, 640 / Math.max(vw, vh)); c.width = Math.round(vw * k); c.height = Math.round(vh * k); }
    const k = Math.min(c.width / vw, c.height / vh), w = vw * k, h = vh * k;
    if (w < c.width - 2 || h < c.height - 2) x.clearRect(0, 0, c.width, c.height);
    x.drawImage(video, (c.width - w) / 2, (c.height - h) / 2, w, h);
    const ts = performance.now() * 1000;
    inFlight++; sent++;
    if (worker) createImageBitmap(c).then((bitmap) => worker.postMessage({ bitmap, ts }, [bitmap]), () => inFlight--);
    else c.toBlob((jpeg) => { inFlight--; if (jpeg) post(new Blob([new Float64Array([ts]), jpeg])); }, 'image/jpeg', 0.85);
  };
}

// ---------- game ----------
function tick() {
  const now = performance.now(), dt = Math.min(250, now - last);
  last = now;
  if (ending) return;
  for (const name of step(game, dt, now)) {
    if (name === 'won' || name === 'lost') return finish(name);
    if (name !== 'pause' && name !== 'resume') screen.cue(name);
  }
  screen.sound(game, now);
  if (now - started > CAP_MS) finish('dawn');
}

function draw() {
  frame = requestAnimationFrame(draw);
  if (withdrawn) return;
  const now = performance.now();
  // A held house hardly moves, and the sensor is waiting for camera frames: draw it 12 times a second.
  if (now - drawn < ($('held').hidden ? gap : Math.max(gap, 82))) return;
  drawn = now;
  const state = { hint, offline, result: ending };
  screen.draw(game, now, state);
  compose(now, state);
  busy += performance.now() - now;
}

// ---------- the picture that gets recorded ----------
const INK = '#0b1a18', CHALK = '#e9e5d2', ASH = '#9fb1a6';
function text(s, x, y, size, color = CHALK, face = 'Sofia', weight = 400) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${face}`;
  ctx.fillText(s, x, y);
}
function wrap(s, x, y, width, size, color, weight = 700) {
  ctx.font = `${weight} ${size}px Sofia`;
  let row = '';
  for (const word of s.split(' ')) {
    if (row && ctx.measureText(`${row} ${word}`).width > width) { text(row, x, y, size, color, 'Sofia', weight); row = word; y += size * 1.22; }
    else row = row ? `${row} ${word}` : word;
  }
  text(row, x, y, size, color, 'Sofia', weight);
  return y;
}
function cover(src, sw, sh, x, y, w, h, { mirror = false, top = 0.5 } = {}) {
  if (!sw || !sh) return;
  const k = Math.max(w / sw, h / sh), cw = w / k, ch = h / k;
  ctx.save();
  if (mirror) { ctx.translate(2 * x + w, 0); ctx.scale(-1, 1); }
  ctx.drawImage(src, (sw - cw) / 2, (sh - ch) * top, cw, ch, x, y, w, h);
  ctx.restore();
}
function number(x, y, name, value, base, slack) {
  text(value === null ? '\u2013' : String(Math.round(value)), x, y, 74, CHALK, 'Knife', 900);
  const over = value !== null && base !== null && value - base > slack;
  wrap(against(value, base, name, !!ending), x + 96, y - 30, film.width - x - 96 - 20, 26, over ? '#ff8a6e' : ASH, 400);
}

function compose(now, state) {
  const tall = film.height > film.width, W = film.width, H = film.height;
  // An upright film follows the shape of the scene on this phone, so as little as possible is cut off.
  if (tall && !shape) shape = Math.round(Math.max(752, Math.min(800, 720 * screen.canvas.height / screen.canvas.width)));
  const box = tall
    ? { scene: [0, 0, 720, shape], cloth: [0, shape, 720, 92], say: [28, shape + 138, 664, 33], face: [0, shape + 212, 336, 1068 - shape], read: [364, shape + 284, 94], foot: [364, 1236] }
    : { scene: [0, 0, 880, 560], cloth: [0, 560, 880, 80], say: [28, 678, 820, 28], face: [880, 0, 400, 400], read: [908, 486, 104], foot: [908, 672] };
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = INK; ctx.fillRect(0, 0, W, H);
  const words = screen.words(game, now, state), [sx, sy, sw, sh] = box.scene;
  cover(screen.canvas, screen.canvas.width, screen.canvas.height, sx, sy, sw, sh, { top: 0.2 });
  const big = game.stage === 'baseline' && !ending;
  ctx.lineJoin = 'round'; ctx.lineWidth = 14; ctx.strokeStyle = INK; // ink around the letters, they often stand on a lit wall
  ctx.font = `900 ${big ? 108 : 62}px Knife`; ctx.strokeText(words.room, 28, big ? 112 : 78);
  text(words.room, 28, big ? 112 : 78, big ? 108 : 62, CHALK, 'Knife', 900);
  if (words.held) {
    ctx.fillStyle = INK; ctx.fillRect(sx, sy + sh - 168, sw, 168);
    wrap(words.en, 28, sy + sh - 118, sw - 56, 32, '#f0b53c');
    text(HELD[1], 28, sy + sh - 26, 24, ASH);
  }
  const [cx, cy, cw, ch] = box.cloth, late = ending ? (now - endedAt) / 1000 : 0;
  if (ending && ending !== 'stopped' && late > 1.2) { // the towel of the round comes down over the last picture
    const full = 250, hgt = ch + (full - ch) * (1 - (1 - Math.min(1, (late - 1.2) / 0.8)) ** 3);
    towel(ctx, cx, cy + ch - hgt, cw, hgt, game.log);
  } else band(ctx, cx, cy, cw, ch, game, { clock: ending ? 0 : now });
  wrap(words.held ? HELD[0] : words.en, box.say[0], box.say[1], box.say[2], box.say[3], CHALK);
  cover(video, video.videoWidth, video.videoHeight, ...box.face, { mirror: true, top: 0.35 });
  const [rx, ry, gap] = box.read;
  number(rx, ry, 'pulse', ending ? game.base.pulse : livePulse(game, now), game.base.pulse, game.rules.pulseSlack);
  if (game.pulseOnly && !(ending && game.base.breath !== null)) wrap(game.base.breath === null ? 'Breath not counted this round' : 'Breath not counted in this room', rx, ry + gap - 24, 320, 24, ASH, 400);
  else number(rx, ry + gap, 'breath', ending ? game.base.breath : game.pause === 'breath' ? null : liveBreath(game, now), game.base.breath, game.rules.breathSlack);
  const secs = Math.floor((now - started) / 1000);
  text(`Read live by Presage SmartSpectra`, ...box.foot, 21, ASH);
  text(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} into the round`, box.foot[0], box.foot[1] + 27, 21, ASH);
  if (TEST || simulated) {
    ctx.fillStyle = '#e2432f'; const y = tall ? H - 28 : sy + sh - 28; ctx.fillRect(0, y, sw, 28);
    text(simulated ? 'SIMULATED signals. Not a measurement, not for the entry.' : 'TEST with a recorded clip as camera. Not a player, not for the entry.', 16, y + 21, 18, '#16100c', 'Sofia', 700);
  }
}

// ---------- end, keep, send ----------
function finish(result) {
  if (ending || !recorder) return;
  ending = result;
  endedAt = performance.now();
  clearInterval(tickTimer);
  if (result !== 'stopped') screen.cue(result);
  audio.room('', { hold: true });
  $('stop').hidden = true;
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
  setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, result === 'stopped' ? 300 : END_MS);
}

async function saveAndSend() {
  cancelAnimationFrame(frame);
  cam.getTracks().forEach((t) => t.stop());
  ws.onclose = null;
  ws.close();
  wake?.release().catch(() => {});
  document.body.classList.remove('live');
  if (!withdrawn) showCloth();
  if (withdrawn) {
    chunks = [];
    done(t('Ролик не отправлен', 'Nothing was sent'), t('Вы остановили раунд. Камера выключена, запись удалена.', 'You stopped the round. The camera is off and the recording is deleted.'));
    $('bar').hidden = true;
    return offerAgain();
  }
  const blob = new Blob(chunks, { type: mime });
  const item = { round, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm', test: TEST || simulated, data: await blob.arrayBuffer(), type: mime, ask: left };
  try { await store('put', 'last', item); } catch (e) { console.warn('could not keep a local copy', e); }
  if (left) ask(item); else send(item);
}

function done(title, words) {
  $('intro').hidden = true; $('live').hidden = true; $('done').hidden = false;
  document.body.classList.remove('live');
  // With no cloth to show, the last page keeps the street.
  if ($('towel').hidden) { if ($('porch').parentNode !== $('done')) { $('done').prepend($('porch')); $('done').classList.add('view'); street.start(); } }
  else { street.stop(); $('done').classList.remove('view'); $('porch').hidden = true; }
  $('doneTitle').textContent = title;
  $('doneText').textContent = words;
}
function showCloth() {
  if (!game || game.log.length < 40) return;
  $('towel').hidden = $('towelNote').hidden = false;
  done(t('Отправляю ролик', 'Sending the video'), '');
  const c = $('towel'), r = c.getBoundingClientRect(), k = Math.min(2, devicePixelRatio);
  c.width = r.width * k; c.height = r.height * k;
  towel(c.getContext('2d'), 0, 0, c.width, c.height, game.log);
}
/** The player left the page mid-round, so nothing goes out until they say so. */
function ask(item) {
  done(t('Раунд прервался', 'The round broke off'), t('Вы ушли со страницы, и раунд закончился. Запись лежит только в этом браузере. Отправить ее нам?', 'You left the page and the round ended. The recording is only in this browser. Send it to us?'));
  $('bar').hidden = true;
  offerCopy(item);
  $('sendKept').hidden = $('dropKept').hidden = false;
  $('sendKept').onclick = () => { $('sendKept').hidden = $('dropKept').hidden = true; $('bar').hidden = false; const agreed = { ...item, ask: false }; store('put', 'last', agreed).catch(() => {}); send(agreed); };
  $('dropKept').onclick = async () => {
    await store('delete', 'last').catch(() => {});
    $('sendKept').hidden = $('dropKept').hidden = $('copy').hidden = true;
    done(t('Запись удалена', 'Recording deleted'), t('Нам ничего не ушло.', 'Nothing reached us.'));
    offerAgain();
  };
}
function offerCopy(item) {
  const copy = $('copy');
  copy.href = URL.createObjectURL(new Blob([item.data], { type: item.type }));
  copy.download = `thin-walls.${item.ext}`;
  copy.hidden = false;
}
async function offerAgain() {
  // No answer is not a "no": without the button a blink of the network would leave the player with nowhere to go.
  const rounds = await fetch('status', { signal: AbortSignal.timeout?.(4000) }).then((r) => r.json()).then((s) => s.left).catch(() => null);
  $('again').hidden = rounds === 0;
  if (rounds === 0) $('doneText').textContent += ` ${t('Попытки по этой ссылке закончились.', 'No rounds left on this link.')}`;
}

const pause = (ms) => new Promise((r) => { const t = setTimeout(r, ms); addEventListener('online', () => { clearTimeout(t); r(); }, { once: true }); });
async function retry(url, options) {
  for (let wait = 1000; ; wait = Math.min(wait * 2, 15000)) {
    try {
      const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 60000);
      const res = await fetch(url, { ...options, signal: abort.signal }).finally(() => clearTimeout(timer));
      if (res.status < 500) return res;
    } catch { /* offline or timed out: try again */ }
    $('doneText').textContent = t('Нет связи. Пробую снова, отправленное не потеряется. Не закрывайте страницу.', 'No connection. Trying again, what was sent is not lost. Keep this page open.');
    await pause(wait);
  }
}

async function send(item) {
  done(t('Отправляю ролик', 'Sending the video'), t('Не закрывайте страницу.', 'Keep this page open.'));
  const PART = 1024 * 1024, total = item.data.byteLength, parts = Math.ceil(total / PART);
  offerCopy(item);
  for (let attempt = 0; attempt < 3; attempt++) {
    // Pieces that already arrived are not sent twice, also after a reload.
    const have = new Set(await retry(`upload/${item.round}/have`, { method: 'GET' }).then((r) => (r.ok ? r.json() : { parts: [] })).then((r) => r.parts ?? []).catch(() => []));
    for (let n = 0; n < parts; n++) {
      if (!have.has(n)) {
        const res = await retry(`upload/${item.round}/${n}`, { method: 'PUT', body: item.data.slice(n * PART, (n + 1) * PART) });
        if (!res.ok) break;
      }
      $('bar').value = (n + 1) / (parts + 1);
      $('doneText').textContent = t(`Отправлено ${n + 1} из ${parts}. Не закрывайте страницу.`, `Sent ${n + 1} of ${parts}. Keep this page open.`);
    }
    const res = await retry(`upload/${item.round}/done`, { method: 'POST', body: JSON.stringify({ parts, bytes: total, ext: item.ext, test: item.test }) });
    if (res.ok && (await res.json().catch(() => ({}))).saved) {
      $('bar').hidden = true;
      const mb = (total / 1048576).toFixed(1);
      safe = true;
      done(t('Ролик у нас', 'We have the video'), t(`Получили ${mb} МБ. Камера выключена, страницу можно закрыть. Спасибо.`, `${mb} MB received. The camera is off and you can close the page. Thank you.`));
      store('delete', 'last').catch(() => {});
      return offerAgain();
    }
  }
  done(t('Не удалось отправить', 'It did not go through'), t('Сохраните копию и перешлите нам. Когда откроете страницу снова, отправка повторится.', 'Save a copy and pass it to us. Open this page again and it will retry.'));
}

$('start').onclick = begin;
$('start').disabled = false; // disabled in the HTML: a tap before this script had loaded was lost without a word
$('again').onclick = () => location.reload();
// Stopping by hand is a withdrawal: the camera goes off and nothing is sent.
$('stop').onclick = () => { withdrawn = true; finish('stopped'); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (recorder && !ending) { left = true; finish('stopped'); } }
  else audio.wakeUp();
});
addEventListener('beforeunload', (e) => { if (recorder && !withdrawn && !safe) e.preventDefault(); });

(async () => {
  try {
    const kept = await store('get', 'last');
    if (kept) return kept.ask ? ask(kept) : send(kept);
  } catch { /* no local storage: nothing kept */ }
  try {
    const { left: rounds } = await (await fetch('status')).json();
    if (!rounds) { $('start').disabled = true; tell(() => t('Попытки по этой ссылке закончились.', 'No rounds left on this link.')); }
  } catch { tell(() => t('Нет связи с сервером. Проверьте интернет.', 'No connection to the server. Check the internet.')); }
})();

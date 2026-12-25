// Recording mode: one secret HTTPS link for an invited player. TLS is terminated in front of this
// process (we use a Cloudflare tunnel); it listens on 127.0.0.1 only.
// Camera frames arrive as JPEG, are decoded in memory and handed to SmartSpectra, then dropped.
// The one thing written to disk is the finished round video that the player agreed to send.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { readFile, writeFile, rm, readdir, rename, open } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import jpeg from '@julusian/jpeg-turbo';
import { frameQueue } from './frames.mjs';
import { serve, SHARED } from './files.mjs';

// SIMULATED_SDK=1 swaps in invented readings for testing. The page then says SIMULATED everywhere.
const SIMULATED = process.env.SIMULATED_SDK === '1';
const sdkPkg = (await import(SIMULATED ? '../test/fake-sdk.mjs' : '@smartspectra/node-sdk')).default;
const { SmartSpectraSDK, PixelFormat, FrameTransform, MetricType, decodeMetrics } = sdkPkg;
const env = process.env;
const PORT = Number(env.PORT || 4850);
const KEY = env.SMARTSPECTRA_API_KEY;
const SECRET = env.LINK_SECRET || '';
const ORIGIN = env.PUBLIC_ORIGIN || `http://127.0.0.1:${PORT}`;
const DATA = env.DATA_DIR || './recordings';
const MAX_SESSIONS = Number(env.MAX_SESSIONS || 6);
const MAX_SESSION_MS = 160_000;
const MAX_BYTES = 150 * 1024 * 1024;
const PART_BYTES = 1024 * 1024;
const FRESH_MB = Number(env.FRESH_MB || 400);
if (!KEY || SECRET.length < 24) throw new Error('Set SMARTSPECTRA_API_KEY and a LINK_SECRET of 24+ characters.');
process.umask(0o077);
mkdirSync(DATA, { recursive: true, mode: 0o700 });

const root = fileURLToPath(new URL('..', import.meta.url));
const BASE = `/r/${SECRET}/`;
const stateFile = path.join(DATA, 'state.json');
let state;
try { state = JSON.parse(readFileSync(stateFile)); } catch (e) {
  if (e.code !== 'ENOENT') throw e; // a damaged counter must not silently reset the limit
  state = { used: 0, rounds: {} };
}
const save = () => { writeFileSync(`${stateFile}.tmp`, JSON.stringify(state)); renameSync(`${stateFile}.tmp`, stateFile); };

const FILES = ['record.html', 'record.js', 'encode.js', ...SHARED];
// The commit is written into version.txt at deploy time, so a live page can be matched to it.
let version = 'dev';
try { version = readFileSync(path.join(root, 'version.txt'), 'utf8').trim(); } catch { /* not deployed */ }
const HEADERS = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' ${ORIGIN.replace(/^http/, 'ws')}; frame-ancestors 'none'`,
};
const reply = (res, code, body = '', type = 'text/plain', more = {}) => res.writeHead(code, { ...HEADERS, 'content-type': type, ...more }).end(body);
const json = (res, code, obj) => reply(res, code, JSON.stringify(obj), 'application/json');

async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// PUT upload/<round>/<part>  then  POST upload/<round>/done {parts, bytes, ext, test}
async function upload(req, res, id, step) {
  const round = state.rounds[id];
  if (!round) return json(res, 404, { error: 'unknown round' });
  if (round.file) return json(res, 200, { saved: true, bytes: round.bytes });
  if (req.method === 'GET' && step === 'have') { // after a break the page sends only what is missing
    const mine = (await readdir(DATA)).filter((f) => f.startsWith(`${id}.part`) && !f.endsWith('.tmp'));
    return json(res, 200, { parts: mine.map((f) => Number(f.split('.part')[1])) });
  }
  const partFile = (n) => path.join(DATA, `${id}.part${n}`);
  if (req.method === 'PUT' && /^\d{1,3}$/.test(step) && Number(step) < MAX_BYTES / PART_BYTES) {
    const piece = await body(req, PART_BYTES), part = partFile(Number(step));
    await writeFile(`${part}.tmp`, piece, { mode: 0o600 });
    await rename(`${part}.tmp`, part); // a part is either whole or absent
    return json(res, 200, { part: Number(step) });
  }
  if (req.method === 'POST' && step === 'done') {
    const { parts, bytes, ext, test } = JSON.parse(await body(req, 2048));
    if (!Number.isInteger(parts) || parts < 1 || bytes > MAX_BYTES || !['mp4', 'webm'].includes(ext)) return json(res, 400, { error: 'bad request' });
    const name = `${test ? 'TEST-' : ''}${new Date().toISOString().replace(/[:.]/g, '-')}-${id.slice(0, 8)}.${ext}`;
    const tmp = path.join(DATA, `${id}.tmp`);
    const out = await open(tmp, 'w', 0o600);
    let total = 0;
    try {
      for (let n = 0; n < parts; n++) {
        const piece = await readFile(partFile(n));
        total += piece.length;
        if (total > MAX_BYTES) break;
        await out.write(piece);
      }
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    } finally {
      await out.close();
    }
    if (total !== bytes) return json(res, 409, { error: 'incomplete' });
    await rename(tmp, path.join(DATA, name));
    for (const f of await readdir(DATA)) if (f.startsWith(`${id}.part`)) await rm(path.join(DATA, f));
    Object.assign(round, { file: name, bytes: total });
    save();
    console.log(`Saved ${name}, ${total} bytes.`);
    return json(res, 200, { saved: true, bytes: total });
  }
  return json(res, 405, { error: 'not allowed' });
}

let lastRequest = Date.now();
const server = http.createServer(async (req, res) => {
  lastRequest = Date.now();
  try {
    const url = new URL(req.url, 'http://x').pathname;
    if (!url.startsWith(BASE)) return reply(res, 404, 'not found');
    const rest = url.slice(BASE.length);
    const up = rest.match(/^upload\/([a-f0-9]{32})\/(\d+|done|have)$/);
    if (up) return await upload(req, res, up[1], up[2]);
    if (req.method !== 'GET') return reply(res, 405);
    if (rest === 'status') return json(res, 200, { left: Math.max(0, MAX_SESSIONS - state.used), version });
    const file = await serve(rest || 'record.html', FILES);
    if (!file) return reply(res, 404, 'not found');
    return reply(res, 200, file.body, file.type, file.still ? { 'cache-control': 'private, max-age=3600' } : {});
  } catch (e) {
    console.error('request failed:', e.message);
    if (!res.headersSent) json(res, 500, { error: 'server error' });
  }
});

let active = null;
const wss = new WebSocketServer({
  noServer: true, maxPayload: 600 * 1024,
});
server.on('upgrade', (req, socket, head) => {
  if (req.url !== `${BASE}signal` || req.headers.origin !== ORIGIN) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
});

wss.on('connection', (ws) => {
  let sdk = null, queue = null, round = null, timer = null, idle = null;
  let lastTs = 0, firstTs = 0, frames = 0, restarts = 0, maxGap = 0, decodeMs = 0;
  const send = (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));

  const stop = async () => {
    const s = sdk, q = queue;
    sdk = null; queue = null;
    clearTimeout(timer); clearTimeout(idle);
    if (active === ws) active = null;
    if (!s) return;
    if (frames > 1) console.log(`SDK session ended: ${frames} frames, ${((frames - 1) / ((lastTs - firstTs) / 1e6)).toFixed(1)} per second, longest gap ${Math.round(maxGap / 1000)} ms, decode ${(decodeMs / frames).toFixed(1)} ms.`);
    frames = 0; maxGap = 0; lastTs = 0; decodeMs = 0;
    try { await q?.close(); await s.stopAsync(); await s.destroy(); } catch (e) { console.error('stop failed:', e.message); }
  };
  // Credits are spent while a session is open, so a silent or endless one is cut off.
  const watchIdle = () => { clearTimeout(idle); idle = setTimeout(() => { stop(); ws.close(); }, 15_000); };

  const start = () => {
    if (sdk) return;
    if (active && active !== ws) return send({ type: 'refused', message: 'Another round is running. Try again in two minutes.', ru: 'Сейчас идет другой раунд. Попробуйте через две минуты.' });
    try {
      sdk = new SmartSpectraSDK({
        apiKey: KEY,
        requestedMetrics: [MetricType.CHEST_BREATHING, MetricType.BREATHING_RATE, MetricType.PULSE_RATE],
        enableTelemetry: false,
      });
      sdk.on('validationStatus', (code, _ts, hint) => send({ type: 'validation', code, hint }));
      sdk.on('error', (code, message, retryable) => {
        console.error(`SmartSpectra error ${code}${retryable ? ' (retryable)' : ''}: ${message}`);
        send({ type: 'error', code, message, retryable });
      });
      sdk.on('metrics', (buf) => {
        const m = decodeMetrics(buf);
        const reading = (r) => r && { value: r.value, confidence: r.confidence, stable: r.stable };
        send({
          type: 'metrics',
          pulse: reading(m.cardio?.pulseRate?.at(-1)),
          breath: reading(m.breathing?.rate?.at(-1)),
          trace: (m.breathing?.upperTrace ?? []).map((p) => ({ t: Number(p.timestamp), v: p.value })),
        });
      });
      sdk.useCustomInput(FrameTransform.kNone);
      sdk.start();
      queue = frameQueue(sdk, read, { onSent: sent, onFail: failed });
      active = ws;
      clearTimeout(timer);
      timer = setTimeout(() => { send({ type: 'limit' }); stop(); }, MAX_SESSION_MS);
      watchIdle();
      send({ type: 'ready', round: round.id, simulated: SIMULATED });
    } catch (e) {
      sdk = null;
      console.error('start failed:', e.message);
      send({ type: 'refused', message: 'The sensing service did not start. Try again later.', ru: 'Сервис пульса не запустился. Попробуйте позже.' });
    }
  };

  // Decoded on this thread on purpose: the SDK keeps Node's thread pool busy, so async decoders starve.
  const read = (data) => {
    const ts = Math.round(data.readDoubleLE(0));
    if (ts <= lastTs) return null;
    const began = performance.now();
    const { data: rgb, width, height } = jpeg.decompressSync(data.subarray(8), { format: jpeg.FORMAT_RGB });
    decodeMs += performance.now() - began;
    if (width > 1280 || height > 1280) return null;
    return { data: rgb, width, height, stride: width * 3, format: PixelFormat.kRGB, ts };
  };

  const sent = ({ ts }) => {
    if (frames) maxGap = Math.max(maxGap, ts - lastTs);
    lastTs = ts;
    if (!frames++) firstTs = ts;
    // Timing only, no readings: shows whether the server keeps up with the camera.
    if (frames % 150 === 0) console.log(`${frames} frames, ${((frames - 1) / ((ts - firstTs) / 1e6)).toFixed(1)}/s, decode ${(decodeMs / frames).toFixed(1)} ms.`);
  };

  const failed = (e) => {
    console.error('sendFrame failed:', e.message);
    const retry = restarts++ < 4;
    if (!retry) send({ type: 'refused', message: 'The sensing session stopped. The connection is too slow for 25 frames a second.' });
    stop().then(() => { if (retry && ws.readyState === ws.OPEN) start(); });
  };

  ws.on('message', (data, isBinary) => {
    if (!isBinary) {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg.type === 'stop') stop();
      if (msg.type !== 'start' || sdk) return;
      // Coming back after a dropped connection keeps the same round and does not use another slot.
      const known = state.rounds[msg.round];
      if (known && known.joins < 3 && !known.file) { known.joins++; round = { id: msg.round }; }
      else {
        if (active) return send({ type: 'refused', message: 'Another round is running. Try again in two minutes.', ru: 'Сейчас идет другой раунд. Попробуйте через две минуты.' });
        if (state.used >= MAX_SESSIONS) return send({ type: 'refused', message: 'This link has no rounds left.', ru: 'Попытки по этой ссылке закончились.' });
        const id = randomBytes(16).toString('hex');
        state.used++;
        state.rounds[id] = { joins: 0, at: new Date().toISOString() };
        round = { id };
      }
      save();
      return start();
    }
    if (!sdk || data.length < 100) return;
    watchIdle();
    queue.push(data);
  });
  ws.on('close', stop);
});

server.listen(PORT, '127.0.0.1', () => console.log(`Recording mode on 127.0.0.1:${PORT}, rounds left: ${Math.max(0, MAX_SESSIONS - state.used)}`));
// The SDK keeps memory after a session ends; a dozen sessions in one process reached the 2 GB limit
// and the kernel killed it mid-round. So between rounds a grown process steps aside for a fresh one.
// State is on disk, and exit code 75 makes the service manager start it again.
setInterval(() => {
  const mb = Math.round(process.memoryUsage.rss() / 1048576);
  if (active || wss.clients.size || Date.now() - lastRequest < 20_000 || mb < FRESH_MB) return;
  console.log(`Idle at ${mb} MB, restarting fresh.`);
  process.exit(75);
}, 5_000).unref();
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));

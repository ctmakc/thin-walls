// Local bridge: serves the game on 127.0.0.1 and runs SmartSpectra on the frames the page sends.
// Frames live in memory only long enough to be handed to the SDK. Nothing is written to disk or logged.
import http from 'node:http';
import { WebSocketServer } from 'ws';
import sdkPkg from '@smartspectra/node-sdk';
import { frameQueue } from './frames.mjs';
import { serve, SHARED } from './files.mjs';

const { SmartSpectraSDK, PixelFormat, FrameTransform, MetricType, decodeMetrics } = sdkPkg;
const PORT = Number(process.env.PORT || 4848);
const KEY = process.env.SMARTSPECTRA_API_KEY;
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const FILES = ['index.html', 'app.js', 'signal.js', ...SHARED];

const server = http.createServer(async (req, res) => {
  if (!HOSTS.has(req.headers.host)) return res.writeHead(403).end();
  const url = new URL(req.url, 'http://x').pathname;
  try {
    const file = await serve(url === '/' ? 'index.html' : url.slice(1), FILES);
    if (!file) return res.writeHead(404).end('not found');
    res.writeHead(200, {
      'content-type': file.type,
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*",
    }).end(file.body);
  } catch (e) {
    console.error('request failed:', e.message);
    res.writeHead(500).end();
  }
});

let active = null; // one player, one SDK session at a time
const wss = new WebSocketServer({
  server, path: '/signal', maxPayload: 8 * 1024 * 1024,
  verifyClient: ({ origin, req }) => ORIGINS.has(origin) && HOSTS.has(req.headers.host),
});

wss.on('connection', (ws) => {
  let sdk = null;
  let queue = null;
  let lastTs = 0;
  let frames = 0, firstTs = 0, restarts = 0;
  const send = (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));

  const stop = async () => {
    const s = sdk, q = queue;
    sdk = null;
    queue = null;
    if (frames > 30) console.log(`Session ended: ${frames} frames, ${(frames / ((lastTs - firstTs) / 1e6)).toFixed(1)} per second.`);
    frames = 0;
    if (active === ws) active = null;
    if (!s) return;
    try { await q?.close(); await s.stopAsync(); await s.destroy(); } catch (e) { console.error('stop failed:', e.message); }
  };

  const start = () => {
    if (sdk) return;
    if (!KEY) return send({ type: 'error', message: 'No API key. Put SMARTSPECTRA_API_KEY in .env and restart.' });
    if (active) return send({ type: 'error', message: 'A round is already running in another tab.' });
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
      queue = frameQueue(sdk, read, { onSent: ({ ts }) => { if (!frames++) firstTs = ts; }, onFail: failed });
      active = ws;
      lastTs = 0;
      send({ type: 'ready' });
    } catch (e) {
      sdk = null;
      send({ type: 'error', message: `SmartSpectra did not start: ${e.message}` });
    }
  };

  // [float64 capture time in µs][uint16 width][uint16 height][RGBA pixels]
  const read = (data) => {
    const ts = Math.round(data.readDoubleLE(0));
    const width = data.readUInt16LE(8);
    const height = data.readUInt16LE(10);
    if (data.length - 12 !== width * height * 4 || ts <= lastTs) return null;
    lastTs = ts;
    return { data: data.subarray(12), width, height, stride: width * 4, format: PixelFormat.kRGBA, ts };
  };

  // The SDK refuses frames after it has failed (a long stretch under 25 fps does this).
  // Open a fresh session; the game stays paused until readings come back.
  const failed = (e) => {
    console.error('sendFrame failed:', e.message);
    const retry = restarts++ < 3;
    if (!retry) send({ type: 'error', message: `SmartSpectra stopped: ${e.message}` });
    stop().then(() => { if (retry && ws.readyState === ws.OPEN) start(); });
  };

  ws.on('message', (data, isBinary) => {
    if (!isBinary) {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg.type === 'start') start();
      if (msg.type === 'stop') stop();
      return;
    }
    if (sdk && data.length >= 12) queue.push(data);
  });
  ws.on('close', stop);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Thin Walls is at http://127.0.0.1:${PORT}  (Ctrl+C to quit)`);
  if (!KEY) console.log('Warning: SMARTSPECTRA_API_KEY is not set.');
});

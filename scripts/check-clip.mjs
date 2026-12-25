// Feeds a RECORDED video file (not a camera) through SmartSpectra and prints what the SDK returns.
// Usage: node --env-file=.env scripts/check-clip.mjs clips/face.mp4 [seconds]
// Needs ffmpeg/ffprobe on PATH. Spends credits: 1 credit = 30 s of measurement.
import { spawn, execFileSync } from 'node:child_process';
import sdkPkg from '@smartspectra/node-sdk';

const { SmartSpectraSDK, PixelFormat, FrameTransform, breathingMetrics, cardioMetrics, faceMetrics, decodeMetrics } = sdkPkg;
const [file, seconds = '60'] = process.argv.slice(2);
if (!file) throw new Error('pass a video file');
if (!process.env.SMARTSPECTRA_API_KEY) throw new Error('SMARTSPECTRA_API_KEY missing');

const [width, height] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
  'stream=width,height', '-of', 'csv=p=0', file]).toString().trim().split(',').map(Number);
const frameBytes = width * height * 3;

const sdk = new SmartSpectraSDK({
  apiKey: process.env.SMARTSPECTRA_API_KEY,
  requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics],
  enableTelemetry: false,
});
const seen = { pulse: 0, breathing: 0, trace: 0, packets: 0 };
let t0 = 0, lastHint = '';
const at = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
sdk.on('validationStatus', (code, _ts, hint) => {
  if (`${code}${hint}` !== lastHint) console.log(at(), 'validation', code, hint);
  lastHint = `${code}${hint}`;
});
sdk.on('error', (code, message) => console.log(at(), 'error', code, message));
sdk.on('metrics', (buf) => {
  const m = decodeMetrics(buf);
  seen.packets++;
  const p = m.cardio?.pulseRate?.at(-1);
  const b = m.breathing?.rate?.at(-1);
  const tr = m.breathing?.upperTrace ?? [];
  if (tr.length && !seen.trace) console.log(at(), 'first chest trace points', tr.length, 'trace time', Number(tr[0].timestamp), 'capture clock now', Number(process.hrtime.bigint() / 1000n));
  seen.trace += tr.length;
  if (p) { seen.pulse++; console.log(at(), 'recorded clip: pulse', p.value.toFixed(1), 'conf', p.confidence.toFixed(2), 'stable', p.stable); }
  if (b) { seen.breathing++; console.log(at(), 'recorded clip: breathing', b.value.toFixed(1), 'conf', b.confidence.toFixed(2), 'stable', b.stable); }
});

sdk.useCustomInput(FrameTransform.kNone);
sdk.start();
t0 = Date.now();
const ff = spawn('ffmpeg', ['-v', 'error', '-re', '-i', file, '-t', seconds, '-vf', 'fps=30', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
let pending = Buffer.alloc(0);
ff.stdout.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= frameBytes) {
    sdk.sendFrame(pending.subarray(0, frameBytes), width, height, width * 3, PixelFormat.kRGB,
      Number(process.hrtime.bigint() / 1000n));
    pending = pending.subarray(frameBytes);
  }
});
ff.on('close', async () => {
  await new Promise((r) => setTimeout(r, 3000));
  console.log('SUMMARY (recorded clip, not a live player):', JSON.stringify(seen));
  await sdk.stopAsync();
  await sdk.destroy();
  process.exit(0);
});

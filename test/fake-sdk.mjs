// Stand-in for SmartSpectra, for testing the page without spending credits. It invents numbers, so a
// server that loads it says so to the page, and the page prints SIMULATED on the screen and the video.
// Use: SIMULATED_SDK=1 SIM_SCENE=calm|nervous|lost|pulse|fidget|chest
const SCENE = process.env.SIM_SCENE || 'calm';
const T0 = {
  // seconds since the first frame -> what the "player" does
  calm: (t) => ({ pulse: 72 + 1.4 * Math.sin(t / 5) + (t > 60 && t < 66 ? 7 : 0), breath: t < 45 ? 14 : 11 }),
  nervous: (t) => ({ pulse: t < 36 ? 70 : 70 + Math.min(24, (t - 36) * 2), breath: t < 36 ? 14 : 22 }),
  lost: (t) => ({ pulse: t > 44 && t < 58 ? null : 72, breath: t > 75 && t < 92 ? null : t < 45 ? 14 : 11, code: t > 47 && t < 56 ? 1 : 0 }),
  pulse: (t) => ({ pulse: 72, breath: null }),
  fidget: (t) => ({ pulse: 72 + (t > 42 && t < 50 ? 9 : t > 58 && t < 68 ? 12 : 0), breath: t < 80 ? 14 : 17 }),
  chest: (t) => ({ pulse: 72, breath: t < 38 ? 14 : null, code: t > 40 && Math.floor(t / 3) % 2 ? 11 : 0 }),
}[SCENE];

class SmartSpectraSDK {
  constructor() { this.on_ = {}; this.trace = []; this.n = 0; this.code = 0; this.rateAt = 0; }
  on(name, f) { this.on_[name] = f; }
  useCustomInput() {}
  start() {}
  async stopAsync() {}
  async destroy() {}
  takeFrame({ ts }) {
    this.t0 ??= ts;
    const t = (ts - this.t0) / 1e6, now = T0(t);
    const code = now.code ?? 0;
    if (code !== this.code) { this.code = code; this.on_.validationStatus?.(code, ts, code === 11 ? 'Use a camera mode that provides at least 25 frames per second.' : code ? 'No face in the picture.' : ''); }
    if (now.breath !== null) this.trace.push({ timestamp: ts, value: -Math.cos((2 * Math.PI * (ts / 1e6) * now.breath) / 60) * 0.4 + 0.02 * Math.sin(t * 9) });
    if (++this.n % 6 || t < 4) return;
    const second = Math.floor(t) !== this.rateAt; // rates once a second, the trace several times
    this.rateAt = Math.floor(t);
    this.on_.metrics?.({
      cardio: { pulseRate: second && now.pulse !== null ? [{ value: now.pulse, confidence: 80, stable: true }] : [] },
      breathing: { rate: second && t > 14 && now.breath !== null ? [{ value: now.breath, confidence: 60, stable: true }] : [], upperTrace: this.trace.splice(0) },
    });
  }
}
export default { SmartSpectraSDK, PixelFormat: { kRGB: 0, kRGBA: 1 }, FrameTransform: { kNone: 0 }, MetricType: {}, decodeMetrics: (m) => m };

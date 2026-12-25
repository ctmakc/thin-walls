// The first page: the same street the round starts on, drawn live while the rest of the pictures load.
export function porch(screen, base) {
  const canvas = document.getElementById('porch'), status = document.getElementById('status');
  if (!screen) {
    status.textContent = 'WebGL is off in this browser, so the house cannot be drawn. Try Safari or Chrome with it on.';
    document.getElementById('start').disabled = true;
    return { start() {}, stop() {}, loaded: Promise.reject(new Error('no WebGL')).catch(() => {}) };
  }
  const ctx = canvas.getContext('2d', { alpha: false });
  let frame = 0, at = 0;
  const draw = (now) => {
    frame = requestAnimationFrame(draw);
    if (now - at < 45) return;
    at = now;
    const r = canvas.getBoundingClientRect(), k = Math.min(devicePixelRatio || 1, 2, Math.sqrt(1_100_000 / (r.width * r.height || 1)));
    const w = Math.round(r.width * k), h = Math.round(r.height * k);
    if (w < 8 || h < 8 || r.bottom < 0) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    screen.scene.draw(ctx, null, now, { attract: true });
  };
  const loaded = screen.scene.load(base);
  loaded.catch(() => { status.textContent = 'Some pictures did not load. Check the connection and reload the page.'; });
  const self = { start() { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); }, stop() { cancelAnimationFrame(frame); }, loaded };
  self.start();
  return self;
}

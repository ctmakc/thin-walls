// Browser side of the signal path: camera -> local server -> SmartSpectra -> readings.
const WIDTH = 640, HEIGHT = 480, FRAME_BYTES = 12 + WIDTH * HEIGHT * 4;

export async function openSignal(video, onMessage) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: WIDTH }, height: { ideal: HEIGHT }, frameRate: { ideal: 30 }, facingMode: 'user' },
    audio: false,
  });
  video.srcObject = stream;
  let ws, frame = 0;
  const close = () => {
    if (frame) video.cancelVideoFrameCallback(frame);
    if (ws) { ws.onclose = null; ws.close(); }
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  try {
    await video.play();
    ws = new WebSocket(`ws://${location.host}/signal`);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('The local server is not answering. Start it with: npm start'));
    });
  } catch (e) {
    close();
    throw e;
  }
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH; canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const out = new Uint8Array(FRAME_BYTES);
  const head = new DataView(out.buffer);
  head.setUint16(8, WIDTH, true);
  head.setUint16(10, HEIGHT, true);
  // One send per camera frame. A timer would drift against the camera and lose frames,
  // and SmartSpectra stops a session that stays under about 25 frames a second.
  const pump = () => {
    frame = video.requestVideoFrameCallback(pump);
    // Drop rather than queue if the server falls behind.
    if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > FRAME_BYTES * 4) return;
    ctx.drawImage(video, 0, 0, WIDTH, HEIGHT);
    head.setFloat64(0, performance.now() * 1000, true);
    out.set(ctx.getImageData(0, 0, WIDTH, HEIGHT).data, 12);
    ws.send(out);
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'ready' && !frame) frame = video.requestVideoFrameCallback(pump);
    onMessage(msg);
  };
  ws.onclose = () => onMessage({ type: 'error', message: 'Lost the local server. Restart it and reload.' });
  ws.send(JSON.stringify({ type: 'start' }));
  return { close };
}

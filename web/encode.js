// Turns camera frames into JPEG off the main thread, so drawing and recording do not delay them.
let canvas, ctx, chain = Promise.resolve();
onmessage = ({ data: { bitmap, ts } }) => {
  chain = chain.then(async () => {
    if (!canvas || canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
      canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      ctx = canvas.getContext('2d');
    }
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
    const packet = new Uint8Array(8 + jpeg.size); // [float64 capture time in µs][JPEG]
    new DataView(packet.buffer).setFloat64(0, ts, true);
    packet.set(new Uint8Array(await jpeg.arrayBuffer()), 8);
    postMessage({ packet: packet.buffer }, [packet.buffer]);
  }).catch(() => postMessage({ failed: true }));
};

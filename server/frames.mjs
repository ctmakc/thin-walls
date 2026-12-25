// Hands frames to SmartSpectra without blocking Node's main thread.
//
// sdk.sendFrame() in @smartspectra/node-sdk 3.5.0 is a synchronous native call, while the SDK's own
// threads deliver callbacks through the main thread. When the two meet, the process can deadlock
// (we hit this on a 6-core Linux server after about 300 frames). Calling the same C function
// asynchronously keeps the main thread free. One call runs at a time, so frames stay in order.
import { createRequire } from 'node:module';
import path from 'node:path';
import koffi from 'koffi';

let nativeSend;
function load() {
  const require = createRequire(import.meta.url);
  const sdkDir = path.dirname(require.resolve('@smartspectra/node-sdk'));
  require(path.join(sdkDir, 'ffi.js')); // declares the C types used below
  const { loadNativeLibrary } = require(path.join(sdkDir, 'resolve-native.js'));
  const lib = loadNativeLibrary(koffi); // the SDK's own C library, already in this process
  return lib.func(
    'int smartspectra_session_send_frame(smartspectra_session_t *sess, const uint8_t *data, size_t data_len, ' +
    'int width, int height, int stride_bytes, int pixel_format, int64_t timestamp_us, _Out_ smartspectra_error_t *out_err)');
}

/**
 * A short queue in front of one SDK session. `read(item)` turns a queued item into
 * {data, width, height, stride, format, ts}. `onFail` runs once if the SDK refuses a frame.
 */
export function frameQueue(sdk, read, { onSent, onFail, limit = 300 }) {
  const items = [];
  let running = null, closed = false;

  const pump = async () => {
    while (items.length && !closed) {
      try {
        const f = read(items.shift());
        if (f && sdk.takeFrame) { sdk.takeFrame(f); onSent?.(f); continue; } // test/fake-sdk.mjs
        const sess = sdk._session?._sess; // private to the SDK wrapper, checked here
        if (!f) continue;
        if (!sess) throw new Error('the SDK session is not running');
        nativeSend ??= load();
        const err = {};
        const rc = await new Promise((resolve, reject) => {
          nativeSend.async(sess, f.data, f.data.byteLength, f.width, f.height, f.stride, f.format,
            BigInt(Math.trunc(f.ts)), err, (e, code) => (e ? reject(e) : resolve(code)));
        });
        if (rc !== 0) throw new Error(err.message || `send_frame returned ${rc}`);
        onSent?.(f);
      } catch (e) {
        closed = true;
        items.length = 0;
        onFail(e);
      }
    }
  };

  return {
    push(item) {
      if (closed) return;
      if (items.length >= limit) items.shift();
      items.push(item);
      running ||= pump().finally(() => { running = null; });
    },
    /** Resolves when no native call is in flight. Wait for it before stopping the SDK. */
    async close() {
      closed = true;
      items.length = 0;
      await running;
    },
  };
}

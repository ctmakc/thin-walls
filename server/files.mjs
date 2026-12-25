// What the two servers may hand out, in one place.
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp' };
const sofia = '@fontsource/sofia-sans/files/sofia-sans-';
const FONTS = {
  'fonts/display.woff2': '@fontsource/londrina-solid/files/londrina-solid-latin-900-normal.woff2',
  'fonts/body.woff2': `${sofia}latin-400-normal.woff2`,
  'fonts/body-cyr.woff2': `${sofia}cyrillic-400-normal.woff2`,
  'fonts/body-bold.woff2': `${sofia}latin-700-normal.woff2`,
  'fonts/body-bold-cyr.woff2': `${sofia}cyrillic-700-normal.woff2`,
};
export const SHARED = ['play.css', 'game.js', 'scene.js', 'press.js', 'stitch.js', 'words.js', 'screen.js', 'porch.js', 'audio.js', 'favicon.svg'];

/** {body, type, still} for a known name, null for anything else. `still` files may be cached for an hour. */
export async function serve(name, allowed) {
  const art = /^art\/[a-z0-9-]+\.[ct]\.webp$/.test(name);
  if (!FONTS[name] && !art && !allowed.includes(name)) return null;
  const file = FONTS[name] ? path.join(root, 'node_modules', FONTS[name]) : path.join(root, 'web', name);
  try { return { body: await readFile(file), type: TYPES[path.extname(file)], still: art || !!FONTS[name] }; }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

// The press: draws every picture of the game as a two-block linocut, live.
// A drawing carries two grey planes, "tone" and "gouge" (see tools/cut.py). A spot shows its colour
// only where tone * light beats the gouge pattern, so the lantern itself carves the room out of
// solid black ink. Coordinates are drawing units: every room is 1248 x 832.
export const ROOM_W = 1248, ROOM_H = 832;
const LIGHTS = 6;

const VERT = `
attribute vec2 at; varying vec2 uv; varying vec2 world;
uniform vec4 uBox; uniform vec4 uView; uniform float uFlip; uniform float uLean;
void main() {
  uv = vec2(mix(at.x, 1.0 - at.x, uFlip), at.y);
  world = uBox.xy + at * uBox.zw;
  world.x += (1.0 - at.y) * uLean;
  vec2 p = (world - uView.xy) * uView.zw;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
}`;
const FRAG = `
precision highp float;
varying vec2 uv; varying vec2 world;
uniform sampler2D uT, uC, uS;
uniform float uPlanes, uHalf, uSoft, uSwell, uGain, uFade, uShadeA, uShadeP, uFlat;
uniform vec3 uKey, uAmb, uLc[${LIGHTS}];
uniform vec4 uL[${LIGHTS}], uShade;
void main() {
  vec2 p = uv;
  if (uPlanes < 2.5) {                                   // walls breathe, figures do not
    vec2 c = p - vec2(0.5, 0.52);
    p -= c * uSwell * (0.7 + 0.5 * sin(p.x * 11.0) * sin(p.y * 5.0));
    p = clamp(p, 0.002, 0.998);
  }
  float y = clamp(p.y, uHalf, 1.0 - uHalf) / uPlanes, k = 1.0 / uPlanes;
  float tone = texture2D(uT, vec2(p.x, y)).r;
  float gouge = texture2D(uT, vec2(p.x, y + k)).r;
  float shape = uPlanes > 2.5 ? texture2D(uT, vec2(p.x, y + 2.0 * k)).r : 1.0;
  float body = smoothstep(0.10, 0.22, shape);
  if (body < 0.01) discard;
  vec3 light = uAmb;
  for (int i = 0; i < ${LIGHTS}; i++) {
    float d = length((world - uL[i].xy) * vec2(1.0, uL[i].w)) / uL[i].z;
    light += uLc[i] * pow(max(0.0, 1.0 - d), 1.5);
  }
  if (uShadeA > 0.0) {                                   // his shadow on the wall
    vec2 q = (world - uShade.xy) / uShade.zw;
    if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0)
      light *= 1.0 - uShadeA * smoothstep(0.35, 0.65, texture2D(uS, vec2(q.x, (2.0 + clamp(q.y, 0.004, 0.996)) / 3.0)).r);
  }
  float lum = max(light.r, max(light.g, light.b));
  float cut = smoothstep(-uSoft, uSoft, tone * lum * uGain - (0.10 + 0.80 * gouge));
  cut *= smoothstep(0.50, 0.66, shape);                  // a black contour around figures
  vec3 ink = texture2D(uC, p + vec2(0.0016, -0.0012)).rgb;   // second block, a hair out of register
  ink *= mix(vec3(1.0), light / (lum + 0.001), 0.5) * (0.52 + 0.48 * min(lum, 1.0));
  gl_FragColor = vec4(mix(uKey, ink, cut), 1.0) * body * uFade;
}`;

export function createPress(canvas) {
  const options = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' };
  const gl = canvas.getContext('webgl', options) || canvas.getContext('experimental-webgl', options);
  if (!gl) return null;
  const images = {}, tex = {};
  let prog, loc;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const texture = (img) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const setup = () => {
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, 'at');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    loc = new Proxy({}, { get: (o, n) => (n in o ? o[n] : (o[n] = gl.getUniformLocation(prog, n))) });
    gl.uniform1i(loc.uT, 0); gl.uniform1i(loc.uC, 1); gl.uniform1i(loc.uS, 2);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const n in images) tex[n] = { t: texture(images[n].t), c: texture(images[n].c) };
  };
  setup();
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', setup);

  const fetchImage = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`picture ${src} did not load`));
    img.src = src;
  });

  return {
    /** figures have three planes, rooms two */
    async load(name, base, planes) {
      let pair;
      for (let i = 0; ; i++) { // phones on weak networks drop requests: try each picture a few times
        try { pair = await Promise.all([fetchImage(`${base}${name}.t.webp${i ? `?${i}` : ''}`), fetchImage(`${base}${name}.c.webp${i ? `?${i}` : ''}`)]); break; }
        catch (e) { if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 700 * (i + 1))); }
      }
      images[name] = { t: pair[0], c: pair[1], planes, w: pair[0].naturalWidth, h: pair[0].naturalHeight / planes };
      if (!gl.isContextLost()) tex[name] = { t: texture(pair[0]), c: texture(pair[1]) };
    },
    ratio: (name) => (images[name] ? images[name].h / images[name].w : 1),
    /** view {x, y, z}: centre in drawing units, z pixels per unit */
    print({ view, key, ambient, lights, items, swell = 0, shade }) {
      if (gl.isContextLost()) return;
      const W = canvas.width, H = canvas.height;
      gl.viewport(0, 0, W, H);
      gl.clearColor(...key, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform4f(loc.uView, view.x, view.y, (2 * view.z) / W, (2 * view.z) / H);
      gl.uniform3f(loc.uKey, ...key);
      gl.uniform3f(loc.uAmb, ...ambient);
      gl.uniform1f(loc.uSwell, swell);
      gl.uniform1f(loc.uSoft, 0.07);
      const pos = new Float32Array(LIGHTS * 4).fill(1), col = new Float32Array(LIGHTS * 3);
      lights.slice(0, LIGHTS).forEach((l, i) => { pos.set([l.x, l.y, l.r, l.flat ?? 1], i * 4); col.set(l.c, i * 3); });
      gl.uniform4fv(gl.getUniformLocation(prog, 'uL[0]'), pos);
      gl.uniform3fv(gl.getUniformLocation(prog, 'uLc[0]'), col);
      for (const it of items) {
        const im = images[it.name], t = tex[it.name];
        if (!im || !t) continue;
        const h = it.h ?? ROOM_H, w = it.w ?? h / (im.h / im.w);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.t);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, t.c);
        const casts = shade && it.wall && tex[shade.name];
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, casts ? tex[shade.name].t : t.t);
        gl.uniform1f(loc.uShadeA, casts ? shade.a : 0);
        if (casts) gl.uniform4f(loc.uShade, shade.x, shade.y, shade.w, shade.h);
        gl.uniform4f(loc.uBox, it.x, it.y, w, h);
        gl.uniform1f(loc.uFlip, it.flip ? 1 : 0);
        gl.uniform1f(loc.uLean, it.lean ?? 0);
        gl.uniform1f(loc.uPlanes, im.planes);
        gl.uniform1f(loc.uHalf, 1.5 / im.h);
        gl.uniform1f(loc.uGain, it.gain ?? 1.3);
        gl.uniform1f(loc.uFade, it.fade ?? 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    },
  };
}

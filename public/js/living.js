// Brings a still cover to life. The picture gets a rough sense of depth, then a slow camera drifts past it: what
// is near moves more than what is behind, the background breathes a little, and soft light passes over.
// One WebGL canvas draws every cover, because browsers only allow a few of them. Without WebGL the picture stays still.
import { html, useEffect, useRef, useState } from './html.js';

const SIDE = 512, MAP = 64, calm = matchMedia('(prefers-reduced-motion: reduce)');
const VERTEX = 'attribute vec2 a; varying vec2 v; void main() { v = vec2(a.x * .5 + .5, .5 - a.y * .5); gl_Position = vec4(a, 0., 1.); }';
const PIXEL = `precision highp float;
varying vec2 v; uniform sampler2D pic, deep; uniform float t;
float orb(vec2 p, vec2 at, float r) { return smoothstep(r, r * .15, distance(p, at)); }
void main() {
  float T = t * .57;
  vec2 cam = vec2(sin(T), .6 * sin(T * .73 + 1.1)), uv = (v - .5) * .9 + .5, p = uv;
  float d = texture2D(deep, p).r;
  for (int i = 0; i < 4; i++) { p = uv + cam * .046 * (d - .5); d = texture2D(deep, p).r; }
  float behind = 1. - smoothstep(.25, .75, d);
  p += vec2(sin(p.y * 6.5 + T * 1.7) + .6 * sin(p.x * 4. - T * 1.1), cos(p.x * 5.5 - T * 1.4) + .6 * sin(p.y * 4.5 + T)) * .0042 * (.25 + behind);
  vec3 c = texture2D(pic, p).rgb;
  float sweep = fract(t / 12.) * 2.6 - .8, s = dot(v, vec2(.8, .5)) + .04 * sin(v.y * 5. + T), light = exp(-pow((s - sweep) / .17, 2.));
  c += (1. - c) * light * .15 * (.45 + .55 * d);
  float lift = fract(t / 17.), fade = sin(lift * 3.1416), other = fract(t / 17. + .5), fade2 = sin(other * 3.1416);
  float glow = orb(v, vec2(.2 + .06 * sin(T), 1.05 - lift * 1.1), .15) * fade + orb(v, vec2(.82 + .05 * cos(T * .8), 1.05 - other * 1.1), .2) * fade2;
  c += (1. - c) * glow * .13 * behind;
  c *= .97 + .05 * sin(T * .9 + v.x * 2.);
  gl_FragColor = vec4(c, 1.);
}`;

let engine; // undefined until first needed, null when this browser can't
function start() {
  if (engine !== undefined) return engine;
  const canvas = Object.assign(document.createElement('canvas'), { width: SIDE, height: SIDE }), gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power', preserveDrawingBuffer: true });
  if (!gl) return (engine = null);
  const program = gl.createProgram();
  for (const [type, code] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, PIXEL]]) { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(program, s); }
  gl.bindAttribLocation(program, 0, 'a'); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return (engine = null);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(gl.getUniformLocation(program, 'deep'), 1);
  const time = gl.getUniformLocation(program, 't');
  canvas.addEventListener('webglcontextlost', () => { engine = null; for (const x of shown) x.lost(); shown.clear(); });
  const texture = (src) => {
    const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
    for (const [k, x] of [['MIN_FILTER', 'LINEAR'], ['MAG_FILTER', 'LINEAR'], ['WRAP_S', 'CLAMP_TO_EDGE'], ['WRAP_T', 'CLAMP_TO_EDGE']]) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${k}`], gl[x]);
    return t;
  };
  return (engine = {
    load: (square) => ({ pic: texture(square), deep: texture(depthOf(square)) }),
    free: (x) => { gl.deleteTexture(x.pic); gl.deleteTexture(x.deep); },
    draw(x, t, side) {
      if (canvas.width !== side) { canvas.width = canvas.height = side; gl.viewport(0, 0, side, side); }
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, x.deep); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, x.pic);
      gl.uniform1f(time, t); gl.drawArrays(gl.TRIANGLES, 0, 3);
      return canvas;
    },
  });
}

// A guess at what is near: things that stand out from the colours around the edge, the middle, and the lower part.
function depthOf(square) {
  const c = Object.assign(document.createElement('canvas'), { width: MAP, height: MAP }), g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high'; g.drawImage(square, 0, 0, MAP, MAP);
  const pic = g.getImageData(0, 0, MAP, MAP), px = pic.data, rim = [];
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) if (y < 5 || x < 4 || x > MAP - 5) rim.push((y * MAP + x) * 4);
  const mean = [0, 1, 2].map((k) => rim.reduce((n, i) => n + px[i + k], 0) / rim.length), spread = rim.reduce((n, i) => n + Math.hypot(px[i] - mean[0], px[i + 1] - mean[1], px[i + 2] - mean[2]), 0) / rim.length;
  let map = new Float32Array(MAP * MAP);
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    const i = (y * MAP + x) * 4, far = Math.hypot(px[i] - mean[0], px[i + 1] - mean[1], px[i + 2] - mean[2]), u = x / MAP - 0.5, w = y / MAP - 0.55;
    map[y * MAP + x] = 0.42 * Math.min(1, far / (spread * 2 + 40)) + 0.43 * Math.exp(-(u * u + w * w) / 0.09) + 0.15 * (y / MAP);
  }
  // Blurred well, so nothing in the picture tears when it moves.
  for (let turn = 0; turn < 6; turn++) {
    const next = new Float32Array(MAP * MAP), across = turn % 2;
    for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) { let sum = 0; for (let k = -4; k <= 4; k++) { const a = across ? Math.min(MAP - 1, Math.max(0, x + k)) : x, b = across ? y : Math.min(MAP - 1, Math.max(0, y + k)); sum += map[b * MAP + a]; } next[y * MAP + x] = sum / 9; }
    map = next;
  }
  const low = map.reduce((a, b) => Math.min(a, b)), high = map.reduce((a, b) => Math.max(a, b));
  map.forEach((n, i) => { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = ((n - low) / (high - low || 1)) * 255; px[i * 4 + 3] = 255; });
  g.putImageData(pic, 0, 0);
  return c;
}

const shown = new Set();
let going = 0, last = 0;
function tick(now) {
  going = shown.size && engine && !document.hidden ? requestAnimationFrame(tick) : 0;
  if (now - last < 30) return; // slow movement needs no more than about thirty pictures a second
  last = now;
  for (const x of shown) x.draw(now / 1000);
}
const wake = () => { if (!going && shown.size && engine && !document.hidden) going = requestAnimationFrame(tick); };
document.addEventListener('visibilitychange', wake);

async function squareOf(src) {
  let img;
  if (src.startsWith('data:')) { img = new Image(); img.src = src; await img.decode(); } else { const r = await fetch(src, { cache: 'no-store' }); if (!r.ok) throw new Error('no picture'); img = await createImageBitmap(await r.blob()); }
  const c = Object.assign(document.createElement('canvas'), { width: 720, height: 720 }), g = c.getContext('2d'), side = Math.min(img.width, img.height);
  g.imageSmoothingQuality = 'high'; g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 720, 720);
  return c;
}

export function Living({ src, id = '' }) {
  const ref = useRef(), [on, set] = useState(false);
  useEffect(() => {
    if (calm.matches) return;
    const el = ref.current, late = ([...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 400) / 10;
    let gone = false, made = null, seen = false;
    const me = { lost: () => set(false), draw(t) { const s = Math.min(SIDE, Math.max(64, Math.round(el.clientWidth * Math.min(2, devicePixelRatio || 1) / 32) * 32)); if (el.width !== s) el.width = el.height = s; el.getContext('2d').drawImage(engine.draw(made, t + late, s), 0, 0); } };
    const eye = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen && made && engine) { shown.add(me); wake(); } else shown.delete(me); }, { rootMargin: '60px' });
    squareOf(src).then((c) => { if (gone || !start()) return; made = engine.load(c); me.draw(performance.now() / 1000); set(true); if (seen) { shown.add(me); wake(); } }).catch(() => {}); // the still picture is already there
    eye.observe(el);
    return () => { gone = true; eye.disconnect(); shown.delete(me); if (made && engine) engine.free(made); };
  }, [src]);
  return html`<img class="cover-pic" src=${src} alt="" draggable=${false} /><canvas ref=${ref} class="cover-pic living ${on ? 'on' : ''}" aria-hidden="true"></canvas>`;
}

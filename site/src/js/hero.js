// The name bleeds. A shader melts three things into one liquid: the letters (as a distance field), the runs that hang from them, and the pool below, which is the top of the next section.
import { Water, clamp, creep, rnd, smooth, still, swell, whileSeen, wander } from "./kit.js";

const RUNS = 14, DROPS = 5, POOL = 64, RANGE = 48;
// [letter, where along it (0..1), length, width, order], measured on the title of the film. No run under the bowl of the P or the arm of the F: PDF would read RDF.
const HANG = [[0, 0.1, 0.17, 58], [0, 0.42, 0.55, 70], [0, 0.86, 0.12, 46], [1, 0.5, 0.26, 68], [2, 0.36, 0.29, 36], [3, 0.6, 0.25, 74], [4, 0.2, 0.13, 42], [4, 0.84, 0.34, 72], [6, 0.13, 0.46, 78], [7, 0.12, 0.36, 36], [7, 0.45, 0.24, 72], [8, 0.13, 0.56, 86]];

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.,1.); }`;
const FRAG = `#version 300 es
precision highp float;
uniform vec2 size; uniform float dpr, grow, time, pool, k;
uniform sampler2D letters; uniform vec4 box;
uniform vec4 runs[${RUNS}]; uniform vec4 bend[${RUNS}]; uniform float room[${RUNS}]; uniform vec3 drops[${DROPS}]; uniform float water[${POOL}]; uniform vec2 light;
out vec4 colour;
float smin(float a, float b, float r){ float h=max(r-abs(a-b),0.)/r; return min(a,b)-h*h*r*.25; }
float mid(vec4 b, float s){ return b.z*s + b.y*(sin(s/b.x+b.w)-sin(b.w))*min(1.,s/90.); }
float hang(vec2 p, vec4 r, vec4 b, float wide){
  if(r.z<1. || abs(p.x-r.x)>r.w*1.5+70.) return 1e3;
  float s=p.y-r.y, R=r.w*.5, tip=R*(.35+.65*smoothstep(0.,1.2,r.z/r.w)), end=max(0.,r.z-tip), q=clamp(s,0.,end);
  float neck=min(R*.46,wide*.8), half_=neck*(1.+.18*sin(q/31.+b.w*3.))+(min(R,wide)-neck)*exp(-q/(R*.8+3.));
  float d=length(vec2(p.x-r.x-mid(b,q), s-q))-min(half_, max(tip,half_*.5));
  return smin(d, length(vec2(p.x-r.x-mid(b,end), s-end))-tip, tip*1.5);
}
float name(vec2 p){
  vec2 uv=(p-box.xy)/box.zw, c=clamp(uv,0.,1.);
  return texture(letters,c).r+length((uv-c)*box.zw)+grow;
}
float field(vec2 p){
  float d=name(p);
  for(int i=0;i<${RUNS};i++) d=smin(d,hang(p,runs[i],bend[i],room[i]),16.*k);
  for(int i=0;i<${DROPS};i++) if(drops[i].z>0.){ vec2 q=p-drops[i].xy; if(q.y<0.) q.y*=.62; d=smin(d,length(q)-drops[i].z,14.*k); }
  float x=clamp(p.x/size.x,0.,1.)*${POOL - 1}.; int i=int(min(x,${POOL - 2}.)); float f=smoothstep(0.,1.,x-float(i));
  return smin(d,(pool-mix(water[i],water[i+1],f)-p.y)*.9,42.*k);
}
void main(){
  vec2 p=vec2(gl_FragCoord.x, size.y*dpr-gl_FragCoord.y)/dpr;
  float d=field(p);
  if(d>1.5){ colour=vec4(0.); return; }
  float a=smoothstep(.6,-.6,d);
  vec2 g=vec2(field(p+vec2(1.5,0.))-field(p-vec2(1.5,0.)), field(p+vec2(0.,1.5))-field(p-vec2(0.,1.5)))/3.;
  float h=clamp(-d/(17.*k),0.,1.), z=sqrt(max(0.,1.-(1.-h)*(1.-h)));
  vec3 n=normalize(vec3(g*(1.-h),z+.001)), l=normalize(vec3(light-p, 340.)), e=normalize(l+vec3(0.,0.,1.));
  float shade=mix(.62,1.,smoothstep(0.,.75,z));
  float shine=pow(max(dot(n,e),0.),70.)*(1.-smoothstep(.55,1.,h))*.75 + pow(max(dot(n,normalize(vec3(-.5,-.75,.62))),0.),26.)*(1.-h)*.38;
  vec3 c=vec3(.761,.063,.118)*shade+vec3(1.,.72,.7)*shine;
  colour=vec4(c*a,a);
}`;

/** Distance to the edge of what is drawn on a canvas, in pixels, negative inside. (Felzenszwalb and Huttenlocher; the borders of a letter count by how much ink a pixel has.) */
function distances(alpha, w, h, r) {
  const far = 1e12, outer = new Float64Array(w * h).fill(far), inner = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) { const a = alpha[i * 4 + 3] / 255; if (a >= 1) { outer[i] = 0; inner[i] = far; } else if (a > 0) { const q = 0.5 - a; outer[i] = q > 0 ? q * q : 0; inner[i] = q < 0 ? q * q : 0; } }
  const n = Math.max(w, h), f = new Float64Array(n), v = new Uint16Array(n), z = new Float64Array(n + 1);
  const line = (g, at, step, len) => {
    for (let q = 0; q < len; q++) f[q] = g[at + q * step];
    v[0] = 0; z[0] = -far; z[1] = far;
    for (let q = 1, k = 0, s; q < len; q++) { do { const r = v[k]; s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1); k++; v[k] = q; z[k] = s; z[k + 1] = far; }
    for (let q = 0, k = 0; q < len; q++) { while (z[k + 1] < q) k++; const r = v[k]; g[at + q * step] = f[r] + (q - r) ** 2; }
  };
  for (const g of [outer, inner]) { for (let x = 0; x < w; x++) line(g, x, w, h); for (let y = 0; y < h; y++) line(g, y * w, 1, w); }
  const d = Float32Array.from(outer, (o, i) => Math.max(-RANGE * 2, Math.min(RANGE * 3, Math.sqrt(o) - Math.sqrt(inner[i])))), t = new Float32Array(d.length);
  // a soft field: round corners, and light that runs smoothly along the curves
  const soften = (from, to, step, side, len, count) => { for (let j = 0; j < count; j++) { const at = j * side; let sum = 0; for (let i = -r; i <= r; i++) sum += from[at + Math.max(0, Math.min(len - 1, i)) * step]; for (let i = 0; i < len; i++) { to[at + i * step] = sum / (2 * r + 1); sum += from[at + Math.min(len - 1, i + r + 1) * step] - from[at + Math.max(0, i - r) * step]; } } };
  for (let i = 0; i < 3; i++) { soften(d, t, 1, w, w, h); soften(t, d, w, 1, h, w); }
  return d;
}

/** Where the name stands: one line, or two on a narrow screen. */
function setName(h1, scale) {
  const canvas = document.createElement("canvas"), r = h1.getBoundingClientRect(), css = getComputedStyle(h1), size = parseFloat(css.fontSize), pad = RANGE;
  const w = Math.ceil(r.width + pad * 2), h = Math.ceil(r.height + pad * 2);
  canvas.width = Math.ceil(w * scale); canvas.height = Math.ceil(h * scale);
  const c = canvas.getContext("2d", { willReadFrequently: true });
  c.scale(scale, scale); c.font = `${css.fontWeight} ${size}px Unbounded`; c.textBaseline = "alphabetic";
  const letters = [], track = parseFloat(css.letterSpacing) || 0;
  for (const span of h1.querySelectorAll("span")) {
    const s = span.getBoundingClientRect(), m = c.measureText("BloodPDF"), base = s.top - r.top + (s.height + m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
    let x = s.left - r.left;
    if (letters.length) letters.push(null);
    for (const ch of span.textContent) { const wide = c.measureText(ch).width; c.fillText(ch, x + pad, base + pad); letters.push({ x: x + pad, w: wide, base: base + pad, last: false }); x += wide + track; }
  }
  const lines = new Set(letters.filter(Boolean).map((l) => l.base)).size, lowest = Math.max(...letters.filter(Boolean).map((l) => l.base));
  for (const l of letters) if (l) l.last = lines === 1 || l.base === lowest;
  const data = c.getImageData(0, 0, canvas.width, canvas.height).data;
  /** The lowest ink at x. */
  const foot = (x, base) => { const i = Math.round(x * scale); for (let y = Math.min(canvas.height - 1, Math.round((base + size * 0.1) * scale)); y > 0; y--) if (data[(y * canvas.width + i) * 4 + 3] > 128) return y / scale; return base; };
  /** The level stretch of ink around x at the foot of a letter: [its middle, half its width]. */
  const stem = (x, y) => { const row = Math.round((y - size * 0.03) * scale), ink = (i) => data[(row * canvas.width + i) * 4 + 3] > 128; let a = Math.round(x * scale), b = a; while (a > 0 && ink(a - 1)) a--; while (b < canvas.width - 1 && ink(b + 1)) b++; return [(a + b) / 2 / scale, (b - a) / 2 / scale]; };
  return { canvas, data, w, h, pad, letters, foot, stem, size };
}

export function hero(el) {
  const canvas = el.querySelector(".hero-blood"), h1 = el.querySelector("h1"), gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: "high-performance" });
  if (!gl) { el.classList.add("flat"); return () => {}; }
  let gone = false, stopSeen = () => {}, paint = () => {};
  const water = new Water(POOL), light = { x: innerWidth * 0.3, y: 60, tx: innerWidth * 0.3, ty: 60 };
  const move = (e) => { const r = canvas.getBoundingClientRect(), y = e.clientY - r.top; light.tx = e.clientX - r.left; light.ty = y; if (Math.abs(y - (r.height - 46)) < 60) water.poke((e.clientX - r.left) / r.width, clamp(-e.movementY * 8, -150, 150), 1.8); };
  let resized;
  const resize = () => { clearTimeout(resized); resized = setTimeout(() => !gone && setup(), 120); };

  const shader = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, VERT)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(program)); el.classList.add("flat"); return () => {}; }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.bindAttribLocation(program, 0, "p"); gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
  const at = {}, u = (n) => (at[n] ??= gl.getUniformLocation(program, n));
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);

  let start = 0;
  function setup() {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(devicePixelRatio || 1, w > 1700 ? 1 : 1.5), name = setName(h1, Math.min(1, 1400 / w)), s = name.canvas.width / name.w;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); gl.viewport(0, 0, canvas.width, canvas.height);
    const field = distances(name.data, name.canvas.width, name.canvas.height, Math.max(1, Math.round((name.size * s) / 65))).map((d) => d / s);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, name.canvas.width, name.canvas.height, 0, gl.RED, gl.FLOAT, field);
    const r = h1.getBoundingClientRect(), c = canvas.getBoundingClientRect(), x0 = r.left - c.left - name.pad, y0 = r.top - c.top - name.pad, k = clamp(name.size / 230, 0.34, 1.15), pool = h - 46, tagline = el.querySelector(".tagline").getBoundingClientRect(), end = w < 900 ? tagline.top - c.top + tagline.height * 0.35 : pool;
    const runs = HANG.map(([i, along, len, wide], n) => {
      const l = name.letters[i], first = l.x + l.w * along, y = name.foot(first, l.base) - 6 * k, [middle, half] = name.stem(first, y), thin = half < wide * k * 0.85, x = thin ? middle : first, seed = n * 1.9 + 3, room = l.last ? (end - y0 - y) * (w < 900 ? 1.5 : 1) : name.size * 0.34;
      return { hold: thin ? half : wide * k * 0.62, x: x0 + x, y: y0 + y, len: room * len, wide: wide * k * 1.05, seed, late: 0.75 + 1.1 * rnd(seed * 5.5), long: l.last };
    });
    // the bend of each run, as `wander` has it
    const bend = runs.flatMap(({ seed }) => [100 + 70 * rnd(seed * 4.1), (8 + 14 * rnd(seed * 9.3)) * k, (rnd(seed * 5.1) - 0.5) * 0.08, 6.283 * rnd(seed * 7.7)]);
    while (bend.length < RUNS * 4) bend.push(100, 0, 0, 0);
    gl.uniform2f(u("size"), w, h); gl.uniform1f(u("dpr"), dpr); gl.uniform1f(u("k"), k); gl.uniform4f(u("box"), x0, y0, name.w, name.h); gl.uniform1f(u("pool"), pool); gl.uniform4fv(u("bend"), bend); gl.uniform1fv(u("room"), Array.from({ length: RUNS }, (_, i) => runs[i]?.hold ?? 1));
    const drops = Array.from({ length: DROPS }, () => ({ r: 0 }));
    let next = 3.2;
    const flat = new Float32Array(RUNS * 4), balls = new Float32Array(DROPS * 3), line = new Float32Array(POOL);
    paint = (t, dt) => {
      if (!start) start = t;
      const age = still.matches ? 9 : t - start, down = Math.max(0, scrollY) * 0.55;
      water.step(dt);
      light.x += (light.tx - light.x) * Math.min(1, dt * 4); light.y += (light.ty - light.y) * Math.min(1, dt * 4);
      runs.forEach((q, i) => {
        const bead = 1 + 0.05 * Math.sin(t * 1.7 + q.seed);
        q.now = Math.min(q.y + 1 + creep(clamp((age - q.late) / 2.6), q.seed) * q.len + (q.long && age > 1.5 ? down * (0.35 + 0.65 * rnd(q.seed * 3)) : 0), pool + 40) - q.y + (q.shrink = (q.shrink ?? 0) * Math.exp(-dt * 1.6));
        flat.set([q.x, q.y, q.now, q.wide * bead * clamp(0.4 + age - q.late)], i * 4);
      });
      // now and then a drop lets go of one of the long runs and falls into the pool
      if (age > next && !still.matches) {
        next = age + 1.3 + 2.4 * Math.random();
        const q = runs.filter((r) => r.long && r.now > 60 && r.now < pool - r.y - 50)[Math.floor(Math.random() * 7)], d = drops.find((d) => !d.r);
        if (q && d) { const m = wander(q.now, q.seed) * k; Object.assign(d, { x: q.x + m, y: q.y + q.now - q.wide * 0.2, r: q.wide * 0.27, v: 0 }); q.shrink = -q.wide * 0.5; }
      }
      drops.forEach((d, i) => {
        if (d.r) { d.v += 2100 * dt; d.y += d.v * dt; if (d.y > pool + 14) { water.poke(d.x / w, -d.r * 15, 0.9); d.r = 0; } }
        balls.set([d.x ?? 0, d.y ?? 0, d.r], i * 3);
      });
      for (let i = 0; i < POOL; i++) line[i] = water.y[i] + swell((i / (POOL - 1)) * w, t);
      gl.uniform1f(u("grow"), (1 - smooth(age / 0.95)) * 30 * k); gl.uniform1f(u("time"), t); gl.uniform4fv(u("runs"), flat); gl.uniform3fv(u("drops"), balls); gl.uniform1fv(u("water"), line); gl.uniform2f(u("light"), light.x, light.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    paint(performance.now() / 1000, 0);
  }

  document.fonts.load("800 100px Unbounded").then(() => {
    if (gone) return;
    setup();
    addEventListener("resize", resize); addEventListener("pointermove", move, { passive: true });
    if (!still.matches) stopSeen = whileSeen(canvas, (t, dt) => paint(t, dt));
  });
  return () => { gone = true; stopSeen(); removeEventListener("resize", resize); removeEventListener("pointermove", move); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
}

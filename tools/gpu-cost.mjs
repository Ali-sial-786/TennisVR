// GPU pixel-cost model: which material costs what in the views a player has.
//
//   NO_SSL=1 npx vite --port 5404 &
//   node tools/gpu-cost.mjs [--base http://localhost:5404] [--runs 1] [--json out.json]
//        [--cases "baseline:hard:day,net:hard:day,..."|all|quick] [--eye 1680x1760]
//        (views: baseline, net, stand, feet, line = the baseline and its wear at your feet, hands = your racket hand 0.4 m from the eyes)
//        [--eval "t.world..."] (an experiment, in the page)
//        [--heat <material>] (with --shots: how often each pixel of that draw was shaded)
//        [--shots dir] (each case as a PNG, 4x MSAA) [--no-time] (counts only) [--query "&graphics=quality"]
//
// There is no headset here. Nothing below is a Quest frame time: it is an
// estimate of where the pixels' work goes, relative to an unlit textured
// pixel, good for "which material" and "before against after".
//
// How it works. The page is the game's own (?fakexr=1: your racket, hands,
// shadows, the far player, a rally), with requestAnimationFrame stepped by the
// tool, so the same seed gives the same moment every time. The scene is then
// drawn from each case's eye with a Quest 3 eye's field of view, into a target
// flagged as three's XR target (the very programs a session uses), and every
// GL draw call is measured by itself, in the frame's own order:
//   covered   fragments that pass the depth test as it stood when the draw
//             came (what early depth rejection leaves), counted by a variant
//             of the draw's own program that adds 1 per fragment (same vertex
//             shader, same uniforms; `discard` taken out, because a discarded
//             fragment was still shaded)
//   visible   pixels the draw still owns when the frame is done (an id buffer);
//             covered / visible is its overdraw
//   cost      the CPU time SwiftShader's threads spend on the draw (software
//             GL runs the real fragment shader, 4 pixels at a time, both sides
//             of a branch when the pixels disagree, as a GPU does) at the full
//             eye and at half its width and height; the difference over the
//             difference in fragments is the time per fragment without the
//             vertex work, in units of a plain unlit textured quad's pixel
//             timed just before each batch: "1" = one unlit textured pixel.
//             The CPU time is the GPU process's own (/proc/<pid>/task/*/schedstat,
//             asked through a synchronous request from the page), so other
//             work on the machine changes it little.
//   share     covered x cost over the frame's sum.
// Static counts per program (texture fetches, arithmetic, from the final
// GLSL with its #if branches resolved) stand beside it, as a check that does
// not depend on software GL.
// Left out: MSAA's edge pixels, 2x2 helper pixels of small triangles, the
// binning (vertex) pass, tile load / resolve, fixed foveation.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright'); // as tools/shoot.mjs: not a project dependency

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const BASE = opt('base', 'http://localhost:5404');
const RUNS = Number(opt('runs', '1'));
const JSON_OUT = opt('json', '');
const SHOTS = opt('shots', '');
const QUERY = opt('query', '');
const EVAL = opt('eval', ''); // script run in the page before measuring (t = __tvr): try a change without editing src/
const HEAT = opt('heat', '');
const TIME = !args.includes('--no-time');
const FRAMES = Number(opt('frames', '900')); // stepped frames before the moment is held (a rally)
const [EW, EH] = opt('eye', '1680x1760').split('x').map(Number); // per eye at framebuffer scale 1.0

const VIEWS = ['baseline', 'net', 'stand', 'feet'];
const ALL = [];
for (const v of VIEWS) for (const s of ['hard', 'clay', 'grass']) for (const t of ['day', 'golden', 'night']) ALL.push(`${v}:${s}:${t}`);
const DEFAULT = ['baseline:hard:day', 'net:hard:day', 'stand:hard:day', 'feet:hard:day', 'baseline:hard:golden', 'baseline:hard:night', 'baseline:clay:day', 'baseline:grass:day', 'stand:hard:night', 'feet:hard:night'];
const c0 = opt('cases', '');
const CASES = c0 === 'all' ? ALL : c0 === 'quick' ? DEFAULT.slice(0, 1) : c0 ? c0.split(',') : DEFAULT;

// ------------------------------------------------- the GPU process's CPU time --
const read = (f) => {
  try {
    return fs.readFileSync(f, 'utf8');
  } catch {
    return '';
  }
};
const ppid = (pid) => Number((read(`/proc/${pid}/stat`).split(') ')[1] || '').split(' ')[1]) || 0;
function gpuPid() {
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    if (!read(`/proc/${d}/cmdline`).includes('--type=gpu-process')) continue;
    for (let p = Number(d), k = 0; p > 1 && k < 12; p = ppid(p), k++) if (p === process.pid) return Number(d);
  }
  return 0;
}
let gpu = 0;
function cpuMs() {
  let ns = 0;
  for (const t of fs.readdirSync(`/proc/${gpu}/task`)) ns += Number(read(`/proc/${gpu}/task/${t}/schedstat`).split(' ')[0]) || 0;
  return ns / 1e6;
}
const server = http.createServer((q, r) => {
  r.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  r.end(String(cpuMs()));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const CPU_URL = `http://127.0.0.1:${server.address().port}/`;

// ---------------------------------------------------------------- in the page --
// Before any page script: animation frames only when the tool steps them.
const STEPPER = `(() => {
  let q = []; let t = 1000; let id = 0;
  window.requestAnimationFrame = (cb) => { q.push([++id, cb]); return id; };
  window.cancelAnimationFrame = (i) => { q = q.filter((e) => e[0] !== i); };
  window.__stepFrames = (n) => { for (let k = 0; k < n; k++) { t += 1000 / 72; const b = q; q = []; for (const e of b) e[1](t); } };
})();`;

function installMeter({ EW, EH, CPU_URL }) {
  const T = window.__tvr;
  const { renderer, scene } = T;
  const gl = renderer.getContext();
  gl.getExtension('EXT_color_buffer_float');
  const Persp = T.camera.constructor;
  const M = {};
  window.__meter = M;
  const cpu = () => {
    const x = new XMLHttpRequest();
    x.open('GET', CPU_URL, false);
    x.send();
    return Number(x.responseText);
  };
  const RT = T.presenter.hawkEye.rt.constructor; // WebGLRenderTarget
  const mkRT = (w, h, samples) => {
    const rt = new RT(w, h, { samples, depthBuffer: true, generateMipmaps: false });
    rt.isXRRenderTarget = true; // three's XR programs: tone mapping and sRGB in the shader
    rt.texture.colorSpace = renderer.outputColorSpace;
    rt.texture.internalFormat = 'RGBA8'; // (as the layer's texture: the shader writes sRGB itself)
    return rt;
  };
  const cam = new Persp(96, EW / EH, 0.03, 250);
  cam.matrixAutoUpdate = true;

  // --- the eye of a case (head: where the scripted player's head is)
  const head = { x: 0, y: 1.66, z: 12.6 };
  M.hand = () => {
    let h = null;
    scene.traverseVisible((o) => {
      if (!h && /^hand-.*-racket$/.test(o.name)) h = o;
    });
    return h;
  };
  M.place = (view) => {
    if (view === 'hands') {
      // the racket hand raised to 0.4 m from the eyes and looked at (its largest)
      const h = M.hand();
      const p = h ? h.getWorldPosition(cam.position.clone()) : cam.position.clone().set(head.x, 1.2, head.z - 0.4);
      cam.position.set(p.x + 0.05, p.y + 0.28, p.z + 0.28);
      cam.lookAt(p);
      cam.updateMatrixWorld();
      return;
    }
    const at = { baseline: [head.x, 1.66, head.z, 0, -4], net: [0.4, 1.66, 1.6, 0, -4], stand: [head.x, 1.66, head.z, -78, 9], feet: [head.x, 1.66, head.z, 0, -58], line: [0.5, 1.66, 13.1, 0, -52] }[view];
    cam.position.set(at[0], at[1], at[2]);
    cam.rotation.set((at[4] * Math.PI) / 180, (at[3] * Math.PI) / 180, 0, 'YXZ');
    cam.updateMatrixWorld();
  };
  // the moment: the player's head where the scripted run left it
  M.readHead = () => {
    T.camera.updateMatrixWorld();
    const e = T.camera.matrixWorld.elements;
    head.x = e[12];
    head.z = e[14];
    return { ...head };
  };

  // --- program variants: the same vertex shader, a fragment shader that counts or writes an id
  const variants = new Map();
  function variant(prog, kind) {
    const key = kind;
    let m = variants.get(prog);
    if (!m) variants.set(prog, (m = {}));
    if (m[key]) return m[key];
    const sh = gl.getAttachedShaders(prog);
    const vs = sh.find((s) => gl.getShaderParameter(s, gl.SHADER_TYPE) === gl.VERTEX_SHADER);
    const fs = sh.find((s) => gl.getShaderParameter(s, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER);
    let src = gl.getShaderSource(fs);
    const out = (src.match(/layout\s*\(\s*location\s*=\s*0\s*\)\s*out\s+(?:highp|mediump|lowp)?\s*vec4\s+(\w+)/) || [])[1];
    if (!out) throw new Error('no output in ' + src.slice(0, 200));
    if (kind === 'count') src = src.replace(/\bdiscard\b/g, '(void(0))').replace(/\(void\(0\)\)/g, ';');
    src = src.replace(/#define gl_FragColor[^\n]*\n/, (s) => s).replace(/void\s+main\s*\(\s*(void)?\s*\)/, 'void tvrMain()');
    src += kind === 'count' ? `\nvoid main() { tvrMain(); ${out} = vec4(1.0 / 255.0, 0.0, 0.0, 1.0); }\n` : `\nuniform float uTvrId;\nvoid main() { tvrMain(); ${out} = vec4(uTvrId / 255.0, 0.0, 0.0, 1.0); }\n`;
    const c = (type, s) => {
      const o = gl.createShader(type);
      gl.shaderSource(o, s);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
      return o;
    };
    const p = gl.createProgram();
    gl.attachShader(p, c(gl.VERTEX_SHADER, gl.getShaderSource(vs)));
    gl.attachShader(p, c(gl.FRAGMENT_SHADER, src));
    const na = gl.getProgramParameter(prog, gl.ACTIVE_ATTRIBUTES);
    for (let i = 0; i < na; i++) {
      const a = gl.getActiveAttrib(prog, i);
      const l = gl.getAttribLocation(prog, a.name);
      if (l >= 0) gl.bindAttribLocation(p, l, a.name);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const uni = [];
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) {
      const u = gl.getActiveUniform(p, i);
      const base = u.name.replace(/\[0\]$/, '');
      for (let k = 0; k < u.size; k++) {
        const name = u.size > 1 ? `${base}[${k}]` : u.name;
        uni.push({ type: u.type, to: gl.getUniformLocation(p, name), from: gl.getUniformLocation(prog, name) });
      }
    }
    return (m[key] = { p, uni, id: gl.getUniformLocation(p, 'uTvrId') });
  }
  const SET = {
    [gl.FLOAT]: (l, v) => gl.uniform1f(l, v),
    [gl.FLOAT_VEC2]: (l, v) => gl.uniform2fv(l, v),
    [gl.FLOAT_VEC3]: (l, v) => gl.uniform3fv(l, v),
    [gl.FLOAT_VEC4]: (l, v) => gl.uniform4fv(l, v),
    [gl.FLOAT_MAT3]: (l, v) => gl.uniformMatrix3fv(l, false, v),
    [gl.FLOAT_MAT4]: (l, v) => gl.uniformMatrix4fv(l, false, v),
  };
  function use(prog, kind, id = 0) {
    const v = variant(prog, kind);
    const vals = v.uni.map((u) => (u.from ? gl.getUniform(prog, u.from) : null));
    gl.useProgram(v.p);
    v.uni.forEach((u, i) => {
      if (vals[i] === null || !u.to) return;
      const f = SET[u.type];
      if (f) f(u.to, vals[i]);
      else gl.uniform1i(u.to, Number(vals[i])); // ints, bools, samplers
    });
    if (v.id) gl.uniform1f(v.id, id);
  }

  // --- a frame, each draw handed to `on`
  let on = null;
  let object = null;
  let material = null;
  const rbd = renderer.renderBufferDirect;
  renderer.renderBufferDirect = function (c, s, g, m, o, gr) {
    object = o;
    material = m;
    return rbd.call(this, c, s, g, m, o, gr);
  };
  const rawDraw = gl.drawArrays.bind(gl);
  for (const fn of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const orig = gl[fn];
    gl[fn] = function (...a) {
      const draw = () => orig.apply(gl, a);
      if (on) on(draw, object, material);
      else draw();
    };
  }
  const MIN_TIMED = 8000; // fragments: smaller draws are counted, not timed (nothing in the sum)
  const label = (o, m) => o.name || (o.parent && o.parent.name) || m.name || m.type;

  // --- counting
  const px = new Uint8Array(EW * EH * 4);
  const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // (Chrome's finish() is only a flush)
  const sumR = (w, h) => {
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let n = 0;
    for (let i = 0; i < w * h * 4; i += 4) n += px[i];
    return n;
  };
  function saved(f) {
    const blend = gl.isEnabled(gl.BLEND);
    const a2c = gl.isEnabled(gl.SAMPLE_ALPHA_TO_COVERAGE);
    const dm = gl.getParameter(gl.DEPTH_WRITEMASK);
    const cm = gl.getParameter(gl.COLOR_WRITEMASK);
    const prog = gl.getParameter(gl.CURRENT_PROGRAM);
    const b = [gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB, gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map((k) => gl.getParameter(k));
    const cc = gl.getParameter(gl.COLOR_CLEAR_VALUE);
    f(prog, dm);
    gl.useProgram(prog);
    gl.depthMask(dm);
    gl.colorMask(...cm);
    gl.blendFuncSeparate(...b);
    gl.clearColor(...cc);
    (blend ? gl.enable : gl.disable).call(gl, gl.BLEND);
    (a2c ? gl.enable : gl.disable).call(gl, gl.SAMPLE_ALPHA_TO_COVERAGE);
  }
  const clearColour = () => {
    gl.colorMask(true, true, true, true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };
  const additive = () => {
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
  };

  // One pass over the frame at w x h: per draw the fragments shaded, and (time) the CPU time of
  // the draw's shading with depth writes off, `reps` times.
  const rts = {};
  function pass(w, h, time) {
    const rt = (rts[`${w}x${h}`] ||= mkRT(w, h, 0));
    const list = [];
    renderer.setRenderTarget(rt);
    on = (draw, o, m) => {
      const e = { name: label(o, m), type: m.type, transparent: !!m.transparent, n: 0, nFlat: 0, ms: 0 };
      saved((prog, dm) => {
        e.prog = M.progId(prog);
        // as in the frame (its own depth writes)
        clearColour();
        additive();
        // (the flat count first: the depth as it stood before the draw)
        gl.depthMask(false);
        use(prog, 'count');
        draw();
        e.nFlat = sumR(w, h);
        if (time && e.nFlat > MIN_TIMED * (w / EW) ** 2) {
          gl.useProgram(prog);
          const reps = time(e);
          draw(); // (the pipeline for this state is built)
          sync();
          // each batch against the reference quad drawn just before it, so what else the machine does
          // (a shared core, cold caches) weighs on both; the middle one of five
          const ratios = [];
          for (let b = 0; b < 5; b++) {
            const u = refUnit();
            const t0 = cpu();
            for (let k = 0; k < reps; k++) draw();
            sync();
            ratios.push((cpu() - t0) / reps / u);
          }
          e.ms = ratios.sort((x, y) => x - y)[2]; // in reference pixels
        }
        clearColour();
        additive();
        gl.depthMask(dm);
        use(prog, 'count');
        // (a program that discards would write depth where it must not: count it flat, then its real depth)
        if (M.programs[e.prog].discards && dm) {
          gl.depthMask(false);
          draw();
          e.n = sumR(w, h);
          gl.depthMask(true);
          gl.colorMask(false, false, false, false);
          gl.useProgram(prog);
          draw();
        } else {
          draw();
          e.n = sumR(w, h);
        }
        if (M.heatOf === e.name && w === EW) M.heat = px.slice();
      });
      list.push(e);
    };
    renderer.render(scene, cam);
    on = null;
    renderer.setRenderTarget(null);
    return list;
  }
  // the pixels each opaque draw owns in the end
  function owners(w, h, list) {
    const rt = rts[`${w}x${h}`];
    renderer.setRenderTarget(rt);
    let i = 0;
    let cleared = false;
    on = (draw, o, m) => {
      const id = ++i;
      saved((prog) => {
        if (!cleared) {
          clearColour();
          cleared = true;
        }
        if (m.transparent) return;
        gl.disable(gl.BLEND);
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        use(prog, 'id', id);
        draw();
      });
    };
    renderer.render(scene, cam);
    on = null;
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const n = new Array(256).fill(0);
    for (let k = 0; k < w * h * 4; k += 4) n[px[k]]++;
    list.forEach((e, k) => (e.visible = e.transparent ? null : n[k + 1]));
    renderer.setRenderTarget(null);
  }

  // --- the reference: an unlit textured quad (mipmapped 256 x 256), one fetch: the time of one of its
  // pixels, drawn into the target as it stands (its state put back)
  const REF = 1024;
  const refQuad = (() => {
    const mk = (t, s) => {
      const o = gl.createShader(t);
      gl.shaderSource(o, s);
      gl.compileShader(o);
      return o;
    };
    const p = gl.createProgram();
    gl.attachShader(p, mk(gl.VERTEX_SHADER, '#version 300 es\nout vec2 v; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); v = q * 4.7; gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0); }'));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; in vec2 v; uniform sampler2D t; uniform vec4 c; out vec4 o; void main() { o = texture(t, v) * c; }'));
    gl.linkProgram(p);
    const tex = gl.createTexture();
    const vao = gl.createVertexArray();
    const fb = gl.createFramebuffer();
    const col = gl.createTexture();
    const active = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE15);
    gl.bindTexture(gl.TEXTURE_2D, col);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, REF, REF);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(256 * 256 * 4).map((_, i) => (i * 7919) & 255));
    gl.generateMipmap(gl.TEXTURE_2D);
    const was = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, col, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, was);
    gl.activeTexture(active);
    return { p, tex, vao, fb, u: gl.getUniformLocation(p, 'c'), t: gl.getUniformLocation(p, 't') };
  })();
  function refUnit(reps = 2) {
    const was = {
      fb: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
      vp: gl.getParameter(gl.VIEWPORT),
      p: gl.getParameter(gl.CURRENT_PROGRAM),
      vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
      at: gl.getParameter(gl.ACTIVE_TEXTURE),
      on: [gl.DEPTH_TEST, gl.BLEND, gl.CULL_FACE, gl.POLYGON_OFFSET_FILL].map((k) => [k, gl.isEnabled(k)]),
    };
    gl.activeTexture(gl.TEXTURE15);
    const t15 = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.bindTexture(gl.TEXTURE_2D, refQuad.tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, refQuad.fb);
    gl.viewport(0, 0, REF, REF);
    gl.useProgram(refQuad.p);
    gl.uniform1i(refQuad.t, 15);
    gl.uniform4f(refQuad.u, 1, 0.9, 0.8, 1);
    gl.bindVertexArray(refQuad.vao);
    for (const [k] of was.on) gl.disable(k);
    sync();
    const t0 = cpu();
    for (let k = 0; k < reps; k++) rawDraw(gl.TRIANGLE_STRIP, 0, 4);
    sync();
    const ms = (cpu() - t0) / (reps * REF * REF);
    gl.bindTexture(gl.TEXTURE_2D, t15);
    gl.activeTexture(was.at);
    gl.bindFramebuffer(gl.FRAMEBUFFER, was.fb);
    gl.viewport(...was.vp);
    gl.useProgram(was.p);
    gl.bindVertexArray(was.vao);
    for (const [k, on] of was.on) (on ? gl.enable : gl.disable).call(gl, k);
    return ms;
  }

  // --- programs: ids, sources, static counts
  const ids = new Map();
  M.programs = [];
  M.progId = (prog) => {
    if (!ids.has(prog)) {
      ids.set(prog, M.programs.length);
      const fs = gl.getAttachedShaders(prog).find((s) => gl.getShaderParameter(s, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER);
      const frag = gl.getShaderSource(fs);
      M.programs.push({ frag, discards: /\bdiscard\b/.test(window.__preprocess(frag).src) }); // (three's chunks hold a discard behind an #ifdef)
    }
    return ids.get(prog);
  };

  M.setCase = (surface, time) => {
    T.world.setSurface(surface);
    T.world.setTime(time);
  };
  M.measure = (view, timed) => {
    M.place(view);
    renderer.info.autoReset = true;
    pass(EW / 2, EH / 2, null); // (programs compiled, textures up)
    const want = (e) => Math.max(2, Math.min(40, Math.ceil(2e6 / Math.max(e.nFlat, 1)))); // ~2 Mpx a batch
    const full = pass(EW, EH, timed ? want : null);
    owners(EW, EH, full);
    const half = timed ? pass(EW / 2, EH / 2, want) : null;
    return {
      draws: full.map((e, i) => ({ ...e, cost: timed && half[i].ms > 0 && half[i].nFlat < e.nFlat ? Math.max(0, (e.ms - half[i].ms) / (e.nFlat - half[i].nFlat)) : null })),
      triangles: renderer.info.render.triangles,
    };
  };
  // (--heat name: how many times each pixel of one draw was shaded: 1 grey, 2 green, 3 yellow, 4+ red)
  const png = (fill) => {
    const cv = document.createElement('canvas');
    cv.width = EW;
    cv.height = EH;
    const g = cv.getContext('2d');
    const img = g.createImageData(EW, EH);
    fill(img.data);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    g.putImageData(img, 0, 0);
    return cv.toDataURL('image/png');
  };
  M.heatShot = () =>
    png((d) => {
      const C = [[0, 0, 0], [90, 90, 90], [40, 160, 60], [220, 200, 40], [230, 50, 30]];
      for (let y = 0; y < EH; y++) for (let x = 0; x < EW; x++) d.set(C[Math.min(4, M.heat[((EH - 1 - y) * EW + x) * 4])], (y * EW + x) * 4);
    });
  M.shot = (view) => {
    M.place(view);
    const rt = (rts.shot ||= mkRT(EW, EH, 4));
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, EW, EH, px);
    renderer.setRenderTarget(null);
    return png((d) => {
      for (let y = 0; y < EH; y++) d.set(px.subarray((EH - 1 - y) * EW * 4, (EH - y) * EW * 4), y * EW * 4);
    });
  };
}

// ----------------------------------------------------------- static counts --
// The final GLSL with its #if / #ifdef branches resolved, functions reachable
// from main() only: texture fetches, + - * / operators, and calls of the
// costlier built-ins (each a few instructions).
function preprocess(src) {
  const defs = new Map();
  const out = [];
  const st = [{ on: true, done: true }];
  const live = () => st.every((s) => s.on);
  const evalExpr = (x) => {
    let s = x.replace(/\/\/.*$/, '').replace(/defined\s*\(?\s*(\w+)\s*\)?/g, (_, n) => (defs.has(n) ? '1' : '0'));
    for (let k = 0; k < 8; k++) s = s.replace(/\b[A-Za-z_]\w*\b/g, (n) => (defs.has(n) ? defs.get(n) || '0' : '0'));
    try {
      return !!new Function(`return (${s})`)();
    } catch {
      return false;
    }
  };
  for (const line of src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n')) {
    const m = line.match(/^\s*#\s*(\w+)\s*(.*)$/);
    if (!m) {
      if (live()) out.push(line.replace(/\/\/.*$/, ''));
      continue;
    }
    const [, k, rest] = m;
    const top = st[st.length - 1];
    const parent = () => st.slice(0, -1).every((s) => s.on);
    if (k === 'define' && live()) {
      const d = rest.match(/^(\w+)(\([^)]*\))?\s*(.*)$/);
      if (d) defs.set(d[1], d[2] ? '' : d[3].replace(/\/\/.*$/, '').trim());
    } else if (k === 'undef' && live()) defs.delete(rest.trim());
    else if (k === 'ifdef' || k === 'ifndef') {
      const v = live() && defs.has(rest.trim().split(/\s/)[0]) === (k === 'ifdef');
      st.push({ on: v, done: v });
    } else if (k === 'if') {
      const v = live() && evalExpr(rest);
      st.push({ on: v, done: v });
    } else if (k === 'elif') {
      const v = parent() && !top.done && evalExpr(rest);
      top.on = v;
      top.done ||= v;
    } else if (k === 'else') {
      top.on = parent() && !top.done;
      top.done = true;
    } else if (k === 'endif') st.pop();
  }
  return { src: out.join('\n'), defs };
}
const HEAVY = { pow: 6, exp: 3, log: 3, sin: 3, cos: 3, atan: 12, acos: 8, asin: 8, normalize: 4, length: 3, distance: 3, inversesqrt: 2, sqrt: 2, reflect: 4, smoothstep: 5, mix: 2, dot: 2, cross: 3, fwidth: 3, dFdx: 1, dFdy: 1, mod: 2, fract: 1, floor: 1, clamp: 1, step: 1, max: 1, min: 1, abs: 1 };
function staticCounts(frag) {
  const { src, defs } = preprocess(frag);
  const fns = new Map();
  const re = /\b(?:void|float|int|bool|vec[234]|ivec[234]|mat[234]|[A-Z]\w+)\s+(\w+)\s*\([^;{}]*\)\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let d = 1;
    let i = re.lastIndex;
    while (i < src.length && d > 0) d += src[i] === '{' ? 1 : src[i] === '}' ? -1 : 0, i++;
    fns.set(m[1], (fns.get(m[1]) || '') + src.slice(re.lastIndex, i));
  }
  const memo = new Map();
  const cost = (name, depth = 0) => {
    if (memo.has(name)) return memo.get(name);
    const r = { tex: 0, alu: 0 };
    if (depth > 12) return r;
    const b = fns.get(name) || '';
    r.tex = (b.match(/\b(texture|textureLod|textureGrad|texture2D|texelFetch)\s*\(/g) || []).length;
    r.alu = (b.match(/[+\-*/](?!=?\d*e)/g) || []).length;
    for (const c of b.matchAll(/\b(\w+)\s*\(/g)) {
      if (HEAVY[c[1]]) r.alu += HEAVY[c[1]];
      let to = c[1];
      if (!fns.has(to) && defs.has(to)) to = (defs.get(to).match(/\w+/) || [''])[0];
      if (fns.has(to) && to !== name) {
        const s = cost(to, depth + 1);
        r.tex += s.tex;
        r.alu += s.alu;
      }
    }
    memo.set(name, r);
    return r;
  };
  const c = cost('main');
  return { tex: c.tex, alu: c.alu, discard: /\bdiscard\b/.test(src) };
}

// ----------------------------------------------------------------- the run --
const browser = await chromium.launch();
const results = { eye: [EW, EH], runs: [] };
const pad = (s, n) => String(s).padEnd(n).slice(0, n);
const num = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? '-' : x.toFixed(d));
try {
  const page = await (await browser.newContext({ viewport: { width: 640, height: 360 } })).newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('console', m.text().slice(0, 300)));
  await page.addInitScript({ content: STEPPER });
  await page.addInitScript(() => {
    localStorage.setItem('tennisvr.howto', '1');
    localStorage.setItem('tennisvr.warmup', 'classic-1,easy-1');
  });
  await page.goto(`${BASE}/?fakexr=1&debug&nopanel&capture&seed=7&server=far${QUERY}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__tvrReady && window.__tvr && window.__tvr.game, null, { timeout: 180000, polling: 200 });
  gpu = gpuPid();
  if (!gpu) throw new Error('no GPU process found');
  // the shaders compile in the background and the page draws after them: step until it does, then the rally
  for (let i = 0; i < 200 && !(await page.evaluate(() => (window.__stepFrames(1), window.__tvr.stats.calls > 0))); i++) await page.waitForTimeout(100);
  await page.evaluate(() => {
    window.__tvr.renderer.__render = window.__tvr.renderer.render;
    window.__tvr.renderer.render = () => {}; // (the run up to the moment is not drawn)
  });
  for (let i = 0; i < FRAMES; i += 60) await page.evaluate((n) => window.__stepFrames(n), Math.min(60, FRAMES - i));
  // the moment: a ball in play on its way to you, held
  const at = await page.evaluate(() => {
    const g = () => window.__tvr.game;
    let k = 0;
    for (; k < 6000 && !(g().state === 'live' && g().ball.state.velocity.z > 4 && Math.abs(g().ball.state.position.z) < 6); k++) window.__stepFrames(1);
    window.__tvr.freeze();
    const r = window.__tvr.renderer;
    r.render = r.__render;
    return { k, state: g().state, ball: g().ball.state.position.toArray().map((v) => +v.toFixed(3)), time: +g().time.toFixed(3) };
  });
  await page.evaluate(`window.__preprocess = ${preprocess}`);
  await page.evaluate(installMeter, { EW, EH, CPU_URL });
  const head = await page.evaluate(() => window.__meter.readHead());
  console.log(`moment: game time ${at.time} s, ${at.state}, ball ${at.ball.join(', ')}; the player's head x ${head.x.toFixed(2)} z ${head.z.toFixed(2)}`);
  results.moment = { at, head };

  if (EVAL) await page.evaluate((js) => void new Function('t', js)(window.__tvr), EVAL);
  for (let run = 0; run < RUNS; run++) {
    const out = {};
    for (const c of CASES) {
      const [view, surface, time] = c.split(':');
      await page.evaluate(([s, t]) => window.__meter.setCase(s, t), [surface, time]);
      if (SHOTS && run === 0) {
        fs.mkdirSync(SHOTS, { recursive: true });
        const url = await page.evaluate((v) => window.__meter.shot(v), view);
        fs.writeFileSync(path.join(SHOTS, `${view}-${surface}-${time}.png`), Buffer.from(url.split(',')[1], 'base64'));
      }
      if (HEAT) await page.evaluate((n) => (window.__meter.heatOf = n), HEAT);
      out[c] = await page.evaluate(([v, t]) => window.__meter.measure(v, t), [view, TIME]);
      if (HEAT && SHOTS) fs.writeFileSync(path.join(SHOTS, `heat-${HEAT}-${view}-${surface}-${time}.png`), Buffer.from((await page.evaluate(() => window.__meter.heatShot())).split(',')[1], 'base64'));
    }
    results.runs.push(out);
    if (RUNS > 1) console.log(`run ${run + 1} done`);
  }
  const programs = await page.evaluate(() => window.__meter.programs);
  results.programs = programs.map((p) => staticCounts(p.frag));
  if (args.includes('--sources')) results.sources = programs.map((p) => preprocess(p.frag).src.replace(/\n\s*\n+/g, '\n'));
} finally {
  await browser.close();
  server.close();
}

// ------------------------------------------------------------------ tables --
// a material in a case: its draws together, each run's own numbers
function byMaterial(caseRuns) {
  const mats = new Map();
  caseRuns.forEach((r, k) => {
    for (const d of r.draws) {
      const e = mats.get(d.name) || { name: d.name, draws: 0, n: 0, visible: 0, transparent: d.transparent, prog: d.prog, work: new Array(caseRuns.length).fill(0) };
      if (k === 0) {
        e.draws++;
        e.n += d.n;
        e.visible += d.visible || 0;
      }
      e.work[k] += d.n * (d.cost ?? 0);
      mats.set(d.name, e);
    }
  });
  return [...mats.values()];
}
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
results.summary = {};
const px = EW * EH;
for (const c of CASES) {
  const rs = results.runs.map((r) => r[c]);
  const mats = byMaterial(rs);
  const totals = rs.map((_, k) => mats.reduce((s, m) => s + m.work[k], 0));
  const total = med(totals);
  const frags = mats.reduce((s, m) => s + m.n, 0);
  const spread = totals.length > 1 ? (Math.max(...totals) - Math.min(...totals)) / total : 0;
  results.summary[c] = { total, perPixel: total / px, spread, fragments: frags, overdraw: frags / px, materials: {} };
  console.log(`\n${c}  estimated cost ${num(total / 1e6)} M unlit pixels an eye (${num(total / px)} a pixel), fragments ${num(frags / 1e6)} M (x${num(frags / px)} the eye)${totals.length > 1 ? `, spread over ${totals.length} runs ${num(spread * 100, 1)} %` : ''}`);
  console.log(`  ${pad('material', 26)}${pad('share', 9)}${pad('spread', 9)}${pad('covered', 10)}${pad('of eye', 9)}${pad('visible', 10)}${pad('cost/px', 9)}${pad('tex', 5)}${pad('alu', 6)}draws`);
  for (const m of mats.sort((a, b) => med(b.work) - med(a.work))) {
    const w = med(m.work);
    const sp = m.work.length > 1 && w > 0 ? (Math.max(...m.work) - Math.min(...m.work)) / w : 0;
    const p = results.programs[m.prog];
    results.summary[c].materials[m.name] = { share: total ? w / total : 0, work: w, spread: sp, covered: m.n, visible: m.transparent ? null : m.visible, cost: m.n ? w / m.n : 0, tex: p.tex, alu: p.alu, discard: p.discard, draws: m.draws };
    if (m.n < 200) continue;
    console.log(`  ${pad(m.name + (m.transparent ? ' (t)' : ''), 26)}${pad(num((100 * w) / total, 1) + ' %', 9)}${pad(m.work.length > 1 ? num(sp * 100, 0) + ' %' : '-', 9)}${pad(num(m.n / 1e3, 0) + ' k', 10)}${pad(num((100 * m.n) / px, 1) + ' %', 9)}${pad(m.transparent ? '-' : num(m.visible / 1e3, 0) + ' k', 10)}${pad(num(m.n ? w / m.n : 0), 9)}${pad(p.tex, 5)}${pad(p.alu, 6)}${m.draws}${p.discard ? ' discard' : ''}`);
  }
}
if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(results));
process.exit(0);

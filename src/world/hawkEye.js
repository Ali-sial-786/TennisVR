// The line-call review replay ("Hawk-Eye" style): the ball's recorded
// flight as a tube, a broadcast camera that follows it, slows into the
// bounce and drops to a top-down close-up of the mark, the ball's footprint
// on the line and the verdict ("OUT 7 MM" / "IN") on a panel.
//
// How it is drawn, and what it costs:
//   - a separate little scene (a stylised court, the trail and the ball) is
//     ONE mesh with ONE ShaderMaterial: the court plane draws the surface,
//     the lines, the footprint ellipse and the judged line's edge
//     analytically; the tube and the ball are positioned in the vertex
//     shader from a uniform array of trajectory nodes (64 vec4). Starting a
//     replay writes uniforms; nothing is uploaded, nothing compiles.
//   - it is rendered into a 512 x 288 render target (4x MSAA) once per frame
//     while the replay shows (1 draw), and the panel in the world is one
//     quad (1 draw per view) that samples it and lays the text over it from
//     a word atlas painted once (the verdict's digits are atlas cells placed
//     by uniforms). Hidden: no draw, no render-target pass.
//   - warm(renderer) initialises the render target and renders the replay
//     scene into it once (its program links, its buffers go up) behind the
//     landing page; main.js calls it at the top of warmGPU, before the
//     texture walk, and the panel itself compiles with the rest of the scene.
//   - per frame: a few uniforms and a camera, no allocation.
//
// In the headset the panel is placed once, 2.3 m in front of where you look
// when the replay starts, a little below eye level, and stays put (a panel
// that follows the head smears); on a monitor it sits in front of the
// camera. presenter.js drives it from the game's 'challenge' / 'review'
// events and the ball trail it records (src/game/review.js BallTrail).
import * as THREE from 'three';
import { COURT, BALL, SURFACES } from '../core/constants.js';

export const HAWK = Object.freeze({
  rt: { w: 512, h: 288, samples: 4 },
  nodes: 64,
  tube: { segments: 160, sides: 8 },
  before: 1.15, // s of flight shown before the bounce
  after: 0.16, // ... and after it
  panel: { width: 1.3, dist: 2.3, dropDeg: 5 }, // in the headset: 1.3 m at 2.3 m (~32 degrees wide)
  desk: { dist: 2.0, widthFrac: 0.42, upFrac: 0.16 }, // on a monitor: share of the view's width, raised from the centre
  // the replay's script (s from the challenge)
  fadeIn: 0.35,
  flight: [0.3, 2.7], // the trail grows to the bounce, slowing into it
  afterFlight: [2.7, 3.4], // ... and a little beyond
  zoom: [2.6, 3.9], // the camera drops to the mark
  hold: 2.2, // s the verdict stays up
  fadeOut: 0.4,
});

const SLOTS = 10;
const ASPECT = HAWK.rt.h / HAWK.rt.w;
// The panel's words (round 9: every word >= 1.0 deg of cap height at
// HAWK.panel.dist, docs/dev/reports/ui.md "Text sizes"): the atlas's cells
// (px tall, the font in them) and each word's height as a share of the
// panel's height. tag: CHALLENGE / REVIEW; called: CALLED OUT / IN;
// umpire: OVERTURNED / CALL STANDS; verdict: OUT / IN; digits: the mm and MM.
export const HAWK_TEXT = Object.freeze({
  big: Object.freeze({ cell: 124, font: 100 }),
  small: Object.freeze({ cell: 84, font: 50 }),
  tag: 0.135,
  called: 0.135,
  umpire: 0.135,
  verdict: 0.2,
  digits: 0.13,
});

// The word atlas: white glyphs on transparent, painted once.
const ATLAS_W = 1024;
const ATLAS_H = 512;
const BIG = ['OUT', 'IN', 'MM', '#', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const SMALL = ['CHALLENGE', 'REVIEW', 'CALLED OUT', 'CALLED IN', 'OVERTURNED', 'CALL STANDS'];

// Court colours of the replay graphic per surface (inside the lines / around).
const COURT_COLOURS = Object.freeze({
  hard: [0x2f5f9e, 0x3c7a55],
  clay: [0xc0643a, 0xa9572f],
  grass: [0x4f8f3a, 0x46802f],
});

const VERT = /* glsl */ `
uniform vec4 uNodes[${HAWK.nodes}];
uniform float uCount;
uniform float uHead;
uniform float uRadius;
attribute float aKind;
attribute vec2 aParam;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vKind;
varying float vU;

vec3 nodeAt(float f) {
  f = clamp(f, 0.0, uCount - 1.0);
  float i = floor(f);
  int a = int(i);
  int b = int(min(i + 1.0, uCount - 1.0));
  return mix(uNodes[a].xyz, uNodes[b].xyz, f - i);
}

void main() {
  vKind = aKind;
  vec3 p = position;
  vec3 n = vec3(0.0, 1.0, 0.0);
  float last = uCount - 1.0;
  vU = 0.0;
  if (aKind > 0.5 && aKind < 1.5) {
    // the trail: a tube along the nodes up to the head
    float f = aParam.x * uHead * last;
    vec3 c = nodeAt(f);
    vec3 t = nodeAt(f + 0.35) - nodeAt(f - 0.35);
    t = length(t) > 1e-5 ? normalize(t) : vec3(0.0, 0.0, 1.0);
    vec3 s = cross(t, vec3(0.0, 1.0, 0.0));
    s = length(s) > 1e-3 ? normalize(s) : vec3(1.0, 0.0, 0.0);
    vec3 u = cross(s, t);
    float a = aParam.y;
    n = cos(a) * s + sin(a) * u;
    float r = uHead > 0.002 ? uRadius : 0.0;
    p = c + n * r;
    vU = aParam.x;
  } else if (aKind > 1.5) {
    // the ball at the head
    vec3 c = nodeAt(uHead * last);
    n = normalize(position);
    p = c + position * (uHead > 0.002 ? ${BALL.radius.toFixed(4)} * 1.02 : 0.0);
  }
  vWorld = p;
  vNormal = n;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uIn;
uniform vec3 uOut;
uniform vec4 uFoot;     // x, z, a, b
uniform vec3 uFootDir;  // ux, uz, alpha
uniform vec4 uEdge;     // axis (0: x = value, 1: z = value), value, outward, alpha
varying vec3 vWorld;
varying vec3 vNormal;
varying float vKind;
varying float vU;

const float HL = ${COURT.halfLength.toFixed(4)};
const float SH = ${COURT.singlesHalf.toFixed(4)};
const float DH = ${COURT.doublesHalf.toFixed(4)};
const float SL = ${COURT.serviceLine.toFixed(4)};
const float LW = ${COURT.lineWidth.toFixed(4)};
const float BW = ${COURT.baselineWidth.toFixed(4)};
const float CM = ${COURT.centreMark.toFixed(4)};

// 1 inside [lo, hi] (anti-aliased by the pixel footprint w)
float band(float v, float lo, float hi, float w) {
  return smoothstep(lo - w, lo + w, v) * (1.0 - smoothstep(hi - w, hi + w, v));
}

float lines(vec2 p, float w) {
  float ax = abs(p.x);
  float az = abs(p.y);
  float m = 0.0;
  float alongLen = 1.0 - smoothstep(HL - w, HL + w, az);
  float alongWide = 1.0 - smoothstep(DH - w, DH + w, ax);
  m = max(m, band(az, HL - BW, HL, w) * alongWide);                    // baselines
  m = max(m, band(ax, SH - LW, SH, w) * alongLen);                      // singles sidelines
  m = max(m, band(ax, DH - LW, DH, w) * alongLen);                      // doubles sidelines
  m = max(m, band(az, SL - LW, SL, w) * (1.0 - smoothstep(SH - w, SH + w, ax))); // service lines
  m = max(m, band(p.x, -0.5 * LW, 0.5 * LW, w) * (1.0 - smoothstep(SL - w, SL + w, az))); // centre service line
  m = max(m, band(p.x, -0.5 * LW, 0.5 * LW, w) * band(az, HL - CM, HL, w)); // centre marks
  return m;
}

void main() {
  vec3 col;
  if (vKind < 0.5) {
    vec2 p = vWorld.xz;
    float w = max(fwidth(p.x), fwidth(p.y)) * 0.75;
    float inside = band(abs(p.x), -1.0, DH, w) * band(abs(p.y), -1.0, HL, w);
    col = mix(uOut, uIn, inside);
    col = mix(col, vec3(0.93, 0.95, 0.97), lines(p, w));
    // the judged line's outer edge: a bright hairline (the measurement's zero)
    float e = uEdge.x < 0.5 ? p.x : p.y;
    float edgeD = abs(e - uEdge.y);
    col = mix(col, vec3(1.0, 0.86, 0.25), uEdge.w * (1.0 - smoothstep(0.0012, 0.0012 + 2.0 * w, edgeD)));
    // the footprint: a dark compressed-ball mark with a lighter rim
    vec2 d = p - uFoot.xy;
    vec2 u = uFootDir.xy;
    vec2 q = vec2(dot(d, u), dot(d, vec2(-u.y, u.x)));
    float r = length(q / uFoot.zw);
    float fw = w / max(1e-4, min(uFoot.z, uFoot.w));
    float fill = 1.0 - smoothstep(1.0 - fw, 1.0 + fw, r);
    float rim = band(r, 0.86, 1.0, fw);
    vec3 mark = mix(vec3(0.16, 0.2, 0.17), vec3(0.85, 0.95, 0.4), rim);
    col = mix(col, mark, fill * uFootDir.z * 0.92);
  } else {
    vec3 L = normalize(vec3(0.35, 0.85, 0.4));
    float lam = 0.45 + 0.55 * max(0.0, dot(normalize(vNormal), L));
    if (vKind < 1.5) {
      // the trail: brighter toward the ball
      vec3 c = mix(vec3(0.55, 0.62, 0.7), vec3(0.98, 0.98, 0.92), smoothstep(0.0, 1.0, vU));
      col = c * lam;
    } else {
      col = vec3(0.86, 0.95, 0.25) * lam;
    }
  }
  gl_FragColor = linearToOutputTexel(vec4(col, 1.0));
}
`;

const PANEL_FRAG = /* glsl */ `
uniform sampler2D tView;
uniform sampler2D tAtlas;
uniform float uOpacity;
uniform vec2 uSize;               // panel size (m)
uniform vec4 uSlotRect[${SLOTS}]; // panel uv x0, y0, x1, y1
uniform vec4 uSlotUV[${SLOTS}];   // atlas uv u0, v0, u1, v1
uniform vec4 uSlotTint[${SLOTS}];
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * uSize;
  vec2 h = 0.5 * uSize;
  float rad = 0.022;
  vec2 q = abs(p) - h + rad;
  float sd = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rad;
  if (sd > 0.0) discard;
  vec3 col = texture2D(tView, vUv).rgb;
  for (int i = 0; i < ${SLOTS}; i++) {
    vec4 r = uSlotRect[i];
    vec4 t = uSlotTint[i];
    if (t.a <= 0.0 || vUv.x < r.x || vUv.x > r.z || vUv.y < r.y || vUv.y > r.w) continue;
    vec2 f = (vUv - r.xy) / (r.zw - r.xy);
    vec4 a = texture2D(tAtlas, mix(uSlotUV[i].xy, uSlotUV[i].zw, f));
    col = mix(col, t.rgb, a.a * t.a);
  }
  // a thin rim
  col = mix(col, vec3(0.85, 0.9, 0.98), 0.55 * (1.0 - smoothstep(0.0, 0.004, -sd)));
  gl_FragColor = linearToOutputTexel(vec4(col, uOpacity));
}
`;

const PANEL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const lerp = (a, b, t) => a + (b - a) * t;
const GRAVITY = 9.81;
const _cr = [0, 0, 0, 0];
// uniform Catmull-Rom between p1 and p2
const catmullRom = (p0, p1, p2, p3, t) => {
  const t2 = t * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - p2 + 3 * p3) * t2 * t);
};

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _k0 = new THREE.Vector3();
const _k1 = new THREE.Vector3();
const _k2 = new THREE.Vector3();
const _l0 = new THREE.Vector3();
const _l1 = new THREE.Vector3();
const _up = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _q = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();

export class HawkEye {
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(HAWK.rt.w, HAWK.rt.h, { samples: HAWK.rt.samples, colorSpace: THREE.SRGBColorSpace, depthBuffer: true, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.rt.texture.name = 'hawk-eye-view';
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1220);
    this.camera = new THREE.PerspectiveCamera(40, HAWK.rt.w / HAWK.rt.h, 0.05, 120);

    // the replay scene: one mesh (court plane, trail tube, ball)
    this.nodes = [];
    for (let i = 0; i < HAWK.nodes; i++) this.nodes.push(new THREE.Vector4());
    this.uniforms = {
      uNodes: { value: this.nodes },
      uCount: { value: 2 },
      uHead: { value: 0 },
      uRadius: { value: BALL.radius },
      uIn: { value: new THREE.Color(COURT_COLOURS.hard[0]) },
      uOut: { value: new THREE.Color(COURT_COLOURS.hard[1]) },
      uFoot: { value: new THREE.Vector4(0, 0, 0.04, 0.02) },
      uFootDir: { value: new THREE.Vector3(0, 1, 0) },
      uEdge: { value: new THREE.Vector4(0, 0, 1, 0) },
    };
    this.material = new THREE.ShaderMaterial({ name: 'hawk-eye-replay', vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms, toneMapped: false });
    this.mesh = new THREE.Mesh(buildReplayGeometry(), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.name = 'hawk-eye-replay';
    this.scene.add(this.mesh);

    // the panel in the world
    this.atlas = paintAtlas();
    this.slotRect = [];
    this.slotUV = [];
    this.slotTint = [];
    for (let i = 0; i < SLOTS; i++) {
      this.slotRect.push(new THREE.Vector4());
      this.slotUV.push(new THREE.Vector4());
      this.slotTint.push(new THREE.Vector4());
    }
    this.panelUniforms = {
      tView: { value: this.rt.texture },
      tAtlas: { value: this.atlas.texture },
      uOpacity: { value: 0 },
      uSize: { value: new THREE.Vector2(1, ASPECT) },
      uSlotRect: { value: this.slotRect },
      uSlotUV: { value: this.slotUV },
      uSlotTint: { value: this.slotTint },
    };
    this.panelMaterial = new THREE.ShaderMaterial({ name: 'hawk-eye-panel', vertexShader: PANEL_VERT, fragmentShader: PANEL_FRAG, uniforms: this.panelUniforms, transparent: true, depthWrite: false, toneMapped: false });
    this.panelMaterial.userData.textures = [this.atlas.texture]; // warmGPU uploads it
    this.panel = new THREE.Mesh(new THREE.PlaneGeometry(1, ASPECT), this.panelMaterial);
    this.panel.name = 'hawk-eye-panel';
    this.panel.renderOrder = 898; // just before the caption
    this.panel.frustumCulled = false;
    this.object3D = new THREE.Group();
    this.object3D.name = 'hawk-eye';
    this.object3D.add(this.panel);
    this.object3D.visible = false;

    this.active = false;
    this.t = 0;
    this.revealAt = Infinity;
    this.endAt = Infinity;
    this.hold = false; // debug / screenshots: the clock stands still
    this.timeScale = 1;
    this.renders = 0; // render-target passes (one draw each)
    this.warmed = false;
    this.info = null; // the replay in progress: {by, auto, called, in, mm, line}
    // the shot's geometry (set by start)
    this._b = new THREE.Vector3();
    this._p0 = new THREE.Vector3();
    this._dir = new THREE.Vector3(0, 0, -1);
    this._out = new THREE.Vector3(0, 0, -1); // across the judged line, outward
    this._tStart = 0;
    this._tb = 0;
    this._tEnd = 0;
    this._kb = 0;
    this._placed = false;
  }

  // Before play: the render target exists and the replay program is linked
  // and its buffers uploaded (one render into the target).
  warm(renderer) {
    if (!renderer || this.warmed) return;
    this.warmed = true;
    renderer.initRenderTarget(this.rt);
    this._render(renderer);
    this.renders = 0;
  }

  // A replay: ev is the game's 'challenge' event, clip the recorded flight
  // (review.js makeClip: n samples (t, x, y, z) round the bounce).
  start(ev, clip) {
    const b = ev.bounce;
    this._b.set(b.x, BALL.radius, b.z);
    this._buildNodes(clip, b);
    const fp = ev.footprint;
    this.uniforms.uFoot.value.set(fp.x, fp.z, fp.a, fp.b);
    this.uniforms.uFootDir.value.set(fp.ux, fp.uz, 0);
    const e = ev.lineEdge;
    this.uniforms.uEdge.value.set(e.axis === 'x' ? 0 : 1, e.value, e.outward, 0);
    this._out.set(e.axis === 'x' ? e.outward : 0, 0, e.axis === 'z' ? e.outward : 0);
    this._dir.set(fp.ux, 0, fp.uz);
    if (this._dir.lengthSq() < 1e-6) this._dir.set(0, 0, -1);
    const col = COURT_COLOURS[SURFACES[ev.surface] ? ev.surface : 'hard'] || COURT_COLOURS.hard;
    this.uniforms.uIn.value.set(col[0]);
    this.uniforms.uOut.value.set(col[1]);
    this.uniforms.uHead.value = 0;
    this.info = { by: ev.by, auto: !!ev.auto, called: ev.called, in: ev.in, mm: Math.max(1, Math.round(Math.abs(ev.gap) * 1000)), line: ev.line, revealed: false };
    this._layout(false);
    this.active = true;
    this.t = 0;
    this.revealAt = ev.reveal ?? 4.6;
    this.endAt = Infinity;
    this._placed = false;
    this.object3D.visible = true;
    this.panelUniforms.uOpacity.value = 0;
  }

  // The verdict is in (the game's 'review' event): show it now.
  reveal(ev = null) {
    if (!this.active) return;
    if (ev && this.info) {
      this.info.in = ev.in;
      this.info.mm = ev.mm ?? this.info.mm;
      this.info.overturned = !!ev.overturned;
    }
    this.info.revealed = true;
    if (this.t < this.revealAt) this.t = Math.max(this.t, this.revealAt); // skipped: jump to the close-up
    this.endAt = this.t + HAWK.hold;
    this._layout(true);
  }

  // Off at once (a point is starting, a new game).
  stop() {
    this.active = false;
    this.object3D.visible = false;
    this.panelUniforms.uOpacity.value = 0;
    this.info = null;
  }

  // dt: s; camera: the viewer (the XR camera in a session); vr: placed once
  // in the world (else in front of the camera); renderer: renders the replay
  // view into its target (none in Node tests).
  update(dt, camera, vr, renderer) {
    if (!this.active) return;
    if (!this.hold) this.t += dt * this.timeScale;
    const t = this.t;
    if (t >= this.endAt + HAWK.fadeOut) {
      this.stop();
      return;
    }
    const fade = Math.min(1, t / HAWK.fadeIn) * (t > this.endAt ? 1 - (t - this.endAt) / HAWK.fadeOut : 1);
    this.panelUniforms.uOpacity.value = Math.max(0, fade);
    this._place(camera, vr, fade);
    this._animate(t);
    if (renderer) this._render(renderer);
  }

  // Jump the replay clock (debug / screenshots).
  seek(t) {
    this.t = t;
    if (t >= this.revealAt && this.info && !this.info.revealed) this.reveal(null);
  }

  // ------------------------------------------------------------ internals --

  _render(renderer) {
    const xr = renderer.xr;
    const xrOn = xr.enabled;
    const prev = renderer.getRenderTarget();
    xr.enabled = false; // the replay camera, not the headset's
    renderer.setRenderTarget(this.rt);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(prev);
    xr.enabled = xrOn;
    this.renders++;
  }

  // Resample the clip into the node array, the bounce an exact node. Between
  // recorded samples a Catmull-Rom curve (never blended across the bounce,
  // so its corner stays sharp); before the first sample and after the last
  // one the flight is rebuilt from the bounce's own velocities (an OUT call
  // ends the point at the bounce: the recording may stop there).
  _buildNodes(clip, b) {
    const N = HAWK.nodes;
    const d = clip && clip.valid ? clip.data : null;
    const n = clip && clip.valid ? clip.n : 0;
    const tb = clip && clip.valid ? clip.bounceT : 0;
    let t0 = tb - HAWK.before;
    const t1 = tb + HAWK.after;
    if (n >= 2) t0 = Math.max(t0, Math.min(d[0], tb - 0.25));
    const first = n >= 2 ? d[0] : Infinity;
    const last = n >= 2 ? d[(n - 1) * 4] : -Infinity;
    const kb = Math.max(1, Math.min(N - 2, Math.round(((N - 1) * (tb - t0)) / (t1 - t0))));
    this._kb = kb;
    this._tStart = t0;
    this._tb = tb;
    this._tEnd = t1;
    let j = 0;
    for (let i = 0; i < N; i++) {
      const t = i <= kb ? lerp(t0, tb, i / kb) : lerp(tb, t1, (i - kb) / (N - 1 - kb));
      const v = this.nodes[i];
      if (i === kb) {
        v.set(b.x, BALL.radius, b.z, t); // the bounce exactly
        continue;
      }
      if (t < first || t > last) {
        // no samples here: a drag-free arc from the bounce
        const vel = t < tb ? b.vin : b.vout;
        const dt = t - tb;
        if (vel) v.set(b.x + vel.x * dt, Math.max(BALL.radius, BALL.radius + vel.y * dt - 0.5 * GRAVITY * dt * dt), b.z + vel.z * dt, t);
        else v.set(b.x, BALL.radius, b.z, t);
        continue;
      }
      while (j < n - 2 && d[(j + 1) * 4] < t) j++;
      const ta = d[j * 4];
      const tc = d[(j + 1) * 4];
      const f = tc > ta ? Math.min(1, Math.max(0, (t - ta) / (tc - ta))) : 0;
      // neighbours on the same side of the bounce, else mirrored (a straight end)
      const side = (k) => (k >= 0 && k < n && (d[k * 4] <= tb + 2e-3) === (t <= tb) ? k : -1); // 2 ms: the float32 clock of a long match
      const kp = side(j - 1);
      const kn = side(j + 2);
      for (let c = 1; c <= 3; c++) {
        const p1 = d[j * 4 + c];
        const p2 = d[(j + 1) * 4 + c];
        const p0 = kp >= 0 ? d[kp * 4 + c] : 2 * p1 - p2;
        const p3 = kn >= 0 ? d[kn * 4 + c] : 2 * p2 - p1;
        _cr[c] = catmullRom(p0, p1, p2, p3, f);
      }
      v.set(_cr[1], Math.max(BALL.radius, _cr[2]), _cr[3], t);
    }
    this.uniforms.uCount.value = N;
    this._p0.set(this.nodes[0].x, this.nodes[0].y, this.nodes[0].z);
  }

  // node parameter (0..1) of clip time t
  _param(t) {
    const N1 = HAWK.nodes - 1;
    if (t <= this._tb) return (this._kb * Math.max(0, (t - this._tStart) / Math.max(1e-6, this._tb - this._tStart))) / N1;
    return (this._kb + (N1 - this._kb) * Math.min(1, (t - this._tb) / Math.max(1e-6, this._tEnd - this._tb))) / N1;
  }

  _animate(t) {
    const H = HAWK;
    // the trail: to the bounce, slowing into it, then a little beyond
    let ct;
    if (t < H.afterFlight[0]) {
      const p = Math.min(1, Math.max(0, (t - H.flight[0]) / (H.flight[1] - H.flight[0])));
      ct = lerp(this._tStart, this._tb, 1 - Math.pow(1 - p, 2.2));
    } else {
      const p = Math.min(1, (t - H.afterFlight[0]) / (H.afterFlight[1] - H.afterFlight[0]));
      ct = lerp(this._tb, this._tEnd, p * (2 - p));
    }
    this.uniforms.uHead.value = Math.max(0.003, this._param(ct));
    // the mark appears as the ball lands, the line's edge for the close-up
    this.uniforms.uFootDir.value.z = Math.min(1, Math.max(0, (ct - this._tb + 0.02) / 0.15));
    this.uniforms.uEdge.value.w = smooth(H.zoom[0] + 0.4, H.zoom[1], t);

    // the camera: high behind the shot, down beside the bounce, then over the mark
    const B = this._b;
    const dir = this._dir;
    _w.set(-dir.z, 0, dir.x); // sideways
    _k0.copy(this._p0).addScaledVector(dir, -5.5).addScaledVector(_w, 2.5);
    _k0.y = Math.max(5.5, this._p0.y + 3.5);
    _k1.copy(B).addScaledVector(dir, -2.4).addScaledVector(_w, 1.0);
    _k1.y = 1.05;
    // the close-up frames the mark and the line between them when both fit
    // (up to 12 cm apart; else the mark), a little high so the verdict box
    // below covers neither
    const E = this.uniforms.uEdge.value;
    const along = E.y - (E.x < 0.5 ? B.x : B.z);
    const half = Math.abs(along) <= 0.12 ? 0.5 * along : 0;
    _mid.set(E.x < 0.5 ? half : 0, 0, E.x < 0.5 ? 0 : half).addScaledVector(this._out, -0.035);
    _k2.copy(B).add(_mid).addScaledVector(this._out, -0.12);
    _k2.y = 0.62;
    const a = smooth(H.flight[0], H.flight[1], t);
    const z = smooth(H.zoom[0], H.zoom[1], t);
    // the trail thins for the close-up, so the mark under it shows
    this.uniforms.uRadius.value = BALL.radius * (1 - 0.65 * z);
    _v.copy(_k0).lerp(_k1, a).lerp(_k2, z);
    // look: from the middle of the flight to the bounce
    _l0.copy(this._p0).lerp(B, 0.6);
    _l1.copy(B).addScaledVector(_mid, z);
    const look = smooth(H.flight[0], H.flight[1] * 0.8, t);
    _l0.lerp(_l1, look);
    // up: the world's, turning to "out is up" as the view looks straight down
    _up.copy(Y).lerp(this._out, z).normalize();
    const cam = this.camera;
    cam.position.copy(_v);
    cam.up.copy(_up);
    cam.lookAt(_l0);
    cam.fov = lerp(lerp(46, 34, a), 26, z);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  // The panel's place: fixed in the world in the headset, in front of the
  // camera on a monitor.
  _place(camera, vr, fade) {
    const o = this.object3D;
    const s = 0.92 + 0.08 * fade;
    if (vr) {
      if (!this._placed) {
        this._placed = true;
        const e = camera.matrixWorld.elements;
        _v.set(e[12], e[13], e[14]);
        _w.set(-e[8], 0, -e[10]);
        if (_w.lengthSq() < 1e-6) _w.set(0, 0, -1);
        _w.normalize();
        const P = HAWK.panel;
        o.position.copy(_v).addScaledVector(_w, P.dist);
        o.position.y = _v.y - Math.tan((P.dropDeg * Math.PI) / 180) * P.dist;
        o.rotation.set(0, Math.atan2(-_w.x, -_w.z), 0);
        this._width = P.width;
      }
      o.scale.setScalar(this._width * s);
    } else {
      const D = HAWK.desk;
      const fov = ((camera.fov || 50) * Math.PI) / 180;
      const hh = Math.tan(fov / 2) * D.dist;
      const ww = hh * (camera.aspect || 16 / 9);
      camera.getWorldPosition(_v);
      camera.getWorldQuaternion(_q);
      o.position.set(0, hh * D.upFrac * 2, -D.dist).applyQuaternion(_q).add(_v);
      o.quaternion.copy(_q);
      o.scale.setScalar(2 * ww * D.widthFrac * s);
    }
    o.updateMatrixWorld();
  }

  // The text over the view: the header tag and the call / verdict box.
  _layout(revealed) {
    const A = this.atlas;
    const info = this.info;
    for (let i = 0; i < SLOTS; i++) this.slotTint[i].set(0, 0, 0, 0);
    let k = 0;
    const put = (cell, x0, y0, x1, y1, color, alpha = 1) => {
      const c = A.cells[cell];
      this.slotRect[k].set(x0, y0, x1, y1);
      this.slotUV[k].set(c.u0, c.v0, c.u1, c.v1);
      _c.set(color);
      this.slotTint[k].set(_c.r, _c.g, _c.b, alpha);
      k++;
    };
    // a word in a box of height h (panel uv), x from its left edge; returns its right edge
    const word = (cell, x, yc, h, color, alpha = 1) => {
      const c = A.cells[cell];
      const w = (h * c.aspect) * ASPECT; // uv width (the panel is 1 x ASPECT)
      put(cell, x, yc - h / 2, x + w, yc + h / 2, color, alpha);
      return x + w;
    };
    // header: a dark tag top-left with CHALLENGE or REVIEW (as wide as its word)
    const T = HAWK_TEXT;
    const tagCell = info && info.auto ? 'REVIEW' : 'CHALLENGE';
    const tagW = T.tag * A.cells[tagCell].aspect * ASPECT;
    put('#', 0.02, 0.825, 0.045 + tagW + 0.02, 0.99, 0x081020, 0.78);
    word(tagCell, 0.045, 0.9075, T.tag, 0xd9f23e);
    if (!info) return;
    if (!revealed) {
      // the call being reviewed
      const cell = info.called === 'OUT' ? 'CALLED OUT' : 'CALLED IN';
      const c = A.cells[cell];
      const h = T.called;
      const w = h * c.aspect * ASPECT;
      put('#', 0.5 - w / 2 - 0.03, 0.025, 0.5 + w / 2 + 0.03, 0.195, 0x081020, 0.8);
      word(cell, 0.5 - w / 2, 0.11, h, 0xffffff);
      return;
    }
    // the verdict: OUT 7 MM in red, IN in green
    const isIn = !!info.in;
    const h = T.verdict;
    const digits = isIn ? '' : String(Math.min(999, info.mm));
    let wTotal = A.cells[isIn ? 'IN' : 'OUT'].aspect * h * ASPECT;
    const dh = T.digits;
    if (!isIn) {
      wTotal += 0.03;
      for (const ch of digits) wTotal += A.cells[ch].aspect * dh * ASPECT;
      wTotal += 0.012 + A.cells.MM.aspect * dh * ASPECT;
    }
    const x0 = 0.5 - wTotal / 2;
    put('#', x0 - 0.035, 0.02, x0 + wTotal + 0.035, 0.25, isIn ? 0x1f8f4a : 0xc8372d, 0.92);
    let x = word(isIn ? 'IN' : 'OUT', x0, 0.135, h, 0xffffff);
    if (!isIn) {
      x += 0.03;
      for (const ch of digits) x = word(ch, x, 0.125, dh, 0xffffff);
      word('MM', x + 0.012, 0.125, dh, 0xffffff); // (round 9: as tall as the digits: 0.65 deg was too small)
    }
    // what the umpire does with it
    if (!info.auto && k < SLOTS - 1) {
      const cell = info.overturned ? 'OVERTURNED' : 'CALL STANDS';
      const c = A.cells[cell];
      const hh = T.umpire;
      const w = hh * c.aspect * ASPECT;
      put('#', 0.98 - w - 0.04, 0.825, 0.98, 0.99, 0x081020, 0.78);
      word(cell, 0.98 - w - 0.02, 0.9075, hh, info.overturned ? 0xffd54a : 0xffffff);
    }
  }

  dispose() {
    this.rt.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.panelMaterial.dispose();
    this.panel.geometry.dispose();
    this.atlas.texture.dispose();
  }
}

// One geometry for the replay scene: the court plane (4 vertices, kind 0),
// the trail tube (kind 1: aParam = (u along, angle)), the ball (kind 2: a
// unit sphere placed in the shader).
function buildReplayGeometry() {
  const S = HAWK.tube.segments;
  const R = HAWK.tube.sides;
  const sphere = new THREE.SphereGeometry(1, 14, 10);
  const sp = sphere.attributes.position;
  const sIdx = sphere.index.array;
  const nCourt = 4;
  const nTube = (S + 1) * (R + 1);
  const nBall = sp.count;
  const total = nCourt + nTube + nBall;
  const pos = new Float32Array(total * 3);
  const kind = new Float32Array(total);
  const param = new Float32Array(total * 2);
  const idx = [];
  // court plane, generous round the court
  const X = COURT.doublesHalf + 6;
  const Z = COURT.halfLength + 7;
  const corners = [-X, -Z, X, -Z, X, Z, -X, Z];
  for (let i = 0; i < 4; i++) {
    pos[i * 3] = corners[i * 2];
    pos[i * 3 + 1] = 0;
    pos[i * 3 + 2] = corners[i * 2 + 1];
  }
  idx.push(0, 2, 1, 0, 3, 2);
  // tube
  let o = nCourt;
  for (let i = 0; i <= S; i++) {
    for (let j = 0; j <= R; j++) {
      const v = o + i * (R + 1) + j;
      kind[v] = 1;
      param[v * 2] = i / S;
      param[v * 2 + 1] = (j / R) * Math.PI * 2;
    }
  }
  for (let i = 0; i < S; i++) {
    for (let j = 0; j < R; j++) {
      const a = o + i * (R + 1) + j;
      const b = a + R + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  // ball
  o += nTube;
  for (let i = 0; i < nBall; i++) {
    pos[(o + i) * 3] = sp.getX(i);
    pos[(o + i) * 3 + 1] = sp.getY(i);
    pos[(o + i) * 3 + 2] = sp.getZ(i);
    kind[o + i] = 2;
  }
  for (let i = 0; i < sIdx.length; i++) idx.push(o + sIdx[i]);
  sphere.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  g.setAttribute('aParam', new THREE.BufferAttribute(param, 2));
  g.setIndex(idx);
  return g;
}

// The word atlas: BIG words on the top half, SMALL on the bottom, and a
// solid cell ('#') for the boxes. cells[word] = {u0, v0, u1, v1, aspect}.
function paintAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const g = canvas.getContext('2d');
  const cells = {};
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
  g.clearRect(0, 0, ATLAS_W, ATLAS_H);
  g.fillStyle = '#ffffff';
  g.textBaseline = 'middle';
  // pack the words left to right, wrapping to a new row of height h
  let y = 0;
  const pack = (words, h, size, weight) => {
    let x = 4;
    g.font = `${weight} ${size}px ${FONT}`;
    for (const w of words) {
      const cw = w === '#' ? 48 : Math.ceil(g.measureText(w).width) + 8;
      if (x + cw > ATLAS_W - 4) {
        x = 4;
        y += h;
      }
      if (y + h > ATLAS_H) throw new Error(`hawkEye atlas: no room for ${w}`);
      if (w === '#') {
        g.fillRect(x + 2, y + 2, cw - 4, h - 4);
        // sample the middle of the block only (no soft edges); v: the texture is flipped (flipY), the canvas top is v = 1
        cells[w] = { u0: (x + 12) / ATLAS_W, u1: (x + cw - 12) / ATLAS_W, v0: 1 - (y + h - 12) / ATLAS_H, v1: 1 - (y + 12) / ATLAS_H, aspect: 1 };
      } else {
        g.fillText(w, x + 4, y + h / 2 + size * 0.04);
        cells[w] = { u0: (x + 1) / ATLAS_W, u1: (x + cw - 1) / ATLAS_W, v0: 1 - (y + h - 1) / ATLAS_H, v1: 1 - (y + 1) / ATLAS_H, aspect: (cw - 2) / (h - 2) };
      }
      x += cw + 6;
    }
    y += h;
  };
  pack(BIG, HAWK_TEXT.big.cell, HAWK_TEXT.big.font, 900);
  pack(SMALL, HAWK_TEXT.small.cell, HAWK_TEXT.small.font, 800);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.name = 'hawk-eye-words';
  return { canvas, texture, cells };
}

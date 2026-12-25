// Ball marks and clay dust in ONE instanced draw: a ring buffer of 24 skid
// decals, the Play style's landing ring, and a small pool of dust puffs as
// camera-facing quads animated entirely in the vertex shader (the instance id
// says which is which). They read their per-mark / per-puff data from uniform
// arrays and fade from a time uniform: update() writes two floats, a bounce
// writes a few uniform values, and no vertex buffer is ever re-uploaded after
// the first draw. While nothing is alive (no mark, ring or puff: between
// points on a hard court, before the first bounce) the mesh is not drawn at
// all.
//
// The landing ring (src/game/assist.js) is a soft ring on the court where the
// opponent's ball will bounce. ring(x, z, seconds) shows it (it fades in,
// tightens as the ball comes, and fades out at the bounce), ringOff() fades it
// now. Like the marks it is a few uniform values: no extra draw call, no
// buffer upload, no allocation, and warmGPU() compiles it with the marks.
import * as THREE from 'three';
import { makeCanvas, canvasTexture, makeRng } from './textures.js';

const MAX_MARKS = 24;
// The landing ring's look: radius when it appears and at the bounce (m),
// strength (alpha), colour (a soft warm white that reads on all three courts).
export const RING = Object.freeze({ from: 0.6, to: 0.3, strength: 0.6, color: 0xfff3c4 });
const PUFFS = 6;
const PER_PUFF = 8;
const PUFF_BOUNCE = 0.5; // a ball's bounce raises a smaller puff than a sliding foot

function markTexture() {
  const W = 64;
  const H = 192;
  const c = makeCanvas(W, H);
  const g = c.getContext('2d');
  const rng = makeRng(5);
  // elongated oval: soft body, slightly stronger rim, streaks along the skid
  g.translate(W / 2, H / 2);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, W / 2);
  gr.addColorStop(0, 'rgba(255,255,255,0.75)');
  gr.addColorStop(0.75, 'rgba(255,255,255,0.9)');
  gr.addColorStop(0.92, 'rgba(255,255,255,0.5)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.save();
  g.scale(1, H / W);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, W / 2, 0, Math.PI * 2);
  g.fill();
  g.restore();
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgba(0,0,0,${0.15 + rng() * 0.3})`;
    g.fillRect((rng() - 0.5) * W * 0.8, (rng() - 0.5) * H * 0.9, 1 + rng() * 2, 10 + rng() * 40);
  }
  return canvasTexture(c, { anisotropy: 4 });
}

// A soft, lumpy wisp (a few overlapping soft blobs, not one disc): the dust
// cluster's quads use it at different sizes and turns.
function puffTexture() {
  const N = 64;
  const c = makeCanvas(N, N);
  const g = c.getContext('2d');
  const rng = makeRng(17);
  for (let i = 0; i < 6; i++) {
    const r = N * (0.18 + 0.16 * rng());
    const x = N / 2 + (rng() - 0.5) * N * 0.36;
    const y = N / 2 + (rng() - 0.5) * N * 0.36;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(255,255,255,${0.55 + 0.3 * rng()})`);
    gr.addColorStop(0.6, 'rgba(255,255,255,0.2)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, N, N);
  }
  // nothing at the quad's edge (no visible square)
  g.globalCompositeOperation = 'destination-in';
  const m = g.createRadialGradient(N / 2, N / 2, N * 0.3, N / 2, N / 2, N / 2);
  m.addColorStop(0, 'rgba(255,255,255,1)');
  m.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = m;
  g.fillRect(0, 0, N, N);
  return canvasTexture(c, { anisotropy: 1 });
}

const MARK_LOOK = {
  hard: { color: 0xe4e6d2, alpha: 0.22, life: 3.5, length: 0.1, perSpeed: 0.003 },
  grass: { color: 0x2a4a20, alpha: 0.28, life: 5, length: 0.1, perSpeed: 0.004 },
  clay: { color: 0x7b2d15, alpha: 0.62, life: 45, length: 0.1, perSpeed: 0.0085 },
};

export const MARK_LOOKS = MARK_LOOK;

// Ball marks without per-frame uploads: a mark's place, heading, size,
// strength and birth time live in two uniform arrays (indexed by the
// instance id in the vertex shader), the fade is computed from a time
// uniform. Adding a mark writes 8 floats of uniform data; nothing is ever
// re-uploaded as a buffer, neither per frame nor per bounce (the clay fade
// used to re-upload its fade attribute every frame for the 45 s a mark lives).
// Instances: 0..MAX_MARKS-1 the marks, MAX_MARKS the landing ring, then the
// dust puffs' quads (vKind 0 / 1 / 2). The dust quad is the flat plane's
// corners (x, -z) turned to face the camera, each turned about the view
// axis by its own angle. Round 6: a puff is a small cluster of such
// billboards that spreads over the court AND rises and stacks in the view
// plane, so from a player's eye height (looking along the court) it is a
// soft cloud, not a thin smear on the court; each quad fades in over 50 ms.
const markVert = /* glsl */ `
attribute vec4 aSeed; // dust quads: dir xz, rise, size (zero for marks and ring)
uniform vec4 uMarkA[${MAX_MARKS}]; // x, z, yaw, birth time
uniform vec4 uMarkB[${MAX_MARKS}]; // width, length, strength, 0
uniform vec4 uRing; // landing ring: x, z, shown at, bounce at (marks clock)
uniform vec4 uRingB; // radius at first, radius at the bounce, strength, off at
uniform vec4 uPuff[${PUFFS}]; // dust: x, scale, z, birth time
uniform float uTime;
uniform float uLife;
varying vec2 vUv;
varying float vFade;
varying float vKind;
void main() {
  vUv = uv;
  if (gl_InstanceID > ${MAX_MARKS}) {
    // a dust quad: its puff is (id / PER_PUFF)
    vKind = 2.0;
    int id = gl_InstanceID - ${MAX_MARKS + 1};
    vec4 o = uPuff[id / ${PER_PUFF}];
    float age = uTime - (o.w + float(id % ${PER_PUFF}) * 0.012);
    float life = 1.1;
    float k = clamp(age / life, 0.0, 1.0);
    float alive = step(0.0, age) * step(age, life);
    float spread = 1.0 - exp(-age * 4.5);
    float sc = o.y; // the puff's scale (a ball's bounce ~0.5, a player's slide 1)
    vec3 c = vec3(o.x, 0.02, o.z) + vec3(aSeed.x, 0.0, aSeed.y) * (0.14 + 0.4 * aSeed.z) * spread * sc
           + vec3(0.0, (0.05 + (0.12 + 0.32 * aSeed.z) * (1.0 - exp(-age * 2.6))) * sc, 0.0);
    vec4 mv = modelViewMatrix * vec4(c, 1.0);
    // stacked in the view plane too: a cloud seen side-on, not a smear
    mv.xy += vec2(aSeed.x * 0.14, 0.05 + 0.12 * aSeed.z) * aSeed.w * spread * sc;
    float size = (0.2 + 0.6 * sqrt(k)) * aSeed.w * alive * sc;
    float ang = 6.2831853 * fract(aSeed.x * 3.7 + aSeed.y * 1.9) + age * (aSeed.y > 0.0 ? 0.8 : -0.8);
    vec2 q = vec2(position.x, -position.z);
    mv.xy += vec2(q.x * cos(ang) - q.y * sin(ang), q.x * sin(ang) + q.y * cos(ang)) * size;
    vFade = clamp(age / 0.05, 0.0, 1.0) * (1.0 - k) * (1.0 - k) * 0.65 * alive;
    gl_Position = projectionMatrix * mv;
    return;
  }
  if (gl_InstanceID == ${MAX_MARKS}) {
    // the landing ring
    vKind = 1.0;
    float t0 = uRing.z;
    float tb = uRing.w;
    float tOff = min(tb, uRingB.w);
    float k = clamp((uTime - t0) / max(0.05, tb - t0), 0.0, 1.0);
    vFade = uRingB.z * min(1.0, (uTime - t0) / 0.2) * (1.0 - clamp((uTime - tOff) / 0.35, 0.0, 1.0));
    if (vFade <= 0.0 || uTime < t0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float rad = mix(uRingB.x, uRingB.y, k * k);
    vec3 w = vec3(uRing.x + position.x * 2.0 * rad, 0.003, uRing.y + position.z * 2.0 * rad);
    gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
    return;
  }
  vKind = 0.0;
  vec4 a = uMarkA[gl_InstanceID];
  vec4 b = uMarkB[gl_InstanceID];
  float k = 1.0 - (uTime - a.w) / uLife;
  // hold, then ease out
  vFade = k <= 0.0 ? 0.0 : b.z * min(1.0, k * 1.6);
  if (vFade <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 l = position.xz * b.xy;
  float c = cos(a.z), s = sin(a.z);
  vec3 w = vec3(a.x + l.x * c + l.y * s, 0.002, a.y - l.x * s + l.y * c);
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const markFrag = /* glsl */ `
uniform sampler2D uMap;
uniform sampler2D uPuffMap;
uniform vec3 uColor;
uniform vec3 uRingColor;
uniform vec3 uDustColor;
varying vec2 vUv;
varying float vFade;
varying float vKind;
void main() {
  float a;
  vec3 col = uColor;
  // both maps sampled outside the branches (plain derivatives)
  float mapA = texture2D(uMap, vUv).a;
  float puffA = texture2D(uPuffMap, vUv).a;
  if (vKind > 1.5) {
    // a dust puff
    a = puffA * vFade;
    if (a < 0.004) discard;
    col = uDustColor;
  } else if (vKind > 0.5) {
    // the landing ring: a soft band, a faint fill inside it
    float r = length(vUv - 0.5) * 2.0;
    float band = smoothstep(0.66, 0.8, r) * (1.0 - smoothstep(0.88, 1.0, r));
    a = (band + 0.12 * (1.0 - smoothstep(0.0, 0.8, r))) * vFade;
    col = uRingColor;
    if (a < 0.003) discard;
  } else {
    a = mapA * vFade;
    if (a < 0.003) discard;
  }
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

export function createMarks({ quality = 'high' } = {}) {
  const group = new THREE.Group();
  group.name = 'bounce-marks';

  // dust puffs on clay (6 puffs of 8 quads; not on the light venue)
  const dustOn = quality !== 'low';
  const nDust = dustOn ? PUFFS * PER_PUFF : 0;
  const geo = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1);
  plane.rotateX(-Math.PI / 2); // flat; local z = length direction
  geo.index = plane.index;
  geo.setAttribute('position', plane.attributes.position);
  geo.setAttribute('uv', plane.attributes.uv);
  // the dust quads' seeds (the marks' and the ring's entries stay zero)
  const seed = new Float32Array((MAX_MARKS + 1 + nDust) * 4);
  const rng = makeRng(31);
  for (let i = 0; i < nDust; i++) {
    const a = rng() * Math.PI * 2;
    const o = (MAX_MARKS + 1 + i) * 4;
    seed[o] = Math.cos(a);
    seed[o + 1] = Math.sin(a);
    seed[o + 2] = 0.3 + rng() * 0.7;
    seed[o + 3] = 0.6 + rng() * 0.8;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = MAX_MARKS + 1 + nDust; // + the landing ring + the dust
  const markA = [];
  const markB = [];
  for (let i = 0; i < MAX_MARKS; i++) {
    markA.push(new THREE.Vector4(0, 0, 0, -1e9));
    markB.push(new THREE.Vector4(0, 0, 0, 0));
  }
  const puffs = [];
  for (let i = 0; i < PUFFS; i++) puffs.push(new THREE.Vector4(0, 1, 0, -1e6));
  const uniforms = {
    uMarkA: { value: markA },
    uMarkB: { value: markB },
    uTime: { value: 0 },
    uLife: { value: MARK_LOOK.clay.life },
    uMap: { value: markTexture() },
    uColor: { value: new THREE.Color(MARK_LOOK.clay.color) },
    uRing: { value: new THREE.Vector4(0, 0, -1e9, -1e9) },
    uRingB: { value: new THREE.Vector4(0.55, 0.3, RING.strength, -1e9) },
    uRingColor: { value: new THREE.Color(RING.color) },
    uPuff: { value: puffs },
    uPuffMap: { value: puffTexture() },
    uDustColor: { value: new THREE.Color(0xe9b38c) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: markVert,
    fragmentShader: markFrag,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const marks = new THREE.Mesh(geo, mat);
  marks.name = 'marks';
  marks.frustumCulled = false;
  marks.renderOrder = 1;
  group.add(marks);
  let next = 0;
  let look = MARK_LOOK.clay;
  let surface = 'clay';
  let clock = 0;
  let nextPuff = 0;
  // Until when (marks clock) something may still show: the newest mark's
  // life, the ring's fade-out, the newest puff's 1.1 s (+ the 7 x 12 ms
  // stagger). update() hides the mesh after that, but only once it has been
  // drawn: warmGPU() compiles it and its first draw uploads its buffers,
  // behind the landing page or the menu, never at a bounce in play.
  let marksUntil = -Infinity;
  let ringUntil = -Infinity;
  let dustUntil = -Infinity;
  let drawn = false;
  let few = false; // (perf pass 8: LIGHT.few) nothing but the landing ring
  marks.onBeforeRender = () => {
    drawn = true;
  };
  const SLACK = 0.1; // s: float32 time in the shader, and a frame of margin

  function setSurface(id) {
    surface = MARK_LOOK[id] ? id : 'hard';
    look = MARK_LOOK[surface];
    uniforms.uColor.value.set(look.color);
    uniforms.uLife.value = look.life;
    // existing marks belong to the old surface
    for (let i = 0; i < MAX_MARKS; i++) markA[i].w = -1e9;
    marksUntil = -Infinity;
  }

  // position: Vector3 on the court; speed: impact speed (m/s);
  // velocity (optional): ball velocity, used to orient the skid.
  function add(position, speed = 15, velocity = null) {
    const i = next;
    next = (next + 1) % MAX_MARKS;
    let yaw = 0;
    if (velocity && velocity.x * velocity.x + velocity.z * velocity.z > 1e-6) yaw = Math.atan2(velocity.x, velocity.z);
    const len = Math.min(0.45, look.length + speed * look.perSpeed);
    const width = surface === 'clay' ? 0.068 : 0.06;
    markA[i].set(position.x, position.z, yaw, clock);
    markB[i].set(width, len, look.alpha * THREE.MathUtils.clamp(0.45 + speed / 40, 0.45, 1), 0);
    marksUntil = clock + look.life;
    puff(position, PUFF_BOUNCE);
    if (!few) marks.visible = true;
  }

  // A puff of clay dust at `position` (a bounce, or a player's front foot
  // sliding into the clay): clay only, none on the light venue. scale: the
  // cloud's size (1: a player's slide, ~0.6 m across at its widest).
  function puff(position, scale = 1) {
    if (!dustOn || surface !== 'clay') return;
    const k = nextPuff;
    nextPuff = (nextPuff + 1) % PUFFS;
    puffs[k].set(position.x, scale, position.z, clock);
    dustUntil = clock + 1.1 + PER_PUFF * 0.012;
    if (!few) marks.visible = true;
  }

  function update(dt) {
    clock += dt;
    uniforms.uTime.value = clock;
    marks.visible = !drawn || clock <= Math.max(few ? ringUntil : Math.max(marksUntil, dustUntil), ringUntil) + SLACK;
  }

  // The landing ring at (x, z), the ball bouncing there in `seconds`. Called
  // again for the same ball (a better prediction) it moves without fading
  // in again.
  function ring(x, z, seconds) {
    const r = uniforms.uRing.value;
    const b = uniforms.uRingB.value;
    const showing = b.w > clock && r.z <= clock;
    r.set(x, z, showing ? r.z : clock, clock + Math.max(0.05, seconds));
    b.set(RING.from, RING.to, RING.strength, 1e9);
    ringUntil = r.w + 0.35; // fades out over 0.35 s from the bounce
    marks.visible = true;
  }

  // Fade the ring out now (the ball bounced, or the point is over).
  function ringOff() {
    const b = uniforms.uRingB.value;
    if (b.w > clock) b.w = clock;
    ringUntil = Math.min(ringUntil, Math.min(uniforms.uRing.value.w, b.w) + 0.35);
  }

  function setFew(on) {
    if (on === few) return;
    few = on;
    marks.visible = !on || clock <= ringUntil + SLACK; // (update() hides what has faded)
  }

  return { group, add, puff, update, setSurface, ring, ringOff, few: setFew, uniforms };
}

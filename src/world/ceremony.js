// The trophy moment (round 8): a tournament won (presenter.startCeremony)
// sets a small table with the cup on it out of your reach (round 9: 2.0 m
// away, 38 deg to your off-hand side, turned to you; at 0.8 m straight ahead
// the racket in your hand passed through the cup) and lets
// gold and white confetti fall round you for CEREMONY_LOOK.seconds. It
// replaced round 7's "gold sparks" (the drill targets' burst reused), which
// read as a clump of yellow balls in the sky, and there was no cup.
//
//   the cup    LatheGeometry (foot, stem, bowl, rim) and two handles on a
//              black plinth, on a round table with a white cloth: one
//              mesh, < 800 triangles. Gold with no environment map: the
//              view reflected about the normal picks a sky / ground colour
//              (the session's hemisphere) like a matcap, x a gold tint, plus
//              the sun's highlight; the plinth and the table are lit by the
//              same two colours (a hemisphere and a sun term).
//   confetti   CEREMONY_LOOK.pieces paper quads in ONE mesh (merged, not
//              instanced, so both share one program): each piece's start,
//              place, colour and spin are vertex attributes; the vertex
//              shader drops it at ~1 m/s, sways it and turns it about its
//              own axis (the flutter shows as its face turning to and from
//              the light). Nothing is written per frame but two uniforms.
// Both meshes use ONE ShaderMaterial (one program, compiled at the warm-up:
// presenter.drillObjects), are hidden outside the ceremony (no draw in a
// rally) and cost 2 draws while it lasts.
import * as THREE from 'three';

export const CEREMONY_LOOK = Object.freeze({
  seconds: 7,
  pieces: 520,
  radius: 3.2, // m round you the confetti falls
  top: Object.freeze([3.0, 5.2]), // m: where a piece starts
  fall: 1.05, // m/s (paper's terminal speed)
  start: 1.4, // s: the pieces start over this long (all of them down within the ceremony)
  size: Object.freeze([0.03, 0.045]), // m: a piece (w x h)
  // the table: its centre `dist` m from your head (its near edge 1.68 m), `sideDeg` to your
  // off-hand side: beyond an arm and a racket (~1.4 m) standing or seated,
  // clear of the end screen and the champion panel (1.3 m wide at 1.9 m:
  // +-19 deg) and of the racket hand's side
  table: Object.freeze({ dist: 2.0, sideDeg: 38, height: 0.74, radius: 0.32 }),
});

const GOLD = new THREE.Color(0xf0c050);
const PLINTH = new THREE.Color(0x15171c);
const CLOTH = new THREE.Color(0xd9d5cc);
const WOOD = new THREE.Color(0x3a2a1e);
const CONFETTI = [0xf2c84b, 0xffffff, 0xe9b33a, 0xfff4cf, 0xd9a530];

const VERT = /* glsl */ `
attribute vec3 color;
attribute vec4 aPiece; // confetti: x, z offset (m), start (s), seed; the cup: w < 0
attribute vec2 aCorner;
uniform float uT;
uniform vec3 uOrigin;
uniform vec2 uFall; // m/s, top spread
varying vec3 vColor;
varying vec3 vN;
varying vec3 vW;
varying float vKind;
void main() {
  vColor = color;
  vKind = aPiece.w < 0.0 ? 0.0 : 1.0;
  vec3 p;
  vec3 n;
  if (aPiece.w < 0.0) {
    vec4 w = modelMatrix * vec4(position, 1.0);
    p = w.xyz;
    n = normalize(mat3(modelMatrix) * normal);
  } else {
    float s = aPiece.w;
    float age = uT - aPiece.z;
    float y0 = position.y; // its start height (m above the court)
    float y = y0 - uFall.x * max(age, 0.0);
    // the flutter: a sway and a turn about a tilted axis, its own rates
    float a = age * (5.0 + 6.0 * s) + s * 40.0;
    float b = age * (2.0 + 2.5 * fract(s * 7.13)) + s * 11.0;
    vec3 c = uOrigin + vec3(aPiece.x + 0.22 * sin(b), y, aPiece.y + 0.22 * cos(b * 1.3));
    vec3 ax = normalize(vec3(cos(s * 31.0), 0.35, sin(s * 31.0)));
    vec3 bx = normalize(cross(ax, vec3(sin(a), cos(a), 0.3)));
    vec3 cx = cross(ax, bx);
    // gone before it starts and once it has landed (shrunk over its last 10 cm)
    float k = step(0.0, age) * clamp((y - 0.02) / 0.1, 0.0, 1.0);
    p = c + (bx * aCorner.x * position.x + cx * aCorner.y * position.z) * k;
    n = normalize(cross(bx, cx));
  }
  vW = p;
  vN = n;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAG = /* glsl */ `
uniform vec3 uSky;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSun;
varying vec3 vColor;
varying vec3 vN;
varying vec3 vW;
varying float vKind;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  // both faces (DoubleSide: the paper, and the inside of the cup, darker)
  float inside = 0.0;
  if (vKind > 0.5) { if (dot(n, v) < 0.0) n = -n; }
  else if (!gl_FrontFacing) { n = -n; inside = 1.0; }
  vec3 col;
  float sunL = max(dot(n, uSunDir), 0.0);
  vec3 hemi = mix(uGround, uSky, 0.5 + 0.5 * n.y);
  float gold = step(0.6, vColor.r) * step(vColor.b, 0.5) * (1.0 - vKind);
  if (gold > 0.5) {
    // a matcap from the sky: the view reflected about the normal
    vec3 r = reflect(-v, n);
    // (the ground's colour without its hue: the court's blue bounce made the gold olive)
    vec3 gnd = vec3(dot(uGround, vec3(0.3333))) * 0.55;
    vec3 env = mix(gnd, uSky * 1.35, smoothstep(-0.2, 0.5, r.y));
    env += uSky * 0.6 * exp(-pow((r.y - 0.08) / 0.07, 2.0)); // the bright band of the horizon (a matcap's ring)
    float spec = pow(max(dot(r, uSunDir), 0.0), 60.0);
    float fres = 0.65 + 0.35 * pow(1.0 - max(dot(n, v), 0.0), 3.0);
    col = (vColor * env * fres + uSun * spec * 1.4 + vColor * uSun * sunL * 0.25) * (1.0 - 0.55 * inside);
  } else {
    col = vColor * (hemi * 0.7 + uSun * sunL * 0.75);
    // confetti catches the light as it turns: a glint
    col += vKind * uSun * pow(max(dot(reflect(-v, n), uSunDir), 0.0), 24.0) * 0.6 * step(0.7, vColor.g);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// The material both meshes share (its uniforms: the ceremony's clock and place, the session's light).
export function ceremonyMaterial() {
  return new THREE.ShaderMaterial({
    name: 'ceremony',
    uniforms: {
      uT: { value: -1 },
      uOrigin: { value: new THREE.Vector3() },
      uFall: { value: new THREE.Vector2(CEREMONY_LOOK.fall, 0) },
      uSky: { value: new THREE.Color(0.8, 0.85, 0.95) },
      uGround: { value: new THREE.Color(0.25, 0.27, 0.25) },
      uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.45).normalize() },
      uSun: { value: new THREE.Color(1, 0.95, 0.88) },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide, // (opaque: one pass)
  });
}

// merge parts {geometry, color} into one indexed geometry with color, aPiece (w = -1), aCorner
function mergeParts(parts) {
  const pos = [];
  const nor = [];
  const col = [];
  const idx = [];
  let base = 0;
  for (const { geometry: g0, color } of parts) {
    const g = g0;
    const P = g.getAttribute('position');
    const Nn = g.getAttribute('normal');
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i));
      nor.push(Nn.getX(i), Nn.getY(i), Nn.getZ(i));
      col.push(color.r, color.g, color.b);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + base);
    else for (let i = 0; i < P.count; i++) idx.push(i + base);
    base += P.count;
    g.dispose();
  }
  const n = pos.length / 3;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  out.setAttribute('aPiece', new THREE.Float32BufferAttribute(new Float32Array(n * 4).fill(-1), 4));
  out.setAttribute('aCorner', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
  out.setIndex(idx);
  out.computeBoundingSphere();
  return out;
}

// The cup's profile (r, y) from the foot up, m: a footed cup ~0.42 m tall.
export const CUP_PROFILE = Object.freeze([
  [0.0, 0.0],
  [0.075, 0.0],
  [0.078, 0.012],
  [0.062, 0.03],
  [0.03, 0.05],
  [0.018, 0.09],
  [0.016, 0.15],
  [0.026, 0.17],
  [0.02, 0.185],
  [0.05, 0.22],
  [0.082, 0.28],
  [0.098, 0.34],
  [0.104, 0.385],
  [0.112, 0.4],
  [0.106, 0.405],
  [0.094, 0.39],
]);

// The table, the plinth and the cup, in their own frame (y up from the
// court, -z toward you: the handles at the sides). One mesh, hidden.
export function createTrophy(material = ceremonyMaterial()) {
  const T = CEREMONY_LOOK.table;
  const parts = [];
  // the table: a round top with a white cloth hanging a little, on a wooden pedestal
  const top = new THREE.CylinderGeometry(T.radius, T.radius * 0.98, 0.06, 16, 1, false);
  top.translate(0, T.height - 0.03, 0);
  parts.push({ geometry: top, color: CLOTH });
  const leg = new THREE.CylinderGeometry(0.035, 0.05, T.height - 0.06, 8, 1, true);
  leg.translate(0, (T.height - 0.06) / 2, 0);
  parts.push({ geometry: leg, color: WOOD });
  const foot = new THREE.CylinderGeometry(0.16, 0.18, 0.025, 10, 1, false);
  foot.translate(0, 0.0125, 0);
  parts.push({ geometry: foot, color: WOOD });
  // the plinth
  const plinth = new THREE.CylinderGeometry(0.09, 0.105, 0.07, 10, 1, false);
  plinth.translate(0, T.height + 0.035, 0);
  parts.push({ geometry: plinth, color: PLINTH });
  // the cup
  const cup = new THREE.LatheGeometry(
    CUP_PROFILE.map(([r, y]) => new THREE.Vector2(r, y)),
    16,
  );
  cup.translate(0, T.height + 0.07, 0);
  parts.push({ geometry: cup, color: GOLD });
  // two handles: half tori on the bowl's sides
  for (const s of [1, -1]) {
    const h = new THREE.TorusGeometry(0.055, 0.008, 4, 8, Math.PI * 1.1);
    h.rotateZ(-Math.PI * 0.55);
    if (s < 0) h.rotateY(Math.PI);
    h.translate(s * 0.1, T.height + 0.07 + 0.29, 0);
    parts.push({ geometry: h, color: GOLD });
  }
  const mesh = new THREE.Mesh(mergeParts(parts), material);
  mesh.name = 'ceremony-trophy';
  mesh.visible = false;
  return mesh;
}

// The confetti: `pieces` quads; position.y holds a piece's start height and
// position.x / z its half size (the vertex shader places it).
export function createConfetti(material = ceremonyMaterial(), rng = mulberry(7)) {
  const L = CEREMONY_LOOK;
  const n = L.pieces;
  const pos = new Float32Array(n * 4 * 3);
  const col = new Float32Array(n * 4 * 3);
  const nor = new Float32Array(n * 4 * 3);
  const piece = new Float32Array(n * 4 * 4);
  const corner = new Float32Array(n * 4 * 2);
  const idx = new Uint16Array(n * 6);
  const c = new THREE.Color();
  const C = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (let i = 0; i < n; i++) {
    // round you, thicker toward the edge of the ring (none right in your face)
    const a = rng() * Math.PI * 2;
    const r = 0.5 + Math.sqrt(rng()) * (L.radius - 0.5);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const t0 = rng() * L.start;
    const y0 = L.top[0] + rng() * (L.top[1] - L.top[0]);
    const seed = rng();
    const w = L.size[0] * (0.8 + 0.4 * rng());
    const h = L.size[1] * (0.8 + 0.4 * rng());
    c.setHex(CONFETTI[i % CONFETTI.length]);
    for (let k = 0; k < 4; k++) {
      const v = i * 4 + k;
      pos[v * 3] = w / 2;
      pos[v * 3 + 1] = y0;
      pos[v * 3 + 2] = h / 2;
      nor[v * 3 + 1] = 1;
      col[v * 3] = c.r;
      col[v * 3 + 1] = c.g;
      col[v * 3 + 2] = c.b;
      piece[v * 4] = x;
      piece[v * 4 + 1] = z;
      piece[v * 4 + 2] = t0;
      piece[v * 4 + 3] = seed;
      corner[v * 2] = C[k][0];
      corner[v * 2 + 1] = C[k][1];
    }
    idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPiece', new THREE.BufferAttribute(piece, 4));
  g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  const mesh = new THREE.Mesh(g, material);
  mesh.name = 'ceremony-confetti';
  mesh.frustumCulled = false; // (placed in the vertex shader round uOrigin)
  mesh.visible = false;
  return mesh;
}

function mulberry(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Where the table stands (x, z on the court) and its yaw (its -z, the
// cup's front, toward you): `dist` m from your head, `sideDeg` toward your
// off hand (a right-hander's left: forward (fx, fz) turned to the left is
// (fz, -fx)).
export function trophyPlace(head, fx, fz, hand = 'right') {
  const T = CEREMONY_LOOK.table;
  const a = (T.sideDeg * Math.PI) / 180;
  const s = hand === 'left' ? -1 : 1; // +1: to the left of forward
  const lx = fz;
  const lz = -fx;
  const dx = fx * Math.cos(a) + s * lx * Math.sin(a);
  const dz = fz * Math.cos(a) + s * lz * Math.sin(a);
  return { x: head.x + dx * T.dist, z: head.z + dz * T.dist, yaw: Math.atan2(dx, dz) };
}

// The ceremony's two meshes and their clock. show(head, forward, session
// light) at the start, update(t) each frame, hide() at the end.
export class Ceremony {
  constructor() {
    this.material = ceremonyMaterial();
    this.trophy = createTrophy(this.material);
    this.confetti = createConfetti(this.material);
    this.objects = [this.trophy, this.confetti];
  }
  // head: Vector3 (world); fx, fz: your horizontal forward (unit); light:
  // { sky: Color, ground: Color, sunDir: [x, y, z], sun: Color } or null;
  // hand: your racket hand ('right' | 'left'): the cup goes to the other side
  show(head, fx, fz, light = null, hand = 'right') {
    const u = this.material.uniforms;
    u.uOrigin.value.set(head.x, 0, head.z);
    u.uT.value = 0;
    if (light) {
      u.uSky.value.copy(light.sky);
      u.uGround.value.copy(light.ground);
      u.uSunDir.value.set(light.sunDir[0], light.sunDir[1], light.sunDir[2]).normalize();
      u.uSun.value.copy(light.sun);
    }
    const tr = this.trophy;
    const p = trophyPlace(head, fx, fz, hand);
    tr.position.set(p.x, 0, p.z);
    tr.rotation.set(0, p.yaw, 0);
    tr.updateMatrix();
    tr.updateMatrixWorld();
    tr.visible = true;
    this.confetti.visible = true;
  }
  update(t) {
    this.material.uniforms.uT.value = t;
  }
  hide() {
    this.trophy.visible = false;
    this.confetti.visible = false;
    this.material.uniforms.uT.value = -1;
  }
  get visible() {
    return this.trophy.visible;
  }
}

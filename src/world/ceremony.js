// The trophy moment (round 8): a tournament won (presenter.startCeremony)
// sets a small table with the cup on it out of your reach (round 9: 2.0 m
// away, 38 deg to your off-hand side, turned to you; at 0.8 m straight ahead
// the racket in your hand passed through the cup) and lets
// gold and white confetti fall round you for CEREMONY_LOOK.seconds. It
// replaced round 7's "gold sparks" (the drill targets' burst reused), which
// read as a clump of yellow balls in the sky, and there was no cup.
//
//   the cup    (closing pass: the props read as placeholders) a turned cup
//              (a stepped foot, a stem with a knop, a bowl with a rolled
//              lip and an inner wall, LatheGeometry, 32 sides) with two
//              ear handles (tubes along a curve), on a black lacquered
//              plinth with a brass plate engraved with the event's name
//              (CEREMONY_PLATE: a 256 x 32 one-channel texture, 8 KB,
//              drawn at show()), on a round table under a floor-length
//              cloth with soft folds and a turned-up hem, a soft contact
//              shadow under it: one mesh, < TROPHY_TRIS triangles.
//              Gold with no environment map: the
//              view reflected about the normal picks a sky / ground colour
//              (the session's hemisphere) like a matcap, x a gold tint, plus
//              the sun's highlight; the plinth and the table are lit by the
//              same two colours (a hemisphere and a sun term) with a
//              gentle highlight (the lacquer more than the cloth).
//   confetti   CEREMONY_LOOK.pieces paper quads in ONE mesh (merged, not
//              instanced, so both share one program): each piece's start,
//              place, colour and spin are vertex attributes; the vertex
//              shader drops it at ~1 m/s, sways it and turns it about its
//              own axis (the flutter shows as its face turning to and from
//              the light). Nothing is written per frame but two uniforms.
// Both meshes use ONE ShaderMaterial (one program, compiled at the warm-up:
// presenter.drillObjects), are hidden outside the ceremony (no draw in a
// rally) and cost 2 draws while it lasts. (Closing pass: it blends, in one
// pass, for the contact shadow; everything else is drawn at alpha 1.)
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
varying float vPart; // the trophy's parts (aPiece.w): -1 the rest, -2 the engraved plate, -3 the contact shadow
varying vec2 vUv;
void main() {
  vColor = color;
  vKind = aPiece.w < 0.0 ? 0.0 : 1.0;
  vPart = min(aPiece.w, 0.0);
  vUv = aCorner;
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
uniform sampler2D uPlate; // the plate's engraving (R: 1 engraved)
varying vec3 vColor;
varying vec3 vN;
varying vec3 vW;
varying float vKind;
varying float vPart;
varying vec2 vUv;
void main() {
  if (vPart < -2.5) {
    // the contact shadow under the table: soft, darkest under the cloth
    float r = length(vUv);
    gl_FragColor = vec4(0.0, 0.0, 0.0, 0.5 * (1.0 - smoothstep(0.42, 1.0, r)));
    return;
  }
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
    // a gentle highlight: the plinth's lacquer, a trace on the cloth
    float lum = dot(vColor, vec3(0.3333));
    col += (1.0 - vKind) * uSun * pow(max(dot(reflect(-v, n), uSunDir), 0.0), 40.0) * (lum < 0.2 ? 0.45 : 0.05);
    // confetti catches the light as it turns: a glint
    col += vKind * uSun * pow(max(dot(reflect(-v, n), uSunDir), 0.0), 24.0) * 0.6 * step(0.7, vColor.g);
  }
  // the plate's engraving: cut lines, dark, catching no light
  if (vPart < -1.5) col *= 1.0 - 0.75 * texture2D(uPlate, vUv).r;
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
      uPlate: { value: plateTexture() },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    // (closing pass) blended for the contact shadow, in one pass (three draws a transparent DoubleSide
    // material twice otherwise); everything but the shadow is at alpha 1 and writes depth
    transparent: true,
    forceSinglePass: true,
  });
}

// merge parts {geometry, color} into one indexed geometry with color, aPiece (w = -1), aCorner
function mergeParts(parts) {
  const pos = [];
  const nor = [];
  const col = [];
  const idx = [];
  let base = 0;
  const kinds = [];
  const uvs = [];
  for (const { geometry: g0, color, kind = -1, uv = null } of parts) {
    const g = g0;
    const P = g.getAttribute('position');
    const Nn = g.getAttribute('normal');
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i);
      const y = P.getY(i);
      const z = P.getZ(i);
      pos.push(x, y, z);
      nor.push(Nn.getX(i), Nn.getY(i), Nn.getZ(i));
      const c = typeof color === 'function' ? color(x, y, z) : color;
      col.push(c.r, c.g, c.b);
      kinds.push(kind);
      const t = uv ? uv(x, y, z) : null;
      uvs.push(t ? t[0] : 0, t ? t[1] : 0);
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
  const piece = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) piece[i * 4 + 3] = kinds[i];
  out.setAttribute('aPiece', new THREE.Float32BufferAttribute(piece, 4));
  out.setAttribute('aCorner', new THREE.Float32BufferAttribute(new Float32Array(uvs), 2));
  out.setIndex(idx);
  out.computeBoundingSphere();
  return out;
}

// The cup's profile (r, y) from the foot up, m: a footed cup ~0.42 m tall
// (closing pass: a stepped foot, a stem with a knop, a bowl with a rolled
// lip, then down its inner wall to the bottom of the bowl).
export const CUP_PROFILE = Object.freeze([
  [0.0, 0.0],
  [0.084, 0.0],
  [0.088, 0.005],
  [0.087, 0.013],
  [0.077, 0.018],
  [0.073, 0.026],
  [0.056, 0.036],
  [0.038, 0.05],
  [0.026, 0.068],
  [0.019, 0.1],
  [0.018, 0.13],
  [0.026, 0.142],
  [0.031, 0.153],
  [0.027, 0.164],
  [0.019, 0.172],
  [0.023, 0.188],
  [0.04, 0.2],
  [0.064, 0.226],
  [0.082, 0.262],
  [0.095, 0.302],
  [0.103, 0.342],
  [0.107, 0.376],
  [0.113, 0.396],
  [0.118, 0.403],
  [0.115, 0.41],
  [0.106, 0.405],
  [0.1, 0.392],
  [0.093, 0.34],
  [0.068, 0.27],
  [0.0, 0.232],
]);
// the trophy mesh's triangle budget (the confetti is its own)
export const TROPHY_TRIS = 4800;
// the plate's engraving texture: one channel, small (no upload is big enough to stall)
export const CEREMONY_PLATE = Object.freeze({ w: 256, h: 32 });

const BRASS = new THREE.Color(0xdcb45c);
const SHADOW = new THREE.Color(0, 0, 0);

// The engraving: a one-channel texture (1 cut, 0 plain), written by engrave().
export function plateTexture() {
  const P = CEREMONY_PLATE;
  const tex = new THREE.DataTexture(new Uint8Array(P.w * P.h), P.w, P.h, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// Engrave the event's name (and "CHAMPION") on the plate: drawn with the
// page's canvas when there is one (none in tests: the plate stays plain).
export function engrave(tex, title = '') {
  const P = CEREMONY_PLATE;
  const data = tex.image.data;
  data.fill(0);
  const doc = globalThis.document;
  const cv = doc && doc.createElement ? doc.createElement('canvas') : null;
  const g = cv && cv.getContext ? cv.getContext('2d') : null;
  if (g && typeof g.getImageData === 'function') {
    cv.width = P.w;
    cv.height = P.h;
    g.fillStyle = '#000';
    g.fillRect(0, 0, P.w, P.h);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const name = String(title || 'Champion').toUpperCase().slice(0, 28);
    let size = 15;
    g.font = `600 ${size}px Georgia, 'Times New Roman', serif`;
    while (size > 9 && g.measureText && g.measureText(name).width > P.w - 24) g.font = `600 ${--size}px Georgia, 'Times New Roman', serif`;
    g.fillText(name, P.w / 2, 11);
    g.font = "500 9px Georgia, 'Times New Roman', serif";
    g.fillText('C H A M P I O N', P.w / 2, 25);
    g.fillRect(28, 18, P.w - 56, 1);
    const img = g.getImageData(0, 0, P.w, P.h);
    // (texture rows run bottom to top)
    if (img && img.data && img.data.length >= P.w * P.h * 4) for (let y = 0; y < P.h; y++) for (let x = 0; x < P.w; x++) data[(P.h - 1 - y) * P.w + x] = img.data[(y * P.w + x) * 4];
  }
  tex.needsUpdate = true;
}

// The table's floor-length cloth (radius R, top at H): the top, a rounded
// edge, then the drape falling in soft folds that deepen toward the floor,
// and a turned-up hem. Indexed, smooth normals.
function clothGeometry(R, H, seg = 48) {
  const rings = [];
  // [y, radius gain, fold depth]: the top edge rolls over, then the drape
  rings.push([H + 0.004, -0.012, 0], [H - 0.004, 0.006, 0], [H - 0.03, 0.012, 0.15]);
  for (let j = 1; j <= 4; j++) {
    const t = j / 4;
    rings.push([H - 0.03 - t * (H - 0.06), 0.012 + 0.07 * t * t, 0.15 + 0.85 * t]);
  }
  rings.push([0.024, 0.086, 1], [0.042, 0.074, 0.95]); // the hem turned up inside
  const pos = [];
  for (const [y, gain, fold] of rings) {
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const f = fold * (0.028 * Math.sin(7 * a + 0.6) + 0.012 * Math.sin(13 * a + 2.1) + 0.006 * Math.sin(23 * a + 4.0));
      const r = R + gain + f;
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
    }
  }
  const idx = [];
  const W = seg + 1;
  for (let k = 0; k < rings.length - 1; k++) {
    for (let i = 0; i < seg; i++) {
      const a0 = k * W + i;
      idx.push(a0, a0 + 1, a0 + W, a0 + 1, a0 + W + 1, a0 + W);
    }
  }
  // the top: a fan from the centre
  const c = pos.length / 3;
  pos.push(0, H + 0.004, 0);
  for (let i = 0; i < seg; i++) idx.push(c, i + 1, i);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// The table, the plinth and the cup, in their own frame (y up from the
// court, -z toward you: the handles at the sides). One mesh, hidden.
export function createTrophy(material = ceremonyMaterial()) {
  const T = CEREMONY_LOOK.table;
  const R = T.radius + 0.04;
  const parts = [];
  // the contact shadow on the court (drawn blended: the material's only translucent part)
  const sh = new THREE.CircleGeometry(R * 1.75, 32);
  sh.rotateX(-Math.PI / 2);
  sh.translate(0, 0.004, 0);
  parts.push({ geometry: sh, color: SHADOW, kind: -3, uv: (x, y, z) => [x / (R * 1.75), z / (R * 1.75)] });
  // the cloth: white, a little darker toward the floor (the light under the table)
  parts.push({ geometry: clothGeometry(R, T.height), color: (x, y) => CLOTH.clone().multiplyScalar(0.72 + 0.28 * Math.min(1, y / 0.45)) });
  // the plinth: two lacquered tiers
  const p1 = new THREE.CylinderGeometry(0.098, 0.106, 0.062, 32, 1, false);
  p1.translate(0, T.height + 0.035, 0);
  parts.push({ geometry: p1, color: PLINTH });
  const p2 = new THREE.CylinderGeometry(0.084, 0.09, 0.016, 32, 1, false);
  p2.translate(0, T.height + 0.074, 0);
  parts.push({ geometry: p2, color: PLINTH });
  // the plate on the plinth's front (toward you: -z), curved with it
  const plate = new THREE.CylinderGeometry(0.1035, 0.1055, 0.034, 12, 1, true, Math.PI - 0.62, 1.24);
  plate.translate(0, T.height + 0.035, 0);
  parts.push({ geometry: plate, color: BRASS, kind: -2, uv: (x, y, z) => [0.5 + Math.atan2(-x, -z) / 1.24, (y - (T.height + 0.018)) / 0.034] });
  // the cup
  const cup = new THREE.LatheGeometry(
    CUP_PROFILE.map(([r, y]) => new THREE.Vector2(r, y)),
    32,
  );
  cup.translate(0, T.height + 0.082, 0);
  parts.push({ geometry: cup, color: GOLD });
  // two ear handles: tubes from the bowl's shoulder out, down and back in under it
  for (const s of [1, -1]) {
    const y0 = T.height + 0.082;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.1, y0 + 0.36, 0),
      new THREE.Vector3(s * 0.15, y0 + 0.372, 0),
      new THREE.Vector3(s * 0.178, y0 + 0.335, 0),
      new THREE.Vector3(s * 0.165, y0 + 0.28, 0),
      new THREE.Vector3(s * 0.12, y0 + 0.25, 0),
      new THREE.Vector3(s * 0.085, y0 + 0.248, 0),
    ]);
    parts.push({ geometry: new THREE.TubeGeometry(curve, 20, 0.0075, 6, false), color: GOLD });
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
    this._title = null; // (the plate's engraving: redrawn when the event changes)
  }
  // head: Vector3 (world); fx, fz: your horizontal forward (unit); light:
  // { sky: Color, ground: Color, sunDir: [x, y, z], sun: Color } or null;
  // hand: your racket hand ('right' | 'left'): the cup goes to the other side
  // title: the event's name, engraved on the plate (closing pass)
  show(head, fx, fz, light = null, hand = 'right', title = '') {
    const u = this.material.uniforms;
    if (title !== this._title) {
      this._title = title;
      engrave(u.uPlate.value, title);
    }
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

// The crowd: one InstancedMesh of 62-triangle seated spectators. Shirt
// colour comes from instanceColor; skin, hair, hat and trouser colours from
// per-instance attributes picked per vertex by a "part" id. Per instance the
// vertex shader also poses the figure (lean, head turned toward the play,
// arms on the lap / crossed / between the knees / on the armrest, cap brim
// and long hair switched on or collapsed) and applies the baked sun/shade of
// its seat. All motion is in the vertex shader (idle sway, cheering bob,
// arms up), so update() only writes two uniforms per frame.
import * as THREE from 'three';
import { makeRng } from './textures.js';
import { unitBox } from './builder.js';
import { inSightBlock } from './layout.js';

// A summer crowd: lots of white, light blue and navy, some pastels and a
// few strong colours. [hex, weight]
const SHIRTS = [
  [0xf4f4f0, 9], [0xebe8df, 7], [0xe2ddd0, 5],
  [0xa9c8e8, 5], [0x8fb4dc, 4], [0xc5dbef, 4],
  [0x1e2a44, 5], [0x2b3f66, 4], [0x34496e, 3],
  [0x232323, 4], [0x3a3a3a, 3],
  [0x8a8d92, 3], [0xb4b6b8, 4],
  [0xcbb994, 3], [0xb7a58a, 3],
  [0xf0b9c8, 3], [0xbfe3cf, 2], [0xf3e7a4, 2], [0xf6c9a8, 2],
  [0xc83a32, 3], [0xe0644f, 3],
  [0x2f6b4f, 2], [0x6e9e6a, 2],
  [0xe9a23b, 2], [0x3f8f9a, 2],
];
const SHIRT_TOTAL = SHIRTS.reduce((a, s) => a + s[1], 0);
const SKINS = [0xf1c9a5, 0xe6b48f, 0xd9a27a, 0xc68b63, 0xa86e4a, 0x8a5636, 0x6b3f26, 0xf3d4b8];
const HAIR = [0x1c1511, 0x2e2018, 0x4a3221, 0x6b4a2e, 0x8f6a42, 0xb89464, 0x9a9690, 0xd9d3c7, 0x2a1d16];
const HATS = [0xf4f4f0, 0xf4f4f0, 0xe8dcc0, 0xd8c79a, 0x1e2a44, 0xc23a30, 0x26282c, 0x8fb4dc];
const LEGS = [0x23262c, 0x2c3a55, 0x4a5060, 0xb9ab8c, 0xd6d0c2, 0x3a3530, 0x5d6b7c, 0xf0eee8, 0x6b7f99];

// Build the person geometry. Origin: on the step floor at the seat's front
// edge; the person faces +z, hips at seat height 0.45 m. Per vertex:
// cInfo = (part, arm side, body group: 0 legs / 1 torso+arms / 2 head).
// Parts: 0 shirt, 1 skin, 2 hair, 3 legs, 4 hat brim, 5 long hair, 6 crown
// (hat if wearing one, else hair), 7 face (skin, with eyes, brows and mouth
// painted by the fragment shader from the head-local position).
//
// Two builds, the same rig and parts, one draw call either way:
//   full (62 triangles, the Quality / Balanced venue): sloped shoulders
//     from the upper arms, a neck, a smooth-shaded round head with a face,
//     bent arms (upper arm + forearm with the hand on the lap), thighs and
//     shins, a cap brim and long hair that collapse when not worn;
//   lite (28 triangles, the Performance venue): the same silhouette from the
//     faces that face the court (no back or underside, no neck, brim or long
//     hair, an octahedral head with the same painted face), so that tier
//     keeps every seat filled for fewer triangles than it drew at 30 %.
export const CROWD_TRIS = Object.freeze({ full: 62, lite: 28 });
export const HEAD_PIVOT = Object.freeze([0, 1.15, -0.2]);

function personGeometry({ lite = false } = {}) {
  const pos = [];
  const nor = [];
  const info = [];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  const c0 = new THREE.Vector3();
  // smooth: per-vertex normals from the shape's centre (a round head).
  // round: [axis, k] bends a box's flat face normals out from its local
  // axis ('x' | 'y' | 'z') by k, so a limb or a torso shades round across its
  // faces instead of in flat steps (the same triangles; it stops the front
  // rows reading as stacked boxes up close)
  const ln = new THREE.Vector3();
  const rd = new THREE.Vector3();
  function add(geo, matrix, partFn, arm, body, smooth = false, round = null) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position;
    const no = g.attributes.normal;
    nm.getNormalMatrix(matrix);
    c0.set(0, 0, 0).applyMatrix4(matrix);
    for (let i = 0; i < p.count; i += 3) {
      const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
      const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
      const pt = typeof partFn === 'function' ? partFn(cx, cy, cz) : partFn;
      for (let k = 0; k < 3; k++) {
        v.fromBufferAttribute(p, i + k).applyMatrix4(matrix);
        if (smooth) n.subVectors(v, c0).normalize();
        else if (round) {
          ln.fromBufferAttribute(no, i + k);
          rd.fromBufferAttribute(p, i + k);
          if (round[2]) rd.sub(round[2]); // the axis' offset in local space
          rd[round[0]] = 0;
          if (round[3]) rd.divide(round[3]); // cross-section half-sizes
          if (rd.lengthSq() > 1e-10) ln.addScaledVector(rd.normalize(), round[1]);
          n.copy(ln.normalize()).applyMatrix3(nm).normalize();
        } else n.fromBufferAttribute(no, i + k).applyMatrix3(nm).normalize();
        pos.push(v.x, v.y, v.z);
        nor.push(n.x, n.y, n.z);
        info.push(pt, arm, body);
      }
    }
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const t = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  // a box between two points: local y along a->b, local +z toward `ref`
  // (the face the court sees); keeps the +z face and the outer side face
  const bx = new THREE.Vector3();
  const by = new THREE.Vector3();
  const bz = new THREE.Vector3();
  const limb = (a, b, w, d, ref, part, arm, body) => {
    by.subVectors(b, a);
    const len = by.length();
    by.divideScalar(len);
    bz.copy(ref).addScaledVector(by, -by.dot(ref)).normalize();
    bx.crossVectors(by, bz);
    m.makeBasis(bx.clone().multiplyScalar(w), by.clone().multiplyScalar(len), bz.clone().multiplyScalar(d));
    m.setPosition(a.clone().add(b).multiplyScalar(0.5));
    const outer = bx.x * arm > 0 ? 0 : 1; // the +x or -x face points away from the body
    add(unitBox([2, 3, 5, 1 - outer]), m, part, arm, body, false, ['y', 0.75]);
  };
  // torso: tapered box, narrow at the top so the upper arms make the
  // shoulders; no back or bottom (lite: no top either: the head and the
  // arms cover it from the court)
  const torso = unitBox(lite ? [2, 3, 5] : [3, 5]).clone();
  const tp = torso.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const top = tp.getY(i) > 0;
    tp.setX(i, tp.getX(i) * (top ? 0.3 : 0.32));
    tp.setY(i, top ? 0.99 : 0.47);
    tp.setZ(i, tp.getZ(i) * (top ? 0.17 : 0.22) + (top ? -0.22 : -0.19));
  }
  torso.computeVertexNormals();
  add(torso, m.identity(), 0, 0, 1, false, ['y', 0.7, new THREE.Vector3(0, 0, -0.205), new THREE.Vector3(0.3, 1, 0.19)]);
  const [hx, hy, hz] = HEAD_PIVOT;
  // head: smooth-shaded; top faces are the crown (hat or hair), the back
  // is hair, the front is the face. Full: icosahedron (20); lite: octahedron (8).
  // by the face's direction from the centre; the front faces (forehead
  // included) are the face, the fragment shader draws the hairline on them
  const face = (x, y, z) => {
    const l = Math.hypot(x, y, z) || 1;
    const ny = y / l;
    const nz = z / l;
    return ny > 0.75 || (ny > 0.1 && nz < 0.25) ? 6 : nz < -0.2 ? 2 : 7;
  };
  if (lite) {
    const head = new THREE.OctahedronGeometry(0.11, 0);
    m.compose(t.set(hx, hy, hz), q.setFromAxisAngle(up, Math.PI / 4), s.set(0.95, 1.12, 1));
    add(head, m, (x, y, z) => (y > 0.02 ? 6 : 7), 0, 2, true);
  } else {
    const head = new THREE.IcosahedronGeometry(0.105, 0);
    m.compose(t.set(hx, hy, hz), q.identity(), s.set(0.9, 1.1, 1));
    add(head, m, face, 0, 2, true);
    // neck (skin): front and sides
    m.compose(t.set(0, 1.02, -0.205), q.identity(), s.set(0.095, 0.1, 0.085));
    add(unitBox([2, 3, 5]), m, 1, 0, 2);
    // cap brim: its underside, which is what the court sees (collapsed when no hat)
    m.compose(t.set(0, hy + 0.055, hz + 0.1), q.identity(), s.set(0.19, 0.012, 0.13));
    add(unitBox([0, 1, 2, 4, 5]), m, 4, 0, 2);
    // long hair either side of the face (collapsed when short)
    m.compose(t.set(0, hy - 0.08, hz - 0.035), q.identity(), s.set(0.2, 0.2, 0.12));
    add(unitBox([2, 3, 4, 5]), m, 5, 0, 2);
  }
  // arms: upper arm from the shoulder, forearm to the hand on the lap; only
  // the top / front and outer faces (lite: one segment, two faces)
  const FRONT = new THREE.Vector3(0, 0, 1);
  const TOP = new THREE.Vector3(0, 1, 0.35).normalize();
  for (const sgn of [-1, 1]) {
    const sh = new THREE.Vector3(sgn * 0.205, 0.955, -0.215);
    const el = new THREE.Vector3(sgn * 0.215, 0.69, -0.17);
    const wr = new THREE.Vector3(sgn * 0.17, 0.6, 0.12);
    if (lite) limb(sh, wr, 0.09, 0.09, FRONT, 0, sgn, 1);
    else {
      limb(sh, el, 0.1, 0.1, FRONT, 0, sgn, 1);
      limb(el, wr, 0.08, 0.075, TOP, 1, sgn, 1); // bare forearm and hand
    }
  }
  // thighs (both legs as one block): top and front; shins: front
  m.compose(t.set(0, 0.52, 0.06), q.identity(), s.set(0.3, 0.13, 0.46));
  add(unitBox([0, 1, 3, 5]), m, 3, 0, 0, false, ['z', 0.5]);
  m.compose(t.set(0, 0.26, 0.27), q.identity(), s.set(0.27, 0.48, 0.11));
  add(unitBox([0, 1, 2, 3, 5]), m, 3, 0, 0, false, ['y', 0.5]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('cInfo', new THREE.Float32BufferAttribute(info, 3));
  return geo;
}

const crowdVertPars = /* glsl */ `
attribute vec3 cInfo;
attribute vec3 iSkin;
attribute vec3 iHair;
attribute vec3 iHat;
attribute vec3 iLegs;
attribute vec4 iAnim; // phase, excitement, sun, ambient occlusion
attribute vec4 iPose; // lean, head yaw (own), arm variant, flags (1 hat, 2 long hair)
uniform float uTime;
uniform float uCheer;
uniform vec3 uHazeRange;
uniform vec3 uLook; // where the play is (the ball), smoothed on the CPU
uniform vec3 uLookSlow; // the same, slower: some people lag a little
varying vec2 vLight;
varying float vOpen;
varying float vHaze;
varying vec3 vFaceP;
varying float vFace;
varying vec3 vCrown;
vec3 rotX(vec3 r, float a) { float c = cos(a), s = sin(a); return vec3(r.x, r.y * c - r.z * s, r.y * s + r.z * c); }
vec3 rotY(vec3 r, float a) { float c = cos(a), s = sin(a); return vec3(r.x * c + r.z * s, r.y, -r.x * s + r.z * c); }
// rotate r taking unit u onto unit v (Rodrigues)
vec3 rotTo(vec3 r, vec3 u, vec3 v) {
  vec3 k = cross(u, v);
  float s = length(k);
  float c = dot(u, v);
  if (s < 1e-4) return r;
  k /= s;
  return r * c + cross(k, r) * s + k * dot(k, r) * (1.0 - c);
}
// Head yaw (about the neck) for this instance: toward the play, within
// what a seated neck turns, each person a little different, less while
// cheering. One uniform drives the whole crowd: nothing is uploaded.
float crowdHeadYaw() {
  float ph = iAnim.x;
  mat4 im = modelMatrix * instanceMatrix;
  vec3 hw = (im * vec4(0.0, 1.15, -0.2, 1.0)).xyz;
  vec3 fw = (im * vec4(0.0, 0.0, 1.0, 0.0)).xyz;
  float bodyYaw = atan(fw.x, fw.z);
  vec3 L = mix(uLook, uLookSlow, fract(ph * 3.17));
  float d = atan(L.x - hw.x, L.z - hw.z) - bodyYaw;
  d = mod(d + 3.14159265, 6.2831853) - 3.14159265;
  float follow = 0.6 + 0.35 * fract(ph * 5.31);
  float yaw = mix(iPose.y, clamp(d, -1.15, 1.15), follow);
  return yaw * (1.0 - uCheer * iAnim.y * 0.6);
}
`;
// The sky and bounce light a seated person gets comes from the open bowl in
// front of and above them (behind is the stand and the roof), so the
// ambient is stronger on the faces toward the court: front 1.1, sides 0.8,
// back 0.5. The bodies then model round in the shade instead of reading as
// flat-lit boxes (the hemisphere alone only tells up from down).
const crowdVertNormal = /* glsl */ `
#include <beginnormal_vertex>
if (cInfo.z > 1.5) objectNormal = rotY(objectNormal, crowdHeadYaw());
vOpen = 0.8 + 0.3 * objectNormal.z + 0.1 * objectNormal.y;
`;
const crowdVertMotion = /* glsl */ `
#include <begin_vertex>
{
  float part = cInfo.x;
  float arm = cInfo.y;
  float body = cInfo.z;
  float ph = iAnim.x;
  float ch = uCheer * iAnim.y;
  float hat = mod(iPose.w, 2.0);
  float longHair = step(1.5, iPose.w);
  vec3 headPivot = vec3(0.0, 1.15, -0.2);
  vFace = part > 6.5 ? 1.0 : 0.0;
  vFaceP = (transformed - headPivot) * vec3(1.0 / 0.095, 1.0 / 0.115, 1.0 / 0.105);
  if ((part > 3.5 && part < 4.5 && hat < 0.5) || (part > 4.5 && part < 5.5 && longHair < 0.5)) transformed = headPivot;
  if (abs(arm) > 0.5) {
    vec3 piv = vec3(arm * 0.205, 0.955, -0.215);
    vec3 lap = vec3(arm * 0.17, 0.6, 0.12);
    float v = iPose.z;
    vec3 tgt = lap;
    if (v > 0.5 && v < 1.5) tgt = vec3(-arm * 0.07, 0.79, -0.04);            // arms crossed
    else if (v > 1.5 && v < 2.5) tgt = vec3(arm * 0.06, 0.53, 0.2);          // hands between the knees
    else if (v > 2.5 && arm > 0.0) tgt = vec3(0.43, 0.62, -0.08);            // arm on the armrest
    tgt = mix(tgt, lap, clamp(ch * 2.0, 0.0, 1.0));
    vec3 u = lap - piv;
    vec3 w = tgt - piv;
    vec3 r = rotTo(transformed - piv, normalize(u), normalize(w)) * clamp(length(w) / length(u), 0.75, 1.1);
    float wave = sin(uTime * 9.0 + ph * 3.0);
    r = rotX(r, -ch * (2.55 + 0.35 * wave));
    r.x += arm * ch * 0.35 * max(r.y, 0.0);
    transformed = piv + r;
  }
  if (body > 1.5) transformed = vec3(0.0, 1.02, -0.2) + rotY(transformed - vec3(0.0, 1.02, -0.2), crowdHeadYaw());
  if (body > 0.5) transformed = vec3(0.0, 0.47, -0.2) + rotX(transformed - vec3(0.0, 0.47, -0.2), iPose.x * (1.0 - ch * 0.7));
  float above = max(transformed.y - 0.45, 0.0);
  transformed.x += 0.02 * sin(uTime * 0.7 + ph * 1.3) * above;
  transformed.z += 0.012 * sin(uTime * 0.53 + ph) * above;
  float lift = ch * (0.08 + 0.07 * abs(sin(uTime * 7.0 + ph * 2.0)));
  transformed.y += step(0.42, transformed.y) * lift;
  vLight = iAnim.zw;
}
`;
const crowdVertColor = /* glsl */ `
#include <color_vertex>
{
  float part = cInfo.x;
  float hat = mod(iPose.w, 2.0);
  vec3 crown = hat > 0.5 ? iHat : iHair;
  vCrown = crown;
  vColor.rgb = part < 0.5 ? vColor.rgb : part < 1.5 ? iSkin : part < 2.5 ? iHair : part < 3.5 ? iLegs : part < 4.5 ? iHat : part < 5.5 ? iHair : part < 6.5 ? crown : iSkin;
}
`;
// A face at a distance: on the head's front, darker eye sockets with the
// eyes, a brow line and a mouth, from the head-local position (the head is
// a unit sphere here, facing +z). Shared with the officials (stadium.js).
export const FACE_GLSL = /* glsl */ `
float facePaint(vec3 p) {
  if (p.z < 0.35) return 1.0;
  vec2 e = vec2(abs(p.x) - 0.36, p.y - 0.08);
  float socket = 1.0 - 0.28 * smoothstep(0.24, 0.1, length(e * vec2(1.0, 1.4)));
  float eye = 1.0 - 0.55 * smoothstep(0.1, 0.05, length(e * vec2(1.0, 1.25)));
  float brow = 1.0 - 0.22 * smoothstep(0.06, 0.0, abs(p.y - 0.27)) * step(abs(p.x), 0.58);
  float mouth = 1.0 - 0.3 * smoothstep(0.05, 0.0, abs(p.y + 0.45)) * smoothstep(0.3, 0.18, abs(p.x));
  float nose = 1.0 + 0.08 * smoothstep(0.14, 0.0, abs(p.x)) * smoothstep(0.3, 0.0, abs(p.y + 0.12));
  return socket * eye * brow * mouth * nose;
}
`;

// seats: [{x, y, z, yaw, row, centre, long, side?, section?, sun?, ao?}],
// extras: [{x,y,z,yaw, shirt, legs, hair, excite}]
// look: {fast, slow} Vector3s the venue shares (world.js smooths them each
// frame toward the ball), so the officials and the crowd follow the same play.
export const CROWD_FILL = 0.82; // every tier: the Performance venue draws cheaper people, not fewer
export function createCrowd(seats, { quality = 'high', extras = [], seed = 4242, hazeRange = null, look = null } = {}) {
  const rng = makeRng(seed);
  const lite = quality === 'low';
  const fill = CROWD_FILL;
  // section fullness varies (cheap seats packed, a corporate block late back
  // from lunch) and people come in groups: a two-state Markov chain along
  // each row gives runs of occupied seats and gaps instead of salt-and-pepper
  const sectionFill = new Map();
  const secFill = (id) => {
    if (!sectionFill.has(id)) sectionFill.set(id, 0.62 + rng() * 0.5);
    return sectionFill.get(id);
  };
  const chosen = [];
  let prevOcc = false;
  let prevKey = '';
  const stay = 0.8;
  for (const s of seats) {
    const key = `${s.side}:${s.row}:${s.section}`;
    if (key !== prevKey) prevOcc = rng() < 0.5;
    prevKey = key;
    let p = fill * secFill(s.section ?? 0) * (0.62 + 0.38 * s.centre) * (1 - 0.022 * s.row) * (s.long ? 1 : 0.93);
    // the courtside box on the umpire side: a thinner front block
    if (s.side === 1 && s.row < 3 && Math.abs(s.along ?? 99) < 7) p *= 0.6;
    p = Math.min(0.97, p);
    const start = Math.min(1, (p * (1 - stay)) / Math.max(1e-3, 1 - p));
    const occ = prevOcc ? rng() < stay : rng() < start;
    prevOcc = occ;
    if (occ) chosen.push(s);
  }
  const count = chosen.length + extras.length;
  const geo = personGeometry({ lite });
  const skin = new Float32Array(count * 3);
  const hair = new Float32Array(count * 3);
  const hatC = new Float32Array(count * 3);
  const legs = new Float32Array(count * 3);
  const anim = new Float32Array(count * 4);
  const pose = new Float32Array(count * 4);
  geo.setAttribute('iSkin', new THREE.InstancedBufferAttribute(skin, 3));
  geo.setAttribute('iHair', new THREE.InstancedBufferAttribute(hair, 3));
  geo.setAttribute('iHat', new THREE.InstancedBufferAttribute(hatC, 3));
  geo.setAttribute('iLegs', new THREE.InstancedBufferAttribute(legs, 3));
  geo.setAttribute('iAnim', new THREE.InstancedBufferAttribute(anim, 4));
  geo.setAttribute('iPose', new THREE.InstancedBufferAttribute(pose, 4));

  const uniforms = {
    uTime: { value: 0 },
    uCheer: { value: 0 },
    uHaze: { value: new THREE.Color(0xc4d4e4) },
    uHazeRange: { value: hazeRange || new THREE.Vector3(30, 95, 0.13) },
    uLook: { value: look ? look.fast : new THREE.Vector3(0, 1, 0) },
    uLookSlow: { value: look ? look.slow : new THREE.Vector3(0, 1, 0) },
  };
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + crowdVertPars)
      .replace('#include <beginnormal_vertex>', crowdVertNormal)
      .replace('#include <begin_vertex>', crowdVertMotion)
      .replace('#include <color_vertex>', crowdVertColor)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHaze = uHazeRange.z * smoothstep(uHazeRange.x, uHazeRange.y, -mvPosition.z);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uHaze;\nvarying vec2 vLight;\nvarying float vOpen;\nvarying float vHaze;\nvarying vec3 vFaceP;\nvarying float vFace;\nvarying vec3 vCrown;\n' + FACE_GLSL)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vFace > 0.5) {
          vec3 fp = normalize(vFaceP);
          diffuseColor.rgb *= facePaint(fp);
          // hairline (or the hat) across the forehead and down the temples
          float hl = smoothstep(0.03, -0.03, 0.42 - 0.35 * abs(fp.x) - fp.y + 0.25 * max(0.0, -fp.z));
          diffuseColor.rgb = mix(diffuseColor.rgb, vCrown, hl);
        }`,
      )
      .replace('#include <aomap_fragment>', 'reflectedLight.directDiffuse *= vLight.x;\nreflectedLight.indirectDiffuse *= vLight.y * vOpen;\n#include <aomap_fragment>')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, vHaze);');
  };
  mat.customProgramCacheKey = () => 'tennis-crowd-v4';

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'crowd';
  mesh.frustumCulled = false; // it surrounds the camera; the shader moves vertices
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const pp = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const pickShirt = () => {
    let r = rng() * SHIRT_TOTAL;
    for (const [hexv, w] of SHIRTS) if ((r -= w) <= 0) return hexv;
    return SHIRTS[0][0];
  };
  const setRGB = (arr, i, hexv) => {
    c.set(hexv);
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  };
  // the rows behind each baseline (stadium.js SIGHT_ROWS): dark clothes and
  // hats, so nothing light sits behind a ball in play at the other end
  const DARK = [0x1e2a44, 0x2b3f66, 0x232323, 0x3a3a3a, 0x2f3b2f, 0x4a2a2e, 0x34496e, 0x2c2f36];
  const sight = (s) => !s.extra && inSightBlock(s.long, s.row);
  // a supporters' block in matching orange on the right-hand stand
  const fanBlock = (s) => s.side === 0 && s.row >= 3 && s.row <= 6 && s.along > 2 && s.along < 6.6;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const all = chosen.map((s) => ({ ...s, extra: false })).concat(extras.map((e) => ({ ...e, extra: true })));
  for (let i = 0; i < all.length; i++) {
    const s = all[i];
    const child = !s.extra && rng() < 0.05;
    const k = s.extra ? 1 : child ? 0.74 + rng() * 0.06 : 0.92 + rng() * 0.16;
    // body turned a little toward centre court, head turned further
    const toCentre = Math.atan2(-s.x, -s.z);
    const off = wrap(toCentre - s.yaw);
    const bodyYaw = s.extra ? s.yaw : s.yaw + off * 0.3 + (rng() - 0.5) * 0.2;
    q.setFromAxisAngle(up, bodyYaw);
    m.compose(pp.set(s.x, s.y, s.z), q, sc.set(k * (0.92 + rng() * 0.18), k * (0.95 + rng() * 0.1), k));
    mesh.setMatrixAt(i, m);
    const fan = !s.extra && fanBlock(s) && rng() < 0.7;
    const dark = sight(s);
    c.set(s.shirt != null ? s.shirt : fan ? 0xe9772f : dark ? pick(DARK) : pickShirt());
    // slight per-person brightness variation so identical colours don't band
    if (!s.extra) c.multiplyScalar(0.86 + rng() * 0.2);
    mesh.setColorAt(i, c);
    setRGB(skin, i, pick(SKINS));
    setRGB(hair, i, s.hair != null ? s.hair : pick(HAIR));
    const hat = !s.extra && rng() < (fan ? 0.5 : 0.27);
    setRGB(hatC, i, fan && rng() < 0.6 ? 0xe9772f : dark ? pick(DARK) : pick(HATS));
    setRGB(legs, i, s.legs != null ? s.legs : pick(LEGS));
    const longHair = !s.extra && !child && rng() < 0.36;
    anim[i * 4] = rng() * 6.283;
    anim[i * 4 + 1] = s.excite != null ? s.excite : rng() < 0.15 ? 0.15 : 0.5 + rng() * 0.5;
    anim[i * 4 + 2] = s.sun != null ? s.sun : 1;
    anim[i * 4 + 3] = s.ao != null ? s.ao : 1;
    const r = rng();
    const variant = s.extra ? 0 : r < 0.5 ? 0 : r < 0.68 ? 1 : r < 0.84 ? 2 : 3;
    const lean = s.extra ? 0 : (variant === 2 ? 0.22 : 0) + (rng() - 0.45) * 0.22;
    const headYaw = s.extra ? 0 : THREE.MathUtils.clamp(off * 0.6 + (rng() - 0.5) * 0.5, -0.75, 0.75);
    pose[i * 4] = lean;
    pose[i * 4 + 1] = headYaw;
    pose[i * 4 + 2] = variant;
    pose[i * 4 + 3] = (hat ? 1 : 0) + (longHair ? 2 : 0);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  let level = 0; // current excitement
  let target = 0;
  return {
    mesh,
    count,
    uniforms,
    cheer(lv = 1) {
      target = Math.max(target, THREE.MathUtils.clamp(lv, 0, 1));
    },
    update(dt, time) {
      // quick attack, ~2 s release
      if (target > level) level = Math.min(target, level + dt * 6);
      else level = Math.max(0, level - dt * 0.55);
      target = Math.max(0, target - dt * 1.2);
      uniforms.uTime.value = time;
      uniforms.uCheer.value = level;
    },
  };
}

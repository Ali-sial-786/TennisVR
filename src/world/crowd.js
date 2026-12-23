// The crowd: one InstancedMesh of 74-triangle seated spectators. Shirt
// colour comes from instanceColor; skin, hair, hat and trouser colours from
// per-instance attributes picked per vertex by a "part" id. Per instance the
// vertex shader also poses the figure (lean, head turned toward the play,
// arms on the lap / crossed / between the knees / on the armrest, cap brim
// and long hair switched on or collapsed) and applies the baked sun/shade of
// its seat. Each person also has a build and head size, a shirt pattern
// and traits (iVar): some film the match on a phone (the brim quad, in the
// hand), some wave a flag on a big point (the long-hair quads), some clap
// rather than wave, some stand up on a big point, some wear sunglasses or a
// sun hat; all of it in the same triangles. All motion is in the vertex
// shader (idle sway, cheering bob, clapping, standing up), so update()
// only writes a few uniforms per frame.
import * as THREE from 'three';
import { makeRng } from './textures.js';
import { unitBox } from './builder.js';
import { inSightBlock } from './layout.js';
import { TOD_GLSL } from './timeOfDay.js';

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
const SUN_HATS = [0xe8dcc0, 0xd8c79a, 0xf4f4f0, 0xc9b48a, 0x9a8f78];
const FLAGS = [0xc8102e, 0x1e3f8f, 0x00843d, 0xf2c200, 0xd52b1e, 0x0055a4];
const PHONES = [0x151618, 0x151618, 0x2a2c30, 0xe8e8e6, 0xd9b8c0];
// jackets (the near figure's long sleeves and collar; an open front over the shirt)
const JACKETS = [0x1e2a44, 0x23262c, 0x3b4a5e, 0x8a7a5c, 0x4d5a3f, 0x5b6f8c, 0x6b2f35, 0x9aa0a6, 0xc9bfa8];
const LEGS = [0x23262c, 0x2c3a55, 0x4a5060, 0xb9ab8c, 0xd6d0c2, 0x3a3530, 0x5d6b7c, 0xf0eee8, 0x6b7f99];

// Build the person geometry. Origin: on the step floor at the seat's front
// edge; the person faces +z, hips at seat height 0.45 m. Per vertex:
// cInfo = (part, arm side, body group: 0 legs / 1 torso+arms / 2 head).
// Parts: 0 shirt, 1 skin, 2 hair, 3 legs (thighs), 4 hat brim, 5 long hair,
// 6 crown (hat if wearing one, else hair), 7 face (skin, with eyes, brows
// and mouth painted by the fragment shader from the head-local position),
// 8 shins.
//
// Two builds, the same rig and parts, one draw call either way:
//   full (74 triangles, the Quality / Balanced venue): a torso whose front
//     is a hexagon (sloped shoulders up to the neck), a neck front, a
//     smooth-shaded round head with a face, shoulders sloping onto bent arms
//     (the forearms lying along the thighs), two legs apart, each a ridged
//     thigh sloping to its knee and a shin, a cap brim and long hair that collapse when not worn;
//   lite (30 triangles, the Performance venue): the same silhouette from the
//     faces that face the court (no back or underside, no neck, brim or long
//     hair, an octahedral head with the same painted face), so that tier
//     keeps every seat filled for fewer triangles than it drew at 30 %.
export const CROWD_TRIS = Object.freeze({ full: 74, lite: 30 });
export const HEAD_PIVOT = Object.freeze([0, 1.15, -0.2]);
// the shoulder joint (x mirrored), where the sloped shoulder meets the arm
const SHOULDER = [0.17, 0.885, -0.215];
// Per-person traits (bits of iVar.z) and shirt patterns (iVar.w).
export const TRAIT = Object.freeze({ stands: 1, claps: 2, phone: 4, flag: 8, sunglasses: 16, wideBrim: 32, jacket: 64, bald: 128 });
// arm poses (iPose.z): the far figure draws 4 and 5 as the lap
export const POSE = Object.freeze({ lap: 0, crossed: 1, knees: 2, armrest: 3, chin: 4, drink: 5 });
export const PATTERN = Object.freeze({ plain: 0, stripes: 1, print: 2, vneck: 3, open: 4, raglan: 5 });

// Torso levels: [half width, height, front z, back z]: waist, shoulder,
// neck base. Triangles are wound outward from the torso's centre (convex).
const TORSO = { waist: [0.135, 0.47, -0.08, -0.3], shoulder: [0.15, 0.9, -0.125, -0.3], neck: [0.065, 0.985, -0.155, -0.275] };
function torsoGeometry(lite) {
  const P = (lv, sx, front) => new THREE.Vector3(sx * lv[0], lv[1], front ? lv[2] : lv[3]);
  const { waist: W, shoulder: S, neck: N } = TORSO;
  const out = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const tri = (a, b, c) => {
    const n = ab.subVectors(b, a).cross(ac.subVectors(c, a));
    const cen = a.clone().add(b).add(c).divideScalar(3);
    const outward = cen.sub(new THREE.Vector3(0, 0.73, -0.2)); // the torso is convex about its centre
    if (n.dot(outward) < 0) out.push(a, c, b);
    else out.push(a, b, c);
  };
  const quad = (a, b, c, d) => {
    tri(a, b, c);
    tri(a, c, d);
  };
  // front hexagon
  const [wl, wr, sr, nr, nl, sl] = [P(W, -1, 1), P(W, 1, 1), P(S, 1, 1), P(N, 1, 1), P(N, -1, 1), P(S, -1, 1)];
  quad(wl, wr, sr, sl);
  quad(sl, sr, nr, nl);
  for (const sx of [-1, 1]) {
    quad(P(W, sx, 1), P(W, sx, 0), P(S, sx, 0), P(S, sx, 1)); // side
    if (!lite) quad(P(S, sx, 1), P(S, sx, 0), P(N, sx, 0), P(N, sx, 1)); // shoulder slope
  }
  // (no plateau at the neck: every seat is above your eye, nobody sees it)
  const g = new THREE.BufferGeometry().setFromPoints(out);
  g.computeVertexNormals();
  return g;
}

// The near figure (polish pass 2; the closing pass's first version read as
// stylised mannequins at 2-6 m: forearms floating free of the upper arms in
// any pose but the lap, gaps at the shoulders, a jagged hairline that
// followed the head's triangles). The people within NEAR_DIST of where you
// play draw it; the same shader (its parts are offset by NEAR_PART, so one
// program poses both figures). Built as a rig, not a sculpture:
//   - a 8-sided lofted torso with round shoulders up to a neck base;
//   - arms in two segments (cInfo.y = side x 1 upper / x 2 forearm and
//     hand) that the vertex shader poses with two-bone IK toward a wrist
//     target (lap, arms crossed, hands between the knees, the armrest, a hand
//     to the chin, a drink, filming, clapping, waving), so the elbow always
//     joins them: a deltoid over the shoulder joint, an elbow ball;
//   - a smooth 10 x 7 head (the face suggested by soft shading in the
//     fragment shader, no painted features with hard edges) under a hair
//     shell: hair, a cap's crown, long hair (its lower edge drawn down the
//     back in the shader), or nothing (bald);
//   - geometry for what the far figure paints: a cap brim, sunglasses, a
//     jacket's collar (with long sleeves), a cup, a phone, a flag;
//   - a soft shade baked per vertex (under the chin, the armpits, the lap).
export const NEAR_PART = 16;
export const NEAR_TRIS = 514;
// the rig's rest pose (x mirrored): shoulder joint, elbow, wrist (the shader has the same numbers)
export const NEAR_RIG = Object.freeze({ shoulder: [0.185, 0.915, -0.215], elbow: [0.215, 0.655, -0.17], wrist: [0.165, 0.585, 0.1] });
// a hand: a hexagonal bipyramid (12 triangles), smooth-shaded, rounder than an octahedron's diamond
function mitten() {
  const p = [0, 0, 1, 0, 0, -1];
  for (let i = 0; i < 6; i++) p.push(Math.cos((i / 6) * Math.PI * 2), Math.sin((i / 6) * Math.PI * 2), 0);
  const idx = [];
  for (let i = 0; i < 6; i++) {
    const a = 2 + i;
    const b = 2 + ((i + 1) % 6);
    idx.push(0, a, b, 1, b, a);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
// the head's shape (a sphere with a narrower jaw), applied to the head and its hair shell alike
function jaw(v, r) {
  const y = v.y;
  const k = y < 0 ? 1 - 0.13 * Math.min(1, -y / r) : 1;
  v.x *= k;
  v.z *= y < 0 ? 1 - 0.06 * Math.min(1, -y / r) : 1;
  return v;
}
// the hair shell: the top of the head down to the hairline (low at the
// back, above the ears at the sides, the forehead at the front), a little
// off the scalp, 10 x 4 (70 triangles), its columns on the head's (so its
// flat faces never dip into the head's). Its lowest ring carries the
// long-hair weight (0..LONG_W, the back) in cInfo.y.
const LONG_W = 0.45;
export function hairShell(r, front = 0.35) {
  const SEG = 10;
  const R = 4;
  const pos = [0, r * 1.06, 0];
  const w = [0];
  for (let j = 1; j <= R; j++) {
    for (let i = 0; i < SEG; i++) {
      const phi = (i / SEG) * Math.PI * 2;
      const back = (1 - Math.cos(phi)) / 2;
      const thMax = Math.PI * (front + (0.72 - front) * back);
      const th = (thMax * j) / R;
      const rr = r * (1.045 + 0.05 * Math.sin(Math.PI * (j / R) * 0.85));
      const v = jaw(new THREE.Vector3(Math.sin(th) * Math.sin(phi) * rr, Math.cos(th) * rr * 1.04, Math.sin(th) * Math.cos(phi) * rr), r);
      pos.push(v.x, v.y, v.z);
      w.push(j === R ? LONG_W * Math.min(1, Math.max(0, (back - 0.3) / 0.55)) : 0);
    }
  }
  const idx = [];
  for (let i = 0; i < SEG; i++) idx.push(0, 1 + i, 1 + ((i + 1) % SEG));
  for (let j = 1; j < R; j++) {
    for (let i = 0; i < SEG; i++) {
      const a = 1 + (j - 1) * SEG + i;
      const b = 1 + (j - 1) * SEG + ((i + 1) % SEG);
      idx.push(a, b + SEG, b, a, a + SEG, b + SEG);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('hairW', new THREE.Float32BufferAttribute(w, 1));
  g.setIndex(idx);
  return g;
}
// a flat octagon in the unit square (x, z), its two faces (12 triangles)
function peakGeometry() {
  const p = [];
  for (const y of [0.5, -0.5]) for (let i = 0; i < 8; i++) p.push(Math.cos((i * Math.PI) / 4) * 0.5, y, Math.sin((i * Math.PI) / 4) * 0.5);
  const idx = [];
  for (let i = 1; i < 7; i++) idx.push(0, i + 1, i, 8, 8 + i, 8 + i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
function nearFigure(addRaw, m, t, q, s) {
  const add = (geo, matrix, part, arm, body, smooth, round, ao) => addRaw(geo, matrix, typeof part === 'function' ? (...a) => part(...a) + NEAR_PART : part + NEAR_PART, arm, body, smooth, round, ao);
  const [hx, hy, hz] = HEAD_PIVOT;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const sm = (a, b, x) => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };
  // torso loft: [y, half width, front z, back z], 8 sides, a flat face to the front, cap under the neck
  const rings = [[0.46, 0.15, -0.085, -0.3], [0.79, 0.172, -0.095, -0.3], [0.925, 0.172, -0.12, -0.288], [0.99, 0.1, -0.15, -0.262], [1.03, 0.06, -0.168, -0.243]];
  const S = 8;
  const tp = [];
  for (const [y, hw, f, b] of rings) {
    const cz = (f + b) / 2;
    const hd = (f - b) / 2;
    for (let i = 0; i < S; i++) {
      const a = ((i + 0.5) / S) * Math.PI * 2;
      tp.push(Math.cos(a) * hw, y, cz + Math.sin(a) * hd);
    }
  }
  const ti = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < S; i++) {
      const j = (i + 1) % S;
      const a0 = r * S + i;
      const b0 = r * S + j;
      ti.push(a0, b0 + S, a0 + S, a0, b0, b0 + S);
    }
  }
  const torso = new THREE.BufferGeometry();
  torso.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
  torso.setIndex(ti);
  torso.computeVertexNormals();
  // (the lap and the forearms shade the lower torso; the sides and back a little; the armpits)
  add(torso, m.identity(), 0, 0, 1, false, null, (v, n) => 0.16 * sm(0.62, 0.46, v.y) + 0.08 * (1 - Math.max(0, n.z)) + 0.1 * sm(0.12, 0.17, Math.abs(v.x)) * sm(0.7, 0.8, v.y) * sm(0.9, 0.82, v.y));
  // head: 10 x 7, the jaw narrower, smooth-shaded, all face (the shell is the hair)
  const R0 = 0.105;
  const head = new THREE.SphereGeometry(R0, 10, 7);
  head.rotateY(Math.PI / 10); // a column of vertices down the middle of the face (the nose's ridge)
  const hp = head.attributes.position;
  const hv = new THREE.Vector3();
  for (let i = 0; i < hp.count; i++) {
    jaw(hv.fromBufferAttribute(hp, i), R0);
    // the nose: the face's middle column a little forward between the eyes and the mouth
    if (Math.abs(hv.x) < 0.004 && hv.z > 0.08 && hv.y > -0.06 && hv.y < 0.03) hv.z += 0.012;
    hp.setXYZ(i, hv.x, hv.y, hv.z);
  }
  m.compose(t.set(hx, hy - 0.012, hz), q.identity(), s.set(0.9, 1.1, 1));
  add(head, m, 7, 0, 2, true, null, (v) => 0.1 * sm(hy - 0.03, hy - 0.12, v.y));
  // the hair shell (hair, a cap's crown, long hair or nothing: the shader)
  const shell = hairShell(R0);
  add(shell, m, 6, (g, k) => g.attributes.hairW.getX(k), 2, true);
  // sunglasses: a band round the front of the head at eye level (collapsed unless worn)
  const glasses = new THREE.CylinderGeometry(R0 * 1.06, R0 * 1.06, 0.024, 4, 1, true, -0.8, 1.6);
  glasses.translate(0, 0.008, 0);
  add(glasses, m, 10, 0, 2);
  // neck (skin, 6-sided, open) and a jacket's collar round its base (collapsed unless worn)
  const tube = (a, b, r0, r1, sides, part, arm, body, ao, open = true) => {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    const g = new THREE.CylinderGeometry(r1, r0, len, sides, 1, open);
    if (!open) {
      // only the far end's cap (a sleeve's hem): the near one sits in the shoulder
      const keep = [];
      for (const gr of g.groups) if (gr.materialIndex !== 2) for (let k = gr.start; k < gr.start + gr.count; k++) keep.push(g.index.array[k]);
      g.setIndex(keep);
      g.clearGroups();
    }
    const yq = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    m.compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), yq, s.set(1, 1, 1));
    add(g, m, part, arm, body, false, null, ao);
  };
  tube(V3(0, 0.98, -0.205), V3(0, 1.09, -0.2), 0.057, 0.05, 6, 1, 0, 2, () => 0.24);
  tube(V3(0, 0.99, -0.205), V3(0, 1.055, -0.2), 0.084, 0.07, 6, 12, 0, 1, () => 0.06);
  // cap brim (the shader turns it into a phone in the hand) and the flag's quads (collapsed unless a flag)
  // (the peak: an octagon seen from both sides, so a cap's is round and a sun hat's a disc, not a
  // mortarboard; the shader squares it for the phone)
  m.compose(t.set(0, hy + 0.05, hz + 0.1), q.identity(), s.set(0.19, 0.012, 0.13));
  add(peakGeometry(), m, 4, 0, 2);
  m.compose(t.set(0, hy - 0.08, hz - 0.035), q.identity(), s.set(0.2, 0.2, 0.12));
  add(unitBox([2, 3, 4, 5]), m, 5, 0, 2);
  // arms: segment 1 (upper: a deltoid over the joint, the sleeve, the bare upper arm), segment 2
  // (an elbow ball, the forearm, the hand, a cup in the right hand): the shader's IK joins them
  const { shoulder: SH, elbow: EL, wrist: WR } = NEAR_RIG;
  for (const sgn of [-1, 1]) {
    const sh = V3(sgn * SH[0], SH[1], SH[2]);
    const el = V3(sgn * EL[0], EL[1], EL[2]);
    const wr = V3(sgn * WR[0], WR[1], WR[2]);
    const ud = el.clone().sub(sh).normalize();
    const fd = wr.clone().sub(el).normalize();
    const inner = (v, n) => 0.14 * Math.max(0, -n.x * sgn); // the side toward the body
    const dq = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), ud);
    m.compose(sh.clone().addScaledVector(ud, 0.02).add(V3(sgn * 0.004, 0, 0)), dq, s.set(0.057, 0.054, 0.07));
    add(mitten(), m, 0, sgn, 1, true);
    tube(sh.clone().addScaledVector(ud, 0.02), sh.clone().addScaledVector(ud, 0.135), 0.05, 0.056, 6, 0, sgn, 1, inner, false);
    tube(sh.clone().addScaledVector(ud, 0.09), el.clone().addScaledVector(ud, 0.01), 0.043, 0.038, 6, 9, sgn, 1, inner);
    const elbow = new THREE.OctahedronGeometry(0.036, 0);
    elbow.rotateY(Math.PI / 4);
    m.compose(el, q.identity(), s.set(1, 1, 1));
    add(elbow, m, 9, sgn * 2, 1, true);
    tube(el.clone().addScaledVector(fd, 0.005), wr, 0.037, 0.03, 6, 9, sgn * 2, 1, inner);
    const hq = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), fd);
    m.compose(wr.clone().addScaledVector(fd, 0.042).add(V3(0, -0.006, 0)), hq, s.set(0.04, 0.028, 0.052));
    add(mitten(), m, 1, sgn * 2, 1, true);
    if (sgn > 0) {
      // a cup held upright in the right hand (collapsed unless drinking)
      const cup = new THREE.CylinderGeometry(0.036, 0.028, 0.11, 6, 1, true);
      m.compose(wr.clone().addScaledVector(fd, 0.05).add(V3(-0.035, 0.03, 0)), q.identity(), s.set(1, 1, 1));
      add(cup, m, 11, 2, 1);
    }
  }
  // legs: thighs along the seat (past the knee), shins down from the knees (6-sided, open)
  for (const sgn of [-1, 1]) {
    const under = (v, n) => 0.22 * Math.max(0, -n.y);
    tube(V3(sgn * 0.09, 0.525, -0.16), V3(sgn * 0.1, 0.525, 0.3), 0.075, 0.062, 6, 3, 0, 0, under, false);
    // (feet tucked back a little: a tall person's shins came through the wall in front of the first row)
    tube(V3(sgn * 0.1, 0.52, 0.285), V3(sgn * 0.1, 0.03, 0.2), 0.054, 0.042, 4, 8, 0, 0, (v) => 0.12 * sm(0.3, 0.05, v.y));
  }
}

function personGeometry({ lite = false, near = false } = {}) {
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
  // ao (closing pass, the near figure): (world point, world normal) -> 0..0.35, the soft shade baked
  // in cInfo.z's fraction (the shader darkens the vertex colour by it; integers elsewhere: no change)
  function add(geo, matrix, partFn, arm, body, smooth = false, round = null, ao = null) {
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
        const av = typeof arm === 'function' ? arm(g, i + k) : arm;
        info.push(pt, av, body + (ao ? Math.min(0.35, Math.max(0, ao(v, n))) : 0));
      }
    }
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const t = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  if (near) {
    nearFigure(add, m, t, q, s);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('cInfo', new THREE.Float32BufferAttribute(info, 3));
    return geo;
  }
  // torso: a prism whose front is a hexagon (waist, sloped shoulders, neck
  // base), so the silhouette the court sees has a trapezius instead of a
  // box's square corners; no back or bottom. Full: front, sides, shoulder
  // slopes and the neck plateau (14); lite: the front and the sides (8).
  add(torsoGeometry(lite), m.identity(), 0, 0, 1, false, ['y', 0.7, new THREE.Vector3(0, 0, -0.205), new THREE.Vector3(0.3, 1, 0.19)]);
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
    // turned so a face looks at the court: from the front its outline is a
    // hexagon (a rounder head than the diamond a vertex-on octahedron shows)
    const head = new THREE.OctahedronGeometry(0.11, 0);
    const toFront = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 1, 1).normalize(), new THREE.Vector3(0, 0, 1));
    head.applyQuaternion(toFront);
    // then spin about the view axis so the hexagon has a flat top (a crown)
    const v0 = new THREE.Vector3(1, 0, 0).applyQuaternion(toFront);
    head.applyQuaternion(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 3 - Math.atan2(v0.y, v0.x)));
    m.compose(t.set(hx, hy, hz), q.identity(), s.set(0.92, 1.08, 1));
    add(head, m, (x, y, z) => (y > 0.035 ? 6 : 7), 0, 2, true);
  } else {
    const head = new THREE.IcosahedronGeometry(0.105, 0);
    m.compose(t.set(hx, hy, hz), q.identity(), s.set(0.9, 1.1, 1));
    add(head, m, face, 0, 2, true);
    // neck (skin): its front (the head and the shoulder slopes hide the sides)
    m.compose(t.set(0, 1.02, -0.205), q.identity(), s.set(0.095, 0.1, 0.085));
    add(unitBox([0, 1, 2, 3, 5]), m, 1, 0, 2);
    // cap brim: its underside, which is what the court sees (collapsed when no hat)
    m.compose(t.set(0, hy + 0.055, hz + 0.1), q.identity(), s.set(0.19, 0.012, 0.13));
    add(unitBox([0, 1, 2, 4, 5]), m, 4, 0, 2);
    // long hair either side of the face (collapsed when short)
    m.compose(t.set(0, hy - 0.08, hz - 0.035), q.identity(), s.set(0.2, 0.2, 0.12));
    add(unitBox([2, 3, 4, 5]), m, 5, 0, 2);
  }
  // (polish pass 2) arms and legs as tapered limbs with rounded normals, four corners a face: the old
  // boxes read as square shoulders, and the one slab across both thighs as a laptop on every lap.
  // quad(points anticlockwise from outside, their normals, part, arm, body)
  const quad = (p, nn, part, arm, body) => {
    for (const k of p.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]) {
      pos.push(p[k][0], p[k][1], p[k][2]);
      const l = Math.hypot(nn[k][0], nn[k][1], nn[k][2]);
      nor.push(nn[k][0] / l, nn[k][1] / l, nn[k][2] / l);
      info.push(part, arm, body);
    }
  };
  const mir = (sgn, p, nn, part, arm, body) => {
    const f = (v) => [v[0] * sgn, v[1], v[2]];
    const a = p.map(f);
    const b = nn.map(f);
    if (sgn < 0) quad([...a].reverse(), [...b].reverse(), part, arm, body);
    else quad(a, b, part, arm, body);
  };
  for (const sgn of [-1, 1]) {
    const arm = (...a) => mir(sgn, ...a, sgn, 1);
    if (lite) {
      // one segment, shoulder to hand: its front and its outer side (4)
      arm([[0.12, 0.88, -0.15], [0.115, 0.6, 0.1], [0.19, 0.58, 0.1], [0.2, 0.87, -0.17]], [[-0.2, 0.5, 1], [-0.2, 0.6, 1], [0.7, 0.4, 0.8], [0.7, 0.4, 0.8]], 0);
      arm([[0.2, 0.87, -0.17], [0.19, 0.58, 0.1], [0.2, 0.54, 0.03], [0.21, 0.84, -0.27]], [[0.7, 0.4, 0.8], [0.7, 0.4, 0.8], [1, 0, 0.1], [1, 0.1, -0.2]], 0);
    } else {
      // the upper arm (6): front, outer side, and the shoulder sloping down onto it from the neck
      const [si, so, sb] = [[0.125, 0.925, -0.15], [0.192, 0.865, -0.155], [0.195, 0.865, -0.275]];
      const [ei, eo, eb] = [[0.165, 0.645, -0.105], [0.236, 0.635, -0.12], [0.236, 0.635, -0.205]];
      arm([si, ei, eo, so], [[-0.2, 0.5, 1], [-0.3, 0, 1], [0.7, 0, 0.75], [0.6, 0.6, 0.7]], 0);
      arm([so, eo, eb, sb], [[0.6, 0.6, 0.7], [0.7, 0, 0.75], [1, 0, -0.3], [0.8, 0.6, -0.3]], 0);
      arm([si, so, sb, [0.12, 0.93, -0.275]], [[-0.1, 1, 0.5], [0.6, 0.6, 0.7], [0.8, 0.6, -0.3], [0, 1, -0.2]], 0);
      // the forearm and hand (4), lying along the thigh: its top and its outer side
      const [fi, fo, fb] = [[0.168, 0.665, -0.13], [0.232, 0.65, -0.13], [0.238, 0.6, -0.13]];
      const [hi, ho, hb] = [[0.105, 0.612, 0.155], [0.168, 0.602, 0.16], [0.172, 0.565, 0.15]];
      arm([fi, hi, ho, fo], [[-0.4, 1, 0.3], [-0.5, 1, 0.5], [0.6, 0.8, 0.4], [0.6, 0.8, 0.2]], 1);
      arm([fo, ho, hb, fb], [[0.6, 0.8, 0.2], [0.6, 0.8, 0.4], [1, -0.2, 0.3], [1, -0.2, 0.1]], 1);
    }
    const thigh = (p, nn) => mir(sgn, p, nn, 3, 0, 0);
    const shin = (p, nn) => mir(sgn, p, nn, 8, 0, 0);
    if (lite) {
      // a thigh sloping to its knee, a tapering shin (3 a leg)
      thigh([[0.01, 0.59, -0.1], [0.045, 0.5, 0.31], [0.165, 0.49, 0.3], [0.15, 0.58, -0.1]], [[-0.3, 1, 0.3], [-0.4, 0.7, 0.9], [0.6, 0.6, 0.8], [0.6, 0.8, 0.2]]);
      shin([[0.045, 0.5, 0.31], [0.1, 0.02, 0.32], [0.165, 0.49, 0.3]], [[-0.4, 0.2, 1], [0, 0, 1], [0.6, 0.1, 0.8]]);
    } else {
      // a thigh with a ridge, sloping to a rounded knee, apart from the other (5), a shin (2)
      const [ri, rk] = [[0.085, 0.6, -0.12], [0.112, 0.572, 0.262]];
      const [ii, ik] = [[0.012, 0.53, -0.12], [0.05, 0.495, 0.3]];
      const [oi, ok] = [[0.162, 0.53, -0.12], [0.176, 0.495, 0.29]];
      thigh([ii, ik, rk, ri], [[-0.9, 0.5, 0.1], [-0.7, 0.3, 0.7], [0, 0.85, 0.55], [0, 1, 0.1]]);
      thigh([ri, rk, ok, oi], [[0, 1, 0.1], [0, 0.85, 0.55], [0.75, 0.3, 0.6], [0.9, 0.5, 0.1]]);
      thigh([ik, ok, rk], [[-0.7, 0.3, 0.7], [0.75, 0.3, 0.6], [0, 0.85, 0.55]]);
      shin([ik, [0.07, 0.02, 0.33], [0.148, 0.02, 0.33], ok], [[-0.7, 0.1, 0.8], [-0.5, 0, 1], [0.5, 0, 1], [0.75, 0.1, 0.7]]);
    }
  }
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
attribute vec4 iVar; // build, head size, traits (TRAIT bits), shirt pattern
uniform float uTime;
uniform float uCheer;
uniform float uStand; // 0..1: a big point brings the standers to their feet
uniform float uHush; // (polish pass 2) 0 between points .. 1 while the ball is in play: still, eyes on it
uniform float uLite; // 1 on the Performance tier's lite figure (a uniform, not a define: one program)
uniform vec3 uHazeRange;
uniform vec3 uLook; // where the play is (the ball), smoothed on the CPU
uniform vec3 uLookSlow; // the same, slower: some people lag a little
uniform vec4 uShadeLift;
varying vec4 vLight; // the sun's factor, the ambient's colour
varying float vHaze;
varying vec3 vFaceP;
varying float vFace;
varying vec3 vCrown;
varying vec3 vSkin;
varying vec2 vPaint; // shirt pattern, sunglasses
vec3 rotX(vec3 r, float a) { float c = cos(a), s = sin(a); return vec3(r.x, r.y * c - r.z * s, r.y * s + r.z * c); }
vec3 rotY(vec3 r, float a) { float c = cos(a), s = sin(a); return vec3(r.x * c + r.z * s, r.y, -r.x * s + r.z * c); }
float crowdBit(float bitValue) { return mod(floor((iVar.z + 0.5) / bitValue), 2.0); }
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
  float follow = (0.6 + 0.35 * fract(ph * 5.31)) * mix(0.45 + 0.4 * fract(ph * 2.9), 1.0, uHush);
  float yaw = mix(iPose.y, clamp(d, -1.15, 1.15), follow);
  return yaw * (1.0 - uCheer * iAnim.y * 0.6);
}
// (polish pass 2) and the head's pitch toward the play: people look down at
// the court and up at a lob, less while cheering
float crowdHeadPitch() {
  if (uLite > 0.5) return 0.0; // (the Performance venue: as before)
  mat4 im = modelMatrix * instanceMatrix;
  vec3 hw = (im * vec4(0.0, 1.15, -0.2, 1.0)).xyz;
  vec3 L = mix(uLook, uLookSlow, fract(iAnim.x * 3.17));
  float p = atan(hw.y - L.y, max(0.5, length(L.xz - hw.xz)));
  return clamp(p, -0.25, 0.42) * (0.5 + 0.35 * fract(iAnim.x * 4.1)) * (1.0 - uCheer * iAnim.y * 0.6);
}
// How far up this person is (0 seated .. 1 standing): only the standers,
// each at their own point of the ovation, so the stand rises in a ripple.
float crowdStand() {
  if (crowdBit(${TRAIT.stands}.0) < 0.5) return 0.0;
  float th = 0.04 + 0.5 * fract(iAnim.x * 7.13);
  return smoothstep(th, th + 0.3, uStand);
}
// (polish pass 2) The near figure's arms: where this wrist goes (body-local,
// before the build), then two-bone IK from the shoulder with the elbow out,
// down and back, so the upper arm and the forearm always meet.
const vec3 NR_S = vec3(${NEAR_RIG.shoulder.join(', ')});
const vec3 NR_E = vec3(${NEAR_RIG.elbow.join(', ')});
const vec3 NR_W = vec3(${NEAR_RIG.wrist.join(', ')});
vec3 nearWristTarget(float side) {
  float v = iPose.z;
  float ph = iAnim.x;
  float hat = mod(iPose.w, 2.0);
  vec3 tgt = vec3(side * NR_W.x, NR_W.y, NR_W.z);
  if (v > 0.5 && v < 1.5) tgt = side > 0.0 ? vec3(-0.1, 0.765, 0.02) : vec3(0.1, 0.72, 0.0);           // arms crossed, the right over the left
  else if (v > 1.5 && v < 2.5) tgt = vec3(side * 0.06, 0.53, 0.2);                                   // hands between the knees
  else if (v > 2.5 && v < 3.5 && side > 0.0) tgt = vec3(0.4, 0.62, -0.08);                            // on the armrest
  else if (v > 3.5 && v < 4.5) tgt = side > 0.0 ? vec3(0.03, 0.96, -0.08) : vec3(-0.1, 0.64, 0.08);   // chin on the right hand
  else if (v > 4.5 && v < 5.5 && side > 0.0) {
    // a drink at the chest, a sip now and then (never while cheering)
    float sip = fract(uTime / 13.0 + ph * 0.37);
    float k = smoothstep(0.0, 0.05, sip) * smoothstep(0.17, 0.11, sip) * (1.0 - min(1.0, uCheer * 3.0)) * (1.0 - uHush);
    tgt = mix(vec3(0.15, 0.72, 0.1), vec3(0.05, 1.0, -0.04), k);
  }
  float ch = uCheer * iAnim.y;
  float flag = crowdBit(${TRAIT.flag}.0) * (1.0 - step(1.5, iPose.w));
  float clapping = crowdBit(${TRAIT.claps}.0) * (1.0 - flag);
  bool filming = crowdBit(${TRAIT.phone}.0) * (1.0 - hat) > 0.5 && side > 0.0;
  if (filming) return vec3(0.07, 0.99, 0.06);
  // clapping in front of the chest (higher on your feet), else both arms up
  float clapW = clamp(ch * clapping * 3.0, 0.0, 1.0);
  float beat = 0.5 + 0.5 * sin(uTime * 22.0 + ph * 5.0);
  tgt = mix(tgt, vec3(side * (0.012 + 0.07 * beat), 0.8 + 0.14 * crowdStand(), 0.03), clapW);
  float wave = sin(uTime * 9.0 + ph * 3.0);
  float up = smoothstep(0.12, 0.45, ch * (1.0 - clapping));
  return mix(tgt, vec3(side * (0.3 + 0.07 * wave), 1.42 + 0.06 * wave, -0.12), up);
}
void nearArmIK(float side, out vec3 S, out vec3 E0, out vec3 W0, out vec3 E, out vec3 W) {
  vec3 bx = vec3(side * iVar.x, 1.0, 1.0);
  S = NR_S * bx;
  E0 = NR_E * bx;
  W0 = NR_W * bx;
  float a = length(E0 - S);
  float b = length(W0 - E0);
  vec3 d = nearWristTarget(side) * vec3(iVar.x, 1.0, 1.0) - S;
  float L = length(d);
  vec3 dir = d / max(L, 1e-4);
  L = clamp(L, abs(a - b) + 0.03, a + b - 0.004);
  float ca = clamp((a * a + L * L - b * b) / (2.0 * a * L), -1.0, 1.0);
  vec3 pp = vec3(side * 0.8, -0.55, -0.3);
  pp -= dir * dot(pp, dir);
  pp = length(pp) > 1e-3 ? normalize(pp) : vec3(side, 0.0, 0.0);
  E = S + dir * (a * ca) + pp * (a * sqrt(max(0.0, 1.0 - ca * ca)));
  W = S + dir * L;
}
`;
// The sky and bounce light a seated person gets comes from the open bowl in
// front of and above them (behind is the stand and the roof), so the
// ambient is stronger on the faces toward the court: front 1.1, sides 0.8,
// back 0.5. The bodies then model round in the shade instead of reading as
// flat-lit boxes (the hemisphere alone only tells up from down).
const crowdVertNormal = /* glsl */ `
#include <beginnormal_vertex>
// (polish pass 2) the near figure (parts offset by ${NEAR_PART}): its arms posed by IK here, once for
// the normal and the position; a phone or a flag in its right hand rides the forearm
float crPart = mod(cInfo.x, ${NEAR_PART}.0);
bool crNear = cInfo.x > ${NEAR_PART - 0.5};
float crArm = cInfo.y;
if (crNear && ((crPart > 3.5 && crPart < 4.5 && crowdBit(${TRAIT.phone}.0) > 0.5 && mod(iPose.w, 2.0) < 0.5) || (crPart > 4.5 && crPart < 5.5 && crowdBit(${TRAIT.flag}.0) > 0.5 && iPose.w < 1.5))) crArm = 2.0;
bool crIK = crNear && abs(crArm) > 0.5;
vec3 crS = vec3(0.0);
vec3 crE0 = vec3(0.0);
vec3 crW0 = vec3(0.0);
vec3 crE = vec3(0.0);
vec3 crW = vec3(0.0);
if (crIK) {
  nearArmIK(sign(crArm), crS, crE0, crW0, crE, crW);
  objectNormal = abs(crArm) < 1.5 ? rotTo(objectNormal, normalize(crE0 - crS), normalize(crE - crS)) : rotTo(objectNormal, normalize(crW0 - crE0), normalize(crW - crE));
}
if (cInfo.z > 1.5) objectNormal = rotY(rotX(objectNormal, crowdHeadPitch()), crowdHeadYaw());
if (cInfo.x > 2.5 && cInfo.x < 3.5) objectNormal = rotX(objectNormal, 1.5708 * crowdStand()); // thighs
// a held phone or flag: lit as if it faced the court (both are one-sided)
if ((cInfo.x > 3.5 && cInfo.x < 4.5 && crowdBit(${TRAIT.phone}.0) > 0.5 && mod(iPose.w, 2.0) < 0.5) || (cInfo.x > 4.5 && cInfo.x < 5.5 && crowdBit(${TRAIT.flag}.0) > 0.5 && iPose.w < 1.5)) objectNormal = vec3(0.0, 0.28, 0.96);
float crOpen = 0.8 + 0.3 * objectNormal.z + 0.1 * objectNormal.y;
`;
// Per vertex, in this order: the person's build and head size; the brim
// and long-hair quads collapsed, or turned into a phone or a flag held in
// the right hand (they ride on that arm from here on); the arms posed (lap /
// crossed / knees / armrest, filming with a phone, clapping or waving);
// the head turned toward the play; the lean; standing up; idle sway and
// the cheering bounce.
const crowdVertMotion = /* glsl */ `
#include <begin_vertex>
{
  float part = crPart;
  bool near = crNear;
  float arm = cInfo.y;
  float body = cInfo.z;
  float ph = iAnim.x;
  float ch = uCheer * iAnim.y;
  float hat = mod(iPose.w, 2.0);
  float longHair = step(1.5, iPose.w);
  float phone = crowdBit(${TRAIT.phone}.0) * (1.0 - hat);
  float flag = crowdBit(${TRAIT.flag}.0) * (1.0 - longHair);
  float claps = crowdBit(${TRAIT.claps}.0);
  float st = crowdStand();
  bool prop = false;
  vec3 headPivot = vec3(0.0, 1.15, -0.2);
  vFace = part > 6.5 && part < 7.5 ? (near ? 6.0 : 1.0) : 0.0;
  vFaceP = (transformed - headPivot) * vec3(1.0 / 0.095, 1.0 / 0.115, 1.0 / 0.105);
  vPaint = vec2(iVar.w, crowdBit(${TRAIT.sunglasses}.0));
  // build: a broader or slighter upper body (a deeper chest with it)
  if (body > 0.5 && body < 1.5) {
    transformed.x *= iVar.x;
    if (part < 0.5 && abs(arm) < 0.5) {
      transformed.z = -0.2 + (transformed.z + 0.2) * (1.0 + (iVar.x - 1.0) * 0.8);
      vFace = 2.0;
      vFaceP = position;
      if (near) vFaceP.y -= 0.04; // (its shoulders sit 4 cm higher: the painted neckline with them)
    }
  }
  if (near) {
    // the hair shell: off when bald (unless under a hat), fuller on some, long hair drawn down the back
    if (part > 5.5 && part < 6.5) {
      if (crowdBit(${TRAIT.bald}.0) > 0.5 && hat < 0.5) transformed = headPivot;
      else {
        float vol = 1.0 + 0.07 * fract(ph * 13.7) * (1.0 - hat);
        vec3 r = transformed - headPivot;
        r *= vec3(vol, r.y > 0.0 ? vol : 1.0, vol);
        if (hat > 0.5 && longHair < 0.5) r.y = max(r.y, 0.012); // a cap's rim is level, it does not cover the nape
        float w = cInfo.y / ${LONG_W} * longHair;
        transformed = headPivot + r * vec3(1.0 + 0.12 * w, 1.0, 1.0) + vec3(0.0, -0.16, -0.012) * w;
      }
    }
    if (part > 9.5 && part < 10.5 && crowdBit(${TRAIT.sunglasses}.0) < 0.5) transformed = headPivot;     // sunglasses
    if (part > 10.5 && part < 11.5 && abs(iPose.z - ${POSE.drink}.0) > 0.5) transformed = vec3(0.0, 0.7, -0.2); // the cup
    if (part > 11.5 && crowdBit(${TRAIT.jacket}.0) < 0.5) transformed = vec3(0.0, 0.97, -0.205);          // a jacket's collar
  }
  if (body > 1.5 && part > 1.5) transformed = headPivot + (transformed - headPivot) * iVar.y;
  if (part > 3.5 && part < 4.5) {
    // the cap brim (wide on a sun hat), else a phone or nothing
    if (phone > 0.5) {
      vec2 q = vec2(position.x / 0.19 + 0.5, (position.z + 0.1) / 0.13 + 0.5);
      if (near) q = clamp((q - 0.5) * 1.42 + 0.5, 0.0, 1.0); // the near peak's octagon, squared
      transformed = vec3(0.165 + (q.x - 0.5) * 0.07, 0.605, 0.18 + (q.y - 0.5) * 0.14);
      arm = near ? 2.0 : 1.0;
      prop = true;
      vFace = 4.0;
      vFaceP = vec3(q, 0.0);
    } else if (hat < 0.5) transformed = headPivot;
    else if (crowdBit(${TRAIT.wideBrim}.0) > 0.5) {
      // a sun hat: the brim all round, drooping a little at the front and back
      float bz = (position.z + 0.1) / 0.13;
      transformed = near ? vec3(transformed.x * 1.65, transformed.y - 0.03, -0.195 + bz * 0.33) : vec3(transformed.x * 1.3, transformed.y - 0.02 - 0.03 * abs(bz) * 2.0, -0.19 + bz * 0.25);
    }
  }
  if (part > 4.5 && part < 5.5) {
    // long hair, else a flag on a pole (only out on a big point): the +x
    // face is the cloth, the -x face the pole, hanging from the hand at
    // rest; the cheering arm raises it
    if (flag > 0.5) {
      float u = (position.y - 0.97) / 0.2;
      float v = (position.z + 0.295) / 0.12;
      float raise = smoothstep(0.3, 0.55, ch) * smoothstep(0.0, 0.4, uStand); // big points only
      vec3 hand = vec3(0.165, 0.6, 0.15);
      if (position.x > 0.0) {
        transformed = hand + vec3((1.0 - u) * 0.46, -0.8 + v * 0.3, 0.07 * (1.0 - u) * sin(uTime * 7.0 + u * 4.0 + ph)) * raise;
        vFace = 3.0;
        vFaceP = vec3(u, v, 0.0);
      } else {
        transformed = hand + vec3((u - 0.5) * 0.03, 0.05 - 0.85 * v, 0.0) * raise;
        vFace = 5.0;
      }
      arm = near ? 2.0 : 1.0;
      prop = true;
    } else if (longHair < 0.5 || near) transformed = headPivot;
  }
  if (prop) transformed.x *= iVar.x; // in the hand of a broader or slighter person
  if (crIK) {
    // the near figure: each segment turned from its rest direction onto the IK's (the joints meet)
    if (abs(crArm) < 1.5) transformed = crS + rotTo(transformed - crS, normalize(crE0 - crS), normalize(crE - crS));
    else transformed = crE + rotTo(transformed - crE0, normalize(crW0 - crE0), normalize(crW - crE));
    // a phone held up to film: upright in front of the hand, its screen to the face
    if (part > 3.5 && part < 4.5) transformed = crW + vec3((vFaceP.x - 0.5) * 0.072, 0.07 + (vFaceP.y - 0.5) * 0.14, 0.035);
  } else if (abs(arm) > 0.5) {
    vec3 piv = vec3(arm * ${SHOULDER[0]}, ${SHOULDER[1]}, ${SHOULDER[2]});
    vec3 lap = vec3(arm * 0.17, 0.6, 0.12);
    float v = iPose.z;
    vec3 tgt = lap;
    if (v > 0.5 && v < 1.5) tgt = vec3(-arm * 0.07, 0.75, 0.04);            // arms crossed
    else if (v > 1.5 && v < 2.5) tgt = vec3(arm * 0.06, 0.53, 0.2);          // hands between the knees
    else if (v > 2.5 && v < 3.5 && arm > 0.0) tgt = vec3(0.43, 0.62, -0.08); // arm on the armrest
    bool filming = phone > 0.5 && arm > 0.0;
    float clapping = claps * (1.0 - flag) * (1.0 - uLite); // the lite figure has no forearms: it waves
    float up = filming ? 0.0 : ch * (1.0 - clapping);
    // clapping: hands together in front of the chest, about 3.5 a second
    float clapW = clamp(ch * clapping * 3.0, 0.0, 1.0);
    tgt = mix(tgt, lap, clamp(up * 2.0 + clapW, 0.0, 1.0));
    if (filming) tgt = vec3(0.07, 0.99, 0.06);                               // phone up in front of the face
    vec3 u = lap - piv;
    vec3 w = tgt - piv;
    vec3 r = rotTo(transformed - piv, normalize(u), normalize(w)) * clamp(length(w) / length(u), 0.75, 1.1);
    float wave = sin(uTime * 9.0 + ph * 3.0);
    r = rotX(r, -up * (2.55 + 0.35 * wave));
    r.x += arm * up * 0.35 * max(r.y, 0.0);
    transformed = piv + r;
    // clapping: the forearms swing up about the elbows, the hands meeting
    // in front of the chest about 3.5 times a second
    if (clapW > 0.0 && part > 0.5 && part < 1.5) {
      vec3 elb = vec3(arm * 0.215, 0.645, -0.165);
      vec3 clapT = vec3(arm * (0.02 + 0.06 * (0.5 + 0.5 * sin(uTime * 22.0 + ph * 5.0))), 0.8, 0.06);
      transformed = mix(transformed, elb + rotTo(transformed - elb, normalize(lap - elb), normalize(clapT - elb)), clapW);
    }
  }
  if (body > 1.5 && !prop) transformed = vec3(0.0, 1.02, -0.2) + rotY(rotX(transformed - vec3(0.0, 1.02, -0.2), crowdHeadPitch()), crowdHeadYaw());
  if (body > 0.5) transformed = vec3(0.0, 0.47, -0.2) + rotX(transformed - vec3(0.0, 0.47, -0.2), iPose.x * (1.0 - ch * 0.7) * (1.0 - st));
  // standing up: the hips rise and come forward over the feet, the thighs
  // swing down under them, the shins step back under the knees
  if (st > 0.0) {
    vec3 rise = vec3(0.0, 0.41, 0.23) * st;
    if (body > 0.5) transformed += rise;
    else if (part < 3.5) transformed = vec3(0.0, 0.52, -0.15) + rise + rotX(transformed - vec3(0.0, 0.52, -0.15), 1.5708 * st);
    else transformed.z -= 0.19 * st;
  }
  float above = max(transformed.y - 0.45, 0.0) * (1.0 - 0.75 * uHush);
  transformed.x += 0.02 * sin(uTime * 0.7 + ph * 1.3) * above;
  transformed.z += 0.012 * sin(uTime * 0.53 + ph) * above;
  float lift = ch * (0.08 + 0.07 * abs(sin(uTime * 7.0 + ph * 2.0))) * (1.0 - st * 0.6);
  transformed.y += step(0.42, transformed.y) * lift;
  vec2 crLight = iAnim.zw;
  if (todOn()) {
    // the session's light on this person (timeOfDay.js), at the chest: golden
    // hour's half-space instead of the baked sun, night's spill and fill
    vec3 todP = (modelMatrix * instanceMatrix * vec4(0.0, 0.95, -0.15, 1.0)).xyz;
    crLight = vec2(todDirect(iAnim.z, todP), iAnim.w * mix(1.0, todAmb(todP), uTod.x));
  }
  // (polish pass 2) the shade's bounce, less where the sun reaches; all of it per vertex
  vLight = vec4(crLight.x, crLight.y * crOpen * mix(uShadeLift.rgb, uShadeLift.aaa, clamp(crLight.x, 0.0, 1.0)));
}
`;
// Colours per part from the instance (the shirt is instanceColor). A
// raglan shirt has sleeves of the second colour (iLegs is reused: it is
// only the trousers' colour on the legs); a flag is in the hat colour (its
// holder wears no hat), a phone's case too.
const crowdVertColor = /* glsl */ `
#include <color_vertex>
{
  float part = mod(cInfo.x, ${NEAR_PART}.0);
  float hat = mod(iPose.w, 2.0);
  vec3 shirtC = vColor.rgb;
  vec3 crown = hat > 0.5 ? iHat : iHair;
  vCrown = crown;
  vSkin = iSkin;
  float flagged = crowdBit(${TRAIT.flag}.0) * step(iPose.w, 1.5);
  vColor.rgb = part < 0.5 ? vColor.rgb : part < 1.5 ? iSkin : part < 2.5 ? iHair : part < 3.5 ? iLegs : part < 4.5 ? iHat : part < 5.5 ? (flagged > 0.5 ? (position.x > 0.0 ? iHat : vec3(0.3)) : iHair) : part < 6.5 ? crown : part < 7.5 ? iSkin : iLegs;
  if (part < 0.5 && abs(cInfo.y) > 0.5 && iVar.w > ${PATTERN.raglan - 0.5} && iVar.w < ${PATTERN.raglan + 0.5}) vColor.rgb = dot(vColor.rgb, vec3(0.3, 0.59, 0.11)) > 0.4 ? vec3(0.13, 0.17, 0.28) : vec3(0.9, 0.9, 0.88);
  if (cInfo.x > ${NEAR_PART - 0.5}) {
    // (polish pass 2) the near figure's own parts: long hair below a cap, bare arms (a jacket's
    // sleeves), sunglasses, a cup (paper or a beer), a jacket's collar
    if (part > 5.5 && part < 6.5 && hat > 0.5 && cInfo.y > 0.01 && iPose.w > 1.5) vColor.rgb = iHair;
    else if (part > 8.5 && part < 9.5) vColor.rgb = crowdBit(${TRAIT.jacket}.0) > 0.5 ? shirtC : iSkin;
    else if (part > 9.5 && part < 10.5) vColor.rgb = vec3(0.03, 0.034, 0.04);
    else if (part > 10.5 && part < 11.5) vColor.rgb = fract(iAnim.x * 7.7) < 0.5 ? vec3(0.92, 0.91, 0.88) : vec3(0.86, 0.6, 0.22);
    else if (part > 11.5) vColor.rgb = shirtC * 0.92;
  }
  // (closing pass) the near figure's soft shade, baked in cInfo.z's fraction (0 on the other figures)
  vColor.rgb *= 1.0 - fract(cInfo.z);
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

// Painted per fragment, no triangles: the face (eyes, brows, mouth, the
// hairline, sunglasses on some); on the torso (vFaceP = its rest-pose
// position) a neckline, the shirt's pattern (Breton stripes, a chest print,
// a V-neck, an open shirt over a T-shirt) and the shade the lap and arms
// put on the lower torso; a flag's two bands.
const crowdFragPaint = /* glsl */ `
#include <color_fragment>
if (vFace > 0.5 && vFace < 1.5) {
  vec3 fp = normalize(vFaceP);
  diffuseColor.rgb *= facePaint(fp);
  if (vPaint.y > 0.5 && fp.z > 0.3) {
    vec2 e = vec2(abs(fp.x) - 0.34, fp.y - 0.07);
    float lens = smoothstep(0.21, 0.17, length(e * vec2(1.0, 1.5)));
    float bridge = smoothstep(0.04, 0.02, abs(fp.y - 0.11)) * step(abs(fp.x), 0.2);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.04, 0.045), max(lens, bridge * 0.8));
  }
  // hairline (or the hat) across the forehead and down the temples
  float hl = smoothstep(0.03, -0.03, 0.42 - 0.35 * abs(fp.x) - fp.y + 0.25 * max(0.0, -fp.z));
  diffuseColor.rgb = mix(diffuseColor.rgb, vCrown, hl);
} else if (vFace > 1.5 && vFace < 2.5) {
  vec3 tp = vFaceP;
  float pat = vPaint.x;
  float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  vec3 ink = lum > 0.42 ? vec3(0.11, 0.15, 0.27) : vec3(0.9, 0.9, 0.87);
  float ax = abs(tp.x);
  if (pat > ${PATTERN.stripes - 0.5} && pat < ${PATTERN.stripes + 0.5}) diffuseColor.rgb = mix(diffuseColor.rgb, ink, 0.8 * step(0.5, fract(tp.y * 13.0)));
  else if (pat > ${PATTERN.print - 0.5} && pat < ${PATTERN.print + 0.5}) diffuseColor.rgb = mix(diffuseColor.rgb, ink, 0.85 * smoothstep(0.062, 0.052, length(vec2(tp.x, (tp.y - 0.79) * 0.9))));
  else if (pat > ${PATTERN.open - 0.5} && pat < ${PATTERN.open + 0.5}) diffuseColor.rgb = mix(diffuseColor.rgb, lum > 0.5 ? vec3(0.16) : vec3(0.92), smoothstep(0.05, 0.04, ax));
  // neckline: a shallow scoop, a deep V on a V-neck
  float depth = pat > ${PATTERN.vneck - 0.5} && pat < ${PATTERN.vneck + 0.5} ? 0.1 : 0.035;
  float nk = step(tp.y, 0.99) * smoothstep(0.0, 0.006, tp.y - (0.985 - depth * (1.0 - ax / 0.07))) * step(ax, 0.07);
  diffuseColor.rgb = mix(diffuseColor.rgb, vSkin, nk);
  // the lap and the forearms shade the lower torso
  diffuseColor.rgb *= 0.76 + 0.24 * smoothstep(0.47, 0.76, tp.y);
} else if (vFace > 2.5 && vFace < 3.5) {
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.94, 0.92), 0.9 * step(0.5, vFaceP.y));
} else if (vFace > 3.5 && vFace < 4.5) {
  vec2 q = abs(vFaceP.xy - 0.5);
  diffuseColor.rgb *= 1.0 - 0.45 * step(0.4, max(q.x, q.y));
} else if (vFace > 5.5) {
  // (polish pass 2) the near figure's face, suggested by soft shading: eye sockets, the eyes as
  // small soft darks that fade out before they are under two pixels, a lit brow and nose ridge,
  // the shadow under the nose, a soft mouth; nothing with a hard edge
  vec3 fp = normalize(vFaceP);
  if (fp.z > 0.0) {
    vec2 e = vec2(abs(fp.x) - 0.33, fp.y - 0.07);
    float socket = 1.0 - 0.16 * smoothstep(0.34, 0.06, length(e * vec2(1.0, 1.45)));
    float r = length(e * vec2(1.0, 1.7));
    float px = max(fwidth(r), 1e-4);
    float eye = 1.0 - 0.62 * smoothstep(0.1, 0.03, px) * (1.0 - smoothstep(0.065 - px, 0.065 + px, r));
    float brow = 1.0 - 0.3 * smoothstep(0.05 + px, 0.0, abs(fp.y - 0.23 + 0.12 * abs(abs(fp.x) - 0.33))) * smoothstep(0.26, 0.16, abs(abs(fp.x) - 0.33));
    float nose = (1.0 + 0.06 * smoothstep(0.1, 0.0, abs(fp.x)) * smoothstep(0.22, 0.0, abs(fp.y + 0.04))) * (1.0 - 0.13 * smoothstep(0.09, 0.0, abs(fp.x)) * smoothstep(0.07, 0.0, abs(fp.y + 0.24)));
    float my = abs(fp.y + 0.43 + 0.1 * fp.x * fp.x);
    float mouth = 1.0 - 0.3 * smoothstep(0.035 + px, 0.0, my) * smoothstep(0.26, 0.14, abs(fp.x));
    diffuseColor.rgb *= mix(1.0, socket * eye * brow * nose * mouth, smoothstep(0.05, 0.4, fp.z));
    // a little warmth on the cheeks and lips
    float warm = smoothstep(0.25, 0.0, length(vec2(abs(fp.x) - 0.42, fp.y + 0.2))) * 0.5 + smoothstep(0.04, 0.0, my) * smoothstep(0.2, 0.1, abs(fp.x));
    diffuseColor.rgb *= mix(vec3(1.0), vec3(1.05, 0.95, 0.93), warm * smoothstep(0.1, 0.4, fp.z));
  }
}
`;

// seats: [{x, y, z, yaw, row, centre, long, side?, section?, sun?, ao?}],
// extras: [{x,y,z,yaw, shirt, legs, hair, excite}]
// look: {fast, slow} Vector3s the venue shares (world.js smooths them each
// frame toward the ball), so the officials and the crowd follow the same play.
// a cheer at least this loud (a big point: game.js bigApplause) brings the standers up
export const STAND_LEVEL = 0.8;
export const CROWD_FILL = 0.82; // every tier: the Performance venue draws cheaper people, not fewer
export function createCrowd(seats, { quality = 'high', extras = [], seed = 4242, hazeRange = null, look = null, tod = null } = {}) {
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
  const nearGeo = lite ? null : personGeometry({ near: true });
  const skin = new Float32Array(count * 3);
  const hair = new Float32Array(count * 3);
  const hatC = new Float32Array(count * 3);
  const legs = new Float32Array(count * 3);
  const anim = new Float32Array(count * 4);
  const pose = new Float32Array(count * 4);
  const vari = new Float32Array(count * 4);
  geo.setAttribute('iSkin', new THREE.InstancedBufferAttribute(skin, 3));
  geo.setAttribute('iHair', new THREE.InstancedBufferAttribute(hair, 3));
  geo.setAttribute('iHat', new THREE.InstancedBufferAttribute(hatC, 3));
  geo.setAttribute('iLegs', new THREE.InstancedBufferAttribute(legs, 3));
  geo.setAttribute('iAnim', new THREE.InstancedBufferAttribute(anim, 4));
  geo.setAttribute('iPose', new THREE.InstancedBufferAttribute(pose, 4));
  geo.setAttribute('iVar', new THREE.InstancedBufferAttribute(vari, 4));

  const uniforms = {
    uTime: { value: 0 },
    uCheer: { value: 0 },
    uStand: { value: 0 },
    uHush: { value: 0 },
    uLite: { value: lite ? 1 : 0 },
    uHaze: { value: new THREE.Color(0xc4d4e4) },
    uHazeRange: { value: hazeRange || new THREE.Vector3(30, 95, 0.13) },
    uLook: { value: look ? look.fast : new THREE.Vector3(0, 1, 0) },
    uLookSlow: { value: look ? look.slow : new THREE.Vector3(0, 1, 0) },
    // the time of day's session uniforms (world.js shares one set; timeOfDay.js TOD_GLSL)
    uTod: tod ? tod.uTod : { value: new THREE.Vector4(0, 0, 1, 1) },
    uTodPlane: tod ? tod.uTodPlane : { value: new THREE.Vector4(0, 0, 0, 0) },
    uTodLed: tod ? tod.uTodLed : { value: 0 },
    uShadeLift: tod && tod.uShadeLift ? tod.uShadeLift : { value: new THREE.Vector4(1, 1, 1, 1) },
  };
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + TOD_GLSL + crowdVertPars)
      .replace('#include <beginnormal_vertex>', crowdVertNormal)
      .replace('#include <begin_vertex>', crowdVertMotion)
      .replace('#include <color_vertex>', crowdVertColor)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHaze = uHazeRange.z * smoothstep(uHazeRange.x, uHazeRange.y, -mvPosition.z);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uHaze;\nvarying vec4 vLight;\nvarying float vHaze;\nvarying vec3 vFaceP;\nvarying float vFace;\nvarying vec3 vCrown;\nvarying vec3 vSkin;\nvarying vec2 vPaint;\n' + FACE_GLSL)
      .replace('#include <color_fragment>', crowdFragPaint)
      .replace('#include <aomap_fragment>', 'reflectedLight.directDiffuse *= vLight.x;\nreflectedLight.indirectDiffuse *= vLight.yzw;\n#include <aomap_fragment>')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, vHaze);');
  };
  mat.customProgramCacheKey = () => 'tennis-crowd-v7';

  // (closing pass) everyone is set up in one pass (the same seats, colours and poses as before), then
  // split: the near rows (isNear) into their own instanced mesh of the round figure, the rest here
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
  const sight = (s) => !s.extra && inSightBlock(s.long, s.row, s.side !== 2);
  // a supporters' block in matching orange on the right-hand stand
  const fanBlock = (s) => s.side === 0 && s.row >= 3 && s.row <= 6 && s.along > 2 && s.along < 6.6;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const rv = makeRng(seed + 17);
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
    // the variety added later draws from its own stream, so every seat,
    // colour and pose above stays what it was
    const allowProps = !s.extra && !dark && !child;
    const flag = allowProps && !longHair && s.long && rv() < (fan ? 0.3 : 0.014);
    const phone = allowProps && !hat && !flag && rv() < 0.04;
    const hatOn = hat && !flag;
    let traits = 0;
    if (!s.extra && rv() < (fan ? 0.8 : 0.42)) traits |= TRAIT.stands;
    if (!flag && rv() < 0.55) traits |= TRAIT.claps;
    if (phone) traits |= TRAIT.phone;
    if (flag) traits |= TRAIT.flag;
    if (!s.extra && rv() < (anim[i * 4 + 2] > 0.5 ? 0.3 : 0.12)) traits |= TRAIT.sunglasses;
    if (hatOn && rv() < 0.28) {
      traits |= TRAIT.wideBrim;
      setRGB(hatC, i, dark ? pick(DARK) : pick(SUN_HATS));
    }
    if (flag) setRGB(hatC, i, fan ? 0xe9772f : pick(FLAGS));
    if (phone) setRGB(hatC, i, pick(PHONES));
    // the flag holders are the excitable ones
    if (flag) anim[i * 4 + 1] = Math.max(anim[i * 4 + 1], 0.85);
    // some bald heads among the short-haired, hatless men
    if (!s.extra && !longHair && !hatOn && !child && rv() < 0.08) {
      traits |= TRAIT.bald;
      hair[i * 3] = skin[i * 3] * 0.93;
      hair[i * 3 + 1] = skin[i * 3 + 1] * 0.9;
      hair[i * 3 + 2] = skin[i * 3 + 2] * 0.88;
    }
    const pr = rv();
    const pattern = s.extra || dark ? (pr < 0.12 ? PATTERN.open : PATTERN.plain) : pr < 0.5 ? PATTERN.plain : pr < 0.6 ? PATTERN.stripes : pr < 0.72 ? PATTERN.print : pr < 0.83 ? PATTERN.vneck : pr < 0.91 ? PATTERN.open : PATTERN.raglan;
    const b = rv();
    vari[i * 4] = s.extra ? 1 : child ? 0.92 : (longHair ? 0.93 : 1) * (0.93 + 0.2 * b * b);
    vari[i * 4 + 1] = s.extra ? 1 : 0.93 + rv() * 0.13;
    // (polish pass 2: drawn after everything above, so every seat, colour and pose there stays) a
    // hand to the chin or a drink instead of the lap for some; a jacket on some (darker, not in the sun)
    const r2 = rv();
    const r3 = rv();
    let armPose = phone || flag ? 0 : variant;
    let lean2 = lean;
    if (!s.extra && armPose === 0 && !dark) {
      if (r2 < 0.16) {
        armPose = POSE.chin;
        lean2 = 0.2 + (r3 - 0.5) * 0.1;
      } else if (r2 < 0.34 && !child) armPose = POSE.drink;
    }
    if (!s.extra && !flag && !fan && r3 < (anim[i * 4 + 2] > 0.5 ? 0.07 : 0.16)) {
      traits |= TRAIT.jacket;
      c.set(pick(JACKETS)).multiplyScalar(0.9 + rv() * 0.15);
      if (dark) c.multiplyScalar(0.6);
      mesh.setColorAt(i, c);
    }
    vari[i * 4 + 2] = traits;
    vari[i * 4 + 3] = traits & TRAIT.jacket ? PATTERN.open : pattern;
    pose[i * 4] = lean2;
    pose[i * 4 + 1] = headYaw;
    pose[i * 4 + 2] = armPose;
    pose[i * 4 + 3] = (hatOn ? 1 : 0) + (longHair ? 2 : 0);
  }
  // the near rows: their own mesh (one more draw, the same material and program); the far one keeps the rest
  let nearMesh = null;
  if (nearGeo) {
    const near = [];
    const far = [];
    for (let i = 0; i < all.length; i++) (isNear(all[i]) ? near : far).push(i);
    const split = (g, idx) => {
      for (const [name, size] of [['iSkin', 3], ['iHair', 3], ['iHat', 3], ['iLegs', 3], ['iAnim', 4], ['iPose', 4], ['iVar', 4]]) {
        const src = geo.attributes[name].array;
        const dst = new Float32Array(idx.length * size);
        for (let j = 0; j < idx.length; j++) for (let k = 0; k < size; k++) dst[j * size + k] = src[idx[j] * size + k];
        g.setAttribute(name, new THREE.InstancedBufferAttribute(dst, size));
      }
    };
    const fill = (target, idx) => {
      for (let j = 0; j < idx.length; j++) {
        mesh.getMatrixAt(idx[j], m);
        target.setMatrixAt(j, m);
        mesh.getColorAt(idx[j], c);
        target.setColorAt(j, c);
      }
    };
    split(nearGeo, near);
    // (polish pass 2: the near figure's sunglasses are geometry, its face is not painted)
    nearMesh = new THREE.InstancedMesh(nearGeo, mat, near.length);
    nearMesh.name = 'crowd-near';
    nearMesh.frustumCulled = false;
    fill(nearMesh, near);
    const farGeo = geo;
    const farMesh = new THREE.InstancedMesh(farGeo.clone(), mat, far.length);
    split(farMesh.geometry, far);
    fill(farMesh, far);
    farMesh.name = 'crowd';
    farMesh.frustumCulled = false;
    mesh.dispose();
    for (const mm of [nearMesh, farMesh]) {
      mm.instanceMatrix.needsUpdate = true;
      if (mm.instanceColor) mm.instanceColor.needsUpdate = true;
      mm.matrixAutoUpdate = false;
      mm.updateMatrix();
    }
    return crowdHandle(farMesh, nearMesh, count, uniforms);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return crowdHandle(mesh, null, count, uniforms);
}

// The near rows (polish pass 2): the people within NEAR_DIST (8.75 m: the first three rows) of where you
// play (the court's near half, x within 4 m of the centre line, from the
// net to behind the baseline, eye height) draw the rigged figure: the side
// stands' first rows level with your half and the stand behind you; the
// far end's first rows (30 m away) keep the 74-triangle figure. NEAR_ROWS:
// the deepest row the rule reaches.
export const NEAR_DIST = 8.75;
export const NEAR_ROWS = 4;
export const playDist = (x, y, z) => Math.hypot(x - Math.max(-4, Math.min(4, x)), y - 1.7, z - Math.max(1, Math.min(13, z)));
const isNear = (s) => !s.extra && playDist(s.x, s.y + 1.0, s.z) < NEAR_DIST;

function crowdHandle(mesh, nearMesh, count, uniforms) {
  let level = 0; // current excitement
  let target = 0;
  let standFor = 0; // seconds the standers stay up after a big point
  return {
    mesh,
    nearMesh, // (closing pass) the near rows' round figures: null on the Performance tier
    count,
    uniforms,
    cheer(lv = 1) {
      target = Math.max(target, THREE.MathUtils.clamp(lv, 0, 1));
      if (lv >= STAND_LEVEL) standFor = Math.max(standFor, 3.2);
    },
    // (polish pass 2) 0..1, how still the crowd sits (world.js: the ball in play)
    hush(v) {
      uniforms.uHush.value = v;
    },
    update(dt, time) {
      // quick attack, ~2 s release
      if (target > level) level = Math.min(target, level + dt * 6);
      else level = Math.max(0, level - dt * 0.55);
      target = Math.max(0, target - dt * 1.2);
      // up over ~0.7 s, back down over ~1.5 s (each stander in their own
      // slice of it: crowdStand() in the shader)
      standFor = Math.max(0, standFor - dt);
      const u = uniforms.uStand;
      u.value = standFor > 0 ? Math.min(1, u.value + dt * 1.4) : Math.max(0, u.value - dt * 0.65);
      uniforms.uTime.value = time;
      uniforms.uCheer.value = level;
    },
  };
}

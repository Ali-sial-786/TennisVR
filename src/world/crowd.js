// The crowd: one InstancedMesh of 64-triangle seated spectators. Shirt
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
//   full (64 triangles, the Quality / Balanced venue): a torso whose front
//     is a hexagon (sloped shoulders up to the neck), a neck front, a
//     smooth-shaded round head with a face,
//     bent arms (upper arm + forearm with the hand on the lap), thighs and
//     shins, a cap brim and long hair that collapse when not worn;
//   lite (30 triangles, the Performance venue): the same silhouette from the
//     faces that face the court (no back or underside, no neck, brim or long
//     hair, an octahedral head with the same painted face), so that tier
//     keeps every seat filled for fewer triangles than it drew at 30 %.
export const CROWD_TRIS = Object.freeze({ full: 64, lite: 30 });
export const HEAD_PIVOT = Object.freeze([0, 1.15, -0.2]);
// the shoulder joint (x mirrored), where the sloped shoulder meets the arm
const SHOULDER = [0.2, 0.885, -0.215];
// Per-person traits (bits of iVar.z) and shirt patterns (iVar.w).
export const TRAIT = Object.freeze({ stands: 1, claps: 2, phone: 4, flag: 8, sunglasses: 16, wideBrim: 32 });
export const PATTERN = Object.freeze({ plain: 0, stripes: 1, print: 2, vneck: 3, open: 4, raglan: 5 });

// Torso levels: [half width, height, front z, back z]: waist, shoulder,
// neck base. Triangles are wound outward from the torso's centre (convex).
const TORSO = { waist: [0.16, 0.47, -0.08, -0.3], shoulder: [0.19, 0.885, -0.125, -0.3], neck: [0.07, 0.985, -0.155, -0.275] };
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
  if (!lite) quad(P(N, -1, 1), P(N, 1, 1), P(N, 1, 0), P(N, -1, 0)); // neck plateau
  const g = new THREE.BufferGeometry().setFromPoints(out);
  g.computeVertexNormals();
  return g;
}

// The near figure (closing pass: the front rows read as low-poly papercraft
// from the court): the same rig, parts and body groups as the full figure
// (so the one shader poses, colours and paints it, and props still ride on
// the brim and long-hair quads), built round: an 8-sided lofted torso with
// rounded shoulders, a neck, an 80-triangle head with a narrower jaw, tubes
// for the arms (a short sleeve, a bare forearm, a hand resting on the lap)
// and the legs, and a soft shade baked per vertex (under the chin, the
// armpits, the lap, the thighs' undersides). NEAR_TRIS triangles.
export const NEAR_TRIS = 284;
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
function nearFigure(add, m, t, q, s) {
  const [hx, hy, hz] = HEAD_PIVOT;
  const sm = (a, b, x) => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };
  // torso loft: [y, half width, front z, back z], 8 sides, a flat face to the front, cap under the neck
  const rings = [[0.47, 0.15, -0.09, -0.29], [0.72, 0.172, -0.1, -0.3], [0.9, 0.18, -0.13, -0.285], [0.99, 0.085, -0.158, -0.252]];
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
  const top = (rings.length - 1) * S;
  for (let i = 1; i < S - 1; i++) ti.push(top, top + i + 1, top + i);
  const torso = new THREE.BufferGeometry();
  torso.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3));
  torso.setIndex(ti);
  torso.computeVertexNormals();
  // (the lap and the forearms shade the lower torso; the sides and back a little)
  add(torso, m.identity(), 0, 0, 1, false, null, (v, n) => 0.16 * sm(0.62, 0.47, v.y) + 0.08 * (1 - Math.max(0, n.z)));
  // head: an 80-triangle sphere, the jaw narrower, smooth-shaded; crown / back hair / face as the full figure's
  const head = new THREE.IcosahedronGeometry(0.105, 1);
  const hp = head.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    const y = hp.getY(i);
    const k = y < 0 ? 1 - 0.18 * Math.min(1, -y / 0.105) : 1;
    hp.setX(i, hp.getX(i) * k);
    hp.setZ(i, hp.getZ(i) * (y < 0 ? 1 - 0.06 * Math.min(1, -y / 0.105) : 1));
  }
  const face = (x, y, z) => {
    const l = Math.hypot(x, y, z) || 1;
    const ny = y / l;
    const nz = z / l;
    return ny > 0.7 || (ny > 0.15 && nz < 0.2) ? 6 : nz < -0.25 ? 2 : 7;
  };
  m.compose(t.set(hx, hy - 0.012, hz), q.identity(), s.set(0.9, 1.1, 1));
  add(head, m, face, 0, 2, true, null, (v) => 0.1 * sm(hy - 0.03, hy - 0.12, v.y));
  // neck (skin, 6-sided, open)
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
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  tube(V3(0, 0.95, -0.205), V3(0, 1.07, -0.2), 0.06, 0.052, 6, 1, 0, 2, () => 0.22);
  // cap brim and long hair: the full figure's quads (the shader turns them into a phone or a flag)
  m.compose(t.set(0, hy + 0.055, hz + 0.1), q.identity(), s.set(0.19, 0.012, 0.13));
  add(unitBox([0, 1, 2, 4, 5]), m, 4, 0, 2);
  m.compose(t.set(0, hy - 0.08, hz - 0.035), q.identity(), s.set(0.2, 0.2, 0.12));
  add(unitBox([2, 3, 4, 5]), m, 5, 0, 2);
  // arms: a short sleeve (shirt), the bare forearm and a hand on the lap (skin)
  for (const sgn of [-1, 1]) {
    const sh = V3(sgn * SHOULDER[0], SHOULDER[1], SHOULDER[2]);
    const el = V3(sgn * 0.215, 0.645, -0.165);
    const wr = V3(sgn * 0.17, 0.6, 0.12);
    const inner = (v, n) => 0.14 * Math.max(0, -n.x * sgn); // the side toward the body
    // (the sleeve closed at its hem, so its inside never shows; the forearm starts inside it)
    tube(V3(sgn * 0.188, 0.9, -0.215), el.clone().lerp(sh, 0.12), 0.056, 0.05, 6, 0, sgn, 1, inner, false);
    tube(el.clone().lerp(sh, 0.3), wr, 0.04, 0.031, 6, 1, sgn, 1, inner);
    const hand = mitten();
    const hq = new THREE.Quaternion().setFromUnitVectors(V3(0, 0, 1), wr.clone().sub(el).normalize());
    m.compose(wr.clone().add(V3(0, -0.012, 0.045)), hq, s.set(0.042, 0.022, 0.06));
    add(hand, m, 1, sgn, 1, true);
  }
  // legs: thighs along the seat, shins down from the knees (6-sided, open)
  for (const sgn of [-1, 1]) {
    const under = (v, n) => 0.22 * Math.max(0, -n.y);
    tube(V3(sgn * 0.09, 0.525, -0.16), V3(sgn * 0.1, 0.525, 0.27), 0.075, 0.065, 6, 3, 0, 0, under);
    tube(V3(sgn * 0.1, 0.5, 0.29), V3(sgn * 0.1, 0.03, 0.31), 0.055, 0.042, 6, 8, 0, 0, (v) => 0.12 * sm(0.3, 0.05, v.y));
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
        info.push(pt, arm, body + (ao ? Math.min(0.35, Math.max(0, ao(v, n))) : 0));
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
  // arms: upper arm from the shoulder, forearm to the hand on the lap; only
  // the top / front and outer faces (lite: one segment, two faces)
  const FRONT = new THREE.Vector3(0, 0, 1);
  const TOP = new THREE.Vector3(0, 1, 0.35).normalize();
  for (const sgn of [-1, 1]) {
    const sh = new THREE.Vector3(sgn * SHOULDER[0], SHOULDER[1], SHOULDER[2]);
    const el = new THREE.Vector3(sgn * 0.215, 0.645, -0.165);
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
  add(unitBox([0, 1, 2, 3, 5]), m, 8, 0, 0, false, ['y', 0.5]);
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
uniform float uLite; // 1 on the Performance tier's lite figure (a uniform, not a define: one program)
uniform vec3 uHazeRange;
uniform vec3 uLook; // where the play is (the ball), smoothed on the CPU
uniform vec3 uLookSlow; // the same, slower: some people lag a little
varying vec2 vLight;
varying float vOpen;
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
  float follow = 0.6 + 0.35 * fract(ph * 5.31);
  float yaw = mix(iPose.y, clamp(d, -1.15, 1.15), follow);
  return yaw * (1.0 - uCheer * iAnim.y * 0.6);
}
// How far up this person is (0 seated .. 1 standing): only the standers,
// each at their own point of the ovation, so the stand rises in a ripple.
float crowdStand() {
  if (crowdBit(${TRAIT.stands}.0) < 0.5) return 0.0;
  float th = 0.04 + 0.5 * fract(iAnim.x * 7.13);
  return smoothstep(th, th + 0.3, uStand);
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
if (cInfo.x > 2.5 && cInfo.x < 3.5) objectNormal = rotX(objectNormal, 1.5708 * crowdStand()); // thighs
// a held phone or flag: lit as if it faced the court (both are one-sided)
if ((cInfo.x > 3.5 && cInfo.x < 4.5 && crowdBit(${TRAIT.phone}.0) > 0.5 && mod(iPose.w, 2.0) < 0.5) || (cInfo.x > 4.5 && cInfo.x < 5.5 && crowdBit(${TRAIT.flag}.0) > 0.5 && iPose.w < 1.5)) objectNormal = vec3(0.0, 0.28, 0.96);
vOpen = 0.8 + 0.3 * objectNormal.z + 0.1 * objectNormal.y;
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
  float part = cInfo.x;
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
  vFace = part > 6.5 && part < 7.5 ? 1.0 : 0.0;
  vFaceP = (transformed - headPivot) * vec3(1.0 / 0.095, 1.0 / 0.115, 1.0 / 0.105);
  vPaint = vec2(iVar.w, crowdBit(${TRAIT.sunglasses}.0));
  // build: a broader or slighter upper body (a deeper chest with it)
  if (body > 0.5 && body < 1.5) {
    transformed.x *= iVar.x;
    if (part < 0.5 && abs(arm) < 0.5) {
      transformed.z = -0.2 + (transformed.z + 0.2) * (1.0 + (iVar.x - 1.0) * 0.8);
      vFace = 2.0;
      vFaceP = position;
    }
  }
  if (body > 1.5 && part > 1.5) transformed = headPivot + (transformed - headPivot) * iVar.y;
  if (part > 3.5 && part < 4.5) {
    // the cap brim (wide on a sun hat), else a phone or nothing
    if (phone > 0.5) {
      vec2 q = vec2(position.x / 0.19 + 0.5, (position.z + 0.1) / 0.13 + 0.5);
      transformed = vec3(0.165 + (q.x - 0.5) * 0.07, 0.605, 0.18 + (q.y - 0.5) * 0.14);
      arm = 1.0;
      prop = true;
      vFace = 4.0;
      vFaceP = vec3(q, 0.0);
    } else if (hat < 0.5) transformed = headPivot;
    else if (crowdBit(${TRAIT.wideBrim}.0) > 0.5) {
      // a sun hat: the brim all round, drooping a little at the front and back
      float bz = (position.z + 0.1) / 0.13;
      transformed = vec3(transformed.x * 1.3, transformed.y - 0.02 - 0.03 * abs(bz) * 2.0, -0.19 + bz * 0.25);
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
      arm = 1.0;
      prop = true;
    } else if (longHair < 0.5) transformed = headPivot;
  }
  if (prop) transformed.x *= iVar.x; // in the hand of a broader or slighter person
  if (abs(arm) > 0.5) {
    vec3 piv = vec3(arm * ${SHOULDER[0]}, ${SHOULDER[1]}, ${SHOULDER[2]});
    vec3 lap = vec3(arm * 0.17, 0.6, 0.12);
    float v = iPose.z;
    vec3 tgt = lap;
    if (v > 0.5 && v < 1.5) tgt = vec3(-arm * 0.07, 0.79, -0.04);            // arms crossed
    else if (v > 1.5 && v < 2.5) tgt = vec3(arm * 0.06, 0.53, 0.2);          // hands between the knees
    else if (v > 2.5 && arm > 0.0) tgt = vec3(0.43, 0.62, -0.08);            // arm on the armrest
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
  if (body > 1.5 && !prop) transformed = vec3(0.0, 1.02, -0.2) + rotY(transformed - vec3(0.0, 1.02, -0.2), crowdHeadYaw());
  if (body > 0.5) transformed = vec3(0.0, 0.47, -0.2) + rotX(transformed - vec3(0.0, 0.47, -0.2), iPose.x * (1.0 - ch * 0.7) * (1.0 - st));
  // standing up: the hips rise and come forward over the feet, the thighs
  // swing down under them, the shins step back under the knees
  if (st > 0.0) {
    vec3 rise = vec3(0.0, 0.41, 0.23) * st;
    if (body > 0.5) transformed += rise;
    else if (part < 3.5) transformed = vec3(0.0, 0.52, -0.15) + rise + rotX(transformed - vec3(0.0, 0.52, -0.15), 1.5708 * st);
    else transformed.z -= 0.19 * st;
  }
  float above = max(transformed.y - 0.45, 0.0);
  transformed.x += 0.02 * sin(uTime * 0.7 + ph * 1.3) * above;
  transformed.z += 0.012 * sin(uTime * 0.53 + ph) * above;
  float lift = ch * (0.08 + 0.07 * abs(sin(uTime * 7.0 + ph * 2.0))) * (1.0 - st * 0.6);
  transformed.y += step(0.42, transformed.y) * lift;
  vLight = iAnim.zw;
  if (todOn()) {
    // the session's light on this person (timeOfDay.js), at the chest: golden
    // hour's half-space instead of the baked sun, night's spill and fill
    vec3 todP = (modelMatrix * instanceMatrix * vec4(0.0, 0.95, -0.15, 1.0)).xyz;
    vLight = vec2(todDirect(iAnim.z, todP), iAnim.w * mix(1.0, todAmb(todP), uTod.x));
  }
}
`;
// Colours per part from the instance (the shirt is instanceColor). A
// raglan shirt has sleeves of the second colour (iLegs is reused: it is
// only the trousers' colour on the legs); a flag is in the hat colour (its
// holder wears no hat), a phone's case too.
const crowdVertColor = /* glsl */ `
#include <color_vertex>
{
  float part = cInfo.x;
  float hat = mod(iPose.w, 2.0);
  vec3 crown = hat > 0.5 ? iHat : iHair;
  vCrown = crown;
  vSkin = iSkin;
  float flagged = crowdBit(${TRAIT.flag}.0) * step(iPose.w, 1.5);
  vColor.rgb = part < 0.5 ? vColor.rgb : part < 1.5 ? iSkin : part < 2.5 ? iHair : part < 3.5 ? iLegs : part < 4.5 ? iHat : part < 5.5 ? (flagged > 0.5 ? (position.x > 0.0 ? iHat : vec3(0.3)) : iHair) : part < 6.5 ? crown : part < 7.5 ? iSkin : iLegs;
  if (part < 0.5 && abs(cInfo.y) > 0.5 && iVar.w > ${PATTERN.raglan - 0.5} && iVar.w < ${PATTERN.raglan + 0.5}) vColor.rgb = dot(vColor.rgb, vec3(0.3, 0.59, 0.11)) > 0.4 ? vec3(0.13, 0.17, 0.28) : vec3(0.9, 0.9, 0.88);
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
    uLite: { value: lite ? 1 : 0 },
    uHaze: { value: new THREE.Color(0xc4d4e4) },
    uHazeRange: { value: hazeRange || new THREE.Vector3(30, 95, 0.13) },
    uLook: { value: look ? look.fast : new THREE.Vector3(0, 1, 0) },
    uLookSlow: { value: look ? look.slow : new THREE.Vector3(0, 1, 0) },
    // the time of day's session uniforms (world.js shares one set; timeOfDay.js TOD_GLSL)
    uTod: tod ? tod.uTod : { value: new THREE.Vector4(0, 0, 1, 1) },
    uTodPlane: tod ? tod.uTodPlane : { value: new THREE.Vector4(0, 0, 0, 0) },
    uTodLed: tod ? tod.uTodLed : { value: 0 },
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
      .replace('#include <common>', '#include <common>\nuniform vec3 uHaze;\nvarying vec2 vLight;\nvarying float vOpen;\nvarying float vHaze;\nvarying vec3 vFaceP;\nvarying float vFace;\nvarying vec3 vCrown;\nvarying vec3 vSkin;\nvarying vec2 vPaint;\n' + FACE_GLSL)
      .replace('#include <color_fragment>', crowdFragPaint)
      .replace('#include <aomap_fragment>', 'reflectedLight.directDiffuse *= vLight.x;\nreflectedLight.indirectDiffuse *= vLight.y * vOpen;\n#include <aomap_fragment>')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, vHaze);');
  };
  mat.customProgramCacheKey = () => 'tennis-crowd-v6';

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
  const sight = (s) => !s.extra && inSightBlock(s.long, s.row);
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
      hair[i * 3] = skin[i * 3] * 0.93;
      hair[i * 3 + 1] = skin[i * 3 + 1] * 0.9;
      hair[i * 3 + 2] = skin[i * 3 + 2] * 0.88;
    }
    const pr = rv();
    const pattern = s.extra || dark ? (pr < 0.12 ? PATTERN.open : PATTERN.plain) : pr < 0.5 ? PATTERN.plain : pr < 0.6 ? PATTERN.stripes : pr < 0.72 ? PATTERN.print : pr < 0.83 ? PATTERN.vneck : pr < 0.91 ? PATTERN.open : PATTERN.raglan;
    const b = rv();
    vari[i * 4] = s.extra ? 1 : child ? 0.92 : (longHair ? 0.93 : 1) * (0.92 + 0.3 * b * b);
    vari[i * 4 + 1] = s.extra ? 1 : 0.93 + rv() * 0.13;
    vari[i * 4 + 2] = traits;
    vari[i * 4 + 3] = pattern;
    pose[i * 4] = lean;
    pose[i * 4 + 1] = headYaw;
    pose[i * 4 + 2] = phone || flag ? 0 : variant;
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
    // no painted sunglasses up close (they read as a mask on the round head)
    const nv = nearGeo.attributes.iVar.array;
    for (let j = 0; j < near.length; j++) nv[j * 4 + 2] = nv[j * 4 + 2] & ~TRAIT.sunglasses;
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

// The near rows (closing pass): the first NEAR_ROWS rows of every stand, the
// people within ~6 m of where a player can stand (the round figure).
export const NEAR_ROWS = 3;
const isNear = (s) => !s.extra && s.row < NEAR_ROWS;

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

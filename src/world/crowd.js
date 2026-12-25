// The crowd: one InstancedMesh of 76-triangle seated spectators. Shirt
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
import { Skin, loft, upperBody, faceSkin, hairSkin, HEAD_R } from './people.js';

// A summer crowd: lots of white, light blue and navy, some pastels and a
// few strong colours. [hex, weight]
const SHIRTS = [
  // (graphics audit: big flat orange and white figures) no paper white, the strong colours washed a few times
  [0xd9d7cf, 4], [0xcdc7ba, 5], [0xc3bcab, 5], [0xb9c4cc, 4], [0x9aa58e, 3],
  [0xa9c8e8, 5], [0x8fb4dc, 4], [0xc5dbef, 4],
  [0x1e2a44, 5], [0x2b3f66, 4], [0x34496e, 3],
  [0x232323, 4], [0x3a3a3a, 3],
  [0x8a8d92, 3], [0xa9acb0, 4],
  [0xcbb994, 3], [0xb7a58a, 3],
  [0xcf9fae, 3], [0xa6c7b4, 2], [0xd2c58c, 2], [0xd3aa8c, 2],
  [0xa63a34, 3], [0xb25c4b, 3],
  [0x2f6b4f, 2], [0x6e9e6a, 2],
  [0xb58343, 2], [0x3f7f8a, 2],
];
const SHIRT_TOTAL = SHIRTS.reduce((a, s) => a + s[1], 0);
const SKINS = [0xf1c9a5, 0xe6b48f, 0xd9a27a, 0xc68b63, 0xa86e4a, 0x8a5636, 0x6b3f26, 0xf3d4b8];
const HAIR = [0x1c1511, 0x2e2018, 0x4a3221, 0x6b4a2e, 0x8f6a42, 0xb89464, 0x9a9690, 0xaaa499, 0x2a1d16]; // (ninth audit: no white: in the sun it was a bathing cap)
const FANS = [0xb0623a, 0x2c3a55, 0xc7a184, 0x8a4f33, 0x5b6f8c, 0xc3bcab, 0xa56a45, 0x3a3a3a]; // (a supporters' block, no more one orange slab)
const HATS = [0xdcdad2, 0xdcdad2, 0xd8ccb0, 0xd8c79a, 0x1e2a44, 0xc23a30, 0x26282c, 0x8fb4dc];
const SUN_HATS = [0xd8ccb0, 0xcdbc90, 0xdcdad2, 0xc9b48a, 0x9a8f78];
const FLAGS = [0xc8102e, 0x1e3f8f, 0x00843d, 0xf2c200, 0xd52b1e, 0x0055a4];
const PHONES = [0x151618, 0x151618, 0x2a2c30, 0xe8e8e6, 0xd9b8c0];
// jackets (the near figure's long sleeves and collar; an open front over the shirt)
const JACKETS = [0x1e2a44, 0x23262c, 0x3b4a5e, 0x8a7a5c, 0x4d5a3f, 0x5b6f8c, 0x6b2f35, 0x9aa0a6, 0xc9bfa8];
const LEGS = [0x23262c, 0x2c3a55, 0x4a5060, 0xa99c80, 0xb5ac99, 0x3a3530, 0x5d6b7c, 0xc6bfb0, 0x6b7f99]; // (no white ones: in the sun a row of knees was a white zigzag)

// Build the person geometry. Origin: on the step floor at the seat's front
// edge; the person faces +z, hips at seat height 0.45 m. Per vertex:
// cInfo = (part, arm side, body group: 0 legs / 1 torso+arms / 2 head).
// Parts: 0 shirt, 1 skin, 2 hair, 3 legs (thighs), 4 hat brim, 5 long hair,
// 6 crown (hat if wearing one, else hair), 7 face (skin, with eyes, brows
// and mouth painted by the fragment shader from the head-local position),
// 8 shins.
//
// Two builds, the same rig and parts, one draw call either way:
//   full (100 triangles, the Quality / Balanced venue; blind audit 11): a torso narrower at the waist
//     than at the chest, a yoke sloping from the neck out over round shoulders, arms that hang beside
//     it with a gap of shade between: a short sleeve, a bare upper arm, an elbow, a forearm and a hand,
//     posed by the near figure's IK; a head with a dome of a crown and a jaw; the thighs' tops; a cap
//     brim and long hair that collapse when not worn;
//   lite (30 triangles, the Performance venue): the same silhouette from the
//     faces that face the court (no back or underside, no neck, brim or long
//     hair, an octahedral head with the same painted face), so that tier
//     keeps every seat filled for fewer triangles than it drew at 30 %.
//   end (32, perf pass 6; the far end of the full venue, 30 m from you): the
//     lite figure's torso, head and legs, arms in two bones as the full one's
//     (bare arms, and hands that clap).
//   side (52, perf pass 6; all but the near rows at light level 2): the end figure
//     with the full one's round head and the neck.
export const CROWD_TRIS = Object.freeze({ full: 100, lite: 30, end: 32, side: 60 });
export const HEAD_PIVOT = Object.freeze([0, 1.15, -0.2]);
// the shoulder joint (x mirrored), where the sloped shoulder meets the arm
const SHOULDER = [0.182, 0.9, -0.215];
// Per-person traits (bits of iVar.z) and shirt patterns (iVar.w).
export const TRAIT = Object.freeze({ stands: 1, claps: 2, phone: 4, flag: 8, sunglasses: 16, wideBrim: 32, jacket: 64, bald: 128 });
// arm poses (iPose.z): the far figure draws 4 and 5 as the lap
export const POSE = Object.freeze({ lap: 0, crossed: 1, knees: 2, armrest: 3, chin: 4, drink: 5 });
export const PATTERN = Object.freeze({ plain: 0, stripes: 1, print: 2, vneck: 3, open: 4, raglan: 5, block: 6, check: 7, polo: 8, dots: 9 });

// Torso levels: [half width, height, front z, back z]: waist, shoulder,
// neck base. Triangles are wound outward from the torso's centre (convex).
// (fourth audit: "bottle-necked mannequins": cones whose sides ran up into a long thin neck. The
// shoulders are as wide as people's and end in a corner, the deltoid, and the head sits HEAD_DROP
// lower on them, a third less neck to see, and is a little larger)
// (blind audit 11: bells. The chest is now the widest ring, the waist under it the narrowest, and the
// shoulders' width is the arms', which hang outside with a gap of shade)
const TORSO = { waist: [0.124, 0.47, -0.08, -0.3], shoulder: [0.166, 0.9, -0.118, -0.3], neck: [0.07, 0.988, -0.15, -0.275] };
const HEAD_DROP = 0.027;
const HEAD_SIZE = { near: [1.02, 0.975, 0.985], far: [1.1, 1.045, 1.08] };
const NECK_SHOWN = 0.018; // m the far figures' heads sit higher than the near one's: a neck to see // of the head as built: [wide, high, deep]
function torsoGeometry(lite, front = false, bareNeck = 0) {
  const P = (lv, sx, front) => new THREE.Vector3(sx * lv[0], lv[1], front ? lv[2] : lv[3]);
  const { waist: W, shoulder: S } = TORSO;
  const N = [TORSO.neck[0], TORSO.neck[1] + bareNeck, ...TORSO.neck.slice(2)]; // (up to the chin where the figure has no neck of its own)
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
    if (!front) quad(P(W, sx, 1), P(W, sx, 0), P(S, sx, 0), P(S, sx, 1)); // side (front: the arms cover it)
    if (!lite) quad(P(S, sx, 1), P(S, sx, 0), P(N, sx, 0), P(N, sx, 1)); // shoulder slope
  }
  // (no plateau at the neck: every seat is above your eye, nobody sees it)
  const g = new THREE.BufferGeometry().setFromPoints(out);
  g.computeVertexNormals();
  return g;
}

// The near figure: the people within NEAR_DIST of where you play draw it; the
// same shader (its parts are offset by NEAR_PART, so one program poses both
// figures). Built as a rig of smooth skins (people.js), not of boxes:
//   - a torso out of whose armholes the sleeves grow: neck, trapezius,
//     shoulder and sleeve are one slope, shaded as one surface (its back,
//     which nobody sees, is left out);
//   - arms the vertex shader poses with two-bone IK toward a wrist target
//     (lap, arms crossed, hands between the knees, the armrest, a hand to the
//     chin, a drink, filming, clapping, waving). cInfo.y = side x 0.7 the
//     shoulder (half the arm's turn), 1 the upper arm, 1.5 the elbow (halfway
//     between its two bones), 2 the forearm and the hand: the skin bends at
//     the joints instead of two tubes meeting in a ball;
//   - a head with a face in its shape (the same one the officials have) and
//     hair with a hairline, a cap over hair, long hair (its lower edge drawn
//     down the back in the shader), or a bald crown;
//   - geometry for what the far figure paints: a cap brim, sunglasses, a
//     jacket's collar (with long sleeves), a cup, a phone, a flag;
//   - a soft shade baked per vertex (under the chin, the sleeves, the arms, the lap).
export const NEAR_PART = 16;
export const NEAR_TRIS = 536;
// the rig's rest pose (x mirrored): shoulder joint, elbow, wrist (the shader has the same numbers)
// (blind audit 11: the forearms stuck straight out of the front: now the elbows hang by the ribs and the
// hands meet over the lap)
export const NEAR_RIG = Object.freeze({ shoulder: [0.177, 0.893, -0.208], elbow: [0.215, 0.638, -0.188], wrist: [0.105, 0.568, 0.062] });
// the shoulder, elbow and arm codes of cInfo.y (both figures; ARM_LITE: the Performance figure's one-piece arm)
const ARM_LITE = 3;
// the hair's lowest ring: cInfo.y = HAIR_EDGE + the long-hair weight x LONG_W (the ring above it, where a
// cap ends and the hair below it starts: 0.03 the cap's edge, 0.06 the hair's)
const LONG_W = 0.34;
const HAIR_EDGE = 0.1;
const D2R = Math.PI / 180;
// a flat octagon in the unit square (x, z), its two faces (12 triangles)
function peakGeometry() {
  const p = [];
  for (const y of [0.5, -0.5]) for (let i = 0; i < 8; i++) p.push(Math.cos((i * Math.PI) / 4) * 0.5, y, Math.sin((i * Math.PI) / 4) * 0.5);
  const idx = [];
  for (let i = 1; i < 7; i++) idx.push(0, i + 1, i, 8, 8 + i, 8 + i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  g.setAttribute('normal', new THREE.Float32BufferAttribute(p.map((v, i) => (i % 3 === 1 ? v * 1.6 : v * 1.4)), 3)); // (rounded to its rim, not a flat plate)
  return g;
}
function nearFigure(addRaw, addSkin, m, t, q, s) {
  const add = (geo, matrix, part, arm, body, smooth, round, ao) => addRaw(geo, matrix, typeof part === 'function' ? (...a) => part(...a) + NEAR_PART : part + NEAR_PART, arm, body, smooth, round, ao);
  const [hx, hy, hz] = HEAD_PIVOT;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const sm = (a, b, x) => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };
  // tags to parts: {k, ao, arm}
  const PARTS = { shirt: 0, skin: 1, face: 7, ear: 1, hair: 6, bare: 9, legs: 3, shin: 8 };
  const skin = (sk, matrix, body) => addSkin(sk, matrix, (g) => PARTS[g.k] + NEAR_PART, body);
  const { shoulder: SH, elbow: EL, wrist: WR } = NEAR_RIG;
  const body = new Skin();
  // the torso: [y, half width, front z, back z], open at the back; the armholes between rings 1 and 2
  const RINGS = [[0.46, 0.138, -0.088, -0.3], [0.765, 0.168, -0.082, -0.3], [0.934, 0.16, -0.12, -0.286], [0.966, 0.112, -0.14, -0.268], [0.992, 0.066, -0.152, -0.252]];
  const HEM = 0.15;
  const armS = [-1, 1].map((sd) => {
    const S = V3(sd * SH[0], SH[1], SH[2]);
    const dirn = V3(sd * EL[0], EL[1], EL[2]).sub(S).normalize();
    const tag = (ao0, ao1, w) => (a) => ({ k: 'shirt', ao: ao0 + ao1 * (0.5 + 0.5 * Math.cos(a)) ** 2, arm: sd * w });
    return {
      S,
      dir: dirn,
      rings: [
        { t: 0.008, out: 0.012, r: [0.056, 0.058], half: true, tag: tag(0, 0.26, 0.7) },
        { t: HEM, r: [0.054, 0.057], tag: tag(0.05, 0.24, 1) },
      ],
    };
  });
  upperBody(body, {
    rings: RINGS,
    hole: [1, 2],
    cols: [144, 180, 216, 252, 288, 324, 360, 396],
    at: [1, 6],
    closed: false,
    place: V3,
    arms: armS,
    // (the lap and the forearms shade the lower torso, the arms its sides)
    torsoTag: (r, deg, x, y) => ({ k: 'shirt', ao: r === 0 ? 0.18 : r === 1 ? 0.28 * sm(0.09, 0.16, Math.abs(x)) : r === 4 ? 0.24 : r === 3 ? 0.06 : 0 }),
  });
  // the arms: out of the sleeve, through the elbow, the hand
  for (const sd of [-1, 1]) {
    const S = V3(sd * SH[0], SH[1], SH[2]);
    const E = V3(sd * EL[0], EL[1], EL[2]);
    const W = V3(sd * WR[0], WR[1], WR[2]);
    const u = E.clone().sub(S).normalize();
    const w = W.clone().sub(E).normalize();
    const t = (k, ao, arm, g = 0) => (a) => ({ k, ao: ao + 0.1 * (0.5 + 0.5 * Math.cos(a)), arm: sd * arm, g });
    const side = V3(-sd, 0, 0);
    loft(body, [
      { c: S.clone().addScaledVector(u, HEM - 0.012), r: [0.047, 0.05], tag: t('bare', 0.25, 1) },
      { c: E, r: [0.039, 0.041], tag: t('bare', 0, 1.5) },
      { c: W, r: [0.025, 0.029], tag: t('bare', 0.02, 2) },
    ], { sides: 5, side });
    const H = (q, d, r, ao) => ({ c: W.clone().addScaledVector(w, q).add(V3(0, -d, 0)), r, tag: () => ({ k: 'skin', ao, arm: sd * 2, g: 1 }) });
    loft(body, [H(-0.02, 0, [0.021, 0.02], 0.1), H(0.055, 0.002, [0.039, 0.021], 0), H(0.112, 0.02, [0.026, 0.014], 0.12)], { sides: 5, side, capEnd: true });
  }
  skin(body, m.identity(), 1);
  // the neck (it turns with the head)
  const nk = new Skin();
  loft(nk, [{ c: V3(0, 0.965, -0.212), r: [0.06, 0.057], tag: { k: 'skin', ao: 0.24 } }, { c: V3(0, hy - 0.075, -0.212), r: [0.054, 0.053], tag: { k: 'skin', ao: 0.34 } }], { sides: 6 });
  skin(nk, m.identity(), 2);
  // the head: the face, the jaw and the ears; the hair (a cap's crown, long hair, a bald crown: the shader)
  m.makeTranslation(hx, hy - 0.02, hz);
  const head = new Skin();
  faceSkin(head, { detail: 'fine', under: 84 }); // (sixth audit: 11 columns, 10 rows; they were 9 and 8)
  for (const g of head.t) g.arm = g.k === 'face' ? 0.45 * g.rim : 0.2; // (0.2: an ear)
  skin(head, m, 2);
  const hair = new Skin();
  const back = (ph) => (1 - Math.cos((ph * Math.PI) / 180)) / 2;
  // (locks: every other column a shade darker below the crown)
  const lock = (ph) => ([50, 84, 136].includes(Math.abs(ph)) ? 0.16 : 0);
  const long = (ph) => HAIR_EDGE + LONG_W * Math.min(1, Math.max(0, (back(ph) - 0.2) / 0.3) ** 0.6);
  hairSkin(hair, { split: 2, fall: (ph) => ({ k: 'hair', ao: lock(ph), arm: -long(ph) }), tag: (j, ph, lower) => ({ k: 'hair', ao: j === 3 || lower ? lock(ph) : 0, arm: j === 3 ? long(ph) : j === 2 ? (lower ? 0.06 : 0.03) : 0 }) });
  skin(hair, m, 2);
  // sunglasses: a band round the front of the head at eye level (collapsed unless worn)
  const glasses = new THREE.CylinderGeometry(1, 1, 0.032, 4, 1, true, -0.95, 1.9);
  m.compose(t.set(hx, hy - 0.01, hz), q.identity(), s.set(HEAD_R[0] * 1.07, 1, HEAD_R[2] * 1.06));
  add(glasses, m, 10, 0, 2);
  // a jacket's collar round the neck's base (collapsed unless worn)
  const collar = new THREE.CylinderGeometry(0.072, 0.096, 0.055, 6, 1, true);
  add(collar, m.makeTranslation(0, 0.995, -0.21), 12, 0, 1, false, null, () => 0.06);
  // cap brim (the shader turns it into a phone in the hand) and the flag's quads (collapsed unless a flag)
  // (the peak: an octagon seen from both sides, so a cap's is round and a sun hat's a disc, not a
  // mortarboard; the shader squares it for the phone)
  m.compose(t.set(0, hy + 0.05, hz + 0.1), q.identity(), s.set(0.19, 0.012, 0.13));
  add(peakGeometry(), m, 4, 0, 2);
  m.compose(t.set(0, hy - 0.08, hz - 0.035), q.identity(), s.set(0.2, 0.2, 0.12));
  add(unitBox([2, 3, 4, 5]), m, 5, 0, 2);
  // a cup held upright in the right hand (collapsed unless drinking)
  const cup = new THREE.CylinderGeometry(0.036, 0.028, 0.11, 6, 1, true);
  const fd = V3(WR[0] - EL[0], WR[1] - EL[1], WR[2] - EL[2]).normalize();
  m.makeTranslation(WR[0] + fd.x * 0.05 - 0.035, WR[1] + fd.y * 0.05 + 0.03, WR[2] + fd.z * 0.05);
  add(cup, m, 11, 2, 1);
  // legs: thighs along the seat to a knee (their undersides, on the seat, left out), the shins' fronts
  for (const sgn of [-1, 1]) {
    const arc = (c, r, k, a0, a1, n, ao) => {
      const ring = [];
      for (let i = 0; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        ring.push(leg.v(V3(c[0] + Math.cos(a) * r, c[1] + (c[3] ? 0 : Math.sin(a) * r), c[2] + (c[3] ? Math.sin(a) * r : 0)), { k, ao: typeof ao === 'function' ? ao(a) : ao }));
      }
      return ring;
    };
    const leg = new Skin();
    const D = Math.PI;
    const inner = (a) => 0.2 * (0.5 - 0.5 * Math.sin(a)) + 0.12 * Math.max(0, -Math.cos(a) * sgn);
    // (sixth audit: a round thigh, dark between the two and where the body sits on it, a rounded knee)
    // (ninth audit: sloping down to a knee that the seat back in front hides)
    const N = 3; // (blind audit 11: fewer here, seen only past an aisle, for the shoulders and crowns of the rows behind)
    const t0 = arc([sgn * 0.088, 0.51, -0.16], 0.084, 'legs', -0.2, D + 0.2, N, (a) => 0.2 + inner(a));
    const t1 = arc([sgn * 0.1, 0.438, 0.185], 0.067, 'legs', -0.2, D + 0.2, N, inner);
    // (the knee: the thigh's last ring turned down over the shin's first)
    const knee = (y, z, r, bulge, ao) =>
      Array.from({ length: N + 1 }, (_, i) => {
        const a = -0.2 + ((D + 0.4) * i) / N;
        return leg.v(V3(sgn * 0.1 + Math.cos(a) * r, y + Math.max(0, Math.sin(a)) * bulge, z + Math.max(0, Math.sin(a)) * 0.03), { k: 'legs', ao });
      });
    const k0 = knee(0.412, 0.24, 0.064, 0.052, 0.02);
    leg.strip(t0, t1, false);
    leg.strip(t1, k0, false);
    // (no shins: the wall or the row in front hides them, seated and standing)
    skin(leg, m.identity(), 0);
  }
}

function personGeometry({ lite = false, near = false, end = false, side = false } = {}) {
  if (side) end = true;
  if (end) lite = true;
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
        if (typeof smooth === 'function') n.copy(smooth(v));
        else if (smooth) n.subVectors(v, c0).normalize();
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
  const smooth01 = (a, b, x) => {
    const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };
  if (near) {
    // a Skin (people.js): its tags' parts, arms and shades; body: the group (0 legs, 1 torso and arms, 2 head)
    const addSkin = (sk, matrix, partOf, body) => {
      const n0 = sk.normals();
      nm.getNormalMatrix(matrix);
      for (const k of sk.i) {
        const g = sk.t[k];
        v.fromArray(sk.p, k * 3).applyMatrix4(matrix);
        n.fromArray(n0, k * 3).applyMatrix3(nm).normalize();
        pos.push(v.x, v.y, v.z);
        nor.push(n.x, n.y, n.z);
        info.push(partOf(g), g.arm || 0, body + Math.min(0.35, Math.max(0, g.ao || 0)));
      }
    };
    nearFigure(add, addSkin, m, t, q, s);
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
  // (third audit: the rows behind the first read as slabs with a hard seam down each side. One normal per
  // point, from the ellipse the prism stands for, and a soft shade at the waist, the sides and the neck)
  const farAo = (part, p, nn) => {
    if (part === 0) return 0.1 * (1 - smooth01(0.47, 0.72, p.y)) + 0.14 * smooth01(0.1, 0.15, Math.abs(p.x)) * smooth01(-0.3, 0.6, 0.6 - nn.z) + 0.3 * smooth01(0.94, 0.98, p.y); // (the last: under the chin)
    return 0;
  };
  const torsoN = (x, y, z) => rd.set(x / 0.036, 0.9 + 8 * Math.max(0, y - 0.895), (z + 0.215) / 0.02).normalize();
  add(torsoGeometry(lite, end && !side, lite && !side ? NECK_SHOWN : 0), m.identity(), 0, 0, 1, (p) => torsoN(p.x, p.y, p.z), null, (p, nn) => farAo(0, p, nn));
  const [hx, hy, hz] = HEAD_PIVOT;
  // head: smooth-shaded, the hair or the hat, the face and the nape painted by the fragment
  // shader. Full: icosahedron (20); lite: octahedron (8).
  // (the jaw's normal is turned up to the front: below the mouth every face had a dark beard)
  const headN = (p) => rd.set(p.x, Math.max(-0.045, p.y - hy), p.z - hz).normalize();
  if (end && !side) {
    // (blind audit 11: box heads, flat on top) a crown to a point, a square ring round the temples, the jaw
    // narrower and lower at the front; open underneath (12)
    const k = 0.62;
    const p = [[0, 0.9, 0], [k, 0.5, k], [k, 0.5, -k], [-k, 0.5, -k], [-k, 0.5, k], [0.44, -0.9, 0.55], [0.5, -0.72, -0.6], [-0.5, -0.72, -0.6], [-0.44, -0.9, 0.55]];
    const idx = [];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      idx.push(0, 1 + i, 1 + j, 1 + i, 5 + i, 5 + j, 1 + i, 5 + j, 1 + j);
    }
    const head = new THREE.BufferGeometry();
    head.setAttribute('position', new THREE.Float32BufferAttribute(p.flat().map((x) => x * 0.112), 3));
    m.compose(t.set(hx, hy, hz), q.identity(), s.set(1, 1.04, 1));
    head.setAttribute('normal', new THREE.Float32BufferAttribute(p.flat(), 3));
    head.setIndex(idx);
    add(head, m, 7, 0, 2, headN);
  } else if (lite && !side) {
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
    // (ninth audit: an icosahedron's edge on top was a flat-top haircut on everyone. A crown to a point
    // hardly raised over a ring of six, a ring at the jaw, the chin: 24 triangles, round from any side)
    const head = new THREE.BufferGeometry();
    {
      // (blind audit 11: pillboxes. A third ring makes the crown a dome; the lowest one is the jaw: narrow
      // and low at the front, up under the ears, high at the nape; the full figure's, 34 triangles)
      const ring = (th, k = 1) => Array.from({ length: 6 }, (_, i) => [Math.sin(th * D2R) * Math.sin((i * 60 + 30) * D2R) * k, Math.cos(th * D2R), Math.sin(th * D2R) * Math.cos((i * 60 + 30) * D2R)]);
      const jaw = [[0.4, -0.93, 0.6], [0.88, -0.42, 0.02], [0.46, -0.72, -0.66], [-0.46, -0.72, -0.66], [-0.88, -0.42, 0.02], [-0.4, -0.93, 0.6]];
      const rings = [ring(36), ring(74, 1.02), jaw];
      const pts = [[0, 1.0, 0], ...rings.flat()].map((p) => p.map((x) => x * 0.105));
      const idx = [];
      for (let i = 0; i < 6; i++) {
        const j = (i + 1) % 6;
        idx.push(0, 1 + i, 1 + j);
        for (let r = 0; r < 2; r++) idx.push(1 + r * 6 + i, 7 + r * 6 + i, 7 + r * 6 + j, 1 + r * 6 + i, 7 + r * 6 + j, 1 + r * 6 + j);
        if (i > 0 && i < 5) idx.push(13, 13 + i + 1, 13 + i);
      }
      head.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
      head.setAttribute('normal', new THREE.Float32BufferAttribute(pts.flat(), 3));
      head.setIndex(idx);
    }
    m.compose(t.set(hx, hy, hz), q.identity(), s.set(0.95, 1.1, 1.04));
    // (one part all round: the hat's or the hair's edge is painted, a clean line and not a zigzag through its triangles)
    add(head, m, 7, 0, 2, headN, null, (p) => 0.2 * smooth01(hy - 0.03, hy - 0.12, p.y));
    // neck (skin): its front (the head and the shoulder slopes hide the sides)
    m.compose(t.set(0, 1.02, -0.205), q.identity(), s.set(0.108, 0.1, 0.092));
    add(unitBox([0, 1, 2, 3, 5]), m, 1, 0, 2, false, ['y', 0.8], () => 0.26);
    if (!lite) {
    // cap brim: a hexagon, its underside, which is what the court sees (collapsed when no hat)
    m.compose(t.set(0, hy + 0.05, hz + 0.1), q.identity(), s.set(0.19, 0.012, 0.13));
    const peak = new THREE.BufferGeometry();
    const PX = [-0.5, -0.36, 0.36, 0.5, 0.36, -0.36];
    const PZ = [0, 0.5, 0.5, 0, -0.5, -0.5];
    peak.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 3, 4, 5].flatMap((i) => [PX[i], -0.5, PZ[i]]), 3));
    peak.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 2, 3, 4, 5].flatMap((i) => [PX[i] * 1.5, -0.8, PZ[i] * 1.5]), 3)); // (rounded, not a flat plate)
    peak.setIndex([0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 5, 4]);
    add(peak, m, 4, 0, 2);
    // long hair: a fall round the back of the head from temple to temple, down to the shoulders
    // (collapsed when short). cInfo.y: which strip is a flag's cloth (0.2) or its pole (0.3)
    const AT = [-60, -124, 124, 60].map((d) => (d * Math.PI) / 180);
    const at = (i, low) => {
      // (its lower end narrows to the back and ends higher at the temples: a fall of hair, not a slab)
      const out = i === 0 || i === 3;
      const R = out ? 0.102 : 0.128;
      return [Math.sin(AT[i]) * R * (low && !out ? 0.6 : 0.94), low ? hy - (out ? 0.15 : 0.215) : hy + 0.045, hz - 0.004 + Math.cos(AT[i]) * R * (low ? (out ? 0.45 : 0.95) : 1)];
    };
    for (let i = 0; i < 3; i++) {
      const [a0, a1, b1, b0] = [at(i, true), at(i + 1, true), at(i + 1, false), at(i, false)];
      const code = i === 1 ? 0.2 : i === 0 ? 0.3 : 0.4;
      for (const k of [a0, b1, a1, a0, b0, b1]) {
        const o = [k[0], k[1] < hy - 0.05 ? -0.03 : 0.05, k[2] - hz];
        const l = Math.hypot(...o);
        pos.push(...k);
        nor.push(o[0] / l, o[1] / l, o[2] / l);
        info.push(5, code, 2 + (k[1] < hy - 0.15 ? 0.3 : k[1] < hy - 0.05 ? 0.2 : 0.02));
      }
    }
    }
  }
  // (polish pass 2) arms and legs as tapered limbs with rounded normals, four corners a face: the old
  // boxes read as square shoulders, and the one slab across both thighs as a laptop on every lap.
  // quad(points anticlockwise from outside, their normals, part, arm, body, the corners' baked shade)
  // (third audit, second pass) a sleeve starts with the torso's own normal where it leaves it, so the
  // two are one surface; what parts them is the soft shade in the armpit, not a hard edge
  const quad = (p, nn, part, arm, body, ao) => {
    for (const k of p.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]) {
      pos.push(p[k][0], p[k][1], p[k][2]);
      const l = Math.hypot(nn[k][0], nn[k][1], nn[k][2]);
      nor.push(nn[k][0] / l, nn[k][1] / l, nn[k][2] / l);
      info.push(part, arm, body + (ao ? Math.min(0.48, ao[k]) : 0));
    }
  };
  const mir = (sgn, p, nn, part, arm, body, ao) => {
    const f = (v) => [v[0] * sgn, v[1], v[2]];
    const a = p.map(f);
    const b = nn.map(f);
    if (sgn < 0) quad([...a].reverse(), [...b].reverse(), part, arm, body, ao && [...ao].reverse());
    else quad(a, b, part, arm, body, ao);
  };
  for (const sgn of [-1, 1]) {
    const arm = (p, nn, part, ao) => mir(sgn, p, nn, part, sgn * ARM_LITE, 1, ao);
    const thigh = (p, nn, ao) => mir(sgn, p, nn, 3, 0, 0, ao);
    const shin = (p, nn, ao) => mir(sgn, p, nn, 8, 0, 0, ao);
    const legs = () => {
      // a thigh sloping to its knee, a tapering shin (3 a leg)
      thigh([[0.01, 0.585, -0.1], [0.045, 0.44, 0.27], [0.165, 0.43, 0.26], [0.15, 0.575, -0.1]], [[-0.3, 1, 0.3], [-0.4, 0.7, 0.9], [0.6, 0.6, 0.8], [0.6, 0.8, 0.2]], [0.34, 0.12, 0.06, 0.3]);
      if (!end) shin([[0.045, 0.44, 0.27], [0.1, -0.4, 0.24], [0.165, 0.43, 0.26]], [[-0.4, 0.2, 1], [0, 0, 1], [0.6, 0.1, 0.8]], [0.1, 0.44, 0.1]);
    };
    if (lite && !end) {
      // one segment, shoulder to hand: its front and its outer side (4)
      const n0 = torsoN(0.13, 0.91, -0.147).toArray();
      arm([[0.13, 0.91, -0.147], [0.118, 0.6, 0.1], [0.195, 0.58, 0.1], [0.208, 0.895, -0.17]], [n0, [0.5, 0.5, 0.7], [0.8, 0.4, 0.5], [0.8, 0.45, 0.35]], 0, [0.06, 0.24, 0.06, 0]);
      arm([[0.208, 0.895, -0.17], [0.195, 0.58, 0.1], [0.205, 0.54, 0.03], [0.216, 0.865, -0.27]], [[0.8, 0.45, 0.35], [0.8, 0.4, 0.5], [1, 0, 0.1], [1, 0.3, -0.2]], 0, [0, 0.06, 0.24, 0.1]);
      legs();
      continue;
    }
    // (blind audit 11) the arm: a three-sided limb on the near figure's rig (NEAR_RIG), its codes per
    // corner (0 the torso's own, 0.7 the shoulder, 1 the upper arm, 1.5 the elbow, 2 the forearm), so the
    // shader poses it with the same IK: rings of [inner front, outer front, back], the joints' centres
    // c, out: each corner's way out of the limb, which is its normal
    const [S, E, W] = [NEAR_RIG.shoulder, NEAR_RIG.elbow, NEAR_RIG.wrist];
    const seg = (A, B, k) => A.map((v, i) => v + (B[i] - v) * k);
    const OUT = [[-0.72, 0.05, 0.69], [0.86, 0.1, 0.5], [0.3, -0.05, -0.95]];
    const ringOf = (c, r, code, ao, tilt = 0) => OUT.map((o, i) => ({ p: [c[0] + o[0] * r, c[1] + (tilt ? o[2] * r * tilt : 0), c[2] + o[2] * r * (tilt ? 0.35 : 1)], n: o, a: code, ao: ao[i] }));
    // (the forearm lies forward: its ring is upright, a ridge on top and one each side below)
    const FOUT = [[-0.75, 0.55, -0.35], [0.75, 0.62, 0.2], [0.25, -0.95, 0.15]];
    const foreRing = (c, r, code, ao) => FOUT.map((o, i) => ({ p: [c[0] + o[0] * r, c[1] + o[1] * r, c[2] + o[2] * r], n: o, a: code, ao: ao[i] }));
    const corner = (p, n, a, ao) => ({ p, n, a, ao });
    const face = (q, part) => {
      const c = sgn < 0 ? [...q].reverse() : q;
      for (const k of c.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]) {
        const { p, n, a, ao } = c[k];
        const l = Math.hypot(...n);
        pos.push(p[0] * sgn, p[1], p[2]);
        nor.push((n[0] * sgn) / l, n[1] / l, n[2] / l);
        info.push(part, a * sgn, 1 + ao);
      }
    };
    // the sides of a limb between two rings: i = 0 its front, 1 its outside, 2 its inside
    const strip = (A, B, part, sides = [0, 1]) => {
      for (const i of sides) face([A[i], B[i], B[(i + 1) % 3], A[(i + 1) % 3]], part);
    };
    const hem = ringOf(seg(S, E, 0.5), 0.06, 1, [0.36, 0.06, 0.2]);
    const bare = ringOf(seg(S, E, 0.48), 0.05, 1, [0.36, 0.16, 0.28]);
    // the shoulder: the yoke's corners on the torso, the round of the deltoid turning with the arm
    const n0 = torsoN(0.1, 0.96, -0.15).toArray();
    const si = corner([0.104, 0.957, -0.14], n0, 0.01, 0.04); // (0.01: the sleeve's colour, not the arm's turn)
    const st = corner([0.104, 0.964, -0.28], [0.3, 0.95, -0.1], 0.01, 0.1);
    const so = corner([0.21, 0.902, -0.158], [0.7, 0.62, 0.36], 0.7, 0);
    const sb = corner([0.21, 0.9, -0.272], [0.6, 0.75, -0.2], 0.7, 0.08);
    const top = [si, so, sb];
    if (end) {
      const el = ringOf(E, 0.042, 1.5, [0.3, 0.1, 0.3]);
      strip(top, el, 0);
      const hand = foreRing(seg(E, W, 1.32), 0.026, 2, [0.05, 0, 0.2]);
      const f0 = foreRing(E, 0.04, 1.5, [0.2, 0.05, 0.3]);
      strip(f0, hand, 1, [0]);
      legs();
      continue;
    }
    face([si, so, sb, st], 0);
    strip(top, hem, 0);
    const el = ringOf(E, 0.045, 1.5, [0.28, 0.1, 0.24]);
    strip(bare, el, 9, [0, 1, 2]);
    const f0 = foreRing(E, 0.046, 1.5, [0.26, 0.06, 0.3]);
    const f1 = foreRing(seg(E, W, 1.12), 0.035, 2, [0.08, 0, 0.24]);
    strip(f0, f1, 9, [0, 1, 2]);
    const tip = corner(seg(E, W, 1.42).map((v, i) => v - (i === 1 ? 0.012 : 0)), [0, 0.3, 1], 2, 0.1);
    face([f1[0], tip, f1[1]], 1);
    // (from the court you see the thighs only past an aisle: their tops)
    thigh([[0.012, 0.525, -0.12], [0.045, 0.37, 0.19], [0.17, 0.36, 0.18], [0.16, 0.515, -0.12]], [[-0.4, 0.9, 0.12], [-0.4, 0.6, 0.7], [0.55, 0.6, 0.6], [0.65, 0.75, 0.12]], [0.5, 0.45, 0.42, 0.48]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('cInfo', new THREE.Float32BufferAttribute(info, 3));
  return geo;
}

// golden hour: how much more of the low sun the upper rows have (chest heights, m), and its gold on what faces you
export const GILD = Object.freeze({ from: 4.4, to: 7.6, sun: 0.8, fill: Object.freeze([6.5, 3.3, 0.4]) });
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
uniform float uClap; // 0..1: how much of the crowd is applauding (crowdCheer())
uniform float uStand; // 0..1: a big point brings the standers to their feet
uniform float uStandShare; // ... and how many of the crowd (cheer)
uniform float uHush; // (polish pass 2) 0 between points .. 1 while the ball is in play: still, eyes on it
uniform float uLite; // 1 on the Performance tier's lite figure (a uniform, not a define: one program)
uniform vec3 uHazeRange;
uniform vec3 uLook; // where the play is (the ball), smoothed on the CPU
uniform vec3 uLookSlow; // the same, slower: some people lag a little
uniform vec4 uShadeLift;
varying vec3 vIrr; // (perf pass 7) all of the light on this corner: the sun's and the sky's, by its normal (the pixel only paints)
#include <lights_pars_begin>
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
// How much this person cheers (0..1). Applause starts here and there, is held, and thins out person by
// person (uClap: the share of the crowd still at it), each fading over their own half second.
float crowdCheer() {
  float th = 0.66 * fract(iAnim.x * 9.71);
  return uCheer * iAnim.y * smoothstep(th, th + 0.34, uClap);
}
// A shift of weight now and then (every 7-15 s, over about a second, to a new place and staying there):
// x: to the side, y: forward or back, -0.5..0.5; still while the ball is in play.
// z: now and then (some every 20 s, for about 5 s) a lean to a neighbour and a word with them, -1..1.
vec3 crowdShift() {
  float t = uTime / (7.0 + 8.0 * fract(iAnim.x * 2.31)) + iAnim.x * 5.3;
  float i = floor(t);
  vec4 h = fract(sin(vec4(i, i + 1.0, i + 37.0, i + 38.0) * 12.9898 + iAnim.x * 78.233) * 437.5453);
  float t2 = uTime / (15.0 + 11.0 * fract(iAnim.x * 4.7)) + iAnim.x * 3.1;
  float f2 = fract(t2);
  float h2 = fract(sin((t2 - f2) * 78.233 + iAnim.x * 12.9898) * 43758.5453);
  float chat = step(0.66, h2) * (h2 > 0.83 ? 1.0 : -1.0) * smoothstep(0.0, 0.06, f2) * (1.0 - smoothstep(0.24, 0.31, f2)) * (1.0 - uHush);
  return vec3((mix(h.xz, h.yw, smoothstep(0.0, 0.11, t - i)) - 0.5) * (1.0 - 0.6 * uHush), chat);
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
  if (uLite < 0.5) {
    vec3 sh = crowdShift();
    yaw = mix(yaw, 0.95 * sh.z, 0.85 * abs(sh.z)) + 0.7 * sh.y * (1.0 - uHush); // (a look around, a word to a neighbour)
  }
  return yaw * (1.0 - crowdCheer() * 0.6);
}
// (polish pass 2) and the head's pitch toward the play: people look down at
// the court and up at a lob, less while cheering
float crowdHeadPitch() {
  if (uLite > 0.5) return 0.0; // (the Performance venue: as before)
  mat4 im = modelMatrix * instanceMatrix;
  vec3 hw = (im * vec4(0.0, 1.15, -0.2, 1.0)).xyz;
  vec3 L = mix(uLook, uLookSlow, fract(iAnim.x * 3.17));
  float p = atan(hw.y - L.y, max(0.5, length(L.xz - hw.xz)));
  return clamp(p, -0.25, 0.42) * (0.5 + 0.35 * fract(iAnim.x * 4.1)) * (1.0 - crowdCheer() * 0.6);
}
// How far up this person is (0 seated .. 1 standing): only the standers,
// each at their own point of the ovation, so the stand rises in a ripple.
float crowdStand() {
  // (sixth audit) who: after a winner some of those who stand easily, on a big point all of them and more
  float eager = fract(iAnim.x * 3.71) * 0.5 + (crowdBit(${TRAIT.stands}.0) > 0.5 ? 0.0 : 0.5);
  if (uStandShare < eager || uStand <= 0.0) return 0.0;
  float th = 0.04 + 0.5 * fract(iAnim.x * 7.13);
  return smoothstep(th, th + 0.3, uStand);
}
// (polish pass 2) The near figure's arms: where this wrist goes (body-local,
// before the build), then two-bone IK from the shoulder with the elbow out,
// down and back, so the upper arm and the forearm always meet.
const vec3 NR_S = vec3(${NEAR_RIG.shoulder.join(', ')});
const vec3 NR_E = vec3(${NEAR_RIG.elbow.join(', ')});
const vec3 NR_W = vec3(${NEAR_RIG.wrist.join(', ')});
// a big point's arms up (not a winner's applause, on their feet or not)
float crowdBig() { return smoothstep(0.0, 0.3, uStand) * smoothstep(0.08, 0.115, uStandShare); }
vec3 nearWristTarget(float side) {
  float v = iPose.z;
  float ph = iAnim.x;
  float hat = mod(iPose.w, 2.0);
  // (in the lap, each their own way: hands together, or one on each thigh)
  vec3 tgt = vec3(side * (NR_W.x + 0.055 * fract(ph * 8.3) - 0.02), NR_W.y, NR_W.z + 0.07 * (fract(ph * 6.1 + 0.25 * side) - 0.5));
  if (v > 0.5 && v < 1.5) tgt = side > 0.0 ? vec3(-0.045, 0.752, -0.012) : vec3(0.05, 0.712, -0.022);           // arms crossed, the right over the left
  else if (v > 1.5 && v < 2.5) tgt = vec3(side * 0.06, 0.53, 0.2);                                   // hands between the knees
  else if (v > 2.5 && v < 3.5 && side > 0.0) tgt = vec3(0.4, 0.62, -0.08);                            // on the armrest
  else if (v > 3.5 && v < 4.5) tgt = side > 0.0 ? vec3(0.03, 0.93, -0.08) : vec3(-0.06, 0.63, 0.04);   // chin on the right hand
  else if (v > 4.5 && v < 5.5 && side > 0.0) {
    // a drink at the chest, a sip now and then (never while cheering)
    float sip = fract(uTime / 13.0 + ph * 0.37);
    float k = smoothstep(0.0, 0.05, sip) * (1.0 - smoothstep(0.11, 0.17, sip)) * (1.0 - min(1.0, uCheer * uClap * 3.0)) * (1.0 - uHush);
    tgt = mix(vec3(0.15, 0.72, 0.1), vec3(0.05, 0.97, -0.04), k);
  }
  float ch = crowdCheer();
  float flag = crowdBit(${TRAIT.flag}.0) * (1.0 - step(1.5, iPose.w));
  // (an ordinary point: everyone claps; a big one: half the stand throws its arms up)
  float clapping = max(crowdBit(${TRAIT.claps}.0), 1.0 - crowdBig()) * (1.0 - flag);
  bool filming = crowdBit(${TRAIT.phone}.0) * (1.0 - hat) > 0.5 && side > 0.0;
  if (filming) return vec3(0.07, 0.96, 0.06);
  // clapping in front of the breastbone (higher on your feet), the elbows bent and low; else both arms up
  float clapW = clapping * smoothstep(0.02, 0.14, ch);
  // (ninth audit) nobody in step: 1.8 to 3.9 claps a second, each with its own start
  float beat = 0.5 + 0.5 * sin(uTime * (11.5 + 13.0 * fract(ph * 3.3)) + ph * 41.0);
  // (each their own way: small and quick at the chest, or wide, slower and higher; the hands part 5-32 cm)
  float big = fract(ph * 5.9);
  // (from the lap to the chin, some a little to one side, the lower hand still while the upper one claps onto it)
  float high = fract(ph * 7.3);
  float own = fract(ph * 2.7) < 0.4 ? 0.5 + 0.5 * side : 1.0;
  tgt = mix(tgt, vec3(side * (0.014 + (0.05 + 0.1 * big) * beat * own) + 0.07 * (fract(ph * 4.9) - 0.5), 0.75 + 0.15 * high + 0.1 * crowdStand() + (own - 0.5) * 0.06 * beat, -0.01 + 0.06 * big), clapW);
  float wave = sin(uTime * 9.0 + ph * 3.0);
  float up = smoothstep(0.12, 0.45, ch * (1.0 - clapping));
  return mix(tgt, vec3(side * (0.3 + 0.07 * wave), 1.42 + 0.06 * wave, -0.16), up);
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
  vec3 pp = vec3(side * 0.55, -0.8, -0.25);
  pp -= dir * dot(pp, dir);
  pp = length(pp) > 1e-3 ? normalize(pp) : vec3(side, 0.0, 0.0);
  E = S + dir * (a * ca) + pp * (a * sqrt(max(0.0, 1.0 - ca * ca)));
  W = S + dir * L;
}
`;
// The sky and bounce light a seated person gets comes from the open bowl in
// front of and above them (behind is the stand and the roof), so the
// ambient is stronger on the faces toward the court: front 1.17, sides 0.77,
// back 0.4, and more from above than below. The bodies then model round in the shade
// instead of reading as flat-lit boxes (the hemisphere alone only tells up from down).
const crowdVertNormal = /* glsl */ `
#include <beginnormal_vertex>
// (polish pass 2) the near figure (parts offset by ${NEAR_PART}): its arms posed by IK here, once for
// the normal and the position; a phone or a flag in its right hand rides the forearm
float crPart = mod(cInfo.x, ${NEAR_PART}.0);
bool crNear = cInfo.x > ${NEAR_PART - 0.5};
float crArm = cInfo.y;
if ((crPart > 3.5 && crPart < 4.5 && crowdBit(${TRAIT.phone}.0) > 0.5 && mod(iPose.w, 2.0) < 0.5) || (crPart > 4.5 && crPart < 5.5 && crowdBit(${TRAIT.flag}.0) > 0.5 && iPose.w < 1.5)) crArm = 2.0;
bool crIK = abs(crArm) > 0.5 && abs(crArm) < 2.5; // (blind audit 11: the far figures' arms too; ${ARM_LITE}: the Performance figure's one-piece arm, below)
vec3 crS = vec3(0.0);
vec3 crE0 = vec3(0.0);
vec3 crW0 = vec3(0.0);
vec3 crE = vec3(0.0);
vec3 crW = vec3(0.0);
vec3 crFrom = vec3(0.0, -1.0, 0.0);
vec3 crTo = vec3(0.0, -1.0, 0.0);
if (crIK) {
  nearArmIK(sign(crArm), crS, crE0, crW0, crE, crW);
  vec3 u0 = normalize(crE0 - crS), u1 = normalize(crE - crS), w0 = normalize(crW0 - crE0), w1 = normalize(crW - crE);
  float aa = abs(crArm);
  // (the shoulder: half the arm's turn; the elbow: between its two bones)
  crFrom = aa < 1.2 ? u0 : aa < 1.7 ? normalize(u0 + w0) : w0;
  crTo = aa < 0.8 ? normalize(u0 + u1 + vec3(sign(crArm) * 1e-3, 0.0, 0.0)) : aa < 1.2 ? u1 : aa < 1.7 ? normalize(u1 + w1 + 1e-3 * u0) : w1;
  objectNormal = rotTo(objectNormal, crFrom, crTo);
}
if (crNear && crPart > 5.5 && crPart < 6.5) {
  // (sixth audit) hair and caps shade as one round shape: from the head's centre, a cap from its own dome
  vec3 hr = position - vec3(0.0, 1.15, -0.2);
  if (mod(iPose.w, 2.0) > 0.5 && cInfo.y > -0.01 && cInfo.y < 0.045) {
    float edge = step(0.02, cInfo.y);
    objectNormal = normalize(vec3(hr.x, 0.0, hr.z) / max(0.02, length(hr.xz)) * (dot(hr.xz, hr.xz) < 1e-4 ? 0.0 : mix(0.72, 1.0, edge)) + vec3(0.0, mix(0.7, 0.2, edge), 0.0));
  } else objectNormal = normalize(hr * vec3(1.5, 1.0, 1.0) - vec3(0.0, 0.06 * step(cInfo.y, -0.05), 0.0));
}
if (cInfo.z > 1.5) objectNormal = rotY(rotX(objectNormal, crowdHeadPitch()), crowdHeadYaw());
if (crNear && crPart > 4.5 && crPart < 5.5 && iPose.w > 1.5) objectNormal = vec3(sign(position.x) * 0.55, 0.0, 0.83);
if (crPart > 2.5 && crPart < 3.5) objectNormal = rotX(objectNormal, 1.5708 * crowdStand()); // thighs
// a held phone or flag: lit as if it faced the court (both are one-sided)
if ((cInfo.x > 3.5 && cInfo.x < 4.5 && crowdBit(${TRAIT.phone}.0) > 0.5 && mod(iPose.w, 2.0) < 0.5) || (cInfo.x > 4.5 && cInfo.x < 5.5 && crowdBit(${TRAIT.flag}.0) > 0.5 && iPose.w < 1.5)) objectNormal = vec3(0.0, 0.28, 0.96);
float crOpen = 0.77 + 0.4 * objectNormal.z + 0.2 * objectNormal.y;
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
  float ch = crowdCheer();
  float hat = mod(iPose.w, 2.0);
  float longHair = step(1.5, iPose.w);
  float phone = crowdBit(${TRAIT.phone}.0) * (1.0 - hat);
  float flag = crowdBit(${TRAIT.flag}.0) * (1.0 - longHair);
  float st = crowdStand();
  bool prop = false;
  vec3 headPivot = vec3(0.0, 1.15, -0.2);
  vFace = part > 6.5 && part < 7.5 ? (near ? 6.0 : 1.0) : 0.0;
  vFaceP = near ? (transformed - headPivot + vec3(0.0, 0.02, 0.0)) * vec3(${HEAD_R.map((r) => (1 / r).toFixed(3)).join(', ')}) : (transformed - headPivot) * vec3(1.0 / 0.095, 1.0 / 0.115, 1.0 / 0.105);
  vPaint = vec2(iVar.w, crowdBit(${TRAIT.sunglasses}.0));
  if (near && part > 6.5 && part < 7.5) vPaint.x = cInfo.y / 0.45; // (the hairline: 0.5 at the hair's edge)
  if (!near && part > 6.5 && part < 7.5) {
    // (graphics audit: "bowl hair") four heads of hair: cropped, full at the back and the sides, curls all
    // round, brushed up; the forehead stays where it is. And its line on the forehead is each one's own.
    vPaint.x = fract(ph * 5.83);
    if (hat < 0.5 && crowdBit(${TRAIT.bald}.0) < 0.5) {
      vec3 r = transformed - headPivot;
      float cut = fract(ph * 13.7) * 4.0;
      float back = smoothstep(-0.05, 0.02, r.y) * (1.0 - 0.85 * smoothstep(0.02, 0.07, r.z));
      float top = smoothstep(0.02, 0.09, r.y);
      vec2 grow = cut < 1.0 ? vec2(0.0, 0.0) : cut < 2.0 ? vec2(0.13, 0.05) : cut < 3.0 ? vec2(0.24, 0.17) : vec2(0.03, 0.2);
      transformed += vec3(r.xz * grow.x * back, r.y * grow.y * top).xzy;
    }
  }
  // build: a broader or slighter upper body (a deeper chest with it)
  if (body > 0.5 && body < 1.5) {
    transformed.x *= iVar.x;
    if (part < 0.5 && abs(arm) < 0.5) {
      transformed.z = -0.2 + (transformed.z + 0.2) * (1.0 + (iVar.x - 1.0) * 0.8);
      vFace = 2.0;
      vFaceP = position;
      if (near) vFaceP.y -= 0.005; // (its neck a little higher: the painted neckline with it)
    } else if (part < 0.5 && abs(arm) < 2.5) {
      vFace = 2.0; // (the sleeves carry the shirt's pattern on)
      vFaceP = position;
    }
  }
  if (near) {
    // the hair shell: off when bald (unless under a hat), fuller on some, long hair drawn down the back
    if (part > 5.5 && part < 6.5) {
      vec3 r = transformed - headPivot;
      if (crowdBit(${TRAIT.bald}.0) > 0.5 && hat < 0.5) r = r * 0.965 + vec3(0.0, -0.0004, 0.0); // (its crown: iHair is the skin's colour)
      else {
        float vol = 1.0 + 0.14 * fract(ph * 13.7) * (1.0 - hat);
        r *= vec3(vol, r.y > 0.0 ? vol : 1.0, vol);
        if (hat > 0.5) {
          // a cap: a taller crown whose edge (0.03) is level, the hair (0.06 on) out from under it
          // (sixth audit) the crown is a dome: its middle ring goes out to four fifths of the edge
          vec2 a = normalize(r.xz + vec2(0.0, 1e-5));
          float rimY = 0.048 - 0.018 * step(a.y, 0.2);
          if (abs(cInfo.y) < 0.02) r = dot(r.xz, r.xz) < 1e-4 ? vec3(0.0, 0.137, -0.006) : vec3(a.x * 0.061, 0.113 - 0.006 * step(a.y, 0.2), a.y * 0.077);
          else if (cInfo.y > 0.02 && cInfo.y < 0.08) r = vec3(a.x * 0.081, rimY, a.y * (a.y < 0.0 ? 0.09 : 0.098)) * (cInfo.y < 0.045 ? vec3(1.06, 1.0, 1.06) : vec3(0.98, 1.0, 0.98));
        }
        // long hair: the shell's edge drawn in round the nape and the jaw, the ring after it onto the
        // shoulders: out over them at the sides, longest down the back
        float w = max(0.0, abs(cInfo.y) - ${HAIR_EDGE.toFixed(2)}) / ${LONG_W} * longHair;
        float aft = (1.0 - smoothstep(-0.09, 0.03, r.z));
        if (cInfo.y > 0.0) r += vec3(r.x * 0.07, -0.05 + 0.012 * aft, -0.004) * w;
        else if (cInfo.y < -0.05) {
          r += vec3(r.x * mix(0.42, 0.1, aft), -0.1 - 0.05 * fract(ph * 5.7) - 0.05 * aft, -0.01 + 0.012 * aft) * w;
          // (short hair: that ring closes it onto the neck, where its edge stood off as a wedge)
          r += vec3(-0.3 * r.x, -0.022, 0.034) * (1.0 - longHair) * (1.0 - smoothstep(-0.07, -0.03, r.z));
        }
      }
      transformed = headPivot + r;
    }
    if (body > 1.5 && part < 1.5 && cInfo.y > 0.1 && longHair > 0.5) transformed = headPivot; // (ears under long hair)
    if (part > 9.5 && part < 10.5 && crowdBit(${TRAIT.sunglasses}.0) < 0.5) transformed = headPivot;     // sunglasses
    if (part > 10.5 && part < 11.5 && abs(iPose.z - ${POSE.drink}.0) > 0.5) transformed = vec3(0.0, 0.7, -0.2); // the cup
    if (part > 11.5 && crowdBit(${TRAIT.jacket}.0) < 0.5) transformed = vec3(0.0, 0.97, -0.205);          // a jacket's collar
  }
  if (body > 1.5 && part > 1.5) transformed = headPivot + (transformed - headPivot) * iVar.y * (near ? vec3(${HEAD_SIZE.near.join(', ')}) : vec3(${HEAD_SIZE.far.join(', ')}));
  if (part > 3.5 && part < 4.5) {
    // the cap brim (wide on a sun hat), else a phone or nothing
    if (phone > 0.5) {
      vec2 q = vec2(position.x / 0.19 + 0.5, (position.z + 0.1) / 0.13 + 0.5);
      if (uLite < 0.5) q = clamp((q - 0.5) * 1.42 + 0.5, 0.0, 1.0); // the peak's octagon, squared
      transformed = vec3(0.165 + (q.x - 0.5) * 0.07, 0.605, 0.18 + (q.y - 0.5) * 0.14);
      prop = true;
      vFace = 4.0;
      vFaceP = vec3(q, 0.0);
    } else if (hat < 0.5) transformed = headPivot;
    else if (crowdBit(${TRAIT.wideBrim}.0) > 0.5) {
      // a sun hat: the brim all round, drooping a little at the front and back
      float bz = (position.z + 0.1) / 0.13;
      transformed = near ? vec3(transformed.x * 1.65, transformed.y - 0.01, -0.195 + bz * 0.33) : vec3(transformed.x * 1.3, transformed.y - 0.02 - 0.03 * abs(bz) * 2.0, -0.19 + bz * 0.25);
    }
  }
  if (part > 4.5 && part < 5.5) {
    // long hair, else a flag on a pole (only out on a big point): the +x
    // face is the cloth, the -x face the pole, hanging from the hand at
    // rest; the cheering arm raises it
    if (flag > 0.5) {
      float u = (position.y - 0.97) / 0.2;
      float v = (position.z + 0.295) / 0.12;
      bool cloth = position.x > 0.0;
      if (!near) { u = step(1.1, position.y); v = step(0.0, position.x); cloth = cInfo.y < 0.25; if (cInfo.y > 0.25) v = u; if (cInfo.y > 0.25) u = cInfo.y > 0.35 ? 0.0 : step(-0.2, position.z); if (cInfo.y > 0.35) v = 0.0; }
      float raise = smoothstep(0.3, 0.55, ch) * crowdBig(); // big points only
      vec3 hand = NR_W + vec3(-0.02, 0.0, 0.05);
      if (cloth) {
        transformed = hand + vec3((1.0 - u) * 0.46, -0.8 + v * 0.3, 0.07 * (1.0 - u) * sin(uTime * 7.0 + u * 4.0 + ph)) * raise;
        vFace = 3.0;
        vFaceP = vec3(u, v, 0.0);
      } else {
        transformed = hand + vec3((u - 0.5) * 0.03, 0.05 - 0.85 * v, 0.0) * raise;
        vFace = 5.0;
      }
      prop = true;
    } else if (longHair < 0.5) transformed = headPivot;
    else if (!near) transformed.y = min(transformed.y, 1.195 - 0.035 * hat); // (from under a hat's rim)
    else {
      // (long hair seen from the front: the two faces turned to it, either side of the neck, behind it)
      float sd = position.x > 0.0 ? 1.0 : -1.0;
      float v = (position.y - 0.97) / 0.2;
      float u = (position.z + 0.235) / 0.12;
      transformed = vec3(sd * (0.062 - u * mix(0.07, 0.085, v)), 1.145 - (1.0 - v) * (0.2 + 0.05 * fract(ph * 5.7)), -0.232 + 0.03 * v);
    }
  }
  if (prop) transformed.x *= iVar.x; // in the hand of a broader or slighter person
  if (crIK) {
    if (part > 8.5 && part < 9.5 && (crowdBit(${TRAIT.jacket}.0) > 0.5 || abs(iVar.w - ${PATTERN.open}.0) < 0.5)) transformed += normal * 0.009; // (a jacket's sleeves: no hem)
    // each segment turned from its rest direction onto the IK's (the joints meet)
    if (abs(crArm) < 1.2) transformed = crS + rotTo(transformed - crS, crFrom, crTo);
    else transformed = crE + rotTo(transformed - crE0, crFrom, crTo);
    // a phone held up to film: upright in front of the hand, its screen to the face
    if (part > 3.5 && part < 4.5) transformed = crW + vec3((vFaceP.x - 0.5) * 0.072, 0.07 + (vFaceP.y - 0.5) * 0.14, 0.035);
  } else if (abs(arm) > 0.5) {
    // the Performance figure's arm, one piece from the shoulder to the hand: in the lap, crossed, between
    // the knees, or up in the air
    float sd = sign(arm);
    vec3 piv = vec3(sd * ${SHOULDER[0]}, ${SHOULDER[1]}, ${SHOULDER[2]});
    vec3 lap = vec3(sd * 0.17, 0.6, 0.12);
    float v = iPose.z;
    vec3 tgt = lap;
    if (v > 0.5 && v < 1.5) tgt = vec3(-sd * 0.07, 0.75, 0.04);
    else if (v > 1.5 && v < 2.5) tgt = vec3(sd * 0.06, 0.53, 0.2);
    float up = ch * (1.0 - flag);
    tgt = mix(tgt, lap, min(1.0, up * 2.0));
    vec3 u = lap - piv;
    vec3 w = tgt - piv;
    vec3 r = rotTo(transformed - piv, normalize(u), normalize(w)) * clamp(length(w) / length(u), 0.75, 1.1);
    r = rotX(r, -up * (2.55 + 0.35 * sin(uTime * 9.0 + ph * 3.0)));
    r.x += sd * up * 0.35 * max(r.y, 0.0);
    transformed = piv + r;
  }
  if (body > 1.5 && !prop) transformed = vec3(0.0, near ? ${(1.02 - HEAD_DROP).toFixed(3)} : ${(1.02 - HEAD_DROP + NECK_SHOWN).toFixed(3)}, -0.2) + rotY(rotX(transformed - vec3(0.0, 1.02, -0.2), crowdHeadPitch()), crowdHeadYaw());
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
  if (uLite < 0.5) {
    vec3 sh = crowdShift();
    transformed.xz += sh.xy * vec2(0.24, 0.16) * (above + min(above, 0.12));
    transformed.x += 0.24 * sh.z * (1.0 - ch) * above;
  }
  float lift = ch * (0.08 + 0.07 * abs(sin(uTime * 7.0 + ph * 2.0))) * (1.0 - st * 0.6);
  transformed.y += step(0.42, transformed.y) * lift;
  float crGild = 0.0;
  float crDirect = iAnim.z;
  vec3 crFill = vec3(iAnim.w);
  if (todOn()) {
    // the session's light on this person (timeOfDay.js), at the chest: golden
    // hour's half-space instead of the baked sun, night's spill and fill
    vec3 todP = (modelMatrix * instanceMatrix * vec4(0.0, 0.95, -0.15, 1.0)).xyz;
    crDirect = todDirect(iAnim.z, todP);
    crFill *= mix(vec3(1.0), todAmb(todP), uTod.x);
    // (golden hour) the last sun on the upper rows: gold on gold, up from the parapet
    crGild = uTod.y * crDirect * smoothstep(${GILD.from.toFixed(1)}, ${GILD.to.toFixed(1)}, todP.y);
  }
  // (polish pass 2) the shade's bounce, less where the sun reaches; all of it per vertex
  vIrr = vec3(RECIPROCAL_PI);
  // (graphics audit) cloth in the stand's shade: darker than the lit rows' by more than the light alone makes it
  if (body < 1.5 && (part < 0.5 || part > 8.5 && part < 9.5)) vIrr *= mix(0.74 + 0.26 * uTod.x, 1.0, clamp(crDirect, 0.0, 1.0));
#if NUM_DIR_LIGHTS > 0 && NUM_HEMI_LIGHTS > 0
  vIrr *= (directionalLights[0].color * (max(dot(transformedNormal, directionalLights[0].direction), 0.0) * crDirect * (1.0 + ${GILD.sun.toFixed(2)} * crGild)) + getHemisphereLightIrradiance(hemisphereLights[0], transformedNormal) * crFill * (crOpen * mix(uShadeLift.rgb, uShadeLift.aaa, clamp(crDirect, 0.0, 1.0)) + crGild * vec3(${GILD.fill.map((v) => v.toFixed(1)).join(', ')})));
#endif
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
  // (sixth audit) skin in the stand's shade keeps its blood: under the light of the sky and the court alone it went olive
  vec3 skinC = iSkin * mix(vec3(1.36, 0.98, 0.84), vec3(1.0), clamp(iAnim.z, 0.0, 1.0));
  vec3 crown = hat > 0.5 ? iHat : iHair;
  vCrown = crown;
  vSkin = skinC;
  if (part > 6.5 && part < 7.5 && cInfo.x < 15.5) vSkin = iHair; // (the far head's hair under a hat, below)
  if (part < 0.5) {
    // a shirt's second colour (stripes, prints, collars, blocks), against the first: light on dark, dark on light
    float l = dot(shirtC, vec3(0.3, 0.59, 0.11));
    float h = fract(iAnim.x * 11.3);
    vCrown = l > 0.22 ? (h < 0.45 ? vec3(0.03, 0.045, 0.1) : h < 0.65 ? vec3(0.3, 0.03, 0.03) : h < 0.82 ? vec3(0.02, 0.09, 0.05) : vec3(0.03, 0.12, 0.26)) : (h < 0.55 ? vec3(0.56, 0.55, 0.51) : h < 0.75 ? vec3(0.45, 0.3, 0.12) : h < 0.9 ? vec3(0.36, 0.55, 0.78) : vec3(0.72, 0.28, 0.22));
  }
  float flagged = crowdBit(${TRAIT.flag}.0) * step(iPose.w, 1.5);
  vColor.rgb = part < 0.5 ? vColor.rgb : part < 1.5 ? skinC : part < 2.5 ? iHair : part < 3.5 ? iLegs : part < 4.5 ? iHat : part < 5.5 ? (flagged > 0.5 ? ((cInfo.x > 15.5 ? position.x > 0.0 : cInfo.y < 0.25) ? iHat : vec3(0.3)) : iHair) : part < 6.5 ? crown : part < 7.5 ? skinC : part < 8.5 ? iLegs : crowdBit(${TRAIT.jacket}.0) > 0.5 || abs(iVar.w - ${PATTERN.open}.0) < 0.5 ? shirtC : skinC; // (the last: bare arms, or a jacket's sleeves)
  if (part < 0.5 && abs(cInfo.y) > 0.005 && iVar.w > ${PATTERN.raglan - 0.5} && iVar.w < ${PATTERN.raglan + 0.5}) vColor.rgb = vCrown;
  if (cInfo.x > ${NEAR_PART - 0.5}) {
    // (polish pass 2) the near figure's own parts: long hair below a cap, bare arms (a jacket's
    // sleeves), sunglasses, a cup (paper or a beer), a jacket's collar
    if (part > 5.5 && part < 6.5 && hat > 0.5 && abs(cInfo.y) > 0.045) vColor.rgb = iHair;
    else if (part > 6.5 && part < 7.5) {
      vCrown = iHair;
    }
    else if (part > 9.5 && part < 10.5) vColor.rgb = vec3(0.03, 0.034, 0.04);
    else if (part > 10.5 && part < 11.5) vColor.rgb = fract(iAnim.x * 7.7) < 0.5 ? vec3(0.92, 0.91, 0.88) : vec3(0.86, 0.6, 0.22);
    else if (part > 11.5) vColor.rgb = shirtC * 0.92;
  }
  // (closing pass) the near figure's soft shade, baked in cInfo.z's fraction (0 on the other figures)
  vColor.rgb *= 1.0 - fract(cInfo.z);
  if (part > 5.5 && part < 6.5 && cInfo.x > ${NEAR_PART - 0.5} && iPose.w > 1.5) vColor.rgb *= 1.0 - (cInfo.y > 0.0 ? 0.35 : 1.1) * max(0.0, abs(cInfo.y) - ${HAIR_EDGE.toFixed(2)}); // (long hair darkens down its length)
}
`;
// A face, from the direction p in the unit head (facing +z; people.js models the brow, the sockets, the
// nose and the lips at the same directions): the sockets' shade, the eyes, the brows, the shadow under
// the nose, the mouth, warmer cheeks and lips. Every feature is at least a pixel wide and fades as it
// gets there, so a face up close has eyes with a white and an iris, at 10 m a brow over two dark
// sockets, and at 30 m a shaded one, and nothing in it sparkles. A factor on the skin's colour.
// Shared by the crowd's two figures and the officials (stadium.js).
export const FACE_GLSL = /* glsl */ `
vec3 facePaint(vec3 p) {
  float px = clamp(fwidth(p.y), 1e-4, 0.3);
  float ax = abs(p.x);
  vec2 e = vec2(ax - 0.39, p.y - 0.09);
  float near = clamp(1.57 - 28.6 * px, 0.0, 1.0); // (straight ramps where nobody sees the shape: a third of a smoothstep)
  // (blind audit 11: a dark band across the eyes at middle distance: the brows and the sockets go first,
  // then two soft dots are left, then nothing)
  float mid = clamp(1.8 - 18.0 * px, 0.0, 1.0);
  float k = 1.0 - (0.1 + 0.2 * mid) * (1.0 - smoothstep(0.05, 0.37, length(e * vec2(1.0, 1.5))));
  // the eye
  vec2 er = sqrt(mix(vec2(0.0144, 0.006), vec2(0.0324, 0.0032), mid) + px * px * 0.35);
  float w = min(0.9, px / 0.055);
  float lid = length(e / er);
  float eye = (1.0 - smoothstep(1.0 - w, 1.0 + w, lid));
  float ir = length(e / vec2(0.08, 0.058)); // (blind audit 11: officials with the players' eyes: a brown ring round the pupil, a glint of sky)
  float iris = clamp(0.5 + (1.0 - ir) / (2.0 * w), 0.0, 1.0);
  float glint = step(length(e - vec2(0.022, 0.024)), 0.018);
  float lash = (1.0 - smoothstep(0.0, 0.022 + px, abs(e.y - 0.05 + 1.35 * e.x * e.x))) * step(abs(e.x), 0.21);
  vec3 c = vec3(k);
  c *= mix(vec3(1.0 - 0.58 * eye * clamp(2.0 - 10.0 * px, 0.0, 1.0)), mix(vec3(1.0), mix(vec3(1.22, 1.55, 1.85), vec3(0.34, 0.24, 0.19) * min(ir * ir * 2.0, 1.0) + 4.0 * glint, iris), eye) * (1.0 - 0.8 * lash), near);
  // the brow
  float bw = max(0.03, px * 0.8);
  float by = p.y - 0.325 + 0.7 * (ax - 0.36) * (ax - 0.36);
  c *= 1.0 - (0.5 + 0.18 * near) * mid * (1.0 - smoothstep(bw * 0.3, bw * 1.7, abs(by))) * clamp(4.12 - 6.25 * ax, 0.0, 1.0) * clamp(10.0 * ax - 1.0, 0.0, 1.0);
  // under the nose, the mouth
  c *= 1.0 - 0.3 * (1.0 - smoothstep(0.03, 0.13, ax)) * (1.0 - smoothstep(0.0, 0.05 + px, abs(p.y + 0.345)));
  float my = p.y + 0.525 - 0.25 * p.x * p.x;
  c *= 1.0 - (0.45 + 0.22 * near) * mid * (1.0 - smoothstep(0.0, max(0.016, px) * 1.6, abs(my))) * clamp(3.0 - 10.0 * ax, 0.0, 1.0);
  c *= mix(vec3(1.0), vec3(0.96, 0.7, 0.68), (1.0 - smoothstep(0.05, 0.1, abs(my + 0.01))) * clamp(1.8 - 6.6 * ax, 0.0, 1.0));
  c *= mix(vec3(1.0), vec3(1.05, 0.93, 0.9), clamp(1.0 - 3.9 * length(vec2(ax - 0.46, p.y + 0.22)), 0.0, 0.8));
  return mix(vec3(1.0), c, clamp(3.4 * p.z - 0.18, 0.0, 1.0));
}
`;

// Painted per fragment, no triangles: the face (eyes, brows, mouth, the
// hairline, sunglasses on some); on the torso (vFaceP = its rest-pose
// position) a neckline, the shirt's pattern (Breton stripes, a chest print,
// a V-neck, an open shirt over a T-shirt) and the shade the lap and arms
// put on the lower torso; a flag's two bands.
const crowdFragPaint = /* glsl */ `
vec3 fp = normalize(vFaceP);
if (abs(vFace - 1.0) < 0.5 || vFace > 5.5) diffuseColor.rgb *= facePaint(fp); // (once, for both figures' faces)
if (vFace > 0.5 && vFace < 1.5) {
  if (vPaint.y > 0.5 && fp.z > 0.3) {
    vec2 e = vec2(abs(fp.x) - 0.34, fp.y - 0.07);
    float lens = (1.0 - smoothstep(0.17, 0.21, length(e * vec2(1.0, 1.5))));
    float bridge = (1.0 - smoothstep(0.02, 0.04, abs(fp.y - 0.11))) * step(abs(fp.x), 0.2);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.04, 0.045), max(lens, bridge * 0.8));
  }
  // the hairline across the forehead, down behind the temples to the nape; a hat's level rim over it
  float hw = clamp(1.4 * fwidth(fp.y), 0.012, 0.2);
  // (ninth audit: over the ears and only then down to the nape; from the side it was a hood round the chin)
  float side = (1.0 - smoothstep(-0.12, 0.32, fp.z));
  // (graphics audit) a parting to one side or the other, a fringe or a high forehead; the skin in the hair's
  // shade under its edge, the hair lighter at the crown than where it ends
  float brow = 0.5 - 0.3 * fp.x * fp.x + 0.2 * (vPaint.x - 0.5) + 0.5 * (fract(vPaint.x * 7.0) - 0.5) * fp.x;
  float line = mix(mix(brow, 0.02, side), -0.52, 1.0 - smoothstep(-0.55, -0.25, fp.z));
  diffuseColor.rgb *= 1.0 - 0.34 * smoothstep(-0.2, 0.0, fp.y - line);
  diffuseColor.rgb = mix(diffuseColor.rgb, vSkin * (0.8 + 0.42 * fp.y), smoothstep(-hw, hw, fp.y - line));
  diffuseColor.rgb = mix(diffuseColor.rgb, vCrown, smoothstep(-hw, hw, fp.y - mix(0.4, 0.3, side)));
} else if (vFace > 1.5 && vFace < 2.5) {
  vec3 tp = vFaceP;
  float pat = vPaint.x;
  vec3 ink = vCrown;
  float ax = abs(tp.x);
  float fine = (1.0 - smoothstep(0.009, 0.022, fwidth(tp.y))); // (small patterns become their mean before they would sparkle)
  if (pat > ${PATTERN.stripes - 0.5} && pat < ${PATTERN.stripes + 0.5}) diffuseColor.rgb = mix(diffuseColor.rgb, ink, 0.85 * mix(0.45, step(0.55, fract(tp.y * 13.0)), (1.0 - smoothstep(0.02, 0.045, fwidth(tp.y)))));
  else if (pat > ${PATTERN.print - 0.5} && pat < ${PATTERN.print + 0.5}) diffuseColor.rgb = mix(diffuseColor.rgb, ink, 0.85 * (1.0 - smoothstep(0.052, 0.062, length(vec2(tp.x, (tp.y - 0.79) * 0.9)))));
  else if (pat > ${PATTERN.open - 0.5} && pat < ${PATTERN.open + 0.5}) {
    // (ninth audit: a flat white stripe) a jacket: a V of shirt down to the button, in the shade of the
    // two lapels, each with a fold at its inner edge, a notch and a shadow under its outer one
    float v = clamp((tp.y - 0.66) / 0.28, 0.0, 1.0);
    float px = 0.004 + 0.8 * fwidth(tp.x);
    float inner = 0.05 * v;
    float outer = inner + 0.052 * min(1.0, 2.2 * v) * (1.0 - 0.45 * smoothstep(0.895, 0.905, tp.y) * (1.0 - smoothstep(0.915, 0.93, tp.y)));
    float in1 = (1.0 - smoothstep(inner - px, inner + px, ax)) * smoothstep(0.0, 0.04, v);
    float edge = (1.0 - smoothstep(0.0, 0.008 + px, abs(ax - outer))) * step(0.01, v);
    float lapel = (1.0 - smoothstep(outer - px, outer + px, ax));
    vec3 cloth = diffuseColor.rgb * (1.0 + 0.22 * lapel) * (1.0 - 0.5 * edge * step(inner, ax)) * (1.0 - 0.45 * (1.0 - smoothstep(0.0, 0.005 + px, ax)) * step(v, 0.02));
    diffuseColor.rgb = mix(cloth, (dot(ink, vec3(0.3, 0.59, 0.11)) < 0.25 ? vec3(0.1) + ink : ink * 0.8) * (0.5 + 0.5 * smoothstep(-0.005, 0.03, inner - ax)), in1);
  }
  else if (pat > ${PATTERN.block - 0.5} && pat < ${PATTERN.block + 0.5}) {
    // two halves, a pale seam between them
    diffuseColor.rgb = mix(diffuseColor.rgb, ink, step(tp.y, 0.76));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.7), step(abs(tp.y - 0.765), 0.007) * fine);
  } else if (pat > ${PATTERN.check - 0.5} && pat < ${PATTERN.check + 0.5}) {
    float c = step(0.5, fract(tp.x * 19.0)) + step(0.5, fract(tp.y * 19.0));
    diffuseColor.rgb = mix(diffuseColor.rgb, ink, 0.4 * mix(1.0, c, fine));
  } else if (pat > ${PATTERN.polo - 0.5} && pat < ${PATTERN.polo + 0.5}) {
    // a collar and a placket in the second colour
    float co = step(0.925 + 0.02 * smoothstep(0.03, 0.06, ax), tp.y - 0.35 * max(0.0, 0.05 - ax)) * step(ax, 0.085);
    diffuseColor.rgb = mix(diffuseColor.rgb, ink, max(co, step(ax, 0.009) * step(0.85, tp.y)) * step(0.0, vSkin.x));
  } else if (pat > ${PATTERN.dots - 0.5} && pat < ${PATTERN.dots + 0.5}) {
    vec2 g = vec2(tp.x * 20.0 + 0.5 * step(0.5, fract(tp.y * 10.0)), tp.y * 20.0);
    diffuseColor.rgb = mix(diffuseColor.rgb, ink, mix(0.22, (1.0 - smoothstep(0.24, 0.34, length(fract(g) - 0.5))), fine));
  }
  // neckline: a shallow scoop, a deep V on a V-neck, a small one in a polo's collar
  float depth = pat > ${PATTERN.vneck - 0.5} && pat < ${PATTERN.vneck + 0.5} ? 0.1 : pat > ${PATTERN.polo - 0.5} && pat < ${PATTERN.polo + 0.5} ? 0.075 : 0.035;
  float nw = depth > 0.07 && depth < 0.08 ? 0.03 : 0.07;
  float nk = step(tp.y, 0.99) * smoothstep(0.0, 0.006, tp.y - (0.985 - depth * (1.0 - ax / nw))) * step(ax, nw);
  diffuseColor.rgb = mix(diffuseColor.rgb, vSkin * 0.88, nk);
  // the sleeve's hem
  diffuseColor.rgb *= 1.0 - 0.3 * step(0.158, ax) * step(tp.y, 0.787) * fine;
  // the lap and the forearms shade the lower torso
  diffuseColor.rgb *= 0.76 + 0.24 * smoothstep(0.47, 0.76, tp.y);
} else if (vFace > 2.5 && vFace < 3.5) {
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.94, 0.94, 0.92), 0.9 * step(0.5, vFaceP.y));
} else if (vFace > 3.5 && vFace < 4.5) {
  vec2 q = abs(vFaceP.xy - 0.5);
  diffuseColor.rgb *= 1.0 - 0.45 * step(0.4, max(q.x, q.y));
} else if (vFace > 5.5) {
  // the near figure's face: the same, on a head modelled with a brow, sockets, a nose and lips
  // (the hair's edge fades into the skin over a centimetre: no cap's rim)
  diffuseColor.rgb = mix(diffuseColor.rgb, vCrown * 0.94, smoothstep(0.2, 0.46, vPaint.x));
}
`;
// (perf pass 7) The people's own fragment shader: the paint, the light from the vertices, the haze.
const CROWD_FRAG = /* glsl */ `
#include <common>
uniform vec3 uHaze;
varying vec4 vColor;
varying vec3 vIrr;
varying float vHaze;
varying vec3 vFaceP;
varying float vFace;
varying vec3 vCrown;
varying vec3 vSkin;
varying vec2 vPaint;
${FACE_GLSL}
void main() {
  vec4 diffuseColor = vec4(vColor.rgb, 1.0);
${crowdFragPaint}
  gl_FragColor = vec4(mix(diffuseColor.rgb * vIrr, uHaze, vHaze), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// seats: [{x, y, z, yaw, row, centre, long, side?, section?, sun?, ao?}],
// extras: [{x,y,z,yaw, shirt, legs, hair, excite}]
// look: {fast, slow} Vector3s the venue shares (world.js smooths them each
// frame toward the ball), so the officials and the crowd follow the same play.
// a cheer at least this loud (a big point: game.js bigApplause) brings the standers up
export const STAND_LEVEL = 0.8;
export const WINNER_LEVEL = 0.55; // (sixth audit) from here some stand to applaud (a winner is 0.45 and up)
export const CROWD_FILL = 0.82; // every tier: the Performance venue draws cheaper people, not fewer
// (second audit) The ends: the stand behind the opponent is the one you face the whole match, so it
// is nearly full; the seats behind you (that end and the sides' last blocks, from z `back`, their
// share of them `side`) give the same number of people back: no triangle more.
export const END_FILL = Object.freeze({ far: 1, near: 0.3, back: 12, side: 0.74 });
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
    const first = key !== prevKey ? rng() : -1;
    prevKey = key;
    let p = fill * secFill(s.section ?? 0) * (0.62 + 0.38 * s.centre) * (1 - 0.022 * s.row) * (s.long ? 1 : 0.93);
    if (s.long && s.z > END_FILL.back) p *= END_FILL.side;
    if (!s.long && s.side !== undefined) p = (s.z < 0 ? END_FILL.far : END_FILL.near) * (0.94 + 0.06 * secFill(s.section)) * (0.93 + 0.07 * s.centre);
    // the courtside box on the umpire side: a thinner front block
    if (s.side === 1 && s.row < 3 && Math.abs(s.along ?? 99) < 7) p *= 0.6;
    p = Math.min(0.97, p);
    if (first >= 0) prevOcc = first < (s.long ? 0.5 : p);
    const start = Math.min(1, (p * (1 - stay)) / Math.max(1e-3, 1 - p));
    const occ = prevOcc ? rng() < stay : rng() < start;
    prevOcc = occ;
    if (occ) chosen.push(s);
  }
  const count = chosen.length + extras.length;
  // (blind audit 11: "the Performance tier looks like a cheaper game": two-bone arms on everyone, and the
  // full figure in the front rows beside you, 'crowd-front' below)
  const geo = personGeometry(lite ? { end: true } : {});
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
    uClap: { value: 0 },
    uStand: { value: 0 },
    uStandShare: { value: 1 },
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
  const compileWith = (uni) => (shader) => {
    Object.assign(shader.uniforms, uni);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + TOD_GLSL + crowdVertPars)
      .replace('#include <beginnormal_vertex>', crowdVertNormal)
      .replace('#include <begin_vertex>', crowdVertMotion)
      .replace('#include <color_vertex>', crowdVertColor)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHaze = uHazeRange.z * smoothstep(uHazeRange.x, uHazeRange.y, -mvPosition.z);');
    shader.fragmentShader = CROWD_FRAG;
  };
  mat.onBeforeCompile = compileWith(uniforms);
  mat.customProgramCacheKey = () => 'tennis-crowd-v15';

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
    c.set(s.shirt != null ? s.shirt : fan ? FANS[i % FANS.length] : dark ? pick(DARK) : pickShirt());
    // slight per-person brightness variation so identical colours don't band
    if (!s.extra) c.multiplyScalar(0.86 + rng() * 0.2);
    mesh.setColorAt(i, c);
    setRGB(skin, i, pick(SKINS));
    setRGB(hair, i, s.hair != null ? s.hair : pick(HAIR));
    const hat = !s.extra && rng() < (fan ? 0.5 : 0.27);
    setRGB(hatC, i, fan && rng() < 0.6 ? FANS[(i * 3) % FANS.length] : dark ? pick(DARK) : pick(HATS));
    setRGB(legs, i, s.legs != null ? s.legs : pick(LEGS));
    const longHair = !s.extra && !child && rng() < 0.36;
    // (long hair is never the light grey: seen from the side it was a pale slab)
    if (longHair) {
      c.setRGB(hair[i * 3], hair[i * 3 + 1], hair[i * 3 + 2]);
      const h = c.getHex();
      if (h === HAIR[6] || h === HAIR[7]) setRGB(hair, i, h === HAIR[6] ? 0x5a3d28 : 0xa8824e);
    }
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
    if (!s.extra && rv() < (anim[i * 4 + 2] > 0.5 ? 0.07 : 0.03)) traits |= TRAIT.sunglasses; // (blind audit 11: about one in twenty)
    if (hatOn && rv() < 0.28) {
      traits |= TRAIT.wideBrim;
      setRGB(hatC, i, dark ? pick(DARK) : pick(SUN_HATS));
    }
    if (flag) setRGB(hatC, i, fan ? FANS[0] : pick(FLAGS));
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
    const pattern = s.extra || dark ? (pr < 0.12 ? PATTERN.open : PATTERN.plain) : pr < 0.3 ? PATTERN.plain : pr < 0.37 ? PATTERN.polo : pr < 0.44 ? PATTERN.check : pr < 0.5 ? PATTERN.block : pr < 0.6 ? PATTERN.stripes : pr < 0.69 ? PATTERN.print : pr < 0.76 ? PATTERN.vneck : pr < 0.82 ? PATTERN.dots : pr < 0.91 ? PATTERN.open : PATTERN.raglan;
    const b = rv();
    vari[i * 4] = s.extra ? 1 : child ? 0.92 : (longHair ? 0.93 : 1) * (0.93 + 0.2 * b * b);
    vari[i * 4 + 1] = s.extra ? 1 : (child ? 1.1 : 0.93) + rv() * (child ? 0.08 : 0.13); // (a child's head is large for its body)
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
  // the full venue: the near rows draw the round figure, the far end the lite one, everyone else the far
  // figure; each by where they sit (crowdZone), so what is behind you is not drawn (zones.js)
  if (count) {
    // idx's people in this figure
    const people = (name, figure, material, idx) => {
      const g = new THREE.BufferGeometry();
      for (const n of ['position', 'normal', 'cInfo']) g.setAttribute(n, figure.attributes[n]);
      if (figure.index) g.setIndex(figure.index);
      for (const [n, size] of INSTANCE) {
        const src = geo.attributes[n].array;
        const dst = new Float32Array(idx.length * size);
        for (let j = 0; j < idx.length; j++) for (let k = 0; k < size; k++) dst[j * size + k] = src[idx[j] * size + k];
        g.setAttribute(n, new THREE.InstancedBufferAttribute(dst, size));
      }
      const mm = new THREE.InstancedMesh(g, material, idx.length);
      mm.name = name;
      mm.matrixAutoUpdate = false;
      for (let j = 0; j < idx.length; j++) {
        mesh.getMatrixAt(idx[j], m);
        mm.setMatrixAt(j, m);
        mesh.getColorAt(idx[j], c);
        mm.setColorAt(j, c);
      }
      return mm;
    };
    if (lite) {
      const front = [];
      const rest = [];
      for (let i = 0; i < all.length; i++) (isFront(all[i]) ? front : rest).push(i);
      // (the same program; its own uLite: these look round and shift their weight)
      const frontMat = mat.clone();
      frontMat.onBeforeCompile = compileWith({ ...uniforms, uLite: { value: 0 } });
      frontMat.customProgramCacheKey = mat.customProgramCacheKey;
      const far = [people('crowd', geo, mat, rest), people('crowd-front', personGeometry(), frontMat, front)];
      for (const m2 of far) m2.frustumCulled = false;
      mesh.dispose();
      return crowdHandle({ far, near: [], nearLight: [], farLight: [], least: [], zones: [] }, count, uniforms);
    }
    const groups = { near: {}, far: {} };
    const ahead = [];
    for (let i = 0; i < all.length; i++) {
      const near = isNear(all[i]);
      const g = groups[near ? 'near' : 'far'];
      const z = crowdZone(all[i], near);
      (g[z] = g[z] || []).push(i);
      if (z === 'sides') ahead.push(i);
    }
    const zones = [];
    // (blind audit 11: a box for each stand: one round both sides holds the whole court, and was in view wherever you
    // looked; a look back drew 345 people beside you whom nobody saw. The ends in two halves: a wide box beside or behind
    // you is outside no single plane of the view, so with the head turned 30 degrees the stand behind was drawn too)
    const boxOf = (idx) => {
      const g = {};
      for (const i of idx) {
        const s = all[i];
        const k = crowdZone(s) + (s.x < 0 ? 'L' : 'R');
        (g[k] = g[k] || []).push(s);
      }
      return Object.values(g).map(seatBox);
    };
    const zoned = (mm, box) => {
      zones.push([mm, box]);
      return mm;
    };
    const near = Object.entries(groups.near).map(([k, idx]) => zoned(people(`crowd-near-${k}`, nearGeo, mat, idx), boxOf(idx)));
    const endGeo = personGeometry({ end: true });
    const far = Object.entries(groups.far).map(([k, idx]) => zoned(people(`crowd-${k}`, k === 'end' ? endGeo : geo, mat, idx), boxOf(idx)));
    // the light path (LIGHT): at level 1 the near rows beside you as the far figure and everyone behind you as the
    // light one, near rows and all; at 2 everyone beside you is the light one too. The far end stays as it is until 3
    // (perf pass 7: at 2 it was drawn as the light figure, 60 triangles for 32, to be in one draw with the sides: now
    // that zones.js joins the near rows and the sides at level 1, that was more triangles than there for no draw less)
    const nearLight = groups.near.sides ? [zoned(people('crowd-near-light', geo, mat, groups.near.sides), boxOf(groups.near.sides))] : [];
    const sideGeo = personGeometry({ side: true });
    const behind = [...(groups.far.behind || []), ...(groups.near.behind || [])];
    const farLight = [];
    if (ahead.length) farLight.push(zoned(people('crowd-light', sideGeo, mat, ahead), boxOf(ahead)));
    if (behind.length) farLight.push(zoned(people('crowd-light-behind', sideGeo, mat, behind), boxOf(behind)));
    // (perf pass 7) at 3 everyone, wherever they sit, as the Performance tier's figure in one draw
    const least = people('crowd-least', personGeometry({ lite: true }), mat, all.map((_, i) => i));
    least.frustumCulled = false; // (all round you)
    mesh.dispose();
    return crowdHandle({ far, near, nearLight, farLight, least: [least], zones }, count, uniforms);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return crowdHandle({ far: [mesh], near: [], nearLight: [], farLight: [], least: [], zones: [] }, count, uniforms);
}

// The near rows (polish pass 2): the people within NEAR_DIST (the first rows) of where you
// play most (x within 4 m of the centre line, from the service line to
// behind the baseline, eye height; not from the net any more: those seats
// are 15 m from you in a rally) draw the rigged figure: the side
// stands' first rows level with your half and the stand behind you; the
// far end's first rows (30 m away) keep the far figure. NEAR_ROWS:
// the deepest row the rule reaches.
export const NEAR_DIST = 8.2;
export const NEAR_ROWS = 4;
export const playDist = (x, y, z) => Math.hypot(x - Math.max(-4, Math.min(4, x)), y - 1.7, z - Math.max(6, Math.min(13, z)));
// (perf pass 6) The far end's people (END_DIST or more from where you play: about 30 m, some 17
// pixels across the shoulders) draw the lite figure, and the crowd is drawn by zone: the stand behind
// you, the sides, the far end; the near rows too. A zone out of view is not drawn at all (zones.js).
export const END_DIST = 16.5; // (22 until blind audit 11: this figure has shoulders and arms now)
export function crowdZone(s, near = false) {
  if (!near && s.z < 0 && playDist(s.x, s.y + 1.0, s.z) >= END_DIST) return 'end';
  return s.z > 17 ? 'behind' : 'sides'; // (not left and right: facing the net you see both)
}
const INSTANCE = [['iSkin', 3], ['iHair', 3], ['iHat', 3], ['iLegs', 3], ['iAnim', 4], ['iPose', 4], ['iVar', 4]];
// The box these people stay in: standing, arms or a flag up.
function seatBox(seats) {
  const b = new THREE.Box3();
  for (const s of seats) b.expandByPoint(new THREE.Vector3(s.x, s.y + 1.2, s.z));
  return b.expandByVector(new THREE.Vector3(1.3, 1.4, 0.8));
}
// (ninth audit) and the first BEHIND_ROWS of the stand behind you, which fill the view when you turn to
// fetch a ball or look up: drawn only then (crowdZone 'behind'), so a rally pays nothing for them.
export const BEHIND_ROWS = 4; // (6 until blind audit 11: a look back drew more than a look ahead)
const BEHIND_X = 11; // m from the middle: past it they sit at the edge of what you see of that stand
const isNear = (s) => !s.extra && (playDist(s.x, s.y + 1.0, s.z) < NEAR_DIST || (!s.long && s.z > 17 && s.row < BEHIND_ROWS && Math.abs(s.x) < BEHIND_X));

// The Performance tier's front rows (blind audit 11): the full figure for the first six rows level with your half.
export const FRONT = Object.freeze({ rows: 6, dist: 14 });
const isFront = (s) => !s.extra && s.long && s.row < FRONT.rows && playDist(s.x, s.y + 1.0, s.z) < FRONT.dist;

// Applause: up in a quarter of a second, held (CHEER.hold for an ordinary point, bigHold for a big one),
// then CHEER.fade for the whole crowd to stop, each person at their own moment; the serve settles it (cheer(0)).
export const CHEER = Object.freeze({ hold: 2.2, bigHold: 3.4, fade: 1.9, settle: 1.0, least: 0.32 });

// parts: far, near (at full detail), nearLight (the near rows beside you at light level 1), farLight (everyone
// beside you at level 2, everyone behind you from 1), least (everyone, at 3), zones ([mesh, boxes]: zones.js)
function crowdHandle(parts, count, uniforms) {
  const { far, near, nearLight, farLight, least, zones } = parts;
  const setDetail = (level) => {
    for (const m of near) m.visible = level < 1;
    for (const m of nearLight) m.visible = level === 1;
    if (!farLight.length) return;
    for (const m of far) m.visible = level < (m.name === 'crowd-behind' ? 1 : m.name === 'crowd-end' ? 3 : 2);
    for (const m of farLight) m.visible = level === 2 || (level === 1 && m.name === 'crowd-light-behind');
    for (const m of least) m.visible = level > 2;
  };
  setDetail(0);
  let level = 0; // current excitement
  let target = 0;
  let hold = 0; // seconds of applause left before it thins out
  let fade = CHEER.fade;
  let standFor = 0; // seconds the standers stay up after a big point
  return {
    far,
    near, // (closing pass) the near rows' round figures: none on the Performance tier
    zones,
    meshes: [...far, ...near, ...nearLight, ...farLight, ...least],
    hidden: [...nearLight, ...farLight, ...least], // (the warm-up: world.js warmObjects)
    setDetail, // (LIGHT's levels) flags only: every mesh was drawn once at the warm-up
    count,
    uniforms,
    // lv 0..1: applause at that excitement; 0: the serve, quiet please
    cheer(lv = 1) {
      if (!(lv > 0)) {
        hold = 0;
        fade = CHEER.settle;
        return;
      }
      target = Math.max(hold > 0 ? target : 0, CHEER.least, Math.min(1, lv));
      hold = Math.max(hold, lv >= STAND_LEVEL ? CHEER.bigHold : CHEER.hold);
      fade = CHEER.fade;
      if (lv >= WINNER_LEVEL) {
        const big = lv >= STAND_LEVEL;
        // (ninth audit) one in ten on a big point, a third for the last one of a match; a few for a winner
        const share = big ? 0.12 + 1.3 * (Math.min(1, lv) - STAND_LEVEL) : 0.02 + (0.05 * (lv - WINNER_LEVEL)) / (STAND_LEVEL - WINNER_LEVEL);
        uniforms.uStandShare.value = uniforms.uStand.value > 0 ? Math.max(uniforms.uStandShare.value, share) : share;
        standFor = Math.max(standFor, big ? 3.2 : 1.9);
      }
    },
    // (polish pass 2) 0..1, how still the crowd sits (world.js: the ball in play)
    hush(v) {
      uniforms.uHush.value = v;
    },
    update(dt, time) {
      const clap = uniforms.uClap;
      if (hold > 0) {
        hold -= dt;
        level += Math.max(-dt, Math.min(dt * 4, target - level));
        clap.value = Math.min(1, clap.value + dt * 4);
      } else {
        clap.value = Math.max(0, clap.value - dt / fade);
        if (clap.value === 0) level = target = 0;
      }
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

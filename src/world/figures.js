// Posed people for the static venue mesh: the chair umpire, line judges,
// ball kids, photographers, camera operators, an official and a few
// spectators walking the aisles. Each figure is built from smooth-shaded
// tapered limbs (8-sided frustums with smooth normals near you, 5-sided far away), a shaped
// torso with rounded shoulders, round joints at the elbows and knees, small
// rounded hands and a round head, posed by a tiny 2-bone IK from hand/foot
// targets, and merged into the venue's single draw call (about 530
// triangles a figure up close, 270 far away and on the light venue).
// Their heads turn in the venue shader; the people that do more (the crowd)
// are instanced. Round 9: a figure given `rig` (an index, src/world/
// officials.js) is a rigged official: its parts carry aMove = (pivot,
// 1000 + 8 rig + part) — part 0 the torso and neck (leaning about the hip),
// 1 / 2 the arms (about the shoulders), 3 / 4 the legs (about the hips), 5
// the pelvis — and its head's aMove.w also carries the rig, so the venue
// shader (stadium.js) leans, signals, crouches and runs it from four
// uniform arrays: no new mesh, no new draw. `onRig(rig, hip, yaw)` gets the
// hip's world position.
import * as THREE from 'three';
import { READ_EYE } from './layout.js';
import { hairShell } from './crowd.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
// a rigged part's aMove.w: RIG_PART_BASE + 8 rig + part (stadium.js decodes it)
export const RIG_PART_BASE = 1000;
const _m = new THREE.Matrix4();
const _basis = new THREE.Matrix4();
const _q0 = new THREE.Quaternion();
// people at least this far (m, on the ground) from the near baseline's eye get the light figure
export const FAR_LOD_M = 20;

// Unit limb along +y (y -0.5 .. 0.5), radius 0.5 in x and z at the bottom
// and `taper` x 0.5 at the top (so scaling by (w, len, d) gives a limb w
// wide and d deep at its root, like the unit box it replaces), smooth side
// normals, end caps on request. Cached per shape.
const _limbs = {};
export function limbGeo(sides = 6, taper = 1, caps = true) {
  const key = `${sides},${taper},${caps}`;
  if (_limbs[key]) return _limbs[key];
  const pos = [];
  const nor = [];
  const idx = [];
  const r0 = 0.5;
  const r1 = 0.5 * taper;
  const slope = r0 - r1; // over a height of 1
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const nl = Math.hypot(1, slope);
    pos.push(c * r0, -0.5, sn * r0, c * r1, 0.5, sn * r1);
    nor.push(c / nl, slope / nl, sn / nl, c / nl, slope / nl, sn / nl);
  }
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const a0 = 2 * i;
    const a1 = 2 * i + 1;
    const b0 = 2 * j;
    const b1 = 2 * j + 1;
    idx.push(a0, a1, b1, a0, b1, b0);
  }
  if (caps) {
    for (const [y, r, ny] of [[-0.5, r0, -1], [0.5, r1, 1]]) {
      const base = pos.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
        nor.push(0, ny, 0);
      }
      for (let i = 1; i < sides - 1; i++) {
        if (ny > 0) idx.push(base, base + i + 1, base + i);
        else idx.push(base, base + i, base + i + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  _limbs[key] = g;
  return g;
}

// smooth-shaded unit-diameter ball (normals from the centre): joints, hands
// (closing pass: detail 1, 80 triangles, for the rigged officials' hands)
const ballOf = (detail) => {
  const g = new THREE.IcosahedronGeometry(0.5, detail);
  g.setAttribute('normal', g.attributes.position.clone());
  g.attributes.normal.array.forEach((v, i, a) => (a[i] = v * 2));
  g.computeBoundingSphere();
  return g;
};
const ballGeo = ballOf(0);
const roundBallGeo = ballOf(1);

// Joint position of a 2-bone chain from root a to target c (lengths l1, l2),
// bending toward `pole`. Returns [joint, reachedEnd].
function ik(a, c, l1, l2, pole) {
  const d = c.clone().sub(a);
  let len = d.length();
  const maxL = (l1 + l2) * 0.999;
  const end = c.clone();
  if (len > maxL) {
    d.multiplyScalar(maxL / len);
    len = maxL;
    end.copy(a).add(d);
  }
  const dir = d.clone().normalize();
  const x = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const p = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir)));
  if (p.lengthSq() < 1e-8) p.set(0, 0, 1);
  p.normalize();
  return [a.clone().addScaledVector(dir, x).addScaledVector(p, h), end];
}

// Torso: unit high (hips at y = 0, shoulder line at 1), an elliptical
// 8-sided (or `sides`) loft: hips (half-width bw), waist, chest (tw), then rounded
// shoulders curving in to the neck, smooth normals, a cap over the top.
// dd is the depth at the hips. Built once per (bw, tw, dd).
const _torsos = {};
export function torsoGeo(bw, tw, dd, sides = 8) {
  const key = `${bw},${tw},${dd},${sides}`;
  if (_torsos[key]) return _torsos[key];
  // [y, half-width, half-depth]
  const rings = [
    [0, bw, dd * 0.5],
    [0.78, tw, dd * 0.5],
    [0.93, tw * 0.93, dd * 0.44],
    [1.0, tw * 0.55, dd * 0.33],
  ];
  const pos = [];
  for (const [y, rx, rz] of rings) {
    for (let i = 0; i < sides; i++) {
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      pos.push(Math.cos(a) * rx, y, Math.sin(a) * rz);
    }
  }
  const idx = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      const a0 = r * sides + i;
      const b0 = r * sides + j;
      const a1 = a0 + sides;
      const b1 = b0 + sides;
      idx.push(a0, a1, b1, a0, b1, b0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // top cap (under the neck) with its own upward normals
  const top = rings.length - 1;
  const p = Array.from(g.attributes.position.array);
  const n = Array.from(g.attributes.normal.array);
  const base = p.length / 3;
  for (let i = 0; i < sides; i++) {
    const k = (top * sides + i) * 3;
    p.push(p[k], p[k + 1], p[k + 2]);
    n.push(0, 1, 0);
  }
  for (let i = 1; i < sides - 1; i++) idx.push(base, base + i + 1, base + i);
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  out.setIndex(idx);
  out.computeBoundingSphere();
  _torsos[key] = out;
  return out;
}
// smooth-shaded (normals from the centre): a round head, not a faceted one
// (closing pass: detail 2, 320 triangles, for the rigged officials near you: the umpire, the line
// judges and the ball kids get a round head whose hairline is a curve, not a row of facets)
// (polish pass 2: detail 1, 80 triangles, under hairShell's shells)
const _shells = {};
function shellGeo(kind) {
  if (_shells[kind]) return _shells[kind];
  const g = hairShell(1, kind === 'cap' ? 0.4 : 0.36);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let y = p.getY(i);
    const k = kind === 'cap' ? 1.09 : kind === 'under' ? 1.025 : 1;
    if (kind === 'cap') y = Math.max(y, 0.12); // a level rim
    if (kind === 'under' && p.getZ(i) > -0.15) y = Math.max(y, 0.2); // short hair: only behind the ears
    p.setXYZ(i, p.getX(i) * k, y * k, p.getZ(i) * k);
  }
  const n = p.clone();
  const v = new THREE.Vector3();
  for (let i = 0; i < n.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  g.setAttribute('normal', n);
  g.computeBoundingSphere();
  _shells[kind] = g;
  return g;
}
const headGeos = [0, 1].map((detail) => {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.attributes.normal.copy(g.attributes.position);
  g.computeBoundingSphere();
  return g;
});
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// default palette pieces
export const KIT = {
  official: { shirt: 0x1c2740, legs: 0x2a2d33, shoes: 0x16181b },
  ballkid: { shirt: 0x1f6f86, legs: 0x1b2438, shoes: 0xeeeeea, hat: 0xf2f2ee, socks: 0xf2f2ee },
  media: { shirt: 0x3a3d42, legs: 0x2b2a28, shoes: 0x1a1a1a },
};

// Add one figure to builder b.
// f = { x, y = 0, z, yaw, scale = 1, lean = 0, hip: Vector3 (local),
//       feet: [L, R] ankle targets (local), hands: [L, R] wrist targets,
//       kneePole, elbowPole: local hints, colours {shirt, legs, skin, hair,
//       shoes, hat?}, longSleeves }
// Local frame: facing +z, x to the figure's left... (x positive = figure's left
// hand side when it faces +z is -x? we keep it simple: index 0 = -x side).
export function addFigure(b, f) {
  const s = f.scale || 1;
  const cos = Math.cos(f.yaw || 0);
  const sin = Math.sin(f.yaw || 0);
  const ox = f.x;
  const oy = f.y || 0;
  const oz = f.z;
  const toWorld = (v) => V(ox + (v.x * cos + v.z * sin) * s, oy + v.y * s, oz + (-v.x * sin + v.z * cos) * s);
  const sideW = V(cos, 0, -sin); // local +x in world
  const c = {
    shirt: 0x1c2740,
    legs: 0x2a2d33,
    skin: 0xd9a27a,
    hair: 0x3a2c22,
    shoes: 0x1a1a1a,
    ...f.colors,
  };
  let opt = f.sun != null ? { sun: f.sun } : {};
  // people standing on the court get the ground's occlusion up their legs
  // (as the chairs and benches do): darker shoes and shins, grounded
  if (oy < 0.5) Object.assign(opt, { aoBottom: 0.32, aoHeight: oy + 0.75 });
  // (round 9) a rigged official: each part's pivot and code (see the header)
  const rig = Number.isInteger(f.rig) && f.rig >= 0 ? f.rig : -1;
  const base = opt;
  const rigOpt = (pivotW, part) => (rig < 0 ? base : { ...base, move: () => [pivotW.x, pivotW.y, pivotW.z, RIG_PART_BASE + 8 * rig + part] });
  // Detail: 'high' has 8-sided open limbs whose ends sit inside round
  // joints (shoulders, elbows, knees), the pelvis, the hands and the shoes,
  // and an 80-triangle head; 'low' (the light venue, b.figureLod, and
  // anyone 20 m or more from where you play, f.lod) has 5-sided capped
  // limbs, no joint balls, 4-sided hands, shoes and brim, a 6-sided torso
  // and a 20-triangle head.
  const lod = f.lod || (Math.hypot(ox - READ_EYE.x, oz - READ_EYE.z) >= FAR_LOD_M ? 'low' : 'high');
  const low = b.figureLod === 'low' || lod === 'low';
  const sides = low ? 5 : 8;
  const small = low ? 4 : 6; // hands, shoes, brim
  // a part along p -> q (world): geometry geo (unit, along +y, centred),
  // cross-section w x d, extended by ext (x its width) past both ends so
  // neighbouring limbs overlap at the joints
  const part = (p, q, w, d, color, geo, ext = 0) => {
    const dir = q.clone().sub(p);
    let len = dir.length();
    if (len < 1e-4) return;
    const y = dir.divideScalar(len);
    const x = sideW.clone().sub(y.clone().multiplyScalar(sideW.dot(y)));
    if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
    x.normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    const mid = p.clone().add(q).multiplyScalar(0.5);
    len += 2 * ext * w * s;
    _basis.makeBasis(x.multiplyScalar(w * s), y.multiplyScalar(len), z.multiplyScalar(d * s));
    _basis.setPosition(mid);
    b.addGeometry(geo, _basis, color, opt);
  };
  // a limb: smooth tapered frustum (taper = end width / root width)
  const limb = (p, q, w, d, color, taper = 1, ext = 0.22) => part(p, q, w * 1.08, d * 1.08, color, limbGeo(sides, taper, low), ext);
  // a round joint of diameter r at world point c
  const joint = (cw, r, color) => {
    _m.compose(cw, _q0, V(r * s, r * s, r * s));
    b.addGeometry(ballGeo, _m, color, opt);
  };

  // ---- skeleton (local)
  const lean = f.lean || 0;
  const hip = f.hip ? f.hip.clone() : V(0, 0.93, 0);
  const up = V(0, Math.cos(lean), Math.sin(lean));
  const torsoLen = 0.52;
  const neck = hip.clone().addScaledVector(up, torsoLen);
  const headC = neck.clone().addScaledVector(up, 0.13).add(V(0, 0.02, 0.01));
  const shoulderL = neck.clone().add(V(-0.19, -0.04, 0));
  const shoulderR = neck.clone().add(V(0.19, -0.04, 0));
  const hipL = hip.clone().add(V(-0.095, 0, 0));
  const hipR = hip.clone().add(V(0.095, 0, 0));
  const feet = f.feet || [V(-0.11, 0.08, 0.03), V(0.11, 0.08, 0.03)];
  const hands = f.hands || [V(-0.22, hip.y - 0.12, 0.02), V(0.22, hip.y - 0.12, 0.02)];
  const kneePole = f.kneePole || V(0, 0, 1);
  const elbowPoles = f.elbowPoles || [V(-0.3, -0.2, -1), V(0.3, -0.2, -1)];

  const hipW = toWorld(hip);
  if (rig >= 0 && f.onRig) f.onRig(rig, hipW, f.yaw || 0);
  // torso (hips to rounded shoulders, leaning about the hip)
  opt = rigOpt(hipW, 0);
  {
    const g = torsoGeo(0.165, 0.205, 0.23, low ? 6 : 8);
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), up);
    const yawQ = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), f.yaw || 0);
    _m.compose(toWorld(hip.clone().add(V(0, -0.04, 0))), yawQ.multiply(q), V(s, torsoLen * s + 0.04, s));
    b.addGeometry(g, _m, c.shirt, opt);
  }
  // pelvis / shorts: a rounded 8-sided block
  opt = rigOpt(hipW, 5);
  part(toWorld(hip.clone().add(V(0, 0.05, 0))), toWorld(hip.clone().add(V(0, -0.12, 0))), 0.34, 0.23, c.legs, limbGeo(low ? 6 : 8, 0.92, true));
  // head with hair cap (face toward +z stays skin). Unless f.look is false
  // (photographers and camera operators keep their eye on the viewfinder)
  // the head turns toward the play in the venue shader: aMove carries the
  // head centre and its rest yaw (stadium.js createVenueMaterial).
  {
    const headYaw = (f.yaw || 0) + (f.headYaw || 0);
    const yawQ = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), headYaw);
    const tilt = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), (f.headPitch || 0) + lean * 0.4);
    const hc = toWorld(headC);
    _m.compose(hc, yawQ.multiply(tilt), V(0.095 * s, 0.112 * s, 0.105 * s));
    const hat = c.hat;
    // (round 9: a rigged head's w also carries its rig: -(10 (rig + 1) + 2 + rest yaw + pi))
    const ho = f.look === false ? base : { ...base, move: () => [hc.x, hc.y, hc.z, -(rig >= 0 ? 10 * (rig + 1) : 0) - 2 - (wrapAngle(headYaw) + Math.PI)] };
    const headColor = (p) => {
      const crown = p.y > 0.5 || (p.y > 0.15 && p.z < 0.05);
      if (crown) return hat != null ? hat : c.hair;
      return p.z < -0.4 ? c.hair : c.skin;
    };
    if (!low && rig >= 0) {
      // (polish pass 2) the rigged officials: a skin head under a hair shell and, worn over it, a cap's
      // crown (crowd.js hairShell): real edges where hair and cloth end, 80 + 70 (+ 70) triangles for
      // the 320 the closing pass coloured per vertex (the cap bled into the face in a blur)
      b.addGeometry(headGeos[1], _m, c.skin, ho);
      b.addGeometry(shellGeo(hat != null ? 'under' : 'hair'), _m, c.hair, ho);
      if (hat != null) b.addGeometry(shellGeo('cap'), _m, hat, ho);
    } else b.addFaceColored(headGeos[low ? 0 : 1], _m, headColor, ho);
    if (hat != null && f.brim !== false) {
      // cap brim, forward: a thin rounded peak
      const brim = new THREE.Matrix4().compose(V(0, 0.36, 0.86), _q0, V(1.75, 0.07, 1.05));
      b.addGeometry(limbGeo(small, 1, true), _m.clone().multiply(brim), hat, ho);
    }
  }
  // neck
  opt = rigOpt(hipW, 0);
  part(toWorld(neck.clone().add(V(0, -0.05, 0))), toWorld(headC.clone().add(V(0, -0.06, 0))), 0.09, 0.09, c.skin, limbGeo(sides, 0.92, false));
  // arms: shoulder ball, upper arm (sleeve), elbow, forearm, a rounded hand
  for (let i = 0; i < 2; i++) {
    const sh = i ? shoulderR : shoulderL;
    const [elbow, wrist] = ik(sh, hands[i], 0.29, 0.27, elbowPoles[i]);
    const sw = toWorld(sh);
    const ew = toWorld(elbow);
    const ww = toWorld(wrist);
    opt = rigOpt(sw, 1 + i);
    const fore = f.longSleeves ? c.shirt : c.skin;
    if (!low) joint(sw, 0.115, c.shirt);
    limb(sw, ew, 0.1, 0.105, c.shirt, 0.82);
    if (!low) joint(ew, 0.078, fore);
    limb(ew, ww, 0.078, 0.082, fore, 0.72);
    const hdir = wrist.clone().sub(elbow).normalize();
    part(toWorld(wrist.clone().addScaledVector(hdir, -0.005)), toWorld(wrist.clone().addScaledVector(hdir, 0.1)), 0.075, 0.042, c.skin, low ? limbGeo(small, 0.8, true) : rig >= 0 ? roundBallGeo : ballGeo);
  }
  // legs: thigh, knee, shin (calf taper), shoe
  for (let i = 0; i < 2; i++) {
    const hp = i ? hipR : hipL;
    const [knee, ankle] = ik(hp, feet[i], 0.44, 0.43, kneePole);
    opt = rigOpt(toWorld(hp), 3 + i);
    const shin = f.bareShins ? c.skin : c.legs;
    limb(toWorld(hp), toWorld(knee), 0.145, 0.155, c.legs, 0.74);
    if (!low) joint(toWorld(knee), 0.11, shin);
    limb(toWorld(knee), toWorld(ankle), 0.11, 0.115, shin, 0.66);
    // socks (ball kids' white crew socks): a short sleeve over the ankle
    if (c.socks != null && f.bareShins && !low) {
      const kd = knee.clone().sub(ankle).normalize();
      part(toWorld(ankle.clone().addScaledVector(kd, -0.02)), toWorld(ankle.clone().addScaledVector(kd, 0.13)), 0.084, 0.088, c.socks, limbGeo(sides, 1.2, false));
    }
    // shoe: from ankle forward along the figure's facing (or f.toe), a
    // rounded 6-sided last with a flat sole
    const toe = (f.toes && f.toes[i]) || V(0, 0, 1);
    const a = ankle.clone().add(V(0, -0.045, 0)).addScaledVector(toe, -0.05);
    part(toWorld(a), toWorld(a.clone().addScaledVector(toe, 0.25)), 0.1, 0.085, c.shoes, limbGeo(small, 0.85, true));
  }
}

// ---- ready-made poses (local space; the caller sets x, z, yaw, colours)

// sitting on a seat of height h, hands on the knees, leaning forward
export function seatedPose(h, { lean = 0.25, handsOnKnees = true, feetZ = 0.44 } = {}) {
  const hip = V(0, h + 0.1, -0.06);
  return {
    hip,
    lean,
    feet: [V(-0.13, 0.085, feetZ), V(0.13, 0.085, feetZ)],
    hands: handsOnKnees ? [V(-0.13, h + 0.16, 0.34), V(0.13, h + 0.16, 0.34)] : [V(-0.12, h + 0.12, 0.2), V(0.12, h + 0.12, 0.2)],
    kneePole: V(0, 1, 1),
    elbowPoles: [V(-0.45, -0.6, -1), V(0.45, -0.6, -1)],
  };
}

export function standingPose({ hands = 'side', lean = 0.04, spread = 0.12 } = {}) {
  const hip = V(0, 0.93, 0);
  const hp =
    hands === 'behind'
      ? [V(-0.06, 0.92, -0.17), V(0.06, 0.92, -0.17)]
      : hands === 'front'
        ? [V(-0.06, 0.88, 0.16), V(0.06, 0.88, 0.16)]
        : [V(-0.24, 0.72, 0.02), V(0.24, 0.72, 0.02)];
  return {
    hip,
    lean,
    feet: [V(-spread, 0.085, 0.02), V(spread, 0.085, 0.02)],
    hands: hp,
    kneePole: V(0, 0, 1),
    elbowPoles: hands === 'behind' ? [V(-0.6, 0, -1), V(0.6, 0, -1)] : [V(-0.4, 0, -1), V(0.4, 0, -1)],
  };
}

// ball kid on one knee, ready to sprint, hands resting on the front knee
export function kneelPose() {
  return {
    hip: V(0, 0.52, -0.02),
    lean: 0.42,
    feet: [V(-0.11, 0.06, -0.4), V(0.12, 0.085, 0.42)],
    toes: [V(0, -0.15, -1).normalize(), V(0, 0, 1)],
    hands: [V(-0.02, 0.5, 0.36), V(0.13, 0.56, 0.43)],
    kneePole: V(0, -0.35, 1),
    elbowPoles: [V(-0.6, -1, -0.2), V(0.6, -1, -0.2)],
  };
}

// walking up/down an aisle (one foot on the next step)
export function walkingPose(step = 0.22) {
  return {
    hip: V(0, 0.93 + step * 0.5, 0),
    lean: 0.08,
    feet: [V(-0.1, 0.085, -0.18), V(0.1, 0.085 + step, 0.24)],
    hands: [V(-0.22, 0.74 + step * 0.5, 0.12), V(0.22, 0.74 + step * 0.5, -0.1)],
    kneePole: V(0, 0, 1),
    elbowPoles: [V(-0.4, 0, -1), V(0.4, 0, -1)],
  };
}

// Posed low-poly people for the static venue mesh: the chair umpire, line
// judges, ball kids, photographers, camera operators, an official and a few
// spectators walking the aisles. Each figure is ~130 triangles of boxes
// (tapered torso, 2-bone limbs solved by a tiny IK from hand/foot targets)
// merged into the venue's single draw call; they don't animate, the people
// that do (the crowd) are instanced.
import * as THREE from 'three';
import { unitBox } from './builder.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _m = new THREE.Matrix4();
const _basis = new THREE.Matrix4();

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

// Tapered torso: unit-high box, bottom half-width bw, top half-width tw,
// depth dd. Built once per (bw, tw) pair.
const _torsos = {};
function torsoGeo(bw, tw, dd) {
  const key = `${bw},${tw},${dd}`;
  if (_torsos[key]) return _torsos[key];
  const g = unitBox([3]).clone();
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const top = p.getY(i) > 0;
    p.setX(i, p.getX(i) * 2 * (top ? tw : bw));
    p.setZ(i, p.getZ(i) * dd * (top ? 0.9 : 1));
    p.setY(i, top ? 1 : 0);
  }
  g.computeVertexNormals();
  g.computeBoundingSphere();
  _torsos[key] = g;
  return g;
}
// smooth-shaded (normals from the centre): a round head, not a faceted one
const headGeo = (() => {
  const g = new THREE.IcosahedronGeometry(1, 0);
  g.attributes.normal.copy(g.attributes.position);
  g.computeBoundingSphere();
  return g;
})();
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// default palette pieces
export const KIT = {
  official: { shirt: 0x1c2740, legs: 0x2a2d33, shoes: 0x16181b },
  ballkid: { shirt: 0x1f6f86, legs: 0x1b2438, shoes: 0xeeeeea, hat: 0xf2f2ee },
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
  const opt = f.sun != null ? { sun: f.sun } : {};
  // segment box from p to q (world), cross-section w × d
  const seg = (p, q, w, d, color, skip = [2, 3]) => {
    const dir = q.clone().sub(p);
    const len = dir.length();
    if (len < 1e-4) return;
    const y = dir.divideScalar(len);
    const x = sideW.clone().sub(y.clone().multiplyScalar(sideW.dot(y)));
    if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
    x.normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    _basis.makeBasis(x.multiplyScalar(w * s), y.multiplyScalar(len), z.multiplyScalar(d * s));
    _basis.setPosition(p.clone().add(q).multiplyScalar(0.5));
    b.addGeometry(unitBox(skip), _basis, color, opt);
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

  // torso (tapered, leaning about the hip)
  {
    const g = torsoGeo(0.16, 0.2, 0.22);
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), up);
    const yawQ = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), f.yaw || 0);
    _m.compose(toWorld(hip.clone().add(V(0, -0.04, 0))), yawQ.multiply(q), V(s, torsoLen * s + 0.03, s));
    b.addGeometry(g, _m, c.shirt, opt);
  }
  // pelvis / shorts block
  seg(toWorld(hip.clone().add(V(0, 0.05, 0))), toWorld(hip.clone().add(V(0, -0.11, 0))), 0.33, 0.21, c.legs, [2]);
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
    const ho = f.look === false ? opt : { ...opt, move: () => [hc.x, hc.y, hc.z, -2 - (wrapAngle(headYaw) + Math.PI)] };
    b.addFaceColored(headGeo, _m, (p) => {
      const crown = p.y > 0.55 || (p.y > 0.2 && p.z < 0.1);
      if (crown) return hat != null ? hat : c.hair;
      return p.z < -0.42 ? c.hair : c.skin;
    }, ho);
    if (hat != null && f.brim !== false) {
      // cap brim, forward
      const brim = new THREE.Matrix4().compose(V(0, 0.32, 0.95), new THREE.Quaternion(), V(1.9, 0.08, 1.2));
      b.addGeometry(unitBox([0, 1]), _m.clone().multiply(brim), hat, ho);
    }
  }
  // neck
  seg(toWorld(neck.clone().add(V(0, -0.03, 0))), toWorld(headC.clone().add(V(0, -0.07, 0))), 0.08, 0.08, c.skin);
  // arms
  for (let i = 0; i < 2; i++) {
    const sh = i ? shoulderR : shoulderL;
    const [elbow, wrist] = ik(sh, hands[i], 0.29, 0.27, elbowPoles[i]);
    const sw = toWorld(sh);
    const ew = toWorld(elbow);
    const ww = toWorld(wrist);
    seg(sw, ew, 0.095, 0.1, c.shirt);
    seg(ew, ww, 0.075, 0.08, f.longSleeves ? c.shirt : c.skin);
    // hand
    const hdir = wrist.clone().sub(elbow).normalize();
    seg(ww, toWorld(wrist.clone().addScaledVector(hdir, 0.09)), 0.07, 0.035, c.skin, []);
  }
  // legs
  for (let i = 0; i < 2; i++) {
    const hp = i ? hipR : hipL;
    const [knee, ankle] = ik(hp, feet[i], 0.44, 0.43, kneePole);
    seg(toWorld(hp), toWorld(knee), 0.135, 0.15, c.legs);
    seg(toWorld(knee), toWorld(ankle), 0.105, 0.11, f.bareShins ? c.skin : c.legs);
    // shoe: from ankle forward along the figure's facing (or f.toe)
    const toe = (f.toes && f.toes[i]) || V(0, 0, 1);
    const a = ankle.clone().add(V(0, -0.045, 0)).addScaledVector(toe, -0.05);
    seg(toWorld(a), toWorld(a.clone().addScaledVector(toe, 0.25)), 0.1, 0.085, c.shoes, []);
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

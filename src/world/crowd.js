// The crowd: one InstancedMesh of ~60-triangle seated spectators. Shirt
// colour comes from instanceColor; skin, hair/hat and trouser colours from
// extra per-instance attributes picked per vertex by a "part" attribute.
// All motion is in the vertex shader (idle sway, cheering bob, arms up), so
// update() only writes two uniforms per frame.
import * as THREE from 'three';
import { makeRng } from './textures.js';

const SHIRTS = [
  0xf2f2ee, 0xf2f2ee, 0xe8e4da, 0xdad6cc, 0x1e2a44, 0x2b3f66, 0x6f93c7, 0x9fc0e0, 0x222222, 0x3a3a3a,
  0x7b7f86, 0xb43a32, 0xd8604c, 0xe9c14a, 0xf0d77c, 0x2f6b4f, 0x8bb88a, 0xd99ab0, 0xb7a58a, 0x553b6e,
  0xe07b2f, 0x4a90a4,
];
const SKINS = [0xf1c9a5, 0xe6b48f, 0xd9a27a, 0xc68b63, 0xa86e4a, 0x8a5636, 0x6b3f26, 0xf3d4b8];
const HAIR = [0x1c1511, 0x2e2018, 0x4a3221, 0x6b4a2e, 0x8f6a42, 0xb89464, 0x9a9690, 0xd9d3c7];
const HATS = [0xf4f4f0, 0xe8dcc0, 0x1e2a44, 0xc23a30, 0x2f6b4f, 0xd8c79a];
const LEGS = [0x23262c, 0x2c3a55, 0x4a5060, 0xb9ab8c, 0xd6d0c2, 0x3a3530, 0x5d6b7c, 0xf0eee8];

// Build the person geometry. Origin: on the step floor at the seat's front
// edge; the person faces +z, hips at seat height 0.45 m.
function personGeometry() {
  const pos = [];
  const nor = [];
  const part = [];
  const arm = [];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  // add a geometry, optionally skipping BoxGeometry face groups
  // (order +x, -x, +y, -y, +z, -z)
  function add(geo, matrix, partFn, armSign = 0, skip = []) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.attributes.position;
    const no = g.attributes.normal;
    nm.getNormalMatrix(matrix);
    const groups = geo.groups && geo.groups.length ? geo.groups : [{ start: 0, count: p.count }];
    for (let gi = 0; gi < groups.length; gi++) {
      if (skip.includes(gi)) continue;
      const { start, count } = groups[gi];
      for (let i = start; i < start + count; i += 3) {
        // per-face part so colour borders are crisp
        const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
        const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
        const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;
        const pt = typeof partFn === 'function' ? partFn(cx, cy, cz) : partFn;
        for (let k = 0; k < 3; k++) {
          v.fromBufferAttribute(p, i + k).applyMatrix4(matrix);
          n.fromBufferAttribute(no, i + k).applyMatrix3(nm).normalize();
          pos.push(v.x, v.y, v.z);
          nor.push(n.x, n.y, n.z);
          part.push(pt);
          arm.push(armSign);
        }
      }
    }
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const t = new THREE.Vector3();
  // torso: tapered box (wider at the shoulders), no bottom face
  const torso = new THREE.BoxGeometry(1, 1, 1);
  const tp = torso.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const top = tp.getY(i) > 0;
    tp.setX(i, tp.getX(i) * (top ? 0.4 : 0.31));
    tp.setY(i, top ? 1.0 : 0.47);
    tp.setZ(i, tp.getZ(i) * (top ? 0.2 : 0.23) + (top ? -0.23 : -0.2));
  }
  torso.computeVertexNormals();
  add(torso, m.identity(), 0, 0, [3]);
  // head: low icosahedron; top and back faces are hair (or a hat)
  const head = new THREE.IcosahedronGeometry(0.105, 0);
  m.compose(t.set(0, 1.13, -0.2), q.identity(), s.set(0.95, 1.08, 1));
  add(head, m, (x, y, z) => (y > 0.025 || z < -0.045 ? 2 : 1));
  // arms: hang from the shoulders to the lap (no end caps)
  const box = new THREE.BoxGeometry(1, 1, 1);
  for (const sgn of [-1, 1]) {
    const a = new THREE.Vector3(sgn * 0.215, 0.97, -0.21);
    const b = new THREE.Vector3(sgn * 0.19, 0.6, 0.03);
    const dir = b.clone().sub(a);
    q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    m.compose(a.clone().add(b).multiplyScalar(0.5), q, s.set(0.085, dir.length(), 0.09));
    add(box, m, 0, sgn, [2, 3]);
  }
  // thighs (both legs as one block) and shins
  m.compose(t.set(0, 0.52, 0.06), q.identity(), s.set(0.3, 0.13, 0.46));
  add(box, m, 3, 0, [3, 5]);
  m.compose(t.set(0, 0.26, 0.27), q.identity(), s.set(0.28, 0.48, 0.11));
  add(box, m, 3, 0, [2, 3, 5]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('cPart', new THREE.Float32BufferAttribute(part, 1));
  geo.setAttribute('cArm', new THREE.Float32BufferAttribute(arm, 1));
  return geo;
}

const crowdVertPars = /* glsl */ `
attribute float cPart;
attribute float cArm;
attribute vec3 iSkin;
attribute vec3 iHair;
attribute vec3 iLegs;
attribute vec2 iAnim;
uniform float uTime;
uniform float uCheer;
`;
const crowdVertMotion = /* glsl */ `
#include <begin_vertex>
{
  float ph = iAnim.x;
  float ch = uCheer * iAnim.y;
  if (abs(cArm) > 0.5) {
    vec3 piv = vec3(cArm * 0.215, 0.97, -0.21);
    vec3 r = transformed - piv;
    float wave = sin(uTime * 9.0 + ph * 3.0);
    float ang = -ch * (2.55 + 0.35 * wave);
    float c = cos(ang);
    float s = sin(ang);
    r = vec3(r.x, r.y * c - r.z * s, r.y * s + r.z * c);
    r.x += cArm * ch * 0.35 * max(r.y, 0.0);
    transformed = piv + r;
  }
  float above = max(transformed.y - 0.45, 0.0);
  transformed.x += 0.02 * sin(uTime * 0.7 + ph * 1.3) * above;
  transformed.z += 0.012 * sin(uTime * 0.53 + ph) * above;
  float lift = ch * (0.08 + 0.07 * abs(sin(uTime * 7.0 + ph * 2.0)));
  transformed.y += step(0.42, transformed.y) * lift;
}
`;
const crowdVertColor = /* glsl */ `
#include <color_vertex>
vColor.rgb = cPart < 0.5 ? vColor.rgb : (cPart < 1.5 ? iSkin : (cPart < 2.5 ? iHair : iLegs));
`;

// seats: [{x, y, z, yaw, row, centre, long}], extras: [{x,y,z,yaw, shirt, legs, excite}]
export function createCrowd(seats, { quality = 'high', extras = [], seed = 4242 } = {}) {
  const rng = makeRng(seed);
  const fill = quality === 'low' ? 0.32 : 0.74;
  const chosen = [];
  for (const s of seats) {
    // fuller near the middle of each stand and in the lower rows
    const p = fill * (0.6 + 0.4 * s.centre) * (1 - 0.025 * s.row) * (s.long ? 1 : 0.92);
    if (rng() < p) chosen.push(s);
  }
  const count = chosen.length + extras.length;
  const geo = personGeometry();
  const skin = new Float32Array(count * 3);
  const hair = new Float32Array(count * 3);
  const legs = new Float32Array(count * 3);
  const anim = new Float32Array(count * 2);
  geo.setAttribute('iSkin', new THREE.InstancedBufferAttribute(skin, 3));
  geo.setAttribute('iHair', new THREE.InstancedBufferAttribute(hair, 3));
  geo.setAttribute('iLegs', new THREE.InstancedBufferAttribute(legs, 3));
  geo.setAttribute('iAnim', new THREE.InstancedBufferAttribute(anim, 2));

  const uniforms = { uTime: { value: 0 }, uCheer: { value: 0 } };
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + crowdVertPars)
      .replace('#include <begin_vertex>', crowdVertMotion)
      .replace('#include <color_vertex>', crowdVertColor);
  };
  mat.customProgramCacheKey = () => 'tennis-crowd-v1';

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
  const setRGB = (arr, i, hexv) => {
    c.set(hexv);
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  };
  const all = chosen.map((s) => ({ ...s, extra: false })).concat(extras.map((e) => ({ ...e, extra: true })));
  for (let i = 0; i < all.length; i++) {
    const s = all[i];
    const k = s.extra ? 1 : 0.9 + rng() * 0.2;
    q.setFromAxisAngle(up, s.yaw + (s.extra ? 0 : (rng() - 0.5) * 0.35));
    m.compose(pp.set(s.x, s.y, s.z), q, sc.set(k, k * (0.95 + rng() * 0.1), k));
    mesh.setMatrixAt(i, m);
    c.set(s.shirt != null ? s.shirt : pick(SHIRTS));
    // slight per-person brightness variation so identical colours don't band
    if (!s.extra) c.multiplyScalar(0.85 + rng() * 0.25);
    mesh.setColorAt(i, c);
    setRGB(skin, i, pick(SKINS));
    setRGB(hair, i, s.hair != null ? s.hair : rng() < 0.18 ? pick(HATS) : pick(HAIR));
    setRGB(legs, i, s.legs != null ? s.legs : pick(LEGS));
    anim[i * 2] = rng() * 6.283;
    anim[i * 2 + 1] = s.excite != null ? s.excite : rng() < 0.15 ? 0.15 : 0.5 + rng() * 0.5;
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

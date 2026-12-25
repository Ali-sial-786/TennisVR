// The venue's visual build, checked without a GPU: the people on court are
// smooth, closed, outward-facing geometry within their triangle budget (and
// lighter far away and on the light venue), and the roof's self-lit parts
// (bounce light under the canopy, the floodlights) stay up in the roof.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { MeshBuilder } from '../src/world/builder.js';
import { addFigure, limbGeo, torsoGeo, seatedPose, standingPose, kneelPose, FAR_LOD_M } from '../src/world/figures.js';
import { READ_EYE, STAND_TOP, ROOF } from '../src/world/layout.js';

installFakeDom();

const tris = (b) => b.idx.length / 3;

// every triangle wound so that its face normal agrees with its vertex
// normals (front faces outward under back-face culling), unit normals
function checkOutward(geo, name) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const ix = geo.index.array;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const vn = new THREE.Vector3();
  for (let i = 0; i < n.count; i++) assert.ok(Math.abs(vn.fromBufferAttribute(n, i).length() - 1) < 1e-5, `${name}: normal ${i} not unit`);
  for (let t = 0; t < ix.length; t += 3) {
    a.fromBufferAttribute(p, ix[t]);
    b.fromBufferAttribute(p, ix[t + 1]);
    c.fromBufferAttribute(p, ix[t + 2]);
    fn.subVectors(b, a).cross(c.clone().sub(a));
    if (fn.lengthSq() < 1e-14) continue;
    vn.set(0, 0, 0);
    for (let k = 0; k < 3; k++) vn.add(new THREE.Vector3().fromBufferAttribute(n, ix[t + k]));
    assert.ok(fn.dot(vn) > 0, `${name}: triangle ${t / 3} faces inward`);
  }
}

test('figures: limbs and torsos are outward-facing smooth geometry, capped when asked', () => {
  for (const sides of [4, 5, 6, 8]) {
    for (const taper of [1, 0.66]) {
      const open = limbGeo(sides, taper, false);
      const capped = limbGeo(sides, taper, true);
      checkOutward(open, `limb ${sides}/${taper}`);
      checkOutward(capped, `capped limb ${sides}/${taper}`);
      assert.equal(open.index.count / 3, 2 * sides);
      assert.equal(capped.index.count / 3, 2 * sides + 2 * (sides - 2));
    }
  }
  for (const sides of [6, 8]) checkOutward(torsoGeo(0.165, 0.205, 0.23, sides), `torso ${sides}`);
  // smooth: the side normals of a limb are shared around the ring (no
  // per-face normals), so the shading is round, not faceted
  const g = limbGeo(6, 1, false);
  const ns = new Set();
  for (let i = 0; i < g.attributes.normal.count; i++) ns.add(g.attributes.normal.getX(i).toFixed(4) + ',' + g.attributes.normal.getZ(i).toFixed(4));
  assert.equal(ns.size, 6, 'one normal per ring vertex direction');
});

test('figures: within budget near you, lighter far away and on the light venue', () => {
  const near = { x: 7.9, z: 6.4, yaw: -Math.PI / 2, ...seatedPose(0.485), colors: { hat: 0xffffff } };
  const count = (f, lod) => {
    const b = new MeshBuilder();
    if (lod) b.figureLod = lod;
    addFigure(b, f);
    return tris(b);
  };
  const high = count(near);
  const lowVenue = count(near, 'low');
  assert.ok(Math.hypot(near.x - READ_EYE.x, near.z - READ_EYE.z) < FAR_LOD_M);
  // 490 with 6-sided limbs; 526 with 8-sided ones near you (round 3); one smooth skin from the collar to the
  // cuff, a modelled head and hands with thumbs (polish pass 2, third round: people.js)
  assert.ok(high <= 1000, `near figure ${high} triangles`);
  assert.ok(lowVenue <= 300, `light-venue figure ${lowVenue} triangles`);
  assert.ok(lowVenue < high * 0.65);
  // the same person at the far end gets the light figure by itself
  const far = { ...near, z: -17.6 };
  assert.ok(Math.hypot(far.x - READ_EYE.x, far.z - READ_EYE.z) >= FAR_LOD_M);
  assert.ok(count(far) <= 450 && count(far) < high * 0.5, `far figure ${count(far)}`);
  // every pose builds finite geometry
  for (const pose of [standingPose(), standingPose({ hands: 'behind' }), kneelPose(), seatedPose(0.3)]) {
    const b = new MeshBuilder();
    addFigure(b, { x: 0, z: 14, yaw: 0, ...pose });
    assert.ok(b.pos.every(Number.isFinite) && b.nor.every(Number.isFinite));
  }
});

test('venue: the whole merged venue within its budget; only roof parts are self-lit', async () => {
  const { createStadium, BOUNCE, SERVICE_DOOR } = await import('../src/world/stadium.js');
  const { addNetHardware } = await import('../src/world/net.js');
  const counts = {};
  for (const quality of ['high', 'low']) {
    const b = new MeshBuilder();
    const st = createStadium({ quality, atlas: null });
    st.build(b, []);
    addNetHardware(b);
    counts[quality] = tris(b);
    // aSun > 1 is emission (createVenueMaterial): under-roof bounce and the
    // floodlights, all of it up in the roof, never on court or in the stands
    let lit = 0;
    for (let i = 0; i < b.sun.length; i++) {
      if (b.sun[i] <= 1) continue;
      lit++;
      if (b.pos[i * 3] > 8.8 && Math.abs(b.pos[i * 3 + 2] - SERVICE_DOOR.z) < 0.8) continue; // (the green lamp over the wall's service door)
      assert.ok(b.pos[i * 3 + 1] > STAND_TOP + 1, `self-lit vertex at y ${b.pos[i * 3 + 1].toFixed(2)}`);
      assert.ok(b.sun[i] <= Math.max(...Object.values(BOUNCE)) + 1e-9);
    }
    assert.ok(lit > 0, 'the roof has its bounce light and floodlights');
  }
  // the merged venue (stands, roof, furniture, people): 20.1k triangles on
  // both tiers before the smooth people and the roof structure, 27.6k /
  // 24.1k after; 30.9k / 24.8k with the shaped furniture (furniture.js,
  // venueGrade.test.js); 32.3k / 24.8k with 8-sided limbs on the people
  // near you, ball kids' socks and round camera lenses (round 3). The crowd
  // is instanced separately (venueUi.test.js, venueCrowd.test.js).
  // (closing pass) +6.1k on high: the 17 rigged officials' 320-triangle heads and 80-triangle hands
  // (figures.js; the crowd's near rows count in venueCrowd.test.js: both within the pass's +60k)
  // (polish pass 2) +0.6k on high: the concourse behind the top rows (a parapet, columns, a rail); then +3.4k: its
  // glazed levels, single seat fronts, the skyline's towers (out of the sky shader), the racket bags
  // (third round) +3.9k: the officials' and the photographers' smooth figures; the crowd's nearest rows pay for it
  // (NEAR_DIST 8.0: -9k, venueCrowd.test.js), so the venue and its crowd together are lighter than before
  // (third audit) +8.9k: the net kids, the umpire and the nearest judges with faces, collars, fingers and rounded
  // sleeves (f.close), the far ones with level caps and round shoulders
  assert.ok(counts.high <= 52500, `high ${counts.high}`);
  assert.ok(counts.low <= 25000, `low ${counts.low}`);
  assert.ok(counts.low < counts.high);
  assert.ok(ROOF.inner > 0);
});

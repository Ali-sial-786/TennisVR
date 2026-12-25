// Perf pass 6: what a view does not need is not drawn (src/world/zones.js, src/app/farDetail.js), the crowd's
// levels (src/world/crowd.js), and what they are worth to a session a fixed cost holds up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { ViewZones } from '../src/world/zones.js';
import { MeshBuilder, splitOff, setTail } from '../src/world/builder.js';
import { createCrowd, crowdZone, playDist, CROWD_TRIS, END_DIST } from '../src/world/crowd.js';
import { createStadium } from '../src/world/stadium.js';
import { PlayerBody } from '../src/character/playerBody.js';
import { addFarDetail, pickDetail, coarseIndex, FAR_DETAIL } from '../src/app/farDetail.js';

installFakeDom();
const seats = [];
createStadium({ quality: 'high', atlas: null }).build(new MeshBuilder(), seats);
const crowd = createCrowd(seats, { quality: 'high' });
const zones = new ViewZones();
const scene = new THREE.Scene();
for (const m of crowd.meshes) scene.add(m);
for (const [m, box] of crowd.zones) zones.add(m, box);
scene.updateMatrixWorld(true);

function look(x, y, z, yaw, pitch = -8, fov = 96) {
  const c = new THREE.PerspectiveCamera(fov, 1.05, 0.05, 400);
  c.position.set(x, y, z);
  c.rotation.set((pitch * Math.PI) / 180, (yaw * Math.PI) / 180, 0, 'YXZ');
  c.updateMatrixWorld(true);
  return c;
}
const frustumOf = (c) => new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
const tri = (m) => m.geometry.attributes.position.count / 3;
const inView = (c) => {
  zones.cull(c);
  const f = frustumOf(c);
  return crowd.meshes.filter((m) => m.visible && f.intersectsObject(m));
};

test('zones: nobody in view is ever left out, wherever you stand and look; what is behind you is', () => {
  const m4 = new THREE.Matrix4();
  const p = new THREE.Vector3();
  let culled = 0;
  for (const level of [0, 1, 2, 3]) {
    crowd.setDetail(level);
    for (const [x, z] of [[0, 12.5], [-6, 9], [5, 15], [0, 2], [7, -3]])
      for (let yaw = -180; yaw < 180; yaw += 30)
        for (const pitch of [-40, 0, 35]) {
          const c = look(x, 1.7, z, yaw, pitch);
          const f = frustumOf(c);
          const shown = new Set(inView(c));
          for (const m of crowd.meshes) {
            if (!m.visible || shown.has(m)) continue;
            culled++;
            for (let i = 0; i < m.count; i++) {
              m.getMatrixAt(i, m4);
              // (sitting, on their feet, their arms up)
              for (const y of [0.3, 1.2, 1.9, 2.3]) assert.ok(!f.containsPoint(p.set(0, y, 0).applyMatrix4(m4)), `${m.name} seen from ${x}, ${z} at ${yaw}`);
            }
          }
        }
  }
  crowd.setDetail(0);
  assert.ok(culled > 300, `${culled}`);
  const ahead = inView(look(0, 1.7, 12.5, 0)).map((m) => m.name);
  assert.ok(!ahead.includes('crowd-behind') && !ahead.includes('crowd-near-behind') && ahead.includes('crowd-end'), ahead.join());
});

test('zones: straight back from the baseline the side stands are not drawn, at any level (blind audit 11)', () => {
  for (const level of [0, 1, 2]) {
    crowd.setDetail(level);
    for (const [x, z] of [[0, 12.5], [0.6, 12.6], [-3, 13.5], [3, 13.5]]) {
      const back = inView(look(x, 1.7, z, 180)).map((m) => m.name);
      assert.ok(back.some((n) => /behind/.test(n)), `level ${level}: ${back}`);
      assert.ok(back.every((n) => /behind/.test(n)), `level ${level} from ${x}, ${z}: ${back}`);
    }
  }
  crowd.setDetail(0);
  // (one set of seats for every surface: createStadium takes none)
  for (const yaw of [-30, 30]) {
    const names = inView(look(0.6, 1.7, 12.6, yaw)).map((m) => m.name);
    assert.ok(!names.some((n) => /behind/.test(n)), `at ${yaw}: ${names}`);
  }
});

test('zones: three\'s own culling carries the answer, so a warm-up draw (frustumCulled off) draws all of it', () => {
  const m = crowd.meshes.find((x) => x.name === 'crowd-behind');
  zones.cull(look(0, 1.7, 12.5, 0));
  assert.equal(m.boundingSphere.radius, -Infinity);
  assert.ok(m.visible && m.frustumCulled, 'visible stays the light path\'s');
  zones.cull(look(0, 1.7, 12.5, 180));
  assert.equal(m.boundingSphere.radius, Infinity);
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /scene\.onBeforeRender = \(r, s, cam\) => \{\s*world\.cull\(cam\);\s*if \(presenter\) pickDetail\(presenter\.farBody\.mesh, cam\);/);
  assert.match(main, /function primeBuffers\(\)[\s\S]{0,250}o\.frustumCulled = false;/);
});

test('the crowd\'s levels: everyone in exactly one draw at each; the far end lite from the start; fewer triangles, never more draws', () => {
  const box = (level) => {
    crowd.setDetail(level);
    const on = crowd.meshes.filter((m) => m.visible);
    assert.equal(on.reduce((n, m) => n + m.count, 0), crowd.count, `level ${level}`);
    const seen = inView(look(0, 1.7, 12.5, 0));
    return { tris: seen.reduce((n, m) => n + m.count * tri(m), 0), draws: seen.length, on };
  };
  const [a, b, c] = [0, 1, 2].map(box);
  crowd.setDetail(0);
  assert.equal(tri(a.on.find((m) => m.name === 'crowd-end')), CROWD_TRIS.end);
  assert.equal(tri(c.on.find((m) => m.name === 'crowd-light')), CROWD_TRIS.side);
  // (before: 904 at 76 and 70 at 588, whichever way you looked)
  const before = 904 * 76 + 70 * 576; // (the near figure as it was then: NEAR_TRIS is smaller now)
  assert.ok(a.tris < 0.7 * before && b.tris < 0.45 * before && c.tris <= b.tris + 5000, `${a.tris}, ${b.tris}, ${c.tris} of ${before}`);
  assert.ok(a.draws <= 4 && b.draws <= a.draws && c.draws <= 2, `${a.draws}, ${b.draws}, ${c.draws} draws`);
  for (const s of seats) if (crowdZone(s) === 'end') assert.ok(playDist(s.x, s.y + 1, s.z) >= END_DIST && s.z < 0);
  assert.ok(crowd.hidden.every((m) => !m.visible) && crowd.hidden.length === 4, 'the warm-up shows these');
});

test('the venue behind you: its own index over the same buffers, no triangle lost, nothing that moves, the top still written at the end', () => {
  const b = new MeshBuilder();
  createStadium({ quality: 'high', atlas: null }).build(b, []);
  const mesh = b.build(new THREE.MeshBasicMaterial(), null, 100);
  const n = mesh.geometry.userData.tail.i;
  const all = Array.from(mesh.geometry.index.array.subarray(0, n));
  const away = splitOff(mesh, (x, y, z) => z > 17);
  const g = mesh.geometry;
  assert.equal(g.drawRange.count + away.geometry.index.count, n);
  assert.ok(away.geometry.index.count / 3 > 5000, `${away.geometry.index.count / 3} triangles behind you`);
  const sum = (a, k = a.length) => a.slice(0, k).reduce((s, v) => s + v, 0);
  assert.equal(sum(Array.from(g.index.array), g.drawRange.count) + sum(Array.from(away.geometry.index.array)), sum(all));
  for (const name of ['position', 'aSun', 'aMove']) assert.equal(away.geometry.attributes[name], g.attributes[name]);
  const p = new THREE.Vector3();
  const mv = g.attributes.aMove;
  for (const i of away.geometry.index.array) {
    assert.ok(mv.getX(i) === 0 && mv.getY(i) === 0 && mv.getW(i) === 0);
    assert.ok(away.userData.box.containsPoint(p.fromBufferAttribute(g.attributes.position, i)));
  }
  const top = new MeshBuilder();
  top.box ? top.box(0, 5, -20, 1, 1, 1, 0xffffff) : top.quad(new THREE.Vector3(0, 5, 0), new THREE.Vector3(1, 5, 0), new THREE.Vector3(1, 6, 0), new THREE.Vector3(0, 6, 0), 0xffffff);
  const kept = g.drawRange.count;
  setTail(mesh, top);
  assert.equal(g.drawRange.count, kept + top.idx.length);
});

test('the far player: a coarse index over the same vertices, drawn from the other end only, no upload', () => {
  const body = new PlayerBody({ handed: 'right' });
  const mesh = addFarDetail(body.mesh);
  const g = mesh.geometry;
  const d = g.userData.detail;
  assert.ok(d.far < 0.7 * d.full && d.far > 3000, `${d.far / 3} of ${d.full / 3} triangles`);
  assert.equal(g.index.count, d.full + d.far);
  assert.deepEqual([g.drawRange.start, g.drawRange.count], [0, d.full]);
  // every corner moved by less than a cell's diagonal: under 2 pixels at 24 m
  const P = g.attributes.position;
  const back = coarseIndex({ attributes: g.attributes, index: { array: g.index.array.subarray(0, d.full) } }, FAR_DETAIL.cell);
  assert.equal(back.length, d.far);
  const used = new Set(back);
  assert.ok(used.size < 0.75 * P.count, `${used.size} of ${P.count} vertices`);
  const box = (list) => {
    const b = new THREE.Box3();
    for (const i of list) b.expandByPoint(new THREE.Vector3().fromBufferAttribute(P, i));
    return b;
  };
  const [a, c] = [box(g.index.array.subarray(0, d.full)), box(back)];
  assert.ok(a.min.distanceTo(c.min) < FAR_DETAIL.cell * 1.8 && a.max.distanceTo(c.max) < FAR_DETAIL.cell * 1.8, 'the same outline');
  mesh.matrixWorld.makeTranslation(0, 0, -12);
  const v = g.index.version;
  const start = (cam) => (pickDetail(mesh, cam), g.drawRange.start);
  assert.equal(start(look(0, 1.7, 12, 0)), d.full, 'from your baseline');
  assert.equal(start(look(0, 1.7, 1, 0)), 0, 'at the net');
  assert.equal(start(look(0, 8.7, 23.3, 0, -15, 34)), 0, 'the broadcast\'s long lens');
  start(look(0, 1.7, 12, 0));
  assert.equal(start(look(0, 1.7, FAR_DETAIL.from - 12 - 0.7, 0)), d.full, 'no flicker at the edge');
  assert.equal(g.index.version, v);
  body.dispose();
  const src = fs.readFileSync(new URL('../src/game/presenter.js', import.meta.url), 'utf8');
  assert.equal((src.match(/addFarDetail\(/g) || []).length, 2, 'both ways a far body is made');
});

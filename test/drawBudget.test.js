// The draw budget over every heading (perf pass 7): 44 for both eyes. The emulator's player looks at the net, so
// for a whole pass nobody saw that the same moment cost 48 with the head turned on clay. Here the real scene
// is built, everything that can show at the same moment of play is shown, and what three.js would draw is counted as
// WebGLRenderer decides it: visible, and in the view of either eye (zones.js, then the bounding spheres). The triangles too.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';

installFakeDom();
const { createWorld } = await import('../src/world/world.js');
const { Presenter } = await import('../src/game/presenter.js');
const { createHandMesh } = await import('../src/player/hands.js');
const { Vignette, FadeScreen } = await import('../src/player/comfort.js');

const LIMIT = 44; // both eyes
const TRIANGLES = 340000; // both eyes
const PLAY = 310000; // ... with your back not against the stand (z 17 and more)
const rad = Math.PI / 180;
// A headset's eyes: 54 degrees outward, 40 inward, 44 up, 54 down.
function eye(left, right) {
  const c = new THREE.PerspectiveCamera();
  const n = 0.05;
  c.projectionMatrix.makePerspective(-Math.tan(left * rad) * n, Math.tan(right * rad) * n, Math.tan(44 * rad) * n, -Math.tan(54 * rad) * n, n, 400);
  c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
  return c;
}
const eyes = [eye(54, 40), eye(40, 54)];
const xr = new THREE.ArrayCamera(eyes);
function look(x, z, yaw, pitch) {
  for (const [i, c] of eyes.entries()) {
    c.position.set(x + (i ? 0.032 : -0.032) * Math.cos(yaw * rad), 1.7, z - (i ? 0.032 : -0.032) * Math.sin(yaw * rad));
    c.rotation.set(pitch * rad, yaw * rad, 0, 'YXZ');
    c.updateMatrixWorld(true);
  }
}
const frusta = [new THREE.Frustum(), new THREE.Frustum()];
const _m = new THREE.Matrix4();
let tris = 0; // of the last count, one eye
const parts = [];
function drawn(scene, world) {
  world.cull(xr);
  for (const [i, c] of eyes.entries()) frusta[i].setFromProjectionMatrix(_m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
  const list = [];
  tris = 0;
  parts.length = 0;
  scene.traverseVisible((o) => {
    if (!o.isMesh || (o.frustumCulled && !frusta.some((f) => f.intersectsObject(o)))) return;
    for (let k = Array.isArray(o.material) ? o.geometry.groups.length : 1; k > 0; k--) list.push(o.name || o.parent.name || o.type);
    const g = o.geometry;
    const n = (Math.min(g.drawRange.start + g.drawRange.count, (g.index || g.attributes.position).count) - g.drawRange.start) / 3;
    const t = n * (o.isInstancedMesh ? o.count : (g.instanceCount ?? 1));
    parts.push([o.name || o.parent.name || o.type, t]);
    tris += t;
  });
  return list;
}

// What shows in play besides the world, all at the same moment: more than a rally ever has (a caption waits while the
// ball comes to you), with a blink begun over a vignette.
function session(surface, time, quality) {
  const scene = new THREE.Scene();
  const world = createWorld(scene, { surface, quality, time });
  const p = new Presenter({ scene, world, audio: null, settings: { hand: 'right', assist: 'easy' } });
  p.ballView.joinShadows(p.shadows); // (as main.js)
  p.ballView.joinFx(p.impactFx);
  p.hitFlash.joinFx(p.impactFx);
  const head = new THREE.Group();
  scene.add(head);
  const v = new Vignette(null);
  const fade = new FadeScreen(null);
  fade.joinVignette(v); // (as main.js)
  head.add(v.mesh, fade.mesh);
  v.strength = 0.8;
  fade.blink(0.1);
  fade.update(0.05);
  assert.ok(fade.opacity > 0.3 && fade.opacity < 0.7);
  for (const h of [createHandMesh('left'), createHandMesh('right', { pose: 'grip' })]) scene.add(h);
  const ball = new THREE.Vector3(0.3, 1.2, 9);
  for (let i = 0; i < 6; i++) p.ballView.update((ball.z -= 0.4, ball), null, 1 / 72, true);
  p.farBody.group.visible = true;
  p.nearBody.group.visible = false;
  p.farBody.shadow.visible = false; // (drawn with p.shadows: presenter.js _drawShadows)
  p.racket.visible = true;
  for (const [m, on] of [[p.shadows.mesh, true], [p.impactFx.mesh, true]]) m.visible = on;
  world.addBounceMark(ball, 20, new THREE.Vector3(0, 0, 1));
  p.callout.show('OUT', { color: '#fff' });
  p.callout.object3D.visible = true;
  scene.updateMatrixWorld(true);
  return { scene, world };
}

for (const [surface, time, quality] of [['clay', 'night', 'high'], ['clay', 'day', 'high'], ['grass', 'golden', 'high'], ['hard', 'night', 'high'], ['clay', 'night', 'low']]) {
  test(`draws: at most ${LIMIT} for both eyes wherever you stand and look, with a caption up: ${surface}, ${time}, the ${quality === 'low' ? 'light' : 'full'} venue`, () => {
    const { scene, world } = session(surface, time, quality);
    for (const level of surface === 'clay' && time === 'night' && quality === 'high' ? [0, 1, 2, 3, 4] : [0]) {
      world.setDetail(level);
      let worst = { n: 0 };
      let most = { n: 0 };
      let play = { n: 0 };
      const all = new Set();
      for (const [x, z] of [[0, 12.5], [-4, 13], [4, 12], [0, 15.5], [5, 16], [0.5, 16], [0.8, 17.9], [-5, 17.9], [0, 6], [-3, 3]])
        for (let yaw = -180; yaw < 180; yaw += 15)
          for (const pitch of [-60, -25, -5, 20, 35]) {
            look(x, z, yaw, pitch);
            const list = drawn(scene, world);
            for (const n of list) all.add(n);
            const at = { n: tris, at: `x ${x} z ${z} yaw ${yaw} pitch ${pitch}`, parts: parts.map((p) => p.join(' ')).join(', ') };
            if (tris > most.n) most = at;
            if (tris > play.n && z <= 16) play = at;
            if (list.length > worst.n) worst = { n: list.length, at: `x ${x} z ${z} yaw ${yaw} pitch ${pitch}`, list };
          }
      if (process.env.SHOW) console.log(surface, time, quality, level, 2 * worst.n, worst.at, '|', 2 * most.n, most.at, '|', 2 * play.n, play.at, '|', most.parts);
      assert.ok(2 * worst.n <= LIMIT, `light ${level}: ${2 * worst.n} at ${worst.at}: ${worst.list.join(', ')}`);
      assert.ok(2 * most.n <= TRIANGLES, `light ${level}: ${2 * most.n} triangles at ${most.at}: ${most.parts}`);
      assert.ok(2 * play.n <= PLAY, `light ${level}: ${2 * play.n} triangles in play at ${play.at}: ${play.parts}`);
      // the count is of the real thing: the moving parts of a rally are in it
      for (const n of ['ball', 'racket-parts', 'playerBody', 'shadows', ...(level > 3 ? [] : ['marks']), 'impact-fx', 'hand-left-off', 'hand-right-racket', 'comfort-fade', level || quality === 'low' ? 'court-light' : 'court', 'windscreens', 'venue', 'sky']) assert.ok(all.has(n), `${n} was never drawn: ${[...all].join(', ')}`);
    }
  });
}

test('the light path: no level asks for more draws or triangles than the one before it, looking at the net', () => {
  const { scene, world } = session('hard', 'day', 'high');
  for (const [x, z, yaw] of [[0, 12.5, 0], [0, 12.5, 25], [0, 12.5, -60], [0.8, 16, 0], [0, 4, 0]]) {
    look(x, z, yaw, -5);
    const at = [0, 1, 2, 3, 4].map((level) => {
      world.setDetail(level);
      return { draws: drawn(scene, world).length, tris };
    });
    // (1 %: a run of sectors may begin a few people earlier)
    for (let i = 1; i < 5; i++) assert.ok(at[i].draws <= at[i - 1].draws && at[i].tris <= 1.01 * at[i - 1].tris, `x ${x} z ${z} yaw ${yaw}: ${JSON.stringify(at)}`);
    if (z > 11 && Math.abs(yaw) < 30) assert.ok(at[4].draws <= at[0].draws - 5, JSON.stringify(at)); // (perf pass 8: a quarter of the draws of a rally)
    if (z > 11) assert.ok(at[3].draws <= at[0].draws - 2 && at[3].tris < 0.8 * at[0].tris, JSON.stringify(at));
  }
});

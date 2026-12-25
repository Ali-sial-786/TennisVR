// Perf pass 7 (docs/dev/reports/perf.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COURT } from '../src/core/constants.js';
import { installFakeDom } from './helpers/fakeDom.js';

test('the ground: a cell\'s own two rectangles cover what every line of the court covers, at any footprint', async () => {
  const { groundGeometry } = await import('../src/world/court.js');
  const g = groundGeometry();
  const pos = g.attributes.position.array;
  const lo = g.attributes.aLineLo.array;
  const hi = g.attributes.aLineHi.array;
  const [nx, nz] = g.userData.cells;
  const W = -pos[0];
  const L = -pos[2];
  const { halfLength: hl, singlesHalf: sh, doublesHalf: dh, serviceLine: sl, lineWidth: lw, baselineWidth: bw, centreMark: cm } = COURT;
  const c1 = (v) => Math.max(0, Math.min(1, v));
  // all of the lines, as the pixel worked them out before
  const all = (x, z, w, h) => {
    const a = Math.abs(x) - w / 2;
    const b = Math.abs(z) - h / 2;
    const X = [dh, dh - lw, sh, sh - lw].map((e) => c1((e - a) / w));
    const Z = [hl, hl - bw, sl, sl - lw].map((e) => c1((e - b) / h));
    const xc = c1((Math.min(a + w, lw / 2) - Math.max(a, -lw / 2)) / w);
    const zm = c1((Math.min(b + h, hl) - Math.max(b, hl - bw - cm)) / h);
    return Math.max(Math.max(X[0] - X[1], X[2] - X[3]) * Z[0], X[0] * (Z[0] - Z[1]), X[2] * (Z[2] - Z[3]), xc * Math.max(Z[2], zm));
  };
  const own = (x, z, w, h) => {
    const i = Math.min(nx - 1, Math.floor(((x + W) / (2 * W)) * nx));
    const j = Math.min(nz - 1, Math.floor(((z + L) / (2 * L)) * nz));
    const v = ((j + 1) * (nx + 1) + i) * 4;
    if (lo[v] > 90 && lo[v + 3] > 90) return 0;
    const a = [Math.abs(x) - w / 2, Math.abs(z) - h / 2];
    const s = [w, h];
    const o = [0, 1, 2, 3].map((k) => c1((Math.min(a[k & 1] + s[k & 1], hi[v + k]) - Math.max(a[k & 1], lo[v + k])) / s[k & 1]));
    return Math.max(o[0] * o[1], o[2] * o[3]);
  };
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let on = 0;
  let worst = 0;
  for (let n = 0; n < 200000; n++) {
    const x = (rnd() * 2 - 1) * 6;
    const z = (rnd() * 2 - 1) * 12.6;
    // (a pixel's box: up to 12 cm across the view, 40 cm along it)
    const w = 0.004 + rnd() ** 2 * 0.12;
    const h = 0.004 + rnd() ** 2 * 0.4;
    const a = all(x, z, w, h);
    if (a > 0) on++;
    worst = Math.max(worst, Math.abs(a - own(x, z, w, h)));
  }
  assert.ok(on > 10000);
  assert.ok(worst < 1e-3, `${worst}`);
});

test('the ground\'s shade in its texels: the contact takes its share of the sun and all of the sky', async () => {
  const { bakeShade, CONTACT } = await import('../src/world/court.js');
  const px = bakeShade(new Uint8ClampedArray([255, 255, 255, 255, 200, 128, 100, 255]));
  assert.deepEqual([...px.slice(0, 4)], [255, 255, 255, 255]);
  const k = 1 + (100 / 255 - 1) * CONTACT.sun;
  assert.deepEqual([...px.slice(4, 7)], [Math.round(200 * k), Math.round((128 * 100) / 255), Math.round(255 * k)]);
});

// ---- the governor: a step on trial, and what a step gives inside a session

// A headset whose frame is made of draws (ms at the full scene), triangles, pixels, JS and what nothing here
// changes. What each light level leaves of them: the counts of the view ahead (docs/dev/reports/perf.md).
async function drive({ P = 5, V = 3, D = 1.5, C = 5, J = 0, minutes = 10 }) {
  const { PerfGovernor, XR_TIERS, XR_GOVERNOR, VIEW_SCALE } = await import('../src/app/perfGovernor.js');
  const g = new PerfGovernor({ tiers: XR_TIERS, tier: 1, ...XR_GOVERNOR, scales: VIEW_SCALE });
  let seed = 1;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const n = () => 1 + 0.08 * (rnd() + rnd() - 1);
  const T = 1000 / 72;
  const log = [];
  let t = 0;
  let back = 0;
  let tail = 0;
  let all = 0;
  let was = '';
  while (t < minutes * 60000) {
    const l = g.light;
    const js = l >= 2 ? C * 0.8 : C;
    const f = Math.max((P * g.scale ** 2 + V * [1, 0.9, 0.85, 0.63, 0.62][l]) * n(), (js + D * [1, 1, 0.94, 0.82, 0.74][l]) * n(), J * n());
    back += f - T;
    const late = back > 0;
    back = late ? Math.max(back - T, -T) : Math.max(back, -T / 2);
    if (late && back > 0) back = 0;
    t += late ? 2 * T : T;
    if (t > minutes * 60000 - 180000) {
      all++;
      if (late) tail++;
    }
    const stepped = g.feed(t, 72, false, js);
    const now = `${g.tier.id} L${g.light}${g.onTrial ? ' ?' : ''}`;
    if (now !== was) log.push({ s: t / 1000, now, stepped, stored: g.report().tier });
    was = now;
  }
  return { g, log, late: tail / all };
}

test('a steady mild overload made of draws: after a minute Performance on trial, kept because it ends it', async () => {
  const { g, log, late } = await drive({ D: 11 });
  const trial = log.find((e) => e.now.endsWith('?'));
  assert.ok(trial && trial.stepped && trial.s > 70 && trial.s < 160, JSON.stringify(log));
  assert.equal(trial.stored, 'balanced', 'a session killed on trial stores the tier before it');
  assert.equal(g.verdict, 'kept');
  assert.equal(g.report().tier, 'performance');
  assert.ok(g.report().stepped && g.light === 3 && late < 0.01, `${late}`);
});

test('one that nothing here helps: tried once, everything taken back, never again', async () => {
  const { g, log, late } = await drive({ J: 14.6, minutes: 20 });
  assert.equal(log.filter((e) => e.now.endsWith('?')).length, 1);
  assert.ok(log.length <= 6, JSON.stringify(log));
  assert.equal(g.verdict, 'back');
  assert.ok(g.tier.id === 'balanced' && !g.report().stepped && g.light === 2 && g.scale === 1, JSON.stringify(log));
  assert.ok(late > 0.05 && log[log.length - 1].s < 400, `${late} ${JSON.stringify(log)}`);
});

test('a step to Performance inside a session: the light venue\'s draws, never taken back above them, and its smaller eye buffer', async () => {
  const { PerfGovernor, XR_TIERS, XR_GOVERNOR, VIEW_SCALE, LIGHT } = await import('../src/app/perfGovernor.js');
  const { g, late } = await drive({ P: 19, V: 3 });
  assert.ok(g.tier.id === 'performance' && g.lightFloor === LIGHT.least && g.light === LIGHT.least && late < 0.01, `${late}`);
  assert.ok(Math.abs(g.tierScale - 1 / 1.1) < 1e-9 && g.scale <= 1 / 1.1);
  // a session that began there has its venue and buffer already
  const p = new PerfGovernor({ tiers: XR_TIERS, tier: 2, ...XR_GOVERNOR, scales: VIEW_SCALE });
  assert.ok(p.scale === 1 && p.light === LIGHT.off);
  // chosen by hand in a session, and changed back
  const h = new PerfGovernor({ tiers: XR_TIERS, tier: 1, ...XR_GOVERNOR, scales: VIEW_SCALE });
  h.setTier(2);
  assert.ok(h.light === LIGHT.least && h.scale < 0.92);
  h.setTier(1);
  assert.ok(h.light === LIGHT.off && h.scale === 1);
});

test('the light path\'s last level: everyone in the stands in one draw, the light venue\'s people round the court, one set at a time', async () => {
  installFakeDom();
  const THREE = await import('three');
  const { createCrowd, CROWD_TRIS } = await import('../src/world/crowd.js');
  const { createStadium } = await import('../src/world/stadium.js');
  const { MeshBuilder, splitOff, addLightPeople, setVenueLight, setTail, foldAway, showAway } = await import('../src/world/builder.js');
  const seats = [];
  const b = new MeshBuilder();
  const st = createStadium({ quality: 'high', atlas: null });
  st.build(b, seats, null);
  const rigs = JSON.stringify(st.rigs);
  const casters = st.casters.length;
  const light = st.lightPeople(b);
  assert.ok(JSON.stringify(st.rigs) === rigs && st.casters.length === casters, 'the officials\' rig and the baked shadows know one set');
  const mesh = b.build(new THREE.MeshBasicMaterial(), null, 21500);
  const g = mesh.geometry;
  const inside = (i, [from, end]) => i >= from && i < end;
  const away = splitOff(mesh, (x, y, z, i) => z > 17 && !inside(i, st.people) && !inside(i, light));
  addLightPeople(mesh, st.people, light);
  const behind = away.geometry.index.count;
  foldAway(mesh, away);
  showAway(mesh, false);
  const drawn = () => {
    const { start, count } = g.drawRange;
    const n = { full: 0, light: 0, rest: 0, top: 0 };
    for (let k = start; k < start + count; k++) {
      const i = g.index.array[k];
      n[inside(i, st.people) ? 'full' : inside(i, light) ? 'light' : i >= g.userData.tail.v ? 'top' : 'rest']++;
    }
    return n;
  };
  const top = (k) => {
    const c = new MeshBuilder();
    for (let i = 0; i < k; i++) c.quad(new THREE.Vector3(i, 5, 0), new THREE.Vector3(i + 1, 5, 0), new THREE.Vector3(i + 1, 6, 0), new THREE.Vector3(i, 6, 0), 0xffffff);
    setTail(mesh, c);
    return c.idx.length;
  };
  for (const k of [40, 3, 12]) {
    const n = top(k); // (a surface's top, at either level)
    const least = drawn();
    setVenueLight(mesh, !g.userData.light.on);
    const other = drawn();
    const [f, l] = g.userData.light.on ? [least, other] : [other, least];
    assert.ok(f.light === 0 && l.full === 0 && f.rest === l.rest && f.top === n && l.top === n, JSON.stringify([f, l]));
    // the stand behind you: a part of the same range, at both levels
    for (const was of [f, l]) {
      setVenueLight(mesh, was === l);
      showAway(mesh, true);
      const all = drawn();
      assert.deepEqual([all.full, all.light, all.top, all.rest], [was.full, was.light, was.top, was.rest + behind]);
      showAway(mesh, false);
      assert.deepEqual(drawn(), was);
    }
    assert.ok(l.light > 0 && l.light < 0.4 * f.full, `${l.light / 3} for ${f.full / 3} triangles`);
  }
  const crowd = createCrowd(seats, { quality: 'high' });
  crowd.setDetail(3);
  const on = crowd.meshes.filter((m) => m.visible);
  assert.ok(on.length === 1 && on[0].count === crowd.count && on[0].geometry.attributes.position.count / 3 === CROWD_TRIS.lite && !on[0].frustumCulled);
});

test('the venue\'s corners: no triangle lies across two kinds of self-lit part, or across the edge of the lit signage', async () => {
  installFakeDom();
  const { createStadium, createVenueMaterial } = await import('../src/world/stadium.js');
  const { MeshBuilder } = await import('../src/world/builder.js');
  const THREE = await import('three');
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: '' };
  createVenueMaterial(null).material.onBeforeCompile(sh);
  // the shader's own test of the atlas, as JS
  const sign = new Function('a', `return ${/float sign = (.*) \? 1\.0 : 0\.0;/.exec(sh.vertexShader)[1]};`);
  const kind = (s) => (s > 2.1 ? 3 : s > 2 ? 2 : s > 1 ? 1 : 0);
  let lit = 0;
  for (const surface of ['hard', 'clay', 'grass']) {
    const b = new MeshBuilder();
    const st = createStadium({ quality: 'high', atlas: null });
    st.build(b, [], surface);
    for (const f of ['scoreboardAnchor', 'sideBoardAnchor', 'speedBoardAnchor']) st[f](b);
    for (let t = 0; t < b.idx.length; t += 3) {
      const v = [b.idx[t], b.idx[t + 1], b.idx[t + 2]];
      assert.equal(new Set(v.map((i) => kind(Math.abs(b.sun[i])))).size, 1);
      const uv = v.map((i) => ({ x: b.uv[2 * i], y: b.uv[2 * i + 1] }));
      uv.push({ x: (uv[0].x + uv[1].x + uv[2].x) / 3, y: (uv[0].y + uv[1].y + uv[2].y) / 3 });
      const s = new Set(uv.map((q) => !!sign(q)));
      assert.equal(s.size, 1);
      if (s.has(true)) lit++;
    }
  }
  assert.ok(lit > 50, `${lit}`);
});

test('what does not move: the hidden is left out until it shows, and then all of it is right', async () => {
  const THREE = await import('three');
  const { still, restHidden } = await import('../src/app/stillObjects.js');
  const scene = new THREE.Scene();
  const body = new THREE.Group();
  const bone = new THREE.Bone();
  const mesh = new THREE.Object3D();
  bone.add(mesh);
  body.add(bone);
  scene.add(body);
  mesh.position.y = 0.5;
  still(scene, mesh);
  restHidden(body);
  scene.updateMatrixWorld();
  assert.equal(mesh.matrixWorld.elements[13], 0.5);
  body.visible = false;
  bone.position.set(1, 2, 3);
  body.position.x = 4;
  scene.updateMatrixWorld();
  assert.equal(mesh.matrixWorld.elements[13], 0.5, 'hidden: nothing done');
  body.visible = true;
  scene.updateMatrixWorld();
  assert.deepEqual([...mesh.matrixWorld.elements.slice(12, 15)], [5, 2.5, 3]);
});

test('the ball\'s shadow is a quad of the players\' shadow mesh: the place, the size and the strength of its own mesh; the streak not for one step', async () => {
  installFakeDom();
  const THREE = await import('three');
  const { BallView } = await import('../src/world/ballView.js');
  const { ShadowQuads, SHADOW_ATLAS, shadowAtlas } = await import('../src/world/playerShadow.js');
  const { buildShadow } = await import('../src/character/bodyMesh.js');
  const scene = new THREE.Scene();
  const alone = new BallView(scene);
  const v = new BallView(scene);
  const blob = buildShadow().material.map;
  const Q = new ShadowQuads(blob, 2);
  v.joinShadows(Q);
  const drawn = [];
  v.group.traverse((o) => drawn.push(o.name));
  assert.ok(!drawn.includes('ball-shadow'));
  const p = new THREE.Vector3(1, 1.2, 3);
  const w = new THREE.Vector3();
  for (const b of [alone, v]) b.update(p, null, 1 / 72, true);
  assert.equal(Q.mesh.visible, true);
  alone.shadow.updateMatrixWorld(true);
  const at = alone.shadow.geometry.attributes.position;
  for (let k = 0; k < 4; k++) {
    w.fromBufferAttribute(at, k).applyMatrix4(alone.shadow.matrixWorld);
    for (const [i, c] of [w.x, w.y, w.z].entries()) assert.ok(Math.abs(Q.pos[Q.ball * 12 + k * 3 + i] - c) < 1e-6, `corner ${k}`);
  }
  assert.ok(Math.abs(Q.alpha[Q.ball] - alone.shadow.material.opacity) < 1e-6);
  const A = shadowAtlas(blob).image;
  const [x0, y0] = SHADOW_ATLAS.ball;
  assert.ok(A.data[((y0 + 32) * A.width + x0 + 32) * 4 + 3] > 245 && A.data[(y0 * A.width + x0 + 32) * 4 + 3] < 8, 'dark in the middle, clear at the edge');
  v.update(null, null, 1 / 72, false);
  assert.equal(Q.mesh.visible, false, 'no ball, no shadow');
  // put into a hand 0.6 m away: no streak; in flight at 30 m/s: one
  v.update(p, null, 1 / 72, true);
  v.update(p, null, 1 / 72, true);
  p.y += 0.6;
  for (let i = 0; i < 4; i++) {
    v.update(p, null, 1 / 72, true);
    assert.equal(v.streak.visible, false);
  }
  for (let i = 0; i < 4; i++) {
    p.z -= 30 / 72;
    v.update(p, null, 1 / 72, true);
  }
  assert.equal(v.streak.visible, true);
});

test('zones in a session: each eye is asked, not the array camera\'s own projection; the people of one figure all round you are one draw, of those in view', async () => {
  const THREE = await import('three');
  const { ViewZones, ringOf } = await import('../src/world/zones.js');
  // a headset's eyes: 54 degrees outward, 40 inward; and three's array camera with the left eye's projection
  const t = (d) => Math.tan((d * Math.PI) / 180) * 0.05;
  const eye = (l, r, x) => {
    const c = new THREE.PerspectiveCamera();
    c.projectionMatrix.makePerspective(-t(l), t(r), t(44), -t(54), 0.05, 400);
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
    c.position.set(x, 1.7, 12.5);
    c.updateMatrixWorld(true);
    return c;
  };
  const xr = new THREE.ArrayCamera([eye(54, 40, -0.032), eye(40, 54, 0.032)]);
  xr.projectionMatrix.copy(xr.cameras[0].projectionMatrix);
  xr.projectionMatrixInverse.copy(xr.cameras[0].projectionMatrixInverse);
  xr.position.set(0, 1.7, 12.5);
  xr.updateMatrixWorld(true);
  const at = (deg) => new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(20 * Math.sin((deg * Math.PI) / 180), 2, 12.5 - 20 * Math.cos((deg * Math.PI) / 180)), new THREE.Vector3(1, 1, 1));
  const zones = new ViewZones();
  const mark = (deg) => zones.add(new THREE.Object3D(), at(deg));
  const [l, r, out] = [mark(-47), mark(47), mark(70)];
  const seen = (m) => m.boundingSphere.radius > 0;
  zones.cull(xr);
  assert.ok(seen(l) && seen(r) && !seen(out), 'one at the left eye\'s edge, one at the right eye\'s');
  zones.cull(xr.cameras[0]);
  assert.ok(seen(l) && !seen(r));

  // two meshes of one figure, 20 people each, in a circle round you; their `iId` says who is who
  const g = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshBasicMaterial();
  const people = (from) => {
    const h = g.clone();
    h.setAttribute('iId', new THREE.InstancedBufferAttribute(Float32Array.from({ length: 20 }, (_, i) => from + i), 1));
    const m = new THREE.InstancedMesh(h, material, 20);
    for (let i = 0; i < 20; i++) {
      const turn = ((from + i) * 9 * Math.PI) / 180;
      m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(15 * Math.sin(turn), 0, 12.5 + 15 * Math.cos(turn)));
      m.setColorAt(i, new THREE.Color(from + i, 0, 0));
    }
    return zones.add(m, new THREE.Box3(new THREE.Vector3(-20, 0, -10), new THREE.Vector3(20, 3, 30)));
  };
  const a = people(0);
  const b = people(20);
  const both = zones.ring(ringOf(a, b, { centre: [0, 12.5], sectors: 10 }));
  const drawn = () => {
    const ids = [];
    const { iId } = both.geometry.attributes;
    for (let i = 0; i < both.count; i++) {
      ids.push(iId.getX(i));
      const turn = (iId.getX(i) * 9 * Math.PI) / 180;
      const x = both.instanceMatrix.data.array[both.instanceMatrix.offset + i * both.instanceMatrix.data.stride + 12];
      assert.ok(Math.abs(x - 15 * Math.sin(turn)) < 1e-4, 'everyone in their own place');
      assert.equal(both.instanceColor.getX(i), iId.getX(i), 'and clothes');
    }
    return new Set(ids);
  };
  const turnTo = (yaw) => {
    for (const c of xr.cameras) {
      c.rotation.y = (yaw * Math.PI) / 180;
      c.updateMatrixWorld(true);
    }
    zones.cull(xr);
  };
  const buffer = both.instanceMatrix.data;
  for (let yaw = -180; yaw < 180; yaw += 15) {
    turnTo(yaw);
    assert.ok(seen(both) && !seen(a) && !seen(b));
    const ids = drawn();
    assert.equal(ids.size, both.count, 'nobody twice');
    assert.ok(both.count >= 12 && both.count <= 24, `${both.count} of 40 at ${yaw}`);
    for (let i = 0; i < 40; i++) {
      // from the net (id 20) counter-clockwise, as yaw
      const off = Math.abs(((((i * 9 - 180 - yaw) % 360) + 540) % 360) - 180);
      if (off < 53) assert.ok(ids.has(i), `${i} at yaw ${yaw}`);
    }
    assert.equal(both.instanceMatrix.data, buffer, 'one buffer: nothing is uploaded when you turn');
  }
  const { disposeObject3D } = await import('../src/app/dispose.js');
  assert.equal(disposeObject3D(both).geometries, 10, 'a start for each sector, all freed with the venue');
  a.visible = false;
  zones.cull(xr);
  assert.ok(!seen(both) && seen(b), 'another light level\'s mesh is nobody\'s other half');
});

test('the short light effects are one draw: the flash on the strings, the ball\'s streak and the close call\'s ring go with the impact effects', async () => {
  installFakeDom();
  const THREE = await import('three');
  const { ImpactFx, IMPACT_FX } = await import('../src/world/impactFx.js');
  const { HitFlash, HIT_FLASH } = await import('../src/racket/hitFlash.js');
  const { BallView } = await import('../src/world/ballView.js');
  const scene = new THREE.Scene();
  const fx = new ImpactFx();
  scene.add(fx.mesh);
  const flash = new HitFlash();
  scene.add(flash.mesh);
  const ball = new BallView(scene);
  flash.joinFx(fx);
  ball.joinFx(fx);
  const names = [];
  scene.traverse((o) => names.push(o.name));
  assert.ok(!names.includes('hit-flash') && !names.includes('ball-streak'));
  assert.equal(fx.mesh.visible, false);
  // the flash: at the place, the size and the strength it says, on the Performance tier too, for its life
  fx.setLevel(0.5);
  fx.update(1);
  const at = new THREE.Vector3(1, 1, 9);
  flash.fire(at, 30, 'clean');
  const A = fx.attrs;
  const u = flash.material.uniforms;
  assert.deepEqual([...A.aA.array.slice(0, 3)], [1, 1, 9]);
  assert.ok(Math.abs(A.aB.array[3] - u.uSize.value) < 1e-6 && Math.abs(A.aE.array[1] + u.uGain.value) < 1e-6 && A.aD.array[3] === IMPACT_FX.kind.hit);
  assert.ok(fx.mesh.visible && fx.level === 0.5);
  fx.update(HIT_FLASH.life + 0.06);
  assert.equal(fx.mesh.visible, false);
  // the streak: on with a fast ball, and nothing of it left when the ball is gone
  const p = new THREE.Vector3(0, 1, 5);
  for (let i = 0; i < 5; i++) {
    p.z -= 30 / 72;
    ball.update(p, null, 1 / 72, true);
  }
  assert.ok(fx.mesh.visible && fx.material.uniforms.uOpacity.value > 0.1 && fx.material.uniforms.uHead.value.z === p.z);
  ball.update(null, null, 1 / 72, false);
  assert.ok(!fx.mesh.visible && fx.material.uniforms.uOpacity.value === 0);
  // the ring
  fx.closeRing(1, 2, 1.1, 0.7);
  assert.equal(fx.mesh.visible, true);
  fx.update(5);
  assert.equal(fx.mesh.visible, true, 'as long as it is asked for');
  fx.closeRing(0, 0, 0, 0);
  assert.equal(fx.mesh.visible, false);
});

test('a fade over a vignette is one draw: the fade draws both', async () => {
  installFakeDom();
  const { Vignette, FadeScreen } = await import('../src/player/comfort.js');
  const v = new Vignette(null);
  const f = new FadeScreen(null);
  f.joinVignette(v);
  for (let i = 0; i < 60; i++) {
    v.update(1 / 72, 6, false, true);
    f.update(1 / 72);
  }
  assert.ok(v.mesh.visible && !f.mesh.visible);
  f.blink(0.1);
  f.update(0.03);
  assert.ok(!v.mesh.visible && f.mesh.visible);
  assert.equal(f.material.uniforms.uOpacity.value, v.material.uniforms.uOpacity.value);
  assert.equal(f.material.uniforms.uInner.value, v.material.uniforms.uInner.value);
  f.set(0);
  assert.ok(v.mesh.visible && !f.mesh.visible, 'back at once when the fade is gone');
  f.set(0.5);
  v.reset();
  f.update(0);
  assert.equal(f.material.uniforms.uOpacity.value, 0);
  v.setEnabled(false);
  f.set(0);
  assert.ok(!v.mesh.visible);
});

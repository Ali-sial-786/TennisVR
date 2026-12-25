// Perf pass 8 (docs/dev/reports/perf.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { installFakeDom } from './helpers/fakeDom.js';

test('the venue: a triangle is plain, accent or textured at all of its corners, and only the last kind reads the atlas', async () => {
  installFakeDom();
  const { createStadium, createVenueMaterial, plainOf } = await import('../src/world/stadium.js');
  const { MeshBuilder } = await import('../src/world/builder.js');
  const { PLAIN_UV } = await import('../src/world/branding.js');
  const THREE = await import('three');
  const n = [0, 0, 0];
  for (const surface of ['hard', 'clay', 'grass']) {
    const b = new MeshBuilder({ plainUv: PLAIN_UV });
    const st = createStadium({ quality: 'high', atlas: null });
    st.build(b, [], surface);
    for (const f of ['scoreboardAnchor', 'sideBoardAnchor', 'speedBoardAnchor']) st[f](b);
    for (let t = 0; t < b.idx.length; t += 3) {
      const k = [0, 1, 2].map((j) => plainOf(b.uv[2 * b.idx[t + j]], b.uv[2 * b.idx[t + j] + 1]));
      assert.ok(k[0] === k[1] && k[1] === k[2], `${surface} ${t}: ${k}`);
      n[k[0]]++;
    }
  }
  assert.ok(n[1] > 5 * n[0] && n[2] > 100, `${n}`);
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: '' };
  createVenueMaterial(null).material.onBeforeCompile(sh);
  assert.match(sh.vertexShader, /vMapUv = vec2\(-2\.0\);\n {2}vColor\.rgb \*= uAccent;/);
  assert.match(sh.fragmentShader, /if \(vMapUv\.x > -1\.0\) \{\s*vec4 at = texture2D/);
  assert.equal(sh.fragmentShader.match(/texture2D/g).length, 1);
});

// ---- the governor: clearly fewer draws, on trial

// A session late through its draws (ms at the full scene: D) beside `C` ms of JS, whose draws a level leaves as counted
// (the view ahead in play, one eye: 19, 19, 18, 16, 14); J: what nothing here changes.
async function drive({ D = 0, C = 5, J = 0, tier = 1, minutes = 15 }) {
  const { PerfGovernor, XR_TIERS, XR_GOVERNOR, VIEW_SCALE } = await import('../src/app/perfGovernor.js');
  const g = new PerfGovernor({ tiers: XR_TIERS, tier, ...XR_GOVERNOR, scales: VIEW_SCALE });
  if (tier === 2) g.canDrawLess = false; // (main.js: built with the light venue)
  g.startSession();
  let seed = 1;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const T = 1000 / 72;
  const log = [];
  let [t, back, tail, all, was] = [0, 0, 0, 0, ''];
  while (t < minutes * 60000) {
    const js = g.light >= 2 ? C * 0.8 : C;
    back += (js + J + (D * [19, 19, 18, 16, 14][g.light]) / 19) * (1 + 0.08 * (rnd() + rnd() - 1)) - T;
    const late = back > 0;
    back = late ? Math.min(0, back - T) : Math.max(back, -T / 2);
    t += late ? 2 * T : T;
    if (t > minutes * 60000 - 240000) {
      all++;
      if (late) tail++;
    }
    g.feed(t, 72, false, js);
    const now = `${g.tier.id} L${g.light}${g.onTrial ? ' ?' : ''}`;
    if (now !== was) log.push([Math.round(t / 1000), now]);
    was = now;
  }
  return { g, log, late: tail / all };
}

test('a session held up by its draws at the last tier: the fewest draws tried, kept because they end it', async () => {
  for (const D of [11, 12.5]) {
    const { g, log, late } = await drive({ D, tier: 2 });
    assert.equal(log.filter((e) => e[1].endsWith('?')).length, 1, JSON.stringify(log));
    assert.ok(g.verdict === 'kept' && g.lightMost === 4 && !g.report().stepped && g.scale === 1, JSON.stringify(log));
    assert.ok(late < 0.01, `${late}`);
  }
  // and from Balanced, with the tier's own step before it; after a clean spell it may come back to what the tier draws
  const b = await drive({ D: 12.5 });
  assert.ok(b.g.tier.id === 'performance' && b.g.lightFloor === 3 && b.g.lightMost === 4 && b.late < 0.01, `${b.late} ${JSON.stringify(b.log)}`);
});

test('the same where nothing helps: tried once, taken back, never again', async () => {
  for (const J of [11, 17]) {
    const { g, log, late } = await drive({ J, tier: 2, minutes: 30 });
    assert.equal(log.filter((e) => e[1].endsWith('?')).length, 1, JSON.stringify(log));
    assert.ok(g.verdict === 'back' && g.light < 4 && late > 0.1 && log.at(-1)[0] < 120, `${late} ${JSON.stringify(log)}`);
  }
});

test('the fewest draws: no boards, glow or ball marks, but the landing ring; all of it comes back', async () => {
  installFakeDom();
  const { createMarks } = await import('../src/world/marks.js');
  const { createGlow } = await import('../src/world/glow.js');
  const m = createMarks();
  m.setSurface('clay');
  const mesh = m.group.children[0];
  mesh.onBeforeRender();
  m.few(true);
  const at = { x: 0, y: 0, z: 0 };
  m.add(at, 20);
  m.update(0.01);
  assert.equal(mesh.visible, false);
  m.ring(1, 1, 0.5);
  m.update(0.01);
  assert.equal(mesh.visible, true);
  m.ringOff();
  m.update(1);
  assert.equal(mesh.visible, false);
  m.few(false);
  m.update(0.01);
  assert.equal(mesh.visible, true, 'the mark is still on the clay');
  const g = createGlow();
  g.set(1);
  g.least(true, true);
  assert.equal(g.mesh.visible, false);
  g.set(1);
  assert.equal(g.mesh.visible, false);
  g.least(false, false);
  assert.equal(g.mesh.visible, true);
});

test('the warm-up\'s drawing parts: hands, shadow quads and ball of its own; the drawn ones they borrow from are never written', async () => {
  installFakeDom();
  const { JitWarm, drawnParts } = await import('../src/app/jitWarm.js');
  const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
  const { createHandMesh } = await import('../src/player/hands.js');
  const { BallView } = await import('../src/world/ballView.js');
  const p = { gripHand: createHandMesh('right', { pose: 'grip' }), offHand: createHandMesh('left'), ballView: new BallView(null) };
  const look = () => JSON.stringify([p.gripHand, p.offHand].map((h) => {
    const r = h.userData.rig;
    return [Array.from(r.bones), r.t, r.s, r.h, Object.values(r.geometry.attributes).map((a) => [a.version, Array.from(a.array.slice(0, 600))])];
  }).concat([p.ballView.mesh.position.toArray(), p.ballView.material.emissiveIntensity, p.ballView.material.map.version]));
  const before = look();
  const w = new JitWarm({ settings: { ...DEFAULT_SETTINGS, handChosen: true }, plan: [{ frames: 400, assist: 'easy', difficulty: 'rookie', cut: 0 }], draw: drawnParts(p) });
  let seen = false;
  while (!w.run(20)) if (w._drawn && w.frames > 100) seen ||= w._drawn.quads.mesh.visible && w._drawn.grip !== p.gripHand.userData.rig;
  assert.ok(seen && w.frames === 400 && w._drawn === null, 'played, shown, let go');
  assert.equal(look(), before);
});

test('garbage of a live frame of a headset session with the real presenter: small once compiled, bounded after the warm-up', () => {
  const read = (...extra) => {
    const out = spawnSync(process.execPath, ['tools/alloc-profile.mjs', '--frames', '2500', '--warm', '4000', '--jit-warm', '--no-sample', ...extra], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    const p50 = (k) => Number(new RegExp(`^ +${k} +\\d+ +(\\d+)`, 'm').exec(out.stdout)[1]);
    return { presenter: p50('presenter'), frame: p50('frame') };
  };
  // (single-threaded V8: the readings do not depend on the machine's load, test/helpers/allocFlags.js)
  // what the code itself allocates: 624 B and 992 B when written
  const code = read('--v8', '--invocation-count-for-turbofan=100 --minimum-invocations-after-ic-update=20');
  assert.ok(code.presenter < 1200 && code.frame < 1900, JSON.stringify(code));
  // as V8 compiles it in play (3.7 and 5.2 KB: doubles boxed by code not compiled yet)
  const play = read();
  assert.ok(play.presenter < 6500 && play.frame < 9000, JSON.stringify(play));
});

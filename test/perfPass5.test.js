// Perf pass 5 (docs/dev/reports/perf.md): the frame of your contact does less, and nothing else changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TennisGame } from '../src/game/game.js';
import { HumanShell } from '../src/game/humanShell.js';
import { RobotHuman } from '../src/game/robotHuman.js';
import { mulberry32 } from '../src/ai/random.js';
import { acceleration, stepFlight, VACUUM } from '../src/physics/flight.js';
import { solveShot } from '../src/physics/shotSolver.js';
import { AIR, COURT } from '../src/core/constants.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

test('the flight step, written out in locals, is the RK4 step of acceleration() bit for bit', () => {
  const r = mulberry32(5);
  const airs = [AIR, VACUUM, { density: 1.0, cd: 0.6, clMax: 0.3, spinDecay: 0 }, AIR];
  for (let n = 0; n < 4000; n++) {
    const env = airs[n % airs.length];
    const dt = n % 2 ? 0.002 : 0.025;
    const p = V(r() * 5, r() * 3, r() * 12);
    const v = V((r() - 0.5) * 20, (r() - 0.5) * 20, (r() - 0.5) * 80);
    const w = V((r() - 0.5) * 800, (r() - 0.5) * 400, (r() - 0.5) * 200);
    if (n % 50 === 0) w.set(0, 0, 0);
    const st = { position: p.clone(), velocity: v.clone(), spin: w.clone() };
    const decay = env.spinDecay ?? AIR.spinDecay;
    const k = [];
    for (let i = 0; i < 4; i++) {
      const h = i === 0 ? 0 : i === 3 ? dt : dt * 0.5;
      const q = k[i - 1];
      const vi = q ? V(v.x + h * q.a.x, v.y + h * q.a.y, v.z + h * q.a.z) : v.clone();
      const wi = q ? V(w.x + h * q.b.x, w.y + h * q.b.y, w.z + h * q.b.z) : w.clone();
      const dw = -decay * Math.sqrt(vi.x * vi.x + vi.y * vi.y + vi.z * vi.z);
      k.push({ v: vi, a: acceleration(vi, wi, V(0, 0, 0), env), b: V(dw * wi.x, dw * wi.y, dw * wi.z) });
    }
    stepFlight(st, dt, env);
    const h6 = dt / 6;
    for (const c of ['x', 'y', 'z']) {
      assert.equal(st.position[c], p[c] + h6 * (k[0].v[c] + 2 * k[1].v[c] + 2 * k[2].v[c] + k[3].v[c]));
      assert.equal(st.velocity[c], v[c] + h6 * (k[0].a[c] + 2 * k[1].a[c] + 2 * k[2].a[c] + k[3].a[c]));
      assert.equal(st.spin[c], w[c] + h6 * (k[0].b[c] + 2 * k[1].b[c] + 2 * k[2].b[c] + k[3].b[c]));
    }
  }
});

test('a coarse solve that skips the scan and the repeated flight gives the shot of the whole scan', () => {
  const r = mulberry32(8);
  let solved = 0;
  for (let n = 0; n < 1500; n++) {
    const from = V((r() - 0.5) * 11, 0.2 + 2.6 * r(), 0.8 + 13 * r());
    const target = V((r() - 0.5) * 7.8, 0, -(3 + (COURT.halfLength - 3.3) * r()));
    const o = { from, target, speed: 8 + 45 * r(), topspin: (r() - 0.35) * 500, loft: 'low', fine: false };
    const a = solveShot(o);
    const b = solveShot({ ...o, sidespin: 1e-300 }); // (a spin that turns nothing, but the whole scan is flown)
    assert.equal(!a, !b, JSON.stringify(o));
    if (!a) continue;
    solved++;
    assert.deepEqual([a.velocity.x, a.velocity.y, a.velocity.z, a.netClearance, a.flightTime], [b.velocity.x, b.velocity.y, b.velocity.z, b.netClearance, b.flightTime]);
  }
  assert.ok(solved > 700, `${solved}`);
});

function play({ spread, assist, difficulty, seconds, seed = 4 }) {
  const game = new TennisGame({ seed, sets: 1, difficulty, assist, hand: 'right' });
  assert.equal(game.far.spread, true, 'on against a person');
  game.far.spread = spread;
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', assist, difficulty } });
  const robot = new RobotHuman({ seed: seed + 100, hand: 'right' });
  const out = [];
  let waited = 0;
  let hits = 0;
  for (let i = 0; i < seconds * 72; i++) {
    const inp = shell.update(1 / 72, robot.update(1 / 72, game, shell), game);
    game.step(1 / 72, inp);
    robot.observe(game.events, 0);
    for (const e of game.events) {
      if (e.type === 'hit' && e.human && !e.dead) {
        hits++;
        if (game.far._pendIn) waited++;
        assert.ok(!spread || !game.far._pendIn || game.far._predictor.steps <= 2, 'nothing flown in that frame');
      }
    }
    game.events.length = 0;
    const p = game.far.pose;
    const b = game.ball.state.position;
    out.push(b.x, b.y, b.z, p.position.x, p.position.z, p.yaw, p.velocity.x, p.velocity.z, p.stroke ? p.stroke.t : 9, p.splitStep ?? 9);
  }
  return { out: Float64Array.from(out), hits, waited };
}

test("the opponent's look at your ball comes in the next frames: every ball and every step of the match the same", () => {
  for (const [assist, difficulty] of [['easy', 'rookie'], ['easy', 'club'], ['full', 'pro'], ['light', 'legend']]) {
    const a = play({ spread: true, assist, difficulty, seconds: 60 });
    const b = play({ spread: false, assist, difficulty, seconds: 60 });
    assert.deepEqual(a.out, b.out, `${assist} ${difficulty}`);
    assert.equal(b.waited, 0);
    assert.ok(a.hits > 5 && a.waited >= 0.8 * a.hits, `${assist} ${difficulty}: ${a.waited} of ${a.hits} waited`);
  }
});

test('AI against AI plans as before (its shared random stream is drawn by both)', () => {
  const g = new TennisGame({ seed: 3, nearPlayer: 'ai' });
  assert.equal(!!g.far.spread, false);
  assert.equal(!!g.nearAI.spread, false);
});

test('the warm-up tours the rare moves on a body of its own: every stroke and reaction, and the body it borrows from is never written', async () => {
  const { installFakeDom } = await import('./helpers/fakeDom.js');
  installFakeDom();
  const { JitWarm, JIT_WARM, tourFrames } = await import('../src/app/jitWarm.js');
  const { PlayerBody } = await import('../src/character/playerBody.js');
  const { STROKES } = await import('../src/character/strokeSpec.js');
  const { CELEBRATE_VAR, DEJECTED_VAR } = await import('../src/character/poses.js');
  const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
  const strokes = new Set();
  const reactions = new Set();
  for (const p of tourFrames()) {
    if (p.stroke) strokes.add(p.stroke.type);
    if (p.action === 'celebrate' || p.action === 'dejected') reactions.add(p.reaction);
  }
  assert.deepEqual([...strokes].sort(), Object.keys(STROKES).sort());
  assert.deepEqual([...reactions].sort(), [...Object.keys(CELEBRATE_VAR), ...Object.keys(DEJECTED_VAR)].sort());
  assert.ok(JIT_WARM.stretches[0].tour);

  const from = new PlayerBody({ handed: 'right' });
  const look = () => {
    const g = from.mesh.geometry.attributes;
    return JSON.stringify([Array.from(g.position.array), Array.from(g.normal.array), from.bones.map((b) => b.quaternion.toArray()), from.group.position.toArray(), g.position.version]);
  };
  const before = look();
  const w = new JitWarm({ settings: { ...DEFAULT_SETTINGS, handChosen: true }, plan: [{ tour: true }], from });
  while (!w.run(50));
  assert.ok(w.toured > 1000, `${w.toured} frames`);
  assert.equal(look(), before);
});

test('the sky: one tile holds the clouds and how each session\'s sun lights them; the dome\'s rings carry the gradient', async () => {
  const { installFakeDom } = await import('./helpers/fakeDom.js');
  installFakeDom();
  const { createSky } = await import('../src/world/sky.js');
  const { SESSIONS } = await import('../src/world/timeOfDay.js');
  const sky = createSky({ quality: 'high', sunDir: { x: 0.5, y: 0.8, z: 0.3 } });
  const tile = sky.uniforms.uClouds.value;
  const { data, width: n } = tile.image;
  assert.ok(n * n * 4 * (4 / 3) < 3.3e6, 'under 3.3 MB with its mip levels');
  // it tiles: no step across its edges larger than the ones inside it
  let inside = 0;
  let edge = 0;
  for (let k = 0; k < n; k++) {
    for (let c = 0; c < 4; c++) {
      inside = Math.max(inside, Math.abs(data[(k * n + 500) * 4 + c] - data[(k * n + 501) * 4 + c]), Math.abs(data[(500 * n + k) * 4 + c] - data[(501 * n + k) * 4 + c]));
      edge = Math.max(edge, Math.abs(data[(k * n + n - 1) * 4 + c] - data[k * n * 4 + c]), Math.abs(data[((n - 1) * n + k) * 4 + c] - data[k * 4 + c]));
    }
  }
  assert.ok(edge <= inside * 1.5 + 2, `${edge} levels across the edge, ${inside} inside`);
  // a session's own sun is the one read, and changing it uploads nothing
  const at = tile.version;
  const want = { day: [1, 0, 0], golden: [0, 1, 0], night: [0, 0, 1] };
  for (const id of Object.keys(want)) {
    sky.setSession(SESSIONS[id].sky, SESSIONS[id].light.sunDir);
    assert.deepEqual(sky.uniforms.uCloudSide.value.toArray(), want[id], id);
  }
  assert.equal(tile.version, at);
  assert.ok(sky.mesh.geometry.index.count / 3 < 1100);
});

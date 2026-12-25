// The 9 of 10 pass, fourth round of the game itself (docs/dev/STATUS.md): your aim on Easy, long rallies on Assisted, being moved
// less, a slow swing under tracking jitter, your own hits' loudness. (Simulation's
// offer: auditPass.test.js; the trigger between points: round8Review.test.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
installFakeDom();
const { playSession, POPULATION } = await import('./helpers/population.js');
const { assistConfig, assistShot, makeAssistOut, easyVs, ownShare, OWN_SHOT, EASY_SPREAD } = await import('../src/game/assist.js');
const { flyFirstBounce } = await import('../src/physics/shotSolver.js');
const { COURT } = await import('../src/core/constants.js');
const { RacketRig } = await import('../src/racket/racketRig.js');
const { HEAD_CENTER_Y } = await import('../src/racket/racketSpec.js');
const { ownLevel, OWN_LEVEL } = await import('../src/audio/audio.js');
const { TennisGame } = await import('../src/game/game.js');
const { HumanShell } = await import('../src/game/humanShell.js');
const { Warmup } = await import('../src/ui/tutorial.js');

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DEG = Math.PI / 180;
const RT = { TennisGame, HumanShell, Warmup, Presenter: null, fakeCanvas };
const session = (name, seed, opts) => playSession(POPULATION.find((p) => p.name === name), RT, { seed, lesson: false, drillBalls: 0, presenter: false, maxMinutes: 60, format: 'three', points: 40, ...opts });

// one ball on Easy in a match against Club: the racket head at `hs` m/s, `deg` off straight, the ball met `snap` m from the strings
function easyBall(hs, deg, snap = 0.05, errs = true) {
  const r = deg * DEG;
  const head = V(hs * 0.98 * Math.sin(r), hs * 0.2, -hs * 0.98 * Math.cos(r));
  const v = 1.35 * hs + 5;
  const from = V(0, 1, 12);
  const o = assistShot(easyVs(assistConfig('easy'), 'club'), {
    from, velocity: V(v * Math.sin(r), v * 0.17, -v * Math.cos(r)), spin: V(-150 * Math.cos(r), 0, -150 * Math.sin(r)), head,
    clean: snap < 0.1, serve: null, volley: false, inSpeed: 15, look: V(0, 0, -1), opponentX: 0, opponentZ: -12.5, bunt: false,
    spread: 1, own: ownShare(snap, hs), ownErrs: errs,
  }, makeAssistOut());
  const f = flyFirstBounce(from, o.velocity, o.spin, {});
  return { x: f.x, out: Math.abs(f.x) > COURT.singlesHalf, kmh: o.velocity.length() * 3.6, own: o.own };
}

test('1. Easy: where you aim is where it goes: a swing of 12, 20 or 40 degrees is a different ball, for a gentle and a hard one, both ways; only aiming far off the court misses', () => {
  for (const hs of [6, 10, 18]) for (const s of [-1, 1]) {
    const x = [0, 6, 12, 20, 34].map((d) => s * easyBall(hs, s * d).x);
    for (let i = 1; i < x.length; i++) assert.ok(x[i] > x[i - 1] + (i < 4 ? 0.6 : 0.4), `${hs} m/s, side ${s}: ${x.map((q) => q.toFixed(1)).join(' ')}`);
    assert.ok(x[4] >= 3.3 && x[4] <= COURT.singlesHalf - 0.04, `the sharpest one, inside: ${x[4].toFixed(2)}`);
  }
  for (const hs of [6, 10, 18, 26]) for (let d = -34; d <= 34; d += 4) assert.ok(!easyBall(hs, d, 0.05).out, `${hs} m/s at ${d}`);
  assert.ok(easyBall(18, 58).out, 'far off the court, clean: over the line');
  assert.ok(!easyBall(18, 58, 0.05, false).out, 'never against the Beginner');
  assert.ok(!easyBall(4, 58).out, 'nor for a gentle swing');
  assert.ok(EASY_SPREAD.past > EASY_SPREAD.most);
});

test('1b. Easy: a clean hit is yours up to 45 %, and a little faster than one the zone fetched', () => {
  assert.equal(OWN_SHOT.share[1], 0.45);
  assert.ok(ownShare(0.05, 16) > 0.44 && ownShare(0.4, 16) === 0 && ownShare(0.05, 5) === 0);
  const clean = easyBall(16, 0, 0.05);
  const fetched = easyBall(16, 0, 0.45);
  assert.ok(clean.own > 0.4 && clean.kmh > fetched.kmh * 1.04, `${clean.kmh.toFixed(0)} against ${fetched.kmh.toFixed(0)} km/h`);
  assert.ok(easyBall(20, 0).kmh > easyBall(8, 0).kmh * 1.3, 'and harder is harder');
});

test('2. Assisted: a good player\'s rally against Club is played out in 4 to 9 of its shots (it took 11 to 18)', () => {
  let hits = 0;
  let points = 0;
  for (const seed of [1, 2, 3]) {
    const m = session('skilled (person)', seed, { assist: 'full', difficulty: 'club' }).match;
    hits += m.oppHits;
    points += m.points;
  }
  assert.ok(hits / points >= 4 && hits / points <= 9, `${(hits / points).toFixed(1)} a point`);
});

test('3. Auto-move against Club: under 20 % of the live play glides (it was 24-30); "moves you less" is a good third less again; you still meet the ball', () => {
  const play = (difficulty, autoMove) => {
    let live = 0;
    let glide = 0;
    let swings = 0;
    let contacts = 0;
    for (const seed of [1, 2, 3]) {
      let sh = null;
      const m = session('able first-timer', seed, { assist: 'easy', difficulty, onShell: (s) => {
        sh = s;
        if (autoMove) s.applySettings({ autoMove });
      }, onFrame: (g) => {
        if (!sh || g.state !== 'live') return;
        live++;
        if (['carry', 'recover', 'brake'].includes(sh._auto.mode) && Math.hypot(sh._drift.x, sh._drift.z) > 0.05) glide++;
      } }).match;
      swings += m.swings;
      contacts += m.contacts;
    }
    return { share: glide / live, contact: contacts / swings };
  };
  const now = play('club', null);
  assert.ok(now.share < 0.2 && now.contact > 0.93, `${(100 * now.share).toFixed(0)} % glided, contact ${(100 * now.contact).toFixed(0)} %`);
  const all = play('rookie', null);
  const less = play('rookie', 'less');
  assert.ok(less.share < 0.65 * all.share && less.contact > 0.9, `moves you less: ${(100 * all.share).toFixed(0)} -> ${(100 * less.share).toFixed(0)} %, contact ${(100 * less.contact).toFixed(0)} %`);
});

test('5. a slow swing under tracking jitter: the contact\'s direction and speed hold (7.5 m/s, 3 mm and 0.5 degrees: 7-8 degrees off at p95 before); a clean one is not dulled', () => {
  let s = 5;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const basis = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, 1, 0), V(1, 0, 0), V(0, 0, -1)));
  const pose = (t) => {
    const q1 = new THREE.Quaternion().setFromAxisAngle(V(Math.sin(0.35), Math.cos(0.35), 0), 5.5 * t);
    const p = V(0.65, 0, 0).applyQuaternion(q1).add(V(0, 1.1, 0));
    const wrist = new THREE.Quaternion().setFromAxisAngle(V(0.3, 1, 0).normalize(), 3 * 0.05 * Math.tanh(t / 0.05));
    return { p, q: q1.multiply(wrist).multiply(basis) };
  };
  const head = (o) => V(0, HEAD_CENTER_Y, 0).applyQuaternion(o.q).add(o.p);
  const truth = head(pose(1e-5)).sub(head(pose(-1e-5))).divideScalar(2e-5);
  const p95 = (hz, mm, deg) => {
    const dir = [];
    const spd = [];
    for (let k = 0; k < 250; k++) {
      const rig = new RacketRig({ hand: 'right' });
      const inv = rig.mount.clone().invert();
      const dt = 1 / hz;
      const off = rnd() * dt;
      const n = Math.ceil(0.3 * hz);
      for (let i = 0; i <= n; i++) {
        const o = pose((i - n) * dt + dt - off);
        const m = new THREE.Matrix4().compose(o.p, o.q, V(1, 1, 1)).multiply(inv);
        const grip = { position: V(), quaternion: new THREE.Quaternion() };
        m.decompose(grip.position, grip.quaternion, V());
        grip.position.add(V(g() * mm, g() * mm, g() * mm).multiplyScalar(0.001));
        grip.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(V(g(), g(), g()).normalize(), g() * deg * DEG));
        rig.update(grip, dt);
      }
      const v = rig.contactVelocity(head(pose(0)), off / dt, V());
      dir.push(v.angleTo(truth) / DEG);
      spd.push(Math.abs(v.length() / truth.length() - 1));
    }
    const at = (a) => a.sort((x, y) => x - y)[Math.floor(0.95 * (a.length - 1))];
    return [at(dir), at(spd)];
  };
  for (const hz of [72, 90]) {
    const [d, v] = p95(hz, 3, 0.5);
    assert.ok(d < 5 && v < 0.075, `${hz} Hz, jitter: ${d.toFixed(1)} degrees, ${(100 * v).toFixed(1)} %`);
  }
  for (const hz of [36, 72, 90]) {
    const [d, v] = p95(hz, 0, 0);
    assert.ok(d < 1 && v < 0.02, `${hz} Hz, clean: ${d.toFixed(1)} degrees, ${(100 * v).toFixed(1)} %`);
  }
});

test('7. your own hits get louder with the ball\'s speed, all the way to 42 m/s', () => {
  let last = 0;
  for (const v of [14, 20, 26, 32, 38, 42]) {
    assert.ok(ownLevel(v) > last, `${v} m/s`);
    last = ownLevel(v);
  }
  assert.equal(ownLevel(50), 1);
  assert.ok(Math.abs(20 * Math.log10(ownLevel(5)) - OWN_LEVEL.db) < 1e-9);
});

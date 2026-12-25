// Round 4, VR controls and your own game: volleys and overheads on the Play
// style, the serve's kind from your swing (flat / kick / slice) and Light's
// second-serve safety, the two-handed backhand (src/player/twoHand.js), the
// Assisted side-step, "Measure me" and what it changes, the split-step tick,
// and left-handed parity for each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { assistConfig, assistShot, serveKind, SERVE_SPIN, contactAboveEyes, idealToss, IDEAL_TOSS } from '../src/game/assist.js';
import { resolveImpact } from '../src/racket/racketPhysics.js';
import { racketFrame, syntheticContact } from '../src/game/robotHuman.js';
import { spinComponents, spinVector } from '../src/physics/flight.js';
import { BallSim } from '../src/physics/ballSim.js';
import { SURFACES, COURT, FAR, NEAR, rpm, radPerSec, kmh, GRAVITY } from '../src/core/constants.js';
import { isIn } from '../src/game/referee.js';
import { TwoHandGrip, TWO_HAND, twoHandViewMatrix } from '../src/player/twoHand.js';
import { mountPose } from '../src/racket/racketRig.js';
import { HumanShell, SIDESTEP, SEATED_EYE } from '../src/game/humanShell.js';
import { measurePlayer } from '../src/player/racketSetup.js';
import { ServeToss } from '../src/player/serveToss.js';
import { TennisGame } from '../src/game/game.js';
import { Presenter, SPLIT_CUE } from '../src/game/presenter.js';
import { gripHandMount } from '../src/player/hands.js';

installFakeDom();

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DEG = Math.PI / 180;

function firstBounce(from, velocity, spin) {
  const sim = new BallSim({ surface: SURFACES.hard });
  sim.launch(from, velocity, spin);
  const ev = [];
  for (let i = 0; i < 900 && sim.active; i++) {
    ev.length = 0;
    sim.step(1 / 120, ev);
    if (ev.find((e) => e.type === 'net')) return { net: true };
    const b = ev.find((e) => e.type === 'bounce');
    if (b) return { position: b.position.clone() };
  }
  return null;
}

// a deterministic Gaussian
function rng(seed) {
  let s = seed >>> 0;
  const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) + 0.5) / 4294967296;
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

// A centred strings contact with the face `n` meeting the ball at Pc, the
// racket moving at Vr: the real impact (as robotHuman builds it).
function impact(Pc, n, radial, Vin, Win, Vr) {
  const X = V(0, 0, 0);
  const Y = V(0, 0, 0);
  const Z = V(0, 0, 0);
  const u = V(0, 0, 0);
  racketFrame(n, 1, radial, V(1, 0, 0), X, Y, Z, u);
  const c = syntheticContact(Pc, n, 1, X, Y, Z);
  return resolveImpact({ ballVelocity: Vin, ballSpin: Win, racketPointVelocity: Vr, contact: c });
}

// ------------------------------------------------------- volleys, overheads

test('volleys: a block or a punch at the net goes back deep with some of the incoming pace (Assisted and Light)', () => {
  for (const level of ['full', 'light']) {
    const cfg = assistConfig(level);
    const g = rng(level === 'full' ? 3 : 5);
    let n = 0;
    let inn = 0;
    let deep = 0;
    let fast = 0;
    for (let i = 0; i < 60; i++) {
      const side = i % 2 ? 1 : -1;
      const Pc = V(side * 0.6 + 0.15 * g(), 1.0 + 0.2 * g(), 3.2);
      const Vin = V(0.08 * g(), -0.08, 1).normalize().multiplyScalar(24); // an 86 km/h passing shot
      const el = (8 + 6 * g()) * DEG;
      const az = Math.PI + 6 * g() * DEG;
      const nrm = V(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      const hs = i % 3 === 0 ? 1.2 : 4; // a block, a punch
      const Vr = V(0, -0.15, -1).normalize().multiplyScalar(hs);
      const res = impact(Pc, nrm, V(side, 0.3, 0), Vin, V(-150, 0, 0), Vr);
      const out = assistShot(cfg, { from: Pc, velocity: res.velocity, spin: res.spin, head: Vr, clean: true, serve: null, volley: true, inSpeed: Vin.length() });
      assert.equal(out.shot, 'volley');
      const b = firstBounce(Pc, out.velocity, out.spin);
      n++;
      if (b && !b.net && isIn(b.position, { side: FAR })) {
        inn++;
        if (b.position.z < -COURT.serviceLine) deep++;
      }
      if (out.speed >= 0.5 * Vin.length()) fast++;
    }
    assert.ok(inn / n >= 0.95, `${level}: ${inn}/${n} in`);
    assert.ok(deep / inn >= 0.7, `${level}: ${deep}/${inn} land beyond the service line (a block used to land short ~95 % of the time)`);
    assert.ok(fast / n >= 0.9, `${level}: keeps at least half the incoming pace (${fast}/${n})`);
  }
  // a groundstroke from the same spot is not a volley
  const out = assistShot(assistConfig('full'), { from: V(0.6, 1, 3.2), velocity: V(0, 3, -12), spin: V(), head: V(0, 0, -4), clean: true, serve: null, volley: false });
  assert.equal(out.shot, 'ground');
});

test('overheads: a high ball hit hard and down is a flat, fast smash that lands in', () => {
  for (const level of ['full', 'light']) {
    const cfg = assistConfig(level);
    for (const [x, hs] of [[-1.5, 12], [0.4, 16], [2, 20]]) {
      const Pc = V(x, 2.55, 4.5);
      const nrm = V(0, -0.08, -1).normalize();
      const Vr = V(0, -0.3, -1).normalize().multiplyScalar(hs);
      const res = impact(Pc, nrm, V(0, 1, 0), V(0, -8, 6), V(-200, 0, 0), Vr);
      const out = assistShot(cfg, { from: Pc, velocity: res.velocity, spin: res.spin, head: Vr, clean: true, serve: null, volley: true, inSpeed: 10 });
      assert.equal(out.shot, 'smash', `${level} ${hs} m/s`);
      if (level === 'full') {
        const b = firstBounce(Pc, out.velocity, out.spin);
        assert.ok(b && !b.net && isIn(b.position, { side: FAR }), `smash at ${hs} m/s lands in`);
        assert.ok(kmh(out.speed) >= 4.5 * hs + 25, `${hs} m/s of racket: ${kmh(out.speed).toFixed(0)} km/h`);
        const sc = spinComponents(out.velocity, out.spin, {});
        assert.ok(Math.abs(rpm(sc.topspin)) < 1000, `flat: ${rpm(sc.topspin).toFixed(0)} rpm`);
      }
    }
  }
  // the same height swung upward (a lob volley, a scoop) is not a smash
  const up = assistShot(assistConfig('full'), { from: V(0, 2.2, 4), velocity: V(0, 6, -10), spin: V(), head: V(0, 8, -6), clean: true, serve: null });
  assert.notEqual(up.shot, 'smash');
});

// -------------------------------------------------------------------- serve

test('serve: flat, kick or slice from the spin your swing put on it, solved into the box on both sides', () => {
  assert.equal(serveKind(300, 200), 'flat');
  assert.equal(serveKind(2800, 900), 'kick');
  assert.equal(serveKind(600, -2400), 'slice');
  assert.equal(serveKind(-1500, 200), 'flat', 'a chopped serve with no side: flat');
  const cfg = assistConfig('full');
  const speeds = {};
  for (const serveSide of ['deuce', 'ad']) {
    const sx = serveSide === 'deuce' ? 1 : -1;
    const from = V(sx * 1.1, 2.6, 12.3);
    const head = V(0, -1, -18);
    for (const [kind, top, side] of [['flat', 200, 0], ['kick', 3000, 600], ['slice', 500, 2400], ['slice', 500, -2400]]) {
      const Vp = V(0.5, 1, -24);
      const Wp = spinVector(V(Vp.x, 0, Vp.z), radPerSec(top), radPerSec(side), V());
      const out = assistShot(cfg, { from, velocity: Vp, spin: Wp, head, clean: true, serve: { server: NEAR, serveSide, second: false } });
      assert.equal(out.serveKind, kind);
      const b = firstBounce(from, out.velocity, out.spin);
      assert.ok(b && !b.net && isIn(b.position, { service: { server: NEAR, serveSide } }), `${serveSide} ${kind}: in the box`);
      const sc = spinComponents(out.velocity, out.spin, {});
      if (kind === 'kick') assert.ok(rpm(sc.topspin) >= SERVE_SPIN.kick.top[0] - 50, `kick: ${rpm(sc.topspin).toFixed(0)} rpm`);
      if (kind === 'slice') {
        assert.ok(Math.abs(rpm(sc.sidespin)) >= SERVE_SPIN.slice.side[0] - 50, `slice: ${rpm(sc.sidespin).toFixed(0)} rpm side`);
        assert.equal(Math.sign(sc.sidespin), Math.sign(side), 'the slice curves the way you brushed it');
      }
      speeds[kind] = out.speed;
    }
  }
  assert.ok(speeds.kick < speeds.flat && speeds.slice < speeds.flat, 'spin costs pace');
});

test("serve: Light's second serve is safer than its first, Assisted's are all in", () => {
  const g = rng(9);
  const count = (level, second) => {
    const cfg = assistConfig(level);
    let inn = 0;
    for (let i = 0; i < 40; i++) {
      const serveSide = i % 2 ? 'deuce' : 'ad';
      const from = V((serveSide === 'deuce' ? 1 : -1) * 1.1, 2.5, 12.3);
      const head = V(3 * g(), -2 + 2 * g(), -16 - 3 * g());
      const Vp = head.clone().multiplyScalar(1.3).add(V(4 * g(), 3 * g(), 0)); // a physical serve going anywhere
      const out = assistShot(cfg, { from, velocity: Vp, spin: V(), head, clean: false, serve: { server: NEAR, serveSide, second } });
      const b = firstBounce(from, out.velocity, out.spin);
      if (b && !b.net && isIn(b.position, { service: { server: NEAR, serveSide } })) inn++;
    }
    return inn;
  };
  const l1 = count('light', false);
  const l2 = count('light', true);
  assert.ok(l2 > l1 && l2 >= 36, `Light: first serves in ${l1}/40, second ${l2}/40`);
  assert.equal(count('full', true), 40);
});

// ------------------------------------------------------- two-handed backhand

const pose = (p, q = new THREE.Quaternion()) => ({ position: p.clone(), quaternion: q.clone() });

// the off hand's grip pose that sits on the handle above the racket hand
function offOnHandle(racket, mountQ, d = TWO_HAND.above) {
  const up = V(0, 1, 0).applyQuaternion(mountQ).applyQuaternion(racket.quaternion);
  return pose(racket.position.clone().addScaledVector(up, d), new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), 0.3).premultiply(racket.quaternion));
}

test('two-handed backhand: the off hand on the handle engages, a hand that leaves lets go, with hysteresis', () => {
  for (const hand of ['right', 'left']) {
    const { quaternion: mq } = mountPose(hand, { pitchDeg: -25 });
    const th = new TwoHandGrip();
    const racket = pose(V(0.3, 1.0, 11.5), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.5, 0.1)));
    const on = offOnHandle(racket, mq);
    for (let i = 0; i < 12; i++) th.update(1 / 72, racket, on, mq, true);
    assert.ok(th.engaged && th.w === 1, `${hand}: engaged`);
    // not allowed (One-handed, the ball in the hand, the menu): never
    const off = new TwoHandGrip();
    for (let i = 0; i < 12; i++) off.update(1 / 72, racket, on, mq, false);
    assert.equal(off.w, 0);
    // eased 13 cm away: still on (hysteresis); a fresh grip at 13 cm does not engage
    const near = pose(on.position.clone().add(V(0.13, 0, 0)), on.quaternion);
    for (let i = 1; i <= 72; i++) th.update(1 / 72, racket, pose(on.position.clone().lerp(near.position, i / 72), on.quaternion), mq, true);
    assert.ok(th.engaged);
    // ... but the same 13 cm in one frame is the hands coming apart
    const jump = new TwoHandGrip();
    for (let i = 0; i < 12; i++) jump.update(1 / 72, racket, on, mq, true);
    jump.update(1 / 72, racket, near, mq, true);
    assert.ok(!jump.engaged);
    const fresh = new TwoHandGrip();
    fresh.update(1 / 72, racket, near, mq, true);
    assert.ok(!fresh.engaged);
    // the hand leaves: blends out over TWO_HAND.release
    const away = pose(on.position.clone().add(V(0.4, 0, 0)), on.quaternion);
    let frames = 0;
    while (th.w > 0 && frames < 100) {
      th.update(1 / 72, racket, away, mq, true);
      frames++;
    }
    assert.ok(!th.engaged && Math.abs(frames / 72 - TWO_HAND.release) < 0.03, `${frames} frames to let go`);
  }
});

test('two-handed backhand: the fused racket is steadier than one controller, follows the racket hand slowly, and lets go if the hands come apart', () => {
  const hand = 'right';
  const { quaternion: mq } = mountPose(hand, { pitchDeg: -25 });
  const g = rng(17);
  const jitter = (p) => {
    // ~1.5 mm / 0.3 deg tracking noise per controller (test/feel.test.js's model)
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3 * DEG * g(), 0.3 * DEG * g(), 0.3 * DEG * g()));
    return { position: p.position.clone().add(V(0.0015 * g(), 0.0015 * g(), 0.0015 * g())), quaternion: q.multiply(p.quaternion) };
  };
  const racket0 = pose(V(0.3, 1.0, 11.5), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.5, 0.1)));
  const off0 = offOnHandle(racket0, mq);
  const th = new TwoHandGrip();
  const out = pose(V(0, 0, 0));
  let one = 0;
  let two = 0;
  let n = 0;
  for (let i = 0; i < 400; i++) {
    const r = jitter(racket0);
    const o = jitter(off0);
    th.update(1 / 72, r, o, mq, true);
    if (i < 40) continue;
    th.fuse(r, o, out);
    one += 2 * Math.acos(Math.min(1, Math.abs(r.quaternion.dot(racket0.quaternion))));
    two += 2 * Math.acos(Math.min(1, Math.abs(out.quaternion.dot(racket0.quaternion))));
    n++;
  }
  assert.ok(two / one < 0.85, `face jitter ${(one / n / DEG).toFixed(3)} deg one-handed -> ${(two / n / DEG).toFixed(3)} deg two-handed`);

  // a slow re-grip (the off controller turning 10 deg over 2 s) ends up the racket hand's alone
  const th2 = new TwoHandGrip();
  for (let i = 0; i <= 144; i++) {
    const turn = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), (10 * DEG * i) / 144);
    th2.update(1 / 72, racket0, pose(off0.position, turn.multiply(off0.quaternion)), mq, true);
  }
  for (let i = 0; i < 72; i++) th2.update(1 / 72, racket0, pose(off0.position, new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), 10 * DEG).multiply(off0.quaternion)), mq, true);
  th2.fuse(racket0, pose(off0.position, new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), 10 * DEG).multiply(off0.quaternion)), out);
  assert.ok(th2.engaged);
  assert.ok(2 * Math.acos(Math.min(1, Math.abs(out.quaternion.dot(racket0.quaternion)))) < 0.3 * DEG, 'the slow drift is not the racket');
  // the hands come apart fast (30 deg in a frame): let go
  th2.update(1 / 72, racket0, pose(off0.position, new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), 40 * DEG).multiply(off0.quaternion)), mq, true);
  assert.ok(!th2.engaged);
});

// A minimal game for HumanShell: what update() reads.
function fakeGame(over = {}) {
  const racket = { mountQuaternion: mountPose('right', { pitchDeg: -25 }).quaternion, valid: true, pose: { position: V(0, 1, 12) } };
  return {
    spawnRequest: null,
    playerBounds: { minX: -6, maxX: 6, minZ: 0.35, maxZ: 17 },
    rigJumped() {},
    spawnDone() {},
    assist: 'full',
    nearIsHuman: true,
    state: 'ready',
    lastHitBy: null,
    ballHeld: null,
    toss: { holding: false },
    ball: { active: false, state: { position: V(0, 1, 0), velocity: V(0, 0, 0) } },
    racket,
    ...over,
  };
}

function xrFrame(hand, racketGrip, offGrip, stick = null) { // (stick: the one that moves you, the left one)
  const off = hand === 'right' ? 'left' : 'right';
  const mk = (g, s) => ({ tracked: !!g, grip: g || pose(V(0, 0, 0)), aim: { valid: false }, stick: s, trigger: 0, squeeze: 0, thumb: false });
  const xr = {
    head: { position: V(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true },
    hands: { [hand]: mk(racketGrip, { x: 0, y: 0 }), [off]: mk(offGrip, { x: 0, y: 0 }) },
  };
  if (stick) xr.hands.left.stick = stick;
  return xr;
}

test('HumanShell: Two-handed hands the game the fused racket and tells the presenter; One-handed and a held ball never do', () => {
  for (const hand of ['right', 'left']) {
    const game = fakeGame();
    game.racket.mountQuaternion = mountPose(hand, { pitchDeg: -25 }).quaternion;
    const shell = new HumanShell(new THREE.Group(), { settings: { hand, backhand: 'two' } });
    const r = pose(V(0.2, 1.0, -0.3), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.4, 0)));
    const o = offOnHandle(r, game.racket.mountQuaternion);
    let inp;
    for (let i = 0; i < 12; i++) inp = shell.update(1 / 72, xrFrame(hand, r, o), game);
    assert.equal(inp.twoHand, 1, `${hand}: on the handle`);
    assert.equal(inp.racketGrip, shell._fusedW);
    // the ball in the off hand (serving): lets go
    game.ballHeld = NEAR;
    game.toss.holding = true;
    for (let i = 0; i < 12; i++) inp = shell.update(1 / 72, xrFrame(hand, r, o), game);
    assert.equal(inp.twoHand, 0);
    game.ballHeld = null;
    game.toss.holding = false;
    shell.applySettings({ backhand: 'one' });
    for (let i = 0; i < 12; i++) inp = shell.update(1 / 72, xrFrame(hand, r, o), game);
    assert.equal(inp.twoHand, 0);
    assert.notEqual(inp.racketGrip, shell._fusedW);
  }
});

test('presenter: the off hand is drawn wrapped round the handle above the racket hand while two-handed', () => {
  const scene = new THREE.Scene();
  const world = { scoreboard: Object.assign(new THREE.Object3D(), { userData: { size: { width: 4, height: 2 } } }), update() {}, addBounceMark() {}, cheer() {} };
  for (const hand of ['right', 'left']) {
    const presenter = new Presenter({ scene, world, settings: { hand } });
    const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', hand });
    presenter.setGame(game);
    presenter.introEnabled = false;
    const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
    const grip = pose(V(0.3, 1.0, 11.6), new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 0.4, 0)));
    for (let i = 0; i < 3; i++) game.racket.update(grip, 1 / 72);
    const offGrip = pose(V(-0.3, 1.0, 11.6));
    const inp = { racketGrip: grip, offGrip, off: { trigger: 0, squeeze: 0, thumb: false }, racketButtons: { trigger: 0, squeeze: 0 }, twoHand: 1 };
    presenter.update(1 / 72, camera, inp);
    assert.ok(presenter.offGripHand.visible && !presenter.offHand.visible, `${hand}: the grip hand shows`);
    // it sits TWO_HAND.above up the handle from the racket hand
    const off = hand === 'right' ? 'left' : 'right';
    const expect = new THREE.Matrix4().multiplyMatrices(game.racket.pose.matrix, twoHandViewMatrix(gripHandMount(off, { rollDeg: 0, offsetMm: game.racket.trims.offsetMm })));
    const p = V(0, 0, 0).setFromMatrixPosition(presenter.offGripHand.matrix);
    assert.ok(p.distanceTo(V(0, 0, 0).setFromMatrixPosition(expect)) < 1e-9);
    const rh = V(0, 0, 0).setFromMatrixPosition(presenter.gripHand.matrix);
    assert.ok(Math.abs(p.distanceTo(rh) - TWO_HAND.above) < 1e-6, `${p.distanceTo(rh).toFixed(3)} m above the racket hand`);
    // half-way in: the off hand slides from its controller toward the handle
    inp.twoHand = 0.25;
    presenter.update(1 / 72, camera, inp);
    assert.ok(presenter.offHand.visible && !presenter.offGripHand.visible);
    const d0 = offGrip.position.distanceTo(p);
    assert.ok(presenter.offHand.position.distanceTo(p) < 0.6 * d0, 'half-way to the handle');
    inp.twoHand = 0;
    presenter.update(1 / 72, camera, inp);
    assert.ok(presenter.offHand.position.equals(offGrip.position), 'one-handed: at its controller');
  }
});

// ---------------------------------------------------------------- side-step

test('Assisted side-step: sideways toward the incoming ball while the stick is idle, never otherwise, mirrored for a left-hander', () => {
  for (const hand of ['right', 'left']) {
    const hs = hand === 'left' ? -1 : 1;
    const run = (over, settings = {}, stick = { x: 0, y: 0 }, frames = 72) => {
      const game = fakeGame({ state: 'live', lastHitBy: FAR, ...over });
      game.ball = { active: true, state: { position: V(1.5 * hs, 1.2, -6), velocity: V(0, 0, 14) } }; // its line: 1.5 m to your racket side
      // (closing pass: the side-step is Assisted's when Auto-move is off; Auto-move now works on Assisted at its setting)
      const shell = new HumanShell(new THREE.Group(), { settings: { hand, sidestep: true, autoMove: 'off', ...settings } });
      const x0 = shell.headWorld(V(0, 0, 0)).x;
      let maxV = 0;
      for (let i = 0; i < frames; i++) {
        // the racket hand in front of you (no preparation), or held to one side (over.prep)
        game.racket.pose.position.set(shell.headWorld(V(0, 0, 0)).x + (over.prep || 0) * hs, 1, 0);
        shell.update(1 / 72, xrFrame(hand, pose(V(0.3, 1, -0.3)), pose(V(-0.3, 1, -0.3)), stick), game);
        maxV = Math.max(maxV, Math.abs(shell.loco.velocity.x));
        assert.equal(shell.loco.velocity.z, 0, 'sideways only');
      }
      return { dx: shell.headWorld(V(0, 0, 0)).x - x0, maxV, shell };
    };
    // the forehand: the head ends SIDESTEP.side to the off side of the ball's line
    const r = run({}, {}, undefined, 200);
    const goal = (1.5 - SIDESTEP.side) * hs;
    assert.ok(Math.abs(r.dx - goal) < SIDESTEP.minErr + 0.02, `${hand}: ${r.dx.toFixed(2)} m, goal ${goal.toFixed(2)}`);
    assert.ok(r.maxV <= SIDESTEP.speed + 1e-9, `at most ${SIDESTEP.speed} m/s`);
    // the racket taken back on the backhand side: the backhand's spot
    const bh = run({ prep: -0.5 }, {}, undefined, 200);
    assert.ok(Math.abs(bh.dx - (1.5 + SIDESTEP.side) * hs) < SIDESTEP.minErr + 0.02, `${hand} backhand: ${bh.dx.toFixed(2)} m`);
    // off by default, off on Light / Simulation, off for your own ball
    assert.equal(run({}, { sidestep: false }).dx, 0);
    assert.equal(run({ assist: 'light' }).dx, 0);
    assert.equal(run({ lastHitBy: NEAR }).dx, 0);
    // the stick overrides it
    const s = run({}, {}, { x: 0, y: -0.5 }, 10);
    assert.ok(!s.shell.sidestepping);
  }
});

// ------------------------------------------------------------- Measure me

test('Measure me: eye height and reach, refusals, and what they change (toss height, the seated lift)', () => {
  assert.deepEqual(measurePlayer(1.68, 2.2), { ok: true, eyeHeight: 1.68, reach: 0.52 });
  assert.equal(measurePlayer(1.1, 1.7).ok, false, 'sitting');
  assert.equal(measurePlayer(1.7, 1.75).ok, false, 'the arm is not up');
  assert.equal(measurePlayer(NaN, 2).ok, false);
  assert.equal(contactAboveEyes(0), IDEAL_TOSS.contactAboveHead);
  assert.ok(contactAboveEyes(0.65) > contactAboveEyes(0.4));
  // the Assisted toss falls through the measured contact height (both hands)
  for (const side of [1, -1]) {
    const head = V(1, 1.6, 12.3);
    const from = V(1 - 0.24 * side, 1.0, 12.0);
    const apexOf = (cah) => {
      const v = idealToss(from, head, V(0, 0, -1), side, V(), cah);
      return from.y + (v.y * v.y) / (2 * GRAVITY);
    };
    const base = apexOf(0);
    for (const reach of [0.4, 0.7]) {
      const cah = contactAboveEyes(reach);
      const d = apexOf(cah) - base;
      assert.ok(Math.abs(d - (cah - IDEAL_TOSS.contactAboveHead)) < 0.04, `reach ${reach}: the apex moves ${d.toFixed(2)} m`);
    }
  }
  // the game passes it to the toss (a trigger click on Assisted)
  const game = new TennisGame({ seed: 2, nearPlayer: 'human', assist: 'full', reach: 0.7 });
  assert.equal(game.reach, 0.7);
  game.configure({ reach: 0 });
  assert.equal(game.reach, 0);
  const t = new ServeToss({ hand: 'left' });
  t.arm();
  const head = V(1, 1.6, 12.3);
  let ev = null;
  for (let i = 0; i < 40 && !ev; i++) ev = t.update(1 / 72, pose(V(0.76, 1.0, 12.0)), { trigger: i > 0 && i < 20 ? 1 : 0, squeeze: 0 }, { ideal: true, racketSide: 1, headWorld: head, forwardDir: V(0, 0, -1), contactAboveHead: contactAboveEyes(0.75) });
  const apex = ev.position.y + (ev.velocity.y * ev.velocity.y) / (2 * GRAVITY);
  assert.ok(apex > head.y + IDEAL_TOSS.contactAboveHead + IDEAL_TOSS.apexAboveContact + 0.15, 'a long reach: a higher toss');
  // seated: lifted to the measured eye height, else SEATED_EYE
  const shell = new HumanShell(new THREE.Group(), { settings: { stance: 'seated', eyeHeight: 1.75 } });
  assert.equal(shell.seatedEye, 1.75);
  shell.applySettings({ eyeHeight: 0 });
  assert.equal(shell.seatedEye, SEATED_EYE);
});

// ------------------------------------------------------- split-step tick

test('split-step tick: a faint pulse in the off hand as the opponent hits, only when it is on', () => {
  const scene = new THREE.Scene();
  const world = { scoreboard: Object.assign(new THREE.Object3D(), { userData: { size: { width: 4, height: 2 } } }), update() {}, addBounceMark() {}, cheer() {} };
  for (const hand of ['right', 'left']) {
    const pulses = [];
    const presenter = new Presenter({ scene, world, pulse: (h, intensity, ms) => pulses.push({ h, intensity, ms }), settings: { hand, splitCue: true } });
    const game = new TennisGame({ seed: 4, nearPlayer: 'human', difficulty: 'rookie', hand });
    presenter.setGame(game);
    presenter.introEnabled = false;
    const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
    presenter.update(1 / 72, camera, null);
    pulses.length = 0;
    const hit = { type: 'hit', by: FAR, position: V(0, 1, -11), speed: 20, spin: V(), topspin: 0, sidespin: 0, quality: 'centre', serve: false, human: false };
    game.events.push(hit);
    presenter.update(1 / 72, camera, null);
    assert.deepEqual(pulses, [{ h: hand === 'right' ? 'left' : 'right', intensity: SPLIT_CUE.intensity, ms: SPLIT_CUE.ms }]);
    presenter.splitCue = false;
    pulses.length = 0;
    game.events.push({ ...hit });
    presenter.update(1 / 72, camera, null);
    assert.equal(pulses.length, 0);
  }
});

// ------------------------------------------------------------- allocation

test('HumanShell.update allocates nothing per frame with the two-handed grip engaged and the side-step running', async () => {
  const { spawnSync } = await import('node:child_process');
  const { ALLOC_FLAGS } = await import('./helpers/allocFlags.js');
  const script = `
    import * as THREE from 'three';
    import { HumanShell } from './src/game/humanShell.js';
    import { mountPose } from './src/racket/racketRig.js';
    import { FAR } from './src/core/constants.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const mq = mountPose('right', { pitchDeg: -25 }).quaternion;
    const game = { spawnRequest: null, playerBounds: { minX: -6, maxX: 6, minZ: 0.35, maxZ: 17 }, rigJumped() {}, spawnDone() {}, assist: 'full', nearIsHuman: true, state: 'live', lastHitBy: FAR, ballHeld: null, toss: { holding: false },
      ball: { active: true, state: { position: new THREE.Vector3(1.5, 1.2, -9), velocity: new THREE.Vector3(0, 0, 14) } },
      racket: { mountQuaternion: mq, valid: true, pose: { position: new THREE.Vector3(0, 1, 0) } } };
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', backhand: 'two', sidestep: true, autoMove: 'off' } });
    const rq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.4, 0));
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(mq).applyQuaternion(rq);
    const mk = (p, q) => ({ tracked: true, grip: { position: p, quaternion: q }, aim: { valid: false }, stick: { x: 0, y: 0 }, trigger: 0, squeeze: 0, thumb: false });
    const rp = new THREE.Vector3(0.2, 1.0, -0.3);
    const xr = { head: { position: new THREE.Vector3(0, 1.7, 0), quaternion: new THREE.Quaternion(), yaw: 0, tracked: true },
      hands: { right: mk(rp, rq), left: mk(rp.clone().addScaledVector(up, 0.1), rq.clone()) } };
    let k = 0;
    const frame = () => {
      k++;
      xr.hands.right.grip.position.x = 0.2 + 0.001 * (k & 7);
      game.ball.state.position.z = -9 + (k & 63) * 0.01; // the ball stays far: the side-step keeps running
      shell.rig.position.x = 0; // and keeps somewhere to go
      return shell.update(1 / 72, xr, game);
    };
    const per = () => { upd(); M[0] = buf[I]; for (let i = 0; i < 20000; i++) frame(); upd(); M[1] = buf[I]; return (M[1] - M[0]) / 20000; };
    for (let i = 0; i < 3; i++) per();
    let m = Infinity; for (let i = 0; i < 4; i++) { gc(); const x = per(); if (x >= 0 && x < m) m = x; }
    const inp = frame();
    console.log(JSON.stringify({ bytes: m, twoHand: inp.twoHand, sidestepping: shell.sidestepping }));`;
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.equal(r.twoHand, 1, 'two-handed');
  assert.ok(r.sidestepping, 'side-stepping');
  assert.ok(r.bytes < 32, `${r.bytes} B a frame`);
});

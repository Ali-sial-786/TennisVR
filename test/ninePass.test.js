// The 9 of 10 pass (docs/dev/STATUS.md "9 of 10: fast swings, gliding, the Beginner's step"):
//   1. the racket's velocity at the contact's own moment, fast swings
//   2. Auto-move takes you back after a shot only from far out; the comfort question on the first card
//   3. the Beginner steps up for a player who wins nearly every point, back when you lose; a wild swing can miss
//   4. Easy's pace at the soft end; slice lobs underspun; Pro's and Legend's first serves' spin
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
installFakeDom();
const { RacketRig, gripPoseForRacket } = await import('../src/racket/racketRig.js');
const { computeScrew, makeScrew, screwPoseAt } = await import('../src/racket/racketPhysics.js');
const { HEAD_CENTER_Y } = await import('../src/racket/racketSpec.js');
const { mulberry32 } = await import('../src/ai/random.js');
const { ASSIST, assistShot, assistConfig, wildness, WILD_SWING, swingPace } = await import('../src/game/assist.js');
const { Coach, COACH } = await import('../src/game/coach.js');
const { PROFILES, resolveProfile, stepUpEdit, EASY_OPPONENT } = await import('../src/ai/profiles.js');
const { AIPlayer } = await import('../src/ai/aiPlayer.js');
const { TennisGame } = await import('../src/game/game.js');
const { HumanShell, AUTO_MOVE_HYBRID } = await import('../src/game/humanShell.js');
const { Warmup, readyText } = await import('../src/ui/tutorial.js');
const { playSession, POPULATION } = await import('./helpers/population.js');
const { spinComponents } = await import('../src/physics/flight.js');
const { flyFirstBounce } = await import('../src/physics/shotSolver.js');
const { FAR } = await import('../src/core/constants.js');

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
function landsOut(from, o) {
  const f = flyFirstBounce(from, o.velocity, o.spin, {});
  return !f.landed || Math.abs(f.x) > 4.115 + 0.033 || -f.z > 11.885 + 0.033 || !(f.netClearance > 0);
}
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];

test('1. the racket velocity at the contact, 25 and 35 m/s, 1 mm / 0.2 deg of noise: under 4 deg and 1 % off at the median, 36-90 Hz; no contact lost to it', () => {
  const rng = mulberry32(5);
  const g = () => Math.sqrt(-2 * Math.log(rng() + 1e-9)) * Math.cos(2 * Math.PI * rng());
  const axis = V(0.2, 1, 0).normalize();
  const turn = (a, x) => new THREE.Quaternion().setFromAxisAngle(a, x);
  for (const hz of [36, 72, 90]) {
    for (const v of [25, 35]) {
      // a shoulder's bell-shaped swing with a forearm roll (the turn at t: the bell's integral)
      const rad = 0.55 + HEAD_CENTER_Y;
      const sig = 0.05;
      const th = (t) => {
        const x = t / (sig * Math.SQRT2);
        return (v / rad) * sig * Math.sqrt(Math.PI / 2) * Math.sign(x) * Math.sqrt(1 - Math.exp((-x * x * (4 / Math.PI + 0.147 * x * x)) / (1 + 0.147 * x * x)));
      };
      const at = (t) => {
        const a = th(t);
        const q = turn(axis, a).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2))).multiply(turn(V(0, 1, 0), 0.6 * a));
        return { p: V(1, 0, 0).applyAxisAngle(axis, a).multiplyScalar(0.55), q };
      };
      const head = (t) => {
        const X = at(t);
        return V(0, HEAD_CENTER_Y, 0).applyQuaternion(X.q).add(X.p);
      };
      const dir = [];
      const speed = [];
      for (let k = 0; k < 160; k++) {
        const rig = new RacketRig({ hand: 'right' });
        const tau = rng(); // the contact this far into its frame, within 15 ms of the swing's peak
        const tc = (rng() - 0.5) * 0.03;
        for (let i = -12; i <= 0; i++) {
          const X = at(tc + (1 - tau + i) / hz);
          const grip = gripPoseForRacket(new THREE.Matrix4().compose(X.p, X.q, V(1, 1, 1)), 'right', rig.trims);
          for (const c of ['x', 'y', 'z']) grip.position[c] += 0.001 * g();
          grip.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.0035 * g(), 0.0035 * g(), 0.0035 * g())));
          rig.update(grip, 1 / hz);
        }
        const p = V();
        const q = new THREE.Quaternion();
        screwPoseAt(computeScrew(rig.prevPose, rig.pose, makeScrew()), tau, p, q);
        const sweet = V(0, HEAD_CENTER_Y, 0).applyQuaternion(q).add(p);
        const real = head(tc + 1e-5).sub(head(tc - 1e-5)).multiplyScalar(5e4);
        const out = V();
        assert.equal(rig.contactVelocity(sweet, tau, out), out);
        dir.push((out.angleTo(real) * 180) / Math.PI);
        speed.push(out.length() / real.length() - 1);
        const face = V(0, 0, 1).applyQuaternion(q);
        if (real.dot(face) < 0) face.negate();
        assert.ok(out.dot(face) > 0, 'the strings still meet the ball');
      }
      assert.ok(median(dir) < 4, `${v} m/s at ${hz} Hz: ${median(dir).toFixed(1)} deg`);
      assert.ok(Math.abs(median(speed)) <= 0.01, `${v} m/s at ${hz} Hz: ${(100 * median(speed)).toFixed(1)} %`);
    }
  }
});

const RT = { TennisGame, HumanShell, Warmup, Presenter: null, fakeCanvas };
const session = (name, seed, difficulty, opts = {}) => playSession(POPULATION.find((p) => p.name === name), RT, { seed, assist: 'easy', difficulty, lesson: false, drillBalls: 0, presenter: false, maxMinutes: 60, format: 'three', points: 48, ...opts });

test('2. after your shot Auto-move takes you back only from far out: an able first-timer is moved for under a third of the live play against Club, the contact kept', () => {
  assert.ok(AUTO_MOVE_HYBRID.back.minDist >= 4 && AUTO_MOVE_HYBRID.backEasy.minDist >= 4);
  let live = 0;
  let moving = 0;
  let swings = 0;
  let contacts = 0;
  for (const seed of [31, 32, 33, 34, 35, 36]) {
    let sh = null;
    const r = session('able first-timer', seed, 'club', {
      onShell: (s) => { sh = s; },
      onFrame: (game) => {
        if (game.state !== 'live') return;
        live++;
        const A = sh._auto;
        if (A.mode !== 'none' && A.mode !== 'blink' && Math.hypot(sh._drift.x, sh._drift.z) > 0.05) moving++;
      },
    });
    swings += r.match.swings;
    contacts += r.match.contacts;
  }
  assert.ok(moving / live <= 0.34, `moved ${((100 * moving) / live).toFixed(0)} % of the live play (it was 48 %)`);
  assert.ok(contacts / swings >= 0.97, `contact ${((100 * contacts) / swings).toFixed(0)} %`);
});

test('2. the first card also asks the easily motion-sick: A / X there, blinks only (again: back); one trigger still ends it, and nobody else sees a card more', () => {
  const log = [];
  const w = new Warmup({ canvas: fakeCanvas(), actions: { setBlinkOnly: (on) => log.push(on), setHand: (h) => log.push(h) } });
  const f = (o = {}) => ({ game: null, head: V(0, 1.65, 12), rigYaw: 0, spawning: false, trigger: false, triggerHand: null, aPressed: false, eye: 1.65, camera: null, ...o });
  w.start({ hand: 'right', assist: 'easy', ready: true, askMotion: true });
  for (let t = 0; t < 1; t += 1 / 72) w.update(1 / 72, f());
  assert.match(readyText('hand', { motion: 'ask' }).body, /motion-sick\? A \/ X/);
  w.update(1 / 72, f({ aPressed: true }));
  w.update(1 / 72, f({ aPressed: true }));
  w.update(1 / 72, f({ aPressed: true }));
  assert.deepEqual(log, [true, false, true]);
  for (const motion of ['ask', 'set']) for (const nudge of [false, true]) {
    w.readyMotion = motion;
    w.readyNudge = nudge;
    w._paint();
    assert.ok(w.lastBottom <= w.canvas.height - 62 - 8, `${motion}: text to ${w.lastBottom} px`);
  }
  w.update(1 / 72, f({ triggerHand: 'right' }));
  assert.equal(log.at(-1), 'right');
  assert.equal(w.readyPhase, 'confirm');
  // not asked (Auto-move off, or a Play style without it): A / X does nothing
  log.length = 0;
  w.start({ hand: 'right', assist: 'off', ready: true });
  for (let t = 0; t < 1; t += 1 / 72) w.update(1 / 72, f());
  w.update(1 / 72, f({ aPressed: true }));
  assert.deepEqual(log, []);
  assert.doesNotMatch(readyText('hand').body, /motion/);
});

test('3. the coach`s step: up while you win nearly everything and meet the ball near the strings, down when you lose, never for a novice; back to 0 with another opponent', () => {
  const play = (c, points, pull) => {
    for (const won of points) {
      for (let k = 0; k < 2; k++) {
        c.noteBall(true);
        c.notePull(pull);
      }
      c.notePoint(won);
      c.reliefStep(null, false);
      const was = c.step;
      c.stepStep(true);
      assert.ok(Math.abs(c.step - was) <= COACH.step.rate + 1e-9, 'a step at a time');
    }
  };
  const W = Array(9).fill(true);
  const c = new Coach();
  play(c, W, 0.15);
  assert.equal(c.step, 1, 'an able player who took nine running');
  play(c, [false], 0.15);
  assert.equal(c.step, 1, 'one lost point is no reason');
  play(c, [false, false, false, false], 0.15);
  assert.equal(c.step, 0, 'losing: all the way back, within four points');
  const n = new Coach();
  play(n, W, 0.5);
  assert.equal(n.step, 0, 'a novice`s lucky run: Easy brought the ball half a metre each time');
  play(c, W, 0.15);
  c.reliefReset();
  assert.equal(c.step, 0);
  // its harder play holds the offer of the next opponent back from nobody: two of the last eight lost to a Beginner a step up
  const change = { style: 'easy', difficulty: 'rookie', changeEnds: true };
  const mixed = [...Array(6).fill(true), false, true, false, true];
  const up = new Coach();
  play(up, mixed, 0.15);
  assert.ok(up.step > 0 && up.afterGame({ ...change }).difficulty === 'club', 'offered');
  const flat = new Coach();
  play(flat, mixed, 0.5);
  assert.ok(flat.step === 0 && flat.afterGame({ ...change }) === null, 'two lost to the plain Beginner: not yet');
});

test('3. the Beginner a step up lies between itself and Club on Easy in everything; on Easy an able first-timer and a sloppy club player win 75-92 % against it, a novice his 75', () => {
  const R = PROFILES.rookie;
  const C = resolveProfile('club', 'hard', EASY_OPPONENT.club);
  let last = R;
  for (const k of [0.25, 0.5, 0.75, 1]) {
    const p = resolveProfile('rookie', 'hard', stepUpEdit(k));
    for (const get of [(q) => q.maxSpeed, (q) => q.shots.forehand.speed[0], (q) => q.shots.backhand.spin[0], (q) => -q.reaction[0], (q) => -q.err.dir]) {
      assert.ok(get(p) > get(last) && get(p) <= get(C) + 1e-9, `${k}: ${get(last)} < ${get(p)} <= ${get(C)}`);
    }
    assert.ok(p.human && p.human.sitter.p < last.human.sitter.p);
    last = p;
  }
  // at the quarters only, and none of it off the step
  const ai = new AIPlayer({ side: FAR, skill: 'rookie', rng: mulberry32(1) });
  ai.setStep(0.25);
  assert.ok(ai.prof.maxSpeed > R.maxSpeed);
  ai.setStep(0);
  assert.equal(JSON.stringify(ai.prof), JSON.stringify(resolveProfile('rookie', 'hard')));
  const won = (name, seeds) => {
    let w = 0;
    let n = 0;
    for (const seed of seeds) {
      const m = session(name, seed, 'rookie').match;
      w += m.won;
      n += m.points;
    }
    return w / n;
  };
  for (const name of ['able first-timer', 'club player (sloppy)']) {
    const w = won(name, [41, 42, 43, 44, 45, 46]);
    assert.ok(w >= 0.75 && w <= 0.92, `${name} won ${(100 * w).toFixed(0)} % (it was 98-100 %)`);
  }
  const nov = won('novice', [41, 42, 43, 44, 45, 46, 47, 48, 49, 50]);
  assert.ok(nov >= 0.69 && nov <= 0.82, `novice ${(100 * nov).toFixed(0)} %`);
});

test('3. from Club up a wild swing keeps some of its own way and can go out; under WILD_SWING.head never, and never against the Beginner', () => {
  assert.equal(wildness(12), 0);
  assert.equal(wildness(WILD_SWING.head[0]), 0);
  assert.ok(wildness(20) > 0);
  const from = V(1, 1, 11.5);
  const cfg = assistConfig('easy');
  const rng = mulberry32(9);
  const outs = (hs, ownErrs) => {
    let out = 0;
    for (let k = 0; k < 300; k++) {
      const head = V((rng() - 0.5) * 0.8, 0.2 + 0.5 * rng(), -1).normalize().multiplyScalar(hs);
      const vel = V((rng() - 0.5) * 1.2, (rng() - 0.3) * 0.9, -1).normalize().multiplyScalar(hs * 1.3);
      const o = assistShot(cfg, { from, velocity: vel, spin: V((rng() - 0.5) * 300, 0, 0), head, clean: false, serve: null, own: 0, ownErrs });
      if (o.target && o.own > 0) {
        // (an error: the ball flies on past the line it was heading for)
        out += landsOut(from, o) ? 1 : 0;
      }
    }
    return out / 300;
  };
  assert.equal(outs(10, true), 0, 'a normal swing');
  assert.equal(outs(15.9, true), 0, 'a hard one');
  assert.equal(outs(25, false), 0, 'against the Beginner');
  const wild = outs(25, true);
  assert.ok(wild > 0.01 && wild < 0.3, `wild: ${(100 * wild).toFixed(0)} % out`);
});

test('4. Easy: a gentle swing sends a gentler ball (10 m/s: under 95 km/h), a harder one always a faster; it still lands in and deep', () => {
  const A = ASSIST.easy.aim;
  const kmh = (h) => 3.6 * Math.max(A.pace[0], Math.min(A.pace[1], swingPace(A, h)));
  assert.ok(kmh(3) <= 63.5 && kmh(10) <= 95 && kmh(20) >= 120);
  assert.ok(kmh(10) / kmh(6) > 1.3 && kmh(20) / kmh(6) > 1.7, 'soft and hard differ more (it was 1.25 and 1.57)');
  for (const hs of [2, 4, 6, 8, 10, 12]) {
    const from = V(-1, 0.9, 12.4);
    const o = assistShot(assistConfig('easy'), { from, velocity: V(0, 2, -hs), spin: V(), head: V(0, 0.2 * hs, -hs), clean: false, serve: null });
    const f = flyFirstBounce(from, o.velocity, o.spin, {});
    assert.ok(!landsOut(from, o) && -f.z > 6.4, `${hs} m/s lands ${(-f.z).toFixed(1)} m past the net`);
  }
});

test('4. against a person a slice lob is underspun; Pro`s and Legend`s first serves turn ~2000 rpm at the median', () => {
  const RPM = 60 / (2 * Math.PI);
  const spins = { pro: [], legend: [] };
  let lobs = 0;
  let wrong = 0;
  for (const skill of ['pro', 'legend']) {
    for (const seed of [3, 7, 11]) {
      const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface: 'hard', sets: 1, seed });
      game.far.setVsPerson(true); // (as the game does when you play; between two CPUs they are as before, pinned)
      game.nearAI.setVsPerson(true);
      while (game.time < 420 && game.state !== 'matchOver') {
        game.step(1 / 90, null);
        for (const e of game.events) {
          if (e.type !== 'hit') continue;
          const s = game.ball.state;
          if (e.serve) {
            if (game.serveNumber !== 2) spins[skill].push(s.spin.length() * RPM);
          } else if (e.stroke === 'slice') {
            const p = e.by === FAR ? game.far : game.nearAI;
            if (p && p._intent && p._intent.kind === 'lob' && !p.lastHit.mishit) {
              lobs++;
              if (spinComponents(s.velocity, s.spin, {}).topspin > 0) wrong++;
            }
          }
        }
        game.events.length = 0;
      }
    }
    const m = median(spins[skill]);
    assert.ok(m >= 1850 && m <= 2700, `${skill}: ${m.toFixed(0)} rpm`);
  }
  assert.ok(lobs >= 1, `${lobs} slice lobs`);
  assert.equal(wrong, 0, `${wrong} of ${lobs} slice lobs left with topspin`);
});

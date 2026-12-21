// Round 7: Easy's contact feel (src/game/contactFeel.js, src/game/easyHit.js
// C.closest / C.tossClosing, the presenter's hit frame; docs/dev/reports/
// easy-mode.md "Round 7: contact feel") and the smaller round-7 items in the
// same area (Approach + volley with Auto-move, the drill's first-ball
// instruction after the menu, the coach's timing probe on other swing shapes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { spawnSync } from 'node:child_process';
import { installFakeDom } from './helpers/fakeDom.js';
import { ALLOC_FLAGS } from './helpers/allocFlags.js';
import { playCell, summarizeCell } from './helpers/assistStats.js';
import { NoviceHuman, NOVICE_VARIANTS } from './helpers/sloppyHuman.js';
import { TennisGame } from '../src/game/game.js';
import { HumanShell, AUTO_MOVE } from '../src/game/humanShell.js';
import { ASSIST } from '../src/game/assist.js';
import { EasyHit } from '../src/game/easyHit.js';
import { ContactFeel, FEEL, FEEL_SLOTS } from '../src/game/contactFeel.js';
import { DRILL } from '../src/game/drill.js';
import { RacketRig, gripPoseForRacket } from '../src/racket/racketRig.js';
import { HEAD_CENTER_Y, SWEET_SPOT_Y, RACKET } from '../src/racket/racketSpec.js';
import { BALL, NEAR, FAR } from '../src/core/constants.js';

installFakeDom();
const { Presenter, DRILL_INTRO } = await import('../src/game/presenter.js');

const dt = 1 / 72;
const fakeWorld = () => ({ scoreboard: new THREE.Object3D(), update() {}, addBounceMark() {}, cheer() {}, hideLandingRing() {}, showLandingRing() {}, addDust() {} });
const pctl = (a, q) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.round(q * (s.length - 1)))];
};

// The novice through the real pipeline with the REAL presenter after every
// step (the brief's measure, as test/round6Fixes.test.js test 3 drives it):
// per contact, the drawn ball's hit-frame discontinuity |D(N) - (D(N-1) +
// (D(N-1) - D(N-2)))|, and where the hit frame drew it against the drawn strings.
function feelRun(opts) {
  const recs = [];
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  const tweak = (game) => {
    const p = new Presenter({ scene: new THREE.Scene(), world: fakeWorld(), audio: null, settings: { hand: game.hand, assist: game.assist } });
    p.setGame(game);
    p.vr = true;
    const D = [];
    let pending = null;
    const step = game.step.bind(game);
    game.step = (h, inp) => {
      const from = game.events.length;
      step(h, inp);
      const evs = game.events.slice(); // (the presenter consumes the events; playCell still needs them)
      p.update(h, camera, inp);
      game.events.length = 0;
      for (const e of evs) game.events.push(e);
      const vis = p.ballView.mesh.visible;
      D.push(vis ? p.ballView.mesh.position.clone() : null);
      if (D.length > 4) D.shift();
      if (pending) {
        recs.push(pending);
        pending = null;
      }
      for (let i = from; i < game.events.length; i++) {
        const e = game.events[i];
        if (e.type === 'hit' && e.human && !e.dead && D.length >= 3 && D[0] && D[1] && D[2]) {
          const [a, b, c] = D.slice(-3);
          const disc = c.distanceTo(b.clone().multiplyScalar(2).sub(a));
          const strings = new THREE.Vector3(0, HEAD_CENTER_Y, 0).applyMatrix4(game.racket.pose.matrix);
          pending = { serve: !!e.serve, disc, snap: e.snap ? e.snap.length() : 0, toStrings: c.distanceTo(strings) };
        }
      }
    };
  };
  const S = playCell({ ...opts, player: 'novice', tweak });
  return { S, recs };
}

test('the hit frame: the drawn ball no longer jumps onto the strings (the brief: <= 0.15 m p90, <= 0.35 m max), and it is drawn on them', () => {
  const { S, recs } = feelRun({ assist: 'easy', difficulty: 'rookie', points: 60, seed: 7, variant: 'base' });
  const g = recs.filter((r) => !r.serve);
  const sv = recs.filter((r) => r.serve);
  assert.ok(g.length >= 150 && sv.length >= 20, `${g.length} groundstrokes, ${sv.length} serves`);
  const d = g.map((r) => r.disc);
  const snap = g.map((r) => r.snap);
  // (before round 7 the discontinuity was the snap itself: median 0.48, p90 0.92, max 1.35 m)
  assert.ok(pctl(snap, 0.9) > 0.6, `the novice still misses the strings by up to a metre (snap p90 ${pctl(snap, 0.9).toFixed(2)} m)`);
  assert.ok(pctl(d, 0.9) <= 0.15, `groundstrokes: p90 ${pctl(d, 0.9).toFixed(3)} m`);
  assert.ok(Math.max(...d) <= 0.35, `groundstrokes: max ${Math.max(...d).toFixed(3)} m`);
  assert.ok(pctl(d, 0.5) <= 0.06, `groundstrokes: median ${pctl(d, 0.5).toFixed(3)} m`);
  // the serve: median small, never a jump over FEEL.jump (a wild miss turns short of the strings)
  const ds = sv.map((r) => r.disc);
  assert.ok(pctl(ds, 0.5) <= 0.1 && Math.max(...ds) <= FEEL.jump + 0.05, `serves: median ${pctl(ds, 0.5).toFixed(3)}, max ${Math.max(...ds).toFixed(3)} m`);
  // drawn ON the drawn strings at the hit frame (the bed: its centre within the FEEL.bed ellipse, a ball's radius off the face)
  const on = g.filter((r) => r.toStrings <= Math.hypot(FEEL.bed[0], FEEL.bed[1]) + BALL.radius + RACKET.stringBed.halfThickness + 0.01).length;
  assert.ok(on / g.length >= 0.95, `on the strings at the hit frame: ${on} of ${g.length}`);
  const m = summarizeCell(S);
  assert.ok(m.contact >= 0.9 && m.landedIn >= 0.97, `contact ${m.contact}, in ${m.landedIn}`);
});

test('the drawn ball is all the presenter changes: a seeded Easy run hashes the same with it drawing every frame', () => {
  const run = (withPresenter) => {
    const hits = [];
    const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
    const tweak = (game) => {
      const p = withPresenter ? new Presenter({ scene: new THREE.Scene(), world: fakeWorld(), audio: null, settings: { hand: 'right', assist: 'easy' } }) : null;
      if (p) {
        p.setGame(game);
        p.vr = true;
      }
      const step = game.step.bind(game);
      game.step = (h, inp) => {
        step(h, inp);
        for (const e of game.events) if (e.type === 'hit') hits.push(`${e.by}${e.position.toArray().join()}${e.speed}`);
        if (p) {
          const evs = game.events.slice();
          p.update(h, camera, inp);
          game.events.length = 0;
          for (const e of evs) game.events.push(e);
        }
      };
    };
    playCell({ assist: 'easy', difficulty: 'rookie', points: 12, seed: 3, player: 'novice', tweak });
    return hits.join('|');
  };
  assert.equal(run(true), run(false));
});

// A racket swinging on an arc about a pivot past a ball: RacketRig fed the grip poses.
function arcRig(t, { w = 9, pivot = new THREE.Vector3(0.1, 1.0, 12.1), r = 0.95, phase = -1.2 } = {}) {
  const th = phase + w * t;
  const Y = new THREE.Vector3(Math.sin(th), 0, -Math.cos(th)); // handle -> tip, horizontal
  const Z = new THREE.Vector3(Math.cos(th), 0, Math.sin(th));
  const X = new THREE.Vector3().crossVectors(Y, Z);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
  const O = pivot.clone().addScaledVector(Y, r - HEAD_CENTER_Y);
  return gripPoseForRacket(new THREE.Matrix4().compose(O, q, new THREE.Vector3(1, 1, 1)), 'right');
}

test("the forecast: Easy's zone run on the racket's arc carried on finds the contact ahead, its time and miss", () => {
  // a 9 rad/s arc (~8.5 m/s at the head) meeting a ball coming at 10 m/s, 0.25 m off the strings' path
  const game = new TennisGame({ seed: 1, assist: 'easy' });
  game.state = 'live';
  game.lastHitBy = FAR;
  game.headWorld.set(0, 1.6, 12.4);
  const rk = new RacketRig({ hand: 'right' });
  const feel = new ContactFeel();
  const C = ASSIST.easy.contact;
  const look = new THREE.Vector3(0, 0, -1);
  // the ball: straight in along z, at the height of the strings' arc
  const at = 0.3; // the arc's head crosses x = 0.55 (its path) about here
  const ball0 = new THREE.Vector3(0.75, 1.0, 12.1 - 0.4 - 10 * at);
  const found = [];
  for (let f = 0; f < 20; f++) {
    const t = f * dt;
    rk.update(arcRig(t), dt);
    game.time = t;
    game.ball.launch(ball0.clone().add(new THREE.Vector3(0, 0, 10 * t)), new THREE.Vector3(0, 0, 10), new THREE.Vector3());
    game._futureOk = false;
    feel.f[FEEL_SLOTS.dt] = dt;
    feel.f[FEEL_SLOTS.found] = 0;
    if (f > 1) feel._forecast(game, rk, C, game.headWorld, look, 1);
    if (feel.f[FEEL_SLOTS.found] > 0) found.push({ t, sc: feel.f[FEEL_SLOTS.sc], m: Math.hypot(feel.f[FEEL_SLOTS.mx], feel.f[FEEL_SLOTS.mx + 1], feel.f[FEEL_SLOTS.mx + 2]) });
  }
  assert.ok(found.length >= 8, `found on ${found.length} frames`);
  // the forecast contact time stays put as the frames go by (within a couple of steps), and the miss is the ~0.2-0.4 m built in
  // (only the frames before that contact: this arc spins on, and the ball is never really hit here)
  const tc = found.filter((x) => x.t < 0.2).map((x) => x.t + x.sc);
  assert.ok(tc.length >= 8, `${tc.length} frames before the contact`);
  assert.ok(Math.max(...tc) - Math.min(...tc) <= 0.05, `contact forecast ${tc.map((x) => x.toFixed(3)).join(' ')}`);
  for (const x of found) assert.ok(x.m > 0.05 && x.m < 0.8, `miss ${x.m.toFixed(2)} m`);
});

test('the offset: bounded across the ball (FEEL.lateral, FEEL.lateralEnd in the last moments) and eased back out with no contact ahead', () => {
  const feel = new ContactFeel();
  const st = { velocity: new THREE.Vector3(0, 0, 12), position: new THREE.Vector3() };
  const game = { time: 0, landing: null };
  const f = feel.f;
  f[FEEL_SLOTS.dt] = dt;
  // a contact 0.3 s ahead, 0.9 m to the side: steer every frame, then the contact vanishes (no swing)
  const off = [];
  for (let k = 0; k < 90; k++) {
    const sc = 0.3 - k * dt;
    if (k < 18) {
      f[FEEL_SLOTS.found] = 1;
      f[FEEL_SLOTS.sc] = sc;
      f[FEEL_SLOTS.td] = sc + 0.5 * dt;
      f[FEEL_SLOTS.mx] = 0.9;
      f[FEEL_SLOTS.mx + 1] = 0;
      f[FEEL_SLOTS.mx + 2] = 0;
      f[17] = sc >= FEEL.endT[0] ? FEEL.lateral : FEEL.lateralEnd; // (update()'s bound)
      feel._steer(st, game);
      f[15] = 1;
    } else {
      f[17] = FEEL.lateral;
      feel._release(st);
    }
    off.push(feel.offset(new THREE.Vector3()).x);
  }
  // the drawn sideways acceleration, frame to frame
  let maxA = 0;
  for (let k = 2; k < off.length; k++) maxA = Math.max(maxA, Math.abs(off[k] - 2 * off[k - 1] + off[k - 2]) / (dt * dt));
  assert.ok(maxA <= FEEL.lateralEnd * 1.05, `drawn lateral acceleration ${maxA.toFixed(1)} m/s^2`);
  assert.ok(off[17] > 0.35, `it came most of the way (${off[17].toFixed(2)} m of 0.9)`);
  assert.ok(Math.abs(off.at(-1)) < 0.03, `eased back out: ${off.at(-1).toFixed(3)} m`);
});

test('Easy takes a ball in the zone where the strings come nearest it (C.closest, waiting at most C.wait), not where the capsule does', () => {
  const C = ASSIST.easy.contact;
  assert.equal(C.closest, true);
  assert.ok(C.wait > 0 && C.wait <= 0.1 && C.tossWait <= 0.25);
  // the same seeded novice with the round-6 rule (the capsule's nearest point) and the round-7 one
  const snaps = (closest) => {
    const S = playCell({ assist: 'easy', difficulty: 'rookie', points: 40, seed: 11, player: 'novice', tweak: (game) => {
      game.assistCfg = { ...game.assistCfg, contact: { ...game.assistCfg.contact, closest } };
    } });
    return { snaps: S.snaps, m: summarizeCell(S) };
  };
  const old = snaps(false);
  const now = snaps(true);
  const p = (a, q) => pctl(a, q).toFixed(2);
  assert.ok(pctl(now.snaps, 0.5) < pctl(old.snaps, 0.5) && pctl(now.snaps, 0.9) < pctl(old.snaps, 0.9), `the snap ${p(old.snaps, 0.5)} / ${p(old.snaps, 0.9)} -> ${p(now.snaps, 0.5)} / ${p(now.snaps, 0.9)} m (median / p90)`);
  assert.ok(now.m.contact >= old.m.contact - 0.03, `contact ${old.m.contact.toFixed(3)} -> ${now.m.contact.toFixed(3)}`);
});

test("your own floating toss: a racket moving away from it (the take-back's first twitch) does not serve it; one moving toward it does", () => {
  const C = ASSIST.easy.contact;
  assert.ok(C.tossClosing !== undefined);
  const serveBy = (dir) => {
    const easy = new EasyHit();
    easy.setZone(C);
    const rk = new RacketRig({ hand: 'right', filter: false });
    const game = { time: 0, ballFutureBuffered: () => false };
    const head = new THREE.Vector3(0, 1.6, 12.4);
    // the float 0.4 m above the eyes, the racket's head a metre below it (the ready position), moving at 1.6 m/s
    const ball = { position: new THREE.Vector3(0.3, 2.0, 11.65), velocity: new THREE.Vector3(0, -0.42, 0) };
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.6);
    for (let f = 0; f < 4; f++) {
      const O = new THREE.Vector3(0.3, 0.55, 11.9).addScaledVector(dir, 1.6 * f * dt);
      rk.update(gripPoseForRacket(new THREE.Matrix4().compose(O, q, new THREE.Vector3(1, 1, 1)), 'right'), dt);
      game.time = (f + 1) * dt;
      if (f < 1) continue;
      const c = easy.test(game, dt, ball, new THREE.Vector3(), rk, head, new THREE.Vector3(0, 0, -1), 1, 1, C, false, false);
      if (c || easy.pending) return true;
    }
    return false;
  };
  assert.equal(serveBy(new THREE.Vector3(0, -0.6, 0.8).normalize()), false, 'the take-back (down and back) does not serve it');
  assert.equal(serveBy(new THREE.Vector3(0, 1, 0)), true, 'up toward it: it serves (or waits for the strings)');
});

test('Approach + volley with Auto-move: after the approach ball you are carried up to the net, the ball to volley comes, and you stay there for it', () => {
  const run = () => {
    const game = new TennisGame({ seed: 7, mode: 'drill', drillPattern: 'volley', drillSpeed: 'medium', difficulty: 'rookie', assist: 'easy', hand: 'right' });
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
    const human = new NoviceHuman({ seed: 1007, hand: 'right' });
    const kinds = { approach: 0, volley: 0 };
    const moved = [];
    let vz = NaN;
    for (let i = 0; i < 72 * 70; i++) {
      const xr = human.update(dt, game, shell);
      const inp = shell.update(dt, xr, game);
      const from = game.events.length;
      game.step(dt, inp);
      human.observe(game.events, from);
      for (let k = from; k < game.events.length; k++) {
        const e = game.events[k];
        if (e.type === 'drillFeed') {
          kinds[e.kind]++;
          if (e.kind === 'volley') {
            assert.ok(game.headWorld.z <= DRILL.volleyFrom, `fed only once you are up (${game.headWorld.z.toFixed(2)} m)`);
            vz = game.headWorld.z;
          } else vz = NaN;
        }
        if (e.type === 'hit' && !e.human && vz === vz && game.lastHitBy === FAR) continue;
        if (e.type === 'hit' && e.human && vz === vz) {
          moved.push(Math.abs(game.headWorld.z - vz));
          vz = NaN;
        }
      }
      game.events.length = 0;
    }
    return { kinds, moved };
  };
  const { kinds, moved } = run();
  assert.ok(kinds.volley >= 4, `balls to volley fed: ${JSON.stringify(kinds)}`);
  assert.ok(moved.length >= 1 && Math.max(...moved) < 0.05, `Auto-move held you at the net for the volley: ${moved.map((x) => x.toFixed(2)).join(' ')}`);
  assert.equal(AUTO_MOVE.volleyUp.z < DRILL.volleyFrom, true);
});

test("the ball machine's first-ball instruction comes back after the menu if the menu cut it short", () => {
  const game = new TennisGame({ seed: 2, mode: 'drill', difficulty: 'rookie', assist: 'easy' });
  const p = new Presenter({ scene: new THREE.Scene(), world: fakeWorld(), audio: null, settings: { hand: 'right', assist: 'easy' } });
  p.setGame(game);
  p.vr = true;
  const camera = new THREE.PerspectiveCamera(90, 1, 0.02, 250);
  game.spawnDone(); // (in place: the machine waits DRILL.firstFeed)
  p._drillIntroDue = true;
  p.update(dt, camera, null);
  assert.equal(p.callout.current && p.callout.current.text, DRILL_INTRO.key, 'shown');
  // the menu opens over it (main.js openMenu: keepCardForLater, then the toast is cleared)
  p.keepCardForLater();
  p.callout.clear();
  p.menuOpen = true;
  game.paused = true;
  for (let i = 0; i < 30; i++) p.update(0, camera, null);
  assert.equal(p.callout.current, null, 'nothing over the menu');
  p.menuOpen = false;
  game.paused = false;
  p.update(dt, camera, null);
  assert.equal(p.callout.current && p.callout.current.text, DRILL_INTRO.key, 'shown again once the menu closed');
});

test("the coach's timing probe reads a sideways chopper and an upward swinger; a 200 ms-late chopper gets its window moved", () => {
  for (const v of ['chopper', 'lobber', 'chopperLate']) {
    const game = new TennisGame({ seed: 7, sets: 3, difficulty: 'rookie', assist: 'easy', coach: 'on' });
    const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right' } });
    const human = new NoviceHuman({ seed: 1007, hand: 'right', sloppy: NOVICE_VARIANTS[v].sloppy });
    const pairs = [];
    const note = game.coach.noteSwing.bind(game.coach);
    game.coach.noteSwing = (err) => {
      const sh = human.shots.filter((s) => s.kind === 'ground' && !s.hold).at(-1);
      if (sh && Number.isFinite(sh.timingErr)) pairs.push(err - sh.timingErr);
      note(err);
    };
    let maxShift = -Infinity;
    for (let i = 0; i < 72 * 300; i++) {
      const xr = human.update(dt, game, shell);
      const inp = shell.update(dt, xr, game);
      const from = game.events.length;
      game.step(dt, inp);
      human.observe(game.events, from);
      game.events.length = 0;
      if (game.coach.shift > maxShift) maxShift = game.coach.shift;
    }
    assert.ok(pairs.length >= 25, `${v}: ${pairs.length} swings read`);
    const med = pctl(pairs, 0.5);
    assert.ok(Math.abs(med) < 0.07, `${v}: measured - scripted median ${med.toFixed(3)} s`);
    if (v === 'chopperLate') assert.ok(maxShift >= 0.08, `${v}: the window moved ${maxShift.toFixed(3)} s late (round 6: ~0.02)`);
  }
});

test('the contact feel allocates nothing per frame: the forecast, the offset, the hit-frame bookkeeping', () => {
  const script = `
    import * as THREE from 'three';
    import { installFakeDom } from './test/helpers/fakeDom.js';
    installFakeDom();
    const { ContactFeel, FEEL_SLOTS, feelStep } = await import('./src/game/contactFeel.js');
    const { TennisGame } = await import('./src/game/game.js');
    const { RacketRig, gripPoseForRacket } = await import('./src/racket/racketRig.js');
    const { HEAD_CENTER_Y } = await import('./src/racket/racketSpec.js');
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const per = (f) => { upd(); M[0] = buf[I]; for (let i = 0; i < 20000; i++) f(); upd(); M[1] = buf[I]; return (M[1] - M[0]) / 20000; };
    const best = (f) => { for (let k = 0; k < 3; k++) per(f); let m = Infinity; for (let k = 0; k < 4; k++) { gc(); const x = per(f); if (x >= 0 && x < m) m = x; } return m; };
    const game = new TennisGame({ seed: 1, assist: 'easy' });
    game.state = 'live'; game.lastHitBy = 'far'; game.ballInPlay = true; game.ballHeld = null;
    game.ball.launch(new THREE.Vector3(0.75, 1, 8), new THREE.Vector3(0, 0, 10), new THREE.Vector3());
    game.headWorld.set(0, 1.6, 12.4);
    const poses = [];
    for (let k = 0; k < 64; k++) {
      const th = -1.2 + 0.12 * k; const Y = new THREE.Vector3(Math.sin(th), 0, -Math.cos(th)); const Z = new THREE.Vector3(Math.cos(th), 0, Math.sin(th)); const X = new THREE.Vector3().crossVectors(Y, Z);
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
      poses.push(gripPoseForRacket(new THREE.Matrix4().compose(new THREE.Vector3(0.1, 1, 12.1).addScaledVector(Y, 0.95 - HEAD_CENTER_Y), q, new THREE.Vector3(1, 1, 1)), 'right'));
    }
    game.racket.update(poses[0], 1 / 72);
    const feel = new ContactFeel();
    const inp = { head: { quaternion: new THREE.Quaternion() } };
    const out = new THREE.Vector3();
    let n = 0, found = 0;
    const DT = new Float64Array([1 / 72]);
    // the scene moving on (the racket's own update is not this test's: it is measured alone and taken off)
    const base = () => {
      n++;
      const k = n % 40;
      game.time = n / 72;
      game.racket.update(poses[k], DT[0]);
      game.ball.state.position.set(0.75, 1.0, 12.1 - 0.4 - 10 * (0.45 - k / 72));
      game.ball.state.velocity.set(0, 0, 10);
    };
    const f1 = () => {
      base();
      feel.f[FEEL_SLOTS.dt] = DT[0];
      if (feelStep(feel, game, inp)) feel.offset(out);
      if (feel.f[FEEL_SLOTS.found] > 0) found++;
      feel.noteDrawn(game.ball.state.position);
    };
    const b0 = best(base);
    const r = best(f1) - b0;
    console.log(JSON.stringify({ r, b0, found }));`;
  const out = spawnSync(process.execPath, [...ALLOC_FLAGS, '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.ok(r.found > 0, 'the scenario forecasts contacts');
  assert.ok(r.r < 1, `contact feel: ${r.r} B a frame`);
});

// Closing pass: visuals and comfort (docs/dev/STATUS.md "Closing pass:
// visuals and comfort"): the comfort vignette never closes in at the shot,
// Auto-move's blink style is a hybrid (short moves glide slowly, long ones
// blink once a ball right after the opponent's contact), the umpire's PA
// cue under each call, and the art changes' budgets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';

installFakeDom();
const { Vignette, VIGNETTE, VIGNETTE_HOLD, vignetteCap, FadeScreen } = await import('../src/player/comfort.js');
const { HumanShell, AUTO_MOVE, AUTO_MOVE_HYBRID } = await import('../src/game/humanShell.js');
const { TennisGame } = await import('../src/game/game.js');
const { NEAR, FAR } = await import('../src/core/constants.js');
const { DEFAULT_SETTINGS } = await import('../src/ui/settings.js');
const { diag } = await import('../src/game/diag.js');
const { NoviceHuman } = await import('./helpers/sloppyHuman.js');

const DT = 1 / 90;

// ------------------------------------------------------------- the vignette --

test('vignette: a hard stop from a sprint never closes it in; only a start from rest does, capped; it eases in', () => {
  const v = new Vignette(null);
  // a sprint at 6 m/s, held: the speed alone
  for (let i = 0; i < 90; i++) v.update(DT, 6, false, false, 0);
  const atSpeed = v.strength;
  // the stop: 40 m/s^2 of deceleration (the stick let go before the shot)
  let s = 6;
  let peak = 0;
  while (s > 0) {
    s = Math.max(0, s - 40 * DT);
    v.update(DT, s, false, false, 40);
    peak = Math.max(peak, v.strength);
  }
  assert.ok(peak <= atSpeed + 1e-9, `the stop never raised it (${atSpeed.toFixed(2)} at speed, ${peak.toFixed(2)} at most while stopping)`);
  // a cut at speed (the velocity turns, the speed stays): no acceleration counts
  const c = new Vignette(null);
  for (let i = 0; i < 60; i++) c.update(DT, 3, false, false, 30);
  assert.ok(c.strength <= c.target(3) + 1e-6, `a cut at 3 m/s: ${c.strength.toFixed(2)}`);
  // a start from rest: the acceleration counts, capped at accelStrength, and eases in (no jump)
  const g = new Vignette(null);
  let sp = 0;
  let prev = 0;
  let maxStep = 0;
  let top = 0;
  for (let i = 0; i < 30; i++) {
    sp = Math.min(2.5, sp + 10 * DT);
    g.update(DT, sp, false, false, 10);
    maxStep = Math.max(maxStep, g.strength - prev);
    prev = g.strength;
    top = Math.max(top, g.strength);
  }
  assert.ok(top > 0.2 && top <= VIGNETTE.accelStrength + 0.05, `a start from rest shows, capped (${top.toFixed(2)})`);
  assert.ok(maxStep <= VIGNETTE.rate * DT + 1e-9, `eased: at most ${(VIGNETTE.rate * DT).toFixed(3)} a frame (${maxStep.toFixed(3)})`);
});

test('vignette: held at <= 0.2 while the ball is within 0.6 s of your reach or your racket swings (> 6 m/s); vignetteCap', () => {
  const head = new THREE.Vector3(0, 1.7, 12);
  const ball = { active: true, state: { position: new THREE.Vector3(0, 1, 0), velocity: new THREE.Vector3(0, 0, 20) } };
  const game = { ball, racket: { valid: true, headSpeed: 1 } };
  // 12 m away at 20 m/s: 0.55 s to your reach (1 m): held
  assert.equal(vignetteCap(game, head), VIGNETTE_HOLD.cap);
  ball.state.position.z = -2; // 0.65 s
  assert.equal(vignetteCap(game, head), 1);
  ball.state.velocity.z = -20; // going away
  assert.equal(vignetteCap(game, head), 1);
  ball.state.position.set(0.5, 1.2, 11.6); // within your reach (the toss, a ball at your feet)
  assert.equal(vignetteCap(game, head), VIGNETTE_HOLD.cap);
  ball.active = false;
  assert.equal(vignetteCap(game, head), 1);
  game.racket.headSpeed = 7; // a swing
  assert.equal(vignetteCap(game, head), VIGNETTE_HOLD.cap);
  assert.equal(vignetteCap({ ball, racket: { valid: true, headSpeed: 1 } }, head, true), VIGNETTE_HOLD.cap, "Auto-move's short glide");
  // the hold brings a strong vignette down in time: a sprint, then the ball comes (0.6 s before your reach)
  const v = new Vignette(null);
  for (let i = 0; i < 90; i++) v.update(DT, 6.5, true, true, 0);
  assert.ok(v.strength > 0.8);
  for (let i = 0; i < Math.round(0.3 / DT); i++) v.update(DT, 6.5, true, true, 0, VIGNETTE_HOLD.cap);
  assert.ok(v.strength <= VIGNETTE_HOLD.cap + 0.01, `0.3 s into the hold: ${v.strength.toFixed(3)}`);
  for (let i = 0; i < 30; i++) {
    v.update(DT, 6.5, true, true, 40, VIGNETTE_HOLD.cap);
    assert.ok(v.strength <= VIGNETTE_HOLD.cap + 0.01);
  }
});

// --------------------------------------------------------- Auto-move hybrid --

// A seeded novice on Easy with the default Auto-move and a real fade: per
// opponent ball at most one blink, started within 80 ms of the contact, dark
// <= 120 ms; short moves glide at <= 2 m/s with the vignette held low; the
// vignette at your hits <= 0.2; arrival as before (>= 95 %).
function easyRally(difficulty, points, seed = 7) {
  const dt = 1 / 72;
  diag.reset();
  const game = new TennisGame({ seed, sets: 3, difficulty, assist: 'easy', hand: 'right', mode: 'match' });
  const fade = new FadeScreen(null);
  const shell = new HumanShell(new THREE.Group(), { settings: { hand: 'right', autoMove: DEFAULT_SETTINGS.autoMove }, fade });
  const vig = new Vignette(null);
  const human = new NoviceHuman({ seed: 1000 + seed, hand: 'right' });
  const head = new THREE.Vector3();
  const R = { balls: 0, blinks: 0, perBall: new Map(), starts: [], darks: [], glidePeak: 0, vigHits: [], swingBlinks: 0 };
  let lastFar = -1;
  let ball = 0;
  let pts = 0;
  let darkFrames = 0;
  for (let i = 0; i < 72 * 60 * 10 && pts < points; i++) {
    const was = fade.blinking;
    const xr = human.update(dt, game, shell);
    const swinging = shell._swinging(game, false);
    const inp = shell.update(dt, xr, game);
    if (!was && fade.blinking) {
      R.blinks++;
      R.starts.push(game.time - lastFar);
      R.perBall.set(ball, (R.perBall.get(ball) || 0) + 1);
      if (swinging) R.swingBlinks++;
    }
    const from = game.events.length;
    game.step(dt, inp);
    human.observe(game.events, from);
    for (let k = from; k < game.events.length; k++) {
      const e = game.events[k];
      if (e.type === 'hit' && e.by === FAR) {
        R.balls++;
        ball++;
        lastFar = game.time;
      }
      if (e.type === 'hit' && e.by === NEAR) R.vigHits.push(vig.strength);
      if (e.type === 'decision') pts++;
    }
    if (shell.autoLight) R.glidePeak = Math.max(R.glidePeak, Math.hypot(shell._drift.x, shell._drift.z));
    const blinkOn = fade.blinking;
    fade.update(dt);
    if (blinkOn && fade.opacity > 0) darkFrames++; // (a blink's; the spawns' fades between points are not)
    else if (darkFrames) {
      R.darks.push(darkFrames * dt);
      darkFrames = 0;
    }
    shell.loco.headWorld(head);
    vig.update(dt, shell.loco.speed, false, shell.loco.drifting || shell.autoMoving, shell.loco.jumped ? 0 : shell.loco.accel, vignetteCap(game, head, shell.autoLight));
    game.events.length = 0;
    if (game.state === 'matchOver') game.restart();
  }
  const S = diag.snapshot().counts;
  R.carries = S['automove.carries'] || 0;
  R.arrived = S['automove.arrived'] || 0;
  R.glides = S['automove.glides'] || 0;
  return R;
}

test('Auto-move (the default, a hybrid): well under one blink per incoming ball, one at most, right after the contact, <= 120 ms dark; slow glides; arrival >= 95 %', () => {
  assert.equal(DEFAULT_SETTINGS.autoMove, 'autoBlink', "the setting's value stays");
  assert.ok(AUTO_MOVE.blinkOut + AUTO_MOVE.blinkIn + 1 / 72 <= 0.12 + 1e-9, 'dark <= 120 ms at 72 Hz');
  for (const [difficulty, most] of [['rookie', 0.4], ['club', 0.85]]) {
    // (9 of 10 pass: 24 points, was 16, for the sample wanted below: this seed's match gave 29 balls against Club, 2.0 a point
    // on average over 800 points before and after)
    const R = easyRally(difficulty, 24);
    const rate = R.blinks / R.balls;
    const tag = `${difficulty}: ${R.blinks} blinks for ${R.balls} balls (${R.glides} glides)`;
    assert.ok(R.balls >= 30, tag);
    assert.ok(rate <= most, `${tag}: ${rate.toFixed(2)} a ball`);
    assert.ok(Math.max(0, ...R.perBall.values()) <= 1, `${tag}: at most one a ball`);
    assert.ok(R.starts.every((t) => t <= AUTO_MOVE_HYBRID.window + 1e-6), `${tag}: started ${Math.max(...R.starts).toFixed(3)} s after the contact at the latest`);
    assert.ok(R.darks.every((t) => t <= 0.12 + 1e-6), `${tag}: dark ${Math.max(0, ...R.darks).toFixed(3)} s at most`);
    assert.equal(R.swingBlinks, 0, `${tag}: never in your swing`);
    assert.ok(R.glidePeak <= AUTO_MOVE_HYBRID.speed + 1e-6, `${tag}: the short glide's peak ${R.glidePeak.toFixed(2)} m/s`);
    assert.ok(Math.max(...R.vigHits) <= VIGNETTE_HOLD.cap + 1e-6, `${tag}: the vignette at your hits ${Math.max(...R.vigHits).toFixed(3)}`);
    // (9 of 10 pass: over five matches: one has 25-35 carries against Club, so one late more or less decided it; 0.975 over 1,400; third round, the glides slower:
    // over thirteen, 0.964 over 1,254 against Club, single matches 0.89-1)
    let arrived = R.arrived;
    let carries = R.carries;
    for (const seed of [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]) {
      const M = easyRally(difficulty, 16, seed);
      arrived += M.arrived;
      carries += M.carries;
    }
    assert.ok(arrived / carries >= 0.95, `${tag}: arrived ${arrived} of ${carries}`);
  }
});

test('Auto-move hybrid: a long move blinks, a short one glides (when in time: closing fixes); a second blink for the same ball, or one late after the contact, glides instead', () => {
  const fade = new FadeScreen(null);
  const shell = new HumanShell(new THREE.Group(), { settings: { autoMove: 'autoBlink' }, fade });
  assert.equal(shell.autoMoveStyle, 'blink');
  const game = new TennisGame({ seed: 3, nearPlayer: 'human', assist: 'easy', mode: 'rally' });
  game.state = 'live';
  game.lastHitBy = FAR;
  game.time = 10;
  game.landing.hitAt = 9.8;
  game.ball.active = false;
  const A = shell._auto;
  const go = (x, ver = 1, hitAt = 9.8, at = 11.1) => {
    shell._autoStop();
    game.landing.hitAt = hitAt;
    Object.assign(A, { version: ver, at, sx: x, sz: 12.3 });
    shell.rig.position.set(0, 0, 12.3);
    shell._startCarry(game);
    return A.mode;
  };
  // (audit pass) up to AUTO_MOVE_HYBRID.long.max it glides when that is in time; longer, or too late for it: a blink,
  // from `after` s after the opponent's contact on (dark while you read it: it was)
  assert.equal(go(2.6, 11, 9.8, 11.8), 'carry', 'a long move with time: a glide');
  assert.ok(!shell.autoLight && shell.autoVignette > 0.35 && shell.autoVignette <= AUTO_MOVE_HYBRID.long.vignette && A.vmax <= AUTO_MOVE.speedMax, `its vignette grows with the distance (${shell.autoVignette.toFixed(2)})`);
  assert.equal(go(3.4, 12, 9.99), 'carry', 'just after the contact: no blink yet, on its way by glide');
  assert.ok(Math.abs(A.waitAt - (9.99 + AUTO_MOVE_HYBRID.after)) < 1e-9, '... decided `after` s after it');
  assert.equal(go(3.4), 'blink', 'a long move: a blink');
  assert.equal(go(3.4), 'carry', 'the same ball again: no second blink');
  assert.ok(!shell.autoLight, '(a long glide: not the light one)');
  assert.equal(go(3.4, 2, 9.65), 'carry', '0.35 s after the contact: too late to blink');
  // (closing fixes) the slow glide only when it is there in time (AUTO_MOVE_HYBRID.early before the
  // moment the carry plans to have you set): with 2.5 s to go it glides slowly ...
  assert.equal(go(1.0, 3, 9.8, 12.5), 'carry', 'a short move with time: a glide');
  assert.ok(shell.autoLight && A.vmax === AUTO_MOVE_HYBRID.speed, 'slow, the vignette held');
  // ... with 1.8 s it would be late: the quicker one
  assert.equal(go(1.15, 5, 9.8, 11.8), 'carry', 'a short move the slow glide would be late for: the quicker glide');
  assert.ok(!shell.autoLight && A.vmax === AUTO_MOVE_HYBRID.long.speed);
  assert.equal(go(0.8, 6, 9.8, 10.6), 'carry', 'a move under minBlink is never a blink ...');
  // (9 of 10 pass: long.speed was speedMax's 3 m/s, 2.5 against Club and up now)
  assert.ok(!shell.autoLight && A.vmax === AUTO_MOVE_HYBRID.long.speed && A.vmax <= AUTO_MOVE.speedMax, '... it glides, stopping a little short');
  shell.blinkGlide = 0;
  assert.equal(go(1.0, 4), 'blink', 'blinkGlide 0: every move a blink, as before');
});

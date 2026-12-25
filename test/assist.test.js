// The Play style (src/game/assist.js): each piece on its own, plus the proof
// that Simulation ('off') is the game exactly as it was before.
//   - 'off' fingerprints: seeded runs hash to the values measured on the
//     commit before the Play style (c2f7109): bit-identical
//   - the contact assist's sweep: the bigger ball on the head, the near miss
//     (only while swinging), both faces, a fast racket that can't tunnel past
//     the zone, a ball inside the zone that is leaving, and what a touch
//     becomes on each level
//   - the aim assist: your direction, inside the lines, over the net, pace
//     that follows the swing, the spin sense of the swing, a push that still
//     goes in; the serve into the right box; Light blends less
//   - the Assisted toss: any release, a trigger click with the hand still
//     included, goes up above the racket shoulder and falls through the
//     contact height about a second later
//   - the game: the Beginner feeds a human only with help on; the landing
//     prediction is spread over frames and lands where the ball does; the
//     Play style row on the menu's first page
//   - no allocation in the assisted per-frame paths
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { fingerprint } from './helpers/fingerprint.js';
import { TennisGame, LANDING_BUDGET } from '../src/game/game.js';
import { ASSIST, ASSISTED_SWEEP, assistConfig, assistLevel, sweepOptions, adjustContact, assistShot, idealToss, IDEAL_TOSS } from '../src/game/assist.js';
import { sweepBall, sweepBallAssisted, bedRadius } from '../src/racket/racketPhysics.js';
import { SWEET_SPOT_Y, RACKET, HEAD_CENTER_Y } from '../src/racket/racketSpec.js';
import { ServeToss } from '../src/player/serveToss.js';
import { BallSim } from '../src/physics/ballSim.js';
import { spinComponents, spinVector } from '../src/physics/flight.js';
import { serviceBox, isIn } from '../src/game/referee.js';
import { NEAR, FAR, COURT, GRAVITY, SURFACES, kmh, rpm } from '../src/core/constants.js';
import { VRMenu } from '../src/ui/vrMenu.js';
import { PauseMenu } from '../src/ui/pauseMenu.js';
import { DEFAULT_SETTINGS } from '../src/ui/settings.js';
import { fakeCanvas } from './helpers/fakeDom.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const ZERO = V(0, 0, 0);

// ------------------------------------------------------- Simulation = before --

test("'off' (Simulation) is bit-identical to the game before the Play style", () => {
  // Hashes of every hit, bounce, toss and decision at full precision,
  // measured with this same helper on commit c2f7109 (the last commit
  // before the Play style). Re-pin only when the game is meant to change.
  // Re-pinned in round 2 (docs/dev/reports/physics-realism.md) for the
  // opponent-realism changes to Club and Pro (positions, shot choice,
  // execution error, footwork): robotClub was 6358a7d73e0ddb5c5a1c5952,
  // aiPro c7b727aeace6d1dcf9c5d345. The Beginner is unchanged (robotRookie
  // is the original hash), and so is everything with the original src/ai on
  // today's tree (the round-2 clay bounce fix does not touch these hard-court
  // runs). Re-pinned again in round 3 for the opponent's coverage and shot
  // selection (full-stretch reach, anticipation, recovery angle, risk,
  // directions, pace, execution error; Club and Pro profiles and the AI's
  // reach / pressure code): robotClub was 486d8d75c87bc186deb05798, aiPro
  // f2974a80754ad6b764fea663. robotRookie is still the original hash.
  // Re-pinned in round 4 (docs/dev/reports/performance.md, round 4, item 1):
  // game.js now hands the AIs the ball at your contact with the contact's
  // own time (it was the end of the frame, so the AI re-predicted after
  // nearly every hit of yours, and that resync drew from its random
  // stream). That alone moves robotRookie (was ac1318a34347c296d1848af5,
  // the original hash) and robotClub (was 3623b8886be31d84193a786d); AI vs
  // AI is untouched by it. robotClub and aiPro (was
  // 41d61223c777180a60c40a91) also include round 4's opponent changes in
  // src/ai (clay slides, rally patterns: point construction, direction vs
  // depth error, deeper rally positions, pace); with round 3's src/ai on
  // today's tree robotClub is 05c1bd3acda9e0c3df4e1ccd and aiPro
  // 41d61223c777180a60c40a91, and robotRookie is the same either way (the
  // round-4 opponent changes leave the Beginner alone).
  // Re-pinned in round 6 (docs/dev/reports/physics-realism.md, "Round 6"):
  // the AI changed for all three - the Beginner's own errors on soft, short
  // and high balls (one more draw per Beginner hit), the ambition errors,
  // returns, a stronger Club, slides only at the end of a sprint, and the
  // serve routine's timing (2-5 bounces before every AI serve). With round
  // 5's src/ai on today's tree the three are still f94a31ca2d210b2e193b7295,
  // 9808408d29463adaea476d6e and 199fa52c0aebc8a834b3bb28: nothing outside
  // src/ai moves them.
  // Re-pinned in the closing pass (docs/dev/reports/playability.md "Closing
  // pass: the CPU"), for three deliberate changes to the default AI only (the
  // ladder and Assisted work is scoped to a person on Easy / Assisted and moves
  // none of them: with these three switched off the tree gives the round-9
  // hashes 00d78bb06a703188897941a4, c4e9c68505eeab4cbb5d62b7 and
  // aa6bb1ad16a28e0cd7a89d8e): (1) the CPU's serve against a person comes
  // sooner (game.js _earlyServe, aiPlayer.js BRISK, GAME.aiServeDelayVsHuman):
  // robotRookie (its only change; AI vs AI untouched); (2) the CPU comes to the
  // net (profiles.js netRush / approachDepth / serveVolley, aiPlayer.js
  // APPROACH_OK, intercept.js NET_VOLLEY_RUSH) and (3) Club and up meet a
  // stretched ball planted instead of sprinting through it (intercept.js
  // BRAKED_STRETCH): robotClub and aiPro.
  // Re-pinned in the 9 of 10 pass, robotRookie only (was
  // d3367f06fe0b9600846e84f8): a CPU slice the solver could not fit went back
  // with 400 rpm of TOPSPIN (shotMaker.js safeShotSteps); it keeps its
  // backspin now. That fallback line is the only change behind it. (The other
  // half, a lob off a slice underspun between two CPUs too, moves no pin.)
  // Re-pinned in its third round, each cause proved by toggling it alone: the
  // string bed gives a little less back over 20 m/s (racketSpec.js
  // corStringFade) moves robotClub (was 2b8a77a4b4889c8d036a12c1) and
  // robotRookie (was d89e664d0f17f2e58631029b), and nothing else does; Pro's
  // kick second serve moves aiPro (was 10f4b16b9c7ba628007cb906) to
  // d306daed6efb862e28cfe5e3, and its slices (profiles.js sliceRate, sliceCost,
  // sliceWish, lowRunSlice) from there to today's.
  const BEFORE = {
    robotClub: 'a96a09b26ef6c774023a08c4',
    robotRookie: 'f2ca88023d8cdc81c315844c',
    aiPro: '78a6a55b4729a2a4aadf24f7',
  };

  const runs = {
    robotClub: { player: 'robot', difficulty: 'club', seed: 21, frames: 72 * 150 },
    robotRookie: { player: 'robot', difficulty: 'rookie', seed: 5, frames: 72 * 150 },
    aiPro: { player: 'ai', difficulty: 'pro', seed: 3, frames: 72 * 150 },
  };
  for (const [k, o] of Object.entries(runs)) {
    assert.equal(fingerprint(o).hash, BEFORE[k], `${k}: TennisGame's default (off)`);
    assert.equal(fingerprint({ ...o, gameOpts: { assist: 'off' } }).hash, BEFORE[k], `${k}: assist 'off'`);
  }
  // the exhibition never uses it; a human on Assisted plays a different game
  assert.equal(fingerprint({ ...runs.aiPro, gameOpts: { assist: 'full' } }).hash, BEFORE.aiPro);
  assert.notEqual(fingerprint({ ...runs.robotClub, gameOpts: { assist: 'full' } }).hash, BEFORE.robotClub);
  assert.equal(new TennisGame({ seed: 1 }).assist, 'off');
  assert.equal(new TennisGame({ seed: 1 }).assistCfg, null);
  assert.equal(assistLevel('nonsense'), 'off');
});

// ------------------------------------------------------------------- sweep --

// A racket with its strings in the world XY plane (string normal +-Z), the
// head centre at (0, HEAD_CENTER_Y, 0); moving from `from` to `to` (m).
function racketPoses(from = V(0, 0, 0), to = from, angleY = 0) {
  return {
    prev: { position: from.clone(), quaternion: new THREE.Quaternion() },
    cur: { position: to.clone(), quaternion: new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), angleY) },
  };
}
const FULL = sweepOptions({ contact: ASSISTED_SWEEP }, {}) /* (closing pass: Assisted's sweep until then) */;
const LIGHT = sweepOptions(ASSIST.light, {});
const DT = 1 / 72;

test('contact assist: the head meets a bigger ball, on either face, while the real sweep misses', () => {
  const { prev, cur } = racketPoses();
  for (const side of [1, -1]) {
    // a ball over the strings coming at the face and turning back 6.5 cm
    // short of it (the real ball needs 3.5 cm): z = 8 - 200 t + 6670 t^2 cm
    const ball = { position: V(0.02, HEAD_CENTER_Y + 0.03, side * 0.08), velocity: V(0, 0, -side * 2) };
    const acc = V(0, 0, side * 133.3);
    assert.equal(sweepBall(ball, prev, cur, DT, acc), null, 'the real ball stops short');
    const c = sweepBallAssisted(ball, prev, cur, DT, acc, FULL);
    assert.ok(c, `assisted contact on the ${side > 0 ? '+Z' : '-Z'} face`);
    assert.equal(c.assist.kind, 'strings');
    assert.equal(c.assist.side, side);
    assert.equal(Math.sign(c.normalLocal.z), side, 'the normal points at the ball');
    assert.ok(Math.abs(c.pointLocal.z) < 0.003 && bedRadius(c.pointLocal) < 1, 'reported on the strings');
    assert.ok(Math.abs(c.ballCenter.z) > 0.06 && Math.abs(c.ballCenter.z) < 0.09, 'met with the ball where it really is, not moved');
  }
  // a ball sliding past beside the head meets the bigger zone outside the
  // frame first: a 'rescue'-kind touch (still the strings once converted)
  const slide = sweepBallAssisted({ position: V(-0.4, HEAD_CENTER_Y, 0.065), velocity: V(20, 0, 0) }, prev, cur, DT, ZERO, FULL);
  assert.ok(slide && slide.assist.kind === 'rescue');
  // the bigger ball is 8.25 cm on Assisted, 5.9 cm on Light
  const at = (z) => ({ position: V(0.02, HEAD_CENTER_Y, 0.2), velocity: V(0, 0, -2) , acc: V(0, 0, 4 / (2 * (0.2 - z))) });
  const b9 = at(0.09);
  assert.equal(sweepBallAssisted(b9, racketPoses().prev, racketPoses().cur, 0.2, b9.acc, FULL), null, 'turns 9 cm short: no touch');
  const b7 = at(0.07);
  assert.ok(sweepBallAssisted(b7, racketPoses().prev, racketPoses().cur, 0.2, b7.acc, FULL), '7 cm: Assisted touches');
  assert.equal(sweepBallAssisted(b7, racketPoses().prev, racketPoses().cur, 0.2, b7.acc, LIGHT), null, '7 cm: Light does not');
});

test('contact assist: a near miss beside the frame counts only while the racket swings', () => {
  // the ball crosses the string plane 13 cm outside the frame's side (across
  // the head) while the racket comes forward at 4 m/s
  const x = RACKET.frame.hoopB + 0.006 + 0.13;
  const ball = { position: V(x, HEAD_CENTER_Y, -0.3), velocity: V(0, 0, 30) };
  const still = racketPoses();
  assert.equal(sweepBallAssisted(ball, still.prev, still.cur, DT, ZERO, FULL), null, 'a racket held still: no rescue');
  const moving = racketPoses(V(0, 0, 0.03), V(0, 0, -0.025));
  assert.equal(sweepBall(ball, moving.prev, moving.cur, DT, ZERO), null);
  const c = sweepBallAssisted(ball, moving.prev, moving.cur, DT, ZERO, FULL);
  assert.ok(c && c.assist.kind === 'rescue', 'a swinging racket rescues it');
  assert.ok(c.assist.headSpeed > 3);
  assert.equal(c.assist.side, -1, 'on the face the ball came at (it came from -Z)');
  assert.ok(bedRadius(c.pointLocal) <= 0.981, 'the contact is put on the strings');
  // beyond the grown outline it stays a miss; Light grows less
  const out = { position: V(x + 0.05, HEAD_CENTER_Y, -0.3), velocity: V(0, 0, 30) };
  assert.equal(sweepBallAssisted(out, moving.prev, moving.cur, DT, ZERO, FULL), null);
  assert.equal(sweepBallAssisted(ball, moving.prev, moving.cur, DT, ZERO, LIGHT), null);
});

test('contact assist: a fast racket cannot tunnel past the zone, and a ball leaving the face is let go', () => {
  // 40 m/s of racket against a 30 m/s ball, 9 cm beside the frame along the
  // racket (beyond the tip): 0.97 m of closing in one frame
  const y = HEAD_CENTER_Y + RACKET.frame.hoopA + 0.006 + 0.09;
  const ball = { position: V(0, y, -0.45), velocity: V(0, 0, 30) };
  const fast = racketPoses(V(0, 0, 0.3), V(0, 0, -0.25));
  assert.equal(sweepBall(ball, fast.prev, fast.cur, DT, ZERO), null);
  const c = sweepBallAssisted(ball, fast.prev, fast.cur, DT, ZERO, FULL);
  assert.ok(c && c.assist.kind === 'rescue', 'caught inside the frame');
  assert.ok(c.tau > 0 && c.tau < 1);
  // a ball already in the zone moving away from the face faster than the racket follows: no hit
  const away = { position: V(0, HEAD_CENTER_Y, 0.05), velocity: V(0, 0, 12) };
  const slow = racketPoses(V(0, 0, 0), V(0, 0, 0.02));
  assert.equal(sweepBallAssisted(away, slow.prev, slow.cur, DT, ZERO, FULL), null);
  // ... and one closing on it is a hit
  const toward = { position: V(0, HEAD_CENTER_Y, 0.05), velocity: V(0, 0, -12) };
  assert.ok(sweepBallAssisted(toward, slow.prev, slow.cur, DT, ZERO, FULL));
});

test('contact assist: what a touch becomes (Assisted: strings toward the centre; Light: frame touches near the rim)', () => {
  const { prev, cur } = racketPoses(V(0, 0, 0.03), V(0, 0, -0.03));
  // a touch on the frame's side
  const fx = RACKET.frame.hoopB + 0.02;
  const mk = () => sweepBallAssisted({ position: V(fx, HEAD_CENTER_Y + 0.05, -0.3), velocity: V(0, 0, 30) }, prev, cur, DT, ZERO, FULL);
  const c = mk();
  assert.ok(c && (c.assist.kind === 'frame' || c.assist.kind === 'rescue'));
  adjustContact(c, { contact: ASSISTED_SWEEP }); // (closing pass: Assisted's sweep until then)
  assert.equal(c.part, 'strings');
  assert.ok(c.assist.converted);
  assert.ok(bedRadius(c.pointLocal) <= ASSISTED_SWEEP.maxR + 1e-9, 'well inside the bed');
  assert.ok(Math.abs(c.pointLocal.y - SWEET_SPOT_Y) < 0.06, 'toward the sweet spot');
  assert.ok(c.pointWorld.distanceTo(V(c.pointLocal.x, c.pointLocal.y, c.pointLocal.z).applyMatrix4(c.racketMatrix)) < 1e-9, 'the world point follows');
  const l = mk();
  adjustContact(l, ASSIST.light);
  assert.ok(bedRadius(l.pointLocal) > 0.85 && bedRadius(l.pointLocal) <= ASSIST.light.contact.maxR + 1e-9, 'Light: near the rim');
  // a clean strings hit on Light stays where it is
  const s = sweepBallAssisted({ position: V(0.05, HEAD_CENTER_Y + 0.08, -0.3), velocity: V(0, 0, 30) }, prev, cur, DT, ZERO, LIGHT);
  const before = s.pointLocal.clone();
  adjustContact(s, ASSIST.light);
  assert.ok(s.pointLocal.equals(before) && !s.assist.converted);
});

// --------------------------------------------------------------------- aim --

// Fly a launch with the game's simulator to its first bounce.
function firstBounce(from, velocity, spin) {
  const sim = new BallSim({ surface: SURFACES.hard });
  sim.launch(from, velocity, spin);
  const ev = [];
  for (let i = 0; i < 600 && sim.active; i++) {
    ev.length = 0;
    sim.step(1 / 120, ev);
    const net = ev.find((e) => e.type === 'net');
    if (net) return { net: true, position: net.position };
    const b = ev.find((e) => e.type === 'bounce');
    if (b) return { position: b.position.clone() };
  }
  return null;
}
const headingDeg = (v) => (Math.atan2(v.x, -v.z) * 180) / Math.PI;

test('aim assist: your direction, over the net and in, pace from the swing, the spin sense of the swing', () => {
  const cfg = assistConfig('full');
  const from = V(0.6, 0.95, 12.2);
  const speeds = [];
  for (const [hs, rise] of [[3, 0.3], [8, 0.3], [14, 0.3], [20, 0.3], [12, -0.4]]) {
    for (const aim of [-12, 0, 9]) {
      // a physical shot with a bad face: 20 deg too high, heading `aim` deg
      const a = (aim * Math.PI) / 180;
      const Vp = V(Math.sin(a), Math.tan((20 * Math.PI) / 180), -Math.cos(a)).multiplyScalar(1.1 * hs + 6);
      const head = V(Math.sin(a) * Math.cos(rise), Math.sin(rise), -Math.cos(a) * Math.cos(rise)).multiplyScalar(hs);
      // the physical spin as such a swing gives it: topspin low to high, backspin high to low
      const Wp = spinVector(V(Vp.x, 0, Vp.z), rise > 0 ? 150 : -120, 0, V());
      const out = assistShot(cfg, { from, velocity: Vp, spin: Wp, head, clean: true, serve: null });
      const b = firstBounce(from, out.velocity, out.spin);
      assert.ok(b && !b.net, `head ${hs} m/s, aim ${aim}: over the net`);
      assert.ok(isIn(b.position, { side: FAR }), `head ${hs} m/s, aim ${aim}: lands in (${b.position.x.toFixed(2)}, ${b.position.z.toFixed(2)})`);
      // the direction stays yours (unless the sideline clamps it)
      if (Math.abs(aim) < 10) assert.ok(Math.abs(headingDeg(out.velocity) - aim) < 4, `heading ${headingDeg(out.velocity).toFixed(1)} vs ${aim}`);
      spinComponents(out.velocity, out.spin, (out.sc = {}));
      if (rise > 0) assert.ok(rpm(out.sc.topspin) > 300, 'low to high: topspin');
      else assert.ok(rpm(out.sc.topspin) < 0, 'high to low: slice');
      if (aim === 0 && rise > 0) speeds.push(out.speed);
    }
  }
  // a frame touch or a near miss: the racket path decides the spin
  for (const [rise, top] of [[0.45, true], [-0.5, false]]) {
    const head = V(0, Math.sin(rise), -Math.cos(rise)).multiplyScalar(10);
    const out = assistShot(cfg, { from, velocity: V(0, 3, -9), spin: V(), head, clean: false, serve: null });
    const sc = spinComponents(out.velocity, out.spin, {});
    assert.equal(rpm(sc.topspin) > 0, top, `racket path ${rise > 0 ? 'up' : 'down'}: ${rpm(sc.topspin).toFixed(0)} rpm`);
  }
  // pace follows the swing, between the floor and the cap
  for (let i = 1; i < speeds.length; i++) assert.ok(speeds[i] >= speeds[i - 1] - 0.5, `pace rises with swing speed: ${speeds.map((s) => kmh(s).toFixed(0)).join(' < ')} km/h`);
  assert.ok(kmh(speeds[speeds.length - 1]) <= kmh(cfg.aim.pace[1]) * 1.12 + 1, 'capped');
  assert.ok(speeds[speeds.length - 1] > speeds[0] + 6, 'a swipe is clearly faster than a push');
});

test('aim assist: a mishit into the net goes over on Assisted, and Light keeps more of it', () => {
  const from = V(-0.3, 0.8, 12.0);
  // a frame-ish shot heading into the bottom of the net, slow
  const Vp = V(0.4, -1.5, -14);
  const head = V(0.2, 0.5, -9);
  const full = assistShot(assistConfig('full'), { from, velocity: Vp, spin: V(), head, clean: false, serve: null });
  const b = firstBounce(from, full.velocity, full.spin);
  assert.ok(b && !b.net && isIn(b.position, { side: FAR }), 'Assisted: over and in');
  assert.equal(full.heading, 'racket', 'not a clean hit: the racket path is the intent');
  const light = assistShot(assistConfig('light'), { from, velocity: Vp, spin: V(), head, clean: false, serve: null });
  // Light: 40 % of the way (and a push is re-solved): never further from the physical shot than Assisted
  assert.ok(light.velocity.distanceTo(Vp) <= full.velocity.distanceTo(Vp) + 1e-6);
});

test('serve assist: any swing that touches the ball serves into the right box, pace from the swing', () => {
  const cfg = assistConfig('full');
  for (const serveSide of ['deuce', 'ad']) {
    const box = serviceBox(NEAR, serveSide);
    const sx = serveSide === 'deuce' ? 1 : -1;
    for (const [kind, y, head] of [
      ['overhead', 2.55, V(0.1, -2, -14)],
      ['tap', 2.4, V(0, 0.2, -3)],
      ['sidearm', 1.45, V(0.5, 0.3, -9)],
      ['underarm', 0.95, V(0, 3, -6)],
      ['wild', 2.6, V(6, -1, -18)],
    ]) {
      const from = V(sx * 1.1, y, 12.3);
      const Vp = head.clone().multiplyScalar(1.3).add(V(0, 2, 0)); // a physical serve going anywhere
      const out = assistShot(cfg, { from, velocity: Vp, spin: V(), head, clean: false, serve: { server: NEAR, serveSide } });
      const b = firstBounce(from, out.velocity, out.spin);
      assert.ok(b && !b.net, `${serveSide} ${kind}: over the net`);
      assert.ok(isIn(b.position, { service: { server: NEAR, serveSide } }), `${serveSide} ${kind}: in the box (${b.position.x.toFixed(2)}, ${b.position.z.toFixed(2)})`);
      assert.ok(b.position.x > box.xMin + 0.3 && b.position.x < box.xMax - 0.3, 'not on a line');
      assert.ok(kmh(out.speed) <= 152, `${kmh(out.speed).toFixed(0)} km/h`);
    }
  }
});

// -------------------------------------------------------------------- toss --

test('Assisted toss: a trigger click with the hand still sends the ball to the ideal apex, about a second to the contact', () => {
  for (const hand of ['right', 'left']) {
    const off = hand === 'right' ? 'left' : 'right';
    const side = hand === 'right' ? 1 : -1;
    const head = V(1.0, 1.7, 12.335);
    const t = new ServeToss({ hand: off });
    t.arm();
    const pose = { position: head.clone().add(V(-0.24 * side, -0.62, -0.32)), quaternion: new THREE.Quaternion() };
    let ev = null;
    for (let i = 0; i < 40 && !ev; i++) ev = t.update(1 / 72, pose, { trigger: i > 0 && i < 20 ? 1 : 0, squeeze: 0 }, { assist: true, ideal: true, racketSide: side, headWorld: head, forwardDir: V(0, 0, -1) });
    assert.ok(ev, 'released on letting go');
    assert.equal(ev.drop, false, 'not a drop');
    assert.ok(ev.ideal && ev.assisted);
    // fly it: apex above and in front of the racket shoulder, then the contact height ~1 s after release
    const sim = new BallSim();
    sim.launch(ev.position, ev.velocity, null);
    let apex = ev.position.clone();
    let tContact = -1;
    const contactY = head.y + IDEAL_TOSS.contactAboveHead;
    for (let k = 1; k < 200; k++) {
      sim.step(1 / 120);
      const p = sim.state.position;
      if (p.y > apex.y) apex = p.clone();
      if (tContact < 0 && sim.state.velocity.y < 0 && p.y < contactY) {
        tContact = k / 120;
        assert.ok(Math.abs(p.x - (head.x + side * (IDEAL_TOSS.shoulderOut + IDEAL_TOSS.outward))) < 0.08, `${hand}: over the racket side (${p.x.toFixed(2)})`);
        assert.ok(p.z < head.z - 0.2 && p.z > head.z - 0.45, `${hand}: in front (${(head.z - p.z).toFixed(2)} m)`);
      }
    }
    assert.ok(apex.y > contactY + 0.45 && apex.y < contactY + 0.7, `apex ${apex.y.toFixed(2)} m`);
    assert.ok(tContact > 0.85 && tContact < 1.15, `${tContact.toFixed(2)} s from the hand to the contact height`);
  }
  // without `ideal` the same click is a drop, as before (Light / Simulation)
  const t = new ServeToss({ hand: 'left' });
  t.arm();
  const pose = { position: V(0.8, 1.1, 12), quaternion: new THREE.Quaternion() };
  let ev = null;
  for (let i = 0; i < 40 && !ev; i++) ev = t.update(1 / 72, pose, { trigger: i > 0 && i < 20 ? 1 : 0, squeeze: 0 }, { assist: true });
  assert.ok(ev && ev.drop && !ev.ideal);
  assert.ok(idealToss(V(0, 1, 0), V(0, 1.7, 0.2), V(0, 0, -1), 1).y > 4);
});

// -------------------------------------------------------------------- game --

test('the Beginner feeds a human only with help on, never in practice or against Club', () => {
  const feeding = (o) => new TennisGame({ seed: 3, ...o }).far.feeding;
  assert.equal(feeding({ difficulty: 'rookie', assist: 'full' }), true);
  assert.equal(feeding({ difficulty: 'rookie', assist: 'light' }), true);
  assert.equal(feeding({ difficulty: 'rookie', assist: 'off' }), false);
  assert.equal(feeding({ difficulty: 'club', assist: 'full' }), false);
  assert.equal(feeding({ difficulty: 'rookie', assist: 'full', mode: 'rally' }), false, 'practice: the cooperative partner');
  assert.equal(feeding({ difficulty: 'rookie', assist: 'full', nearPlayer: 'ai' }), false, 'AI vs AI: never');
  // and it follows the settings live
  const g = new TennisGame({ seed: 3, difficulty: 'club', assist: 'full' });
  g.configure({ difficulty: 'rookie' });
  assert.equal(g.far.feeding, true);
  g.configure({ assist: 'off' });
  assert.equal(g.far.feeding, false);
  assert.equal(g.assistCfg, null);
});

test('the landing ring: predicted a little each frame from the CPU hit, where the ball really bounces, gone at the bounce', () => {
  const game = new TennisGame({ seed: 4, mode: 'rally', assist: 'full' });
  const head = V(0, 1.7, 12.9);
  const q = new THREE.Quaternion();
  const inp = { head: { position: head, quaternion: q }, racketGrip: null, offGrip: null, off: { trigger: 0, squeeze: 0 }, canAct: true };
  let hitFrame = -1;
  let readyFrame = -1;
  let predicted = null;
  let bounced = null;
  for (let i = 0; i < 72 * 12 && !bounced; i++) {
    game.step(1 / 72, inp);
    if (i === 0) game.spawnDone();
    for (const e of game.events) {
      if (e.type === 'hit' && e.by === FAR && hitFrame < 0) {
        hitFrame = i;
        assert.equal(game.landing.ready, false, 'nothing predicted on the hit frame itself');
      }
      if (e.type === 'bounce' && hitFrame >= 0 && e.position.z > 0) bounced = e.position.clone();
    }
    game.events.length = 0;
    if (hitFrame >= 0 && readyFrame < 0 && game.landing.ready) {
      readyFrame = i;
      predicted = V(game.landing.x, 0, game.landing.z);
      assert.ok(game.landing.bounceAt > game.time, 'before the bounce');
    }
  }
  assert.ok(bounced && predicted, 'the feed was predicted and bounced');
  assert.ok(readyFrame - hitFrame >= 1 && readyFrame - hitFrame <= 8, `ready ${readyFrame - hitFrame} frames after the hit (budget ${LANDING_BUDGET} intervals a frame)`);
  assert.ok(Math.hypot(predicted.x - bounced.x, predicted.z - bounced.z) < 0.02, 'the ring is where the ball lands');
  assert.equal(game.landing.active || game.landing.ready, false, 'gone at the bounce');
  // Simulation predicts nothing
  const off = new TennisGame({ seed: 4, mode: 'rally', assist: 'off' });
  for (let i = 0; i < 72 * 4; i++) {
    off.step(1 / 72, inp);
    if (i === 0) off.spawnDone();
    off.events.length = 0;
    assert.equal(off.landing.active, false);
  }
});

test('the pause menu: the Play style on the first page, every row still legible', () => {
  const menu = new VRMenu({ canvas: fakeCanvas() });
  const settings = { ...DEFAULT_SETTINGS };
  const pause = new PauseMenu(menu, { settings, sessionLine: () => 'Aces 10–10 · winners 13–11 · top serve 152 km/h' }); // a long match line
  pause.open({ position: V(0, 1.7, 12), quaternion: new THREE.Quaternion() });
  // round 8: the first page's Play style row opens the Play style page, which shows the style you are on
  assert.equal(menu.items[1].id, 'page:style');
  assert.equal(menu.items[1].label, 'Play style');
  assert.equal(menu.items[1].value, 'Easy', 'Easy by default (round 5)');
  assert.ok(menu.items.length <= 7);
  for (let i = 0; i < menu.items.length; i++) if (menu.items[i].kind !== 'text') assert.ok(menu.rects[i].h >= 92, `${menu.items[i].id}: ${menu.rects[i].h} px`);
  // the four styles in order, each its own row with what it is: a pull chooses that one (never "the next one")
  pause.handle('page:style');
  assert.deepEqual(menu.items.slice(0, 4).map((it) => it.id), ['style:easy', 'style:full', 'style:light', 'style:off']);
  assert.equal(menu.items[0].label, 'Easy · start here');
  assert.ok(menu.items.slice(0, 4).every((it) => it.desc), 'a line on what each one is');
  assert.equal(menu.items.find((it) => it.current).id, 'style:easy', 'the tick on yours');
  assert.deepEqual(pause.handle('style:full', 1), { type: 'setting', key: 'assist', value: 'full' });
  assert.deepEqual(pause.handle('style:off', -1), { type: 'setting', key: 'assist', value: 'off' }, 'the direction of the pull changes nothing');
  settings.assist = 'full';
  pause.refresh();
  assert.equal(menu.items.find((it) => it.current).id, 'style:full');
  // the toss row (Help) only on Simulation: the other styles set the toss themselves
  pause.go('help');
  assert.ok(!menu.items.some((it) => it.id === 'tossAssist'), 'Assisted: no Toss assist row');
  settings.assist = 'easy';
  pause.refresh();
  assert.ok(!menu.items.some((it) => it.id === 'tossAssist'), 'Easy: no Toss assist row');
  settings.assist = 'off';
  pause.refresh();
  assert.equal(menu.items.find((it) => it.id === 'tossAssist').value, 'On');
});

test('the assisted sweep allocates nothing in the steady state, less than the plain sweep near the racket', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = `
    import * as THREE from 'three';
    import { sweepBall, sweepBallAssisted } from './src/racket/racketPhysics.js';
    import { sweepOptions, ASSIST, ASSISTED_SWEEP } from './src/game/assist.js';
    const b = process.binding('v8'); const buf = b.heapStatisticsBuffer, I = b.kUsedHeapSizeIndex, upd = b.updateHeapStatisticsBuffer;
    const M = new Float64Array(2);
    const A = sweepOptions({ contact: ASSISTED_SWEEP }, {}) /* (closing pass: Assisted's sweep until then) */;
    const acc = new THREE.Vector3(0, -9.81, 0);
    const prev = { position: new THREE.Vector3(0.2, 0.6, 12.2), quaternion: new THREE.Quaternion() };
    const cur = { position: new THREE.Vector3(0.2, 0.6, 12.0), quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.25) };
    const mk = (p, v) => { const a = []; for (let i = 0; i < 16; i++) a.push({ position: new THREE.Vector3(p[0] + 0.002 * i, p[1], p[2]), velocity: new THREE.Vector3(...v) }); return a; };
    const away = mk([0.5, 1.2, 4], [0, 1, 18]); // the usual frame: the ball metres away
    const near = mk([0.55, 1.15, 12.0], [0, -1, 4]);
    const per = (f, balls) => { upd(); M[0] = buf[I]; for (let i = 0; i < 20000; i++) f(balls[i & 15]); upd(); M[1] = buf[I]; return (M[1] - M[0]) / 20000; };
    const best = (f, balls) => { for (let k = 0; k < 3; k++) per(f, balls); let m = Infinity; for (let k = 0; k < 4; k++) { gc(); const x = per(f, balls); if (x >= 0 && x < m) m = x; } return m; };
    const plain = (bl) => sweepBall(bl, prev, cur, 1 / 72, acc);
    const asst = (bl) => sweepBallAssisted(bl, prev, cur, 1 / 72, acc, A);
    console.log(JSON.stringify({ away: best(asst, away), plainAway: best(plain, away), near: best(asst, near), plainNear: best(plain, near), contact: !!asst(near[0]) }));`;
  const out = spawnSync(process.execPath, ['--expose-gc', '--no-deprecation', '--single-threaded-gc', '--min-semi-space-size=64', '--max-semi-space-size=64', '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  console.log(`alloc: assisted sweep ${r.away.toFixed(0)} B a frame with the ball away (plain ${r.plainAway.toFixed(0)} B), ${r.near.toFixed(0)} B sampling beside the racket (plain ${r.plainNear.toFixed(0)} B)`);
  assert.equal(r.contact, false, 'the scenario is a non-contact');
  // (a per-call reading carries a 16-32 B constant in some JIT states: see tools/bench.mjs)
  assert.ok(r.away <= Math.max(32, r.plainAway + 16), `steady state: ${r.away} B`);
  assert.ok(r.near < 600, `beside the racket: ${r.near} B`);
});

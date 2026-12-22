// Character tests: the animated racket must meet the ball. For every stroke,
// both hands and contact points across the comfortable range, the string-bed
// centre is on pose.stroke.contactPoint at t = 0, moving the right way at a
// realistic speed with the face toward the target; the serve releases the
// ball at serveReleasePoint; nothing explodes for silly inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerBody } from '../src/character/playerBody.js';
import { STROKES, BODY, strokeStart, contactPointFor, forwardOf, hittingSideOf, serveReleasePoint } from '../src/character/strokeSpec.js';
import { STROKE_DEFS } from '../src/character/strokes.js';
import { LOOKS } from '../src/character/headMesh.js';

const DT = 1 / 120;
const DEG = 180 / Math.PI;

function makePose(handed, position = new THREE.Vector3(1.2, 0, -11.2), yaw = 0.15) {
  return {
    side: 'far',
    handed,
    position: position.clone(),
    velocity: new THREE.Vector3(),
    yaw,
    lookAt: new THREE.Vector3(0, 1, 0),
    action: 'ready',
    stroke: null,
    splitStep: null,
    ballInHand: false,
  };
}

// Plays a stroke from its start; returns head position at t = 0, velocity
// (central difference over +-2 ms) and the face normal at contact.
function playStroke(handed, type, { y, side = 0, forward = 0, topspin = 0.5, power = 0.7, swingDir, move } = {}) {
  const body = new PlayerBody({ handed });
  const p = makePose(handed);
  for (let i = 0; i < 40; i++) body.update(DT, p);
  const c = BODY.contact[type];
  const C = contactPointFor(type, p.position, p.yaw, handed, y ?? c.idealY);
  C.addScaledVector(hittingSideOf(p.yaw, handed), side).addScaledVector(forwardOf(p.yaw), forward);
  const dir = swingDir ? swingDir.clone() : forwardOf(p.yaw).add(new THREE.Vector3(0.1, type === 'serve' ? -0.12 : 0.1, 0)).normalize();
  if (type === 'serve') {
    p.action = 'serve';
    p.ballInHand = true;
    for (let i = 0; i < 60; i++) body.update(DT, p);
  } else p.action = 'stroke';
  const stroke = { type, contactPoint: C, t: strokeStart(type), swingDir: dir, topspin, power };
  p.stroke = stroke;
  const t0 = strokeStart(type);
  const n = Math.round(-t0 / DT);
  let bad = false;
  const h = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    stroke.t = t0 + i * DT;
    if (move) {
      p.velocity.copy(move);
      p.position.addScaledVector(move, DT);
      C.addScaledVector(move, 0); // contact fixed in the world
    }
    body.update(DT, p);
    body.racketHead(h);
    if (!Number.isFinite(h.x + h.y + h.z)) bad = true;
  }
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  stroke.t = -0.002;
  body.update(DT - 0.002, p);
  body.racketHead(a);
  stroke.t = 0;
  body.update(0.002, p);
  const head = body.racketHead(new THREE.Vector3());
  const face = body.racketFace(new THREE.Vector3());
  stroke.t = 0.002;
  body.update(0.002, p);
  body.racketHead(b);
  const vel = b.sub(a).divideScalar(0.004);
  // finish the stroke too: must stay finite
  for (let tt = 0.002 + DT; tt < STROKES[type].follow + 0.3; tt += DT) {
    stroke.t = tt;
    if (tt > STROKES[type].follow) p.stroke = null;
    body.update(DT, p);
    body.racketHead(h);
    if (!Number.isFinite(h.x + h.y + h.z)) bad = true;
  }
  return { C, head, vel, face, dir, bad, body };
}

const elevDeg = (v) => Math.asin(v.y / v.length()) * DEG;
const azimuthDiffDeg = (a, b) => {
  const x = Math.atan2(a.x, a.z) - Math.atan2(b.x, b.z);
  return Math.abs(Math.atan2(Math.sin(x), Math.cos(x))) * DEG;
};

// vertical path of each stroke relative to the outgoing direction (deg)
const PATH = {
  forehand: [5, 40],
  backhand: [5, 40],
  slice: [-40, -10],
  forehandVolley: [-22, 2],
  backhandVolley: [-22, 2],
  overhead: [-12, 12],
  serve: [-8, 35],
};
const SPEED = {
  forehand: [18, 33],
  backhand: [18, 33],
  slice: [12, 22],
  forehandVolley: [5, 12],
  backhandVolley: [5, 12],
  overhead: [30, 50],
  serve: [30, 50],
};
const SPIN = { slice: -0.7, forehandVolley: -0.2, backhandVolley: -0.2, serve: 0.3, overhead: 0 };

function contactCases(type) {
  const c = BODY.contact[type];
  const ys = [c.minY, c.idealY, c.maxY, (c.minY + c.idealY) / 2, (c.idealY + c.maxY) / 2];
  const cases = [];
  for (const y of ys) cases.push({ y });
  for (const [side, forward] of [[0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25], [0.25, 0.25], [-0.25, -0.25]]) cases.push({ y: c.idealY, side, forward });
  cases.push({ y: c.minY, side: 0.25, forward: 0.25 });
  cases.push({ y: c.maxY, side: -0.25, forward: -0.25 });
  cases.push({ y: c.maxY, side: 0.25, forward: 0.25 });
  return cases;
}

for (const type of Object.keys(STROKES)) {
  for (const handed of ['right', 'left']) {
    test(`${type} (${handed}-handed) meets the contact point with the right racket velocity`, () => {
      for (const cs of contactCases(type)) {
        const ts = SPIN[type] ?? 0.5;
        const r = playStroke(handed, type, { ...cs, topspin: ts });
        const label = `${type} ${handed} y=${cs.y} side=${cs.side ?? 0} fwd=${cs.forward ?? 0}`;
        assert.ok(!r.bad, `${label}: NaN in the racket path`);
        const err = r.head.distanceTo(r.C);
        assert.ok(err < 0.03, `${label}: string centre ${(err * 100).toFixed(1)} cm from the contact point`);
        // speed: realistic for the stroke at this power
        const [lo, hi] = SPEED[type];
        const speed = r.vel.length();
        assert.ok(speed > lo * 0.95 && speed < hi * 1.05, `${label}: head speed ${speed.toFixed(1)} m/s`);
        // heading follows swingDir, vertical path rises/descends as the stroke does
        assert.ok(azimuthDiffDeg(r.vel, r.dir) < 15, `${label}: heading off by ${azimuthDiffDeg(r.vel, r.dir).toFixed(1)} deg`);
        const dv = elevDeg(r.vel) - elevDeg(r.dir);
        const [pl, ph] = PATH[type];
        assert.ok(dv > pl && dv < ph, `${label}: path ${dv.toFixed(1)} deg vs outgoing`);
        // within 25 deg of the implied direction (outgoing heading + mid path)
        const implied = new THREE.Vector3(r.dir.x, 0, r.dir.z).normalize();
        const e = (elevDeg(r.dir) + (pl + ph) / 2) / DEG;
        implied.multiplyScalar(Math.cos(e)).setY(Math.sin(e));
        const ang = r.vel.angleTo(implied) * DEG;
        assert.ok(ang < 25, `${label}: velocity ${ang.toFixed(1)} deg from the implied direction`);
        // string bed faces the target: closed for topspin, open for slice/volleys
        const faceAng = r.face.angleTo(r.dir) * DEG;
        assert.ok(faceAng < 30, `${label}: face ${faceAng.toFixed(1)} deg from the outgoing direction`);
        const fe = elevDeg(r.face) - elevDeg(r.dir);
        if (type === 'forehand' || type === 'backhand') assert.ok(fe < 0, `${label}: face should be closed (${fe.toFixed(1)})`);
        if (type === 'slice' || type.endsWith('Volley')) assert.ok(fe > 0, `${label}: face should be open (${fe.toFixed(1)})`);
        r.body.dispose();
      }
    });
  }
}

test('racket-head speed scales with power', () => {
  for (const type of ['forehand', 'backhand', 'slice', 'forehandVolley', 'serve']) {
    const [lo, hi] = SPEED[type];
    const slow = playStroke('right', type, { power: 0, topspin: SPIN[type] ?? 0.5 }).vel.length();
    const fast = playStroke('right', type, { power: 1, topspin: SPIN[type] ?? 0.5 }).vel.length();
    assert.ok(Math.abs(slow - lo) < lo * 0.08 + 0.5, `${type} power 0: ${slow.toFixed(1)}`);
    assert.ok(Math.abs(fast - hi) < hi * 0.08 + 0.5, `${type} power 1: ${fast.toFixed(1)}`);
  }
});

test('rushed strokes (started late) still meet the ball', () => {
  for (const type of Object.keys(STROKES)) {
    for (const lateBy of [0.3, 0.6, 0.85]) {
      const body = new PlayerBody({ handed: 'right' });
      const p = makePose('right');
      p.action = 'move';
      for (let i = 0; i < 40; i++) body.update(DT, p);
      const C = contactPointFor(type, p.position, p.yaw, 'right', BODY.contact[type].idealY);
      const t0 = Math.min(-0.08, strokeStart(type) + lateBy * -strokeStart(type));
      p.action = 'stroke';
      p.stroke = { type, contactPoint: C, t: t0, swingDir: forwardOf(p.yaw), topspin: 0.4, power: 0.6 };
      const n = Math.round(-t0 / DT);
      for (let i = 0; i < n; i++) {
        p.stroke.t = t0 + i * DT;
        body.update(DT, p);
      }
      p.stroke.t = 0;
      body.update(DT, p);
      const err = body.racketHead(new THREE.Vector3()).distanceTo(C);
      assert.ok(err < 0.03, `${type} started at t=${t0.toFixed(2)}: ${(err * 100).toFixed(1)} cm`);
      body.dispose();
    }
  }
});

test('contact stays exact while the body is still moving into the ball', () => {
  for (const type of ['forehand', 'backhand', 'forehandVolley']) {
    const r = playStroke('right', type, { move: new THREE.Vector3(0.8, 0, 0.3) });
    assert.ok(r.head.distanceTo(r.C) < 0.03, `${type}: ${(r.head.distanceTo(r.C) * 100).toFixed(1)} cm`);
  }
});

test('serve: tossHand() is at serveReleasePoint when the ball is released', () => {
  for (const handed of ['right', 'left']) {
    for (const yaw of [0, Math.PI, 0.4]) {
      const body = new PlayerBody({ handed });
      const p = makePose(handed, new THREE.Vector3(-2.1, 0, 12.2), yaw);
      p.action = 'serve';
      p.ballInHand = true;
      for (let i = 0; i < 90; i++) body.update(DT, p);
      const C = contactPointFor('serve', p.position, yaw, handed, BODY.contact.serve.idealY);
      const stroke = { type: 'serve', contactPoint: C, t: strokeStart('serve'), swingDir: forwardOf(yaw), topspin: 0.3, power: 0.8 };
      p.stroke = stroke;
      const rel = -STROKES.serve.release;
      const n = Math.round((rel - stroke.t) / DT);
      const t0 = stroke.t;
      for (let i = 1; i <= n; i++) {
        stroke.t = i === n ? rel : t0 + i * DT;
        body.update(DT, p);
      }
      const hand = body.tossHand(new THREE.Vector3());
      const R = serveReleasePoint(p.position, yaw, handed, new THREE.Vector3());
      assert.ok(hand.distanceTo(R) < 0.03, `${handed} yaw=${yaw}: toss hand ${(hand.distanceTo(R) * 100).toFixed(1)} cm from serveReleasePoint`);
      // the hand is rising at release (a real toss)
      const before = hand.clone();
      stroke.t += DT;
      body.update(DT, p);
      assert.ok(body.tossHand(new THREE.Vector3()).y > before.y, 'toss hand should still be rising at release');
      body.dispose();
    }
  }
});


// A stroke started late: on time vs with 60 % / 85 % of its time gone.
// Returns the windup's (start to the forward swing) largest hand and racket
// head excursion from the ready position (body space), its largest trunk
// turn (deg), its fastest racket head, and the racket's miss at contact.
function takeBack(type, lateBy) {
  const body = new PlayerBody({ handed: 'right' });
  const p = makePose('right');
  for (let i = 0; i < 60; i++) body.update(DT, p);
  const S = body.solver;
  const toBody = (w) => body.frame.worldToBody(w, new THREE.Vector3());
  const readyHead = toBody(body.racketHead(new THREE.Vector3()));
  const readyHand = S.racketOrigin.clone();
  const C = contactPointFor(type, p.position, p.yaw, 'right', BODY.contact[type].idealY);
  const st = strokeStart(type);
  const t0 = Math.min(-0.08, st + lateBy * -st);
  p.action = 'stroke';
  p.stroke = { type, contactPoint: C, t: t0, swingDir: forwardOf(p.yaw).add(new THREE.Vector3(0, 0.1, 0)).normalize(), topspin: 0.5, power: 0.7 };
  const r = { hand: 0, head: 0, turn: 0, v: 0, err: 0 };
  const n = Math.round(-t0 / DT);
  const prev = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    p.stroke.t = i === n ? 0 : t0 + i * DT;
    body.update(DT, p);
    const head = toBody(body.racketHead(new THREE.Vector3()));
    if (p.stroke.t <= body.stroke.tA + 1e-9) {
      r.head = Math.max(r.head, head.distanceTo(readyHead));
      r.hand = Math.max(r.hand, S.racketOrigin.distanceTo(readyHand));
      r.turn = Math.max(r.turn, Math.abs(body.out.pelvisYaw + body.out.spineYaw + body.out.chestYaw) * DEG);
      if (i > 0) r.v = Math.max(r.v, head.distanceTo(prev) / DT);
    }
    prev.copy(head);
  }
  r.err = body.racketHead(new THREE.Vector3()).distanceTo(C);
  body.dispose();
  return r;
}

test('a late-started stroke takes a compact take-back (less turn, hand nearer the body), not the full windup sped up', () => {
  // (round 1 played the whole windup up to 1.5x faster, then cut into it:
  // with 60 % of the time gone a backhand still turned 87 deg, its racket
  // head whipping round at 67 m/s; with 85 % gone, the full 118 deg turn)
  for (const type of ['forehand', 'backhand', 'slice']) {
    const full = takeBack(type, 0);
    const late = takeBack(type, 0.6);
    const block = takeBack(type, 0.85);
    const f = (r) => `hand ${r.hand.toFixed(2)} m, head ${r.head.toFixed(2)} m, turn ${r.turn.toFixed(0)} deg, ${r.v.toFixed(1)} m/s`;
    const msg = `${type}: on time ${f(full)}; 60 % late ${f(late)}; 85 % late ${f(block)}`;
    assert.ok(late.hand < 0.5 * full.hand && block.hand < 0.7 * full.hand, `hand not kept nearer the body. ${msg}`);
    assert.ok(late.turn < 0.5 * full.turn && block.turn < 0.6 * full.turn, `trunk turn not shortened. ${msg}`);
    assert.ok(late.head < 0.6 * full.head, `racket head travels as far. ${msg}`);
    assert.ok(late.v < 22 && block.v < 36, `windup too fast. ${msg}`);
    for (const r of [full, late, block]) assert.ok(r.err < 0.01, `${type}: racket ${(r.err * 100).toFixed(1)} cm from the ball at contact`);
  }
});

test('out-of-reach contact: arm reaches toward it, nothing explodes', () => {
  for (const type of Object.keys(STROKES)) {
    let ref = 0; // the same stroke's fastest racket head with the ball in reach
    for (const offset of [new THREE.Vector3(0, 0, 0), new THREE.Vector3(3, 0, 0), new THREE.Vector3(0, 3, 0), new THREE.Vector3(0, -2, 0), new THREE.Vector3(-1.5, 0, 2.5)]) {
      const inReach = offset.lengthSq() === 0;
      // a ball 3 m above a jump stroke's contact is past what the leap can
      // rise to in time: still no pop, but the hand ends at full stretch
      // short of the planned point
      const leapLimited = STROKE_DEFS[type].jump > 0.1 && offset.y > 0;
      const body = new PlayerBody({ handed: 'right' });
      const p = makePose('right');
      for (let i = 0; i < 20; i++) body.update(DT, p);
      const C = contactPointFor(type, p.position, p.yaw, 'right', BODY.contact[type].idealY).add(offset);
      p.action = 'stroke';
      p.stroke = { type, contactPoint: C, t: strokeStart(type), swingDir: new THREE.Vector3(0, 0.1, 1).normalize(), topspin: 0.5, power: 1 };
      const h = new THREE.Vector3();
      const prev = new THREE.Vector3();
      let vmax = 0;
      let first = true;
      for (let t = strokeStart(type); t < STROKES[type].follow; t += DT) {
        p.stroke.t = Math.abs(t) < DT / 2 ? 0 : t;
        body.update(DT, p);
        body.racketHead(h);
        assert.ok(Number.isFinite(h.x + h.y + h.z), `${type}: NaN`);
        if (!first) vmax = Math.max(vmax, h.distanceTo(prev) / DT);
        first = false;
        prev.copy(h);
        if (p.stroke.t === 0) {
          // head ends up nearer the far ball than where the arm starts
          const shoulder = body.frame.bodyToWorld(body.solver.shoulderHit, new THREE.Vector3());
          if (!inReach) assert.ok(h.distanceTo(C) < shoulder.distanceTo(C), `${type}: racket should reach toward ${offset.toArray()}`);
          // ... met at the reachable point on the way to it: the arm near
          // full stretch, not aimed at a point metres beyond the hand (it
          // was 2.2-5.5 arm lengths; the rest is the trunk not getting
          // quite as far as the plan assumed)
          if (!leapLimited) assert.ok(body.solver.hitReach < 1.3, `${type} ${offset.toArray()}: wrist target ${body.solver.hitReach.toFixed(2)} arm lengths from the shoulder at contact`);
        }
      }
      // no pop anywhere in the swing: no faster than the same swing at a
      // ball in reach (in a match the far-ball forward swing flipped the
      // racket at up to 64 m/s)
      if (inReach) ref = vmax;
      else assert.ok(vmax < Math.max(1.2 * ref, ref + 8), `${type} ${offset.toArray()}: racket head at ${vmax.toFixed(1)} m/s (${ref.toFixed(1)} with the ball in reach)`);
      for (const v of body.solver.pos) assert.ok(Number.isFinite(v.x + v.y + v.z));
      body.dispose();
    }
  }
});

test('update() works with stroke = null for every action and odd inputs', () => {
  const actions = ['idle', 'ready', 'move', 'stroke', 'serve', 'walk', 'celebrate', 'dejected', 'bogus'];
  for (const handed of ['right', 'left']) {
    const body = new PlayerBody({ handed });
    const p = makePose(handed);
    let t = 0;
    for (const action of actions) {
      p.action = action;
      for (let i = 0; i < 90; i++) {
        t += DT;
        p.velocity.set(Math.sin(t * 1.3) * 4, 0, Math.cos(t * 0.7) * 3);
        p.position.addScaledVector(p.velocity, DT);
        p.yaw = Math.sin(t) * 2;
        p.splitStep = i < 40 ? i * DT : null;
        p.lookAt = i % 30 === 0 ? null : p.lookAt || new THREE.Vector3(0, 1, 0);
        body.update(i === 5 ? 0 : i === 6 ? 0.5 : DT, p);
        for (const v of body.solver.pos) assert.ok(Number.isFinite(v.x + v.y + v.z), `${handed} ${action}: NaN bone`);
        const h = body.racketHead(new THREE.Vector3());
        assert.ok(Number.isFinite(h.x + h.y + h.z));
        assert.ok(Number.isFinite(body.tossHand(new THREE.Vector3()).y));
      }
    }
    // teleport between points and an unknown stroke type
    p.position.set(30, 0, 30);
    p.stroke = { type: 'tweener', contactPoint: new THREE.Vector3(), t: 0, swingDir: new THREE.Vector3(0, 0, 1), topspin: 0, power: 0 };
    body.update(DT, p);
    assert.ok(Number.isFinite(body.racketHead(new THREE.Vector3()).x));
    body.dispose();
  }
});

test('feet stay planted: no skating while standing or shuffling', () => {
  const body = new PlayerBody({ handed: 'right' });
  const p = makePose('right', new THREE.Vector3(0, 0, -11), 0);
  p.action = 'move';
  body.update(DT, p); // first update places the feet
  // shuffle to the right for 1.5 s, then stop
  for (let i = 0; i < 360; i++) {
    p.velocity.set(i < 180 ? -1.6 : 0, 0, 0);
    p.position.addScaledVector(p.velocity, DT);
    const before = body.stepper.feet.map((f) => (f.swinging ? null : f.plant.clone()));
    body.update(DT, p);
    body.stepper.feet.forEach((f, k) => {
      if (before[k] && !f.swinging && f.ground > DT * 1.5) assert.ok(f.plant.distanceTo(before[k]) < 1e-9, 'planted foot moved');
    });
  }
  // after stopping, the body settles with both feet down near their rest spots
  for (let k = 0; k < 2; k++) assert.ok(!body.stepper.feet[k].swinging);
  assert.ok(body.stepper.restError(body.frame, body.req, 0) < 0.15);
  assert.ok(body.stepper.restError(body.frame, body.req, 1) < 0.15);
  body.dispose();
});

test('mesh budget: <= 25 draw calls and <= 16k triangles per body', () => {
  const body = new PlayerBody({ handed: 'right', colors: { shirt: 0xcc2222 } });
  let calls = 0;
  let tris = 0;
  body.group.traverse((o) => {
    if (o.isMesh) {
      calls++;
      const g = o.geometry;
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
  });
  assert.ok(calls <= 25, `${calls} draw calls`);
  assert.ok(tris <= 16000, `${tris} triangles`);
  body.dispose();
});

// --- polish: hands, wrist, budget ------------------------------------------------
import { DIM, BONE, WRIST_LIMIT, wristExcess } from '../src/character/skeleton.js';

const W_GRIP = 0;
const W_OPEN = 1;
const W_CUP = 2;
function settle(body, p, frames = 90) {
  for (let i = 0; i < frames; i++) body.update(DT, p);
}

test('hand poses follow what the body is doing', () => {
  for (const handed of ['right', 'left']) {
    const body = new PlayerBody({ handed });
    const p = makePose(handed);
    const hit = body.handWeights[0];
    const off = body.handWeights[1];
    // ready: off hand on the throat
    settle(body, p);
    assert.ok(off[W_GRIP] > 0.95, `ready: off hand grip ${off[W_GRIP]}`);
    // pre-serve with the ball: cupped
    p.action = 'serve';
    p.ballInHand = true;
    settle(body, p, 120);
    assert.ok(off[W_CUP] > 0.95, `serve stance: off hand cup ${off[W_CUP]}`);
    // the toss: cupped until release, then open (flat) with the arm up
    const C = contactPointFor('serve', p.position, p.yaw, handed, BODY.contact.serve.idealY);
    p.stroke = { type: 'serve', contactPoint: C, t: strokeStart('serve'), swingDir: forwardOf(p.yaw), topspin: 0.3, power: 0.8 };
    const rel = -STROKES.serve.release;
    for (; p.stroke.t < rel - 0.02; p.stroke.t += DT) body.update(DT, p);
    assert.ok(off[W_CUP] > 0.95, `toss before release: cup ${off[W_CUP]}`);
    for (; p.stroke.t < rel + 0.15; p.stroke.t += DT) body.update(DT, p);
    assert.ok(off[W_OPEN] > 0.9, `after release: open ${off[W_OPEN]}`);
    // running: off hand free and open
    p.stroke = null;
    p.ballInHand = false;
    p.action = 'move';
    for (let i = 0; i < 120; i++) {
      p.velocity.set(0, 0, 4);
      p.position.addScaledVector(p.velocity, DT);
      body.update(DT, p);
    }
    assert.ok(off[W_OPEN] > 0.9, `running: open ${off[W_OPEN]}`);
    // celebrating: a fist (the grip shape)
    p.velocity.set(0, 0, 0);
    p.action = 'celebrate';
    settle(body, p, 120);
    assert.ok(off[W_GRIP] > 0.9, `celebrate: fist ${off[W_GRIP]}`);
    // the hitting hand never lets go of the racket
    assert.equal(hit[W_GRIP], 1);
    // weights are a partition of unity and the mesh shows them
    for (const w of [hit, off]) assert.ok(Math.abs(w[0] + w[1] + w[2] - 1) < 1e-5);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(body.handShown[1][k] - off[k]) < 0.005);
    body.dispose();
  }
});

test('hand shapes: grip wraps the handle, cup holds a ball at tossHand()', () => {
  const body = new PlayerBody({ handed: 'right' });
  for (const H of body.hands) {
    const n = (H.to - H.from) * 3;
    for (const pose of ['grip', 'open', 'cup']) assert.equal(H.shapes[pose].pos.length, n);
    // cup: the ball (radius 0.0335) centred at DIM.ballInHand rests on the
    // palm and fingers - nothing inside it, skin within a few mm of it
    const c = new THREE.Vector3(...DIM.ballInHand);
    const P = H.shapes.cup.pos;
    let min = Infinity;
    let near = 0;
    for (let i = 0; i < P.length; i += 3) {
      const d = Math.hypot(P[i] - c.x, P[i + 1] - c.y, P[i + 2] - c.z);
      min = Math.min(min, d);
      if (d < 0.0335 + 0.01) near++;
    }
    assert.ok(min > 0.0335 - 0.0035, `cup: skin ${((0.0335 - min) * 1000).toFixed(1)} mm inside the ball`);
    assert.ok(min < 0.0335 + 0.002, `cup: the ball floats ${((min - 0.0335) * 1000).toFixed(1)} mm off the palm`);
    assert.ok(near >= 10, `cup: only ${near} vertices within 1 cm of the ball`);
    // grip: fingers wrap round the racket axis through DIM.palm (the wrap
    // goes most of the way round: vertices on the far side of the handle)
    const a = new THREE.Vector3(...DIM.palm);
    const G = H.shapes.grip.pos;
    let front = 0;
    for (let i = 0; i < G.length; i += 3) if (G[i + 2] > a.z + 0.017) front++;
    assert.ok(front > 30, `grip: ${front} vertices in front of the handle`);
  }
  body.dispose();
});

test('tossHand() is the centre of the ball cupped in the palm, palm turned up', () => {
  const body = new PlayerBody({ handed: 'right' });
  const p = makePose('right');
  p.action = 'serve';
  p.ballInHand = true;
  settle(body, p, 120);
  // ball point = hand bone frame * DIM.ballInHand
  const S = body.solver;
  const local = new THREE.Vector3(...DIM.ballInHand).applyQuaternion(S.quat[BONE.handOff]).add(S.pos[BONE.handOff]);
  assert.ok(local.distanceTo(S.ballPoint) < 1e-9);
  assert.ok(body.handWeights[1][W_CUP] > 0.95);
  // palm turned up under the ball while it is held
  const palm = new THREE.Vector3(0, 0, 1).applyQuaternion(S.quat[BONE.handOff]);
  assert.ok(palm.y > 0.5, `palm should face up under the ball (${palm.y.toFixed(2)})`);
  body.dispose();
});

test('wrist stays inside a real wrist range (elbow swivel / forearm roll / regrip absorb the rest)', () => {
  assert.ok(Math.abs(WRIST_LIMIT.flex - 70 / DEG) < 1e-9 && Math.abs(WRIST_LIMIT.dev - 35 / DEG) < 1e-9);
  // neutral hand: inside; 90 deg of flexion or 50 of deviation: outside
  const q = new THREE.Quaternion();
  assert.ok(wristExcess(new THREE.Vector3(0, 1, 0), q) < 0);
  assert.ok(wristExcess(new THREE.Vector3(0, 0.2, 1), q) > 0);
  assert.ok(wristExcess(new THREE.Vector3(Math.sin(0.87), Math.cos(0.87), 0), q) > 0);
  // base poses: always inside (both hands)
  const body = new PlayerBody({ handed: 'right' });
  const p = makePose('right');
  for (const action of ['ready', 'idle', 'walk', 'serve', 'celebrate', 'dejected']) {
    p.action = action;
    p.ballInHand = action === 'serve';
    settle(body, p, 150);
    for (let i = 0; i < 60; i++) {
      body.update(DT, p);
      for (const k of [0, 1]) assert.ok(body.solver.wristExcess[k] < 0.05, `${action}: wrist ${k} ${body.solver.wristExcess[k].toFixed(2)} beyond`);
    }
  }
  body.dispose();
  // strokes: the hitting wrist is within 1.25x the range on most frames (the
  // authored racket path is kept exactly, so a few fast-swing frames may still
  // exceed it), and the forearm always rolls with the hand
  const fractions = [];
  for (const type of Object.keys(STROKES)) {
    const b = new PlayerBody({ handed: 'right' });
    const q2 = makePose('right');
    settle(b, q2, 60);
    if (type === 'serve') {
      q2.action = 'serve';
      q2.ballInHand = true;
      settle(b, q2, 90);
    } else q2.action = 'stroke';
    const C = contactPointFor(type, q2.position, q2.yaw, 'right', BODY.contact[type].idealY);
    q2.stroke = { type, contactPoint: C, t: strokeStart(type), swingDir: forwardOf(q2.yaw), topspin: SPIN[type] ?? 0.5, power: 0.7 };
    let n = 0;
    let bad = 0;
    for (; q2.stroke.t < STROKES[type].follow; q2.stroke.t += DT) {
      b.update(DT, q2);
      n++;
      if (b.solver.wristExcess[0] > 0.25) bad++;
      const S = b.solver;
      const hz = new THREE.Vector3(0, 0, 1).applyQuaternion(S.quat[BONE.handHit]);
      const fy = new THREE.Vector3(0, 1, 0).applyQuaternion(S.quat[BONE.forearmHit]);
      const fz = new THREE.Vector3(0, 0, 1).applyQuaternion(S.quat[BONE.forearmHit]);
      const hp = hz.addScaledVector(fy, -hz.dot(fy));
      if (hp.lengthSq() > 0.01) assert.ok(hp.normalize().dot(fz) > 0.99, `${type}: forearm does not roll with the hand`);
    }
    if (process.env.WRIST_STATS) console.log(type, ((bad / n) * 100).toFixed(0) + '%');
    assert.ok(bad / n < 0.35, `${type}: wrist beyond 1.25x its range on ${((bad / n) * 100).toFixed(0)}% of frames`);
    fractions.push(bad / n);
    b.dispose();
  }
  const mean = fractions.reduce((x, y) => x + y, 0) / fractions.length;
  assert.ok(mean < 0.15, `wrist beyond 1.25x its range on ${(mean * 100).toFixed(0)}% of stroke frames`);
});

// (9.5k until round 2 added ~0.5k of face and kit detail: eye sockets,
// cap logo, back yoke seam, shorts hem band, sock stripe; 9.75k until polish
// pass 2's sculpted head, eyes, ears, hair cuts and headwear, chest and
// logo: +5.7k at most per player (the pass's budget: +20k for both), the
// same draw calls)
test('mesh budget with the built-in racket: <= 6 draw calls, <= 15.5k triangles; update() is allocation-free-sized', () => {
  for (const colors of [{}, { shirt: 0xf4f4f2, shorts: 0x1c2a4a, cap: 0x1c2a4a }, { shirt: 0xc8202a, shorts: 0x18181c }, ...LOOKS.map((look) => ({ look }))]) {
    const body = new PlayerBody({ handed: 'left', colors });
    let calls = 0;
    let tris = 0;
    body.group.traverse((o) => {
      if (o.isMesh) {
        calls++;
        tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      }
      if (o.material && o.material.map) assert.ok(o.material.map.image.width <= 512 && o.material.map.image.height <= 512);
    });
    assert.ok(calls <= 6, `${calls} draw calls`);
    assert.ok(tris <= 15500, `${tris} triangles`);
    body.dispose();
  }
  // hand blending touches only the hand range and keeps a single update range
  const body = new PlayerBody({ handed: 'right' });
  const p = makePose('right');
  p.action = 'move';
  for (let i = 0; i < 200; i++) {
    p.velocity.set(0, 0, i < 100 ? 4 : 0);
    p.position.addScaledVector(p.velocity, DT);
    p.action = i < 100 ? 'move' : 'ready';
    body.update(DT, p);
    assert.ok(body.mesh.geometry.attributes.position.updateRanges.length <= 1);
  }
  body.dispose();
});

// Biomechanics of the key positions, measured on the solved skeleton (body
// space), for both hands: the serve's trophy position has the elbow bent
// about a right angle with the racket up and the knees loaded (a straight
// arm held out to the side reads as a wave), the racket then drops behind
// the back before it comes up to the ball, and after the follow-through the
// racket goes back to the ready position at a human pace.
function strokeFrames(handed, type, times, { afterFollow = 0 } = {}) {
  const body = new PlayerBody({ handed });
  const p = makePose(handed, new THREE.Vector3(0, 0, -11.5), Math.PI);
  for (let i = 0; i < 60; i++) body.update(DT, p);
  const C = contactPointFor(type, p.position, p.yaw, handed, BODY.contact[type].idealY);
  if (type === 'serve') {
    p.action = 'serve';
    p.ballInHand = true;
    for (let i = 0; i < 120; i++) body.update(DT, p);
  } else p.action = 'stroke';
  const stroke = { type, contactPoint: C, t: strokeStart(type), swingDir: forwardOf(p.yaw).add(new THREE.Vector3(0, type === 'serve' ? -0.1 : 0.1, 0)).normalize(), topspin: type === 'serve' ? 0.3 : 0.5, power: 0.8 };
  p.stroke = stroke;
  const S = body.solver;
  const B = { sh: 5, el: 6, wr: 7, hipH: 11, kneeH: 12, ankH: 13, hipO: 14, kneeO: 15, ankO: 16 };
  const angle = (a, b, c) => 180 - new THREE.Vector3().subVectors(S.pos[b], S.pos[a]).angleTo(new THREE.Vector3().subVectors(S.pos[c], S.pos[b])) * DEG;
  const out = [];
  const end = STROKES[type].follow + afterFollow;
  const prevHead = new THREE.Vector3();
  let k = 0;
  for (let t = strokeStart(type); t <= end + 1e-9; t += DT) {
    stroke.t = t;
    if (t >= STROKES[type].follow) p.stroke = null;
    body.update(DT, p);
    const head = body.racketHead(new THREE.Vector3());
    const speed = k++ ? head.distanceTo(prevHead) / DT : 0;
    prevHead.copy(head);
    const near = times.find((x) => Math.abs(x - t) < DT / 2);
    out.push({
      t,
      at: near,
      speed,
      elbow: angle(B.sh, B.el, B.wr),
      kneeH: 180 - angle(B.hipH, B.kneeH, B.ankH),
      kneeO: 180 - angle(B.hipO, B.kneeO, B.ankO),
      wristAboveShoulder: S.pos[B.wr].y - S.pos[B.sh].y,
      handToShoulder: S.pos[B.wr].distanceTo(S.pos[B.sh]),
      headBelowHand: S.pos[B.wr].y - S.racketHead.y,
    });
  }
  body.dispose();
  return out;
}

test('serve: a real trophy position (bent elbow, racket up, knees loaded), then the racket drops behind the back', () => {
  for (const handed of ['right', 'left']) {
    const f = strokeFrames(handed, 'serve', []);
    const at = (t) => f.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    for (const t of [-0.5, -0.42, -0.36]) {
      const x = at(t);
      // elbow interior angle about a right angle (it was ~145 deg: a straight arm)
      assert.ok(x.elbow > 70 && x.elbow < 120, `${handed} t=${t}: trophy elbow ${x.elbow.toFixed(0)} deg`);
      assert.ok(x.handToShoulder < 0.48, `${handed} t=${t}: hand ${x.handToShoulder.toFixed(2)} m from the shoulder`);
      assert.ok(x.wristAboveShoulder > 0.15, `${handed} t=${t}: hand only ${x.wristAboveShoulder.toFixed(2)} m above the shoulder`);
      assert.ok(x.headBelowHand < -0.25, `${handed} t=${t}: racket head not up (${x.headBelowHand.toFixed(2)})`);
    }
    // knees loaded into the trophy (the back knee bent > 55 deg)
    const knee = Math.max(...f.filter((x) => x.t > -0.7 && x.t < -0.35).map((x) => Math.max(x.kneeH, x.kneeO)));
    assert.ok(knee > 55, `${handed}: knees only bent ${knee.toFixed(0)} deg into the trophy`);
    // racket drop: head well below the hand, elbow deeply bent, hand by the head
    const drop = f.filter((x) => x.t > -0.16 && x.t < -0.03);
    const deepest = drop.reduce((a, b) => (b.headBelowHand > a.headBelowHand ? b : a));
    assert.ok(deepest.headBelowHand > 0.3, `${handed}: racket drop only ${deepest.headBelowHand.toFixed(2)} m below the hand`);
    assert.ok(Math.min(...drop.map((x) => x.elbow)) < 90, `${handed}: elbow never bends past 90 deg in the drop`);
    assert.ok(Math.max(...drop.map((x) => x.handToShoulder)) < 0.42, `${handed}: hand away from the head in the drop`);
  }
});

test('after the follow-through the racket goes back to ready at a human pace (no snap)', () => {
  for (const type of ['forehand', 'backhand', 'slice', 'forehandVolley', 'backhandVolley', 'overhead', 'serve']) {
    for (const handed of ['right', 'left']) {
      const f = strokeFrames(handed, type, [], { afterFollow: 0.6 });
      const D = { forehand: 0.2, backhand: 0.2, slice: 0.22, forehandVolley: 0.16, backhandVolley: 0.16, overhead: 0.22, serve: 0.3 }[type];
      const after = f.filter((x) => x.t > D);
      const vmax = Math.max(...after.map((x) => x.speed));
      // (the swing itself reaches 18-50 m/s; recovering it was 30+ m/s)
      assert.ok(vmax < 12, `${type} ${handed}: racket head at ${vmax.toFixed(1)} m/s after the follow-through`);
    }
  }
});

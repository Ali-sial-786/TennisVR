// The racket head's speed through a stroke (fourth audit): it builds up over
// the forward swing, and after the hit it only falls until the finish. (It
// stopped a tenth of a second after the hit and set off again: a swing in two
// beats.) Speeds are seen from the player's hips.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TennisGame } from '../src/game/game.js';
import { PlayerBody } from '../src/character/playerBody.js';
import { contactPointFor, strokeEnd, strokeStart } from '../src/character/strokeSpec.js';
import { BONE } from '../src/character/skeleton.js';

const FINISH_AT = { forehand: 0.38, backhand: 0.38, slice: 0.45, serve: 0.42, overhead: 0.48, forehandVolley: 0.42, backhandVolley: 0.42 }; // s: the finish is reached
const HZ = 120;
const DT = 1 / HZ;
const at = new THREE.Vector3();
// the racket head from the hips, in the body's own frame
const head = (body, out) => {
  body.racketHead(at);
  return body.frame.worldToBody(at, out).sub(body.solver.pos[BONE.pelvis]);
};
// v[i]: speed (m/s) at i * DT after the hit
function judge(v, type, finish) {
  const settle = FINISH_AT[type];
  // a blocked ball: the racket stops soon after it; else about 25, 16, 10, 6 ... 0 m/s
  const T = finish === 4 ? 0.2 : 0.38;
  let low = v[2];
  let rise = 0;
  let share = 9;
  for (let i = 2; i < v.length && i * DT < settle - 0.03; i++) {
    const t = i * DT;
    low = Math.min(low, v[i]);
    rise = Math.max(rise, v[i] - low);
    const ref = v[1] * Math.pow(Math.max(0, 1 - t / T), 3);
    if (ref > 1.5) share = Math.min(share, v[i] / ref);
  }
  return { rise, share };
}

const GRID = [];
for (const handed of ['right', 'left']) {
  for (let finish = 0; finish <= 4; finish++) for (const y of finish === 3 ? [0.6, 0.8, 1] : [0.7, 1, 1.35]) GRID.push([handed, 'forehand', finish, y, 0.6]);
  for (const y of [0.7, 1, 1.3]) {
    GRID.push([handed, 'backhand', -1, y, 0.6], [handed, 'backhand', -1, y, 0.15]);
    GRID.push([handed, 'slice', -1, y, -0.5]);
  }
  GRID.push([handed, 'serve', -1, 2.7, 0.3], [handed, 'overhead', -1, 2.5, 0]);
  GRID.push([handed, 'forehandVolley', -1, 1.2, 0], [handed, 'backhandVolley', -1, 1.2, 0]);
}

test('after the hit the racket head slows down once: no second beat, no stop, in every stroke and finish, both hands', () => {
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const stats = [];
  for (const [handed, type, finish, y, ts] of GRID) {
    const s = handed === 'right' ? 1 : -1;
    const body = new PlayerBody({ handed });
    body.stroke.finishHeld = finish;
    const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
    // (over the head: on the run, as in play)
    if (finish === 3) p.velocity.set(3.5 * s, 0, 0);
    for (let i = 0; i < 40; i++) body.update(DT, p);
    const there = p.position.clone().addScaledVector(p.velocity, -strokeStart(type));
    p.stroke = { type, contactPoint: contactPointFor(type, there, 0, handed, y), t: 0, swingDir: new THREE.Vector3(0.1 * s, 0.12, 1).normalize(), topspin: ts, power: 0.8 };
    const v = [];
    for (let i = Math.round(strokeStart(type) / DT); i * DT < 0.6; i++) {
      if (p.stroke) p.stroke.t = i * DT;
      if (i * DT >= strokeEnd(type)) p.stroke = null;
      if (i > 0) p.velocity.multiplyScalar(Math.exp(-4 * DT));
      p.position.addScaledVector(p.velocity, DT);
      body.update(DT, p);
      head(body, p1);
      if (i >= 0) v[i] = p1.distanceTo(p0) * HZ;
      p0.copy(p1);
    }
    const { rise, share } = judge(v, type, finish);
    const id = `${handed} ${type}${finish >= 0 ? ` finish ${finish}` : ''} y ${y}`;
    stats.push([rise, share, id]);
    if (process.env.SWING_STATS) continue;
    assert.ok(rise < 1.1, `${id}: the racket speeds up again by ${rise.toFixed(1)} m/s after the hit`);
    assert.ok(share > 0.38, `${id}: the racket down to ${(share * 100).toFixed(0)} % of a smooth slowing-down`);
    body.dispose();
  }
  if (process.env.SWING_STATS) {
    console.log('rise', stats.sort((a, b) => b[0] - a[0]).slice(0, 6).map((x) => `${x[0].toFixed(2)} ${x[2]}`));
    console.log('share', stats.sort((a, b) => a[1] - b[1]).slice(0, 6).map((x) => `${x[1].toFixed(2)} ${x[2]}`));
  }
});

test('match strokes: the racket head comes in over a tenth of a second and goes out without a second beat (both hands)', () => {
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const med = (a, q = 0.5) => [...a].sort((x, y) => x - y)[Math.floor(q * (a.length - 1))];
  for (const [handed, seed, skill, surface] of [
    ['right', 5, 'pro', 'hard'],
    ['left', 23, 'legend', 'clay'],
  ]) {
    const g = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface, sets: 1, seed, farHanded: handed });
    const body = new PlayerBody({ handed });
    const all = [];
    let cur = null;
    for (let f = 0; f < HZ * 60 * 5; f++) {
      g.step(DT, null);
      g.events.length = 0;
      const s = g.far.pose.stroke;
      body.update(DT, g.far.pose);
      head(body, p1);
      const v = p1.distanceTo(p0) * HZ;
      p0.copy(p1);
      if (s && (!cur || cur.type !== s.type || s.t < cur.t)) {
        cur = { type: s.type, t: s.t, v: [], before: 0, reach: 0, finish: 0, time: g.time };
        all.push(cur);
      } else if (!s && cur && cur.t < FINISH_AT[cur.type]) cur = null; // (played on by the body alone: the tests above)
      if (!cur) continue;
      if (s) cur.t = s.t;
      // (the hitting hand stays on the handle: the arm is long enough for the path)
      if (s && s.t > -0.12 && s.t < 0.3) cur.reach = Math.max(cur.reach, body.solver.hitReach);
      if (cur.t >= 0 && s) {
        cur.v.push(v);
        cur.finish = body.stroke.finish;
      } else if (s && s.t > -0.105) cur.before ||= v;
    }
    const done = all.filter((c) => c.v.length > 0.34 * HZ);
    const j = done.map((c) => ({ ...judge(c.v, c.type, c.finish), id: `${handed} ${c.type} finish ${c.finish} at ${c.time.toFixed(1)} s` }));
    if (process.env.SWING_STATS) {
      console.log(handed, done.length, 'rise', j.sort((a, b) => b.rise - a.rise).slice(0, 5).map((x) => `${x.rise.toFixed(2)} ${x.id}`));
      console.log('share', j.sort((a, b) => a.share - b.share).slice(0, 5).map((x) => `${x.share.toFixed(2)} ${x.id}`));
      for (const t of ['forehand', 'backhand']) console.log(t, med(done.filter((c) => c.type === t).map((c) => c.before)));
      continue;
    }
    assert.ok(done.length >= 25, `${done.length} strokes`);
    assert.ok(med(j.map((x) => x.rise), 0.95) < 1.1, `${handed}: ${j.filter((x) => x.rise > 1.1).map((x) => `${x.id} ${x.rise.toFixed(1)}`).join(', ')} m/s up again`);
    for (const x of j) {
      assert.ok(x.rise < 2, `${x.id}: speeds up again by ${x.rise.toFixed(1)} m/s after the hit`);
      assert.ok(x.share > 0.35, `${x.id}: down to ${(x.share * 100).toFixed(0)} % of a smooth slowing-down`);
    }
    assert.ok(med(done.map((c) => c.reach), 0.9) < 1.03, `the racket out of the hand's reach: ${med(done.map((c) => c.reach), 0.9).toFixed(2)} arm lengths`);
    for (const type of ['forehand', 'backhand']) {
      const b = med(done.filter((c) => c.type === type).map((c) => c.before));
      assert.ok(b > 7, `${handed} ${type}: ${b.toFixed(1)} m/s a tenth of a second before the hit`);
    }
    body.dispose();
  }
});

test('a groundstroke is one long swing: lag, extension, the racket still fast past the ball, and no reversal where the take-back becomes the swing', () => {
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  for (const handed of ['right', 'left']) {
    // (over the head, finish 3, the racket goes up more than through; a slice is hit from a shorter swing)
    for (const [type, finish] of [['forehand', 0], ['forehand', 1], ['forehand', 2], ['forehand', 3], ['backhand', -1], ['slice', -1]]) {
      for (const y of [0.7, 1, 1.3]) {
        const body = new PlayerBody({ handed });
        body.stroke.finishHeld = finish;
        const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
        for (let i = 0; i < 40; i++) body.update(DT, p);
        p.stroke = { type, contactPoint: contactPointFor(type, p.position, 0, handed, y), t: 0, swingDir: new THREE.Vector3(0, 0.12, 1).normalize(), topspin: 0.6, power: 0.8 };
        const v = [];
        let turn = 0;
        let hit = 0;
        let ahead = 0;
        let path = 0;
        for (let i = Math.round(strokeStart(type) / DT); i * DT < 0.2; i++) {
          p.stroke.t = i * DT;
          body.update(DT, p);
          head(body, p1);
          v1.subVectors(p1, p0).multiplyScalar(HZ);
          const t = i * DT;
          // (the change of the head's velocity from one frame to the next, before the arm whips through)
          if (t > -0.3 && t < -0.12) turn = Math.max(turn, v1.distanceTo(v0));
          if (t > -0.25 && t <= 0) path += v1.length() * DT;
          if (i === 0) hit = p1.z;
          if (i >= 0) {
            v[i] = v1.length();
            ahead = Math.max(ahead, p1.z - hit);
          }
          v0.copy(v1);
          p0.copy(p1);
        }
        const share = (t) => v[Math.round(t * HZ)] / v[0];
        const id = `${handed} ${type}${finish >= 0 ? ` finish ${finish}` : ''} y ${y}`;
        if (process.env.SWING_STATS) console.log(id, 'turn', turn.toFixed(2), 'path', path.toFixed(2), 'ahead', ahead.toFixed(2), share(0.05).toFixed(2), share(0.1).toFixed(2));
        else {
          assert.ok(turn < 2, `${id}: the racket jerks by ${turn.toFixed(1)} m/s in a frame of the take-back`);
          assert.ok(path > (type === 'slice' ? 1.2 : 1.9), `${id}: ${path.toFixed(2)} m of forward swing`);
          assert.ok(ahead > (finish === 3 ? 0.3 : 0.4), `${id}: goes ${ahead.toFixed(2)} m on through the ball`);
          assert.ok(share(0.05) > 0.61 && share(0.1) > 0.36, `${id}: ${(100 * share(0.05)).toFixed(0)} % and ${(100 * share(0.1)).toFixed(0)} % of the speed left 0.05 and 0.1 s after the hit`);
        }
        body.dispose();
      }
    }
  }
});

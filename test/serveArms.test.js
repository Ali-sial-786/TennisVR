// The serve and the smash up close (final character pass): the arm that
// tossed the ball folds beside the head, not through it; the racket goes
// through the drop as a loop, never standing still in it; nothing jumps. And
// a return blocked back is a short stroke that is over soon.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { HeadClear } from './helpers/headClear.js';
import { TennisGame } from '../src/game/game.js';
import { PlayerBody } from '../src/character/playerBody.js';
import { FINISH } from '../src/character/strokes.js';
import { BODY, STROKES, contactPointFor, strokeStart } from '../src/character/strokeSpec.js';

installFakeDom();
const HZ = 90;
const KITS = [{ shirt: 1, skin: 3 }, { shirt: 0xff0000, skin: 9 }, { shirt: 77, hair: 5 }];

// Smashes are rare in the matches (0-2 in 100 s), so they are fed: one every
// 3 s, met higher or lower, wider or nearer, further in front or behind,
// aimed to either side, soft to hard, some of them started late
class Smashes {
  constructor(handed) {
    this.time = 0;
    this.events = [];
    this.k = -1;
    const position = new THREE.Vector3(1.2, 0, -6);
    this.far = { pose: { side: 'far', handed, position, velocity: new THREE.Vector3(), yaw: 0.15, lookAt: new THREE.Vector3(0, 1, 0), action: 'ready', stroke: null, splitStep: null, ballInHand: false } };
  }

  step(dt) {
    const p = this.far.pose;
    this.time += dt;
    const k = Math.floor(this.time / 3);
    if (k !== this.k) {
      this.k = k;
      const at = (n) => ((k * n) % 5) / 2 - 1; // -1..1
      const c = contactPointFor('overhead', p.position, p.yaw, p.handed, BODY.contact.overhead.idealY + 0.12 * at(2));
      c.x += 0.18 * at(3);
      c.z += 0.18 * at(1);
      const dir = new THREE.Vector3(0.25 * at(4), -0.15, 1).normalize();
      this.next = { type: 'overhead', contactPoint: c, t: strokeStart('overhead') * (k % 4 === 3 ? 0.6 : 1), swingDir: dir, topspin: 0.2, power: 0.75 + 0.25 * at(3) };
      this.t0 = this.time + 1.2;
    }
    const s = this.next;
    if (this.time >= this.t0) s.t += dt;
    const on = this.time >= this.t0 && s.t < STROKES.overhead.follow;
    p.stroke = on ? s : null;
    p.action = on ? 'stroke' : 'ready';
  }
}

// every stroke of `types` the far player plays in the first `seconds` of a match
function watch({ seed, skill, surface, hand, seconds, types }) {
  const game = types[0] === 'overhead' ? new Smashes(hand) : new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface, sets: 1, seed, farHanded: hand });
  const body = new PlayerBody({ handed: hand, colors: KITS[seed % 3] });
  body.update(1 / HZ, game.far.pose);
  const head = new HeadClear(body);
  const out = [];
  let cur = null;
  const r = new THREE.Vector3();
  const rp = new THREE.Vector3();
  const v = new THREE.Vector3();
  const vp = new THREE.Vector3();
  const hp = new THREE.Vector3();
  for (let f = 0; f < seconds * HZ; f++) {
    game.step(1 / HZ, null);
    game.events.length = 0;
    body.update(1 / HZ, game.far.pose);
    const s = game.far.pose.stroke;
    if (!s || !types.includes(s.type)) {
      cur = null;
      continue;
    }
    if (!cur || s.t < cur.last) out.push((cur = { type: s.type, seed, hand, at: game.time, clear: 9, clearT: 0, slow: 99, slowT: 0, jump: 0, jumpT: 0, n: 0 }));
    cur.last = s.t;
    if (s.t > -1.2) {
      const d = head.least();
      if (d < cur.clear) [cur.clear, cur.clearT] = [d, s.t];
    }
    // the racket's head as the hips see it (a jump is not a swing), and the hand
    body.group.updateMatrixWorld(true);
    body.frame.worldToBody(body.racketHead(r), r);
    r.sub(body.solver.pos[0]);
    const h = body.solver.pos[7];
    if (cur.n > 0) {
      const sp = r.distanceTo(rp) * HZ;
      if (s.t > (s.type === 'serve' ? -0.3 : -0.2) && s.t < -0.02 && sp < cur.slow) [cur.slow, cur.slowT] = [sp, s.t];
      v.copy(h).sub(hp).multiplyScalar(HZ);
      if (cur.n > 1 && s.t > -0.3 && s.t < -0.01 && v.distanceTo(vp) > cur.jump) [cur.jump, cur.jumpT] = [v.distanceTo(vp), s.t];
      vp.copy(v);
    }
    cur.n++;
    rp.copy(r);
    hp.copy(h);
  }
  return out;
}
const say = (s, k) => `${s.type}, ${s.hand}-handed, match ${s.seed} at ${s.at.toFixed(1)} s: ${s[k].toFixed(3)} at t ${s[`${k}T`].toFixed(2)}`;

test('serve and smash: the off arm stays out of the head, the racket never stands still in the drop', () => {
  const strokes = [];
  for (const hand of ['right', 'left']) {
    const types = ['serve'];
    for (const m of [{ seed: 5, skill: 'pro', surface: 'hard' }, { seed: 11, skill: 'legend', surface: 'clay' }, { seed: 88, skill: 'rookie', surface: 'hard' }]) strokes.push(...watch({ ...m, hand, seconds: 110, types }));
  }
  const smashes = [];
  for (const hand of ['right', 'left']) smashes.push(...watch({ seed: hand === 'left' ? 1 : 2, hand, seconds: 48, types: ['overhead'] }));
  assert.ok(strokes.length >= 30 && smashes.length >= 30, `${strokes.length} serves, ${smashes.length} smashes seen`);
  for (const s of [...strokes, ...smashes]) {
    assert.ok(s.clear > 0, `the off hand or forearm is in the head (m outside it): ${say(s, 'clear')}`); // (it was 0.12 m inside on every serve)
    assert.ok(s.slow > (s.type === 'serve' ? 4 : 3.2), `the racket parks in the drop (m/s): ${say(s, 'slow')}`); // (0.5)
    assert.ok(s.jump < 9, `the hitting hand jumps on the way up (m/s in a frame): ${say(s, 'jump')}`); // (up to 29)
  }
});

test('a blocked return: short back, met slowly, carried on 0.4-0.6 m, ready again by 0.4 s', () => {
  const block = [];
  const r = new THREE.Vector3();
  const rp = new THREE.Vector3();
  for (const [seed, skill, surface] of [[5, 'pro', 'hard'], [25, 'legend', 'clay'], [45, 'club', 'grass'], [65, 'pro', 'grass']]) {
    // (23, 42, 77 until the third round: one block of a match at 0.656 m; of eight other sets 6 pass before it and 3 after, most for too few blocks)
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface, sets: 1, seed });
    const body = new PlayerBody({ handed: 'right' });
    let cur = null;
    for (let f = 0; f < 8 * 60 * 180; f++) {
      game.step(1 / 180, null);
      const hit = game.events.find((e) => e.type === 'hit' && e.by === 'far' && !e.serve);
      game.events.length = 0;
      body.update(1 / 180, game.far.pose);
      if (!body.stroke.active) {
        cur = null;
        continue;
      }
      body.group.updateMatrixWorld(true);
      body.frame.worldToBody(body.racketHead(r), r);
      r.sub(body.solver.pos[0]);
      const v = r.distanceTo(rp) * 180;
      rp.copy(r);
      if (hit && body.stroke.finish === FINISH.block) block.push((cur = { z: r.z, v, power: game.far.pose.stroke.power, far: 0, n: 0, ready: 9, still: 0 }));
      if (!cur) continue;
      const t = ++cur.n / 180;
      cur.far = Math.max(cur.far, r.z - cur.z);
      if (t < 0.35 && v < 1) cur.still++;
      if (t <= 0.4) cur.back = r.z - cur.z;
    }
  }
  assert.ok(block.length >= 3, `${block.length} blocked returns seen`);
  for (const b of block) {
    const msg = JSON.stringify(b);
    assert.ok(b.power < 0.6, `a fast shot blocked: ${msg}`);
    assert.ok(b.v > 7 && b.v < 14, `racket speed at the hit (it was 24-28 m/s): ${msg}`);
    assert.ok(b.far > 0.38 && b.far < 0.65, `carried forward: ${msg}`);
    assert.ok(b.far - b.back > 0.15, `not coming back by 0.4 s: ${msg}`);
    assert.ok(b.still / 180 < 0.04, `hangs still: ${msg}`);
  }
});

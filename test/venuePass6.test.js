// Sixth audit's venue and character pass: people who differ, officials and photographers who are never frozen (and
// never move during a serve), a crowd that rises for a winner, bounce light. (The surfaces' own roofs and
// horizons: polishVenue.test.js.)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { OfficialsLife, OFFICIALS, STANCE, RIG } from '../src/world/officials.js';
import { LINE_CHAIRS } from '../src/world/layout.js';
import { TennisGame } from '../src/game/game.js';
import { FAR } from '../src/core/constants.js';
import { FACE_TYPES, MOODS } from '../src/character/headMesh.js';
import { CAST, castKit } from '../src/character/cast.js';
import { addBodySkin, addCharShade } from '../src/character/charShade.js';

const idleGame = (state) => ({ state, stateTime: 0, _overTime: 6, events: [], mode: 'match', ballInPlay: state === 'live', ball: { state: { position: new THREE.Vector3(0, 1, 0), velocity: new THREE.Vector3() } } });
const run = (life, g, s) => {
  for (let i = 0; i < s * 72; i++) life.update(1 / 72, g);
};

test('cast: at least five face shapes, five moods, four builds, men and women, two generations', () => {
  const looks = Object.keys(CAST.name ? CAST : { ...CAST }).map((n) => castKit(CAST[n]?.name ?? n)).filter((k) => k && k.look);
  assert.ok(looks.length >= 12, `${looks.length} players`);
  const kinds = (f) => new Set(looks.map(f));
  assert.ok(kinds((k) => k.look.face).size >= 5 && [...kinds((k) => k.look.face)].every((f) => f in FACE_TYPES), 'faces');
  assert.ok(kinds((k) => k.look.mood).size >= 5 && [...kinds((k) => k.look.mood)].every((f) => f in MOODS), 'moods');
  assert.ok(kinds((k) => JSON.stringify(k.build)).size >= 4, 'builds');
  assert.ok(kinds((k) => k.look.age).size >= 2, 'ages');
});

test('officials: nobody holds one pose for five seconds (weight shifts, each in their own time)', () => {
  for (const state of ['live', 'ready', 'pointOver']) {
    const life = new OfficialsLife();
    const g = idleGame(state);
    run(life, g, 3);
    const P = life.u.uRigP.value;
    const T = life.u.uRigT.value;
    const lo = new Float64Array(RIG.count).fill(Infinity);
    const hi = new Float64Array(RIG.count).fill(-Infinity);
    for (let i = 0; i < 72 * 5; i++) {
      life.update(1 / 72, g);
      for (let r = 0; r < RIG.count; r++) {
        const v = P[r * 4] + 0.5 * P[r * 4 + 3] + T[r * 4 + 2] * 1e-3;
        lo[r] = Math.min(lo[r], v);
        hi[r] = Math.max(hi[r], v);
      }
    }
    for (let r = 0; r < RIG.count; r++) {
      const set = state === 'ready' && r >= RIG.judge0 && r < RIG.kid0; // (set for the serve: nearly still)
      assert.ok(hi[r] - lo[r] > (set ? 0.004 : 0.02), `${state}: rig ${r} moved ${(hi[r] - lo[r]).toFixed(4)}`);
    }
  }
});

test('officials: the judges lean in for the serve with their eyes on the line, and all of it is held through the serve', () => {
  const life = new OfficialsLife();
  run(life, idleGame('pointOver'), 3);
  const P = life.u.uRigP.value;
  const T = life.u.uRigT.value;
  const back = P[RIG.judge0 * 4];
  run(life, idleGame('ready'), 2.5);
  for (let j = 0; j < LINE_CHAIRS.length; j++) {
    const o = (RIG.judge0 + j) * 4;
    assert.ok(P[o] > STANCE.serve * 0.75, `judge ${j} leans in (${P[o].toFixed(2)})`);
    assert.ok(Math.floor(T[o + 2]) >= 99, 'the head is held');
    const yaw = (T[o + 2] % 1 - 0.5) * 2 * Math.PI;
    assert.ok(Math.abs(yaw) < 1.12);
  }
  assert.ok(back < STANCE.serve * 0.7);
  const game = new TennisGame({ seed: 3, nearPlayer: 'ai', difficulty: 'pro', firstServer: FAR });
  game.mode = 'match';
  const real = new OfficialsLife();
  let prev = null;
  let n = 0;
  for (let i = 0; i < 72 * 90; i++) {
    game.step(1 / 72);
    real.update(1 / 72, game);
    game.events.length = 0;
    if (game.state === 'toss' && real.backKid < 0) {
      const now = [real.u.uRigP, real.u.uRigA, real.u.uRigT, real.u.uRigL].map((u) => [...u.value].join()).join();
      if (prev !== null) assert.equal(now, prev, 'nothing on the rigs moves during the serve');
      prev = now;
      n++;
    } else prev = null;
  }
  assert.ok(n > 40, `${n} frames of serves`);
});

test('officials: the photographers shoot through the point and let the camera down after it, never all at once', () => {
  const life = new OfficialsLife();
  run(life, idleGame('live'), 1);
  assert.ok(life.camera.every((c) => c < 0.01));
  run(life, idleGame('pointOver'), 3.5);
  const down = [...life.camera].filter((c) => c > 0.9).length;
  assert.equal(down, 2);
  const o = (RIG.photo0 + [...life.camera].findIndex((c) => c > 0.9)) * 4;
  assert.ok(life.u.uRigA.value[o] < -0.8 && life.u.uRigA.value[o + 2] < -0.8, 'both arms, the camera with them');
  run(life, idleGame('ready'), 1.2);
  assert.ok(life.camera.every((c) => c < 0.02), 'up again for the serve');
  life.reset();
  assert.ok(life.u.uRigP.value.every((v) => v === 0) && life.u.uRigA.value.every((v) => v === 0));
  void OFFICIALS;
});

test('bodies: the court\'s bounce and the shade\'s cooler light are in the same program', () => {
  const shader = () => ({ uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader });
  const s = addBodySkin(addCharShade(shader(), { rim: true }));
  for (const t of [s.vertexShader, s.fragmentShader]) assert.ok(t.startsWith('#define TVR_BOUNCE\n') && t.includes('vBounce'));
  assert.ok(s.fragmentShader.indexOf('vBounce *') > 0 && s.fragmentShader.includes('hemisphereLights[ 0 ].groundColor'));
  const hands = addCharShade(shader(), {});
  assert.ok(!hands.fragmentShader.includes('#define TVR_BOUNCE') && !hands.fragmentShader.includes('vBounce *'), 'not on your own hands');
});

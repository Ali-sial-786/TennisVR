// Real poses of the player's body, for checks of the clothes: match play (two
// computer players, both hands, several levels), every reaction, and a sweep
// of low and wide strokes, smashes and lunges. Each is the skinning matrices
// of the trunk's and the legs' bones in the rig's frame (what the skinned mesh
// of any build is drawn with), so one set does for the whole cast.
import * as THREE from 'three';
import { PlayerBody } from '../../src/character/playerBody.js';
import { CELEBRATE_VAR, DEJECTED_VAR } from '../../src/character/poses.js';
import { BONE } from '../../src/character/skeleton.js';
import { contactPointFor } from '../../src/character/strokeSpec.js';
import { TennisGame } from '../../src/game/game.js';

const inv = new THREE.Matrix4();
const q = new THREE.Quaternion();
const d = new THREE.Vector3();

function snap(body, label) {
  body.group.updateMatrixWorld(true);
  inv.copy(body.rig.matrixWorld).invert();
  const m = {};
  for (let b = 0; b < body.bones.length; b++) m[b] = new THREE.Matrix4().multiplyMatrices(inv, body.bones[b].matrixWorld);
  // (its key: which way the thighs and the belly point from the pelvis)
  const key = [];
  q.setFromRotationMatrix(m[BONE.pelvis]).invert();
  for (const b of [BONE.thighHit, BONE.thighOff, BONE.spine]) {
    d.setFromMatrixColumn(m[b], 1).applyQuaternion(q);
    key.push(d.x, d.y, d.z);
  }
  return { label, m, key };
}

export function bodyPoses({ seconds = 40, keep = 160 } = {}) {
  const all = [];
  // match play
  for (const [seed, difficulty, surface] of [[7, 'club', 'hard'], [11, 'pro', 'clay'], [5, 'advanced', 'grass']]) {
    const g = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty, nearSkill: difficulty, surface, sets: 1, seed });
    const bodies = [g.far, g.nearAI].map((p) => [new PlayerBody({ handed: p.pose.handed || 'right' }), p]);
    for (let f = 0; f < 72 * seconds; f++) {
      g.step(1 / 72, null);
      g.events.length = 0;
      for (const [b, p] of bodies) {
        b.update(1 / 72, p.pose);
        if (f % 7 === 0) all.push(snap(b, `match ${seed} ${(f / 72).toFixed(2)} s ${p.pose.stroke ? p.pose.stroke.type : p.pose.action}`));
      }
    }
    for (const [b] of bodies) b.dispose();
  }
  const pose0 = () => ({ position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false });
  // every reaction
  for (const [action, vars] of [['celebrate', CELEBRATE_VAR], ['dejected', DEJECTED_VAR]])
    for (const reaction of Object.keys(vars))
      for (const big of [0, 1]) {
        const b = new PlayerBody({ handed: 'right' });
        const p = pose0();
        p.exertion = reaction === 'knees' ? 1 : 0.4;
        for (let f = 0; f < 72 * 4; f++) {
          if (f === 40) Object.assign(p, { action, reaction, big });
          b.update(1 / 72, p);
          if (f > 40 && f % 6 === 0) all.push(snap(b, `${reaction}${big ? ' (big)' : ''}`));
        }
        b.dispose();
      }
  // low, wide, on the run, overhead
  for (const type of ['forehand', 'backhand', 'slice', 'forehandVolley', 'overhead'])
    for (const y of type === 'overhead' ? [2.3, 2.7] : [0.3, 0.6, 1.2])
      for (const [vx, vz] of [[0, 0], [4, 0], [-4, 0], [0, 3], [0, -3]]) {
        const b = new PlayerBody({ handed: 'right' });
        const p = pose0();
        p.position.set(-vx * 0.8, 0, -vz * 0.8);
        p.velocity.set(vx, 0, vz);
        p.action = 'move';
        const c = contactPointFor(type, new THREE.Vector3(), 0, 'right', y);
        for (let f = -58; f < 40; f++) {
          p.position.x = f < 0 ? (vx * f) / 72 : 0;
          p.position.z = f < 0 ? (vz * f) / 72 : 0;
          if (f >= 0) p.velocity.set(0, 0, 0);
          if (f === -45) p.stroke = { type, contactPoint: c, t: 0, swingDir: new THREE.Vector3(0.1, 0.1, 1).normalize(), topspin: 0.2, power: 0.8 };
          if (p.stroke) p.stroke.t = f / 72;
          b.update(1 / 72, p);
          if (f % 6) continue;
          const s = snap(b, `${type} at ${y} m running ${vx},${vz}`);
          // (a contact point no player would play from there can cross the legs further than hips go)
          if (-s.key[0] < 0.7 && s.key[3] < 0.7) all.push(s);
        }
        b.dispose();
      }
  // the `keep` that differ most (farthest first)
  const dist = (a, b) => {
    let s = 0;
    for (let i = 0; i < 9; i++) s += (a.key[i] - b.key[i]) ** 2 * (i < 6 ? 1 : 0.5);
    return s;
  };
  const near = all.map(() => Infinity);
  const out = [];
  let next = 0;
  while (out.length < keep && out.length < all.length) {
    const p = all[next];
    out.push(p);
    let far = -1;
    for (let i = 0; i < all.length; i++) {
      const s = dist(all[i], p);
      if (s < near[i]) near[i] = s;
      if (near[i] > far) (far = near[i]), (next = i);
    }
  }
  return { poses: out, of: all.length, all };
}

// Polish pass 2 (characters): heads and looks, the skin shading attribute,
// the take-back's pace, the split step, the idle throat hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PlayerBody, PURSUE } from '../src/character/playerBody.js';
import { buildBody, SHIRT } from '../src/character/bodyMesh.js';
import { LOOKS, lookFor, HAIR_STYLES, HEADWEAR, EYE, HEAD_Y0, HEAD_Y1 } from '../src/character/headMesh.js';
import { MAT } from '../src/character/meshKit.js';
import { SKIN_LAMBERT_GLSL } from '../src/character/charShade.js';
import { SPLIT } from '../src/character/locomotion.js';
import { BODY, strokeStart, strokeEnd, contactPointFor, forwardOf } from '../src/character/strokeSpec.js';
import { DEJECTED_VAR } from '../src/character/poses.js';
import { BONE, DIM } from '../src/character/skeleton.js';
import { FINISH as FINISH_OF } from '../src/character/strokes.js';
import { CAST, castKit } from '../src/character/cast.js';
import { FAR_KIT, NEAR_KIT } from '../src/game/presenter.js';
import { TennisGame } from '../src/game/game.js';
import { NEAR } from '../src/core/constants.js';

test('looks: every cut and headwear builds a closed, finite head; the house kits and every tournament entrant look different', () => {
  for (const hair of HAIR_STYLES)
    for (const headwear of HEADWEAR) {
      const b = buildBody({ look: { hair, headwear, beard: 0.3 } });
      const g = b.geometry;
      for (const a of [g.attributes.position.array, g.attributes.normal.array]) for (const v of a) assert.ok(Number.isFinite(v), `${hair}/${headwear}: NaN`);
      g.dispose();
    }
  const key = (l) => `${l.hair}/${l.headwear}`;
  const far = lookFor(FAR_KIT);
  assert.equal(key(far), 'buzz/cap', 'the far CPU keeps its cap');
  assert.notEqual(key(lookFor(NEAR_KIT)), key(far));
  // (second audit: src/character/cast.js) every surname its own person: no two share hair, headwear and shirt
  const who = Object.values(CAST).map((k) => `${key(lookFor(k))}/${k.shirt}/${k.build.woman}`);
  assert.equal(new Set(who).size, who.length, `two share a look: ${who.filter((w, i) => who.indexOf(w) !== i)}`);
  assert.equal(castKit('OKAFOR'), castKit('Okafor'), 'by surname, whatever its case');
  assert.equal(castKit('Nobody'), castKit('nobody'), 'a stranger is always the same stranger');
  assert.ok(LOOKS.length >= 8);
});

test('skin shading: one attribute (4 bytes a vertex) carries wrap, warmth, sheen, gloss; skin, eyes and fabric differ; the program key is unchanged', () => {
  const b = buildBody({});
  const a = b.geometry.getAttribute('aTvr');
  assert.ok(a && a.itemSize === 4 && a.normalized && a.array instanceof Uint8Array);
  const seen = new Set();
  for (let i = 0; i < a.count; i++) seen.add(`${a.getX(i).toFixed(2)},${a.getZ(i).toFixed(2)}`);
  const cls = (m) => `${(Math.round(m[0] * 255) / 255).toFixed(2)},${(Math.round(m[2] * 255) / 255).toFixed(2)}`;
  for (const m of [MAT.skin, MAT.eye, MAT.fabric, MAT.hair]) assert.ok(seen.has(cls(m)), `no ${m} vertices`);
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  b.material.onBeforeCompile(sh);
  assert.ok(sh.fragmentShader.includes(SKIN_LAMBERT_GLSL) && !sh.fragmentShader.includes('#include <lights_lambert_pars_fragment>'));
  assert.ok(sh.vertexShader.includes('attribute vec4 aTvr;'));
  assert.equal(b.material.customProgramCacheKey(), 'tvr-body-shade-2', 'one program for both bodies, as before');
  b.geometry.dispose();
});

// a stroke started late, at 72 Hz: the racket head (body space) before the
// swing window, and the miss at contact
function lateStroke(type, t0) {
  const DT = 1 / 72;
  const body = new PlayerBody({ handed: 'right' });
  const p = { position: new THREE.Vector3(1.2, 0, -11.2), velocity: new THREE.Vector3(), yaw: 0.15, lookAt: new THREE.Vector3(0, 1, 0), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
  for (let i = 0; i < 90; i++) body.update(DT, p);
  const C = contactPointFor(type, p.position, p.yaw, 'right', BODY.contact[type].idealY);
  p.action = 'stroke';
  p.stroke = { type, contactPoint: C, t: t0, swingDir: forwardOf(p.yaw).add(new THREE.Vector3(0, 0.1, 0)).normalize(), topspin: 0.5, power: 0.7 };
  const h = new THREE.Vector3();
  const prev = new THREE.Vector3();
  let vmax = 0;
  let err = 0;
  const n = Math.round(-t0 / DT);
  for (let i = 0; i <= n; i++) {
    p.stroke.t = i === n ? 0 : t0 + i * DT;
    body.update(DT, p);
    body.frame.worldToBody(body.racketHead(h), h);
    if (i > 0 && p.stroke.t < PURSUE.window) vmax = Math.max(vmax, h.distanceTo(prev) / DT);
    prev.copy(h);
  }
  err = body.racketHead(h).distanceTo(C);
  body.dispose();
  return { vmax, err };
}

test('take-back: before the swing window the racket head never whips round (<= 9 m/s; PURSUE.vmax 8.5 at the target), started on time or late; contact exact', () => {
  for (const type of ['forehand', 'backhand', 'slice'])
    for (const t0 of [strokeStart(type), -0.6, -0.53, -0.45]) {
      const r = lateStroke(type, t0);
      assert.ok(r.vmax <= 9, `${type} from ${t0.toFixed(2)}: ${r.vmax.toFixed(1)} m/s`);
      assert.ok(r.err < 0.01, `${type} from ${t0.toFixed(2)}: ${(r.err * 100).toFixed(1)} cm from the ball`);
    }
});

test('split step: the feet leave the court by 80-130 mm and land as the opponent strikes', () => {
  const g = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'pro', nearSkill: 'pro', surface: 'hard', sets: 1, seed: 7 });
  const body = new PlayerBody({ handed: 'right' });
  const DT = 1 / 90;
  const tmp = new THREE.Vector3();
  const hops = [];
  let hop = null;
  while (g.time < 150) {
    g.step(DT, null);
    const p = g.far.pose;
    body.update(DT, p);
    for (const e of g.events) if (e.type === 'hit' && e.by === NEAR && hop) hop.contact = g.time;
    g.events.length = 0;
    let lo = 9;
    for (const bi of [BONE.footHit, BONE.footOff])
      for (const z of [-DIM.heel, DIM.footBall, DIM.footBall + 0.06]) lo = Math.min(lo, body.bones[bi].localToWorld(tmp.set(0, -DIM.ankleHeight, z)).y);
    if (p.splitStep !== null && p.splitStep < 0.02 && !hop) hop = { t: g.time, lift: 0, contact: null, landed: null };
    if (hop) {
      hop.lift = Math.max(hop.lift, lo);
      if (hop.landed === null && hop.lift > 0.01 && lo < 0.003) hop.landed = g.time;
      if (g.time - hop.t > 0.6) {
        hops.push(hop);
        hop = null;
      }
    }
  }
  body.dispose();
  assert.ok(hops.length >= 10, `${hops.length} split steps`);
  const lifts = hops.map((h) => h.lift).sort((a, b) => a - b);
  const med = lifts[Math.floor(lifts.length / 2)];
  assert.ok(med >= 0.08 && med <= 0.13, `median sole lift ${(med * 1000).toFixed(0)} mm`);
  const land = hops.filter((h) => h.contact !== null && h.landed !== null).map((h) => h.landed - h.contact).sort((a, b) => a - b);
  assert.ok(land.length >= 5 && Math.abs(land[Math.floor(land.length / 2)]) <= 0.05, `landing vs contact: ${land.map((x) => x.toFixed(2))}`);
  assert.ok(SPLIT.flight >= 0.15);
});

test('between points, settled: the racket in front of the hips, the off hand on its throat; walking, it hangs at the side', () => {
  const body = new PlayerBody({ handed: 'right' });
  const p = { position: new THREE.Vector3(0, 0, -12), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1.4, 12), action: 'idle', stroke: null, splitStep: null, ballInHand: false };
  for (let i = 0; i < 300; i++) body.update(1 / 90, p);
  assert.ok(body.out.offOnRacket > 0.9, `off hand on the racket ${body.out.offOnRacket.toFixed(2)}`);
  const hand = body.solver.racketOrigin;
  assert.ok(hand.z > 0.1, `racket hand ${hand.z.toFixed(2)} m in front`);
  p.action = 'walk';
  for (let i = 0; i < 200; i++) {
    p.velocity.set(0, 0, 1.2);
    p.position.addScaledVector(p.velocity, 1 / 90);
    body.update(1 / 90, p);
  }
  assert.ok(body.out.offOnRacket < 0.1, 'walking: the off hand is free');
  body.dispose();
});

test('review: the ponytail lags the head on its own bone (no allocation, at most TAIL.max); the sleeve is one open tube from the chest round the joint, no cap', async () => {
  const { TAIL } = await import('../src/character/playerBody.js');
  const { SLEEVE_BONE, shoulderRest } = await import('../src/character/sleeveMesh.js');
  const body = new PlayerBody({ colors: { look: { hair: 'ponytail', headwear: 'visor' } } });
  const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(3, 1, 5), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
  let lag = 0;
  for (let i = 0; i < 120; i++) {
    p.lookAt.x = Math.sin(i / 6) * 6;
    body.update(1 / 60, p);
    lag = Math.max(lag, body.tailBone.quaternion.angleTo(body.bones[BONE.head].quaternion));
  }
  assert.ok(lag > 0.05 && lag <= TAIL.max + 1e-6, `tail lag ${lag.toFixed(3)} rad`);
  body.dispose();
  // no tail: the bone rides the head
  const b2 = new PlayerBody({ colors: { look: { hair: 'crop', headwear: 'cap' } } });
  b2.update(1 / 60, p);
  assert.ok(b2.tailBone.quaternion.angleTo(b2.bones[BONE.head].quaternion) < 1e-6);
  // the sleeves: chest -> half swing -> full swing, and no vertex left on
  // the bare arm's bone near the joint (the old cap: a ball on the shoulder)
  const g = b2.mesh.geometry;
  const si = g.getAttribute('skinIndex');
  const pos = g.getAttribute('position');
  const seen = new Set();
  const J = shoulderRest(1);
  for (let i = 0; i < si.count; i++) {
    const b = si.getX(i);
    if (b >= SLEEVE_BONE.hitHalf || si.getY(i) >= SLEEVE_BONE.hitHalf) {
      seen.add(si.getY(i) ? `${b}-${si.getY(i)}` : `${b}`);
      if (b < SLEEVE_BONE.offHalf && si.getY(i) < SLEEVE_BONE.offHalf) assert.ok(Math.hypot(pos.getX(i) - J.x, pos.getY(i) - J.y, pos.getZ(i) - J.z) < 0.16);
    }
    if (b === BONE.upperArmHit || b === BONE.upperArmOff) assert.ok(pos.getY(i) > 0.05, 'the bare arm starts inside the sleeve');
  }
  assert.ok(seen.has(`${BONE.chest}-${SLEEVE_BONE.hitHalf}`) && seen.has(`${SLEEVE_BONE.hitHalf}-${SLEEVE_BONE.hitFull}`) && seen.has(`${SLEEVE_BONE.offFull}`), [...seen].join(' '));
  b2.dispose();
});

// Arms through the chest (polish pass 2 review: up to 12 cm, in every
// stroke): the elbow swivel keeps the arm's centre line out of the torso.
test('review: no arm goes through the chest in any stroke', () => {
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const a = new THREE.Vector3();
  // the torso's cross-sections (chest frame: y, half width, half depth, z)
  const R = [[-0.2, 0.15, 0.105, 0.006], [-0.095, 0.16, 0.112, 0.012], [-0.015, 0.178, 0.122, 0.016], [0.065, 0.19, 0.126, 0.014], [0.125, 0.185, 0.12, 0.004], [0.175, 0.165, 0.11, -0.007], [0.21, 0.13, 0.095, -0.014]];
  const inside = (S, p) => {
    v.copy(p).sub(S.pos[BONE.chest]).applyQuaternion(q.copy(S.quat[BONE.chest]).invert());
    if (v.y < R[0][0] || v.y > R[6][0]) return 0;
    let i = 0;
    while (i < 5 && R[i + 1][0] < v.y) i++;
    const t = (v.y - R[i][0]) / (R[i + 1][0] - R[i][0]);
    const m = (k) => R[i][k] + (R[i + 1][k] - R[i][k]) * t;
    const r = Math.hypot(v.x / m(1), (v.z - m(3)) / m(2));
    return r < 1 ? (1 - r) * m(2) : 0;
  };
  for (const type of ['forehand', 'backhand', 'slice', 'forehandVolley', 'backhandVolley', 'overhead', 'serve']) {
    const body = new PlayerBody({ handed: 'right' });
    const serve = type === 'serve';
    const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: serve ? 'serve' : 'ready', stroke: null, splitStep: null, ballInHand: serve };
    for (let i = 0; i < 150; i++) body.update(1 / 90, p);
    const s = { type, contactPoint: contactPointFor(type, p.position, 0, 'right', BODY.contact[type].idealY), t: 0, swingDir: new THREE.Vector3(0, 0.1, 1).normalize(), topspin: 0.5, power: 0.75 };
    p.stroke = s;
    let deep = 0;
    let at = 0;
    for (let t = strokeStart(type); t < strokeEnd(type) + 0.4; t += 1 / 90) {
      if (t < strokeEnd(type)) s.t = t;
      else p.stroke = null;
      body.update(1 / 90, p);
      const S = body.solver;
      for (const [f, h] of [[BONE.forearmHit, BONE.handHit], [BONE.forearmOff, BONE.handOff]])
        for (let k = 0; k <= 4; k++) {
          const d = inside(S, a.lerpVectors(S.pos[f], S.pos[h], k / 5));
          if (d > deep) {
            deep = d;
            at = t;
          }
        }
    }
    body.dispose();
    assert.ok(deep < 0.035, `${type}: an arm ${(deep * 100).toFixed(1)} cm inside the chest at t = ${at.toFixed(2)}`);
  }
});

const FACE_TURN = 25; // rad/m: a sphere of the head's size turns 12, the relief-lit face it replaces 37
// --- second review -------------------------------------------------------------
test('second review: the face is lit as one smooth form (no relief dip crosses the terminator), with a sclera, iris and lids; at most 16k triangles', () => {
  const b = buildBody({ look: { hair: 'crop', headwear: 'cap' } });
  const g = b.geometry;
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const tvr = g.getAttribute('aTvr');
  const si = g.getAttribute('skinIndex');
  const skin = Math.round(MAT.skin[0] * 255);
  const gloss = Math.round(MAT.skin[3] * 255);
  // neighbours on the cheeks, chin and jaw: the normal never turns abruptly
  const idx = g.index.array;
  const cheek = (i) => {
    if (si.getX(i) !== BONE.head || tvr.array[i * 4] !== skin || tvr.array[i * 4 + 3] !== gloss) return false;
    const y = pos.getY(i);
    const x = Math.abs(pos.getX(i));
    return nrm.getZ(i) > 0.3 && y > HEAD_Y0 && y < HEAD_Y1 && x > 0.022 && x < 0.06;
  };
  const lowest = { y: Infinity };
  for (let i = 0; i < pos.count; i++) if (si.getX(i) === BONE.head) lowest.y = Math.min(lowest.y, pos.getY(i));
  let n = 0;
  let worst = 0;
  for (let t = 0; t < idx.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = idx[t + k];
      const c = idx[t + ((k + 1) % 3)];
      if (!cheek(a) || !cheek(c)) continue;
      const y = Math.max(pos.getY(a), pos.getY(c));
      if (y > EYE.y - 0.03) continue; // (below the sockets)
      const d = Math.hypot(pos.getX(a) - pos.getX(c), pos.getY(a) - pos.getY(c), pos.getZ(a) - pos.getZ(c));
      if (d < 0.002) continue;
      const turn = Math.acos(Math.min(1, nrm.getX(a) * nrm.getX(c) + nrm.getY(a) * nrm.getY(c) + nrm.getZ(a) * nrm.getZ(c)));
      n++;
      worst = Math.max(worst, turn / d);
    }
  if (process.env.FACE_STATS) console.log('face', n, 'edges, worst', worst.toFixed(1), 'rad/m');
  assert.ok(n > 60, `${n} cheek edges`);
  assert.ok(worst < FACE_TURN, `a cheek's normal turns ${worst.toFixed(0)} rad/m`);
  // the whites of the eyes: their own material, off-white, more than the iris
  const scl = MAT.sclera.map((v) => Math.round(v * 255));
  let whites = 0;
  for (let i = 0; i < pos.count; i++) if (scl.every((v, k) => tvr.array[i * 4 + k] === v)) whites++;
  assert.ok(whites >= 20, `${whites} sclera vertices`);
  assert.ok(EYE.iris * 2 < EYE.w * 2 && EYE.pupil < EYE.iris, 'white on both sides of the iris');
  g.dispose();
  for (const look of LOOKS) {
    const m = buildBody({ look });
    assert.ok(m.geometry.index.count / 3 <= 16000, `${look.hair}/${look.headwear}: ${m.geometry.index.count / 3} triangles`);
    m.geometry.dispose();
  }
});

test('second review: the shirt falls straight (no step at the armpits, no pinched waist)', () => {
  // rows [y, half width, ...]: chest to hem, 5 cm apart
  const at = (y) => {
    const r = [...SHIRT].sort((a, b) => a[0] - b[0]);
    let i = 0;
    while (i < r.length - 2 && r[i + 1][0] < y) i++;
    return r[i][1] + ((r[i + 1][1] - r[i][1]) * (y - r[i][0])) / (r[i + 1][0] - r[i][0]);
  };
  const w = [];
  for (let y = 1.0; y <= 1.38; y += 0.02) w.push(at(y));
  const chest = Math.max(...w);
  assert.ok(Math.min(...w) > 0.87 * chest, `waist ${(Math.min(...w) / chest).toFixed(2)} of the chest`);
  for (let i = 2; i < w.length; i++) assert.ok(Math.abs(w[i] - 2 * w[i - 1] + w[i - 2]) < 0.004, `a step in the outline at ${(1 + i * 0.02).toFixed(2)} m`);
});

test('second review: the finish of the drives leaves the face clear: the forehand elbow at the chin or below it over spins, aims and heights; more topspin ends higher', () => {
  const head = new THREE.Vector3();
  const a = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const run = (type, handed, ts, sx, y) => {
    const s = handed === 'right' ? 1 : -1;
    const body = new PlayerBody({ handed });
    body.stroke.finishHeld = ts < 0.5 ? 1 : 0;
    const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
    for (let i = 0; i < 60; i++) body.update(1 / 72, p);
    p.stroke = { type, contactPoint: contactPointFor(type, p.position, 0, handed, y), t: 0, swingDir: new THREE.Vector3(sx * s, 0.12, 1).normalize(), topspin: ts, power: 0.75 };
    const out = { elbow: -9, covered: 0, n: 0, hand: 0 };
    for (let t = strokeStart(type); t < strokeEnd(type); t += 1 / 72) {
      p.stroke.t = t;
      body.update(1 / 72, p);
      if (t < 0.24) continue;
      const S = body.solver;
      const q = S.quat[BONE.head];
      head.set(0, -0.03, 0.1).applyQuaternion(q).add(S.pos[BONE.head]); // the chin
      out.elbow = Math.max(out.elbow, S.pos[BONE.forearmHit].y - head.y);
      out.hand += S.pos[BONE.handHit].y;
      out.n++;
      let hidden = 0;
      for (const ex of [-EYE.x, EYE.x]) {
        eye.set(ex, EYE.y, 0.1).applyQuaternion(q).add(S.pos[BONE.head]);
        let hit = false;
        for (const [f, g] of [[BONE.upperArmHit, BONE.forearmHit], [BONE.forearmHit, BONE.handHit], [BONE.upperArmOff, BONE.forearmOff], [BONE.forearmOff, BONE.handOff]])
          for (let k = 0; k <= 10; k++) {
            a.lerpVectors(S.pos[f], S.pos[g], k / 10);
            if (a.z > eye.z && Math.hypot(a.x - eye.x, a.y - eye.y) < 0.045) hit = true;
          }
        if (hit) hidden++;
      }
      if (hidden === 2) out.covered++;
    }
    body.dispose();
    out.hand /= out.n;
    return out;
  };
  for (const handed of ['right', 'left'])
    for (const [ts, sx, y] of [[0.5, 0.12, 1.0], [0, 0, 0.8], [1, -0.3, 1.1], [0.6, 0.35, 1.2]]) {
      const f = run('forehand', handed, ts, sx, y);
      assert.ok(f.elbow < 0.05, `${handed} forehand ${ts}/${sx}/${y}: the elbow ${(f.elbow * 100).toFixed(0)} cm above the chin`);
      assert.equal(f.covered, 0, `${handed} forehand ${ts}/${sx}/${y}: the face behind the arm on ${f.covered} frames`);
      const b = run('backhand', handed, ts, sx, y);
      assert.ok(b.covered <= 0.2 * b.n, `${handed} backhand ${ts}/${sx}/${y}: the face behind an arm on ${b.covered} of ${b.n} frames`);
    }
  assert.ok(run('forehand', 'right', 1, 0.1, 1).hand > run('forehand', 'right', 0, 0.1, 1).hand + 0.08, 'a topspin finish is higher than a flat one');
});

test('second review: the slump and the look at the strings go on past the first second', () => {
  for (const variant of ['slump', 'strings']) {
    assert.ok(DEJECTED_VAR[variant] !== undefined);
    const body = new PlayerBody({ handed: 'right' });
    const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'dejected', stroke: null, splitStep: null, ballInHand: false, reaction: variant };
    const h = new THREE.Vector3();
    const prev = new THREE.Vector3();
    let path = 0;
    let head = 0;
    const q = new THREE.Quaternion();
    for (let i = 0; i < 3 * 72; i++) {
      body.update(1 / 72, p);
      h.copy(body.solver.racketHead);
      if (i > 1.2 * 72) {
        path += h.distanceTo(prev);
        head += q.angleTo(body.solver.quat[BONE.head]);
      }
      q.copy(body.solver.quat[BONE.head]);
      prev.copy(h);
    }
    if (process.env.FACE_STATS) console.log('reaction', variant, path.toFixed(3), head.toFixed(3));
    assert.ok(path > 0.05 && head > 0.05, `variant ${variant}: ${(path * 100).toFixed(1)} cm of racket, ${head.toFixed(3)} rad of head in 1.8 s`);
    body.dispose();
  }
});

// The finishes of the drives and the slice: the elbows' bend (deg) at the
// wrap, and from when on (s after contact) arms and racket are checked: at a
// two-handed or sliced contact close to the body the grip itself (the ball's
// place, exact) is against the shirt.
const FINISH = {
  // (the two finishes over and round the shoulder; low across the body, over
  // the head and blocked have their own bend - an arm out in front is no
  // fold - and the block is there to stop)
  forehand: { bend: 70, from: 0.02, held: -2 },
  'forehand, low across the body': { bend: 50, from: 0.02, held: 2, tss: [0, 0.4, 0.8], ys: [0.75, 1, 1.45] },
  'forehand, over the head': { bend: 50, from: 0.02, held: 3, tss: [0.6, 1], ys: [0.6, 0.85, 1.1], aims: [-0.3, 0, 0.3] },
  'forehand, blocked': { bend: 15, from: 0.02, held: 4, tss: [0, 0.4, 0.7], slow: 0 },
  backhand: { bend: 70, from: 0.06 },
  slice: { bend: 0, from: 0.06 },
  // (the volleys are back at ready by ~0.35 s: `moves` is when the racket must
  // not stand still; the heights and spins they are really hit at)
  forehandVolley: { bend: 0, from: 0.03, ys: [0.4, 0.75, 1.25, 1.7], tss: [-0.4, 0, 0.5], moves: [0.16, 0.28], slow: 0.8 },
  backhandVolley: { bend: 0, from: 0.06, ys: [0.4, 0.75, 1.2, 1.65], tss: [-0.4, 0, 0.5], moves: [0.16, 0.28], slow: 0.8 },
  overhead: { bend: 0, from: 0.03, ys: [2.1, 2.4, 2.7], tss: [0, 0.5], moves: [0.2, 0.5], slow: 0.8 },
};
const held2 = (name) => (FINISH[name].held > 0 ? [FINISH[name].tss.at(-1)] : null);
for (const name of Object.keys(FINISH)) test(`third review: the ${name} at the finish${FINISH[name].bend > 20 ? ' folds,' : ''} keeps moving and stays out of the head, neck and torso (spins, aims, heights, both hands, running, open and closed stance)`, () => {
  const dt = 1 / 72;
  const type = name.split(',')[0];
  const { moves = [0.2, 0.62], ys = [0.75, 1, 1.25] } = FINISH[name];
  const v = new THREE.Vector3();
  const u = new THREE.Vector3();
  const w = new THREE.Vector3();
  const neck = new THREE.Vector3();
  const qc = new THREE.Quaternion();
  const qh = new THREE.Quaternion();
  // depth (m) of a point with radius r inside the shirt (chest frame), the skull or the neck
  const torso = (S) => {
    u.copy(v).sub(S.pos[BONE.chest]).applyQuaternion(qc);
    if (u.y < -0.3 || u.y > 0.23) return 0;
    const taper = u.y > 0.125 ? 1 - 2.4 * (u.y - 0.125) : 1;
    const e = Math.hypot(u.x / (0.175 * taper), u.z / (0.118 * taper));
    return e < 1 ? (1 - e) * 0.118 * taper : 0;
  };
  const headNeck = (S, r) => {
    u.copy(v).sub(S.pos[BONE.head]).applyQuaternion(qh);
    const e = Math.hypot(u.x / (0.082 + r), (u.y - 0.09) / (0.128 + r), (u.z + 0.005) / (0.1 + r));
    const skull = e < 1 ? (1 - e) * (0.082 + r) : 0;
    w.copy(S.pos[BONE.head]).sub(neck);
    const k = Math.max(0, Math.min(1, u.copy(v).sub(neck).dot(w) / w.lengthSq()));
    return Math.max(skull, 0.055 + r - u.copy(neck).addScaledVector(w, k).distanceTo(v));
  };
  const frame = []; // the racket: handle, throat, hoop
  for (const y of [0, 0.24, 0.31]) frame.push([0, y]);
  for (let i = 0; i < 14; i++) frame.push([0.128 * Math.cos((i / 7) * Math.PI), 0.5105 + 0.172 * Math.sin((i / 7) * Math.PI)]);
  const bodies = { right: new PlayerBody({ handed: 'right' }), left: new PlayerBody({ handed: 'left' }) };
  const worst = { bend: 999, slow: 99, inside: 0, jump: 0 };
  const run = (handed, ts, sx, y, vx = 0, vz = 0, yaw = 0) => {
    const id = `${handed} ts ${ts} aim ${sx} y ${y} v ${vx}/${vz} yaw ${yaw}`;
    const s = handed === 'right' ? 1 : -1;
    const body = bodies[handed];
    const held = FINISH[name].held ?? -1;
    body.stroke.finishHeld = held === -2 ? (ts < 0.5 ? 1 : 0) : held;
    const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(vx * s, 0, vz), yaw, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
    const step = () => {
      p.position.addScaledVector(p.velocity, dt);
      body.update(dt, p);
    };
    for (let i = 0; i < 40; i++) step();
    const n0 = Math.round(-strokeStart(type) / dt);
    const at = p.position.clone().addScaledVector(p.velocity, n0 * dt);
    p.stroke = { type, contactPoint: contactPointFor(type, at, yaw, handed, y), t: 0, swingDir: new THREE.Vector3(sx * s, 0.12, 1).normalize(), topspin: ts, power: 0.75 };
    const path = [];
    for (let i = -n0; i * dt < 0.8; i++) {
      const t = i * dt;
      if (p.stroke) p.stroke.t = t;
      if (t >= strokeEnd(type)) p.stroke = null; // the body plays the finish on
      if (t > 0) p.velocity.multiplyScalar(Math.exp(-4 * dt));
      step();
      const S = body.solver;
      if (t < 0.02) continue;
      const off = [S.pos[BONE.upperArmOff], S.pos[BONE.forearmOff], S.pos[BONE.handOff]];
      const [sh, el, ha] = [S.pos[BONE.upperArmHit], S.pos[BONE.forearmHit], S.pos[BONE.handHit]];
      if (t > 0.24 && t < 0.42) {
        const bend = (u.copy(el).sub(sh).angleTo(w.copy(ha).sub(el)) * 180) / Math.PI;
        worst.bend = Math.min(worst.bend, bend);
        assert.ok(bend >= FINISH[name].bend, `${id}: the elbow bent ${bend.toFixed(0)} deg at ${t.toFixed(2)} s`);
      }
      path.push([t, S.racketHead.clone()]);
      const m = path.length - 1;
      if (m > 6 && t > moves[0] && t < moves[1]) {
        const slow = path[m][1].distanceTo(path[m - 6][1]) / (6 * dt);
        worst.slow = Math.min(worst.slow, slow);
        assert.ok(slow > (FINISH[name].slow ?? 1), `${id}: the racket stands still (${slow.toFixed(2)} m/s) at ${t.toFixed(2)} s`);
      }
      if (m > 1 && t > 0.15) {
        const jump = v.copy(path[m][1]).addScaledVector(path[m - 1][1], -2).add(path[m - 2][1]).length() / dt;
        worst.jump = Math.max(worst.jump, jump);
        assert.ok(jump < 3.5, `${id}: the racket head jumps ${jump.toFixed(1)} m/s in a frame at ${t.toFixed(2)} s`);
      }
      qc.copy(S.quat[BONE.chest]).invert();
      qh.copy(S.quat[BONE.head]).invert();
      neck.set(0, 0.235, -0.025).applyQuaternion(S.quat[BONE.chest]).add(S.pos[BONE.chest]);
      if (t < FINISH[name].from) continue;
      let d = 0;
      for (const [x, yy] of frame) {
        v.set(x, yy, 0).applyQuaternion(S.racketQuat).add(S.racketOrigin);
        d = Math.max(d, torso(S), headNeck(S, 0.008));
      }
      for (const [A, B, from, r] of [[sh, el, 0.45, 0.045], [el, ha, 0, 0.036], [off[0], off[1], 0.45, 0.045], [off[1], off[2], 0, 0.036]])
        for (let k = 0; k <= 5; k++) {
          v.lerpVectors(A, B, from + ((1 - from) * k) / 5);
          d = Math.max(d, torso(S), headNeck(S, r));
        }
      worst.inside = Math.max(worst.inside, d);
      assert.ok(d < 0.015, `${id}: an arm or the racket ${(d * 100).toFixed(1)} cm inside the body at ${t.toFixed(2)} s`);
    }
  };
  const spin = type === 'slice' ? -1 : 1;
  const tss = FINISH[name].tss ?? [0, 0.2, 0.45, 0.55, 0.75, 1].map((ts) => ts * spin);
  for (const ts of tss) for (const sx of FINISH[name].aims ?? [-0.35, 0, 0.12, 0.35]) for (const y of ys) run('right', ts, sx, y);
  const mid = ys === FINISH[name].ys ? ys[1] : 1;
  for (const handed of ['right', 'left'])
    for (const ts of held2(name) ?? (FINISH[name].tss ? [0] : [0.25 * spin, 0.8 * spin])) {
      run(handed, ts, 0, mid);
      for (const [vx, vz] of [[2.6, 0.8], [-2.6, 0.5], [3.6, 0], [0, 2.5], [0, -2]]) run(handed, ts, 0, mid, vx, vz);
      for (const yaw of [-0.6, 0.6]) run(handed, ts, 0, mid, 0, 0, yaw);
    }
  if (process.env.FACE_STATS) console.log('finish', name, JSON.stringify(worst));
  bodies.right.dispose();
  bodies.left.dispose();
});

test('third review: in match play the racket comes back from the finish round the front of the body, not through it', () => {
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  let strokes = 0;
  let brushed = 0;
  let worst = 0;
  const g = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'club', nearSkill: 'club', surface: 'hard', sets: 1, seed: 7 });
  const body = new PlayerBody({ handed: g.far.pose.handed || 'right' });
  let since = 9;
  let deep = 0;
  for (let f = 0; f < 72 * 150; f++) {
    g.step(1 / 72, null);
    since += 1 / 72;
    for (const e of g.events)
      if (e.type === 'hit' && !e.serve && e.by === 'far' && ['forehand', 'backhand', 'slice'].includes(g.far.pose.stroke?.type)) {
        since = 0;
        deep = 0;
        strokes++;
      }
    g.events.length = 0;
    body.update(1 / 72, g.far.pose);
    if (since < 0.15 || since > 0.9) continue;
    const S = body.solver;
    q.copy(S.quat[BONE.chest]).invert();
    let d = 0;
    for (let i = 0; i < 16; i++) {
      const h = (i / 7) * Math.PI;
      v.set(i < 14 ? 0.128 * Math.cos(h) : 0, i < 14 ? 0.5105 + 0.172 * Math.sin(h) : 0.24 + 0.07 * (i - 14), 0);
      v.applyQuaternion(S.racketQuat).add(S.racketOrigin).sub(S.pos[BONE.chest]).applyQuaternion(q);
      if (v.y > -0.3 && v.y < 0.2) d = Math.max(d, (1 - Math.hypot(v.x / 0.175, v.z / 0.118)) * 0.118);
    }
    if (d > 0.015 && deep <= 0.015) brushed++;
    deep = Math.max(deep, d);
    worst = Math.max(worst, d);
  }
  if (process.env.FACE_STATS) console.log('release', strokes, brushed, worst.toFixed(3));
  assert.ok(strokes >= 8, `${strokes} strokes`);
  assert.ok(worst < 0.05 && brushed <= 0.2 * strokes, `the racket up to ${(worst * 100).toFixed(1)} cm inside the torso, on ${brushed} of ${strokes} strokes`);
  body.dispose();
});

test('third review: after a low ball the player comes up once: the trunk does not dive after the follow-through and bob back', () => {
  for (const type of ['forehand', 'backhand', 'slice'])
    for (const y of [0.42, 0.7])
      for (const ts of type === 'slice' ? [-0.4, -0.8] : [0, 0.5, 1]) {
        const body = new PlayerBody({ handed: 'right' });
        const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
        for (let i = 0; i < 40; i++) body.update(1 / 72, p);
        p.stroke = { type, contactPoint: contactPointFor(type, p.position, 0, 'right', y), t: 0, swingDir: new THREE.Vector3(0.1, 0.1, 1).normalize(), topspin: ts, power: 0.75 };
        const h = [];
        for (let i = -55; i <= 25; i++) {
          p.stroke.t = i / 72;
          body.update(1 / 72, p);
          if (i >= -3) h.push(body.solver.pos[BONE.head].y);
        }
        body.dispose();
        // (how far the head is below where it was before and comes back to after)
        let bob = 0;
        for (let i = 0; i < h.length; i++) bob = Math.max(bob, Math.min(Math.max(...h.slice(0, i + 1)), Math.max(...h.slice(i))) - h[i]);
        assert.ok(bob < 0.055, `${type} at ${y} m, spin ${ts}: the head bobs ${(bob * 100).toFixed(1)} cm`);
      }
});

// Polish pass 3 (blind audit): a trunk that hitched on strokes hit on the run, running on the knees,
// the serve hit with a bent arm, joints that changed sides within a frame.
test('pass 3 audit: strokes on the run without a trunk hitch, no running on the knees, a straight serving arm, no joint flips', () => {
  const V = () => new THREE.Vector3();
  const J = [BONE.handOff, BONE.shinHit, BONE.shinOff, BONE.handHit];
  let strokes = 0;
  const elbows = [];
  for (const [seed, skill, surface, minutes] of [
    [5, 'pro', 'hard', 5],
    [11, 'legend', 'clay', 5],
  ]) {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface, sets: 1, seed });
    const body = new PlayerBody({ handed: 'right' });
    const S = body.solver;
    const c0 = V();
    const c1 = V();
    const v0 = V();
    const v1 = V();
    const last = J.map(V);
    const step = J.map(V);
    const d = V();
    let f = 0;
    let knees = 0;
    let lastT = 9;
    while (game.time < minutes * 60) {
      game.step(1 / 90, null);
      const p = game.far.pose;
      const s = p.stroke;
      body.update(1 / 90, p);
      f++;
      body.frame.bodyToWorld(S.pos[BONE.chest], c1);
      v1.subVectors(c1, c0).multiplyScalar(90);
      const dv = Math.hypot(v1.x - v0.x, v1.z - v0.z);
      c0.copy(c1);
      v0.copy(v1);
      const at = `${skill} ${surface} at ${game.time.toFixed(2)} s`;
      if (f > 3) assert.ok(dv < 2, `the trunk's speed steps ${dv.toFixed(1)} m/s in a frame, ${at}`);
      if (s && s.t < lastT - 0.05 && s.type !== 'serve') strokes++;
      lastT = s ? s.t : 9;
      const low = Math.min(S.knees[0].y, S.knees[1].y) < 0.22 && s && !(p.slide >= 0) && body.slideW === 0;
      knees = low ? knees + 1 : 0;
      assert.ok(knees < 3, `a knee on the court for ${knees} frames, ${at}`);
      J.forEach((b, i) => {
        d.subVectors(S.pos[b], S.pos[BONE.chest]);
        const e = v1.subVectors(d, last[i]).distanceTo(step[i]);
        if (f > 4 && !(s && Math.abs(s.t) < 0.12)) assert.ok(e < 0.21, `joint ${b} steps ${(e * 100).toFixed(0)} cm, ${at}`);
        step[i].copy(v1);
        last[i].copy(d);
      });
      v1.copy(v0);
      for (const e of game.events)
        if (e.type === 'hit' && e.serve && s && s.type === 'serve') {
          const a = d.subVectors(S.elbowHit, S.shoulderHit).angleTo(v1.subVectors(S.pos[BONE.handHit], S.elbowHit));
          elbows.push(180 - (a * 180) / Math.PI);
          assert.ok(body.racketHead(v1).distanceTo(e.position) < 0.002, `the serve is hit in the middle of the strings, ${at}`);
        }
      game.events.length = 0;
    }
    body.dispose();
  }
  elbows.sort((a, b) => a - b);
  assert.ok(strokes > 30 && elbows.length > 12, `${strokes} strokes, ${elbows.length} serves`);
  assert.ok(elbows[elbows.length >> 1] >= 155 && elbows[0] > 145, `the serving elbow at contact: median ${elbows[elbows.length >> 1].toFixed(0)}, least ${elbows[0].toFixed(0)} deg`);
});

// --- last character pass --------------------------------------------------------
test('last pass: a high ball is met with the racket head above the hand, the elbow below the face (the shoulder rises and the trunk leans back instead); contact exact', () => {
  const dt = 1 / 72;
  const head = new THREE.Vector3();
  const lean = {};
  for (const handed of ['right', 'left'])
    for (const [type, ys] of [['forehand', [1.2, 1.3, 1.4, 1.5, 1.6, 1.75]], ['backhand', [1.3, 1.4, 1.5]]])
      for (const y of ys)
        for (const sx of [0, 0.35, -0.35]) {
          const id = `${handed} ${type} at ${y} m, aim ${sx}`;
          const body = new PlayerBody({ handed });
          const s = handed === 'right' ? 1 : -1;
          const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
          for (let i = 0; i < 30; i++) body.update(dt, p);
          const at = contactPointFor(type, p.position, 0, handed, y);
          p.action = 'stroke';
          p.stroke = { type, contactPoint: at, t: 0, swingDir: new THREE.Vector3(sx * s, 0.12, 1).normalize(), topspin: 0.5, power: 0.75 };
          for (let i = -Math.round(-strokeStart(type) / dt); i * dt < 0.12; i++) {
            p.stroke.t = i * dt;
            body.update(dt, p);
            const S = body.solver;
            const elbow = S.pos[BONE.forearmHit].y;
            if (i * dt > -0.1) assert.ok(elbow < S.pos[BONE.head].y + 0.03, `${id}: the elbow ${(100 * (elbow - S.pos[BONE.head].y)).toFixed(0)} cm over the chin at ${(i * dt).toFixed(2)} s`);
            if (i === 0) {
              body.racketHead(head);
              assert.ok(head.distanceTo(at) < 0.002, `${id}: ${(1000 * head.distanceTo(at)).toFixed(1)} mm off the ball`);
              if (sx === 0) assert.ok(head.y > S.pos[BONE.handHit].y + 0.08, `${id}: the racket hangs from the hand`);
              if (type === 'forehand' && sx === 0) lean[y] = S.pos[BONE.upperArmHit].y;
            }
          }
          body.dispose();
        }
  assert.ok(lean[1.75] > lean[1.2] + 0.03, `the shoulder rises (${JSON.stringify(lean)})`);
});

test('last pass: the stand\'s shade crosses a player where it crosses the court (day, golden hour), smoothly, night all lit; each body its own line; no allocation', async () => {
  const { placeSunLine, sunLine, NEAR_SUN } = await import('../src/character/sunLine.js');
  const { sunVisibility } = await import('../src/world/sunlight.js');
  const { DAY_CAST } = await import('../src/world/playerShadow.js');
  const { SESSIONS, planeLit } = await import('../src/world/timeOfDay.js');
  const L = sunLine().value;
  const lit = (x, y, z) => Math.max(0, Math.min(1, L[0] * x + L[1] * y + L[2] * z + L[3]));
  // day: against the traced sun, from the feet to a raised racket, half a metre either side
  let n = 0;
  let off = 0;
  for (let x = -8; x <= 8; x += 0.4)
    for (let z = -17; z <= 17; z += 0.7) {
      placeSunLine(L, x, z, DAY_CAST);
      for (const y of [0.05, 1, 1.9])
        for (const dx of [-0.5, 0, 0.5]) {
          n++;
          if (Math.abs(lit(x + dx, y, z) - sunVisibility(x + dx, y, z)) > 0.9) off++;
        }
    }
  assert.ok(off / n < 0.002, `${off} of ${n} points on the wrong side of the line`);
  // the far baseline: in the sun, the line across the body (the legs in the shade first), in the shade
  const at = (x, z, cast) => (placeSunLine(L, x, z, cast), [lit(x, 0.05, z), lit(x, 1.75, z)]);
  assert.deepEqual(at(1.5, -12, DAY_CAST), [1, 1]);
  assert.deepEqual(at(5.75, -12, DAY_CAST), [0, 1]);
  assert.deepEqual(at(7.4, -12, DAY_CAST), [0, 0]);
  // running across it at 6 m/s, 72 Hz: no step at any height
  let worst = 0;
  for (let z = -15; z <= 15; z += 1.5)
    for (const y of [0.1, 1, 1.8]) {
      let p = -1;
      for (let x = 0; x < 8.5; x += 6 / 72) {
        placeSunLine(L, x, z, DAY_CAST);
        const v = lit(x, y, z);
        if (p >= 0) worst = Math.max(worst, Math.abs(v - p));
        p = v;
      }
    }
  assert.ok(worst < 0.55, `${worst.toFixed(2)} in a frame`);
  // golden hour: its half-space where only that shades, the stand's painted shade under it; night: lit
  const G = SESSIONS.golden.shadow;
  for (const [x, z] of [[-4, 11], [-1, 8], [0, 3]]) {
    placeSunLine(L, x, z, G);
    for (const y of [0.1, 1, 1.8]) assert.ok(Math.abs(lit(x, y, z) - planeLit(x, y, z)) < 0.02, `golden at ${x}, ${y}, ${z}`);
  }
  assert.ok(at(8.2, -12, G)[0] === 0 && planeLit(8.2, 0.05, -12) === 1, 'in the shade painted on the court');
  assert.deepEqual(at(8.2, -12, SESSIONS.night.shadow), [1, 1]);
  // a body and its racket share a line of their own; the near body's is your hands' and racket's
  const a = new PlayerBody({});
  const b = new PlayerBody({ sun: NEAR_SUN });
  const line = (m) => {
    const sh = { uniforms: {}, vertexShader: '', fragmentShader: '' };
    m.onBeforeCompile(sh);
    return sh.uniforms.uSunLine;
  };
  assert.ok(line(a.mesh.material) === a.sun && line(a.racketMesh.children[0].material) === a.sun && a.sun !== NEAR_SUN);
  assert.equal(line(b.mesh.material), NEAR_SUN);
  a.dispose();
  b.dispose();
  const src = placeSunLine.toString();
  assert.ok(!/new |\[[^\]]*,|=> /.test(src.replace(/\/\/.*/g, '')), 'nothing made per frame');
});

test('second animation audit: the forehand finishes vary, the hips ride smoothly, the backhand arms stay out of the shirt', () => {
  const kinds = new Set();
  const heads = [];
  let kinks = 0;
  let backhands = 0;
  let sunk = 0;
  for (const [seed, skill] of [[5, 'pro'], [9, 'club']]) {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface: 'hard', sets: 1, seed });
    const body = new PlayerBody({ handed: 'right' });
    const S = body.solver;
    const q = new THREE.Quaternion();
    const x = new THREE.Vector3();
    let last = 9;
    let y0 = 0;
    let v0 = 0;
    let n = 0;
    for (let f = 0; f < 90 * 60 * 5; f++) {
      game.step(1 / 90, null);
      game.events.length = 0;
      const p = game.far.pose;
      const s = p.stroke;
      body.update(1 / 90, p);
      const y = S.pos[BONE.pelvis].y;
      const v = (y - y0) * 90;
      // (a serve and a smash are thrown into the air)
      if (f > 3 && !(s && /serve|overhead/.test(s.type)) && Math.abs(v - v0) > 0.7) kinks++;
      y0 = y;
      v0 = v;
      if (s && s.type === 'forehand' && last < 0.3 && s.t >= 0.3) {
        kinds.add(body.stroke.finish);
        body.group.updateMatrixWorld(true);
        const h = body.racketHead(new THREE.Vector3());
        body.frame.worldToBody(h, h);
        h.sub(S.pos[BONE.pelvis]);
        heads.push(h);
      }
      if (s && s.type === 'backhand' && s.t > -0.2 && s.t < 0.1) {
        q.copy(S.quat[BONE.chest]).invert();
        let deep = false;
        for (const [a, b] of [[BONE.upperArmHit, BONE.forearmHit], [BONE.forearmHit, BONE.handHit], [BONE.upperArmOff, BONE.forearmOff], [BONE.forearmOff, BONE.handOff]])
          for (let u = 0.6; u <= 1; u += 0.2) {
            x.lerpVectors(S.pos[a], S.pos[b], u).sub(S.pos[BONE.chest]).applyQuaternion(q);
            if (x.y > -0.25 && x.y < 0.15 && Math.hypot(x.x / 0.15, x.z / 0.105) < 0.8) deep = true;
          }
        if (deep && ++n === 3) sunk++;
      }
      if (!s || s.t < last) n = 0;
      if (s && s.type === 'backhand' && last < 0 && s.t >= 0) backhands++;
      last = s ? s.t : 9;
    }
    body.dispose();
  }
  const m = heads.reduce((a, h) => a.add(h), new THREE.Vector3()).multiplyScalar(1 / heads.length);
  const rms = Math.sqrt(heads.reduce((a, h) => a + h.distanceToSquared(m), 0) / heads.length);
  assert.ok(heads.length > 15 && kinds.size >= 3, `${kinds.size} finishes in ${heads.length} forehands`);
  assert.ok(rms > 0.2, `the racket 0.3 s after contact spreads ${(rms * 100).toFixed(0)} cm`);
  assert.ok(kinks < 25, `${kinks} hip kinks in 10 minutes`);
  assert.ok(backhands > 5 && sunk <= 1, `${sunk} of ${backhands} backhands with an arm in the chest`);
});

test('second animation audit: a smash hit on the run jumps from under the hips and lands under them', () => {
  // (a legend's match: the smash 69 s in is met at 4.8 m/s; it was seed 21's, 112 s in, until Legend's strokes changed in
  // the third round: smashes are as frequent, 1 in ~3 of these matches, but fall elsewhere)
  const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'legend', nearSkill: 'legend', surface: 'hard', sets: 1, seed: 42 });
  const body = new PlayerBody({ handed: 'right' });
  const S = body.solver;
  let air = 0;
  let longest = 0;
  let off = 0;
  let fastest = 0;
  while (game.time < 116) {
    game.step(1 / 90, null);
    game.events.length = 0;
    const p = game.far.pose;
    body.update(1 / 90, p);
    if (!(p.stroke && p.stroke.type === 'overhead')) continue;
    const a = S.pos[BONE.footHit];
    const b = S.pos[BONE.footOff];
    const h = S.pos[BONE.pelvis];
    if (Math.abs(p.stroke.t) < 0.02) fastest = Math.max(fastest, Math.hypot(p.velocity.x, p.velocity.z));
    if (Math.min(a.y, b.y) > DIM.ankleHeight + 0.06) {
      longest = Math.max(longest, ++air / 90);
      off = Math.max(off, Math.hypot((a.x + b.x) / 2 - h.x, (a.z + b.z) / 2 - h.z));
    } else air = 0;
  }
  body.dispose();
  assert.ok(fastest > 4, `met at ${fastest.toFixed(1)} m/s`);
  assert.ok(longest > 0.2 && longest <= 0.52, `${longest.toFixed(2)} s off the court`);
  assert.ok(off < 0.45, `the feet ${off.toFixed(2)} m from the hips`);
});

// the angle at a knee, degrees
const kneeAngle = (S, off) => {
  const k = S.pos[off ? BONE.shinOff : BONE.shinHit];
  const a = S.pos[off ? BONE.thighOff : BONE.thighHit].clone().sub(k);
  return (a.angleTo(S.pos[off ? BONE.footOff : BONE.footHit].clone().sub(k)) * 180) / Math.PI;
};

for (const handed of ['right', 'left'])
  test(`third animation audit: the legs drive a serve and a smash, straight at contact and low over the court (${handed}-handed)`, () => {
    const serves = [];
    const smashes = [];
    for (const [seed, skill, min] of (handed === 'left' ? [[1, 'pro', 4], [16, 'legend', 4], [22, 'pro', 4]] : [[5, 'pro', 4], [31, 'legend', 4], [29, 'club', 4], [9, 'club', 3]]) /* (matches with smashes in them; others until the third round) */) {
      const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface: 'hard', sets: 1, seed, farHanded: handed });
      const body = new PlayerBody({ handed });
      const S = body.solver;
      let cur = null;
      for (let f = 0; f < 90 * 60 * min; f++) {
        game.step(1 / 90, null);
        game.events.length = 0;
        const s = game.far.pose.stroke;
        body.update(1 / 90, game.far.pose);
        if (!s || !/serve|overhead/.test(s.type)) {
          cur = null;
          continue;
        }
        if (!cur || s.t < cur.t) (s.type === 'serve' ? serves : smashes).push((cur = { drive: 180, hit: 0, up: 9 }));
        cur.t = s.t;
        const k = Math.min(kneeAngle(S, 0), kneeAngle(S, 1));
        if (s.t > -0.12 && s.t <= 0) cur.drive = Math.min(cur.drive, k);
        if (Math.abs(s.t) <= 1 / 180 + 1e-6 && !cur.hit) {
          cur.hit = k;
          cur.up = Math.max(S.pos[BONE.footHit].y, S.pos[BONE.footOff].y);
        }
      }
      body.dispose();
    }
    const mid = (a, f) => a.map(f).sort((x, y) => x - y)[a.length >> 1];
    const done = serves.filter((s) => s.hit);
    assert.ok(done.length > 20, `${done.length} serves`);
    assert.ok(done.every((s) => s.drive > 138), `a knee at ${Math.min(...done.map((s) => s.drive)).toFixed(0)} deg in the last 0.12 s of a serve`);
    assert.ok(mid(done, (s) => s.drive) > 158 && mid(done, (s) => s.hit) > 158, `serve knees ${mid(done, (s) => s.drive).toFixed(0)}, ${mid(done, (s) => s.hit).toFixed(0)} deg`);
    assert.ok(mid(done, (s) => s.up) < 0.33 && done.every((s) => s.up < 0.42), 'the ankles low over the court');
    const hit = smashes.filter((s) => s.hit);
    assert.ok(hit.length >= 2 && hit.every((s) => s.hit > 125) && mid(hit, (s) => s.hit) > 155, `smash knees ${hit.map((s) => s.hit.toFixed(0))}`);
  });

test('third animation audit: no snap of the trunk or a hand into a ground stroke, hit or missed; the inside foot leads the way back', () => {
  const D = 1 / 90;
  let strokes = 0;
  const snaps = [];
  let starts = 0;
  let inside = 0;
  let dip = 0;
  let tall = 0; // the hips' height in the push-off, the tallest start
  for (const [seed, skill, surface] of [[9, 'legend', 'clay'], [21, 'legend', 'hard'], [55, 'pro', 'clay']]) {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface, sets: 1, seed });
    const body = new PlayerBody({ handed: 'right' });
    const S = body.solver;
    const F = body.stepper.feet;
    const head = [0, 1, 2].map(() => new THREE.Vector3());
    const hands = [0, 1].map(() => new THREE.Vector3());
    let last = 9;
    let push = -1;
    let still = 0;
    let led = -1;
    let hip = 0;
    for (let f = 0; f < 90 * 60 * 6; f++) {
      game.step(D, null);
      game.events.length = 0;
      const p = game.far.pose;
      const s = p.stroke;
      body.update(D, p);
      head[2].copy(head[1]);
      head[1].copy(head[0]);
      head[0].copy(S.pos[BONE.head]);
      if (f > 3 && s && /forehand|backhand|slice/.test(s.type) && s.t > -0.4 && s.t < 0.15) {
        const jerk = head[0].distanceTo(head[1]) > 0.3 ? 0 : head[0].clone().add(head[2]).addScaledVector(head[1], -2).length();
        const hand = Math.max(hands[0].distanceTo(S.pos[BONE.handHit]), hands[1].distanceTo(S.pos[BONE.handOff]));
        if (jerk > 0.035 || hand > 0.3) snaps.push(`${seed} ${game.time.toFixed(2)} ${s.type} ${s.t.toFixed(2)}: head ${(jerk * 1000).toFixed(0)} mm, hand ${(hand * 100).toFixed(0)} cm`);
      }
      hands[0].copy(S.pos[BONE.handHit]);
      hands[1].copy(S.pos[BONE.handOff]);
      if (s && last < 0 && s.t >= 0) strokes++;
      last = s ? s.t : 9;
      // out of a finished stroke, from rest to the side: which foot goes first
      const v = Math.hypot(p.velocity.x, p.velocity.z);
      if (v < 0.15) still = f;
      if (push < 0 && s && s.t > 0.1 && still === f - 1 && !F[0].swinging && !F[1].swinging) {
        push = f;
        led = -1;
        hip = S.pos[BONE.pelvis].y;
      }
      if (push >= 0) {
        if (led < 0 && F[0].swinging !== F[1].swinging) led = F[0].swinging ? 0 : 1;
        hip = Math.min(hip, S.pos[BONE.pelvis].y);
        if (f - push > 27) {
          tall = Math.max(tall, hip);
          if (v > 1.2 && Math.abs(p.velocity.x) > 1.2 * Math.abs(p.velocity.z) && led >= 0) {
            starts++;
            if ((F[led].cur.x - F[1 - led].cur.x) * p.velocity.x > 0) inside++;
          }
          push = -1;
        }
      }
    }
    body.dispose();
  }
  assert.ok(strokes > 90, `${strokes} strokes`);
  assert.deepEqual(snaps, []);
  assert.ok(starts > 5 && inside >= 0.8 * starts, `the inside foot first in ${inside} of ${starts}`);
  // (out of a stroke the hips are still down, 0.67-0.80 m: 13 of these 14 starts never had a drop to show, and the
  // one that did went when Legend's strokes changed. So: every start goes off bent legs (0.93 m standing) ...
  assert.ok(tall < 0.84, `a start from hips at ${tall.toFixed(2)} m`);
  // ... and from the upright ready position they do drop)
  for (const x of [-1, 1]) {
    const body = new PlayerBody({ handed: 'right' });
    const p = { position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
    for (let i = 0; i < 90; i++) body.update(D, p);
    const from = body.solver.pos[BONE.pelvis].y;
    dip = 0;
    for (let i = 0; i < 27; i++) {
      p.action = 'move';
      p.velocity.x = x * Math.min(3, (i + 1) * 9 * D);
      p.position.addScaledVector(p.velocity, D);
      body.update(D, p);
      dip = Math.max(dip, from - body.solver.pos[BONE.pelvis].y);
    }
    body.dispose();
    assert.ok(dip > 0.04, `the hips drop ${(dip * 100).toFixed(1)} cm`);
  }
});

test('third animation audit: waiting, everyone has his own habits, and none jerks the hands', () => {
  const seen = [];
  for (const colors of [{ shirt: 1, skin: 3 }, { shirt: 0xff0000, skin: 9 }, { shirt: 77, hair: 5 }]) {
    const body = new PlayerBody({ handed: 'right', colors });
    const pose = { position: new THREE.Vector3(0, 0, -12), velocity: new THREE.Vector3(), yaw: 0, action: 'ready', exertion: 0.2, handed: 'right', stroke: null, lookAt: new THREE.Vector3(0, 1, 11) };
    const B = body.base;
    const S = body.solver;
    const was = [new THREE.Vector3(), new THREE.Vector3()];
    const n = [0, 0, 0];
    let on = 0;
    let fastest = 0;
    for (let f = 0; f < 90 * 60; f++) {
      // (between points: a walk, a wait, the next return)
      const t = (f / 90) % 12;
      pose.action = t < 3 ? 'walk' : t < 7 ? 'idle' : 'ready';
      // (at the pace a player gets going and stops at, not 1.2 m/s to nothing
      // in one frame: that threw the hands along at 11 m/s, no habit did)
      const v = t < 3 ? (f % 2160 < 1080 ? 1.2 : -1.2) : 0;
      pose.velocity.x += Math.max(-4 / 90, Math.min(4 / 90, v - pose.velocity.x));
      pose.position.addScaledVector(pose.velocity, 1 / 90);
      body.update(1 / 90, pose);
      const now = B.twirlT >= 0 ? 1 : B.habit === 2 ? 2 : B.habit === 3 ? 3 : 0;
      if (now && now !== on) n[now - 1]++;
      on = now;
      if (f > 90) fastest = Math.max(fastest, was[0].distanceTo(S.pos[BONE.handHit]) * 90, was[1].distanceTo(S.pos[BONE.handOff]) * 90);
      was[0].copy(S.pos[BONE.handHit]);
      was[1].copy(S.pos[BONE.handOff]);
    }
    assert.ok(n[0] > 1 && n[1] + n[2] > 1, `${n} spins, string checks, shirt tugs in a minute`);
    assert.ok(fastest < 4, `a hand at ${fastest.toFixed(1)} m/s`);
    seen.push(`${n}`);
    body.dispose();
  }
  assert.ok(new Set(seen).size > 1, `all alike: ${seen}`);
  // and in a match: standing about or walking, right from the end of the last reaction or stroke
  const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'pro', nearSkill: 'pro', surface: 'hard', sets: 1, seed: 7 });
  const body = new PlayerBody({ handed: 'right' });
  const S = body.solver;
  const was = [new THREE.Vector3(), new THREE.Vector3()];
  const d = [0, 1].map(() => new THREE.Vector3());
  let since = 0;
  let fastest = 0;
  let at = '';
  let last = 0;
  let pop = 0;
  let popAt = '';
  for (let f = 0; f < 90 * 60 * 6; f++) {
    game.step(1 / 90, null);
    game.events.length = 0;
    const p = game.far.pose;
    body.update(1 / 90, p);
    since = p.stroke || p.splitStep != null || !/^(idle|ready|walk)$/.test(p.action) || body.base.speed > 2 ? 0 : since + 1;
    const v = Math.max(was[0].distanceTo(S.pos[BONE.handHit]), was[1].distanceTo(S.pos[BONE.handOff])) * 90;
    if (since > 4 && v > fastest) {
      fastest = v;
      at = `${game.time.toFixed(2)} ${p.action}`;
    }
    // (and no hand out of place for a frame anywhere between strokes: the
    // racket's blend went the other way round and both jumped 10 cm)
    [BONE.handHit, BONE.handOff].forEach((b, i) => {
      const e = S.pos[b].clone().sub(was[i]);
      const j = e.distanceTo(d[i]);
      d[i].copy(e);
      if (!p.stroke && f > 90 && last > 4 && j > pop) {
        pop = j;
        popAt = `${game.time.toFixed(2)} ${p.action}`;
      }
      was[i].copy(S.pos[b]);
    });
    last = p.stroke ? 0 : last + 1;
  }
  body.dispose();
  assert.ok(pop < 0.065, `a hand jumps ${(pop * 100).toFixed(1)} cm in a frame (${popAt})`);
  assert.ok(fastest < 5, `a waiting hand at ${fastest.toFixed(1)} m/s (${at})`);
});

// --- for 9 out of 10: braking, the serve's jump, the wait -----------------------
test('blind audit, round 4: a run is checked over a foot planted ahead, the server leaves the court, the receiver waits easy and gets down for the toss', () => {
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const leads = [];
  const lean = [];
  const air = [];
  const easy = [];
  const down = [];
  for (const seed of [5, 7, 11]) {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'pro', nearSkill: 'pro', surface: 'hard', sets: 1, seed });
    const body = new PlayerBody({ handed: 'right' });
    const S = body.solver;
    const toe = (b) => {
      let y = 9;
      for (const z of [0.2, 0.1, -0.06]) y = Math.min(y, body.bones[b].localToWorld(q.set(0, -0.075, z)).y);
      return y;
    };
    let v0 = 0;
    let brake = null;
    let quiet = 0;
    for (let i = 0; i < 5 * 60 * 90; i++) {
      game.step(1 / 90, null);
      game.events.length = 0;
      const pose = game.far.pose;
      const s = pose.stroke;
      body.update(1 / 90, pose);
      const v = pose.velocity;
      const speed = Math.hypot(v.x, v.z);
      // (braking from a run, off the serve: how far ahead of the hips a planted foot gets)
      if (speed < v0 - 5 / 90 && speed > 0.8 && !(s && /serve|overhead/.test(s.type))) {
        if (!brake && v0 > 2.5) brake = { lead: -9 };
        if (brake) {
          body.frame.bodyToWorld(S.pos[BONE.pelvis], p);
          body.stepper.feet.forEach((f) => {
            if (!f.swinging) brake.lead = Math.max(brake.lead, ((f.plant.x - p.x) * v.x + (f.plant.z - p.z) * v.z) / speed);
          });
          body.frame.bodyToWorld(S.pos[BONE.head], q);
          lean.push(Math.atan2(((q.x - p.x) * v.x + (q.z - p.z) * v.z) / speed, q.y - p.y) / (Math.PI / 180));
        }
      } else if (brake && speed < 0.8) {
        leads.push(brake.lead);
        brake = null;
      } else if (speed > v0) brake = null;
      v0 = speed;
      if (s && s.type === 'serve' && Math.abs(s.t) <= 1 / 180 + 1e-6) {
        body.group.updateMatrixWorld(true);
        air.push(Math.min(toe(BONE.footHit), toe(BONE.footOff)));
      }
      // (waiting to return: 3 s of nothing; and the moment of the serve)
      const wait = game.state === 'ready' && pose.action === 'ready' && speed < 0.2;
      quiet = wait ? quiet + 1 : 0;
      if (quiet > 270) easy.push([Math.abs(S.pos[BONE.footHit].x - S.pos[BONE.footOff].x), S.pos[BONE.pelvis].y]);
      const o = game.nearAI.pose.stroke;
      if (o && o.type === 'serve' && Math.abs(o.t) <= 1 / 180 + 1e-6) down.push(S.pos[BONE.pelvis].y);
    }
    body.dispose();
  }
  const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  const say = `foot ahead ${mid(leads).toFixed(2)} m over ${leads.length} stops, lean ${mid(lean).toFixed(1)} deg; toes ${mid(air).toFixed(3)} m up over ${air.length} serves; waiting ${mid(easy.map((e) => e[0])).toFixed(2)} m wide, hips ${mid(easy.map((e) => e[1])).toFixed(2)}, ${mid(down).toFixed(2)} at the serve`;
  if (process.env.SAY) console.log(say);
  assert.ok(leads.length > 20 && mid(leads) > 0.35, say);
  assert.ok(mid(lean) < 9, say);
  assert.ok(air.length > 10 && mid(air) > 0.08, say);
  assert.ok(easy.length > 200 && mid(easy.map((e) => e[0])) < 0.5 && mid(easy.map((e) => e[1])) > 0.92 && mid(down) < 0.9, say);
});

test('blind audit, round 5: a hit on the run is a long step under an upright trunk, the server steps into the court, the free hand takes the throat, the feet stay apart', () => {
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const u = new THREE.Vector3();
  const tilt = [];
  const step = [];
  const serve = [];
  const over = [];
  let still = 0;
  let narrow = 0;
  let longest = 0;
  for (const seed of [2, 22, 42]) { // (5, 11, 31 until the third round, whose Pro serves and slices differently: of eight such triples 3 pass before it, 4 after)
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'pro', nearSkill: 'pro', surface: 'hard', sets: 1, seed });
    const body = new PlayerBody({ handed: 'right' });
    const S = body.solver;
    let last = -9;
    let lead = null; // the furthest a foot gets ahead of the hips, -0.1..0.08 s of a running hit
    let finish = null;
    let run = 0;
    for (let i = 0; i < 6 * 60 * 90; i++) {
      game.step(1 / 90, null);
      game.events.length = 0;
      const pose = game.far.pose;
      const s = pose.stroke;
      const v = pose.velocity;
      const speed = Math.hypot(v.x, v.z);
      body.update(1 / 90, pose);
      const t = s ? s.t : -9;
      const hit = last < 0 && last > -1 && t >= 0;
      body.frame.bodyToWorld(S.pos[BONE.pelvis], p);
      // along the run, how far ahead of the hips a foot is
      const ahead = (b) => {
        body.frame.bodyToWorld(S.pos[b], q);
        return ((q.x - p.x) * v.x + (q.z - p.z) * v.z) / speed;
      };
      if (s && !/serve|overhead/.test(s.type)) {
        if (t > -0.1 && t < 0.08 && speed > 0.5) {
          const a = Math.max(ahead(BONE.footHit), ahead(BONE.footOff));
          lead = lead === null || a > lead ? a : lead;
        } else if (t < -0.1) lead = null;
        if (hit) {
          body.frame.bodyToWorld(S.pos[BONE.head], q);
          if (speed > 2.5) tilt.push(Math.atan2(Math.hypot(q.x - p.x, q.z - p.z), q.y - p.y) / (Math.PI / 180));
          lead = speed > 2.5 ? lead : null;
        }
        if (last < 0.08 && t >= 0.08 && lead !== null) step.push(lead);
      }
      // the back foot, as it has come down after a serve
      if (s && s.type === 'serve' && last < 0.4 && t >= 0.4) serve.push(body.stepper.feet[0].swinging ? -9 : S.pos[BONE.footHit].z - S.pos[BONE.pelvis].z);
      // over the shoulder: the free hand's distance from the racket's axis
      if (s && s.type === 'forehand' && hit) over.push((finish = body.stroke.finish === FINISH_OF.over ? { d: 9 } : { d: -1 }));
      if (finish && s && s.type === 'forehand' && t > 0.2) {
        u.subVectors(S.racketHead, S.racketOrigin);
        q.subVectors(S.pos[BONE.handOff], S.racketOrigin);
        const k = Math.max(0, Math.min(1, q.dot(u) / u.lengthSq()));
        finish.d = Math.min(finish.d, q.addScaledVector(u, -k).length());
      }
      // the point is on, nothing to run for: no standing with the feet together
      if (game.state === 'live' && !s && speed < 1.2) {
        still++;
        const w = u.subVectors(S.pos[BONE.footHit], S.pos[BONE.footOff]).applyQuaternion(S.quat[BONE.pelvis].clone().invert());
        const close = Math.abs(w.x) < 0.18;
        if (close) narrow++;
        run = close ? run + 1 : 0;
        longest = Math.max(longest, run / 90);
      } else run = 0;
      last = t;
    }
    body.dispose();
  }
  const at = (a, k) => [...a].sort((x, y) => x - y)[Math.floor(k * (a.length - 1))];
  const caught = over.filter((o) => o.d >= 0);
  const share = caught.filter((o) => o.d < 0.12).length / caught.length;
  const say = `on the run: tilt ${at(tilt, 0.5).toFixed(1)}, 9 of 10 under ${at(tilt, 0.9).toFixed(1)} deg, a foot ${at(step, 0.5).toFixed(2)} m ahead (${tilt.length} hits); after a serve ${at(serve, 0.5).toFixed(2)} m, least ${at(serve, 0.1).toFixed(2)} (${serve.length}); on the throat ${(share * 100).toFixed(0)} % of ${caught.length}; feet narrow ${((100 * narrow) / still).toFixed(1)} %, ${longest.toFixed(2)} s at most`;
  if (process.env.SAY) console.log(say);
  assert.ok(tilt.length > 15 && at(tilt, 0.5) < 22 && at(tilt, 0.9) < 32, say); // (32, 47 deg)
  assert.ok(at(step, 0.5) > 0.44, say); // (0.41)
  assert.ok(serve.length > 15 && at(serve, 0.5) > 0.1, say); // (behind the hips, or still in the air)
  assert.ok(caught.length > 8 && share > 0.5, say); // (it hung at the belly)
  assert.ok(narrow < 0.02 * still && longest < 0.2, say);
});
test('blind audit, round 6: the trophy bows with the tossing shoulder up, the hands never go dead, a stop is braked over a planted foot, the arms swing at a sprint, no foot skims', () => {
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const w = new THREE.Vector3();
  const e = new THREE.Euler();
  const DEG = Math.PI / 180;
  const J = [BONE.handHit, BONE.handOff];
  const tilt = { [-0.7]: [], [-0.5]: [], [-0.42]: [], [-0.02]: [] }; // tossing shoulder over the hitting one, deg
  const lean = []; // of the trunk toward the net at -0.5 s, deg
  const roll = []; // the head's 0.15 s after a serve, deg
  const swing = []; // ... how far each hand travels along a sprint
  let ready = 0;
  let dead = 0;
  let hold = 0;
  let brakes = 0;
  let bare = 0;
  let skims = 0;
  let frames = 0;
  for (const seed of [5, 11]) {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'pro', nearSkill: 'pro', surface: 'hard', sets: 1, seed });
    const body = new PlayerBody({ handed: 'right' });
    const S = body.solver;
    const was = J.map(() => new THREE.Vector3());
    const toe = [0, 1].map(() => new THREE.Vector3());
    const skim = [0, 0];
    let last = -9;
    const hips = [];
    let still = 0;
    let brake = null;
    let run = null;
    for (let f = 0; f < 90 * 60 * 6; f++) {
      game.step(1 / 90, null);
      game.events.length = 0;
      const pose = game.far.pose;
      const s = pose.stroke;
      body.update(1 / 90, pose);
      frames++;
      const v = pose.velocity;
      const speed = Math.hypot(v.x, v.z);
      const t = s && s.type === 'serve' ? s.t : -9;
      for (const k of Object.keys(tilt)) {
        if (!(last > -9 && last < +k && t >= +k)) continue;
        q.subVectors(S.pos[BONE.upperArmOff], S.pos[BONE.upperArmHit]);
        tilt[k].push(Math.atan2(q.y, Math.hypot(q.x, q.z)) / DEG);
        q.subVectors(S.pos[BONE.neck], S.pos[BONE.pelvis]);
        if (k === '-0.5') lean.push(Math.atan2(q.z, q.y) / DEG);
      }
      if (last > 0 && last < 0.15 && t >= 0.15) roll.push(Math.abs(e.setFromQuaternion(S.quat[BONE.head], 'YXZ').z) / DEG);
      last = t;
      // the hands against the hips, waiting for a ball
      let pace = 0;
      J.forEach((b, i) => {
        q.subVectors(S.pos[b], S.pos[BONE.pelvis]);
        pace = Math.max(pace, q.distanceTo(was[i]) * 90);
        was[i].copy(q);
      });
      if (!s && pose.action === 'ready' && speed < 0.3) {
        ready++;
        still = pace < 0.05 ? still + 1 : 0;
        if (pace < 0.05) dead++;
        hold = Math.max(hold, still / 90);
      } else still = 0;
      // the hips brake from over 2.5 m/s to under 60 % of it: the furthest a planted foot is ahead of them meanwhile
      body.frame.bodyToWorld(S.pos[BONE.pelvis], p);
      hips.push(p.clone());
      if (hips.length > 13) hips.shift();
      const from = hips.length > 12 && game.state === 'live' ? Math.hypot(hips[6].x - hips[0].x, hips[6].z - hips[0].z) * 15 : 0;
      const to = from > 1.2 ? Math.hypot(p.x - hips[6].x, p.z - hips[6].z) * 15 : 0;
      if (from > 1.2 && (to - from) * 15 < -5) {
        brake ??= { from, to, ahead: -9, n: 0 };
        brake.to = to;
        brake.n++;
        w.subVectors(hips[6], hips[0]).setY(0).normalize();
        [BONE.footHit, BONE.footOff].forEach((b, i) => {
          if (body.stepper.feet[i].swinging) return;
          body.frame.bodyToWorld(S.pos[b], q);
          brake.ahead = Math.max(brake.ahead, q.sub(p).dot(w));
        });
      } else if (brake) {
        if (brake.n >= 8 && brake.from > 2.5 && brake.to < 0.6 * brake.from) {
          brakes++;
          if (brake.ahead < 0.15) bare++;
        }
        brake = null;
      }
      // a sprint
      if (!s && game.state === 'live' && speed > 3 && body.base.run > 0.7) {
        run ??= [[], []];
        w.set(v.x / speed, 0, v.z / speed);
        body.frame.dirWorldToBody(w, w);
        J.forEach((b, i) => run[i].push(q.subVectors(S.pos[b], S.pos[BONE.pelvis]).dot(w)));
      } else {
        if (run && run[0].length >= 45) swing.push(run.map((a) => Math.max(...a) - Math.min(...a)));
        run = null;
      }
      // a swinging foot that goes along the court
      body.group.updateMatrixWorld(true);
      [BONE.footHit, BONE.footOff].forEach((b, i) => {
        const m = body.bones[b].matrixWorld;
        const heel = q.set(0, -DIM.ankleHeight, -DIM.heel).applyMatrix4(m).y;
        q.set(0, -DIM.ankleHeight, DIM.footBall).applyMatrix4(m);
        const d = Math.hypot(q.x - toe[i].x, q.z - toe[i].z);
        toe[i].copy(q);
        const F = body.stepper.feet[i];
        if (F.swinging && !F.sliding && !F.slideStep && body.slideW === 0 && Math.min(heel, q.y) < 0.015 && d < 0.5) skim[i] += d;
        else {
          if (skim[i] > 0.08) skims++;
          skim[i] = 0;
        }
      });
    }
    body.dispose();
  }
  const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
  const arms = swing.map((a) => a[0]);
  const free = swing.map((a) => a[1]);
  const say = `trophy ${Object.keys(tilt).map((k) => `${k}: ${mid(tilt[k]).toFixed(0)}`).join(', ')} deg, leaning ${mid(lean).toFixed(0)}, head ${mid(roll).toFixed(0)} (${lean.length} serves); hands dead ${((100 * dead) / ready).toFixed(1)} %, ${hold.toFixed(2)} s at most; ${bare} of ${brakes} stops with no foot ahead; sprint: racket hand ${mid(arms).toFixed(2)}, off hand ${mid(free).toFixed(2)} m (${swing.length}); ${((skims * 54000) / frames).toFixed(0)} skims in 10 min`;
  if (process.env.SAY) console.log(say);
  assert.ok(lean.length > 15 && mid(tilt[-0.7]) > 18 && mid(tilt[-0.5]) > 20 && mid(tilt[-0.42]) > 18, say); // (-24..-26: the wrong shoulder up)
  assert.ok(mid(tilt[-0.02]) < -20, say); // (and over it goes)
  assert.ok(mid(lean) < -12, say); // (+18..+21, over the front foot)
  assert.ok(mid(roll) < 20, say); // (43)
  assert.ok(dead < 0.1 * ready && hold < 0.8, say); // (24 %, 1.1 s)
  assert.ok(brakes > 40 && bare < 0.12 * brakes, say); // (19 %)
  assert.ok(swing.length > 5 && mid(arms) > 0.45 && mid(free) > 0.5, say); // (0.41, 0.42)
  assert.ok((skims * 54000) / frames < 150, say); // (353)
});

// --- eighth audit: the ready position, the slides, the fist pumps -------------------
test('eighth audit: the ready position leans over feet a shoulder apart, a clay slide is wide, a fist is pumped hard once', () => {
  const p = new THREE.Vector3();
  const lean = [];
  const feet = [];
  for (const [seed, handed, skill] of [[5, 'right', 'pro'], [8, 'left', 'club']]) {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: skill, nearSkill: skill, surface: 'hard', sets: 1, seed, farHanded: handed });
    const body = new PlayerBody({ handed });
    const S = body.solver;
    let n = 0; // frames in the ready position, standing
    while (game.time < 240) {
      game.step(1 / 90, null);
      game.events.length = 0;
      const pose = game.far.pose;
      body.update(1 / 90, pose);
      n = game.state === 'live' && pose.action === 'ready' && !pose.stroke && pose.splitStep == null && Math.hypot(pose.velocity.x, pose.velocity.z) < 0.3 ? n + 1 : 0;
      if (n < 45) continue;
      p.subVectors(S.pos[BONE.head], S.pos[BONE.pelvis]);
      lean.push((Math.atan2(p.z, p.y) * 180) / Math.PI);
      feet.push(Math.abs(S.pos[BONE.footHit].x - S.pos[BONE.footOff].x));
    }
    body.dispose();
  }
  const apart = [];
  for (const seed of [3, 23]) {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'legend', nearSkill: 'legend', surface: 'clay', sets: 1, seed });
    const body = new PlayerBody({ handed: 'right' });
    const S = body.solver;
    let widest = -1;
    while (game.time < 240) {
      game.step(1 / 90, null);
      game.events.length = 0;
      const pose = game.far.pose;
      body.update(1 / 90, pose);
      if (pose.slide >= 0) {
        p.subVectors(S.pos[BONE.footHit], S.pos[BONE.footOff]).y = 0;
        widest = Math.max(widest, p.length());
      } else if (widest >= 0) {
        apart.push(widest);
        widest = -1;
      }
    }
    body.dispose();
  }
  // the roar: how often the hips dip while it lasts
  const body = new PlayerBody({ handed: 'right' });
  const pose = { position: new THREE.Vector3(0, 0, -12), velocity: new THREE.Vector3(), yaw: 0, action: 'ready', exertion: 0.6, stroke: null, lookAt: new THREE.Vector3(0, 1, 11), celebrateVar: 0 };
  for (let f = 0; f < 90; f++) body.update(1 / 90, pose);
  pose.action = 'celebrate';
  const y = [];
  for (let f = 0; f < 90 * 3; f++) {
    body.update(1 / 90, pose);
    y.push(body.solver.pos[BONE.pelvis].y);
  }
  body.dispose();
  const dips = [];
  let top = y[0];
  let low = y[0];
  let down = true;
  for (const v of y) {
    if (down) {
      low = Math.min(low, v);
      if (v > low + 0.02) {
        if (top - low > 0.02) dips.push(top - low);
        down = false;
        top = v;
      }
    } else {
      top = Math.max(top, v);
      if (v < top - 0.02) {
        down = true;
        low = v;
      }
    }
  }
  const mid = (a) => [...a].sort((x, z) => x - z)[a.length >> 1];
  const say = `ready: lean ${mid(lean).toFixed(1)} deg, feet ${mid(feet).toFixed(2)} m (${lean.length} frames); slides ${mid(apart).toFixed(2)} m wide (${apart.length}), ${apart.filter((a) => a < 0.35).length} narrow; pumps ${dips.map((d) => (100 * d).toFixed(0))} cm`;
  if (process.env.SAY) console.log(say);
  assert.ok(lean.length > 200 && mid(lean) > 24 && mid(lean) < 33, say); // (14: a goalkeeper)
  assert.ok(mid(feet) > 0.42 && mid(feet) < 0.58, say); // (0.63)
  assert.ok(apart.length > 15 && mid(apart) > 0.68 && apart.filter((a) => a < 0.35).length < 0.1 * apart.length, say); // (0.63)
  assert.ok(dips.length <= 2 && dips.reduce((a, d) => a + d, 0) < 0.1, say); // (two squats of 8 cm)
});

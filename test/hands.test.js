// The hands' fingers: they follow the controller's trigger and grip
// monotonically and within joint limits, never go into the racket handle or
// the held ball at any input or blend value, blend into the ball cup within
// its time, stay allocation-free per frame, and the "Hands" skin-tone
// setting round-trips. (Where the hands sit and their budget are in
// vr.test.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as THREE from 'three';
import { installFakeDom, fakeCanvas } from './helpers/fakeDom.js';
import {
  createHandMesh,
  setHandPose,
  setHandTone,
  gripHandMount,
  HandRig,
  BALL_OFFSET,
  GRIP_HANDLE_RADIUS,
  JOINT_LIMITS,
  FINGER_TAU,
  CUP_IN,
  CUP_OUT,
  HAND_TONES,
  HAND_BONES,
  DEFAULT_HAND_TONE,
} from '../src/player/hands.js';
import { BALL } from '../src/core/constants.js';
import { RACKET } from '../src/racket/racketSpec.js';
import { DEFAULT_SETTINGS, SETTING_OPTIONS, validateSetting, loadSettings, saveSettings, cycleSetting, formatSetting, queryOverrides, STORAGE_KEY } from '../src/ui/settings.js';
import { VRMenu } from '../src/ui/vrMenu.js';
import { PauseMenu } from '../src/ui/pauseMenu.js';

installFakeDom();

const DEG = Math.PI / 180;
const steps = (n) => Array.from({ length: n + 1 }, (_, i) => i / n);
const rigOf = (g) => g.userData.rig;

// finger f's flex angles [a1, a2, a3] (radians) as shown now
const flex = (rig, f) => [rig.angles[f * 4 + 1], rig.angles[f * 4 + 2], rig.angles[f * 4 + 3]];
// the thumb's turn from its open pose (radians), summed over its three bones
const thumbTurn = (rig) => rig.thumbQ.reduce((s, q, k) => s + q.angleTo(rig.poses[rig.kind === 'off' ? 'open' : 'gripLoose'].tq[k]), 0);

function withinLimits(rig, msg) {
  const L = JOINT_LIMITS;
  const eps = 1e-9;
  for (let f = 0; f < 4; f++) {
    const s = rig.angles[f * 4];
    assert.ok(s >= L.spread[0] - eps && s <= L.spread[1] + eps, `${msg}: finger ${f} spread ${(s / DEG).toFixed(1)}°`);
    const [a1, a2, a3] = flex(rig, f);
    assert.ok(a1 >= L.mcp[0] - eps && a1 <= L.mcp[1] + eps, `${msg}: finger ${f} MCP ${(a1 / DEG).toFixed(1)}°`);
    assert.ok(a2 >= L.pip[0] - eps && a2 <= L.pip[1] + eps, `${msg}: finger ${f} PIP ${(a2 / DEG).toFixed(1)}°`);
    assert.ok(a3 >= L.dip[0] - eps && a3 <= L.dip[1] + eps, `${msg}: finger ${f} DIP ${(a3 / DEG).toFixed(1)}°`);
  }
}

test('fingers: monotonic in trigger and squeeze, within joint limits (off hand and racket hand)', () => {
  for (const pose of ['open', 'grip']) {
    const rig = rigOf(createHandMesh('right', { pose }));
    for (const other of [0, 0.5, 1]) {
      // the index follows the trigger
      let prev = null;
      let prevOthers = null;
      let prevThumb = -1;
      for (const t of steps(40)) {
        rig.setInput(t, other, false);
        rig.snap();
        withinLimits(rig, `${pose} trigger ${t} squeeze ${other}`);
        const a = flex(rig, 0);
        const others = [1, 2, 3].map((f) => flex(rig, f));
        if (prev) for (let k = 0; k < 3; k++) assert.ok(a[k] >= prev[k] - 1e-12, `${pose}: index joint ${k} opens as the trigger goes ${t}`);
        // the other fingers ignore the trigger
        if (prevOthers) assert.deepEqual(others, prevOthers);
        prevOthers = others;
        prev = a;
        if (pose === 'open') {
          // off hand: the thumb follows max(squeeze, 0.6 trigger)
          const th = thumbTurn(rig);
          assert.ok(th >= prevThumb - 1e-9, `thumb closes with the trigger (${t})`);
          prevThumb = th;
        }
      }
      // the middle, ring and little fingers follow the grip
      prev = null;
      prevThumb = -1;
      for (const s of steps(40)) {
        rig.setInput(other, s, false);
        rig.snap();
        withinLimits(rig, `${pose} trigger ${other} squeeze ${s}`);
        const a = [1, 2, 3].map((f) => flex(rig, f));
        if (prev) for (let f = 0; f < 3; f++) for (let k = 0; k < 3; k++) assert.ok(a[f][k] >= prev[f][k] - 1e-12, `${pose}: finger ${f + 1} joint ${k} opens as the grip goes ${s}`);
        prev = a;
        const th = thumbTurn(rig);
        assert.ok(th >= prevThumb - 1e-9, `${pose}: the thumb closes with the grip (${s})`);
        prevThumb = th;
      }
    }
    // the range: open -> a loose fist (off hand), lifted -> wrapped (racket)
    rig.setInput(0, 0, false);
    rig.snap();
    const lo = [0, 1, 2, 3].map((f) => flex(rig, f));
    rig.setInput(1, 1, false);
    rig.snap();
    const hi = [0, 1, 2, 3].map((f) => flex(rig, f));
    const sum = (a) => a.reduce((s, x) => s + x, 0);
    for (let f = 0; f < 4; f++) {
      const d = (sum(hi[f]) - sum(lo[f])) / DEG;
      if (pose === 'open') assert.ok(d > 120 && d < 230, `off hand finger ${f}: closes ${d.toFixed(0)}° in all from open to fist`);
      else assert.ok(d > 0.5 && d < 40, `racket hand finger ${f}: tightens ${d.toFixed(1)}° (subtle)`);
    }
  }
  // a resting thumb (on the stick / a button) lies part way down
  const rig = rigOf(createHandMesh('left', { pose: 'open' }));
  rig.setInput(0, 0, false);
  rig.snap();
  const up = thumbTurn(rig);
  rig.setInput(0, 0, true);
  rig.snap();
  assert.ok(thumbTurn(rig) > up + 0.2, 'thumb touch lowers the thumb');
  // random inputs, cupped or not, held ball or not: always within limits
  let seed = 9;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let k = 0; k < 400; k++) {
    rig.setInput(rnd(), rnd(), rnd() < 0.5);
    rig.setHolding(rnd() < 0.5);
    rig.update(rnd() * 0.05);
    withinLimits(rig, `random ${k}`);
  }
});

// Every vertex of the fingers and thumb (any vertex skinned to a finger or
// thumb bone), skinned on the CPU exactly as the shader does it.
function fingerVerts(rig) {
  const sk = rig.geometry.attributes.handSkin.array;
  const out = [];
  for (let i = 0; i < rig.geometry.attributes.position.count; i++) if (sk[i * 3] !== 0 || sk[i * 3 + 1] !== 0) out.push(i);
  return out;
}

test('racket hand: no finger goes into the handle at any trigger / squeeze, whatever the trims', () => {
  const R = GRIP_HANDLE_RADIUS;
  for (const hand of ['right', 'left']) {
    const g = createHandMesh(hand, { pose: 'grip' });
    const rig = rigOf(g);
    const verts = fingerVerts(rig);
    assert.ok(verts.length > 600);
    const p = new THREE.Vector3();
    for (const trims of [{ rollDeg: 0, pitchDeg: -25, offsetMm: 30 }, { rollDeg: 30, pitchDeg: 10, offsetMm: -40 }, { rollDeg: -45, pitchDeg: -30, offsetMm: 60 }]) {
      // hand (grip space) -> racket frame: the handle is the racket's +Y axis
      const M = gripHandMount(hand, trims);
      let worst = Infinity;
      let touching = 0;
      for (const t of steps(8)) {
        for (const s of steps(8)) {
          rig.setInput(t, s, false);
          rig.snap();
          for (const i of verts) {
            rig.skinned(i, p).applyMatrix4(M);
            if (p.y < RACKET.handle.buttCap || p.y > RACKET.handle.length) continue; // beyond the handle
            const r = Math.hypot(p.x, p.z);
            worst = Math.min(worst, r - R);
            if (t === 1 && s === 1 && r - R < 0.002) touching++;
          }
        }
      }
      assert.ok(worst > -0.001, `${hand} ${JSON.stringify(trims)}: a finger ${(-worst * 1000).toFixed(2)} mm into the handle`);
      assert.ok(touching > 40, `${hand}: wrapped on the handle when squeezed (${touching} vertices within 2 mm)`);
    }
  }
});

test('off hand: no finger goes into the held ball at any input or cup blend, in time', () => {
  for (const hand of ['left', 'right']) {
    const g = createHandMesh(hand, { pose: 'open' });
    const rig = rigOf(g);
    const n = rig.geometry.attributes.position.count;
    const ball = BALL_OFFSET[hand];
    const p = new THREE.Vector3();
    const gap = () => {
      let min = Infinity;
      for (let i = 0; i < n; i++) min = Math.min(min, rig.skinned(i, p).distanceTo(ball) - BALL.radius);
      return min;
    };
    // stills: every input with the ball in the hand, at every stage of the blend
    let worst = Infinity;
    for (const t of steps(4)) {
      for (const s of steps(4)) {
        for (const thumb of [false, true]) {
          for (const c of steps(10)) {
            setHandPose(g, 'hold', { trigger: t, squeeze: s, thumbTouch: thumb, cup: c });
            worst = Math.min(worst, gap());
          }
        }
      }
    }
    assert.ok(worst > -0.001, `${hand}: ${(-worst * 1000).toFixed(2)} mm into the ball`);
    // in time: a fist when the ball arrives, then trigger / grip moving
    rig.setInput(1, 1, true);
    rig.setHolding(false);
    rig.snap();
    rig.setHolding(true);
    for (let k = 0; k < 40; k++) {
      rig.setInput(k % 10 < 5 ? 1 : 0.2, k % 7 < 3 ? 0.9 : 0, k % 4 < 2);
      rig.update(1 / 72);
      const d = gap();
      assert.ok(d > -0.001, `${hand}: frame ${k} after the ball arrived, ${(-d * 1000).toFixed(2)} mm into it`);
    }
    // the cup itself rests on the ball: some fingers within 3 mm of it
    setHandPose(g, 'hold');
    let near = 0;
    for (let i = 0; i < n; i++) if (rig.skinned(i, p).distanceTo(ball) - BALL.radius < 0.003) near++;
    assert.ok(near > 30, `${hand}: the cup holds the ball (${near} vertices within 3 mm)`);
  }
});

test('off hand: the ball cup blends in within CUP_IN and out within CUP_OUT; inputs settle in ~75 ms', () => {
  const rig = rigOf(createHandMesh('left', { pose: 'open' }));
  const dt = 1 / 72;
  rig.setInput(0.3, 0.2, false);
  rig.snap();
  const before = Array.from(rig.angles);
  rig.setHolding(true);
  const frames = Math.ceil(CUP_IN / dt - 1e-9);
  const seen = [];
  for (let k = 0; k < frames; k++) {
    rig.update(dt);
    seen.push(rig.cup);
  }
  assert.equal(rig.cup, 1, `cupped after ${frames} frames (${(frames * dt * 1000).toFixed(0)} ms)`);
  assert.ok(seen[0] > 0 && seen[0] < 0.2 && seen[Math.floor(frames / 2)] < 0.75, 'a blend, not a snap');
  for (let k = 1; k < seen.length; k++) assert.ok(seen[k] > seen[k - 1], 'it only goes one way');
  // done = exactly the cup a snap shows
  const blended = Array.from(rig.angles);
  rig.snap();
  for (let i = 0; i < 16; i++) assert.ok(Math.abs(blended[i] - rig.angles[i]) < 1e-12, `angle ${i}`);
  assert.ok(blended.some((a, i) => Math.abs(a - before[i]) > 5 * DEG), 'the cup is a different pose');
  // the toss leaves: back to the buttons' pose within CUP_OUT
  rig.setHolding(false);
  for (let k = 0; k < Math.ceil(CUP_OUT / dt - 1e-9); k++) rig.update(dt);
  assert.equal(rig.cup, 0);
  for (let i = 0; i < 16; i++) assert.ok(Math.abs(rig.angles[i] - before[i]) < 1e-9, `back to the open pose: angle ${i}`);
  // a squeeze: 95 % of the way within 3 tau (75 ms), smooth before that
  rig.setInput(0, 0, false);
  rig.snap();
  rig.setInput(1, 1, false);
  rig.update(0.016);
  assert.ok(rig.s > 0.3 && rig.s < 0.6, `one 16 ms frame: ${rig.s.toFixed(2)} of the way`);
  for (let k = 1; k < Math.ceil((3 * FINGER_TAU) / 0.016); k++) rig.update(0.016);
  assert.ok(rig.s >= 0.95 && rig.t >= 0.95, `after ~75 ms: ${rig.s.toFixed(3)}`);
  assert.ok(3 * FINGER_TAU >= 0.06 && 3 * FINGER_TAU <= 0.09, 'the 60-90 ms the hands are tuned for');
});

test('hands: one skinned mesh, 16 bone uniforms, < 4.5k triangles; a pose or a tone changes uniforms only', () => {
  for (const pose of ['grip', 'open']) {
    const g = createHandMesh('right', { pose });
    const mesh = g.userData.mesh;
    const geo = mesh.geometry;
    assert.equal(g.children.length, 1);
    assert.ok(geo.index.count / 3 < 4500, `${pose}: ${geo.index.count / 3} triangles`); // (3.5k before round 8's finer fingers and forearm)
    assert.equal(geo.attributes.handSkin.itemSize, 3);
    const rig = rigOf(g);
    assert.equal(rig.bones.length, HAND_BONES * 16);
    // the material's shader takes the bones and the tone as uniforms
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    mesh.material.onBeforeCompile(shader);
    assert.equal(shader.uniforms.uHandBones.value, rig.bones, 'the rig writes straight into the uniform');
    assert.ok(shader.vertexShader.includes('uHandBones[int(handSkin.x'), 'skinned in the vertex shader');
    assert.ok(shader.fragmentShader.includes('uHandSkin'), 'the tone is a uniform');
    assert.equal(mesh.material.customProgramCacheKey(), createHandMesh('left', { pose: 'grip' }).userData.mesh.material.customProgramCacheKey(), 'one program for both hands');
    const geoBefore = mesh.geometry;
    const matBefore = mesh.material;
    const posArray = geo.attributes.position.array;
    const colArray = geo.attributes.color.array.slice();
    const version = geo.attributes.position.version;
    rig.setInput(1, 0.4, true);
    rig.setHolding(true);
    for (let k = 0; k < 20; k++) rig.update(1 / 72);
    const skin = shader.uniforms.uHandSkin.value.clone();
    setHandTone(g, 'deep');
    assert.ok(!shader.uniforms.uHandSkin.value.equals(skin), 'the tone changed');
    assert.equal(mesh.geometry, geoBefore);
    assert.equal(mesh.material, matBefore);
    assert.equal(geo.attributes.position.array, posArray);
    assert.equal(geo.attributes.position.version, version, 'no buffer re-upload');
    assert.deepEqual(geo.attributes.color.array, colArray, 'vertex colours untouched');
  }
});

test('hands: HandRig.update allocates nothing (coarse guard)', () => {
  const script = `
    import { installFakeDom } from './test/helpers/fakeDom.js';
    installFakeDom();
    const THREE = await import('three');
    const { createHandMesh } = await import('./src/player/hands.js');
    const off = createHandMesh('left', { pose: 'open' }).userData.rig;
    const rk = createHandMesh('right', { pose: 'grip' }).userData.rig;
    // the buttons come in objects, as from XRInput / HumanShell (a number
    // passed as an argument is boxed by the caller: the harness, not update)
    const ob = { trigger: 0.5, squeeze: 0.5, thumb: false };
    const rb = { trigger: 0.5, squeeze: 0.5 };
    const hand = new THREE.Matrix4().setPosition(0.3, 1.1, -0.4);
    const head = new THREE.Matrix4().setPosition(0, 1.65, 0);
    const loop = (n) => {
      for (let i = 0; i < n; i++) {
        const k = i % 97;
        ob.trigger = k / 96;
        ob.squeeze = (96 - k) / 96;
        ob.thumb = k < 40;
        rb.trigger = rb.squeeze = k / 96;
        off.readInput(ob);
        off.setHolding(i % 300 < 150);
        off.update(0.0125);
        rk.readInput(rb);
        rk.update(0.0125);
        const e = hand.elements;
        e[12] = 0.3 + 0.2 * Math.sin(k / 9);
        e[0] = e[5] = Math.cos(k / 15);
        e[1] = Math.sin(k / 15);
        e[4] = -e[1];
        rk.aimArm(hand, head);
      }
    };
    loop(60000);
    gc();
    const a = process.memoryUsage().heapUsed;
    loop(200000);
    const b = process.memoryUsage().heapUsed;
    console.log(JSON.stringify({ perFrame: (b - a) / 200000 }));
  `;
  const out = spawnSync(process.execPath, ['--expose-gc', '--min-semi-space-size=64', '--max-semi-space-size=64', '--input-type=module', '-e', script], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  assert.ok(r.perFrame < 8, `both hands' update allocates ${r.perFrame.toFixed(2)} B per frame`);
});

// --- the forearm (fourth audit): it was rigid on the wrist, and a cocked wrist
// swung it across the racket

const ARM = 16;
// which way the forearm goes from the wrist (world), and its bend on the hand (rad)
const armDir = (rig, M) => {
  const m = rig.hand === 'left' ? -1 : 1;
  const [x, y, z] = rig.arm;
  return new THREE.Vector3(m * z, -y, x).transformDirection(M);
};
// a hand's world matrix from its wrist, its elbow, the way the palm faces with a straight wrist, and the wrist's bend (deg: back, to the little finger)
function heldHand(hand, wrist, elbow, palm, back, ulnar) {
  const m = hand === 'left' ? -1 : 1;
  const at = (a) => new THREE.Vector3(a.x * m, a.y, a.z);
  const y = wrist.clone().sub(elbow).normalize();
  const z = palm.clone().negate();
  z.addScaledVector(y, -z.dot(y)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  const q = new THREE.Quaternion().setFromAxisAngle(x, back * DEG);
  y.applyQuaternion(q);
  z.applyQuaternion(q);
  q.setFromAxisAngle(z, -ulnar * DEG);
  y.applyQuaternion(q);
  x.applyQuaternion(q);
  const M = new THREE.Matrix4().makeBasis(at(z).multiplyScalar(m), at(y).negate(), at(x));
  return M.setPosition(at(wrist).sub(new THREE.Vector3(0.028 * m, 0.072, 0.015).applyMatrix4(M)));
}
const HEAD = new THREE.Matrix4().setPosition(0, 1.65, 0);

test('forearm: goes from the wrist toward the elbow in ready, forehand, backhand, serve and volley, both hands', () => {
  const v = (x, y, z) => new THREE.Vector3(x, y, z);
  // (the elbows by hand: 29 cm of upper arm and 26 of forearm from the shoulder of a trunk turned as in the stroke)
  const poses = {
    ready: [v(0.12, 1.07, -0.33), v(0.17, 1.21, -0.12), v(-1, 0, 0), 25, 10],
    'forehand back': [v(0.54, 1.2, 0.1), v(0.3, 1.29, 0.14), v(-0.2, -0.9, -0.5), 30, 0],
    'forehand lag': [v(0.42, 1.05, -0.03), v(0.28, 1.2, 0.11), v(-0.3, 0.2, -1), 65, 15],
    'forehand hit': [v(0.36, 1.1, -0.3), v(0.29, 1.22, -0.09), v(-0.9, 0.1, -0.3), 55, 20],
    'backhand back': [v(-0.3, 1.05, -0.05), v(-0.09, 1.16, -0.15), v(0.3, 0.2, 1), 0, 10],
    'backhand hit': [v(-0.11, 1.09, -0.43), v(0.02, 1.22, -0.24), v(-0.3, -0.3, 1), 0, 20],
    'serve, trophy': [v(0.38, 1.65, 0.08), v(0.33, 1.41, 0.17), v(-1, 0.2, 0), 20, 0],
    'serve hit': [v(0.18, 1.97, -0.14), v(0.21, 1.72, -0.06), v(0, 0, -1), 5, 20],
    'forehand volley': [v(0.31, 1.31, -0.36), v(0.25, 1.33, -0.1), v(-0.6, 0.1, -0.8), 45, 5],
    'backhand volley': [v(-0.09, 1.26, -0.48), v(0.03, 1.3, -0.26), v(-0.2, 0.1, 1), 20, 5],
  };
  for (const hand of ['right', 'left']) {
    const rig = rigOf(createHandMesh(hand, { pose: 'grip' }));
    let sum = 0;
    for (const [name, p] of Object.entries(poses)) {
      const M = heldHand(hand, ...p);
      rig.aimed = false; // (at once)
      rig.aimArm(M, HEAD);
      const want = p[1].clone().sub(p[0]);
      if (hand === 'left') want.x *= -1;
      const err = armDir(rig, M).angleTo(want) / DEG;
      sum += err;
      assert.ok(err < 45, `${hand} ${name}: the forearm ${err.toFixed(0)} deg off`);
      assert.ok(rig.arm[3] > 0.95, `${hand} ${name}: the forearm hidden (${rig.arm[3].toFixed(2)}) in a pose an arm can take`);
    }
    assert.ok(sum / Object.keys(poses).length < 20, `${hand}: ${(sum / Object.keys(poses).length).toFixed(0)} deg off on average`);
  }
});

test('forearm: bends no further than a wrist, fades out beyond that, and never jumps, however the controller turns', () => {
  const rig = rigOf(createHandMesh('right', { pose: 'grip' }));
  const M = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const was = new THREE.Vector3();
  const now = new THREE.Vector3();
  let hidden = 0;
  let shown = 0;
  let fade = 0;
  for (let i = 0; i < 90 * 60; i++) {
    const t = i / 90;
    // tumbling through every orientation at up to ~500 deg/s, all round the body and up to serve height
    e.set(2.1 * t, 1.3 * Math.sin(1.7 * t) * 3, 2.3 * Math.sin(0.9 * t) * 2);
    p.set(0.15 + 0.5 * Math.sin(1.9 * t), 1.35 + 0.65 * Math.sin(1.1 * t), -0.25 + 0.35 * Math.sin(2.3 * t));
    M.compose(p, q.setFromEuler(e), new THREE.Vector3(1, 1, 1));
    rig.update(1 / 90);
    rig.aimArm(M, HEAD);
    const [x, y, z, a] = rig.arm;
    now.set(x, y, z);
    assert.ok(Math.abs(now.length() - 1) < 1e-6);
    assert.ok(Math.acos(Math.min(1, -y)) < 76 * DEG, `bent ${(Math.acos(-y) / DEG).toFixed(0)} deg`);
    if (x < -0.9 * Math.abs(z)) assert.ok(Math.asin(-x) < 45 * DEG, 'toward the thumb');
    if (i > 0) {
      const step = now.angleTo(was) / DEG;
      assert.ok(step < 32 || a < 0.5, `the forearm jumps ${step.toFixed(0)} deg in a frame`);
      assert.ok(Math.abs(a - fade) < 0.25, 'fades, does not switch');
    }
    was.copy(now);
    fade = a;
    if (a < 0.05) hidden++;
    if (a > 0.95) shown++;
    assert.equal(rig.bones[ARM * 16 + 15], Math.fround(a));
  }
  assert.ok(hidden > 100 && shown > 100, `${hidden} / ${shown}`);
  // (some other camera's view does not move it)
  const keep = [...rig.arm].slice(0, 4);
  rig.update(1 / 90);
  rig.aimArm(M, new THREE.Matrix4().setPosition(0, 6, 14));
  assert.deepEqual([...rig.arm].slice(0, 4), keep);
});

test('the "Hands" skin-tone setting: validated, saved and loaded, cycled in the VR menu, one colour set per choice', () => {
  const spec = SETTING_OPTIONS.handTone;
  assert.equal(DEFAULT_SETTINGS.handTone, DEFAULT_HAND_TONE);
  assert.ok(spec.choices.length >= 6, 'light to dark plus the original tone');
  assert.deepEqual(spec.choices.map((c) => c.value).sort(), Object.keys(HAND_TONES).sort(), 'every choice has colours and every colour set a choice');
  // light to dark: the skin gets darker down the list
  const lum = (hex) => new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }).l;
  const ls = spec.choices.map((c) => lum(HAND_TONES[c.value].skin));
  for (let k = 1; k < ls.length; k++) assert.ok(ls[k] < ls[k - 1], `${spec.choices[k].value} darker than ${spec.choices[k - 1].value}`);
  assert.equal(validateSetting('handTone', 'Deep'), 'deep');
  assert.equal(validateSetting('handTone', 'green'), undefined);
  assert.equal(formatSetting('handTone', 'tan'), 'Tan');
  assert.deepEqual(queryOverrides('?handTone=brown'), { handTone: 'brown' });
  // round trip through storage
  const data = {};
  const storage = { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
  for (const c of spec.choices) {
    assert.ok(saveSettings({ ...DEFAULT_SETTINGS, handTone: c.value }, { storage }));
    assert.equal(JSON.parse(data[STORAGE_KEY]).handTone, c.value);
    assert.equal(loadSettings({ storage, search: '' }).handTone, c.value);
  }
  data[STORAGE_KEY] = JSON.stringify({ v: 2, handTone: 'purple' });
  assert.equal(loadSettings({ storage, search: '' }).handTone, DEFAULT_HAND_TONE, 'a bad stored value falls back');
  // the VR menu (Sound & display page) cycles through all of them and wraps
  const settings = { ...DEFAULT_SETTINGS };
  const pause = new PauseMenu(new VRMenu({ canvas: fakeCanvas() }), { settings });
  pause.go('av');
  const ids = pause.menu.items.map((it) => it.id);
  assert.ok(ids.includes('handTone'));
  assert.equal(pause.menu.items.find((it) => it.id === 'handTone').value, 'Medium');
  const seen = new Set();
  let v = settings.handTone;
  for (let k = 0; k < spec.choices.length; k++) {
    const r = pause.handle('handTone', 1);
    assert.equal(r.type, 'setting');
    assert.equal(r.key, 'handTone');
    v = r.value;
    settings.handTone = v;
    seen.add(v);
  }
  assert.equal(seen.size, spec.choices.length);
  assert.equal(v, DEFAULT_HAND_TONE, 'wraps back round');
  assert.equal(cycleSetting('handTone', 'light', -1), 'deep');
  // every tone builds and differs
  const skins = new Set(Object.keys(HAND_TONES).map((t) => createHandMesh('left', { pose: 'open', tone: t }).userData.mesh.material.userData.handUniforms.uHandSkin.value.getHexString()));
  assert.equal(skins.size, Object.keys(HAND_TONES).length);
  assert.ok(HandRig);
});

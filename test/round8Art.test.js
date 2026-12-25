// Round 8 (art): your own shadows in first person, footsteps, the session's
// shade and a sky rim on the players, the forearm on your hands, night that
// reads as night, the serve's trophy and the run's arms, the far racket's
// strings at a distance, the trophy and the confetti. Presentation only: the
// pinned fingerprints (assist.test.js) and the motion guarantees
// (characterMotion.test.js, life.test.js) hold them to that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import fs from 'node:fs';
import { installFakeDom } from './helpers/fakeDom.js';
import { RACKET_SHADOW, racketShadowPose, racketShadowAlpha, racketShadowLight, createRacketShadow } from '../src/world/playerShadow.js';
import { SESSIONS, planeLit } from '../src/world/timeOfDay.js';
import { TOD_UNIFORMS } from '../src/world/todUniforms.js';
import { addCharShade, SHADE_GLSL, RIM_GLSL } from '../src/character/charShade.js';
import { buildBody, FAR_STRINGS, OCCLUSION, limbOcclusionAt } from '../src/character/bodyMesh.js';
import { BONE } from '../src/character/skeleton.js';
import { PlayerBody } from '../src/character/playerBody.js';
import { athleticPose, RUN_ARMS } from '../src/character/poses.js';
import { RUN_LEAN } from '../src/character/locomotion.js';
import { footstepState, footstepSound, humanStepSound, SQUEAK, LEVEL, MOVE } from '../src/audio/footsteps.js';
import { bounceGain, hitGain } from '../src/audio/audio.js';
import { TennisGame } from '../src/game/game.js';
import { SURFACE_LOOK, NIGHT } from '../src/world/court.js';
import { Ceremony, CEREMONY_LOOK, createTrophy, TROPHY_TRIS } from '../src/world/ceremony.js';

installFakeDom();
const { createHandMesh, FOREARM } = await import('../src/player/hands.js');
const { createRacketMesh } = await import('../src/racket/racketModel.js');

const close = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}: ${a} vs ${b}`);

// --- 1. the racket's shadow ----------------------------------------------------

// a racket's world matrix: head along `along`, face normal `normal`, butt at `at`
function racketAt(at, along, normal) {
  const y = along.clone().normalize();
  const z = normal.clone().sub(y.clone().multiplyScalar(normal.dot(y))).normalize();
  const x = new THREE.Vector3().crossVectors(y, z);
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(at);
}
// where a point of the racket plane (racket-frame x across, y along) lands on the court along `light`
function projected(racket, x, y, light) {
  const p = new THREE.Vector3(x, y, 0).applyMatrix4(racket);
  const t = p.y / light[1];
  return [p.x - light[0] * t, p.z - light[2] * t];
}
// where the quad's (u, v) corner lands (u, v in -0.5 .. 0.5)
function onQuad(m, u, v) {
  const p = new THREE.Vector3(u, v, 0).applyMatrix4(m);
  return [p.x, p.y, p.z];
}

test('racket shadow: the quad is the racket plane projected along the light onto the court', () => {
  const S = RACKET_SHADOW;
  const m = new THREE.Matrix4();
  const lights = [SESSIONS.day.light.sunDir, SESSIONS.golden.light.sunDir, [0, 1, 0], [0.3, 0.8, -0.2].map((v) => v / Math.hypot(0.3, 0.8, 0.2))];
  const poses = [
    racketAt(new THREE.Vector3(0.4, 1.0, 11), new THREE.Vector3(0.2, 0.3, -1), new THREE.Vector3(0, 1, 0.2)), // a forehand's face, low
    racketAt(new THREE.Vector3(-0.3, 1.2, 10), new THREE.Vector3(1, 0.5, 0), new THREE.Vector3(0, 0, -1)), // a backhand
    racketAt(new THREE.Vector3(0, 0.8, 9), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, -1, 0)), // flat, face down
    racketAt(new THREE.Vector3(0.5, 1.1, 12), new THREE.Vector3(-0.4, 0.7, -0.3), new THREE.Vector3(0.6, 0.2, 0.5)),
  ];
  const yc = (S.y0 + S.y1) / 2;
  for (const L of lights) {
    for (const R of poses) {
      racketShadowPose(m, R, L, 0, 1);
      for (const [u, v] of [[0, 0], [0.5, 0.5], [-0.5, 0.5], [0.5, -0.5], [0.3, -0.2]]) {
        const q = onQuad(m, u, v);
        close(q[1], S.lift, 1e-6, 'on the court');
        // the quad may be mirrored across (its texture is symmetric): one of the two must match
        const a = projected(R, u * S.width, yc + v * (S.y1 - S.y0), L);
        const b = projected(R, -u * S.width, yc + v * (S.y1 - S.y0), L);
        const ea = Math.hypot(q[0] - a[0], q[2] - a[1]);
        const eb = Math.hypot(q[0] - b[0], q[2] - b[1]);
        assert.ok(Math.min(ea, eb) < 1e-6, `corner (${u}, ${v}) off by ${Math.min(ea, eb)} m`);
      }
      // it faces up (front-facing from above: drawn with FrontSide)
      const e = m.elements;
      assert.ok(e[2] * e[4] - e[0] * e[6] >= -1e-9, 'quad faces up');
    }
  }
  // a flat racket under the night's straight-down light: the shadow right under it, life size
  const flat = racketAt(new THREE.Vector3(1, 0.9, 8), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0));
  racketShadowPose(m, flat, [0, 1, 0], 0, 1);
  const c = onQuad(m, 0, 0);
  close(c[0], 1, 1e-9, 'x');
  close(c[2], 8 - yc, 1e-9, 'z');
  close(new THREE.Vector3(m.elements[0], m.elements[1], m.elements[2]).length(), S.width, 1e-9, 'width');
  close(new THREE.Vector3(m.elements[4], m.elements[5], m.elements[6]).length(), S.y1 - S.y0, 1e-9, 'length');
});

test('racket shadow: full near the court, gone high up and at grazing projections; night straight down, golden hour only in the sun', () => {
  const m = new THREE.Matrix4();
  const down = [0, 1, 0];
  // (the head's centre at height h)
  const at = (h) => racketAt(new THREE.Vector3(0, h - (0.5105 * 0.3) / Math.hypot(0.3, 1), 10), new THREE.Vector3(0, 0.3, -1), new THREE.Vector3(0, 1, 0.3));
  assert.equal(racketShadowPose(m, at(1.0), down, 0, 1), 1, 'a waist-high contact: full strength');
  assert.equal(racketShadowPose(m, at(RACKET_SHADOW.fadeY[1] + 0.1), down, 0, 1), 0, 'a serve contact high up: gone');
  const mid = racketShadowPose(m, at((RACKET_SHADOW.fadeY[0] + RACKET_SHADOW.fadeY[1]) / 2), down, 0, 1);
  assert.ok(mid > 0.3 && mid < 0.7, `fades smoothly (${mid})`);
  // a racket along the court lit from 8 deg above the horizon: its shadow 7 x long, faded out
  const low = [Math.cos(0.14), Math.sin(0.14), 0];
  const flatX = racketAt(new THREE.Vector3(0, 1, 10), new THREE.Vector3(0.7, 0.7, 0), new THREE.Vector3(0, 0, 1));
  assert.equal(racketShadowPose(m, flatX, low, 0, 1), 0, 'a grazing projection: no smear');
  assert.deepEqual(racketShadowLight(SESSIONS.night), [0, 1, 0]);
  assert.deepEqual(racketShadowLight(SESSIONS.day), SESSIONS.day.light.sunDir);
  // golden hour: the presenter multiplies planeLit at the shadow (0 in the stands' shade)
  assert.ok(planeLit(0, 0, 12, SESSIONS.golden.shadow.plane, 0.6) < 0.05, 'your baseline is in the shade at golden hour');
  // its texture: the frame dark, the string bed lighter, the corners clear
  const a = racketShadowAlpha();
  const W = 64;
  const H = 128;
  const at2 = (x, y) => a[((Math.floor(((y - RACKET_SHADOW.y0) / (RACKET_SHADOW.y1 - RACKET_SHADOW.y0)) * H)) * W + Math.floor((x / RACKET_SHADOW.width + 0.5) * W)) * 4 + 3];
  assert.ok(at2(0.131, 0.5105) > 200, 'the frame (side of the hoop)');
  const bed = at2(0, 0.5105);
  assert.ok(bed > 90 && bed < 140, `the string bed lets light through (${bed})`);
  assert.equal(at2(-0.145, 0.21), 0, 'a corner is clear');
  // the mesh: the bodies' blob program (MeshBasicMaterial + map), hidden until you play
  const mesh = createRacketShadow();
  assert.equal(mesh.material.type, 'MeshBasicMaterial');
  assert.ok(mesh.material.map && mesh.material.transparent && !mesh.material.depthWrite);
  assert.equal(mesh.visible, false);
  assert.ok(mesh.material.map.image.data.length <= 64 * 128 * 4, 'a 32 kB texture');
});

// --- 2. footsteps -----------------------------------------------------------------

test('footsteps: the bodies report their footfalls, split-step landings and clay slides', () => {
  for (const surface of ['hard', 'clay']) {
    const game = new TennisGame({ nearPlayer: 'ai', mode: 'match', difficulty: 'pro', nearSkill: 'pro', surface, sets: 1, seed: 3 });
    const body = new PlayerBody({ handed: 'right' });
    const kinds = { step: 0, split: 0, slide: 0 };
    let maxY = 0;
    body.onStep = (e) => {
      kinds[e.kind]++;
      assert.ok(Number.isFinite(e.speed) && Number.isFinite(e.decel) && e.decel >= 0);
      maxY = Math.max(maxY, e.position.y);
    };
    const dt = 1 / 72;
    for (let i = 0; i < 72 * 60; i++) {
      game.step(dt);
      body.update(dt, game.far.pose);
    }
    assert.ok(kinds.step > 40, `${surface}: ${kinds.step} footfalls a minute`);
    assert.ok(kinds.split > 2, `${surface}: split steps land`);
    assert.ok(maxY < 0.02, 'a footfall is on the court');
    if (surface === 'clay') assert.ok(kinds.slide >= 1, 'a clay slide starts');
  }
});

test('footsteps: squeaks on hard stops and split steps, at most one per 0.35 s; slides only on clay; under the ball', () => {
  const st = footstepState();
  const out = {};
  const e = { kind: 'step', speed: 4, decel: 9, position: null };
  const squeaks = [];
  for (let t = 0; t < 2; t += 0.1) {
    const s = footstepSound(st, e, 'hard', t, out);
    if (s && s.kind === 'squeak') squeaks.push(t);
  }
  assert.ok(squeaks.length >= 5);
  for (let i = 1; i < squeaks.length; i++) assert.ok(squeaks[i] - squeaks[i - 1] >= SQUEAK.gap - 1e-9, 'capped');
  // a gentle footfall: a step, not a squeak; on grass a thud; a split step squeaks on hard
  assert.equal(footstepSound(footstepState(), { kind: 'step', speed: 3, decel: 1 }, 'hard', 0, out).kind, 'step');
  assert.equal(footstepSound(footstepState(), { kind: 'split', speed: 0, decel: 0 }, 'hard', 0, out).kind, 'squeak');
  assert.equal(footstepSound(footstepState(), { kind: 'step', speed: 3, decel: 9 }, 'grass', 0, out).kind, 'step');
  assert.equal(footstepSound(footstepState(), { kind: 'slide', speed: 5 }, 'hard', 0, out), null);
  const sl = footstepSound(footstepState(), { kind: 'slide', speed: 6 }, 'clay', 0, out);
  assert.equal(sl.kind, 'slide');
  const slow = footstepSound(footstepState(), { kind: 'slide', speed: 2 }, 'clay', 0, {}).gain;
  assert.ok(sl.gain > slow, 'the slide by its entry speed');
  // every footstep well under a 5 m/s bounce and a 20 m/s hit at the same distance (>= 11 dB)
  const loudest = Math.max(LEVEL.step, LEVEL.squeak, LEVEL.slide, LEVEL.grass, LEVEL.you);
  assert.ok(20 * Math.log10(bounceGain(5) / loudest) >= 10.8, 'under a bounce');
  assert.ok(20 * Math.log10(hitGain(20) / loudest) >= 12, 'under a hit');
  // yours: a soft step as a move starts and stops, and after a blink, never in a swing
  const you = footstepState();
  assert.equal(humanStepSound(you, 0, false, false, 'hard', 0, out), null);
  assert.equal(humanStepSound(you, MOVE.start + 0.1, false, false, 'hard', 1, out).kind, 'soft');
  assert.equal(humanStepSound(you, 2, false, false, 'hard', 1.5, out), null, 'moving on: nothing');
  assert.equal(humanStepSound(you, 0.1, false, true, 'hard', 2, out), null, 'not while you swing');
  assert.equal(humanStepSound(you, 0, true, false, 'hard', 3, out).gain, LEVEL.you, 'a blink sets you down');
});

// --- 3, 4. the session's shade, the rim, the occlusion ----------------------------

test('players: the stands\' shade on the direct light (by day too since the last character pass), the rim on bodies only, one shared set of uniforms', () => {
  const lambert = () => ({ uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader });
  const body = buildBody({});
  const sh = lambert();
  body.material.onBeforeCompile(sh);
  assert.ok(sh.fragmentShader.includes(SHADE_GLSL) && sh.fragmentShader.includes(RIM_GLSL), 'body: shade and rim');
  assert.ok(!/\bif\b|texture/.test(SHADE_GLSL), 'no branch, no fetch (sunLine.js: a plane per player, taken per vertex)');
  // (second audit) at night they take more of the floodlights and of the fill; by day and at golden hour the sky's part is untouched
  assert.deepEqual(SHADE_GLSL.match(/indirectDiffuse[^;]*;/g).map((l) => /\* uTod\.x;$/.test(l)), [true]);
  assert.equal(sh.uniforms.uSunLine.value.length, 4);
  assert.equal(sh.uniforms.uTod, TOD_UNIFORMS.uTod, 'the same uniform objects world.setTime writes');
  assert.equal(body.material.customProgramCacheKey(), 'tvr-body-shade-2');
  // your hands and your racket: the shade, no rim
  const hand = createHandMesh('right', { pose: 'grip' }).userData.mesh.material;
  const hs = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  hand.onBeforeCompile(hs);
  assert.ok(hs.fragmentShader.includes(SHADE_GLSL) && !hs.fragmentShader.includes(RIM_GLSL), 'hands: shade only');
  const rk = createRacketMesh().children[0].material;
  const rs = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
  rk.onBeforeCompile(rs);
  assert.ok(rs.fragmentShader.includes(SHADE_GLSL) && !rs.fragmentShader.includes(RIM_GLSL), 'racket: shade only');
  // the world writes those uniforms (world.js: its session set is this one); at Day todOn() is false
  assert.ok(/const tod = TOD_UNIFORMS;/.test(fs.readFileSync('src/world/world.js', 'utf8')));
  assert.deepEqual(TOD_UNIFORMS.uTod.value.toArray().slice(0, 2), [0, 0], 'Day: todOn() is false');
  assert.equal(SESSIONS.day.venue.night + SESSIONS.day.venue.plane, 0);
  // the baked occlusion: inner faces of the upper arms and thighs, near the joint, x OCCLUSION.inner
  close(limbOcclusionAt(BONE.thighHit, 0.02, 1), OCCLUSION.inner, 1e-9, 'inner thigh at the hip');
  close(limbOcclusionAt(BONE.thighOff, 0.02, -1), OCCLUSION.inner, 1e-9, 'the other thigh (its inside is -x)');
  close(limbOcclusionAt(BONE.upperArmHit, 0.05, 1), OCCLUSION.inner, 1e-9, 'inner upper arm');
  assert.equal(limbOcclusionAt(BONE.thighHit, 0.02, -1), 1, 'outer face');
  assert.equal(limbOcclusionAt(BONE.thighHit, 0.45, 1), 1, 'down by the knee');
  assert.equal(limbOcclusionAt(BONE.forearmHit, 0.05, 1), 1, 'forearm');
  assert.equal(limbOcclusionAt(BONE.chest, 0.05, 1), 1, 'torso');
});

// --- 5. the forearm -------------------------------------------------------------

test('hands: a forearm fading out toward the elbow (vertex alpha, blended), front faces only, < 4.5k triangles', () => {
  for (const pose of ['grip', 'open']) {
    const m = createHandMesh('left', { pose }).userData.mesh;
    const g = m.geometry;
    assert.equal(g.getAttribute('color').itemSize, 4);
    assert.ok(g.index.count / 3 < 4500);
    assert.equal(m.material.side, THREE.FrontSide);
    const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.physical.vertexShader, fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    m.material.onBeforeCompile(sh);
    // (polish pass 2 review: blended, a real fade: the screen dither read as a stipple at arm's length)
    assert.equal(m.material.transparent, true);
    assert.equal(m.material.depthWrite, true, 'the hand itself still writes depth');
    assert.ok(m.renderOrder > 11 && m.renderOrder < 898, 'after the blended things of the scene, before the interface');
    assert.ok(sh.fragmentShader.includes('float a = clamp(vColor.a') && !/tvrDither|tvrNoise/.test(sh.fragmentShader));
    const c = g.getAttribute('color');
    let zero = 0;
    let part = 0;
    for (let i = 0; i < c.count; i++) {
      const al = c.getW(i);
      if (al === 0) zero++;
      else if (al < 1) part++;
    }
    assert.equal(zero, FOREARM.cols, 'the elbow end fully faded');
    assert.equal(part, 4 * FOREARM.cols, 'four rings fading');
    // (graphics audit: a notched tube) the cut runs straight across for the eye: its place is one of the arm's uniforms
    assert.ok(sh.vertexShader.includes('sooner') && sh.vertexShader.includes('handM[0].w, handM[1].w, handM[2].w'));
    // (final pass: solid well past the band - looking down the arm all one
    // saw was a flat disc of skin inside it - and only then fading; nothing closes the
    // arm nearer than the start of the fade, and that end shows only end on)
    const sk = g.getAttribute('handSkin');
    const pos = g.getAttribute('position');
    let ends = 0;
    let hem = 9; // (the arm starts 1 cm inside the band; + y: toward the elbow)
    for (let i = 0; i < c.count; i++) if (sk.getX(i) === 16) hem = Math.min(hem, pos.getY(i) + 0.01);
    for (let i = 0; i < c.count; i++) {
      if (sk.getX(i) !== 16) continue;
      const past = pos.getY(i) - hem;
      if (sk.getZ(i) > 0.5) {
        ends++;
        assert.ok(past > 0.09, `the arm is closed ${(past * 100).toFixed(1)} cm past the band`);
      } else if (past < 0.1) assert.ok(c.getW(i) >= 1, `the arm fades ${(past * 100).toFixed(1)} cm past the band`);
    }
    assert.ok(ends > 0 && FOREARM.endShows[0] > 0.95, 'the end shows within ~15 deg of the line of sight only');
  }
  assert.ok(FOREARM.length >= 0.09 && FOREARM.length <= 0.15 && FOREARM.fade >= 0.16 && FOREARM.fade <= 0.2);
});

// --- 6. night ---------------------------------------------------------------------

test('night: the run-off darker, the windscreens darker, the banks reflected on hard (a trace on clay, none on grass); Day untouched', () => {
  // (the court paints canvases: its shader is checked in the source; uTod.x is 0 at Day and golden hour)
  const src = fs.readFileSync('src/world/court.js', 'utf8');
  const i = src.indexOf('  if (uTod.x > 0.0) {'); // (the vertex shader's: perf pass 7)
  assert.ok(i > 0, 'behind the night switch');
  assert.ok(src.indexOf('NIGHT.runOff.toFixed(3)', i) > i && src.indexOf('bankAlongX(p, V', i) > i);
  assert.ok(/uniforms\.uNightSpec\.value = look\.nightSpec;/.test(src), 'per surface');
  assert.ok(/'tennis-ground-v13' : 'tennis-ground-v13-light'/.test(src), 'two programs (perf pass 3), new keys (perf pass 5)');
  assert.equal(SURFACE_LOOK.grass.nightSpec, 0);
  assert.ok(SURFACE_LOOK.clay.nightSpec < SURFACE_LOOK.hard.nightSpec * 0.25);
  assert.ok(NIGHT.runOff >= 0.4 && NIGHT.runOff <= 0.75 && NIGHT.windscreen >= 0.75 && NIGHT.windscreen < 1);
  // the windscreens: their surface colour, x NIGHT.windscreen only at night (world.js setSurface)
  assert.ok(/stadium\.windscreens\.material\.color\.set\(look\.windscreen\);\n\s*if \(session\.venue\.night\) stadium\.windscreens\.material\.color\.multiplyScalar\(NIGHT\.windscreen\)/.test(fs.readFileSync('src/world/world.js', 'utf8')));
  assert.equal(SESSIONS.day.venue.night, 0);
  assert.equal(SESSIONS.golden.venue.night, 0);
});

// --- 7, 8. the serve's trophy, the run's arms, the forehand's knees ---------------

test('serve: the trophy has the elbow near shoulder height and the upper arm out about 90 deg from the trunk', () => {
  const body = new PlayerBody({ handed: 'right' });
  const pose = { side: 'far', handed: 'right', position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'ready', stroke: null, splitStep: null, ballInHand: false };
  const DT = 1 / 120;
  for (let i = 0; i < 72; i++) body.update(DT, pose);
  pose.action = 'serve';
  pose.ballInHand = true;
  for (let i = 0; i < 120; i++) body.update(DT, pose);
  const C = new THREE.Vector3(-0.18, 2.72, 0.42);
  const s = { type: 'serve', contactPoint: C, t: -2, swingDir: new THREE.Vector3(0.12, -0.12, 1).normalize(), topspin: 0.2, power: 0.75 };
  pose.stroke = s;
  const S = body.solver;
  const seen = [];
  for (let t = -2; t <= -0.3; t += DT) {
    s.t = t;
    body.update(DT, pose);
    if (Math.abs(t + 0.5) < DT / 2 || Math.abs(t + 0.42) < DT / 2) {
      const sh = S.pos[BONE.upperArmHit];
      const el = S.pos[BONE.forearmHit];
      const down = new THREE.Vector3().subVectors(S.pos[BONE.pelvis], S.pos[BONE.chest]).normalize();
      const abd = (new THREE.Vector3().subVectors(el, sh).angleTo(down) * 180) / Math.PI;
      seen.push(abd);
      assert.ok(Math.abs(el.y - sh.y) < 0.14, `t=${t.toFixed(2)}: elbow ${(el.y - sh.y).toFixed(2)} m from shoulder height`);
      assert.ok(abd > 75 && abd < 118, `t=${t.toFixed(2)}: upper arm ${abd.toFixed(0)} deg from the trunk (it was ~130: straight up)`);
    }
  }
  assert.equal(seen.length, 2);
});

test('run: the off hand lets go of the throat, the arms swing wider, the trunk leans in with the speed', () => {
  assert.ok(RUN_ARMS.swing >= 1.5 && RUN_ARMS.release[1] <= 0.65);
  assert.ok(RUN_LEAN > (6 * Math.PI) / 180 && RUN_LEAN < (10 * Math.PI) / 180);
  const body = new PlayerBody({ handed: 'right' });
  const pose = { side: 'far', handed: 'right', position: new THREE.Vector3(), velocity: new THREE.Vector3(), yaw: 0, lookAt: new THREE.Vector3(0, 1, 12), action: 'move', stroke: null, splitStep: null, ballInHand: false };
  const DT = 1 / 90;
  for (let i = 0; i < 40; i++) body.update(DT, pose);
  pose.velocity.set(0, 0, 4.4);
  let off = 1;
  for (let i = 0; i < 90; i++) {
    pose.position.addScaledVector(pose.velocity, DT);
    body.update(DT, pose);
    if (i > 45) off = Math.min(off, body.out.offOnRacket);
  }
  assert.ok(off < 0.05, `at a full run the off hand is free (${off.toFixed(2)})`);
});

// --- 9. the far racket's strings ----------------------------------------------------

// (closing pass) the grid is analytic (no texture: the old one's mips went solid from 5 m) and the
// see-through fill takes over below ~64 px (the head at ~10 m on a Quest 3)
test('far racket strings: an analytic grid, blended by its cover (no screen dither), a see-through fill when the head is under ~64 px', () => {
  const body = new PlayerBody({ handed: 'right' });
  let mat = null;
  body.group.traverse((o) => {
    if (o.isMesh && o.name === 'racketParts') mat = o.material;
  });
  assert.ok(mat, 'the built-in racket');
  assert.equal(mat.alphaTest, 0, 'no alpha test (it sparkled at 24 m)');
  const sh = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  mat.onBeforeCompile(sh);
  assert.ok(sh.fragmentShader.includes(`mix( ${FAR_STRINGS.fill.toFixed(2)}`));
  // (polish pass 3: cut through an ordered dither it was a checkerboard at 12-24 m)
  assert.ok(!/tvrDither\(|discard;/.test(sh.fragmentShader.replace(/#include[^\n]*/g, '')));
  assert.ok(sh.fragmentShader.includes('diffuseColor.a = strA;'));
  assert.ok(mat.transparent && mat.depthWrite, 'blended in one pass; the frame (alpha 1) still hides what is behind it');
  assert.ok(FAR_STRINGS.px[0] >= 24 && FAR_STRINGS.px[1] >= 48 && FAR_STRINGS.px[1] <= 80);
  // (last character pass, asked for: 0.30 read as frosted glass at 5-12 m)
  assert.ok(FAR_STRINGS.fill >= 0.15 && FAR_STRINGS.fill <= 0.18, 'see-through, never solid');
  assert.ok(!mat.map, 'no string texture');
  // the grid's average coverage (what the box filter tends to far away) is under the fill: never a solid bed
  const w = FAR_STRINGS.width;
  assert.ok(1 - (1 - w) * (1 - w) < FAR_STRINGS.fill);
});

// --- 10. the trophy and the confetti ---------------------------------------------

// (closing pass: a turned cup with ear handles, a plinth with an engraved plate, a draped table and a
// contact shadow: <= TROPHY_TRIS, and with the confetti <= 6k, still two draws and one program)
test('ceremony: the cup (<= TROPHY_TRIS triangles) and the confetti share one program, hidden until shown, gone after', () => {
  const c = new Ceremony();
  assert.equal(c.trophy.material, c.confetti.material, 'one material, one program');
  assert.ok(c.trophy.geometry.index.count / 3 <= TROPHY_TRIS, `${c.trophy.geometry.index.count / 3} triangles`);
  assert.ok(c.trophy.geometry.index.count / 3 + c.confetti.geometry.index.count / 3 <= 6000, 'both <= 6k');
  assert.equal(c.confetti.geometry.index.count / 6, CEREMONY_LOOK.pieces);
  assert.equal(c.trophy.visible || c.confetti.visible, false, 'nothing drawn outside the ceremony');
  c.show(new THREE.Vector3(1, 1.7, 12), 0, -1, null);
  assert.ok(c.trophy.visible && c.confetti.visible);
  // (round 9: out of reach, to your off-hand side: test/round9Polish.test.js)
  close(Math.hypot(c.trophy.position.x - 1, c.trophy.position.z - 12), CEREMONY_LOOK.table.dist, 1e-9, 'its distance');
  assert.ok(c.trophy.position.x < 1 && c.trophy.position.z < 12, 'ahead, to a right-hander\'s left');
  // every piece starts within the fall and lands within the ceremony
  const p = c.confetti.geometry.getAttribute('aPiece');
  const y = c.confetti.geometry.getAttribute('position');
  for (let i = 0; i < p.count; i += 4) {
    assert.ok(p.getZ(i) + y.getY(i) / CEREMONY_LOOK.fall <= CEREMONY_LOOK.seconds, 'lands before the end');
  }
  c.hide();
  assert.equal(c.trophy.visible || c.confetti.visible, false);
  assert.ok(createTrophy().geometry.getAttribute('aPiece').getW(0) < 0, 'the cup is marked static');
});

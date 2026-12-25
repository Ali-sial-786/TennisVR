// Graphics round 3, checked without a GPU: the crowd's sloped-shoulder
// figure within its per-tier triangle budget, the variety each person gets
// (build, traits, shirt patterns, props) and where props may appear (never
// in the dark rows behind the baselines), the big-point stand-up, the
// shader patches landing in three's real chunks, the props' gloss classes,
// and no new shader program anywhere in the venue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { MeshBuilder, GLOSS } from '../src/world/builder.js';
import { createCrowd, CROWD_TRIS, TRAIT, PATTERN, STAND_LEVEL, WINNER_LEVEL, NEAR_TRIS, NEAR_ROWS, NEAR_DIST, BEHIND_ROWS, NEAR_PART, POSE, playDist } from '../src/world/crowd.js';
import { createStadium, createVenueMaterial, screenLogos, LOGO_TINT } from '../src/world/stadium.js';
import { addUmpireChair, addBench } from '../src/world/furniture.js';
import { addNetHardware } from '../src/world/net.js';
import { BENCHES, STANDS, inSightBlock } from '../src/world/layout.js';

installFakeDom();

const seats = [];
createStadium({ quality: 'high', atlas: null }).build(new MeshBuilder(), seats);
const hi = createCrowd(seats, { quality: 'high' });
const lo = createCrowd(seats, { quality: 'low' });
// (perf pass 6) the crowd is drawn by zone: the far figure's mesh (the sides), and everyone's attribute
const zone = (c, name) => c.meshes.find((m) => m.name === name);
const far = (c) => zone(c, 'crowd-sides') || c.far[0];
const attr = (c, name) => far(c).geometry.attributes[name];
const people = (list) => list.reduce((n, m) => n + m.count, 0);
// several zones' people as one mesh would hold them
function everyone(c, list) {
  const at = [];
  for (const m of list) for (let i = 0; i < m.count; i++) at.push([m, i]);
  const attributes = { cInfo: list[0].geometry.attributes.cInfo };
  for (const name of ['iVar', 'iPose']) {
    const out = new Float32Array(at.length * 4);
    at.forEach(([m, i], k) => out.set(m.geometry.attributes[name].array.subarray(i * 4, i * 4 + 4), k * 4));
    attributes[name] = new THREE.InstancedBufferAttribute(out, 4);
  }
  return { count: at.length, geometry: { attributes }, getMatrixAt: (k, m4) => at[k][0].getMatrixAt(at[k][1], m4) };
}
const tri = (m) => m.geometry.attributes.position.count / 3;
const drawn = (c, list = c.meshes) => list.filter((m) => m.visible).reduce((n, m) => n + m.count * tri(m), 0);

test('crowd: 100 / 32 triangles a person (blind audit 11: arms in two bones on everyone), the Performance tier with its front rows about half', () => {
  const tris = (c) => c.far.reduce((n, m) => n + m.count * tri(m), 0);
  assert.equal(attr(hi, 'position').count / 3, CROWD_TRIS.full);
  assert.equal(attr(lo, 'position').count / 3, CROWD_TRIS.end);
  assert.equal(hi.count, 974); // (second audit: END_FILL moves people from behind you to the far end; one fewer in all)
  // (closing pass) the near rows are their own mesh of the round figure: the far mesh has the rest
  assert.equal(people(hi.far) + people(hi.near), hi.count);
  assert.deepEqual([lo.near.length, lo.meshes.length], [0, 2], 'the Performance tier: no near figures, the front rows as the full one');
  assert.equal(people(lo.far), lo.count);
  assert.ok(CROWD_TRIS.full <= 100, `${CROWD_TRIS.full}`);
  assert.ok(tris(lo) - lo.count * 28 <= 22000, `low +${tris(lo) - lo.count * 28}`);
  assert.ok(tris(lo) < drawn(hi) * 0.5, `low ${tris(lo)} vs high ${tris(hi)}`);
  assert.ok([...hi.meshes, ...lo.meshes].every((m) => m.isInstancedMesh));
});

test('crowd (polish pass 2): the people within NEAR_DIST of where you play draw the rigged figure, the same material; the crowd within +25k triangles of the closing pass', () => {
  assert.ok(hi.near.length && hi.meshes.every((m) => m.material === far(hi).material), 'one material, one program');
  for (const m of hi.near) assert.equal(tri(m), NEAR_TRIS);
  const n = everyone(hi, hi.near);
  assert.ok(NEAR_TRIS >= 450 && NEAR_TRIS <= 620, `${NEAR_TRIS}`);
  // the closing pass drew 242 people x 284 triangles + the rest at 64
  const closing = 242 * 284 + (hi.count - 242) * 64;
  const drawn = (re) => [...hi.far, ...hi.near].filter((m) => re.test(m.name)).reduce((k, m) => k + m.count * tri(m), 0);
  const now = drawn(/./);
  assert.ok(now - closing <= 25000, `+${now - closing} triangles`);
  // (ninth audit) the rows behind you round as well, drawn only when you turn: the sides pay nothing for them
  assert.ok(drawn(/near-sides/) <= 56 * 588, `${drawn(/near-sides/)} at the sides`);
  assert.ok(drawn(/behind/) <= 186 * 76 + 14 * 588 + 25000, `${drawn(/behind/)} behind you`);
  assert.ok(n.count > 65 && n.count < 200, `${n.count} people near you`);
  // the same parts (offset by NEAR_PART) and body groups as the full figure, plus its own geometry:
  // (no 8, the shins, since blind audit 11: a row in front of you hides them) 9 bare arms, 10 sunglasses, 11 a cup, 12 a jacket's collar; arms in two segments
  const info = n.geometry.attributes.cInfo;
  const parts = new Set();
  const segs = new Set();
  for (let i = 0; i < info.count; i++) {
    parts.add(info.getX(i) - NEAR_PART);
    if (Math.abs(info.getY(i)) > 0.5) segs.add(Math.abs(info.getY(i)));
  }
  for (const p of [0, 1, 3, 4, 5, 6, 7, 9, 10, 11, 12]) assert.ok(parts.has(p), `part ${p}`);
  assert.deepEqual([...segs].sort().map((v) => +v.toFixed(1)), [0.7, 1, 1.5, 2], 'shoulder, upper arm, elbow, forearm');
  // their seats: near where you play (the far end's first rows keep the light figure)
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const byPos = new Map(seats.map((s) => [`${s.x.toFixed(3)},${s.z.toFixed(3)}`, s]));
  for (let i = 0; i < n.count; i++) {
    n.getMatrixAt(i, m);
    pos.setFromMatrixPosition(m);
    const s = byPos.get(`${pos.x.toFixed(3)},${pos.z.toFixed(3)}`);
    assert.ok((s.row < NEAR_ROWS && playDist(s.x, s.y + 1, s.z) < NEAR_DIST && s.z > -12) || (!s.long && s.z > 17 && s.row < BEHIND_ROWS));
  }
  // poses and props up close: some hands to the chin, some drinks, some jackets
  const pose = n.geometry.attributes.iPose;
  const v = n.geometry.attributes.iVar;
  const count = (f) => {
    let k = 0;
    for (let i = 0; i < n.count; i++) if (f(i)) k++;
    return k;
  };
  assert.ok(count((i) => pose.getZ(i) === POSE.chin) >= 3, 'hands to the chin');
  assert.ok(count((i) => pose.getZ(i) === POSE.drink) >= 3, 'drinks');
  assert.ok(count((i) => v.getZ(i) & TRAIT.jacket) >= 5, 'jackets');
  assert.ok(count((i) => v.getZ(i) & TRAIT.sunglasses) >= 2, 'sunglasses (geometry up close)');
});

test('crowd (polish pass 2): the near figure is posed by two-bone IK, looks up and down at the play, and hushes in a rally', () => {
  const cs = patched(far(hi).material);
  for (const k of ['nearArmIK(', 'nearWristTarget(', 'crowdHeadPitch()', 'uHush', 'crIK']) assert.ok(cs.vertexShader.includes(k), k);
  assert.ok(cs.fragmentShader.includes('vFace > 5.5'), 'the soft face');
  assert.ok(cs.uniforms.uHush && cs.uniforms.uShadeLift);
  // the hair shell rides the head (body group 2), its lowest ring carries the long-hair weight
  const info = hi.near[0].geometry.attributes.cInfo;
  let shell = 0;
  let weighted = 0;
  let fall = 0;
  for (let i = 0; i < info.count; i++) {
    if (info.getX(i) !== NEAR_PART + 6) continue;
    shell++;
    assert.ok(info.getZ(i) >= 2 && info.getZ(i) < 3);
    assert.ok(Math.abs(info.getY(i)) < 0.5, 'a weight, never an arm');
    if (info.getY(i) > 0.01) weighted++;
    if (info.getY(i) < 0) {
      fall++; // (the ring that falls to the neck or the shoulders: told from the crown in the shader)
      assert.ok(info.getY(i) < -0.05, `${info.getY(i)}`);
    }
  }
  assert.ok(shell > 200 && shell < 300 && weighted > 20 && fall > 20, `${shell} shell vertices, ${weighted} weighted, ${fall} falling`);
  assert.ok(cs.vertexShader.includes('else if (cInfo.y < -0.05)'), 'only that ring moves to the neck (the crown would grow a spike)');
  // the hush follows the ball: still while the look target moves fast, relaxed between points
  const c = createCrowd(seats, { quality: 'high' });
  c.hush(1);
  assert.equal(c.uniforms.uHush.value, 1);
});

test('crowd: the torso is a sloped-shoulder prism wound outward, the shoulders below the neck', () => {
  const p = attr(hi, 'position');
  const n = attr(hi, 'normal');
  const info = attr(hi, 'cInfo');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let torso = 0;
  let topW = 0;
  let neckW = Infinity;
  for (let i = 0; i < p.count; i += 3) {
    // torso: shirt part (0), no arm, body group 1
    if (info.getX(i) !== 0 || info.getY(i) !== 0 || Math.floor(info.getZ(i)) !== 1) continue; // (its fraction: the baked shade)
    torso++;
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    const fn = b.clone().sub(a).cross(c.clone().sub(a));
    const vn = new THREE.Vector3();
    for (let k = 0; k < 3; k++) vn.add(new THREE.Vector3().fromBufferAttribute(n, i + k));
    assert.ok(fn.dot(vn) > 0, `torso triangle ${i / 3} faces inward`);
    for (const v of [a, b, c]) {
      if (v.y > 0.98) neckW = Math.min(neckW, Math.abs(v.x) || Infinity);
      if (v.y > 0.8 && v.y < 0.95) topW = Math.max(topW, Math.abs(v.x));
    }
  }
  assert.equal(torso, 12, 'front 4, sides 4, shoulder slopes 4 (no neck plateau: every seat is above your eye)');
  assert.ok(neckW < topW * 0.5, `neck base ${neckW} against shoulders ${topW}`);
});

test('crowd: everyone different (build, head, traits, patterns), props never in the dark rows', () => {
  const E = everyone(hi, [...hi.far, ...hi.near]);
  const v = E.geometry.attributes.iVar;
  const pose = E.geometry.attributes.iPose;
  const builds = new Set();
  const heads = new Set();
  const patterns = new Map();
  const traitCount = {};
  for (const k of Object.keys(TRAIT)) traitCount[k] = 0;
  for (let i = 0; i < hi.count; i++) {
    builds.add(v.getX(i).toFixed(3));
    heads.add(v.getY(i).toFixed(3));
    patterns.set(v.getW(i), (patterns.get(v.getW(i)) || 0) + 1);
    const t = v.getZ(i);
    for (const [k, bit] of Object.entries(TRAIT)) if (t & bit) traitCount[k]++;
    const flags = pose.getW(i);
    if (t & TRAIT.phone) assert.equal(flags & 1, 0, 'a phone in a hand, never under a hat (the brim is the phone)');
    if (t & TRAIT.flag) assert.equal(flags & 2, 0, 'a flag only on someone without long hair (it is that quad)');
    if (t & TRAIT.wideBrim) assert.equal(flags & 1, 1, 'a sun hat is a hat');
  }
  assert.ok(builds.size > 200 && heads.size > 100, `${builds.size} builds, ${heads.size} head sizes`);
  for (const p of Object.values(PATTERN)) assert.ok(patterns.get(p) > 10, `pattern ${p}: ${patterns.get(p) || 0}`);
  assert.ok(patterns.get(PATTERN.plain) > hi.count * 0.25 && [...patterns].every(([p, k]) => p === PATTERN.plain || k < patterns.get(PATTERN.plain)), 'plain shirts stay the commonest');
  const share = (k) => traitCount[k] / hi.count;
  assert.ok(share('stands') > 0.3 && share('stands') < 0.6, `standers ${share('stands')}`);
  assert.ok(share('claps') > 0.4 && share('claps') < 0.7, `clappers ${share('claps')}`);
  assert.ok(traitCount.phone >= 10 && share('phone') < 0.05, `phones ${traitCount.phone}`);
  assert.ok(traitCount.flag >= 5 && share('flag') < 0.04, `flags ${traitCount.flag}`);
  assert.ok(share('sunglasses') > 0.03 && share('sunglasses') < 0.08, `sunglasses ${share('sunglasses')}`);
  assert.ok(traitCount.wideBrim > 10, `sun hats ${traitCount.wideBrim}`);
  // the people behind the baselines (the ball's backdrop): no props, no
  // patterns but a plain or open shirt. Their seats come first in instance
  // order (seats, then extras); match them by position.
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const byPos = new Map(seats.map((s) => [`${s.x.toFixed(3)},${s.z.toFixed(3)}`, s]));
  let dark = 0;
  for (let i = 0; i < hi.count; i++) {
    E.getMatrixAt(i, m);
    pos.setFromMatrixPosition(m);
    const s = byPos.get(`${pos.x.toFixed(3)},${pos.z.toFixed(3)}`);
    if (!s) continue;
    const t = v.getZ(i);
    if (inSightBlock(s.long, s.row, s.side !== 2)) { // (the far end's: behind you the clothes are anyone's)
      dark++;
      assert.equal(t & (TRAIT.phone | TRAIT.flag), 0, 'no phone or flag in the sight-screen rows');
      assert.ok(v.getW(i) === PATTERN.plain || v.getW(i) === PATTERN.open, 'dark rows: plain or open shirts');
    }
    if (t & TRAIT.flag) assert.ok(s.long, 'flags only on the side stands');
  }
  assert.ok(dark > 25, `${dark} people in the dark rows`);
});

test('crowd: a big point brings the standers up and back down; a normal one does not', () => {
  const c = createCrowd(seats, { quality: 'high' });
  const step = (n) => {
    for (let i = 0; i < n; i++) c.update(1 / 72, i / 72);
  };
  c.cheer(0.5);
  step(72);
  assert.equal(c.uniforms.uStand.value, 0, 'applause: everyone stays seated');
  // (sixth audit) a winner: some rise to applaud, a big point brings up more
  c.cheer(WINNER_LEVEL + 0.1);
  step(60);
  assert.equal(c.uniforms.uStand.value, 1);
  const some = c.uniforms.uStandShare.value;
  assert.ok(some > 0.01 && some < 0.08, `${some}`); // (ninth audit: a few)
  step(72 * 5);
  assert.equal(c.uniforms.uStand.value, 0);
  c.cheer(STAND_LEVEL);
  step(60);
  assert.ok(c.uniforms.uStandShare.value > some + 0.04);
  // about one in ten of the crowd: the shader's rule, counted (crowdStand)
  const everyoneNow = [...c.far, ...c.near];
  let up = 0;
  let all = 0;
  for (const m of everyoneNow) {
    const A = m.geometry.attributes;
    for (let i = 0; i < m.count; i++, all++) {
      const f = (A.iAnim.getX(i) * 3.71) % 1;
      if (c.uniforms.uStandShare.value >= f * 0.5 + (A.iVar.getZ(i) & TRAIT.stands ? 0 : 0.5)) up++;
    }
  }
  assert.ok(up / all > 0.07 && up / all < 0.14, `${((100 * up) / all).toFixed(1)} % stand`);
  assert.equal(c.uniforms.uStand.value, 1, 'up within a second');
  step(72 * 4);
  assert.equal(c.uniforms.uStand.value, 0, 'seated again a few seconds later');
  assert.ok(c.uniforms.uCheer.value >= 0);
});

test('crowd: ordinary applause is held 2-3 s, thins out person by person, and settles for the serve', () => {
  const c = createCrowd(seats, { quality: 'high' });
  const u = c.uniforms;
  const at = (s) => {
    for (let i = 0; i < Math.round(72 * s); i++) c.update(1 / 72, i / 72);
  };
  c.cheer(0.25);
  at(0.4);
  assert.equal(u.uClap.value, 1, 'everyone at it within half a second');
  const lv = u.uCheer.value;
  assert.ok(lv >= 0.25);
  at(1.7);
  assert.ok(u.uClap.value === 1 && u.uCheer.value === lv, 'and still, 2.1 s in');
  at(1);
  assert.ok(u.uClap.value > 0.2 && u.uClap.value < 0.9 && u.uCheer.value === lv, `thinning out: ${u.uClap.value.toFixed(2)} of them left, as loud`);
  at(1.5);
  assert.ok(u.uClap.value === 0 && u.uCheer.value === 0);
  c.cheer(0.5);
  at(1);
  c.cheer(0);
  at(1.1);
  assert.equal(u.uClap.value, 0, 'the serve: quiet within a second');
  const cs = patched(far(hi).material).vertexShader;
  assert.ok(cs.includes('smoothstep(th, th + 0.34, uClap)') && cs.includes('crowdShift()'));
});

// Run a material's onBeforeCompile on three's real Lambert source: every
// patch must find its anchor (a missed .replace() fails silently on a GPU)
function patched(mat) {
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  mat.onBeforeCompile(shader);
  return shader;
}

test('crowd and venue shaders: every patch lands, the gloss lives in the venue program', () => {
  const cs = patched(far(hi).material);
  for (const s of ['crowdStand()', 'clapW', 'filming', 'iVar', 'uStand']) assert.ok(cs.vertexShader.includes(s), `crowd vertex: ${s}`);
  for (const s of ['vPaint', 'facePaint(fp)', 'fract(tp.y * 13.0)']) assert.ok(cs.fragmentShader.includes(s), `crowd fragment: ${s}`);
  assert.ok(!/\$\{/.test(cs.vertexShader + cs.fragmentShader), 'no unexpanded template');
  assert.ok(cs.uniforms.uStand && cs.uniforms.uLook && cs.uniforms.uLookSlow);
  const { material } = createVenueMaterial(null);
  const vs = patched(material);
  assert.ok(vs.vertexShader.includes('vGloss = aMove.x == 0.0'), 'venue vertex: gloss from aMove');
  assert.ok(vs.fragmentShader.includes('directionalLights[0].direction') && vs.fragmentShader.includes('hemisphereLights[0].skyColor'), 'venue fragment: gloss lighting');
  assert.ok(/#if NUM_DIR_LIGHTS > 0 && NUM_HEMI_LIGHTS > 0/.test(vs.fragmentShader), 'compiles without the lights too');
});

test('gloss: metal, paint and plastic props carry their class; flags and heads keep their motion', () => {
  const b = new MeshBuilder();
  addUmpireChair(b);
  addBench(b, BENCHES[0]);
  addNetHardware(b);
  const classes = new Map();
  for (let i = 0; i < b.move.length; i += 4) {
    const [x, y, z, w] = b.move.slice(i, i + 4);
    if (x === 0 && y === 0 && w === 0 && z > 0) classes.set(z, (classes.get(z) || 0) + 1);
  }
  for (const k of ['metal', 'coated', 'plastic', 'vinyl', 'glossy']) assert.ok(classes.get(GLOSS[k]) > 0, `${k} parts`);
  assert.ok(GLOSS.metal >= 1 && GLOSS.chrome >= 1 && GLOSS.plastic < 1 && GLOSS.vinyl < GLOSS.plastic);
  // the whole venue: heads still turn (w < -1.5), flags still sway (w > 0)
  const v = new MeshBuilder();
  const seatsV = [];
  createStadium({ quality: 'high', atlas: null }).build(v, seatsV);
  let heads = 0;
  let sway = 0;
  let gloss = 0;
  for (let i = 0; i < v.move.length; i += 4) {
    const w = v.move[i + 3];
    if (w < -1.5) heads++;
    else if (w > 0) sway++;
    else if (v.move[i + 2] > 0) gloss++;
  }
  assert.ok(heads > 1000 && sway > 50 && gloss > 1000, `heads ${heads}, flags ${sway}, glossy ${gloss}`);
});

test('windscreens: the side panels\' emblems are tone-on-tone; the far wall unchanged', () => {
  assert.ok(LOGO_TINT.panel < 0 && LOGO_TINT.panel > LOGO_TINT.back, 'panel emblems: fainter than the back-wall branding');
  for (const si of [0, 1]) {
    const marks = screenLogos(si).filter((l) => l.emblem);
    assert.equal(marks.length, 2);
    for (const m of marks) {
      assert.equal(m.tint, LOGO_TINT.panel);
      assert.ok(Math.abs(m.y1 - m.y0 - (m.a1 - m.a0)) < 1e-9, 'a square emblem');
    }
  }
  // (polish pass 2) the far wall unchanged; behind you, never a ball's backdrop, the event between two partners
  assert.equal(screenLogos(3).length, 1);
  assert.equal(screenLogos(2).length, 3);
});

test('no new shader program: the venue still makes the same materials, each patched one keyed', () => {
  const dir = path.resolve('src/world');
  const made = {};
  let keyed = 0;
  let patchedMats = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.js')) continue;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const n = (src.match(/new THREE\.[A-Za-z]*Material\(/g) || []).length;
    if (n) made[f] = n;
    patchedMats += (src.match(/\.onBeforeCompile = /g) || []).length;
    keyed += (src.match(/\.customProgramCacheKey = /g) || []).length;
  }
  // marks.js: 1 since round 4 (the marks, the landing ring and the dust are one draw)
  // hawkEye.js: 2 since round 4 (the line-call replay: its scene and its
  // panel; hidden between reviews, both compiled by warmGPU at load)
  // ballMachine.js, drillTargets.js: 1 each since round 6 (the drill's machine,
  // and its targets with their sparks in one draw; hidden outside a drill or
  // Serve practice, compiled by warmGPU at load: presenter.drillObjects)
  // glow.js: 1 since round 7 (the floodlights' glow at night: one instanced
  // draw, hidden otherwise, compiled by warmGPU at load: world.warmObjects)
  // playerShadow.js: 1 since round 8 (your racket's shadow: a MeshBasicMaterial
  // with a map, the players' blob shadows' program; compiled by warmGPU: presenter.drillObjects)
  // ceremony.js: 1 since round 8 (the trophy and the confetti share it; hidden
  // outside the champion's ceremony, compiled by warmGPU: presenter.drillObjects)
  // impactFx.js: 1 since polish pass 2 (the impact effects: one instanced draw while one is alive,
  // compiled by warmGPU at load: presenter.drillObjects)
  assert.deepEqual(made, { 'ballMachine.js': 1, 'ballView.js': 3, 'ceremony.js': 1, 'court.js': 1, 'crowd.js': 1, 'drillTargets.js': 1, 'glow.js': 1, 'hawkEye.js': 2, 'impactFx.js': 1, 'marks.js': 1, 'net.js': 1, 'playerShadow.js': 1, 'sky.js': 1, 'stadium.js': 2 });
  assert.equal(patchedMats, keyed, 'every onBeforeCompile material has its own program key');
});

test('crowd (ninth audit): no knee over the seat back in front, a round crown on the far figure too', () => {
  const top = STANDS.riser; // the cushion of the row in front is a riser lower, its back's top about 0.4 m over that
  for (const m of [far(hi), hi.near[0]]) {
    const p = m.geometry.attributes.position;
    const info = m.geometry.attributes.cInfo;
    let crown = 0;
    let most = 0;
    for (let i = 0; i < p.count; i++) {
      const part = info.getX(i) % NEAR_PART;
      if (part === 3 && p.getZ(i) > 0.2) assert.ok(p.getY(i) < top + 0.03, `a knee at ${p.getY(i).toFixed(3)}`);
      if (m === far(hi) && part === 7) most = Math.max(most, p.getY(i));
    }
    if (m === far(hi)) {
      for (let i = 0; i < p.count; i++) if (info.getX(i) === 7 && p.getY(i) > most - 0.002) crown = Math.max(crown, Math.abs(p.getX(i)));
      assert.ok(crown < 0.02, 'the head ends in a crown, not in an edge');
    }
  }
});

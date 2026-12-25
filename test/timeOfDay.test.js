// Round 7: the time of day (src/world/timeOfDay.js). The three sessions'
// values (every session sets every value, Day is exactly the constants it
// replaced), the shaders' patches (the session code sits behind todOn(), so
// Day runs what it ran), the night glow and the players' shadows, the ball's
// session values, and the setting (validation, storage, ?time=, the menu row).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { installFakeDom } from './helpers/fakeDom.js';
import { SESSIONS, TIMES, DEFAULT_TIME, normalizeTime, session, planeLit, TOD_GLSL, NIGHT_STANDS } from '../src/world/timeOfDay.js';
import { LIGHT } from '../src/world/grade.js';
import { SUN_DIR, WALL } from '../src/world/layout.js';
import { createSky } from '../src/world/sky.js';
import { createVenueMaterial, floodlights } from '../src/world/stadium.js';
import { createCrowd } from '../src/world/crowd.js';
import { createGlow } from '../src/world/glow.js';
import { crossShadowTexture, castPlayerShadow, restorePlayerShadow, CROSS_REACH } from '../src/world/playerShadow.js';
import { BallView, SHADOW_DIR, SHADOW_PER_M, SHADOW_STRETCH } from '../src/world/ballView.js';
import { DEFAULT_SETTINGS, SETTING_OPTIONS, validateSetting, validateSettings, queryOverrides, loadSettings, saveSettings, formatSetting, cycleSetting, STORAGE_KEY } from '../src/ui/settings.js';
import { PauseMenu } from '../src/ui/pauseMenu.js';

installFakeDom();

// the key paths of a nested plain object (arrays and numbers are leaves)
const shape = (o, pre = '') =>
  Object.keys(o)
    .sort()
    .flatMap((k) => (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? shape(o[k], `${pre}${k}.`) : [`${pre}${k}:${Array.isArray(o[k]) ? `array${o[k].length}` : typeof o[k]}`]));

test('time of day: three sessions, each sets every value, nothing undefined', () => {
  assert.deepEqual(TIMES, ['day', 'golden', 'night']);
  assert.equal(DEFAULT_TIME, 'day');
  const ref = shape(SESSIONS.day);
  for (const t of TIMES) {
    assert.deepEqual(shape(SESSIONS[t]), ref, `${t}: the same values as Day`);
    const flat = JSON.stringify(SESSIONS[t]);
    assert.ok(!flat.includes('null'), `${t}: no value left unset`);
    assert.ok(Object.isFrozen(SESSIONS[t]) && Object.isFrozen(SESSIONS[t].light) && Object.isFrozen(SESSIONS[t].shadow), `${t}: frozen`);
    const d = SESSIONS[t].light.sunDir;
    assert.ok(Math.abs(Math.hypot(...d) - 1) < 1e-9 && d[1] > 0.3, `${t}: a unit light direction from above`);
  }
  assert.equal(normalizeTime('night'), 'night');
  for (const bad of ['dusk', '', null, undefined, 3]) assert.equal(normalizeTime(bad), 'day');
  assert.equal(session('nope'), SESSIONS.day);
});

test('time of day: Day is exactly the constants it replaced', () => {
  const D = SESSIONS.day;
  // the lights (grade.js LIGHT, world.js)
  assert.equal(D.light.sky, LIGHT.sky);
  assert.equal(D.light.skyIntensity, LIGHT.skyIntensity);
  assert.equal(D.light.sun, LIGHT.sun);
  assert.equal(D.light.sunIntensity, LIGHT.sunIntensity);
  assert.equal(D.light.ground, 1);
  assert.deepEqual([...D.light.sunDir], [SUN_DIR.x, SUN_DIR.y, SUN_DIR.z]);
  // the sky's uniforms as createSky makes them
  const sky = createSky({ quality: 'high', sunDir: SUN_DIR });
  const u = sky.uniforms;
  const hex = (c) => c.getHex();
  assert.equal(hex(u.uZenith.value), D.sky.zenith);
  assert.equal(hex(u.uHorizon.value), D.sky.horizon);
  assert.equal(hex(u.uGround.value), D.sky.ground);
  assert.equal(hex(u.uSunColor.value), D.sky.sunColor);
  assert.equal(u.uCloudCover.value, D.sky.cloudCover);
  assert.deepEqual(u.uCloudShade.value.toArray(), [...D.sky.cloudShade]);
  assert.deepEqual(u.uCloudLit.value.toArray(), [...D.sky.cloudLit]);
  assert.equal(u.uCloudSun.value, D.sky.cloudSun);
  assert.equal(u.uSunDisc.value, D.sky.sunDisc);
  assert.equal(hex(u.uDome.value), D.sky.dome);
  assert.equal(u.uStars.value, D.sky.stars);
  // and setting Day again writes the same numbers
  const before = JSON.stringify(Object.fromEntries(Object.entries(u).filter(([k]) => k !== 'uClouds').map(([k, v]) => [k, v.value])));
  sky.setSession(D.sky, D.light.sunDir);
  assert.equal(JSON.stringify(Object.fromEntries(Object.entries(u).filter(([k]) => k !== 'uClouds').map(([k, v]) => [k, v.value]))), before);
  // the venue (haze) and the session uniforms at rest
  const { uniforms: vu } = createVenueMaterial(null);
  assert.equal(vu.uHaze.value.getHex(), D.venue.haze);
  assert.deepEqual(vu.uHazeRange.value.toArray(), [...D.venue.hazeRange]);
  assert.deepEqual(vu.uTod.value.toArray(), [D.venue.night, D.venue.plane, D.venue.bounce, D.venue.lamp]);
  assert.equal(vu.uTodLed.value, D.venue.led);
  assert.deepEqual(vu.uTodPlane.value.toArray(), [...D.plane]);
  // the ball's shadow and glow (ballView.js constants)
  assert.deepEqual([...D.shadow.dir], [SHADOW_DIR.x, SHADOW_DIR.z]);
  assert.equal(D.shadow.perM, SHADOW_PER_M);
  assert.equal(D.shadow.stretch, SHADOW_STRETCH);
  assert.equal(D.shadow.opacity, 1);
  assert.equal(D.shadow.cross, false);
  assert.equal(D.ball.emissive, 0.32);
  assert.deepEqual([...D.ball.cue], [0.28, 1, 0.55]);
  assert.equal(D.boards, 1);
  assert.equal(D.glow, 0);
  assert.equal(D.sheen, 1);
});

test('time of day: the shaders carry the session code behind todOn(), Day untouched', () => {
  const patch = (mat) => {
    const s = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    mat.onBeforeCompile(s);
    return s;
  };
  const { material } = createVenueMaterial(null);
  const v = patch(material);
  assert.ok(v.vertexShader.includes('vec2(uTod.x > 0.0 ? 1.0 : vSun, 0.0)') && v.fragmentShader.includes('float sunF = clamp(vLit.x, vLit.y, 1.0);'), 'venue: the baked sun unless a session is on');
  assert.ok(v.fragmentShader.includes('spec * sunF *'), 'venue: the gloss follows the same light');
  assert.ok(v.vertexShader.includes('vEmit = e * gain + sign * uTodLed;') && v.fragmentShader.includes('if (uTod.x > 0.0) {'), 'venue: emission and signage from the corners, the night behind its switch');
  assert.ok(v.vertexShader.includes('vTodP = (modelMatrix'), 'venue: the world position for the session');
  assert.ok(v.uniforms.uTod && v.uniforms.uTodPlane && v.uniforms.uTodLed);
  const crowd = createCrowd([{ x: 0, y: 3, z: -19, yaw: 0, row: 1, centre: 1, long: false, side: 3, section: 1, along: 0, sun: 0.6, ao: 0.8 }], { quality: 'high' });
  const c = patch(crowd.meshes[0].material);
  assert.match(c.vertexShader, /crDirect = iAnim\.z;\s*vec3 crFill = vec3\(iAnim\.w\);\s*if \(todOn\(\)\)/, 'crowd: the baked light unless a session is on');
  for (const s of [v, c]) assert.ok(!/\$\{/.test(s.vertexShader + s.fragmentShader), 'no unexpanded template');
  // the shared chunk: declared once per shader, the wall distance from layout.js
  assert.ok(TOD_GLSL.includes(WALL.x.toFixed(3)) && TOD_GLSL.includes(WALL.z.toFixed(3)));
  assert.equal((TOD_GLSL.match(/uniform vec4 uTod;/g) || []).length, 1);
});

test('time of day: golden hour shade is one half-space that crosses the court', () => {
  const P = SESSIONS.golden.plane;
  // the far court and the near-left corner in the sun, your baseline centre and the near-right in shade
  assert.equal(planeLit(0, 0, -11.9, P), 1);
  assert.equal(planeLit(-7, 0, 11.9, P), 1);
  assert.equal(planeLit(0, 0, 11.9, P), 0);
  assert.equal(planeLit(4, 0, 6, P), 0);
  // the far and left stands in the sun all the way up, the near stand's top rows above the shade
  assert.equal(planeLit(-12, 3, 0, P), 1);
  assert.equal(planeLit(0, 4, -21, P), 1);
  assert.equal(planeLit(2, 3, 19.5, P), 0);
  assert.equal(planeLit(0, 7.5, 24, P), 1);
  // its light comes from the day sun's side, lower
  const g = SESSIONS.golden.light.sunDir;
  assert.ok(g[1] < SUN_DIR.y * 0.6 && g[0] > 0 && g[2] > 0);
  assert.ok(Math.abs(Math.atan2(g[2], g[0]) - Math.atan2(SUN_DIR.z, SUN_DIR.x)) < 1e-9);
  assert.ok(SESSIONS.golden.shadow.perM > 2 * SESSIONS.day.shadow.perM, 'long shadows');
});

test('time of day: night is darker around a lit court, with a dark but not black sky', () => {
  const N = SESSIONS.night;
  const lin = (hex) => new THREE.Color(hex);
  const Y = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  assert.ok(Y(lin(N.sky.zenith)) >= 0.02, `the night zenith keeps ${(Y(lin(N.sky.zenith)) * 100).toFixed(1)} % luminance (no black above bright lights)`);
  assert.ok(Y(lin(N.sky.zenith)) < 0.05);
  assert.equal(N.sky.sunColor, 0, 'no sun at night');
  assert.ok(N.sky.stars > 0 && N.glow > 0 && N.venue.night === 1 && N.venue.led > 0);
  assert.ok(N.ball.emissive > SESSIONS.day.ball.emissive && SESSIONS.golden.ball.emissive >= SESSIONS.day.ball.emissive, 'the ball gets a little more of its own light, never less');
  assert.deepEqual([...N.shadow.dir], [0, 0]);
  assert.equal(N.shadow.perM, 0, 'the ball shadow straight down under the floodlights');
  assert.ok(N.shadow.cross);
  assert.ok(N.boards < 1 && N.boards > 0.75, 'the boards a touch dimmer against the dark');
});

test('time of day: night in the stands is a cool fill and a warm pool, the far stand almost without the pool', () => {
  const { fill, lamp } = NIGHT_STANDS;
  assert.ok(fill[2] > fill[1] && fill[1] > fill[0], 'the fill is cool');
  assert.ok(lamp[0] > lamp[1] && lamp[1] > lamp[2], 'the lamps are warm');
  assert.match(TOD_GLSL, /vec3 todAmb\(vec3 p\)/);
  // the seats at the far end, behind a deep ball: a few percent of the pool (the trees over them get more)
  const far = +/pool \* mix\((0\.\d+) \+/.exec(TOD_GLSL)[1];
  assert.ok(far <= 0.06, `the far stand gets ${far} of the pool`);
  // smoothstep with its edges reversed is undefined in GLSL ES
  for (const [, a, b] of TOD_GLSL.matchAll(/smoothstep\((-?[\d.]+), (-?[\d.]+),/g)) assert.ok(+a < +b, `smoothstep(${a}, ${b})`);
});

test('time of day: the floodlight glow is one hidden instanced draw, shown at night', () => {
  const lamps = floodlights();
  assert.ok(lamps.length >= 24);
  for (const l of lamps) assert.ok(l.y > 9 && l.y < 18 && Math.abs(Math.hypot(l.nx, l.nz) - 1) < 1e-9);
  const hi = createGlow({ quality: 'high' });
  const lo = createGlow({ quality: 'low' });
  assert.equal(hi.count, lamps.length);
  assert.ok(lo.count < hi.count && lo.count >= hi.count / 2);
  assert.equal(hi.mesh.visible, false, 'hidden at Day: no draw');
  assert.equal(hi.mesh.geometry.instanceCount, lamps.length);
  assert.ok(hi.mesh.material.blending === THREE.AdditiveBlending && hi.mesh.material.depthWrite === false && hi.mesh.material.transparent);
  hi.set(SESSIONS.night.glow);
  assert.equal(hi.mesh.visible, true);
  hi.set(0);
  assert.equal(hi.mesh.visible, false);
});

test('time of day: the players shadows (golden long, night four faint lobes in the same quad)', () => {
  const tex = crossShadowTexture();
  assert.equal(tex, crossShadowTexture(), 'one texture');
  const N = tex.image.width;
  const a = (u, v) => tex.image.data[(Math.round(((v + 1) / 2) * (N - 1)) * N + Math.round(((u + 1) / 2) * (N - 1))) * 4 + 3] / 255;
  assert.ok(a(0, 0) > 0.6, 'dark under the feet');
  for (const [u, v] of [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) assert.ok(a(u, v) > 0.12 && a(u, v) < 0.45, `a faint lobe at ${u}, ${v}`);
  assert.ok(a(0.5, 0.5) < 0.05 && a(0.95, 0) < 0.06, 'nothing between the lobes or at the edge');
  let max = 0;
  for (let i = 3; i < tex.image.data.length; i += 4) max = Math.max(max, tex.image.data[i]);
  assert.ok(max <= Math.round(0.85 * 255));
  const blob = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const mk = () => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blob, transparent: true, opacity: 0.42 }));
    m.scale.set(0.8, 1, 0.6);
    return m;
  };
  const night = mk();
  castPlayerShadow(night, SESSIONS.night.shadow);
  assert.equal(night.material.map, tex);
  assert.equal(night.scale.x, 2 * (CROSS_REACH + 0.25));
  assert.equal(night.rotation.y, 0);
  restorePlayerShadow(night);
  assert.equal(night.material.map, blob, 'Day gets its round blob back');
  const golden = mk();
  castPlayerShadow(golden, SESSIONS.golden.shadow);
  assert.equal(golden.material.map, blob);
  assert.ok(golden.scale.z > 1.75 * SESSIONS.golden.shadow.perM, 'golden hour: a long shadow');
  assert.ok(golden.position.x < 0 && golden.position.z < 0, 'away from the sun');
});

test('time of day: the ball (Day unchanged to the bit; night shadow under it, a touch more glow)', () => {
  const bv = new BallView(null);
  const p = new THREE.Vector3(1, 1.5, -6);
  bv.update(p, null, 1 / 72, true);
  const day = { pos: bv.shadow.position.clone(), scale: bv.shadow.scale.clone(), op: bv.shadow.material.opacity, rot: bv.shadow.rotation.y };
  bv.setGlow(0.4, 0.3);
  const glow = [bv.material.emissiveIntensity, bv.material.emissive.getHex()];
  // Day through the session path: the same numbers
  bv.setSession(SESSIONS.day);
  bv.update(p, null, 1 / 72, true);
  assert.deepEqual(bv.shadow.position.toArray(), day.pos.toArray());
  assert.deepEqual(bv.shadow.scale.toArray(), day.scale.toArray());
  assert.equal(bv.shadow.material.opacity, day.op);
  assert.equal(bv.shadow.rotation.y, day.rot);
  assert.deepEqual([bv.material.emissiveIntensity, bv.material.emissive.getHex()], glow);
  bv.setGlow(0, 0);
  assert.equal(bv.material.emissiveIntensity, 0.32);
  // night: straight under the ball, round
  bv.setSession(SESSIONS.night);
  bv.update(p, null, 1 / 72, true);
  assert.equal(bv.shadow.position.x, p.x);
  assert.equal(bv.shadow.position.z, p.z);
  assert.equal(bv.shadow.scale.x, bv.shadow.scale.z);
  assert.ok(bv.material.emissiveIntensity > 0.32, 'more of its own light at night');
  // the Easy "swing now" green still wins over the floor
  bv.setGlow(1, 1);
  assert.ok(bv.material.emissiveIntensity >= 1.2 && bv.material.emissive.g > bv.material.emissive.r * 2);
  bv.setSession(SESSIONS.day);
  bv.setGlow(0, 0);
  assert.equal(bv.material.emissiveIntensity, 0.32);
});

test('time of day setting: Day by default, validated, stored, ?time=, unknown values fall back to Day', () => {
  assert.equal(DEFAULT_SETTINGS.time, 'day');
  assert.deepEqual(SETTING_OPTIONS.time.choices.map((c) => c.value), TIMES);
  assert.equal(SETTING_OPTIONS.time.label, 'Time of day');
  assert.equal(validateSetting('time', 'Night'), 'night');
  assert.equal(validateSetting('time', ' golden '), 'golden');
  assert.equal(validateSetting('time', 'dusk'), undefined);
  assert.equal(validateSettings({ time: 'midnight' }).time, 'day');
  assert.equal(formatSetting('time', 'golden'), 'Golden hour');
  assert.equal(cycleSetting('time', 'night', 1), 'day');
  assert.equal(cycleSetting('time', 'day', -1), 'night');
  assert.deepEqual(queryOverrides('?time=night'), { time: 'night' });
  assert.deepEqual(queryOverrides('?time=GOLDEN'), { time: 'golden' });
  assert.deepEqual(queryOverrides('?time=noon'), {});
  const data = {};
  const storage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = v) };
  for (const t of TIMES) {
    assert.ok(saveSettings({ ...DEFAULT_SETTINGS, time: t }, { storage }));
    assert.equal(JSON.parse(data[STORAGE_KEY]).time, t);
    assert.equal(loadSettings({ storage, search: '' }).time, t);
  }
  const v = JSON.parse(data[STORAGE_KEY]).v;
  data[STORAGE_KEY] = JSON.stringify({ v, time: 'dusk' });
  assert.equal(loadSettings({ storage, search: '' }).time, 'day', 'an unknown stored value is Day');
  data[STORAGE_KEY] = JSON.stringify({ v, time: 'night' });
  assert.equal(loadSettings({ storage, search: '?time=golden' }).time, 'golden', 'the URL wins');
});

test('time of day: the Sound & display page has the row; a click steps to the next session', () => {
  const items = [];
  const menu = { items, isOpen: true, setItems: (x) => items.splice(0, items.length, ...x), setTitle: () => {}, open: () => {}, close: () => {} };
  const settings = { ...DEFAULT_SETTINGS };
  const pause = new PauseMenu(menu, { settings });
  pause.go('av');
  const row = items.find((it) => it.id === 'time');
  assert.ok(row && row.label === 'Time of day' && row.value === 'Day' && row.kind === 'choice');
  assert.ok(items.length <= 8);
  assert.deepEqual(pause.handle('time', 1), { type: 'setting', key: 'time', value: 'golden' });
  settings.time = 'night';
  pause.refresh();
  assert.equal(items.find((it) => it.id === 'time').value, 'Night');
});

test('time of day: golden hour keeps a ball shadow in the shade, under the ball (the height cue stays)', () => {
  const bv = new BallView(null);
  bv.setSession(SESSIONS.golden);
  // the far court, in the sun: the long shadow along the low sun
  const far = new THREE.Vector3(0, 1.2, -9);
  bv.update(far, null, 1 / 72, true);
  assert.ok(bv.shadow.position.x < far.x - 2 && bv.shadow.position.z < far.z - 1, 'the sun shadow, far along the sun');
  const lit = bv.shadow.material.opacity;
  // your baseline, in the shade: a softer one straight under the ball
  const near = new THREE.Vector3(2, 1.2, 10.5);
  bv.update(near, null, 1 / 72, true);
  assert.ok(Math.abs(bv.shadow.position.x - near.x) < 0.05 && Math.abs(bv.shadow.position.z - near.z) < 0.05, 'under the ball');
  assert.ok(bv.shadow.material.opacity > 0.5 * lit && bv.shadow.material.opacity < lit);
  assert.ok(Math.abs(bv.shadow.scale.z - bv.shadow.scale.x) < 0.01, 'round');
});

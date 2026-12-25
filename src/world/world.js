// The show court of the (fictional) TENNISVR OPEN: assembles court surface,
// net, windscreens, stands and crowd, furniture and the people on court, sky
// and light into one group, and exposes the few things the game drives at
// run time (surface swap, bounce marks, crowd cheer).
//
// Draw-call budget (Quest 3): sky 1, ground 1, windscreens 1, everything
// static (stands, roof, truss, flags, furniture, signage, officials, ball
// kids, media) merged into 1 atlas-textured mesh, net 1, crowd 1 (instanced),
// marks and dust 1 (none while nothing is on the court) — 7 draws for the
// whole venue, so characters and UI keep almost the entire budget. No shadow maps: sun and shade are baked (ground
// texture, per-vertex on the venue, per-instance on the crowd) from one set
// of occluders (sunlight.js), so they agree.
//
// Time of day (timeOfDay.js): setTime('day' | 'golden' | 'night') writes the
// session's values into the lights, the sky, and one set of session uniforms
// (uTod*) the court, the venue and the crowd share; at night it also shows
// the floodlights' glow (glow.js, the venue's one extra draw). Uniform writes
// only: nothing compiles (the glow's program is compiled at the warm-up with
// the rest: warmObjects) and nothing is uploaded. world.session is the
// current set (presenter / main read the ball's, the shadows' and the
// boards' values from it).
import * as THREE from 'three';
import { still } from '../app/stillObjects.js';
import { SURFACES } from '../core/constants.js';
import { MeshBuilder, setTail, splitOff, addLightPeople, setVenueLight, foldAway, showAway } from './builder.js';
import { ViewZones, ringOf } from './zones.js';
import { createCourt, SURFACE_LOOK, NIGHT } from './court.js';
import { createNetMesh, addNetHardware } from './net.js';
import { createStadium, createVenueMaterial } from './stadium.js';
import { createCrowd } from './crowd.js';
import { createSky } from './sky.js';
import { createMarks } from './marks.js';
import { createAtlas, PLAIN_UV } from './branding.js';
import { SUN_DIR, WALL } from './layout.js';
import { LIGHT, bounceColor } from './grade.js';
import { SESSIONS, normalizeTime } from './timeOfDay.js';
import { createGlow } from './glow.js';
import { crossShadowTexture } from './playerShadow.js';
import { TOD_UNIFORMS } from './todUniforms.js';
import { OfficialsLife, rigUniforms, setRigHip } from './officials.js';

// vertices kept for the surface's own tops (crowns.js; the largest is the hard court's)
const CROWN_ROOM = 21500;
// (perf pass 6) the venue's still parts beyond this (the stand behind you) are a draw of their own, left out
// while they are out of view
const BEHIND_Z = 17;

export function createWorld(scene, { surface = 'hard', quality = 'high', time: startTime = 'day' } = {}) {
  const group = new THREE.Group();
  group.name = 'world';
  if (scene) scene.add(group);

  // ---- light: sky/ground hemisphere (its ground colour is the court's
  // bounce, per surface) + one sun, no shadows; the tone curve is grade.js
  const hemi = new THREE.HemisphereLight(LIGHT.sky, LIGHT.ground, LIGHT.skyIntensity);
  const sun = new THREE.DirectionalLight(LIGHT.sun, LIGHT.sunIntensity);
  sun.position.set(SUN_DIR.x * 50, SUN_DIR.y * 50, SUN_DIR.z * 50);
  sun.castShadow = false;
  group.add(hemi, sun, sun.target);
  for (const o of [hemi, sun, sun.target]) {
    o.matrixAutoUpdate = false;
    o.updateMatrix();
  }

  const sky = createSky({ quality, sunDir: SUN_DIR });
  sky.mesh.renderOrder = 10; // after every opaque so depth rejects it
  group.add(sky.mesh);

  // ---- where the people in the venue look: the play (the ball), smoothed
  // here each frame (two uniforms shared by the venue and the crowd)
  const look = { fast: new THREE.Vector3(0, 1, -6), slow: new THREE.Vector3(0, 1, -6), target: new THREE.Vector3(0, 1, -6), prev: new THREE.Vector3(0, 1, -6), hush: 0 };

  // ---- the time of day's session uniforms, shared by the court, the venue
  // and the crowd (timeOfDay.js TOD_GLSL): at Day (0, 0, 1, 1), nothing runs
  // (one shared set, todUniforms.js: the players and the rackets read it too)
  const tod = TOD_UNIFORMS;

  // ---- merged static venue (one draw), textured by the branding atlas
  const atlas = createAtlas();
  const rig = rigUniforms(); // (round 9) the officials' rig (officials.js), moved in the venue shader
  const venueMat = createVenueMaterial(atlas, look, tod, rig);
  const b = new MeshBuilder({ plainUv: PLAIN_UV });
  const stadium = createStadium({ quality, atlas });
  const seats = [];
  stadium.build(b, seats, null); // (its far and left tops are the surface's own: setCrown)
  stadium.rigs.forEach((r, i) => r && setRigHip(rig, i, r.hip, r.yaw));
  const officials = new OfficialsLife(rig);
  addNetHardware(b);
  const scoreboard = stadium.scoreboardAnchor(b);
  const sideBoard = stadium.sideBoardAnchor(b);
  const speedBoard = stadium.speedBoardAnchor(b);
  // (the triangles from the court outward: the walls and the lower rows hide what is behind them)
  const outward = (x, y, z) => Math.max(0, Math.abs(x) - WALL.x, Math.abs(z) - WALL.z);
  const lightPeople = quality === 'low' ? null : stadium.lightPeople(b); // (perf pass 7: setDetail(3))
  const props = b.build(venueMat.material, outward, CROWN_ROOM);
  // (sixth audit) each surface its own silhouette over the far and the left stand (crowns.js): built when the
  // surface changes, into the end of the venue's buffers; one of them at a time, no draw more
  let crown = null;
  function setCrown(id) {
    if (crown === id) return;
    crown = id;
    const c = new MeshBuilder({ plainUv: PLAIN_UV });
    stadium.crown(c, id);
    setTail(props, c, outward);
  }
  props.name = 'venue';
  const behind = quality === 'low' ? null : splitOff(props, (x, y, z, i) => z > BEHIND_Z && !(i >= stadium.people[0] && i < stadium.people[1]) && !(i >= lightPeople[0] && i < lightPeople[1]));
  if (lightPeople) addLightPeople(props, stadium.people, lightPeople);
  if (behind) foldAway(props, behind); // (perf pass 7: a part of the range, no draw of its own)
  group.add(props, stadium.windscreens, scoreboard, sideBoard, speedBoard);

  // the court after the venue: its baked shadows include the people on court
  const sunDir = new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z);
  const sunColor = sun.color.clone().multiplyScalar(sun.intensity / Math.PI);
  const court = createCourt({ surface, quality, casters: stadium.casters, sunDir, sunColor, tod });
  group.add(court.mesh, court.light); // (one of the two is drawn: setDetail)

  const net = createNetMesh();
  group.add(net);

  // (polish pass 2, perf.md "Pixel cost") the opaque draws nearest first, so what they hide is never
  // shaded: whatever has no order (the ball, the rackets, the hands, the players: 0), the walls, the
  // court, the net, the crowd, the rest of the venue, the sky (10)
  stadium.windscreens.renderOrder = 1;
  court.light.renderOrder = 2;
  court.mesh.renderOrder = 2;
  net.renderOrder = 3;
  props.renderOrder = 5;

  const crowd = createCrowd(seats, { quality, hazeRange: venueMat.uniforms.uHazeRange.value, look, tod });
  for (const m of crowd.meshes) {
    m.renderOrder = 4;
    group.add(m); // (the near rows' round figures, the far end's lite ones: one program)
  }
  const zones = new ViewZones(); // (perf pass 6) what is behind you is not drawn
  for (const [m, box] of crowd.zones) zones.add(m, box);
  // (perf pass 7) the people of one figure all round you: one draw, of the part you face. By light level: 0, 0, 1, 2
  const zoned = Object.fromEntries(crowd.zones.map(([m]) => [m.name, m]));
  for (const [p, q] of [['crowd-near-sides', 'crowd-near-behind'], ['crowd-sides', 'crowd-behind'], ['crowd-near-light', 'crowd-sides'], ['crowd-light', 'crowd-light-behind']]) {
    if (zoned[p] && zoned[q]) group.add(zones.ring(ringOf(zoned[p], zoned[q])));
  }
  if (behind) {
    // (perf pass 7) in two halves, as the crowd's: one wide box behind you is outside no single plane of the view
    // once your head is turned, and counted as seen
    const { min, max } = behind.userData.box;
    zones.part([new THREE.Box3(min, new THREE.Vector3(0, max.y, max.z)), new THREE.Box3(new THREE.Vector3(0, min.y, min.z), max)], (on) => showAway(props, on));
  }

  // the floodlights' glow (night only; hidden otherwise: no draw)
  const glow = createGlow({ quality });
  group.add(glow.mesh);
  // the night's four-lobe player shadow (playerShadow.js): uploaded with the
  // venue's textures at the warm-up (main.js warmGPU reads userData.textures)
  glow.mesh.material.userData.textures = [crossShadowTexture()];

  const marks = createMarks({ quality });
  group.add(marks.group);

  let current = null;
  let time = null;
  let session = SESSIONS.day;
  function setSurface(id) {
    if (!SURFACES[id]) id = 'hard';
    current = id;
    court.setSurface(id);
    const look = SURFACE_LOOK[id];
    stadium.windscreens.material.color.set(look.windscreen);
    if (session.venue.night) stadium.windscreens.material.color.multiplyScalar(NIGHT.windscreen); // (round 8: night reads as night)
    bounceColor(id, hemi.groundColor);
    if (session.light.ground !== 1) hemi.groundColor.multiplyScalar(session.light.ground);
    stadium.windscreens.userData.setLight(time || 'day', hemi.color, hemi.groundColor); // (WALL_LIGHT; setTime comes through here too)
    venueMat.uniforms.uAccent.value.set(look.accent);
    setCrown(id);
    marks.setSurface(id);
  }
  setSurface(surface);

  // The session's light (timeOfDay.js SESSIONS): uniform writes only.
  const _sunColor = new THREE.Color();
  function setTime(t) {
    t = normalizeTime(t);
    if (t === time) return;
    time = t;
    session = SESSIONS[t];
    const L = session.light;
    hemi.color.set(L.sky);
    hemi.intensity = L.skyIntensity;
    sun.color.set(L.sun);
    sun.intensity = L.sunIntensity;
    sun.position.set(L.sunDir[0] * 50, L.sunDir[1] * 50, L.sunDir[2] * 50);
    sun.updateMatrix();
    sun.updateMatrixWorld();
    setSurface(current); // the bounce at the session's level
    sky.setSession(session.sky, L.sunDir);
    const V = session.venue;
    venueMat.uniforms.uHaze.value.set(V.haze);
    venueMat.uniforms.uHazeRange.value.fromArray(V.hazeRange); // (the crowd shares this vector)
    crowd.uniforms.uHaze.value.set(V.haze);
    tod.uTod.value.set(V.night, V.plane, V.bounce, V.lamp);
    tod.uTodPlane.value.fromArray(session.plane);
    tod.uTodLed.value = V.led;
    tod.uShadeLift.value.fromArray(V.lift);
    court.setLight(L.sunDir, _sunColor.copy(sun.color).multiplyScalar(sun.intensity / Math.PI), session.sheen);
    glow.set(session.glow);
  }
  setTime(startTime);
  still(group, scoreboard, sideBoard, speedBoard, marks.group); // (perf pass 7)

  return {
    group,
    scoreboard,
    sideBoard, // anchor for the presenter's side scoreboard (the same canvas, rows and strip)
    speedBoard, // anchor for the presenter's courtside speed display
    sunDirection: new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z),
    lights: { hemi, sun },
    crowdCount: crowd.count,
    get surface() {
      return current;
    },
    setSurface,
    // the time of day ('day' | 'golden' | 'night', timeOfDay.js) and its values
    get time() {
      return time;
    },
    get session() {
      return session;
    },
    tod, // the session uniforms (todUniforms.js)
    setTime,
    // (perf pass 3) LIGHT's levels, inside a session (src/app/lightPath.js): 1 the ground's program and the
    // first rows' figure, 2 (perf pass 6) the rest of the crowd as the side figure in one draw; all of it is
    // compiled and uploaded at the warm-up (warmObjects). 3 (perf pass 7: what the light venue saves, inside a
    // session): the people round the court as its figures, everyone in the stands in one draw, no courtside
    // speed board, a smaller glow at the lamps. 4 (perf pass 8): no boards, glow or ball marks
    setDetail(level) {
      court.setDetail(level > 0 ? 'low' : 'high');
      crowd.setDetail(level);
      setVenueLight(props, level > 2);
      speedBoard.visible = level < 3;
      scoreboard.visible = sideBoard.visible = level < 4;
      glow.least(level > 2, level > 3);
      marks.few(level > 3);
    },
    // before each draw of the scene, with the camera it is drawn with (main.js: scene.onBeforeRender)
    cull(camera) {
      zones.cull(camera);
    },
    // hidden objects whose programs and buffers the warm-up must still prepare
    // (main.js warmGPU shows them for the compile): the night glow
    // and what setDetail's levels draw
    warmObjects: quality === 'low' ? [glow.mesh] : [glow.mesh, court.light, ...crowd.hidden],
    // the Play style's landing ring (one more instance of the marks' draw)
    showLandingRing(x, z, seconds) {
      marks.ring(x, z, seconds);
    },
    hideLandingRing() {
      marks.ringOff();
    },
    // position: Vector3 (y ignored); speed: impact speed m/s; velocity
    // (optional Vector3): orients the skid along the ball's path.
    addBounceMark(position, speed, velocity) {
      marks.add(position, speed, velocity);
    },
    // a puff of clay dust (a player sliding; clay only): position Vector3
    addDust(position) {
      marks.puff(position);
    },
    cheer(level = 1) {
      crowd.cheer(level);
    },
    // Where the crowd and the officials look (the ball, or the server
    // between points); followed with a lag in update(). No allocation.
    lookAt(x, y, z) {
      look.target.set(x, y, z);
    },
    look,
    // (round 9) the umpire, the line judges and the ball kids between and during points:
    // officials.update(dt, game) each frame before the game's events are consumed
    officials,
    // (round 9 final) the venue's material (main.js checks its program linked: stadium.js venueLinked) and
    // the fallback: the officials as statues (a program without the rig arrays); the venue never vanishes
    venueMaterial: venueMat.material,
    setOfficialsStatic() {
      const changed = venueMat.material.userData.setRigStatic();
      officials.statues = true; // (their shadows stay too, playerShadow.js)
      if (changed) officials.reset();
      return changed;
    },
    update(dt, time) {
      if (dt > 0) {
        const t = look.target;
        const kf = 1 - Math.exp(-dt / 0.16);
        const ks = 1 - Math.exp(-dt / 0.55);
        look.fast.x += (t.x - look.fast.x) * kf;
        look.fast.y += (t.y - look.fast.y) * kf;
        look.fast.z += (t.z - look.fast.z) * kf;
        look.slow.x += (t.x - look.slow.x) * ks;
        look.slow.y += (t.y - look.slow.y) * ks;
        look.slow.z += (t.z - look.slow.z) * ks;
      }
      // (polish pass 2) the crowd hushes while the ball is in play (the look target moving fast:
      // a toss, a rally) and relaxes between points (a sip, a word to a neighbour)
      if (dt > 0) {
        const t = look.target;
        const v = Math.hypot(t.x - look.prev.x, t.y - look.prev.y, t.z - look.prev.z) / dt;
        look.prev.copy(t);
        look.hush = v > 2.5 ? Math.min(1, look.hush + dt * 4) : Math.max(0, look.hush - dt * 0.35);
        crowd.hush(look.hush);
      }
      crowd.update(dt, time);
      venueMat.uniforms.uTime.value = time;
      sky.update(dt);
      marks.update(dt);
    },
  };
}

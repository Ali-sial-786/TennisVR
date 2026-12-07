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
import * as THREE from 'three';
import { SURFACES } from '../core/constants.js';
import { MeshBuilder } from './builder.js';
import { createCourt, SURFACE_LOOK } from './court.js';
import { createNetMesh, addNetHardware } from './net.js';
import { createStadium, createVenueMaterial } from './stadium.js';
import { createCrowd } from './crowd.js';
import { createSky } from './sky.js';
import { createMarks } from './marks.js';
import { createAtlas, PLAIN_UV } from './branding.js';
import { SUN_DIR } from './layout.js';
import { LIGHT, bounceColor } from './grade.js';

export function createWorld(scene, { surface = 'hard', quality = 'high' } = {}) {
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
  const look = { fast: new THREE.Vector3(0, 1, -6), slow: new THREE.Vector3(0, 1, -6), target: new THREE.Vector3(0, 1, -6) };

  // ---- merged static venue (one draw), textured by the branding atlas
  const atlas = createAtlas();
  const venueMat = createVenueMaterial(atlas, look);
  const b = new MeshBuilder({ plainUv: PLAIN_UV });
  const stadium = createStadium({ quality, atlas });
  const seats = [];
  stadium.build(b, seats);
  addNetHardware(b);
  const scoreboard = stadium.scoreboardAnchor(b);
  const sideBoard = stadium.sideBoardAnchor(b);
  const speedBoard = stadium.speedBoardAnchor(b);
  const props = b.build(venueMat.material);
  props.name = 'venue';
  group.add(props, stadium.windscreens, scoreboard, sideBoard, speedBoard);

  // the court after the venue: its baked shadows include the people on court
  const sunDir = new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z);
  const sunColor = sun.color.clone().multiplyScalar(sun.intensity / Math.PI);
  const court = createCourt({ surface, quality, casters: stadium.casters, sunDir, sunColor });
  group.add(court.mesh);

  const net = createNetMesh();
  group.add(net);

  const crowd = createCrowd(seats, { quality, hazeRange: venueMat.uniforms.uHazeRange.value, look });
  group.add(crowd.mesh);

  const marks = createMarks({ quality });
  group.add(marks.group);

  let current = null;
  function setSurface(id) {
    if (!SURFACES[id]) id = 'hard';
    current = id;
    court.setSurface(id);
    const look = SURFACE_LOOK[id];
    stadium.windscreens.material.color.set(look.windscreen);
    bounceColor(id, hemi.groundColor);
    venueMat.uniforms.uAccent.value.set(look.accent);
    marks.setSurface(id);
  }
  setSurface(surface);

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
      crowd.update(dt, time);
      venueMat.uniforms.uTime.value = time;
      sky.update(dt);
      marks.update(dt);
    },
  };
}

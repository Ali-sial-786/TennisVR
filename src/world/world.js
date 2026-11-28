// The show court: assembles court surface, net, windscreens, stands and
// crowd, furniture, sky and light into one group, and exposes the few things
// the game drives at run time (surface swap, bounce marks, crowd cheer).
//
// Draw-call budget (Quest 3): sky 1, ground 1, windscreens 1, all static
// furniture/stands/tape/posts merged into 1, net 1, crowd 1 (instanced),
// marks 1, dust 1 — 8 draws for the whole venue, so characters and UI keep
// almost the entire budget. No shadow maps: shadows are baked into the ground.
import * as THREE from 'three';
import { SURFACES } from '../core/constants.js';
import { MeshBuilder } from './builder.js';
import { createCourt, SURFACE_LOOK } from './court.js';
import { createNetMesh, addNetHardware } from './net.js';
import { createStadium } from './stadium.js';
import { createCrowd } from './crowd.js';
import { createSky } from './sky.js';
import { createMarks } from './marks.js';
import { SUN_DIR, UMPIRE } from './layout.js';

export function createWorld(scene, { surface = 'hard', quality = 'high' } = {}) {
  const group = new THREE.Group();
  group.name = 'world';
  if (scene) scene.add(group);

  // ---- light: sky/ground hemisphere + one sun, no shadows
  const hemi = new THREE.HemisphereLight(0xd7e6f7, 0x5d6b52, 1.55);
  const sun = new THREE.DirectionalLight(0xfff2de, 2.35);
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

  const court = createCourt({ surface, quality });
  group.add(court.mesh);

  // ---- merged static furniture
  const b = new MeshBuilder();
  const stadium = createStadium({ quality });
  const seats = [];
  stadium.build(b, seats);
  addNetHardware(b);
  const scoreboard = stadium.scoreboardAnchor(b);
  const props = b.build(new THREE.MeshLambertMaterial({ vertexColors: true }));
  props.name = 'venue';
  group.add(props, stadium.windscreens, scoreboard);

  const net = createNetMesh();
  group.add(net);

  // crowd + chair umpire (an extra crowd instance on the chair, facing the court)
  const umpire = { x: UMPIRE.x + 0.22, y: UMPIRE.seatY + 0.04 - 0.45, z: UMPIRE.z, yaw: Math.PI / 2, shirt: 0x1c2740, legs: 0x2a2d33, hair: 0xe9e4d8, excite: 0 };
  const crowd = createCrowd(seats, { quality, extras: [umpire] });
  group.add(crowd.mesh);

  const marks = createMarks({ quality });
  group.add(marks.group);

  let current = null;
  function setSurface(id) {
    if (!SURFACES[id]) id = 'hard';
    current = id;
    court.setSurface(id);
    stadium.windscreens.material.color.set(SURFACE_LOOK[id].windscreen);
    marks.setSurface(id);
  }
  setSurface(surface);

  return {
    group,
    scoreboard,
    sunDirection: new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z),
    lights: { hemi, sun },
    crowdCount: crowd.count,
    get surface() {
      return current;
    },
    setSurface,
    // position: Vector3 (y ignored); speed: impact speed m/s; velocity
    // (optional Vector3): orients the skid along the ball's path.
    addBounceMark(position, speed, velocity) {
      marks.add(position, speed, velocity);
    },
    cheer(level = 1) {
      crowd.cheer(level);
    },
    update(dt, time) {
      crowd.update(dt, time);
      sky.update(dt);
      marks.update(dt);
    },
  };
}

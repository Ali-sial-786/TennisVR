// The ball machine of the drill (round 6, src/game/drill.js): a squat,
// wheeled feeder at the far baseline's centre, facing you: a navy chassis on
// two wheels and a front foot, a grey hopper on top heaped with yellow balls,
// a launch head with its barrel and a green "on" lamp, a push handle at the
// back. Procedural and merged: ONE mesh, one Lambert material with vertex
// colours, ONE draw call (~2.9k triangles). Hidden outside the drill (no
// draw at all then); main.js warmGPU shows it for the compile.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DRILL } from '../game/drill.js';

const COL = Object.freeze({
  chassis: 0x1f3a63,
  stripe: 0xd9f23e, // the venue's accent
  dark: 0x16181b,
  hopper: 0xb7bec4,
  rim: 0x8d959b,
  ball: 0xdff04a,
  metal: 0x9aa2a8,
  lamp: 0x4dff7a,
  barrel: 0x2a2e33,
});

// the model's origin is under its middle; the barrel's mouth is this far in front of it
export const MACHINE_MOUTH_FORWARD = 0.42;

function painted(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // the merge needs the same attributes on every part
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  return geo.index ? geo.toNonIndexed() : geo;
}

const at = (geo, x, y, z, rx = 0, ry = 0, rz = 0) => {
  if (rx || ry || rz) geo.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  geo.translate(x, y, z);
  return geo;
};

// A rounded box: a box with bevelled vertical edges (an octagonal prism).
function roundedBox(w, h, d, r) {
  const s = new THREE.Shape();
  const x = w / 2 - r;
  const z = d / 2 - r;
  s.moveTo(-x, -d / 2);
  s.lineTo(x, -d / 2);
  s.quadraticCurveTo(w / 2, -d / 2, w / 2, -z);
  s.lineTo(w / 2, z);
  s.quadraticCurveTo(w / 2, d / 2, x, d / 2);
  s.lineTo(-x, d / 2);
  s.quadraticCurveTo(-w / 2, d / 2, -w / 2, z);
  s.lineTo(-w / 2, -z);
  s.quadraticCurveTo(-w / 2, -d / 2, -x, -d / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 3 });
  g.rotateX(-Math.PI / 2); // extrude up (+y)
  return g;
}

export function createBallMachine() {
  const parts = [];
  // chassis: a rounded body with an accent stripe round it
  parts.push(painted(at(roundedBox(0.56, 0.46, 0.7, 0.07), 0, 0.14, 0), COL.chassis));
  parts.push(painted(at(roundedBox(0.575, 0.05, 0.715, 0.075), 0, 0.42, 0), COL.stripe));
  parts.push(painted(at(roundedBox(0.5, 0.04, 0.64, 0.06), 0, 0.6, 0), COL.dark)); // the lid's seal
  // wheels at the back, a foot at the front
  for (const sx of [-1, 1]) {
    parts.push(painted(at(new THREE.CylinderGeometry(0.13, 0.13, 0.07, 18), sx * 0.31, 0.13, -0.2, 0, 0, Math.PI / 2), COL.dark));
    parts.push(painted(at(new THREE.CylinderGeometry(0.05, 0.05, 0.075, 10), sx * 0.315, 0.13, -0.2, 0, 0, Math.PI / 2), COL.metal));
  }
  parts.push(painted(at(new THREE.BoxGeometry(0.3, 0.12, 0.08), 0, 0.06, 0.28), COL.dark));
  // the hopper: an open, flared funnel (four sides), heaped with balls
  const hop = new THREE.CylinderGeometry(0.44, 0.27, 0.34, 4, 1, true);
  hop.rotateY(Math.PI / 4);
  parts.push(painted(at(hop, 0, 0.81, -0.03), COL.hopper));
  const rim = new THREE.CylinderGeometry(0.455, 0.455, 0.03, 4, 1, true);
  rim.rotateY(Math.PI / 4);
  parts.push(painted(at(rim, 0, 0.985, -0.03), COL.rim));
  const ball = new THREE.IcosahedronGeometry(0.034, 1);
  // a heap: rings of balls, fewer toward the top
  let k = 0;
  for (const [y, r, n] of [
    [0.9, 0.2, 9],
    [0.95, 0.24, 11],
    [0.97, 0.12, 7],
    [1.0, 0.05, 3],
  ]) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + k * 0.7;
      parts.push(painted(at(ball.clone(), Math.cos(a) * r, y + 0.01 * Math.sin(i * 2.3), -0.03 + Math.sin(a) * r), COL.ball));
    }
    k++;
  }
  // the launch head at the front: a housing, the barrel toward you, the lamp
  parts.push(painted(at(roundedBox(0.26, 0.2, 0.2, 0.05), 0, DRILL.machine.mouthY - 0.12, 0.24), COL.chassis));
  parts.push(painted(at(new THREE.CylinderGeometry(0.052, 0.06, 0.2, 16, 1, true), 0, DRILL.machine.mouthY - 0.02, MACHINE_MOUTH_FORWARD - 0.1, Math.PI / 2 - 0.18), COL.barrel));
  parts.push(painted(at(new THREE.TorusGeometry(0.055, 0.012, 6, 16), 0, DRILL.machine.mouthY, MACHINE_MOUTH_FORWARD - 0.005, -0.18), COL.metal));
  parts.push(painted(at(new THREE.SphereGeometry(0.022, 10, 6), 0.1, DRILL.machine.mouthY - 0.05, 0.345), COL.lamp));
  // the push handle at the back
  for (const sx of [-1, 1]) parts.push(painted(at(new THREE.CylinderGeometry(0.014, 0.014, 0.42, 8), sx * 0.2, 0.68, -0.4, -0.35), COL.metal));
  parts.push(painted(at(new THREE.CylinderGeometry(0.018, 0.018, 0.44, 8), 0, 0.87, -0.47, 0, 0, Math.PI / 2), COL.dark));
  const geo = mergeGeometries(parts, false); // (each part keeps its own normals: round wheels, a flat hopper)
  geo.computeBoundingSphere();
  for (const p of parts) p.dispose();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ball-machine';
  // at the far baseline, facing you: its mouth at DRILL.machine
  mesh.position.set(DRILL.machine.x, 0, DRILL.machine.z - MACHINE_MOUTH_FORWARD);
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.visible = false;
  return mesh;
}

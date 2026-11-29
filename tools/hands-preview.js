// Hands preview (dev tool, not shipped): the player's hands as the game
// builds them, in a grid of views, lit like the venue (hemisphere + sun, no
// shadows, no tone mapping) over a court-coloured floor.
//   ?surface=hard|clay|grass   floor colour
//   ?set=main|angles           which grid (main: poses; angles: the racket
//                              hand from many directions)
//   ?only=N                    just cell N, full window
//   ?hud=0                     hide the labels (for screenshots)
// Each cell is a controller grip pose (world) and a camera; the racket hand
// is posed exactly as the presenter does it (racket = grip x mountMatrix,
// hand = racket x gripHandMount) with the default trims.
import * as THREE from 'three';
import { createHandMesh, gripHandMount, BALL_OFFSET } from '../src/player/hands.js';
import { createRacketMesh } from '../src/racket/racketModel.js';
import { mountMatrix } from '../src/racket/racketRig.js';
import { SURFACES, BALL } from '../src/core/constants.js';

const params = new URLSearchParams(location.search);
const surface = SURFACES[params.get('surface')] || SURFACES.hard;
const set = params.get('set') || 'main';
if (params.get('hud') === '0') document.getElementById('labels').style.display = 'none';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setScissorTest(true);
document.getElementById('app').appendChild(renderer.domElement);

const TRIMS = { rollDeg: 0, pitchDeg: -25, offsetMm: 30 };

// one scene per cell, sharing lights (the venue's: world.js)
function makeScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fb4d8);
  scene.add(new THREE.HemisphereLight(0xd7e6f7, 0x5d6b52, 1.2));
  const sun = new THREE.DirectionalLight(0xfff2de, 2.75);
  sun.position.set(0.5, 0.8, 0.3).multiplyScalar(50);
  scene.add(sun);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshLambertMaterial({ color: surface.court }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  return scene;
}

// A grip basis from where the forearm points (+Y toward the elbow), where
// the back of the RIGHT hand faces (+X) — the left hand's +X is its palm.
function gripQuat(elbowDir, backDir) {
  const Y = elbowDir.clone().normalize();
  const X = backDir.clone().addScaledVector(Y, -backDir.dot(Y)).normalize();
  const Z = new THREE.Vector3().crossVectors(X, Y);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
}

let tris = 0;
function racketHand(scene, hand, pos, q) {
  const grip = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
  const racketM = grip.clone().multiply(mountMatrix(hand, TRIMS));
  const racket = createRacketMesh();
  racket.matrixAutoUpdate = false;
  racket.matrix.copy(racketM);
  scene.add(racket);
  const h = createHandMesh(hand, { pose: 'grip' });
  h.matrixAutoUpdate = false;
  h.matrix.copy(racketM).multiply(gripHandMount(hand, TRIMS));
  scene.add(h);
  tris = h.children[0].geometry.index.count / 3;
  return h;
}
function offHand(scene, hand, pos, q, pose) {
  const h = createHandMesh(hand, { pose });
  h.position.copy(pos);
  h.quaternion.copy(q);
  scene.add(h);
  if (pose === 'hold') {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(BALL.radius, 32, 16), new THREE.MeshLambertMaterial({ color: 0xd8f03a }));
    ball.position.copy(BALL_OFFSET[hand]).applyQuaternion(q).add(pos);
    scene.add(ball);
  }
  return h;
}

const EYE = new THREE.Vector3(0, 1.65, 0);
const cells = [];
function cell(label, build, eye, target, fov = 50) {
  const scene = makeScene();
  build(scene);
  const cam = new THREE.PerspectiveCamera(fov, 1, 0.01, 60);
  cam.position.copy(eye);
  cam.lookAt(target);
  cells.push({ label, scene, cam });
}
const v = (x, y, z) => new THREE.Vector3(x, y, z);

// grip poses
const R_READY = { p: v(0.22, 1.12, -0.38), q: gripQuat(v(0.15, -0.25, 1), v(1, 0.1, 0.1)) }; // right hand forward, thumb up
const L_PALM_UP = { p: v(-0.2, 1.15, -0.4), q: gripQuat(v(-0.1, -0.2, 1), v(0.1, 1, 0)) }; // left palm up, fingers forward
const R_PALM_UP = { p: v(0.2, 1.15, -0.4), q: gripQuat(v(0.1, -0.2, 1), v(-0.1, -1, 0)) }; // right off hand (lefty), palm up
const L_READY = { p: v(-0.22, 1.12, -0.38), q: gripQuat(v(-0.15, -0.25, 1), v(1, -0.1, -0.1)) }; // lefty racket hand: back of the left hand faces -X... (its +X is the palm)

if (set === 'main') {
  cell('racket hand, first person', (s) => racketHand(s, 'right', R_READY.p, R_READY.q), EYE, v(0.2, 1.2, -0.42), 55);
  cell('racket hand, close', (s) => racketHand(s, 'right', R_READY.p, R_READY.q), v(0.42, 1.28, -0.12), R_READY.p, 40);
  cell('palm side of the grip', (s) => racketHand(s, 'right', R_READY.p, R_READY.q), v(0.02, 1.18, -0.62), R_READY.p, 40);
  cell('off hand with the ball', (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'hold'), EYE, v(-0.2, 1.15, -0.45), 45);
  cell('off hand open', (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'open'), EYE, v(-0.2, 1.15, -0.45), 45);
  cell('off hand, side', (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'hold'), v(-0.5, 1.22, -0.48), L_PALM_UP.p, 40);
  cell('wrist end (band closed)', (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'open'), v(-0.24, 1.25, -0.08), v(-0.2, 1.17, -0.3), 40);
  cell('left-handed: racket + off hand', (s) => {
    racketHand(s, 'left', L_READY.p, L_READY.q);
    offHand(s, 'right', R_PALM_UP.p, R_PALM_UP.q, 'hold');
  }, EYE, v(0, 1.15, -0.42), 70);
  cell('back of the racket hand', (s) => racketHand(s, 'right', R_READY.p, R_READY.q), v(0.55, 1.35, -0.4), R_READY.p, 40);
} else {
  // the racket hand from many directions
  const P = v(0, 1.2, 0);
  const Q = gripQuat(v(0, -0.2, 1), v(1, 0, 0));
  const dirs = [
    ['front (strings side)', v(0, 0.1, -1)],
    ['back (forearm side)', v(0, 0.3, 1)],
    ['thumb side (top)', v(0.1, 1, 0.2)],
    ['little-finger side (bottom)', v(0.1, -1, -0.3)],
    ['knuckles (right)', v(1, 0.1, -0.2)],
    ['finger tips (left)', v(-1, 0.1, -0.2)],
    ['trophy: from the eye', null],
    ['backhand: from the eye', null],
    ['serve contact: looking up', null],
  ];
  for (const [label, d] of dirs) {
    if (d) cell(label, (s) => racketHand(s, 'right', P, Q), P.clone().addScaledVector(d.normalize(), 0.42), P, 40);
  }
  // trophy: hand by the right ear, elbow down-out, racket up behind
  cell('trophy: from the eye', (s) => racketHand(s, 'right', v(0.28, 1.75, 0.05), gripQuat(v(0.3, -1, 0.35), v(0.2, 0.2, -1))), EYE, v(0.32, 1.78, -0.1), 75);
  // backhand take-back: right hand by the left hip, back of the hand to the net
  cell('backhand: from the eye', (s) => racketHand(s, 'right', v(-0.3, 1.0, -0.12), gripQuat(v(0.7, 0.2, 0.6), v(0.1, 0.25, -1))), EYE, v(-0.3, 1.02, -0.3), 75);
  // serve contact: arm straight up, racket up, looking up at it
  cell('serve contact: looking up', (s) => racketHand(s, 'right', v(0.18, 2.3, -0.3), gripQuat(v(-0.05, -1, 0.15), v(0.95, 0, 0.3))), EYE, v(0.2, 2.45, -0.5), 75);
}

const only = params.has('only') ? Number(params.get('only')) : -1;
if (only >= 0) cells.splice(0, cells.length, cells[only]);
const labels = document.getElementById('labels');
function layout() {
  const n = cells.length;
  const cols = Math.min(3, n);
  const rows = Math.ceil(n / cols);
  const w = innerWidth / cols;
  const h = innerHeight / rows;
  labels.innerHTML = '';
  cells.forEach((c, i) => {
    c.rect = { x: (i % cols) * w, y: Math.floor(i / cols) * h, w, h };
    c.cam.aspect = w / h;
    c.cam.updateProjectionMatrix();
    const el = document.createElement('div');
    el.className = 'lbl';
    el.textContent = c.label;
    el.style.left = `${c.rect.x + 6}px`;
    el.style.top = `${c.rect.y + 6}px`;
    labels.appendChild(el);
  });
}
layout();
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  layout();
});
document.getElementById('stats').textContent = `hand: 1 draw call, ${tris} triangles`;
window.__handStats = { tris };

function frame() {
  for (const c of cells) {
    const r = c.rect;
    const y = innerHeight - r.y - r.h;
    renderer.setViewport(r.x, y, r.w, r.h);
    renderer.setScissor(r.x, y, r.w, r.h);
    renderer.render(c.scene, c.cam);
  }
  window.__rendered = (window.__rendered || 0) + 1;
  requestAnimationFrame(frame);
}
frame();

// Hands preview (dev tool, not shipped): the player's hands as the game
// builds them, in a grid of views, lit like the venue (hemisphere + sun, no
// shadows, no tone mapping) over a court-coloured floor.
//   ?surface=hard|clay|grass   floor colour
//   ?set=main|angles|strip|cup|play|tones|lefty   which grid:
//       main    the poses
//       angles  the racket hand from many directions
//       strip   the off hand at trigger = squeeze = 0, 0.25, 0.5, 0.75, 1
//               (top: from the eye, bottom: from the side)
//       cup     the ball-cup blend at 0, 25, 50, 75, 100 % (top: eye, bottom: side)
//       play    the racket hand from the player's eye: ready position,
//               forehand take-back, backhand take-back, serve trophy, plus
//               close-ups looking down the forearm
//       tones   every skin tone (off hand palm up, racket hand from the eye)
//       lefty   left-handed: racket in the left hand, ball in the right
//   ?only=N                    just cell N, full window
//   ?hud=0                     hide the labels (for screenshots)
//   ?trigger=&squeeze=         inputs for the main set's hands
//   ?tone=                     a HAND_TONES id for every hand
//   ?gl=1                      count GL uploads / links after the first
//                              frames while the hands animate (window.__gl)
// Each cell is a controller grip pose (world) and a camera; the racket hand
// is posed exactly as the presenter does it (racket = grip x mountMatrix,
// hand = racket x gripHandMount) with the default trims.
import * as THREE from 'three';
import { createHandMesh, setHandPose, setHandTone, gripHandMount, BALL_OFFSET, HAND_TONES } from '../src/player/hands.js';
import { createRacketMesh } from '../src/racket/racketModel.js';
import { mountMatrix } from '../src/racket/racketRig.js';
import { SURFACES, BALL } from '../src/core/constants.js';

const params = new URLSearchParams(location.search);
const surface = SURFACES[params.get('surface')] || SURFACES.hard;
const set = params.get('set') || 'main';
const TONE = params.get('tone') || 'medium';
const IN = { trigger: Number(params.get('trigger') || 0), squeeze: Number(params.get('squeeze') || 0) };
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

const hands = []; // every hand built (for ?gl=1 and stats)
let tris = 0;
function racketHand(scene, hand, pos, q, { tone = TONE, input = IN } = {}) {
  const grip = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(1, 1, 1));
  const racketM = grip.clone().multiply(mountMatrix(hand, TRIMS));
  const racket = createRacketMesh();
  racket.matrixAutoUpdate = false;
  racket.matrix.copy(racketM);
  scene.add(racket);
  const h = createHandMesh(hand, { pose: 'grip', tone });
  setHandPose(h, 'grip', input);
  h.matrixAutoUpdate = false;
  h.matrix.copy(racketM).multiply(gripHandMount(hand, TRIMS));
  scene.add(h);
  tris = h.children[0].geometry.index.count / 3;
  hands.push(h);
  return h;
}
function offHand(scene, hand, pos, q, pose, { tone = TONE, input = IN, cup = null, ball = pose === 'hold' } = {}) {
  const h = createHandMesh(hand, { pose, tone });
  setHandPose(h, pose, { ...input, cup });
  h.position.copy(pos);
  h.quaternion.copy(q);
  scene.add(h);
  if (ball) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(BALL.radius, 32, 16), new THREE.MeshLambertMaterial({ color: 0xd8f03a }));
    b.position.copy(BALL_OFFSET[hand]).applyQuaternion(q).add(pos);
    scene.add(b);
  }
  hands.push(h);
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
const L_READY = { p: v(-0.22, 1.12, -0.38), q: gripQuat(v(-0.15, -0.25, 1), v(1, -0.1, -0.1)) }; // lefty racket hand
// the off hand held out in front, palm in (a handshake), as when you walk
const L_SHAKE = { p: v(-0.2, 1.1, -0.4), q: gripQuat(v(-0.15, -0.3, 1), v(-1, 0.05, 0.1)) };

// play poses for the racket hand (right-handed, the eye at EYE looking at -Z)
const PLAY = {
  // ready: hand at the waist in front, racket up and forward across the body
  ready: { p: v(0.16, 1.02, -0.36), q: gripQuat(v(0.25, -0.5, 1), v(0.85, 0.3, 0.2)), look: v(0.12, 1.05, -0.45) },
  // forehand take-back: hand at shoulder height out to the right and back
  forehand: { p: v(0.55, 1.28, 0.02), q: gripQuat(v(-0.55, -0.45, 0.6), v(0.3, 0.9, -0.2)), look: v(0.55, 1.3, -0.1) },
  // backhand take-back: hand by the left hip, back of the hand to the net
  backhand: { p: v(-0.3, 1.02, -0.12), q: gripQuat(v(0.7, 0.2, 0.6), v(0.1, 0.25, -1)), look: v(-0.3, 1.02, -0.3) },
  // serve trophy: hand by the right ear, elbow down-out, racket up behind
  trophy: { p: v(0.28, 1.72, 0.05), q: gripQuat(v(0.3, -1, 0.35), v(0.2, 0.2, -1)), look: v(0.32, 1.76, -0.1) },
};

if (set === 'main') {
  cell('racket hand, first person', (s) => racketHand(s, 'right', R_READY.p, R_READY.q), EYE, v(0.2, 1.2, -0.42), 55);
  cell('racket hand, close', (s) => racketHand(s, 'right', R_READY.p, R_READY.q), v(0.42, 1.28, -0.12), R_READY.p, 40);
  cell('palm side of the grip', (s) => racketHand(s, 'right', R_READY.p, R_READY.q), v(0.02, 1.18, -0.62), R_READY.p, 40);
  cell('off hand with the ball', (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'hold'), EYE, v(-0.2, 1.15, -0.45), 45);
  cell('off hand open', (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'open'), EYE, v(-0.2, 1.15, -0.45), 45);
  cell('off hand, side', (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'hold'), v(-0.5, 1.22, -0.48), L_PALM_UP.p, 40);
  cell('wrist end', (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'open'), v(-0.24, 1.25, -0.08), v(-0.2, 1.17, -0.3), 40);
  cell('left-handed: racket + off hand', (s) => {
    racketHand(s, 'left', L_READY.p, L_READY.q);
    offHand(s, 'right', R_PALM_UP.p, R_PALM_UP.q, 'hold');
  }, EYE, v(0, 1.15, -0.42), 70);
  cell('back of the racket hand', (s) => racketHand(s, 'right', R_READY.p, R_READY.q), v(0.55, 1.35, -0.4), R_READY.p, 40);
} else if (set === 'angles') {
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
  ];
  for (const [label, d] of dirs) cell(label, (s) => racketHand(s, 'right', P, Q), P.clone().addScaledVector(d.normalize(), 0.42), P, 40);
  cell('trophy: from the eye', (s) => racketHand(s, 'right', PLAY.trophy.p, PLAY.trophy.q), EYE, PLAY.trophy.look, 75);
  cell('backhand: from the eye', (s) => racketHand(s, 'right', PLAY.backhand.p, PLAY.backhand.q), EYE, PLAY.backhand.look, 75);
  // serve contact: arm straight up, racket up, looking up at it
  cell('serve contact: looking up', (s) => racketHand(s, 'right', v(0.18, 2.3, -0.3), gripQuat(v(-0.05, -1, 0.15), v(0.95, 0, 0.3))), EYE, v(0.2, 2.45, -0.5), 75);
} else if (set === 'strip' || set === 'cup') {
  const steps = [0, 0.25, 0.5, 0.75, 1];
  const pose = set === 'cup' ? 'hold' : 'open';
  const opts = (k) => (set === 'cup' ? { cup: k, input: { trigger: 0, squeeze: 0 } } : { input: { trigger: k, squeeze: k } });
  const name = (k) => (set === 'cup' ? `cup ${Math.round(k * 100)} %` : `trigger = squeeze = ${k}`);
  for (const k of steps) cell(name(k), (s) => offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, pose, opts(k)), EYE, v(-0.2, 1.15, -0.45), 32);
  for (const k of steps) cell(`${name(k)}, side`, (s) => offHand(s, 'left', L_SHAKE.p, L_SHAKE.q, pose, opts(k)), v(-0.62, 1.2, -0.5), L_SHAKE.p, 30);
} else if (set === 'play') {
  for (const [k, P] of Object.entries(PLAY)) cell(`${k}: from the eye`, (s) => racketHand(s, 'right', P.p, P.q), EYE, P.look, 70);
  // looking straight down the forearm at the racket hand (the worst case)
  cell('ready: down the forearm', (s) => racketHand(s, 'right', PLAY.ready.p, PLAY.ready.q), EYE.clone().lerp(PLAY.ready.p, 0.45), PLAY.ready.p, 45);
  cell('ready: trigger + grip held', (s) => racketHand(s, 'right', PLAY.ready.p, PLAY.ready.q, { input: { trigger: 1, squeeze: 1 } }), EYE.clone().lerp(PLAY.ready.p, 0.45), PLAY.ready.p, 45);
} else if (set === 'tones') {
  for (const tone of Object.keys(HAND_TONES)) {
    cell(tone, (s) => {
      offHand(s, 'left', L_PALM_UP.p, L_PALM_UP.q, 'open', { tone });
      racketHand(s, 'right', R_READY.p, R_READY.q, { tone });
    }, EYE, v(0, 1.15, -0.42), 62);
  }
} else if (set === 'lefty') {
  const mir = (P) => ({ p: v(-P.p.x, P.p.y, P.p.z), q: new THREE.Quaternion(P.q.x, -P.q.y, -P.q.z, P.q.w) });
  cell('lefty: ready, ball in the right hand', (s) => {
    racketHand(s, 'left', L_READY.p, L_READY.q);
    offHand(s, 'right', R_PALM_UP.p, R_PALM_UP.q, 'hold');
  }, EYE, v(0, 1.15, -0.42), 70);
  cell('lefty: off hand open', (s) => {
    racketHand(s, 'left', L_READY.p, L_READY.q);
    offHand(s, 'right', R_PALM_UP.p, R_PALM_UP.q, 'open');
  }, EYE, v(0, 1.15, -0.42), 70);
  cell('lefty: off hand fist', (s) => {
    racketHand(s, 'left', L_READY.p, L_READY.q);
    offHand(s, 'right', R_PALM_UP.p, R_PALM_UP.q, 'open', { input: { trigger: 1, squeeze: 1 } });
  }, EYE, v(0, 1.15, -0.42), 70);
  // the mirrored play poses: a mirror in world x maps a right grip to a left one
  for (const k of ['ready', 'backhand', 'trophy']) {
    const P = PLAY[k];
    const m = mir(P);
    // mirroring the frame flips handedness: rebuild a proper left grip basis
    const Y = new THREE.Vector3(0, 1, 0).applyQuaternion(P.q);
    const X = new THREE.Vector3(1, 0, 0).applyQuaternion(P.q);
    const q = gripQuat(v(-Y.x, Y.y, Y.z), v(X.x, -X.y, -X.z));
    cell(`lefty ${k}: from the eye`, (s) => racketHand(s, 'left', m.p, q), EYE, v(-P.look.x, P.look.y, P.look.z), 70);
  }
}

const only = params.has('only') ? Number(params.get('only')) : -1;
if (only >= 0) cells.splice(0, cells.length, cells[only]);
const labels = document.getElementById('labels');
function layout() {
  const n = cells.length;
  const cols = Number(params.get('cols')) || (n === 10 ? 5 : Math.min(3, n));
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

// ?gl=1: after the first frames (programs linked, buffers and textures up),
// count every upload and link while the hands squeeze, open, cup and change
// tone: the game must see none of these mid-rally.
const GL = params.get('gl') === '1';
const glCount = { bufferData: 0, bufferSubData: 0, tex: 0, links: 0, armed: false };
if (GL) {
  const gl = renderer.getContext();
  const wrap = (fn, key) => {
    const orig = gl[fn].bind(gl);
    gl[fn] = (...a) => {
      if (glCount.armed) glCount[key]++;
      return orig(...a);
    };
  };
  wrap('bufferData', 'bufferData');
  wrap('bufferSubData', 'bufferSubData');
  for (const fn of ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D']) wrap(fn, 'tex');
  wrap('linkProgram', 'links');
  window.__gl = glCount;
}

let frameNo = 0;
function frame() {
  frameNo++;
  if (GL && frameNo === 3) glCount.armed = true;
  if (GL && frameNo > 3) {
    // animate every hand through its inputs, the cup and the tones
    const t = (frameNo % 90) / 90;
    const k = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
    const tones = Object.keys(HAND_TONES);
    for (const h of hands) {
      const rig = h.userData.rig;
      rig.setInput(k, 1 - k, frameNo % 40 < 20);
      rig.setHolding(frameNo % 60 < 30);
      rig.update(1 / 72);
      if (frameNo % 45 === 0) setHandTone(h, tones[(frameNo / 45) % tones.length]);
    }
  }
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

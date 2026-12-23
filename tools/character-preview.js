// Character preview: renders the procedural player on a patch of court.
//
//   ?clip=forehand|backhand|slice|forehandVolley|backhandVolley|overhead|serve
//         |run|shuffle|crossover|backpedal|dropstep|walk|ready|idle|split
//         |celebrate|dejected|loop        (default loop: scripted rally)
//   &t=-0.3      freeze at this time (s, relative to contact; locomotion: s into the move)
//   &strip=-0.7,-0.45,0,0.3   filmstrip of frozen frames in one image
//   &y=0.9 &dx=0.1 &dz=-0.1   contact height and side/forward offsets from nominal
//   &cam=tq|side|left|front|back|top|recv (recv: the receiver's eye 24 m away, Quest 3 pixels)   &hand=right|left   &spin=0.5 &power=0.75
//   &size=320 (tile px)  &cols=4  &trail=0 (hide racket-head path)
//   &t0=-0.3     start the stroke late (rushed) at this time
//   &racket=real use createRacketMesh() from src/racket/racketModel.js
//   &close=hit|off|head|feet|waist|shoulder|shoulderOff  close-up camera on that part (&dist=0.7 m)
//   &kit=white|red|far|near  alternative colour sets (far / near: the game's players)
//   &ppd=25  camera field of view for that many pixels per degree (Quest 3: ~25)
//   round 6 (between points, src/ai/aiPlayer.js ROUTINE / REACT / EXERTION):
//   &react=fist|racketUp|quiet|apology|crowd (celebrate) or
//          slump|lookUp|strings|knees|armsOut|swipe (dejected): the reaction
//   &exert=0..1  breathing load      &bounces=1..5  serveReady: the routine's bounces
//   ?clip=receive  the receiver waiting: weight shifts, an adjusting step,
//          the split step at t = 3.2 s as the server strikes
//
// Frozen frames are simulated from scratch at a fixed 1/120 s step, so a
// capture is deterministic. window.__ready is set once the frame is drawn.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { PlayerBody } from '../src/character/playerBody.js';
import { STROKES, BODY, strokeStart, contactPointFor, forwardOf, hittingSideOf } from '../src/character/strokeSpec.js';
import { DIM } from '../src/character/skeleton.js';

window.__errors = [];
window.addEventListener('error', (e) => window.__errors.push(String(e.message)));

const q = new URLSearchParams(location.search);
const clip = q.get('clip') || 'rally';
const hand = q.get('hand') === 'left' ? 'left' : 'right';
const camName = q.get('cam') || 'tq';
const strip = q.get('strip') ? q.get('strip').split(',').map(Number) : null;
const tFreeze = q.has('t') ? Number(q.get('t')) : null;
const yQ = q.has('y') ? Number(q.get('y')) : null;
const dxQ = Number(q.get('dx') || 0);
const dzQ = Number(q.get('dz') || 0);
const spinQ = q.has('spin') ? Number(q.get('spin')) : null;
const powerQ = q.has('power') ? Number(q.get('power')) : 0.75;
const showTrail = q.get('trail') !== '0';
const tile = Number(q.get('size') || 320);
const cols = Number(q.get('cols') || 4);
const DT = 1 / 120;
const STROKE_TYPES = Object.keys(STROKES);
// &racket=real uses the racket worker's mesh (src/racket/racketModel.js) when present
let makeRacket = null;
if (q.get('racket') === 'real') {
  try {
    const mod = await import('../src/racket/racketModel.js');
    makeRacket = () => mod.createRacketMesh();
  } catch (e) {
    console.warn('racketModel.js not available, using the built-in racket', e);
  }
}
const KITS = {
  white: { shirt: 0xf4f4f2, shorts: 0x1c2a4a, cap: 0x1c2a4a, wristband: 0x1c2a4a, shoeAccent: 0x1c2a4a, skin: 0xb98463, hair: 0x1d1612, racket: 0xc23b2a },
  red: { shirt: 0xc8202a, shorts: 0x18181c, cap: 0xf4f4f2, wristband: 0x18181c, socks: 0x18181c, shoes: 0x202024, sole: 0xe8e8e8, skin: 0x8d5a3c, hair: 0x120c08 },
  // (polish pass 2) the game's two players (src/game/presenter.js FAR_KIT / NEAR_KIT)
  far: { shirt: 0xe4553f, shorts: 0x23262e, skin: 0xc68a62, hair: 0x2b1d14, shoes: 0xf2f2f2, cap: 0xf4f1ea, racket: 0x202227 },
  near: { shirt: 0x1f4fa8, shorts: 0xf3f3f1, skin: 0xe0b08a, hair: 0x6b4a2b, shoes: 0xf6f6f6, racket: 0x1a1c20 },
};
const kit = KITS[q.get('kit')] || {};
const closeQ = q.get('close');
const distQ = Number(q.get('dist') || 0.7);
const newBody = () => new PlayerBody({ handed: hand, colors: kit, racketMesh: makeRacket ? makeRacket() : null });

// --- scene -----------------------------------------------------------------------
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
app.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9ec4e6);
scene.add(new THREE.HemisphereLight(0xdfefff, 0x5b6b4a, 1.15));
const sun = new THREE.DirectionalLight(0xfff2dd, 2.0);
sun.position.set(-4, 9, 5);
scene.add(sun);
{
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshLambertMaterial({ color: 0x2f5f9e }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const grid = new THREE.GridHelper(20, 20, 0xffffff, 0xbfd0e8);
  grid.material.opacity = 0.25;
  grid.material.transparent = true;
  grid.position.y = 0.002;
  scene.add(grid);
  const line = new THREE.Mesh(new THREE.PlaneGeometry(12, 0.05), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  line.rotation.x = -Math.PI / 2;
  line.position.set(0, 0.003, 0.5);
  scene.add(line);
}
const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 100);
const ballMat = new THREE.MeshLambertMaterial({ color: 0xd9f23a, emissive: 0x303a00 });
const contactBall = new THREE.Mesh(new THREE.SphereGeometry(0.0335, 16, 12), ballMat);
scene.add(contactBall);
const tossBall = new THREE.Mesh(new THREE.SphereGeometry(0.0335, 16, 12), ballMat);
scene.add(tossBall);

function setCamera(name, focus, body) {
  const f = focus;
  const presets = {
    tq: [-2.9, 1.65, 3.4],
    side: [-4.6, 1.3, 0.25],
    left: [4.6, 1.3, 0.25],
    front: [0, 1.45, 4.8],
    back: [0, 1.7, -4.8],
    top: [0.01, 4.2, 0.4],
  };
  if (name === 'recv') {
    // round 8: the receiver's eye 24 m away at a Quest 3's ~25 px per degree (a 320 px tile: 12.8 deg)
    camera.position.set(f.x, 1.7, f.z + 24);
    camera.fov = (Number(q.get('size') || 320) / 25) * (q.get('fov') ? Number(q.get('fov')) / 12.8 : 1);
    camera.updateProjectionMatrix();
    camera.lookAt(f.x, clip === 'serve' ? 1.6 : 1.0, f.z);
    return;
  }
  const p = presets[name] || presets.tq;
  const s = hand === 'left' && name !== 'front' && name !== 'back' && name !== 'top' ? -1 : 1;
  const tall = clip === 'serve' || clip === 'overhead' ? 1.3 : 1;
  const lookY = name === 'top' ? 0 : clip === 'serve' || clip === 'overhead' ? 1.45 : 1.05;
  camera.position.set(f.x + s * p[0] * tall, p[1] * (tall > 1 ? 1.12 : 1), f.z + p[2] * tall);
  camera.lookAt(f.x, lookY, f.z + (name === 'top' ? 0.4 : 0.15));
  if (closeQ && body) {
    // close-up: same viewing direction as the preset, aimed at one body part
    const t = closeTarget(body, closeQ);
    const dir = new THREE.Vector3(s * p[0], p[1] - 1.05, p[2]).normalize();
    camera.position.copy(t).addScaledVector(dir, distQ);
    camera.lookAt(t);
  }
  // &ppd=25: the headset's pixel density (degrees of view per tile)
  if (q.get('ppd')) {
    camera.fov = Number(q.get('w') || 640) / Number(q.get('ppd'));
    camera.updateProjectionMatrix();
  }
}

function closeTarget(body, part) {
  const B = body.bones;
  const w = (i) => B[i].getWorldPosition(new THREE.Vector3());
  // bone order: see BONE in src/character/skeleton.js
  if (part === 'hit') return w(7).lerp(body.racket.getWorldPosition(new THREE.Vector3()), 0.25);
  if (part === 'off') return w(10).add(new THREE.Vector3(0, 0, 0)).lerp(w(9), -0.25);
  if (part === 'head') return w(4).add(new THREE.Vector3(0, 0.08, 0));
  if (part === 'feet') return w(13).lerp(w(16), 0.5).setY(0.1);
  if (part === 'waist') return w(1);
  if (part === 'hands') return w(7).lerp(w(10), 0.5);
  // (polish pass 2) the shoulders: hitting / off
  if (part === 'shoulder') return w(5);
  if (part === 'shoulderOff') return w(8);
  return w(2);
}

// --- poses -----------------------------------------------------------------------
function makePose() {
  return {
    side: 'far',
    handed: hand,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    yaw: 0,
    lookAt: new THREE.Vector3(0, 1.0, 12),
    action: 'ready',
    stroke: null,
    splitStep: null,
    ballInHand: false,
    reaction: q.get('react') || '',
    exertion: Number(q.get('exert') || 0),
    bounces: Number(q.get('bounces') || 3),
  };
}

function contactFor(type, pose, yContact) {
  const c = BODY.contact[type];
  const C = contactPointFor(type, pose.position, pose.yaw, hand, yContact ?? c.idealY);
  C.addScaledVector(hittingSideOf(pose.yaw, hand), dxQ).addScaledVector(forwardOf(pose.yaw), dzQ);
  return C;
}

function strokeFor(type, C) {
  const ts = spinQ ?? (type === 'slice' ? -0.7 : type.endsWith('Volley') ? -0.2 : type === 'serve' ? 0.2 : 0.55);
  const dir = new THREE.Vector3(0.12, type === 'serve' ? -0.12 : type === 'slice' ? 0.06 : 0.12, 1).normalize();
  return { type, contactPoint: C, t: strokeStart(type), swingDir: dir, topspin: ts, power: powerQ };
}

function run(body, pose, seconds, fn) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    if (fn) fn(i * DT);
    body.update(DT, pose);
  }
}

// Ball state for the serve toss: held until release, then ballistic to contact.
function serveBall(body, stroke, release, out) {
  const t = stroke.t;
  if (t < -STROKES.serve.release) return body.tossHand(out);
  const T = STROKES.serve.release;
  const tt = t + T;
  const v = new THREE.Vector3().subVectors(stroke.contactPoint, release).multiplyScalar(1 / T);
  v.y += 0.5 * 9.81 * T;
  return out.copy(release).addScaledVector(v, tt).add(new THREE.Vector3(0, -0.5 * 9.81 * tt * tt, 0));
}

// Hand lab (?clip=handlab&view=palm|side|back): the hand shapes of both hands
// in every pose, unskinned, with the handle they wrap and the ball they cup.
function handLab() {
  const body = newBody();
  const g = body.mesh.geometry;
  const idx = g.index.array;
  const col = g.attributes.color.array;
  const lab = new THREE.Group();
  const poses = ['grip', 'open', 'cup'];
  body.hands.forEach((H, row) => {
    const tris = [];
    for (let i = 0; i < idx.length; i += 3) {
      if (idx[i] >= H.from && idx[i] < H.to) tris.push(idx[i] - H.from, idx[i + 1] - H.from, idx[i + 2] - H.from);
    }
    poses.forEach((pose, c) => {
      const hg = new THREE.BufferGeometry();
      hg.setAttribute('position', new THREE.Float32BufferAttribute(H.shapes[pose].pos, 3));
      hg.setAttribute('normal', new THREE.Float32BufferAttribute(H.shapes[pose].nrm, 3));
      hg.setAttribute('color', new THREE.Float32BufferAttribute(col.slice(H.from * 3, H.to * 3), 3));
      hg.setIndex(tris);
      const m = new THREE.Mesh(hg, new THREE.MeshLambertMaterial({ vertexColors: true }));
      const cell = new THREE.Group();
      cell.add(m);
      if (pose === 'cup') {
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.0335, 20, 14), ballMat);
        b.position.set(...DIM.ballInHand);
        cell.add(b);
      }
      if (pose === 'grip') {
        const t = H.side > 0 ? -1 : 1;
        const a = (H.side > 0 ? 54 : 66) * (Math.PI / 180);
        const h = new THREE.Mesh(new THREE.CylinderGeometry(0.0165, 0.0165, 0.22, 8), new THREE.MeshLambertMaterial({ color: 0xf0f0ea }));
        h.position.set(...DIM.palm);
        h.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(t * Math.sin(a), Math.cos(a), 0));
        cell.add(h);
      }
      cell.position.set((c - 1) * 0.24, 1.0 + (0.5 - row) * 0.26, 0);
      lab.add(cell);
    });
  });
  const view = q.get('view') || 'palm';
  const rot = { palm: 0, back: Math.PI, side: Math.PI / 2, side2: -Math.PI / 2, top: 0 }[view] ?? 0;
  lab.children.forEach((cell) => {
    cell.rotation.y = rot;
    if (view === 'top') cell.rotation.x = Math.PI / 2;
  });
  scene.add(lab);
  const size = Number(q.get('w') || 720);
  renderer.setSize(size, size);
  camera.aspect = 1;
  camera.fov = 20;
  camera.updateProjectionMatrix();
  // &lx &ly &ld: look at (lx, ly) from distance ld (zoom into one cell)
  const lx = Number(q.get('lx') || 0);
  const ly = Number(q.get('ly') || 1.0);
  camera.position.set(lx, ly, Number(q.get('ld') || 2.1));
  camera.lookAt(lx, ly, 0);
  renderer.render(scene, camera);
  window.__ready = true;
}

// Simulates `clip` to time t from scratch. Returns {body, focus, ball?, trail?}
function simulate(clipName, t) {
  if (clipName === 'rally') return simulateRally(t);
  const body = newBody();
  const pose = makePose();
  run(body, pose, 0.6);
  const res = { body, pose, ball: null, toss: null };
  if (clipName === 'rally') return simulateRally(t);
  if (STROKE_TYPES.includes(clipName)) {
    const type = clipName;
    const C = contactFor(type, pose, yQ);
    res.ball = C;
    if (type === 'serve') {
      pose.action = 'serve';
      pose.ballInHand = true;
      run(body, pose, 1.0);
    } else pose.action = 'stroke';
    pose.lookAt.copy(C);
    const s = strokeFor(type, C);
    pose.stroke = s;
    const start = q.has('t0') ? Number(q.get('t0')) : strokeStart(type);
    const n = Math.round((t - start) / DT);
    const release = new THREE.Vector3();
    for (let i = 0; i <= n; i++) {
      s.t = i === n ? t : start + i * DT;
      if (type === 'serve' && s.t <= -STROKES.serve.release + 1e-9) body.tossHand(release);
      body.update(DT, pose);
      if (s.t >= STROKES[type].follow) pose.stroke = null;
    }
    if (type === 'serve') {
      res.toss = serveBall(body, s, release, new THREE.Vector3());
      pose.lookAt.copy(res.toss);
    }
    return res;
  }
  const loco = {
    run: { v: [0, 0, 4.2] },
    shuffle: { v: [1.8, 0, 0] },
    crossover: { v: [3.9, 0, 0] },
    backpedal: { v: [0, 0, -1.4] },
    dropstep: { v: [0.4, 0, -3.2] },
    walk: { v: [0, 0, 1.25], action: 'walk' },
  }[clipName];
  if (loco) {
    // the body's hitting side is world -x for a right-hander facing +z
    const sx = hand === 'right' ? -1 : 1;
    pose.action = loco.action || 'move';
    const target = new THREE.Vector3(loco.v[0] * sx, 0, loco.v[2]);
    run(body, pose, Math.max(0, t), (tt) => {
      const k = Math.min(1, tt / 0.45);
      pose.velocity.copy(target).multiplyScalar(k);
      pose.position.addScaledVector(pose.velocity, DT);
      pose.lookAt.set(pose.position.x * 0.5, 1.0, 12);
    });
    return res;
  }
  if (clipName === 'receive') {
    // waiting for the serve (the brain's ADJUST step out and back, the
    // server's toss watched, the split step landing on its contact)
    pose.action = 'ready';
    const server = new THREE.Vector3(1.5, 1.6, 23.8);
    run(body, pose, Math.max(0, t), (tt) => {
      const ph = (tt - 0.8) / 2.3;
      const x0 = pose.position.x;
      pose.position.x = ph > 0 && tt < 2.9 ? (hand === 'right' ? -1 : 1) * 0.11 * Math.sin(Math.PI * (ph - Math.floor(ph))) : 0;
      pose.velocity.set((pose.position.x - x0) / DT, 0, 0);
      const tossT = tt - 2.2;
      pose.lookAt.copy(server);
      if (tossT > 0) pose.lookAt.y = 1.6 + Math.min(1.4, 6 * tossT - 4.9 * tossT * tossT * 1.6);
      pose.splitStep = tt >= 3.02 && tt < 3.52 ? tt - 3.02 : null;
    });
    return res;
  }
  if (clipName === 'split') {
    pose.action = 'ready';
    run(body, pose, Math.max(0, t), (tt) => {
      pose.splitStep = tt;
    });
    return res;
  }
  pose.action = { ready: 'ready', idle: 'idle', celebrate: 'celebrate', dejected: 'dejected', serveReady: 'serve' }[clipName] || 'ready';
  pose.ballInHand = clipName === 'serveReady';
  run(body, pose, Math.max(0.05, t ?? 1.2));
  if (pose.ballInHand) res.toss = body.tossHand(new THREE.Vector3());
  return res;
}

// Racket-head path over a whole stroke (for the trail line)
function trailFor(type) {
  const body = newBody();
  const pose = makePose();
  run(body, pose, 0.6);
  const C = contactFor(type, pose, yQ);
  if (type === 'serve') {
    pose.action = 'serve';
    run(body, pose, 1.0);
  } else pose.action = 'stroke';
  const s = strokeFor(type, C);
  pose.stroke = s;
  const pts = [];
  const start = strokeStart(type);
  const end = STROKES[type].follow;
  for (let tt = start; tt <= end; tt += DT) {
    s.t = tt;
    body.update(DT, pose);
    pts.push(body.racketHead(new THREE.Vector3()));
  }
  body.dispose();
  const g = new THREE.BufferGeometry().setFromPoints(pts);
  return new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xff5533 }));
}

function stage(res) {
  scene.add(res.body.group);
  contactBall.visible = !!res.ball;
  if (res.ball) contactBall.position.copy(res.ball);
  tossBall.visible = !!res.toss;
  if (res.toss) tossBall.position.copy(res.toss);
}

const labels = document.getElementById('labels');
function label(text, x, y) {
  const d = document.createElement('div');
  d.className = 'lbl';
  d.textContent = text;
  d.style.left = `${x + 6}px`;
  d.style.top = `${y + 6}px`;
  labels.appendChild(d);
}

function focusOf(res) {
  return new THREE.Vector3(res.pose.position.x, 0, res.pose.position.z);
}

// --- scripted rally ------------------------------------------------------------------
// A fixed, deterministic PlayerPose script: ready -> split step -> move ->
// stroke (contact on the planned spot) -> recover, through several strokes.
// Used by the real-time loop and by frozen frames (?clip=rally&t=...).
const SX = hand === 'right' ? -1 : 1; // world x of the hitting side (player faces +z)
const RALLY = (() => {
  const items = [
    { type: 'forehand', dx: 1.8, dz: 0, y: 0.95, dur: 2.9 },
    { type: 'backhand', dx: -2.2, dz: -0.3, y: 0.85, dur: 2.9 },
    { type: 'forehand', dx: 0.6, dz: 1.0, y: 1.25, dur: 2.4 },
    { type: 'slice', dx: -2.6, dz: -0.6, y: 0.55, dur: 2.6 },
    { type: 'forehandVolley', dx: 1.2, dz: 2.0, y: 1.2, dur: 2.2 },
    { type: 'backhandVolley', dx: -1.0, dz: 0.4, y: 1.1, dur: 2.2 },
    { type: 'overhead', dx: 0.3, dz: -1.8, y: 2.6, dur: 2.8 },
    { type: 'serve', dx: 0, dz: 0, y: BODY.contact.serve.idealY, dur: 4.2 },
  ];
  let t = 0;
  for (const it of items) {
    it.start = t;
    t += it.dur;
  }
  return { items, period: t };
})();

const _home = new THREE.Vector3();
function scriptPose(time, pose, state) {
  const T = time % RALLY.period;
  const it = RALLY.items.find((x) => T >= x.start && T < x.start + x.dur);
  const lt = T - it.start;
  const home = _home.set(0, 0, 0);
  // where this point's ball is met
  const spot = new THREE.Vector3(SX * it.dx, 0, it.dz);
  const side = BODY.contact[it.type].side;
  pose.splitStep = null;
  pose.ballInHand = false;
  pose.lookAt.set(0, 1.0, 12);
  if (it.type === 'serve') {
    pose.velocity.set(0, 0, 0);
    pose.position.lerp(home, 0.2);
    if (lt < 1.2) {
      pose.action = 'serve';
      pose.ballInHand = true;
      pose.stroke = null;
    } else {
      pose.action = 'serve';
      const C = contactPointFor('serve', home, 0, hand, it.y);
      if (!state.s || state.s.type !== 'serve') state.s = strokeFor('serve', C);
      state.s.t = strokeStart('serve') + (lt - 1.2);
      pose.ballInHand = state.s.t < -STROKES.serve.release;
      pose.stroke = state.s.t < STROKES.serve.follow ? state.s : null;
      if (!pose.stroke) pose.action = 'ready';
      pose.lookAt.copy(C).setY(C.y + 0.4);
    }
    return;
  }
  const contactT = 1.6; // contact time within the item
  const start = strokeStart(it.type);
  const moveFrom = 0.35;
  const moveTo = contactT - 0.42; // arrive ~0.4 s before contact (set step)
  if (lt < 0.2) {
    pose.action = 'ready';
    pose.stroke = null;
    pose.velocity.set(0, 0, 0);
  } else if (lt < moveFrom) {
    pose.action = 'ready';
    pose.splitStep = lt - 0.2;
  }
  // the feet go where the contact needs them
  const target = spot;
  if (lt >= moveFrom && lt < moveTo) {
    const u = (lt - moveFrom) / (moveTo - moveFrom);
    const k = 0.5 - 0.5 * Math.cos(Math.PI * u);
    const prev = state.from || (state.from = pose.position.clone());
    const p = new THREE.Vector3().lerpVectors(prev, target, k);
    pose.velocity.subVectors(p, pose.position).divideScalar(1 / 120);
    pose.position.copy(p);
    pose.action = 'move';
  } else if (lt >= moveTo && lt < contactT + 0.6) {
    pose.velocity.multiplyScalar(0.8);
  }
  const st = lt - contactT;
  if (st >= start && st < STROKES[it.type].follow) {
    if (!state.s || state.s.type !== it.type || state.item !== it) {
      const C = contactPointFor(it.type, target, 0, hand, it.y);
      state.s = strokeFor(it.type, C);
      state.item = it;
    }
    state.s.t = st;
    pose.stroke = state.s;
    pose.action = 'stroke';
    pose.lookAt.copy(state.s.contactPoint);
  } else if (st >= STROKES[it.type].follow) {
    pose.stroke = null;
    // recover to the middle
    pose.action = 'move';
    const r = Math.min(1, (st - STROKES[it.type].follow) / 0.9);
    const k = 0.5 - 0.5 * Math.cos(Math.PI * r);
    const back = state.back || (state.back = pose.position.clone());
    const p = new THREE.Vector3().lerpVectors(back, home, k);
    pose.velocity.subVectors(p, pose.position).divideScalar(1 / 120);
    pose.position.copy(p);
    if (r >= 1) {
      pose.action = 'ready';
      pose.velocity.set(0, 0, 0);
    }
  }
  if (lt < moveFrom) {
    state.from = null;
    state.back = null;
  }
  if (st < STROKES[it.type].follow) state.back = null;
  if (lt >= moveTo) state.from = null;
}

function simulateRally(t) {
  const body = newBody();
  const pose = makePose();
  const state = {};
  const n = Math.round(t / DT);
  for (let i = 0; i <= n; i++) {
    scriptPose(i * DT, pose, state);
    body.update(DT, pose);
  }
  return { body, pose, ball: pose.stroke ? pose.stroke.contactPoint : null, toss: null };
}

function loopMode() {
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();
  const body = newBody();
  scene.add(body.group);
  const pose = makePose();
  const state = {};
  const controls = new OrbitControls(camera, renderer.domElement);
  camera.position.set(-3.5, 2.4, 6.5);
  controls.target.set(0, 1, 0);
  controls.update();
  let time = 0;
  let acc = 0;
  const clock = new THREE.Clock();
  function tick() {
    acc += Math.min(0.1, clock.getDelta());
    while (acc >= DT) {
      acc -= DT;
      time += DT;
      scriptPose(time, pose, state);
      body.update(DT, pose);
    }
    contactBall.visible = !!pose.stroke;
    if (pose.stroke) contactBall.position.copy(pose.stroke.contactPoint);
    controls.target.lerp(new THREE.Vector3(pose.position.x, 1, pose.position.z), 0.05);
    controls.update();
    renderer.render(scene, camera);
    info.textContent = `${pose.action} ${pose.stroke ? pose.stroke.type + ' t=' + pose.stroke.t.toFixed(2) : ''}`;
    requestAnimationFrame(tick);
  }
  window.__ready = true;
  tick();
}

// --- modes -------------------------------------------------------------------------
const info = document.getElementById('info');
function main() {
  if (clip === 'handlab') return handLab();
  if (strip) {
    const rows = Math.ceil(strip.length / cols);
    const W = cols * tile;
    const Hh = rows * tile;
    renderer.setSize(W, Hh);
    camera.aspect = 1;
    camera.updateProjectionMatrix();
    const trail = STROKE_TYPES.includes(clip) && showTrail ? trailFor(clip) : null;
    if (trail) scene.add(trail);
    renderer.setScissorTest(true);
    strip.forEach((t, i) => {
      const res = simulate(clip, t);
      stage(res);
      setCamera(camName, focusOf(res), res.body);
      const x = (i % cols) * tile;
      const y = Math.floor(i / cols) * tile;
      renderer.setViewport(x, Hh - y - tile, tile, tile);
      renderer.setScissor(x, Hh - y - tile, tile, tile);
      renderer.render(scene, camera);
      label(`${clip} t=${t}`, x, y);
      res.body.dispose();
    });
    info.textContent = `${clip} ${camName} ${hand} y=${yQ ?? 'ideal'} calls/frame≈${renderer.info.render.calls}`;
    window.__ready = true;
  } else if (tFreeze !== null || (clip !== 'loop' && clip !== 'rally')) {
    const size = Number(q.get('w') || 640);
    renderer.setSize(size, Number(q.get('h') || size));
    camera.aspect = size / Number(q.get('h') || size);
    camera.updateProjectionMatrix();
    const res = simulate(clip, tFreeze ?? 0);
    stage(res);
    if (STROKE_TYPES.includes(clip) && showTrail) scene.add(trailFor(clip));
    setCamera(camName, focusOf(res), res.body);
    const controls = new OrbitControls(camera, renderer.domElement);
    if (closeQ) controls.target.copy(closeTarget(res.body, closeQ));
    else controls.target.set(focusOf(res).x, 1.05, focusOf(res).z);
    controls.update();
    const draw = () => {
      renderer.render(scene, camera);
      info.textContent = `${clip} t=${tFreeze ?? 0} draw calls ${renderer.info.render.calls}  tris ${renderer.info.render.triangles}`;
    };
    controls.addEventListener('change', draw);
    draw();
    window.__info = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, bodyTriangles: res.body.triangles };
    window.__ready = true;
  } else {
    loopMode();
  }
}
main();

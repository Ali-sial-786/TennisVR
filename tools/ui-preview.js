// Dev-only preview for the UI + audio modules: draws the scoreboard, callout
// and VR menu canvases, renders them in a small three.js court scene (one
// view at Quest 3 pixel density to judge legibility from the far baseline)
// and analyses every synthesised sound with an OfflineAudioContext.
// Open /tools/ui-preview.html on the Vite dev server.
import * as THREE from 'three';
import { Scoreboard } from '../src/ui/scoreboard.js';
import { Callout } from '../src/ui/callout.js';
import { VRMenu } from '../src/ui/vrMenu.js';
import { GameAudio } from '../src/audio/audio.js';
import { DEFAULT_SETTINGS, formatSetting } from '../src/ui/settings.js';

const $ = (id) => document.getElementById(id);
const names = { near: 'YOU', far: 'CPU' };

// ------------------------------------------------------------ 2D canvases --
const midMatch = {
  sets: [[6, 4], [3, 4]],
  points: { near: '30', far: '15' },
  server: 'far',
  serveSide: 'ad',
  isTiebreak: false,
  isOver: false,
  winner: null,
  setsWon: { near: 1, far: 0 },
};
const tiebreak = {
  sets: [[6, 6]],
  points: { near: '5', far: '4' },
  server: 'near',
  serveSide: 'ad',
  isTiebreak: true,
  isOver: false,
  winner: null,
  setsWon: { near: 0, far: 0 },
};
const over = { sets: [[6, 3], [4, 6], [7, 6]], points: { near: '0', far: '0' }, server: null, serveSide: 'deuce', isTiebreak: false, isOver: true, winner: 'near', setsWon: { near: 2, far: 1 } };

const sb1 = new Scoreboard({ canvas: $('sb1') });
sb1.set(midMatch, { names, info: 'Serve 187 km/h', sub: 'Rally 7', mode: 'match' });
sb1.draw();
const sb2 = new Scoreboard({ canvas: $('sb2') });
sb2.set(tiebreak, { names, info: 'Set point', sub: 'Rally 12', mode: 'match' });
sb2.draw();
const sb3 = new Scoreboard({ canvas: $('sb3') });
sb3.set(over, { names, info: '', sub: '2 h 03', mode: 'match' });
sb3.draw();
const sb4 = new Scoreboard({ canvas: $('sb4') });
sb4.set(null, { names, info: 'Best rally 23 shots', sub: 'Rally 7', mode: 'rally' });
sb4.draw();

const calloutSamples = [
  ['OUT', { color: '#ff5c50' }],
  ['ACE', { sub: '187 km/h', color: '#d9f23e' }],
  ['DEUCE', {}],
  ['GAME', { sub: 'CPU leads 4–3', color: '#ffffff' }],
];
calloutSamples.forEach(([text, opts], i) => {
  const c = new Callout({ canvas: $(`co${i + 1}`) });
  c.show(text, opts);
});

// ---------------------------------------------------------------- 3D scene --
function makeScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x7fa8d8);
  scene.fog = new THREE.Fog(0x9cbbe0, 60, 160);
  scene.add(new THREE.HemisphereLight(0xdfefff, 0x445533, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(10, 20, 6);
  scene.add(sun);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshLambertMaterial({ color: 0x2d7a55 }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const court = new THREE.Mesh(new THREE.PlaneGeometry(10.97, 23.77), new THREE.MeshLambertMaterial({ color: 0x2f5f9e }));
  court.rotation.x = -Math.PI / 2;
  court.position.y = 0.002;
  scene.add(court);
  const pts = [];
  const L = (x1, z1, x2, z2) => pts.push(x1, 0.004, z1, x2, 0.004, z2);
  for (const x of [-5.485, -4.115, 4.115, 5.485]) L(x, -11.885, x, 11.885);
  for (const z of [-11.885, 11.885]) L(-5.485, z, 5.485, z);
  for (const z of [-6.4, 6.4]) L(-4.115, z, 4.115, z);
  L(0, -6.4, 0, 6.4);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  scene.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffffff })));
  const net = new THREE.Mesh(new THREE.PlaneGeometry(12.8, 0.95), new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
  net.position.set(0, 0.48, 0);
  scene.add(net);
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(40, 3.2), new THREE.MeshLambertMaterial({ color: 0x1d3b2b }));
  wall.position.set(0, 1.6, -18.3);
  scene.add(wall);
  return scene;
}

function makeRenderer(container, w, h) {
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(w, h);
  r.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(r.domElement);
  return r;
}

// view 1: the board seen from the near baseline at Quest 3 density
{
  const scene = makeScene();
  const board = new Scoreboard();
  board.set(midMatch, { names, info: 'Serve 187 km/h', sub: 'Rally 7', mode: 'match' });
  board.draw();
  board.mesh.position.set(-2.5, 4.2, -18.0);
  scene.add(board.mesh);
  const post = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.8, 0.1), new THREE.MeshLambertMaterial({ color: 0x0b0f16 }));
  post.position.set(-2.5, 4.2, -18.07);
  scene.add(post);
  const W = 600;
  const H = 400;
  const PPD = 25; // Quest 3: ~25 px per degree at the centre of the lens
  const cam = new THREE.PerspectiveCamera(H / PPD, W / H, 0.05, 300);
  cam.position.set(0.6, 1.7, 12.6);
  cam.lookAt(-2.5, 3.2, -18);
  const r = makeRenderer($('view1'), W, H);
  r.render(scene, cam);
  window.__boardDistance = cam.position.distanceTo(board.mesh.position);
}

// view 2: wide headset-like view with a callout up
{
  const scene = makeScene();
  const board = new Scoreboard();
  board.set(midMatch, { names, info: 'Serve 187 km/h', sub: 'Rally 7', mode: 'match' });
  board.draw();
  board.mesh.position.set(-2.5, 4.2, -18.0);
  scene.add(board.mesh);
  const W = 600;
  const H = 420;
  const cam = new THREE.PerspectiveCamera(70, W / H, 0.05, 300);
  cam.position.set(0.8, 1.68, 12.4);
  cam.rotation.set(-0.02, 0.12, 0, 'YXZ');
  cam.updateMatrixWorld();
  const callout = new Callout();
  scene.add(callout.object3D);
  callout.show('ACE', { sub: '187 km/h', color: '#d9f23e' });
  for (let i = 0; i < 36; i++) {
    // head turns a little while the toast is up: it should lag behind softly
    cam.rotation.y = 0.12 - i * 0.002;
    cam.updateMatrixWorld();
    callout.update(1 / 72, cam);
  }
  const r = makeRenderer($('view2'), W, H);
  r.render(scene, cam);
}

// view 3: pause menu with the laser on 'Surface'
{
  const scene = makeScene();
  const s = { ...DEFAULT_SETTINGS, surface: 'clay', difficulty: 'pro' };
  const items = [
    { id: 'resume', label: 'Resume', tone: 'primary' },
    { id: 'restart', label: 'Restart match' },
    { id: 'mode', label: 'Mode', value: formatSetting('mode', s.mode) },
    { id: 'difficulty', label: 'Opponent', value: formatSetting('difficulty', s.difficulty) },
    { id: 'surface', label: 'Surface', value: formatSetting('surface', s.surface) },
    { id: 'hand', label: 'Racket hand', value: formatSetting('hand', s.hand) },
    { id: 'exit', label: 'Exit VR', tone: 'danger' },
  ];
  const menu = new VRMenu({ items });
  scene.add(menu.object3D);
  const head = { position: new THREE.Vector3(0.3, 1.65, 11.0), quaternion: new THREE.Quaternion() };
  menu.open(head);

  // aim at the centre of the 'Surface' button
  const rect = menu.rects[4];
  const target = new THREE.Vector3((rect.x + rect.w * 0.7) / 1024 - 0.5, 0.5 - (rect.y + rect.h / 2) / 1024, 0).multiplyScalar(0.9);
  menu.panel.localToWorld(target);
  const aimPos = new THREE.Vector3(0.55, 1.22, 10.75);
  const m = new THREE.Matrix4().lookAt(aimPos, target, new THREE.Vector3(0, 1, 0));
  const aim = { position: aimPos, quaternion: new THREE.Quaternion().setFromRotationMatrix(m) };
  const clicked = menu.update(aim, false);
  const clickedNow = menu.update(aim, true);
  window.__menu = { hovered: menu.hoveredId, clickedWithoutTrigger: clicked, clickedWithTrigger: clickedNow };
  // a simple controller stand-in at the aim origin
  const ctrl = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.12), new THREE.MeshLambertMaterial({ color: 0x222222 }));
  ctrl.position.copy(aimPos);
  ctrl.quaternion.copy(aim.quaternion);
  ctrl.translateZ(0.06);
  scene.add(ctrl);

  const W = 600;
  const H = 520;
  const cam = new THREE.PerspectiveCamera(64, W / H, 0.02, 300);
  cam.position.copy(head.position);
  cam.lookAt(head.position.x, head.position.y - 0.3, head.position.z - 1.2);
  const r = makeRenderer($('view3'), W, H);
  r.render(scene, cam);

  // the same menu canvas, flat
  const flat = $('menu2d');
  flat.width = 1024;
  flat.height = 1024;
  flat.getContext('2d').drawImage(menu.canvas, 0, 0);
}

// ------------------------------------------------------------------ audio --
const SR = 48000;
const near = { x: 0.35, y: 1.05, z: -0.5 }; // own racket
const LISTEN = [
  ['hit sweet 35 m/s', 0.4, (a) => a.hit({ speed: 35, quality: 'sweet', position: near })],
  ['hit sweet 15 m/s', 0.4, (a) => a.hit({ speed: 15, quality: 'sweet', position: near })],
  ['hit sweet 55 m/s (serve)', 0.4, (a) => a.hit({ speed: 55, quality: 'sweet', position: near })],
  ['hit strings 30 m/s', 0.4, (a) => a.hit({ speed: 30, quality: 'strings', position: near })],
  ['hit frame 30 m/s', 0.4, (a) => a.hit({ speed: 30, quality: 'frame', position: near })],
  ['hit sweet 35 m/s @ 24 m', 0.4, (a) => a.hit({ speed: 35, quality: 'sweet', position: { x: 0, y: 1, z: -24 } })],
  ['bounce hard 8 m/s @ 6 m', 0.4, (a) => a.bounce({ speed: 8, surface: 'hard', position: { x: 1, y: 0, z: -6 } })],
  ['bounce clay 8 m/s @ 6 m', 0.4, (a) => a.bounce({ speed: 8, surface: 'clay', position: { x: 1, y: 0, z: -6 } })],
  ['bounce grass 8 m/s @ 6 m', 0.4, (a) => a.bounce({ speed: 8, surface: 'grass', position: { x: 1, y: 0, z: -6 } })],
  ['bounce hard 1 m/s @ 2 m', 0.4, (a) => a.bounce({ speed: 1, surface: 'hard', position: { x: 0, y: 0, z: -2 } })],
  ['net tape', 0.5, (a) => a.net({ kind: 'tape', speed: 25, position: { x: 0, y: 0.9, z: -8 } })],
  ['net mesh', 0.5, (a) => a.net({ kind: 'mesh', speed: 25, position: { x: 0, y: 0.5, z: -8 } })],
  ['net post', 1.5, (a) => a.net({ kind: 'post', speed: 25, position: { x: 6.4, y: 0.6, z: -8 } })],
  ['step hard squeak', 0.4, (a) => a.step({ surface: 'hard', intensity: 1, position: { x: 0, y: 0, z: 0 } })],
  ['crowd ambient (loop)', 6, (a) => a.crowd('ambient')],
  ['crowd applause', 4, (a) => a.crowd('applause')],
  ['crowd bigApplause', 6, (a) => a.crowd('bigApplause')],
  ['crowd gasp', 2, (a) => a.crowd('gasp')],
  ['crowd groan', 2.5, (a) => a.crowd('groan')],
];

const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

async function analyse() {
  const rows = [];
  let initMs = 0;
  for (const [name, len, fn] of LISTEN) {
    const ctx = new OfflineAudioContext(2, Math.ceil(SR * len), SR);
    const audio = new GameAudio({ context: ctx, volume: 1 });
    const t0 = performance.now();
    audio.resume();
    initMs = Math.max(initMs, performance.now() - t0);
    audio.setListener({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
    fn(audio);
    const buf = await ctx.startRendering();
    let peak = 0;
    let sum = 0;
    let first = -1;
    let last = -1;
    let clipped = 0;
    const abs60 = Math.pow(10, -60 / 20);
    const chans = [buf.getChannelData(0), buf.getChannelData(1)];
    const n = buf.length;
    for (let i = 0; i < n; i++) {
      const v = Math.max(Math.abs(chans[0][i]), Math.abs(chans[1][i]));
      if (v > peak) peak = v;
      if (v >= 0.999) clipped++;
      if (v > abs60) {
        if (first < 0) first = i;
        last = i;
      }
    }
    const rel = peak * Math.pow(10, -40 / 20);
    let lastRel = -1;
    let firstRel = -1;
    for (let i = 0; i < n; i++) {
      const v = Math.max(Math.abs(chans[0][i]), Math.abs(chans[1][i]));
      if (v > rel) {
        if (firstRel < 0) firstRel = i;
        lastRel = i;
      }
    }
    let cnt = 0;
    for (let i = Math.max(0, first); i <= last; i++) {
      sum += chans[0][i] * chans[0][i];
      cnt++;
    }
    const rms = cnt ? Math.sqrt(sum / cnt) : 0;
    rows.push({
      name,
      peakDb: +db(peak).toFixed(1),
      rmsDb: +db(rms).toFixed(1),
      lenRel: lastRel >= 0 ? +((lastRel - firstRel) / SR).toFixed(3) : 0,
      len60: last >= 0 ? +((last - first) / SR).toFixed(3) : 0,
      clipped,
    });
  }
  const tb = $('audio').querySelector('tbody');
  tb.innerHTML = rows
    .map((r) => `<tr><td>${r.name}</td><td>${r.peakDb}</td><td>${r.rmsDb}</td><td>${r.lenRel} s</td><td>${r.len60} s</td><td>${r.clipped}</td></tr>`)
    .join('');
  const nearHit = rows.find((r) => r.name === 'hit sweet 35 m/s');
  const farHit = rows.find((r) => r.name === 'hit sweet 35 m/s @ 24 m');
  $('audio-notes').textContent = `Hit at 24 m is ${(nearHit.peakDb - farHit.peakDb).toFixed(1)} dB below the same hit at the racket. Context init (noise + crowd buffers) took ${initMs.toFixed(0)} ms.`;
  window.__audioReport = { rows, initMs };
}
analyse().catch((e) => {
  $('audio-notes').textContent = String(e);
  window.__audioReport = { error: String(e) };
});

// live buttons for a human with speakers
const live = new GameAudio({ volume: 0.8 });
const bar = $('play');
for (const [name, , fn] of LISTEN) {
  const b = document.createElement('button');
  b.textContent = name;
  b.onclick = () => {
    live.resume();
    live.setListener({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 });
    setTimeout(() => fn(live), 30);
  };
  bar.appendChild(b);
}
const say = document.createElement('button');
say.textContent = 'umpire: "Fifteen love"';
say.onclick = () => live.say('Fifteen love');
bar.appendChild(say);
window.__previewReady = true;

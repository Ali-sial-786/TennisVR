// Throwaway visual test bench for the world: ?surface=hard|clay|grass
// &quality=high|low &view=baseline|broadcast|net|lines|crowd|ball|chair
// &cheer=1 &clean=1 (hide stats). Orbit with the mouse.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createWorld } from '../src/world/world.js';
import { BallView } from '../src/world/ballView.js';

const q = new URLSearchParams(location.search);
const surface = q.get('surface') || 'hard';
const quality = q.get('quality') || 'high';
const view = q.get('view') || 'baseline';
if (q.get('clean')) document.body.classList.add('clean');

const renderer = new THREE.WebGLRenderer({ antialias: q.get('aa') !== '0' });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 400);

const world = createWorld(scene, { surface, quality });
window.world = world;
if (q.get('hemi')) world.lights.hemi.intensity = +q.get('hemi');
if (q.get('sun')) world.lights.sun.intensity = +q.get('sun');

// stand-in scoreboard so its placement/readability can be judged
{
  const { width, height } = world.scoreboard.userData.size;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#0b1a33';
  g.fillRect(0, 0, 1024, 512);
  g.fillStyle = '#fff';
  g.font = 'bold 92px sans-serif';
  g.fillText('YOU     6  4  30', 40, 150);
  g.fillText('CPU     4  3  15', 40, 300);
  g.font = '64px sans-serif';
  g.fillStyle = '#ffd34d';
  g.fillText('Serve 187 km/h', 40, 440);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: t }));
  world.scoreboard.add(board);
}

const ball = new BallView(scene);
const ballPos = new THREE.Vector3(1.2, 1.1, 4);
const spin = new THREE.Vector3(-150, 0, 0);
const ballVel = new THREE.Vector3(0.5, -1, -24);

// a few bounce marks
for (const [x, z, s] of [[1.5, -9.5, 28], [-2.2, -10.8, 22], [0.4, -5.9, 35], [-3, 9.8, 20], [2.6, 10.5, 25]]) {
  world.addBounceMark(new THREE.Vector3(x, 0, z), s, new THREE.Vector3(0, -3, z < 0 ? -20 : 20));
}

const views = {
  baseline: { pos: [0.4, 1.7, 12.6], look: [0, 0.8, 0], fov: 75 },
  broadcast: { pos: [0, 8.6, 24.2], look: [0, 0, -1.2], fov: 42 },
  net: { pos: [2.3, 1.25, 1.7], look: [0.6, 0.75, 0], fov: 60 },
  lines: { pos: [3.0, 1.6, 13.4], look: [4.1, 0, 10.2], fov: 60 },
  crowd: { pos: [4, 1.7, 8], look: [-12, 5, -6], fov: 60 },
  ball: { pos: [1.5, 1.25, 4.35], look: [1.2, 0.9, 4], fov: 50 },
  chair: { pos: [-3.5, 1.7, 3.5], look: [-7.6, 1.6, 0], fov: 60 },
  far: { pos: [0, 1.7, -12.6], look: [0, 0.8, 0], fov: 75 },
  top: { pos: [0, 45, 0.01], look: [0, 0, 0], fov: 60 },
  side: { pos: [3.2, 1.3, -1.2], look: [1.2, 0.7, -2.4], fov: 55 },
};
const v = views[view] || views.baseline;
camera.position.fromArray(v.pos);
camera.fov = v.fov;
camera.updateProjectionMatrix();
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.fromArray(v.look);
controls.update();

if (q.get('cheer')) world.cheer(1);
let puffT = 0;

let last = performance.now();
let time = 0;
let frames = 0;
const stats = document.getElementById('stats');
const sim = q.get('static') !== null; // keep the ball still for close-ups
function frame() {
  const now = performance.now();
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  time += dt;
  if (!sim && view !== 'ball') {
    // fly the ball down the court so the streak/shadow show
    ballPos.set(1.2, 1.1 + Math.sin(time * 1.7) * 0.6, 4 - ((time * 24) % 18));
  }
  if (q.get('puff') && (puffT -= dt) <= 0) {
    puffT = 0.5;
    world.addBounceMark(new THREE.Vector3(3.2, 0, 10.9), 26, new THREE.Vector3(0.5, -4, 20));
  }
  world.update(dt, time);
  if (view === 'side') {
    // fast ball frozen mid-flight: fake the previous position so the streak shows
    ballPos.set(1.2, 0.75, -2.2);
    ball.prev.copy(ballPos).addScaledVector(ballVel, -1 / 60);
    ball.hasPrev = true;
    ball.velocity.copy(ballVel);
    ball.update(ballPos, spin, 1 / 60, true);
  } else ball.update(ballPos, spin, dt, true);
  if (view === 'ball' && !sim) ball.velocity.copy(ballVel);
  renderer.render(scene, camera);
  frames++;
  if (frames % 10 === 1) {
    const i = renderer.info.render;
    stats.textContent = `calls ${i.calls}  tris ${i.triangles}  crowd ${world.crowdCount}  ${surface}/${quality}/${view}`;
    window.__stats = { calls: i.calls, triangles: i.triangles, crowd: world.crowdCount };
  }
  if (frames === 2 && q.get('swap')) world.setSurface(q.get('swap'));
  if (frames === 4) window.__ready = true;
  requestAnimationFrame(frame);
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
frame();

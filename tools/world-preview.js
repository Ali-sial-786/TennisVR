// Throwaway visual test bench for the world: ?surface=hard|clay|grass
// &quality=high|low &view=baseline|broadcast|net|lines|crowd|ball|chair
// &cheer=1 &clean=1 (hide stats) &ball=x,y,z (pin the ball). Orbit with the mouse.
// views also: wall (back-wall branding), people (corner officials/media),
// tunnel, roof, stand (crowd close-up), vr (headset-wide from the baseline),
// bench (players' bench), umpire (umpire chair from the court).
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createWorld } from '../src/world/world.js';
import { BallView } from '../src/world/ballView.js';
import { applyGrade } from '../src/world/grade.js';

const q = new URLSearchParams(location.search);
const surface = q.get('surface') || 'hard';
const quality = q.get('quality') || 'high';
const view = q.get('view') || 'baseline';
if (q.get('clean')) document.body.classList.add('clean');

const renderer = new THREE.WebGLRenderer({ antialias: q.get('aa') !== '0' });
renderer.setPixelRatio(1);
if (q.get('grade') !== '0') applyGrade(renderer); // ?grade=0: the old untone-mapped look
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 400);

const tLoad = performance.now();
const world = createWorld(scene, { surface, quality });
window.__loadMs = Math.round(performance.now() - tLoad);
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
  const board = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: t, toneMapped: false }));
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
  broadcast: { pos: [0, 8.7, 23.3], look: [0, 0, 2.2], fov: 43 }, // the game's main TV camera
  wall: { pos: [1.5, 1.7, 9.5], look: [0.3, 1.1, -18.3], fov: 38 },
  people: { pos: [3.2, 1.7, -9.5], look: [7.4, 0.7, -17.2], fov: 55 },
  tunnel: { pos: [-3.5, 1.7, -8], look: [-9.1, 1.4, -14.6], fov: 55 },
  roof: { pos: [-2, 1.7, 8], look: [6, 9, -10], fov: 70 },
  post: { pos: [4.6, 1.3, 1.6], look: [5.9, 0.95, 0], fov: 50 }, // net tape print + post plate
  stand: { pos: [-1.5, 1.7, 6], look: [-12, 4.8, 2.5], fov: 45 },
  quest: { pos: [0.6, 1.7, 12.4], look: [0, 0.9, -12], fov: 32 }, // Quest 3 pixel density (~25 px/deg) toward the far baseline
  vr: { pos: [0.6, 1.7, 12.4], look: [0, 1.0, -18.3], fov: 90 }, // roughly the headset's field of view
  net: { pos: [2.3, 1.25, 1.7], look: [0.6, 0.75, 0], fov: 60 },
  lines: { pos: [3.0, 1.6, 13.4], look: [4.1, 0, 10.2], fov: 60 },
  crowd: { pos: [4, 1.7, 8], look: [-12, 5, -6], fov: 60 },
  ball: { pos: [1.5, 1.25, 4.35], look: [1.2, 0.9, 4], fov: 50 },
  chair: { pos: [-3.5, 1.7, 3.5], look: [-7.6, 1.6, 0], fov: 60 },
  far: { pos: [0, 1.7, -12.6], look: [0, 0.8, 0], fov: 75 },
  top: { pos: [0, 45, 0.01], look: [0, 0, 0], fov: 60 },
  side: { pos: [3.2, 1.3, -1.2], look: [1.2, 0.7, -2.4], fov: 55 },
  bench: { pos: [-5.2, 1.6, 5.6], look: [-8.1, 0.8, 1.6], fov: 55 }, // players' bench, cooler, towel rack
  overhead: { pos: [-7.2, 7.5, 0.01], look: [-7.2, 0, 0], fov: 55 }, // the chair and benches from above (baked contact shadows)
  umpire: { pos: [-4.6, 1.7, -2.8], look: [-7.4, 1.7, 0.2], fov: 55 }, // the umpire chair from the far court
  front: { pos: [-2, 1.7, 7], look: [-11.5, 4.3, 4.2], fov: 24 }, // the side stand's front rows, zoomed (about headset density at 10 m)
  kid: { pos: [5.0, 1.45, 2.3], look: [6.95, 0.55, 0.6], fov: 42 }, // a kneeling ball kid by the net post
  photog: { pos: [4.3, 1.5, -14.6], look: [6.6, 0.6, -17.7], fov: 45 }, // the photographers' pit
  screen: { pos: [-3.5, 1.7, -12], look: [-9.1, 1.4, -12], fov: 60 }, // a side windscreen and the apron, close
  high: { pos: [0, 14, 19], look: [0, 0, -2], fov: 55 }, // high view down the court (surface blotches)
};
const v = views[view] || views.baseline;
camera.position.fromArray(v.pos);
camera.fov = v.fov;
camera.updateProjectionMatrix();
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.fromArray(v.look);
controls.update();

let puffT = 0;
let dustT = 0;

let last = performance.now();
let time = 0;
let frames = 0;
const stats = document.getElementById('stats');
const sim = q.get('static') !== null || q.get('ball') !== null; // keep the ball still for close-ups
if (q.get('ball')) ballPos.fromArray(q.get('ball').split(',').map(Number));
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
  // ?dust=far|near: a player's slide puff on clay every 0.7 s at the far
  // (or near) baseline (round 6: a cluster, seen from the player's eyes)
  if (q.get('dust') && (dustT -= dt) <= 0) {
    dustT = 0.7;
    world.addDust(q.get('dust') === 'near' ? new THREE.Vector3(3.6, 0, 11.4) : new THREE.Vector3(1.6, 0, -11.6));
  }
  if (q.get('cheer')) world.cheer(+q.get('cheer') || 1); // ?cheer=1 holds a big point's ovation (0.5: applause)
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
  if (frames === 4) {
    // venue-only numbers: hide the ball and the stand-in board for one render
    ball.group.visible = false;
    world.scoreboard.visible = false;
    renderer.render(scene, camera);
    const i = renderer.info.render;
    window.__venue = { calls: i.calls, triangles: i.triangles };
    let tex = 0;
    const seen = new Set();
    scene.traverse((o) => {
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) seen.add(m[k]);
        if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u.value && u.value.isTexture) seen.add(u.value);
        if (m.userData && m.userData.textures) for (const t of m.userData.textures) seen.add(t);
      }
    });
    for (const t of seen) {
      const img = t.image;
      if (img && img.width) tex += img.width * img.height * 4 * (t.generateMipmaps ? 4 / 3 : 1);
    }
    window.__venue.texMB = +(tex / 1048576).toFixed(1);
    window.__venue.textures = [...seen].map((t) => (t.image ? t.image.width + 'x' + t.image.height : '?'));
    ball.group.visible = true;
    world.scoreboard.visible = true;
    window.__ready = true;
  }
  requestAnimationFrame(frame);
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
frame();

// Racket mesh preview: ?view=face|side|hand|throat|orbit, &collision=1
// overlays points sampled on the collision surface (they should sit on the
// mesh), &hud=0 hides the overlay (for screenshots).
// Lighting matches the game: hemisphere + one directional light, no env map.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createRacketMesh } from '../src/racket/racketModel.js';
import { racketSdf, racketNormal } from '../src/racket/racketPhysics.js';
import { RACKET, HEAD_CENTER_Y, SWEET_SPOT_Y } from '../src/racket/racketSpec.js';

const params = new URLSearchParams(location.search);
const view = params.get('view') || 'hand';
if (params.get('hud') === '0') document.getElementById('hud').style.display = 'none';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fb4d8);
scene.add(new THREE.HemisphereLight(0xdfeeff, 0x5a6a45, 1.1));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
sun.position.set(-1.5, 3, 2);
scene.add(sun);

// A court-coloured floor far below for context
const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshLambertMaterial({ color: 0x2f5f9e }));
floor.rotation.x = -Math.PI / 2;
floor.position.y = -1.2;
scene.add(floor);

const racket = createRacketMesh();
const holder = new THREE.Group();
holder.add(racket);
scene.add(holder);

const ball = new THREE.Mesh(new THREE.SphereGeometry(0.0335, 32, 16), new THREE.MeshStandardMaterial({ color: 0xd8f03a, roughness: 0.9 }));
ball.visible = false;
scene.add(ball);

if (params.get('collision') === '1') {
  // Project random points onto the collision surface with the SDF
  const pts = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < 6000; i++) {
    p.set((Math.random() - 0.5) * 0.3, Math.random() * 0.7, (Math.random() - 0.5) * 0.06);
    for (let k = 0; k < 6; k++) {
      const d = racketSdf(p);
      racketNormal(p, n);
      p.addScaledVector(n, -d);
    }
    if (Math.abs(racketSdf(p)) < 2e-4) pts.push(p.x, p.y, p.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  racket.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xff3366, size: 2, sizeAttenuation: false })));
}

const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.01, 50);
const head = new THREE.Vector3(0, HEAD_CENTER_Y, 0);
function setView() {
  holder.rotation.set(0, 0, 0);
  holder.position.set(0, 0, 0);
  if (view === 'face') {
    camera.position.set(0, RACKET.length / 2, 1.25);
    camera.lookAt(0, RACKET.length / 2, 0);
  } else if (view === 'side') {
    camera.position.set(1.25, RACKET.length / 2, 0);
    camera.lookAt(0, RACKET.length / 2, 0);
  } else if (view === 'throat') {
    camera.position.set(0.16, 0.3, 0.24);
    camera.lookAt(0, 0.3, 0);
  } else {
    // Held out in front at about eye distance in VR: handle toward the
    // viewer's lower right, head up and away, face 3/4 on
    // (camera at the eye; the grip ~45 cm away, low and to the right)
    camera.fov = 62;
    camera.updateProjectionMatrix();
    holder.position.set(0.17, -0.3, -0.38);
    holder.rotation.set(-0.5, 0.45, 0.62, 'YXZ');
    holder.updateMatrixWorld(true);
    camera.position.set(0, 0, 0);
    camera.lookAt(holder.localToWorld(new THREE.Vector3(0, 0.36, 0)));
    ball.visible = true;
    holder.updateMatrixWorld(true);
    ball.position.copy(holder.localToWorld(new THREE.Vector3(0.0, SWEET_SPOT_Y, 0.0335 + 0.002)));
  }
}
setView();

let controls = null;
if (view === 'orbit') {
  camera.position.set(0.6, 0.5, 0.9);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.34, 0);
  controls.update();
}

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

let tris = 0;
let calls = 0;
racket.traverse((o) => {
  if (o.isMesh) {
    calls++;
    tris += o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
  }
});
document.getElementById('stats').textContent = `racket: ${calls} draw calls, ${tris} triangles`;
window.__racketStats = { calls, tris };

function frame() {
  if (controls) controls.update();
  renderer.render(scene, camera);
  window.__rendered = (window.__rendered || 0) + 1;
  requestAnimationFrame(frame);
}
frame();

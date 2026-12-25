// The floodlights' glow at night (timeOfDay.js): one instanced draw of soft
// halos, one per lamp housing along the four roof edges (stadium.js
// floodlights()), each a quad in the fascia's plane facing the court, wider
// along the bank than tall so neighbouring halos merge into a band with a
// brighter core at every lamp. Additive, depth-tested (the roof and the
// stands in front of a lamp hide it), drawn after the sky; no texture (the
// falloff is analytic) and nothing per frame. Hidden (no draw) except at
// night. Kept soft and below white: a bright small light against a dark sky
// glares in the headset's pancake lenses.
//
// The light venue draws every other lamp's halo, a little smaller.
import * as THREE from 'three';
import { floodlights } from './stadium.js';

const vert = /* glsl */ `
attribute vec3 aCenter;
attribute vec2 aAlong;
uniform vec2 uSize; // half width along the bank, half height (m)
varying vec2 vUv;
void main() {
  vUv = position.xy;
  vec3 wp = aCenter + vec3(aAlong.x, 0.0, aAlong.y) * (position.x * uSize.x) + vec3(0.0, position.y * uSize.y, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
const frag = /* glsl */ `
uniform vec3 uColor;
uniform float uLevel;
varying vec2 vUv;
void main() {
  // a wide soft halo (the lit haze around the bank) and a small core (the lamp)
  vec2 q = vUv;
  float halo = exp(-dot(q, q) * 3.0);
  float core = exp(-(q.x * q.x * 60.0 + q.y * q.y * 190.0));
  float edge = (1.0 - smoothstep(0.75, 1.0, max(abs(q.x), abs(q.y))));
  gl_FragColor = vec4(uColor, (halo * halo * 0.34 + halo * 0.16 + core * 0.5) * edge * uLevel);
  #include <colorspace_fragment>
}
`;

const LITE_SIZE = new THREE.Vector2(2.8, 1.4);
export function createGlow({ quality = 'high' } = {}) {
  const lite = quality === 'low';
  const all = floodlights();
  const lamps = lite ? all.filter((_, i) => i % 2 === 0) : all;
  const quad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  const centre = new Float32Array(lamps.length * 3);
  const along = new Float32Array(lamps.length * 2);
  lamps.forEach((l, i) => {
    // a little in front of the lens, toward the court
    centre[i * 3] = l.x + l.nx * 0.25;
    centre[i * 3 + 1] = l.y - 0.05;
    centre[i * 3 + 2] = l.z + l.nz * 0.25;
    along[i * 2] = l.tx;
    along[i * 2 + 1] = l.tz;
  });
  geo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(centre, 3));
  geo.setAttribute('aAlong', new THREE.InstancedBufferAttribute(along, 2));
  geo.instanceCount = lamps.length;
  const size = lite ? LITE_SIZE : new THREE.Vector2(5, 3); // m
  const uniforms = {
    uSize: { value: size.clone() },
    uColor: { value: new THREE.Color(0xfff6e8) },
    uLevel: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: vert,
    fragmentShader: frag,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'floodlight-glow';
  mesh.frustumCulled = false;
  mesh.renderOrder = 11; // after the sky (10)
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  mesh.visible = false;
  let off = false; // (perf pass 8: LIGHT.few)
  return {
    mesh,
    uniforms,
    count: lamps.length,
    // the session's level (0: not drawn)
    set(level) {
      uniforms.uLevel.value = level;
      mesh.visible = level > 0 && !off;
    },
    // (perf pass 7) the light venue's smaller glow: the light path's last level
    least(on, none = false) {
      uniforms.uSize.value.copy(on ? LITE_SIZE : size);
      off = none;
      mesh.visible = uniforms.uLevel.value > 0 && !off;
    },
  };
}

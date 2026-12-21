// Sky dome: zenith-to-horizon gradient, sun disc and glow matching the
// directional light, and a drifting cloud layer from one tileable fbm canvas
// texture projected onto a virtual cloud plane (perspective toward the
// horizon for free). One draw call, one texture fetch per pixel; it is drawn
// after the opaque venue, so the stands' depth rejects most of its pixels.
import * as THREE from 'three';
import { makeRng, makeCanvas, fbmTile, canvasTexture } from './textures.js';

function cloudTexture(size) {
  const rng = makeRng(2024);
  const f = fbmTile(size, 4, size >= 512 ? 6 : 5, rng, 0.52);
  const c = makeCanvas(size, size);
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, (f[i] - 0.18) * 1.6 * 255));
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(c, { srgb: false, repeat: true, anisotropy: 2 });
}

const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // on the far plane
}
`;
const frag = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform sampler2D uClouds;
uniform vec2 uCloudOffset;
uniform float uCloudCover;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float sd = max(dot(d, uSunDir), 0.0);
  // sky: deep zenith, a wide milky band at the horizon, warmer toward the sun
  vec3 horizon = mix(uHorizon, uHorizon * vec3(1.06, 1.0, 0.9), pow(sd, 3.0));
  vec3 col = mix(horizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.42));
  col = mix(col, horizon * 1.04, exp(-max(h, 0.0) * 22.0) * 0.6);
  col = mix(col, uGround, smoothstep(0.0, -0.1, h));
  col += uSunColor * (pow(sd, 6.0) * 0.16 + pow(sd, 90.0) * 0.6);
  if (h > 0.005) {
    vec2 uv = d.xz / (h + 0.1) * 0.16 + uCloudOffset;
    float c = texture2D(uClouds, uv).r;
    float c2 = texture2D(uClouds, uv * 2.7 + 0.37).r;
    float v = c * 0.75 + c2 * 0.25;
    // one tap toward the sun: denser there = this side is in the cloud's shade
    vec2 toSun = normalize(uSunDir.xz + 1e-4) * 0.035;
    float vs = texture2D(uClouds, uv + toSun).r * 0.75 + c2 * 0.25;
    float dens = smoothstep(uCloudCover, uCloudCover + 0.3, v) * smoothstep(0.01, 0.25, h);
    float lit = clamp(0.62 + (v - vs) * 3.2, 0.25, 1.0);
    vec3 cloud = mix(vec3(0.58, 0.63, 0.72), vec3(1.0, 0.99, 0.97), lit * smoothstep(uCloudCover, uCloudCover + 0.5, v + 0.12));
    cloud += uSunColor * pow(sd, 5.0) * 0.35;
    // far clouds melt into the horizon haze
    cloud = mix(cloud, horizon * 1.05, exp(-h * 9.0) * 0.55);
    col = mix(col, cloud, dens * 0.93);
  }
  col += uSunColor * smoothstep(0.99955, 0.9998, sd) * 3.0;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createSky({ quality = 'high', sunDir } = {}) {
  const uniforms = {
    uZenith: { value: new THREE.Color(0x2a66bd) },
    uHorizon: { value: new THREE.Color(0xc9dcec) },
    uGround: { value: new THREE.Color(0x6f7a72) },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uSunDir: { value: new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize() },
    uClouds: { value: cloudTexture(quality === 'low' ? 256 : 512) },
    uCloudOffset: { value: new THREE.Vector2(0.13, 0.41) },
    uCloudCover: { value: 0.47 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: frag, side: THREE.BackSide, depthWrite: false });
  const geo = new THREE.SphereGeometry(150, 32, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return {
    mesh,
    uniforms,
    update(dt) {
      uniforms.uCloudOffset.value.x += dt * 0.0016;
      uniforms.uCloudOffset.value.y += dt * 0.0006;
    },
  };
}

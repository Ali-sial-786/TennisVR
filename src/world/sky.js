// Sky dome: zenith-to-horizon gradient, sun disc and glow matching the
// directional light, and a drifting cloud layer from one tileable fbm canvas
// texture projected onto a virtual cloud plane (perspective toward the
// horizon for free). One draw call, one texture fetch per pixel; it is drawn
// after the opaque venue, so the stands' depth rejects most of its pixels.
// The time of day (timeOfDay.js) sets its uniforms: the colours, the clouds'
// shade and lit colours, the sun disc, the stadium's light dome over the
// horizon at night (at golden hour the low sun's glow there) and a few stars (a hashed cell per 0.36 degrees, about
// 2 px wide in the headset, still: no twinkle; uStars 0 skips them).
// A shallow gradient (night: zenith to horizon only ~14 / 8 / 2 levels of
// 8 bits) is dithered (uDither 1: +-0.5 of the last bit, interleaved
// gradient noise from gl_FragCoord, no texture, the same program): no bands.
// Day and golden hour keep uDither 0 and the very same pixels (SKY_DITHER).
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
  return canvasTexture(c, { srgb: false, repeat: true, anisotropy: 1 }); // (soft clouds: nothing for it to sharpen)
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
uniform vec3 uCloudShade;
uniform vec3 uCloudLit;
uniform float uCloudSun;
uniform float uSunDisc;
uniform vec3 uDome;
uniform float uStars;
uniform float uDither;
varying vec3 vDir;
float starHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
// a few still stars: one in about 250 cells, a soft dot at a jittered spot
float starField(vec3 d) {
  vec3 q = d * 160.0;
  vec3 c = floor(q);
  float h = starHash(c);
  if (h < 0.996) return 0.0;
  vec3 o = vec3(starHash(c + 17.0), starHash(c + 41.0), starHash(c + 73.0)) * 0.5 + 0.25;
  float r = length(fract(q) - o);
  return smoothstep(0.24, 0.02, r) * (0.35 + 0.65 * starHash(c + 5.0));
}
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
    float dens = smoothstep(uCloudCover, uCloudCover + 0.3, v) * smoothstep(0.01, 0.25, h);
    if (dens > 0.0) { // (clear sky: nothing to shade)
    // one tap toward the sun: denser there = this side is in the cloud's shade
    vec2 toSun = normalize(uSunDir.xz + 1e-4) * 0.035;
    float vs = texture2D(uClouds, uv + toSun).r * 0.75 + c2 * 0.25;
    float lit = clamp(0.62 + (v - vs) * 3.2, 0.25, 1.0);
    vec3 cloud = mix(uCloudShade, uCloudLit, lit * smoothstep(uCloudCover, uCloudCover + 0.5, v + 0.12));
    cloud += uSunColor * pow(sd, 5.0) * uCloudSun;
    // far clouds melt into the horizon haze
    cloud = mix(cloud, horizon * 1.05, exp(-h * 9.0) * 0.55);
    col = mix(col, cloud, dens * 0.93);
    }
    if (uStars > 0.0) col += vec3(0.8, 0.85, 1.0) * (uStars * starField(d) * (1.0 - dens) * smoothstep(0.12, 0.45, h));
  }
  // the sun: a small bright core with a soft edge (polish pass 2: it was a hard-edged flat disc)
  float core = smoothstep(0.9986, 0.99992, sd);
  col += uSunColor * (core * core * uSunDisc);
  col += uDome * exp(-max(h, 0.0) * 5.0);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  // a shallow gradient: +-0.5 of the last bit of the output, screen-space noise (Jimenez's interleaved gradient)
  if (uDither > 0.0) gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}
`;

// The dither is on when the sky's zenith-to-horizon gradient spans fewer
// than `levels` steps of 8 bits in every channel (sRGB, as the colours are
// written): night (14 / 8 / 2); never day (159 / 118 / 47) or golden hour.
export const SKY_DITHER = Object.freeze({ levels: 48 });
export function skyDither(k) {
  let d = 0;
  for (let s = 0; s <= 16; s += 8) d = Math.max(d, Math.abs(((k.zenith >> s) & 255) - ((k.horizon >> s) & 255)));
  return d < SKY_DITHER.levels ? 1 : 0;
}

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
    uCloudShade: { value: new THREE.Vector3(0.58, 0.63, 0.72) },
    uCloudLit: { value: new THREE.Vector3(1.0, 0.99, 0.97) },
    uCloudSun: { value: 0.35 },
    uSunDisc: { value: 3.0 },
    uDome: { value: new THREE.Color(0x000000) },
    uStars: { value: 0 },
    uDither: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: frag, side: THREE.BackSide, depthWrite: false });
  const geo = new THREE.SphereGeometry(150, 32, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  // the night sky's stars only on the full venue (the light venue: none)
  const starLevel = quality === 'low' ? 0 : 1;
  return {
    mesh,
    uniforms,
    // a time-of-day session's sky (timeOfDay.js SESSIONS[t].sky) and sun direction: uniform writes only
    setSession(k, sunDir) {
      uniforms.uZenith.value.set(k.zenith);
      uniforms.uHorizon.value.set(k.horizon);
      uniforms.uGround.value.set(k.ground);
      uniforms.uSunColor.value.set(k.sunColor);
      uniforms.uSunDir.value.set(sunDir[0], sunDir[1], sunDir[2]).normalize();
      uniforms.uCloudCover.value = k.cloudCover;
      uniforms.uCloudShade.value.fromArray(k.cloudShade);
      uniforms.uCloudLit.value.fromArray(k.cloudLit);
      uniforms.uCloudSun.value = k.cloudSun;
      uniforms.uSunDisc.value = k.sunDisc;
      const glow = k.horizonGlow;
      const dome = uniforms.uDome.value.set(k.dome);
      dome.setRGB(dome.r + glow[0], dome.g + glow[1], dome.b + glow[2]);
      uniforms.uStars.value = k.stars * starLevel;
      uniforms.uDither.value = skyDither(k);
    },
    update(dt) {
      uniforms.uCloudOffset.value.x += dt * 0.0016;
      uniforms.uCloudOffset.value.y += dt * 0.0006;
    },
  };
}

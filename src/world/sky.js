// Sky dome: zenith-to-horizon gradient, sun disc and glow matching the
// directional light, and a drifting cloud layer from one tileable texture
// projected onto a virtual cloud plane (perspective toward the horizon for
// free). One draw call, one texture fetch per pixel; it is drawn after the
// opaque venue, so the stands' depth rejects most of its pixels.
// (Perf pass 5: it was three fetches and a dozen pow / exp a pixel for a
// nearly still image. The clouds' two octaves and how lit they are toward
// each time of day's sun are baked into the one tile (cloudTexture), so a
// change of the time of day still uploads nothing; the gradient, the haze and
// the wide glow come from the dome's vertices, its rings closer together
// toward the horizon (RINGS); the tight glow and the disc are only worked out
// near the sun, the stars only at night.)
// The time of day (timeOfDay.js) sets its uniforms: the colours, the clouds'
// shade and lit colours, the sun disc, the stadium's light dome over the
// horizon at night (at golden hour the low sun's glow there) and a few stars (a hashed cell per 0.36 degrees, about
// 2 px wide in the headset, still: no twinkle; uStars 0 skips them).
// A shallow gradient (night: zenith to horizon only ~14 / 8 / 2 levels of
// 8 bits) is dithered (uDither 1: +-0.5 of the last bit, interleaved
// gradient noise from gl_FragCoord, no texture, the same program): no bands.
// Day and golden hour keep uDither 0 and the very same pixels (SKY_DITHER).
import * as THREE from 'three';
import { makeRng, fbmTile, makeTileNoise } from './textures.js';
import { SESSIONS } from './timeOfDay.js';

// The clouds' tile: r the two octaves' sum, g, b, a how lit that spot is with the sun of LIT_BY's sessions (one
// tap toward it: denser there = this side is in the cloud's shade). OCTAVE: a whole number, so the sum tiles too.
const OCTAVE = 3;
const LIT_BY = ['day', 'golden', 'night'];
const toSun = (d) => {
  const l = Math.hypot(d[0], d[2]) || 1;
  return [d[0] / l, d[2] / l];
};
function cloudTexture(size, n) { // (n: the noise's own size, a power of two)
  // (Blind audit: "flat periwinkle": the clouds were a veil.) Fair-weather cumulus: where they are is a slow
  // field; what they look like is billows, |noise| octave on octave: round heads with creases between them, which
  // eat into the cloud from its edge
  const rng = makeRng(2024);
  const where = fbmTile(n, 4, 3, rng, 0.45);
  const f = new Float32Array(n * n);
  for (let o = 0, amp = 0.5; o < (n >= 512 ? 5 : 4); o++, amp *= 0.55) {
    const noise = makeTileNoise(9 << o, rng);
    for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i++) f[i] += amp * Math.abs(2 * noise((x / n) * (9 << o), (y / n) * (9 << o)) - 1);
  }
  for (let i = 0; i < f.length; i++) f[i] = Math.max(0, Math.min(1, (where[i] - 0.5) * 2.3 + 0.36 + (0.42 - f[i]) * 0.62));
  const m = n - 1;
  const at = (u, v) => {
    const x = u * n - 0.5;
    const y = (1 - v) * n - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const a = (y0 & m) * n;
    const b = ((y0 + 1) & m) * n;
    const i = x0 & m;
    const j = (x0 + 1) & m;
    const p = f[a + i] + (f[a + j] - f[a + i]) * (x - x0);
    return p + (f[b + i] + (f[b + j] - f[b + i]) * (x - x0) - p) * (y - y0);
  };
  const suns = LIT_BY.map((id) => toSun(SESSIONS[id].light.sunDir));
  const data = new Uint8Array(size * size * 4);
  for (let y = 0, o = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++, o += 4) {
      const u = (x + 0.5) / size;
      const c = at(u, v);
      data[o] = Math.round((c * 0.75 + at(u * OCTAVE + 0.37, v * OCTAVE + 0.37) * 0.25) * 255);
      for (let k = 0; k < 3; k++) {
        const lit = 0.62 + (c - at(u + suns[k][0] * 0.035, v + suns[k][1] * 0.035)) * 0.75 * 4.4;
        data[o + 1 + k] = Math.round(Math.max(0.25, Math.min(1, lit)) * 255);
      }
    }
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; // (soft clouds: nothing for anisotropy to sharpen)
  t.needsUpdate = true;
  return t;
}

// The dome: elevations of its rings (degrees), where the gradient bends most.
const RINGS = Object.freeze([90, 70, 54, 42, 32, 24, 17.5, 12.5, 8.8, 6, 4, 2.5, 1.4, 0.6, 0, -2.5, -5.8, -21.6]);
const SECTORS = 32;
function dome(radius) {
  const pos = [];
  const idx = [];
  for (const e of RINGS) {
    const c = Math.cos((e * Math.PI) / 180) * radius;
    for (let i = 0; i <= SECTORS; i++) {
      const a = (i / SECTORS) * Math.PI * 2;
      pos.push(c * Math.cos(a), Math.sin((e * Math.PI) / 180) * radius, c * Math.sin(a));
    }
  }
  const w = SECTORS + 1;
  for (let j = 0; j < RINGS.length - 1; j++) {
    for (let i = 0; i < SECTORS; i++) {
      const a = j * w + i;
      if (j > 0) idx.push(a, a + 1, a + w);
      idx.push(a + 1, a + w + 1, a + w);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

const vert = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uCloudSun;
uniform vec3 uLob; // how soon the sky deepens over the horizon; the clouds' share where lobs are seen; the pale band under them
varying vec3 vDir;
varying vec3 vSky; // the clear sky
varying vec3 vHaze; // what far clouds melt into
varying vec3 vGlow; // the sun through the clouds
varying vec3 vLayer; // the clouds' share, the haze's share of them, the dome of light
void main() {
  vDir = position;
  vec3 d = normalize(position);
  float h = d.y;
  float up = max(h, 0.0);
  float sd = max(dot(d, uSunDir), 0.0);
  // sky: deep zenith, a wide milky band at the horizon, warmer toward the sun
  vec3 horizon = mix(uHorizon, uHorizon * vec3(1.06, 1.0, 0.9), pow(sd, 3.0));
  vSky = mix(horizon, uZenith, 1.0 - exp(-up * uLob.x));
  vSky = mix(vSky, horizon * 1.04, max(exp(-up * 14.0) * 0.6, uLob.z * (1.0 - smoothstep(0.15, 0.26, up))));
  vSky = mix(vSky, uGround, (1.0 - smoothstep(-0.1, 0.0, h)));
  vSky += uSunColor * (pow(sd, 8.0) * 0.12);
  vHaze = horizon * 1.05;
  vGlow = uSunColor * (pow(sd, 5.0) * uCloudSun);
  // the clouds are thin where a lob is seen, 12 to 55 degrees up over either baseline: a yellow ball is no
  // lighter than a sunlit cloud
  float along = abs(d.z) / max(length(d.xz), 1e-4);
  float lob = smoothstep(0.17, 0.25, h) * (1.0 - smoothstep(0.8, 0.9, h)) * smoothstep(0.5, 0.75, along);
  vLayer = vec3(smoothstep(0.01, 0.25, h) * mix(1.0, uLob.y, lob), exp(-up * 9.0) * 0.55, exp(-up * 5.0));
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // on the far plane
}
`;
const frag = /* glsl */ `
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform sampler2D uClouds;
uniform vec2 uCloudOffset;
uniform vec3 uCloudSide; // which of the tile's three suns
uniform float uCloudCover;
uniform vec3 uCloudShade;
uniform vec3 uCloudLit;
uniform float uSunDisc;
uniform vec3 uDome;
uniform float uStars;
uniform float uDither;
varying vec3 vDir;
varying vec3 vSky;
varying vec3 vHaze;
varying vec3 vGlow;
varying vec3 vLayer;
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
  return (1.0 - smoothstep(0.02, 0.24, r)) * (0.35 + 0.65 * starHash(c + 5.0));
}
void main() {
  vec3 d = normalize(vDir);
  float sd = dot(d, uSunDir);
  vec3 col = vSky;
  if (sd > 0.9) col += uSunColor * (pow(sd, 90.0) * 0.6);
  if (vLayer.x > 0.0) {
    vec4 tile = texture2D(uClouds, d.xz / (max(d.y, 0.0) + 0.3) * 0.36 + uCloudOffset);
    float k = clamp((tile.r - uCloudCover) / 0.11, 0.0, 1.0);
    // (graphics audit: "one or two smudged clouds in a flat gradient") a thin high veil trails off round the heads
    float veil = clamp((tile.r - uCloudCover + 0.2) * 5.0, 0.0, 1.0);
    float dens = max(k * k * (3.0 - 2.0 * k), 0.2 * veil * veil) * vLayer.x;
    if (dens > 0.0) { // (clear sky: nothing to shade)
      vec3 cloud = mix(uCloudShade, uCloudLit, dot(tile.gba, uCloudSide) * smoothstep(uCloudCover, uCloudCover + 0.5, tile.r + 0.12)) + vGlow;
      // far clouds melt into the horizon haze
      col = mix(col, mix(cloud, vHaze, vLayer.y), dens * 0.93);
    }
    if (uStars > 0.0) col += vec3(0.8, 0.85, 1.0) * (uStars * starField(d) * (1.0 - dens) * smoothstep(0.12, 0.45, d.y));
  }
  // the sun: a small bright core with a soft edge (polish pass 2: it was a hard-edged flat disc)
  if (sd > 0.9986) {
    float core = smoothstep(0.9986, 0.99992, sd);
    col += uSunColor * (core * core * uSunDisc);
  }
  col += uDome * vLayer.z;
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
    uZenith: { value: new THREE.Color(0x0a50ac) },
    uHorizon: { value: new THREE.Color(0xb6d8ea) },
    uGround: { value: new THREE.Color(0x6f7a72) },
    uSunColor: { value: new THREE.Color(0xfff1d6) },
    uSunDir: { value: new THREE.Vector3(sunDir.x, sunDir.y, sunDir.z).normalize() },
    uClouds: { value: quality === 'low' ? cloudTexture(384, 256) : cloudTexture(768, 512) },
    uCloudOffset: { value: new THREE.Vector2(0.13, 0.41) },
    uCloudSide: { value: new THREE.Vector3(1, 0, 0) },
    uCloudCover: { value: 0.61 },
    uCloudShade: { value: new THREE.Vector3(0.33, 0.41, 0.55) },
    uCloudLit: { value: new THREE.Vector3(0.69, 0.71, 0.745) },
    uCloudSun: { value: 0.35 },
    uLob: { value: new THREE.Vector3(5.4, 0.2, 0.4) },
    uSunDisc: { value: 3.0 },
    uDome: { value: new THREE.Color(0x000000) },
    uStars: { value: 0 },
    uDither: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: frag, side: THREE.BackSide, depthWrite: false });
  const mesh = new THREE.Mesh(dome(150), mat);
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
      // (the session whose sun this is, in the tile)
      const side = LIT_BY.findIndex((id) => SESSIONS[id].sky === k);
      uniforms.uCloudSide.value.set(side <= 0 ? 1 : 0, side === 1 ? 1 : 0, side === 2 ? 1 : 0);
      uniforms.uCloudCover.value = k.cloudCover;
      uniforms.uCloudShade.value.fromArray(k.cloudShade);
      uniforms.uCloudLit.value.fromArray(k.cloudLit);
      uniforms.uCloudSun.value = k.cloudSun;
      uniforms.uLob.value.fromArray(k.lob);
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

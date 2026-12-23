// The playing surface: one big quad from wall to wall with
//   - a per-surface colour map (court + surround, wear, stripes, scuffs),
//   - a tiling detail map for close-up grain (acrylic sand, clay grit, grass),
//   - a baked shadow map (R = sun visibility, G = ambient occlusion) so the
//     net, walls, chair and benches feel grounded with no shadow maps at run time,
//   - court lines evaluated ANALYTICALLY in the fragment shader, box-filtered
//     against the pixel footprint. In VR the lines are seen at grazing angles
//     from 2 to 30 m; a filtered analytic line stays razor sharp up close and
//     fades smoothly with distance instead of shimmering or z-fighting.
import * as THREE from 'three';
import { COURT, NET, SURFACES, netHeightAt } from '../core/constants.js';
import { makeRng, makeCanvas, canvasTexture, blob, grainPattern, hex, fbmTile } from './textures.js';
import { WALL, shadowOffset, SPEED_BOARD, SPEED_BOARD_YAW } from './layout.js';
import { furnitureShadows } from './furniture.js';
import { occluders, projectToGround, SHADOW_LEVEL } from './sunlight.js';
import { paintWordmark } from './branding.js';
import { TOD_GLSL } from './timeOfDay.js';

const W = WALL.x;
const L = WALL.z;

// Per-surface shading parameters (detail strength, line dust, ...).
// windscreen: wall tint; accent: seats, chairs, signage backgrounds, fascia.
// Hard: blue court on green, deep blue walls. Clay: terracotta with bottle-
// green walls. Grass: green on green with dark forest-green walls.
// sheen: [strength, shininess, opposition] of the sun on the surface: a
// broad satin highlight (acrylic most, clay least) broken up by the wear
// map, and the back-scatter brightening around the antisolar point (your
// own shadow's direction) that rough clay and grass show.
// Contact occlusion baked in the shadow texture's B channel: `wall` at the
// foot of every windscreen fading out over `band` metres, and the share of
// the sun it also takes (`sun`), so the court reads as meeting the walls and
// the furniture standing on it, in sun as well as in shade.
export const CONTACT = Object.freeze({ band: 0.32, wall: 0.62, sun: 0.55 });

// nightSpec (round 8): the floodlight banks' glossy reflections at night
// (NIGHT below), acrylic most, clay a trace, none on grass.
// grit (closing pass, hard; polish pass 2: clay's grains and grass's blades, the octave only, at
// about the detail map's scale so it shows at your feet): [fine octave's amplitude, its scale x
// detailScale, roller streaks' amplitude, the satin lobe's strength]: the
// acrylic's sand within 3 m (a second, finer octave of the detail map faded
// out by its own pixel footprint, so it never shimmers), the squeegee's
// faint streaks along the court (analytic, faded the same way), and a
// tighter gloss that the grit breaks up; scuff wear at the baselines and the
// service T is painted (paintScuffs) and polishes the gloss there.
export const SURFACE_LOOK = Object.freeze({
  hard: { detailScale: 2.6, detail: 0.16, detail2: 0.05, grit: Object.freeze([0.06, 3.1, 0.035, 0.07]), lineDust: 0.0, windscreen: 0x1d3461, accent: 0x33609f, markColor: 0xd8dcc8, sheen: [0.09, 10, 0.04], nightSpec: 0.15 },
  clay: { detailScale: 1.4, detail: 0.3, detail2: 0.08, grit: Object.freeze([0.62, 0.95, 0, 0]), lineDust: 0.42, windscreen: 0x1f4239, accent: 0x32735e, markColor: 0x7a2c14, sheen: [0.025, 4, 0.12], nightSpec: 0.02 },
  grass: { detailScale: 2.3, detail: 0.5, detail2: 0.1, grit: Object.freeze([0.5, 0.8, 0, 0]), lineDust: 0.08, windscreen: 0x1d3a28, accent: 0x377350, markColor: 0x2c5222, sheen: [0.04, 5, 0.14], nightSpec: 0 },
});

// Night (round 8: it read as "day with a dark sky": the run-off was as bright
// as the court). runOff: the court surface outside the doubles lines, x this
// at night, easing in from `ease` m beyond the lines (the banks aim at the
// court); windscreen: their colour at night (world.js); banks: the four
// floodlight banks as line lights (stadium.js floodlights(): along z at
// x = +-14.7 m, 10.2 m up; along x at z = -23.8 m, 9.4 m up, and +23.8 m,
// 15 m up), each an analytic Blinn-Phong lobe of exponent `exp` at the
// point of the bank nearest the mirrored view ray: an elongated streak along
// the bank, as a glossy court shows a long light, x the surface's nightSpec.
// Golden hour's sky fill on the court in shadow (closing pass): its colour
// (the blue-violet sky) and amount (x the surface colour, x the shade, x the
// ambient occlusion). The near half read at a luminance of 38-51 against
// 89-119 by day.
export const GOLDEN_FILL = Object.freeze({ color: Object.freeze([0.56, 0.64, 0.95]), amount: 0.5 });

export const NIGHT = Object.freeze({ runOff: 0.55, ease: Object.freeze([0.1, 1.4]), windscreen: 0.95, exp: 90 });

// Line rectangles in |x|,|z| space (mirror symmetric). Lower bounds are
// negative for lines that straddle an axis so the box filter stays exact.
// ITF: measurements are to the outside of the lines (centre service line is centred).
function lineRects() {
  const { halfLength: hl, singlesHalf: sh, doublesHalf: dh, serviceLine: sl, lineWidth: lw, baselineWidth: bw, centreMark: cm } = COURT;
  const r = (x0, x1, z0, z1) => new THREE.Vector4(x0, x1, z0, z1);
  return [
    r(-dh, dh, hl - bw, hl), // baselines
    r(dh - lw, dh, -hl, hl), // doubles sidelines
    r(sh - lw, sh, -hl, hl), // singles sidelines
    r(-sh, sh, sl - lw, sl), // service lines
    r(-lw / 2, lw / 2, -sl, sl), // centre service line
    r(-lw / 2, lw / 2, hl - bw - cm, hl - bw + 0.001), // centre marks
  ];
}

const groundVert = /* glsl */ `
varying vec2 vCourt;
`;
const groundFragPars = /* glsl */ `
${TOD_GLSL}
varying vec2 vCourt;
uniform sampler2D uDetail;
uniform sampler2D uDetailSoft; // the same, no anisotropy
uniform sampler2D uShadow;
uniform float uDetailScale;
uniform vec3 uDetailAmt; // fine, medium, line dust
uniform vec4 uGrit; // SURFACE_LOOK grit: finer octave's amplitude, its scale, streaks, gloss
uniform vec3 uLineColor;
uniform vec4 uLines[6];
uniform vec2 uHalf;
uniform vec3 uSunDir; // world, toward the sun
uniform vec3 uSunCol; // the sun's diffuse irradiance factor (colour x intensity / pi)
uniform vec3 uSheen; // strength, shininess, opposition
uniform float uNightSpec; // the banks' reflections at night (SURFACE_LOOK nightSpec)
// Blinn-Phong with Schlick's Fresnel (F0 0.04), 1 at a grazing 80 degrees:
// a court seen from high up reflects little, seen from a player's eye a lot
float bankLobe(vec3 h, vec3 v) {
  float f = 0.04 + 0.96 * pow(1.0 - clamp(dot(v, h), 0.0, 1.0), 5.0);
  return pow(max(h.y, 0.0), ${NIGHT.exp.toFixed(1)}) * min(1.0, f * 2.4);
}
// a floodlight bank along x (z = zb, hb up, x within +-a): Blinn-Phong at its
// point nearest the mirrored view ray (v: toward the eye; a flat court)
float bankAlongX(vec3 p, vec3 v, float zb, float hb, float a) {
  float rz = -v.z;
  float t = abs(rz) > 1e-4 ? (zb - p.z) / rz : -1.0;
  float x = clamp(p.x - v.x * max(t, 0.0), -a, a);
  vec3 h = normalize(normalize(vec3(x, hb, zb) - p) + v);
  return t > 0.0 ? bankLobe(h, v) : 0.0;
}
float bankAlongZ(vec3 p, vec3 v, float xb, float hb, float a) {
  float rx = -v.x;
  float t = abs(rx) > 1e-4 ? (xb - p.x) / rx : -1.0;
  float z = clamp(p.z - v.z * max(t, 0.0), -a, a);
  vec3 h = normalize(normalize(vec3(xb, hb, z) - p) + v);
  return t > 0.0 ? bankLobe(h, v) : 0.0;
}
float todCourtSun(float baked, vec2 q) {
  vec3 p = vec3(q.x, 0.0, q.y);
  // golden: the half-space, and the net's shadow along the low sun (mesh 0.55, the tape darker)
  // (the sunlit ground a little over 1: the low sun's warm wash reads on the blue court too)
  float g = 0.15 + 1.2 * todPlaneLit(p);
  if (q.y < 0.0 && uTodPlane.y > 0.0) {
    float hy = -q.y * uTodPlane.z / uTodPlane.y; // height the ray toward the sun crosses the net plane
    float xc = q.x - q.y * uTodPlane.x / uTodPlane.y;
    float inNet = step(abs(xc), ${NET.postX.toFixed(3)}) * smoothstep(1.0, 0.94, hy);
    g *= 1.0 - inNet * mix(0.45, 0.75, smoothstep(0.86, 0.93, hy));
  }
  // night: the pool, the net's shadows from the banks behind each end (both sides, short)
  float n = todPool(q) * (1.0 - 0.2 * step(abs(q.x), ${NET.postX.toFixed(3)}) * smoothstep(1.7, 0.15, abs(q.y)));
  return mix(mix(baked, n, uTod.x), baked * g, uTod.y);
}
// 1D value noise (the squeegee's streaks across x)
float gritHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float gritNoise(float x) {
  float i = floor(x);
  float f = fract(x);
  return mix(gritHash(i), gritHash(i + 1.0), f * f * (3.0 - 2.0 * f));
}
// the worn zones (baseline middles, the service T's), 0..1: scuffs polish the gloss
float courtScuffZone(vec2 p) {
  vec2 a = abs(p);
  vec2 b = vec2(a.x / 2.4, (a.y - 12.1) / 1.1);
  vec2 t = vec2(a.x / 0.9, (a.y - 6.3) / 0.8);
  return exp(-dot(b, b)) + 0.55 * exp(-dot(t, t));
}
// Rubber marks in the worn zones (closing pass): one short, curved, tapered
// stroke in some 0.3 m cells (more in the middle of a zone), analytic so
// it stays crisp underfoot and box-filtered by the pixel footprint aa
// (m; taken outside this branch) so it fades to its average far away.
// Returns the mark's darkening, 0..~0.5.
float rubberMarks(vec2 p, float zone, float aa, float grit) {
  vec2 cs = p / 0.3 + vec2(0.37, 0.61);
  vec2 ci = floor(cs);
  vec2 f = fract(cs);
  float h1 = gritHash(ci.x * 7.13 + ci.y * 113.7);
  if (h1 > zone * 0.7) return 0.0;
  float h2 = gritHash(h1 * 91.7 + 3.1);
  float h3 = gritHash(h2 * 57.3 + 1.7);
  float h4 = gritHash(h3 * 33.1 + 5.3);
  vec2 c = vec2(0.3 + 0.4 * h2, 0.3 + 0.4 * h3);
  float an = h4 * 6.2832;
  vec2 q = mat2(cos(an), -sin(an), sin(an), cos(an)) * (f - c);
  float L = 0.12 + 0.2 * fract(h4 * 7.0);
  float t = clamp(q.x / L, -1.0, 1.0);
  float y0 = (fract(h2 * 13.0) - 0.5) * 0.5 * L * (1.0 - t * t);
  float d = length(vec2(q.x - t * L, q.y - y0));
  // thin, pointed at both ends, darkest where the sole bit (a comma), streaked by the grit
  float w = (0.008 + 0.014 * fract(h3 * 11.0)) * (1.0 - t * t);
  float a = aa / 0.3;
  float cov = clamp((w - d) / a + 0.5, 0.0, 1.0) * clamp(2.0 * w / a, 0.0, 1.0);
  float along = 0.5 + 0.5 * t * (fract(h2 * 5.0) > 0.5 ? 1.0 : -1.0);
  return cov * (0.22 + 0.28 * fract(h1 * 17.0)) * mix(1.0, 0.25, along) * clamp(0.7 + grit * 2.0, 0.2, 1.3);
}
float boxCov(float p, float a, float b, float w) {
  float h = 0.5 * w;
  return clamp((min(p + h, b) - max(p - h, a)) / w, 0.0, 1.0);
}
float courtLines(vec2 p, vec2 dx, vec2 dy) {
  // pixel footprint per axis, slightly widened to kill crawl at grazing angles
  vec2 w = max(vec2(length(vec2(dx.x, dy.x)), length(vec2(dx.y, dy.y))) * 1.25, vec2(1e-4));
  vec2 a = abs(p);
  if (a.x > 5.6 || a.y > 12.0) return 0.0;
  float c = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 r = uLines[i];
    c = max(c, boxCov(a.x, r.x, r.y, w.x) * boxCov(a.y, r.z, r.w, w.y));
  }
  return c;
}
`;
const groundFragMap = /* glsl */ `
#include <map_fragment>
float courtWear = 0.5;
float courtLineCov = 0.0;
float courtGrit = 0.0;
float courtScuff = 0.0;
// (polish pass 2, perf.md "Pixel cost") The court fills half the view at a grazing angle, where an
// anisotropic fetch is up to 8 fetches. Only the painted court and the grain take one; the soft layers
// (d2, d3, the shadows: nothing in them finer than a few texels) take one trilinear fetch, a level or so
// finer than its default (uDetailSoft: the same texture without anisotropy), and what has faded out is
// not fetched at all.
vec2 courtDx = dFdx(vCourt);
vec2 courtDy = dFdy(vCourt);
float courtFoot = sqrt(max(dot(courtDx, courtDx), dot(courtDy, courtDy))); // the pixel's long side on the ground (m)
{
  vec2 cp = vCourt;
  float d1 = 0.5; // (its mean, where a pixel covers over 90 of its grains)
  if (courtFoot * uDetailScale * 256.0 < 90.0) d1 = texture2D(uDetail, cp * uDetailScale).r;
  float d2 = texture2D(uDetailSoft, cp * (uDetailScale * 0.137) + vec2(0.31, 0.77), -1.5).g;
  // the sheen's wear: the 2.8 m tile of d2 blended with a 7.6 m one at an
  // unrelated scale and angle, so no tile repeat or 3 m blotch shows from
  // up high (it read as cloudy patches in the broadcast view)
  float d3 = texture2D(uDetailSoft, mat2(0.8, -0.6, 0.6, 0.8) * cp * (uDetailScale * 0.051) + vec2(0.63, 0.12), -1.5).g;
  courtWear = 0.5 + (d2 - 0.5) * 0.45 + (d3 - 0.5) * 0.35;
  float cov = courtLines(cp, courtDx, courtDy);
  courtLineCov = cov;
  // (closing pass) the grit: a finer octave (uGrit.y x the detail scale, turned off the tile's axes, its
  // own noise in B) and the squeegee's streaks along z; each fades out once its cells are under ~1.5 px
  // (its own derivatives), so neither can shimmer; the painted lines are smoother (a third of the grit)
  vec2 gq = mat2(0.6, 0.8, -0.8, 0.6) * cp * (uDetailScale * uGrit.y) + vec2(0.17, 0.53);
  vec2 gw = fwidth(gq) * 256.0;
  float gFade = 1.0 - smoothstep(0.5, 1.5, max(gw.x, gw.y));
  float d4 = 0.5;
  if (gFade > 0.0) d4 = texture2D(uDetailSoft, gq).b;
  float sx = cp.x * 14.0 + (d3 - 0.5) * 3.0;
  float sFade = 1.0 - smoothstep(0.25, 0.7, fwidth(sx));
  float streak = 0.0;
  if (uGrit.z * sFade > 0.0) streak = (gritNoise(sx) * 0.65 + gritNoise(sx * 2.3 + 7.1) * 0.35 - 0.5) * (0.6 + 0.8 * d2);
  courtGrit = (d1 - 0.5) + (d4 - 0.5) * gFade;
  float smooth1 = 1.0 - 0.66 * cov;
  if (uGrit.w > 0.0) {
    float zone = courtScuff = courtScuffZone(cp);
    if (zone > 0.04) diffuseColor.rgb *= 1.0 - rubberMarks(cp, zone, length(abs(courtDx) + abs(courtDy)), courtGrit) * (1.0 - cov * 0.5);
  }
  diffuseColor.rgb *= 1.0 + ((d1 - 0.5) * uDetailAmt.x + (d4 - 0.5) * uGrit.x * gFade + streak * uGrit.z * sFade) * smooth1 + (d2 - 0.5) * uDetailAmt.y;
  // a soft gradient across the whole surface: a touch brighter toward the
  // sun's side (+x, +z), the far shaded corner a touch deeper (+-4 %)
  diffuseColor.rgb *= 1.0 + 0.04 * clamp(cp.x / 9.1 * 0.55 + cp.y / 18.3 * 0.45, -1.0, 1.0);
  float dust = uDetailAmt.z * smoothstep(0.3, 0.8, d2 * 0.7 + d1 * 0.5);
  vec3 lc = mix(uLineColor, diffuseColor.rgb * 1.6, dust);
  diffuseColor.rgb = mix(diffuseColor.rgb, lc, cov);
}
`;
const groundFragLight = /* glsl */ `
{
  vec2 suv = vec2((vCourt.x + uHalf.x) / (2.0 * uHalf.x), 1.0 - (vCourt.y + uHalf.y) / (2.0 * uHalf.y));
  vec3 sh = texture2D(uShadow, suv, -1.0).rgb;
  // the time of day (timeOfDay.js): golden hour's half-space shade (and the
  // net's long shadow) over the baked sun; at night the floodlights' pool
  // and the net's two faint shadows instead of it
  if (todOn()) sh.r = todCourtSun(sh.r, vCourt);
  // B: contact occlusion, all of the sky and part of the sun
  reflectedLight.directDiffuse *= sh.r * mix(1.0, sh.b, ${CONTACT.sun.toFixed(2)});
  reflectedLight.indirectDiffuse *= sh.g * sh.b;
  // (closing pass) golden hour: the court in the stand's long shadow is lit by the open sky above it
  // (a cool fill, GOLDEN_FILL), so the ball and the lines stay readable there; the sunlit part and the
  // shadow's warm-cool contrast stay
  if (uTod.y > 0.0) {
    float shade = 1.0 - clamp(sh.r, 0.0, 1.0);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(${GOLDEN_FILL.color.map((c) => c.toFixed(3)).join(', ')}) * (uTod.y * shade * sh.g * ${GOLDEN_FILL.amount.toFixed(3)});
  }
  // the sun on the surface: a broad satin highlight, uneven with wear, and
  // the back-scatter glow around the antisolar point; only where the baked
  // sun reaches (sh.r), so both agree with the painted shadows
#if NUM_DIR_LIGHTS > 0
  vec3 Lv = directionalLights[0].direction; // (the sun, in view space already)
#else
  vec3 Lv = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
#endif
  vec3 Vv = normalize(vViewPosition);
  vec3 Hv = normalize(Lv + Vv);
  // the painted lines are smoother than the textured surface: a tighter,
  // stronger satin highlight on them (the court paint's sheen)
  float shin = uSheen.y * (1.0 + 1.5 * courtLineCov);
  float spec = pow(max(dot(normal, Hv), 0.0), shin) * uSheen.x * (0.7 + 0.6 * courtWear) * (1.0 + 1.6 * courtLineCov);
  float opp = uSheen.z * pow(max(dot(Vv, Lv), 0.0), 16.0);
  // (closing pass) the acrylic's gloss: a tighter lobe the grit breaks up (the sand's grains catch it or
  // not), polished a little where the players' soles have worn it (the baselines, the T's)
  if (uGrit.w > 0.0) {
    float gl = clamp(1.0 + courtGrit * 3.2, 0.0, 2.0) * (1.0 + 0.6 * courtScuff) * (1.0 - 0.5 * courtLineCov);
    spec += pow(max(dot(normal, Hv), 0.0), 48.0) * uGrit.w * gl;
  }
  reflectedLight.directDiffuse += uSunCol * sh.r * (spec + opp * diffuseColor.rgb);
  // night (round 8, NIGHT): the run-off outside the doubles lines darker, the
  // banks' long reflections on a glossy court
  if (uTod.x > 0.0) {
    float outside = max(abs(vCourt.x) - ${(5.485).toFixed(3)}, abs(vCourt.y) - ${(11.885).toFixed(3)});
    float ro = mix(1.0, ${NIGHT.runOff.toFixed(3)}, uTod.x * smoothstep(${NIGHT.ease[0].toFixed(2)}, ${NIGHT.ease[1].toFixed(2)}, outside));
    reflectedLight.directDiffuse *= ro;
    reflectedLight.indirectDiffuse *= ro;
    if (uNightSpec > 0.0) {
      vec3 pw = vec3(vCourt.x, 0.0, vCourt.y);
      vec3 vw = normalize(cameraPosition - pw);
      float b = bankAlongZ(pw, vw, 14.7, 10.2, 18.3) + bankAlongZ(pw, vw, -14.7, 9.9, 18.3) + bankAlongX(pw, vw, -23.8, 9.4, 9.1) + bankAlongX(pw, vw, 23.8, 15.0, 9.1);
      reflectedLight.directDiffuse += uSunCol * (b * uNightSpec * uTod.x * (0.7 + 0.6 * courtWear) * (1.0 + 0.8 * courtLineCov) * ro * ro);
    }
  }
}
#include <aomap_fragment>
`;

// ---------------------------------------------------------------- painting

function worldCanvas(cw, ch) {
  const c = makeCanvas(cw, ch);
  const g = c.getContext('2d');
  // draw in metres: x right, z down (canvas top = far end, z = -L)
  g.setTransform(cw / (2 * W), 0, 0, ch / (2 * L), cw / 2, ch / 2);
  return { c, g, ppm: cw / (2 * W) };
}

function fillCourt(g, s) {
  g.fillStyle = hex(s.surround);
  g.fillRect(-W, -L, 2 * W, 2 * L);
  g.fillStyle = hex(s.court);
  g.fillRect(-COURT.doublesHalf, -COURT.halfLength, COURT.doublesWidth, COURT.length);
}

function tonal(g, rng, n, rMin, rMax, alpha) {
  for (let i = 0; i < n; i++) {
    const light = rng() < 0.5;
    const r = rMin + rng() * (rMax - rMin);
    blob(g, (rng() * 2 - 1) * W, (rng() * 2 - 1) * L, r, r * (0.5 + rng() * 0.8), light ? 'rgba(255,255,255,A)' : 'rgba(0,0,0,A)', alpha * (0.5 + rng()), rng() * 3);
  }
}

// Around-the-baseline positions where players stand and push off.
function baselineSpot(rng, end, spreadX = 2.6, depth = 1.6) {
  const x = (rng() + rng() + rng() - 1.5) * spreadX;
  const z = end * (COURT.halfLength + (rng() * 1.3 - 0.35) * depth);
  return [x, z];
}

// The tournament logotype painted on the surround behind each baseline in the
// court colour (reads upright from the opposite end, like the painted names
// on real hard courts).
function paintApron(g, s) {
  const w = 9;
  const h = 1.4;
  const z = COURT.halfLength + 3.3;
  const col = hex(s.court);
  g.save();
  g.globalAlpha = 0.9;
  paintWordmark(g, -w / 2, -z - h / 2, w, h, col, { emblem: true });
  g.translate(0, z);
  g.rotate(Math.PI);
  paintWordmark(g, -w / 2, -h / 2, w, h, col, { emblem: true });
  g.restore();
}

// The hard court's surround: the logotype again on each side run-off by
// the net (court colour, reading from the court: the long run-offs are the
// biggest plain areas you see), a faintly worn path where the players walk
// from the baselines to their chairs at the changeovers, and the odd fuzz
// mark of a ball that landed out. Painted into the same texture: no cost.
function paintSurround(g, s, rng) {
  const col = hex(s.court);
  const x = COURT.doublesHalf + COURT.runSide / 2;
  for (const sx of [-1, 1]) {
    for (const zc of [-7.2, 7.2]) {
      g.save();
      g.translate(sx * x, zc);
      g.rotate(sx * Math.PI / 2); // the letters' foot toward the court
      g.globalAlpha = 0.75;
      paintWordmark(g, -2.3, -0.38, 4.6, 0.76, col, { emblem: true });
      g.restore();
    }
  }
  // the changeover walk: baseline corners on the chair side to the benches
  for (const end of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      const xz = -COURT.doublesHalf - 0.6 - 0.9 * Math.sin(t * Math.PI * 0.5);
      const z = end * (COURT.halfLength - 1 - t * 7.5);
      blob(g, xz, z, 0.55, 1.1, 'rgba(225,235,230,A)', 0.022 + rng() * 0.012, (rng() - 0.5) * 0.3);
    }
  }
  // balls that landed out: behind the baselines and wide of the sidelines
  for (let i = 0; i < 70; i++) {
    const back = rng() < 0.6;
    const x = back ? (rng() * 2 - 1) * COURT.doublesHalf : (rng() < 0.5 ? -1 : 1) * (COURT.doublesHalf + 0.2 + rng() * 1.6);
    const z = back ? (rng() < 0.5 ? -1 : 1) * (COURT.halfLength + 0.15 + Math.pow(rng(), 1.5) * 3) : (rng() * 2 - 1) * 10;
    blob(g, x, z, 0.035 + rng() * 0.03, 0.08 + rng() * 0.08, 'rgba(225,230,190,A)', 0.035 + rng() * 0.05, (rng() - 0.5) * 0.6);
  }
}

function paintHard(g, s, rng) {
  fillCourt(g, s);
  tonal(g, rng, 60, 0.8, 3.5, 0.012);
  // squeegee passes: an acrylic court is laid in long overlapping strokes
  // down its length, each a touch lighter or darker, with a faint ridge
  // where two meet. Reads as a flat, even, factory-made surface with a
  // little life in it, instead of cloudy noise.
  for (let x = -W; x < W; ) {
    const w = 0.9 + rng() * 0.5;
    const light = rng() < 0.5;
    const a = 0.012 + rng() * 0.014;
    g.fillStyle = light ? `rgba(255,255,255,${a})` : `rgba(0,10,30,${a})`;
    g.fillRect(x, -L, w, 2 * L);
    g.fillStyle = `rgba(255,255,255,${0.02 + rng() * 0.015})`;
    g.fillRect(x + w - 0.02, -L, 0.03, 2 * L);
    x += w - 0.05;
  }
  paintApron(g, s);
  paintSurround(g, s, makeRng(29)); // its own stream: the wear below stays where it was
  // worn acrylic behind the baselines (lighter, slightly grey), a polished
  // band right along the baseline where the players push off
  for (const end of [-1, 1]) {
    blob(g, 0, end * 12.5, 3.2, 1.5, 'rgba(200,210,220,A)', 0.05);
    blob(g, 0, end * 12.1, 1.5, 0.7, 'rgba(210,215,225,A)', 0.05);
    for (let i = 0; i < 26; i++) {
      const x = (rng() + rng() - 1) * 4.2;
      blob(g, x, end * (COURT.halfLength + (rng() - 0.3) * 0.9), 0.5 + rng() * 0.9, 0.18 + rng() * 0.3, 'rgba(205,212,222,A)', 0.025 + rng() * 0.03, (rng() - 0.5) * 0.3);
    }
    // rubber sole marks: short soft dark smudges
    for (let i = 0; i < 160; i++) {
      const [x, z] = baselineSpot(rng, end, 3.2, 2.2);
      g.strokeStyle = `rgba(20,24,30,${0.015 + rng() * 0.025})`; // (closing pass: half; the shader's rubberMarks are the crisp ones)
      g.lineWidth = 0.05 + rng() * 0.06;
      g.lineCap = 'round';
      g.beginPath();
      const a = rng() * Math.PI * 2;
      const len = 0.08 + rng() * 0.3;
      g.moveTo(x, z);
      g.quadraticCurveTo(x + Math.cos(a) * len * 0.5 + (rng() - 0.5) * 0.2, z + Math.sin(a) * len * 0.5, x + Math.cos(a) * len, z + Math.sin(a) * len);
      g.stroke();
    }
  }
  // ball fuzz scuffs: faint yellow-grey smudges where balls land
  for (let i = 0; i < 220; i++) {
    let x;
    let z;
    const t = rng();
    if (t < 0.45) {
      // serves: in the service boxes, biased toward the service line
      x = (rng() * 2 - 1) * COURT.singlesHalf * 0.95;
      z = (rng() < 0.5 ? -1 : 1) * (COURT.serviceLine - Math.pow(rng(), 1.8) * 4.5);
    } else {
      // rally balls: deep, between service line and baseline
      x = (rng() + rng() - 1) * COURT.singlesHalf;
      z = (rng() < 0.5 ? -1 : 1) * (7 + rng() * 4.8);
    }
    blob(g, x, z, 0.035 + rng() * 0.03, 0.08 + rng() * 0.1, 'rgba(225,230,190,A)', 0.04 + rng() * 0.07, (rng() - 0.5) * 0.6);
  }
  // felt fluff skids just inside the service lines: thin streaks along the
  // ball's path (z), greenish-yellow, fading out
  for (let i = 0; i < 140; i++) {
    const end = rng() < 0.5 ? -1 : 1;
    const x = (rng() * 2 - 1) * COURT.singlesHalf * 0.9;
    const z = end * (COURT.serviceLine - 0.2 - Math.pow(rng(), 1.5) * 2.2);
    const len = 0.12 + rng() * 0.22;
    g.save();
    g.translate(x, z);
    g.rotate((rng() - 0.5) * 0.35);
    const gr = g.createLinearGradient(0, -len * end, 0, len * end);
    const a = 0.05 + rng() * 0.08;
    gr.addColorStop(0, 'rgba(214,224,150,0)');
    gr.addColorStop(0.35, `rgba(214,224,150,${a})`);
    gr.addColorStop(1, 'rgba(214,224,150,0)');
    g.fillStyle = gr;
    g.fillRect(-0.025, -len, 0.05, 2 * len);
    g.restore();
  }
  paintScuffs(g, makeRng(41)); // (closing pass: its own stream, the rest stays where it was)
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = grainPattern(g, 128, rng, 0.035);
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  g.restore();
}

// Scuff wear on the hard court (closing pass): where players push off and
// turn, the acrylic is polished paler: a worn band along the middle of each
// baseline, a smaller patch at each service T (the serve-and-volley landing
// and the split step). The rubber's sole marks are drawn in the shader
// (rubberMarks: crisp underfoot, which this 2 cm texel map cannot be), and
// the gloss is polished in the same zones (courtScuffZone).
function paintScuffs(g, rng) {
  for (const end of [-1, 1]) {
    const zb = end * (COURT.halfLength - COURT.baselineWidth / 2);
    // polished pale band straddling the baseline middle
    blob(g, 0, zb + end * 0.25, 2.6, 0.75, 'rgba(214,222,232,A)', 0.07);
    blob(g, 0, zb + end * 0.1, 1.3, 0.45, 'rgba(222,228,236,A)', 0.06);
    for (let i = 0; i < 14; i++) blob(g, (rng() - 0.5) * 4, zb + end * (rng() * 1.2 - 0.2), 0.3 + rng() * 0.4, 0.12 + rng() * 0.15, 'rgba(220,226,234,A)', 0.03 + rng() * 0.03, (rng() - 0.5) * 0.4);
    // the service T
    blob(g, 0, end * (COURT.serviceLine + 0.15), 0.9, 0.6, 'rgba(214,222,232,A)', 0.05);
  }
}

function paintClay(g, s, rng) {
  fillCourt(g, s);
  tonal(g, rng, 110, 0.6, 3.2, 0.05);
  // drag-brush sweeps: big overlapping loops of slightly lighter/darker grit,
  // each with fine bristle striations
  for (let i = 0; i < 16; i++) {
    const cx = (rng() * 2 - 1) * 5;
    const cz = (rng() * 2 - 1) * 13;
    const r = 3 + rng() * 6;
    const light = i % 2 === 0;
    g.strokeStyle = light ? 'rgba(255,214,170,0.045)' : 'rgba(90,30,10,0.045)';
    g.lineWidth = 1.1 + rng() * 0.8;
    g.beginPath();
    g.arc(cx, cz, r, 0, Math.PI * 2);
    g.stroke();
    for (let k = 0; k < 10; k++) {
      g.strokeStyle = (k + i) % 2 ? 'rgba(255,220,180,0.025)' : 'rgba(80,25,8,0.025)';
      g.lineWidth = 0.02 + rng() * 0.03;
      g.beginPath();
      const a0 = rng() * Math.PI * 2;
      g.arc(cx, cz, r - 0.8 + k * 0.15 + rng() * 0.05, a0, a0 + 1.5 + rng() * 3);
      g.stroke();
    }
  }
  // drag-mat passes: long straight bands across the court (along x), each
  // with fine parallel bristle lines, overlapping slightly at the turns
  for (let z = -L + 0.2; z < L; z += 1.8) {
    const zz = z + (rng() - 0.5) * 0.2;
    g.fillStyle = rng() < 0.5 ? 'rgba(255,215,175,0.03)' : 'rgba(95,32,10,0.03)';
    g.fillRect(-W, zz, 2 * W, 1.75);
    for (let k = 0; k < 14; k++) {
      g.fillStyle = k % 2 ? 'rgba(255,220,185,0.035)' : 'rgba(85,28,8,0.035)';
      g.fillRect(-W, zz + k * 0.125 + rng() * 0.03, 2 * W, 0.018 + rng() * 0.02);
    }
  }
  for (const end of [-1, 1]) {
    // the swept, dusty, lighter zone behind the baseline where players slide
    blob(g, 0, end * 13.0, 4.6, 1.9, 'rgba(232,160,118,A)', 0.2);
    blob(g, 0, end * 12.5, 2.6, 0.9, 'rgba(238,172,130,A)', 0.14);
    // compacted darker strip right on the baseline
    blob(g, 0, end * 11.95, 3.4, 0.35, 'rgba(110,40,15,A)', 0.12);
    // slide marks: long streaks mostly along x, lighter grit pushed aside
    for (let i = 0; i < 70; i++) {
      const [x, z] = baselineSpot(rng, end, 3.4, 2.0);
      const len = 0.4 + rng() * 1.3;
      const ang = (rng() - 0.5) * 0.5 + (rng() < 0.15 ? Math.PI / 2 : 0);
      g.save();
      g.translate(x, z);
      g.rotate(ang);
      g.fillStyle = `rgba(${rng() < 0.5 ? '235,170,130' : '90,32,12'},${0.05 + rng() * 0.08})`;
      g.beginPath();
      g.ellipse(0, 0, len / 2, 0.05 + rng() * 0.06, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    // footprints
    for (let i = 0; i < 260; i++) {
      const [x, z] = baselineSpot(rng, end, 3.0, 2.4);
      g.fillStyle = `rgba(95,32,12,${0.04 + rng() * 0.06})`;
      g.beginPath();
      g.ellipse(x, z, 0.05, 0.11, rng() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
  }
  // a few old ball marks
  for (let i = 0; i < 90; i++) {
    const x = (rng() * 2 - 1) * COURT.singlesHalf;
    const z = (rng() < 0.5 ? -1 : 1) * (3 + rng() * 8.8);
    blob(g, x, z, 0.04, 0.12 + rng() * 0.1, 'rgba(105,38,15,A)', 0.12 + rng() * 0.1, (rng() - 0.5) * 0.4);
  }
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = grainPattern(g, 128, rng, 0.025); // 2 cm blotches up close; the grains are the detail map's
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  g.restore();
}

function paintGrass(g, s, rng) {
  fillCourt(g, s);
  // mown stripes across the court (parallel to the net), aligned on the net
  const stripe = COURT.halfLength / 12;
  for (let i = -20; i < 20; i++) {
    g.fillStyle = i % 2 === 0 ? 'rgba(255,255,230,0.075)' : 'rgba(0,20,0,0.06)';
    g.fillRect(-W, i * stripe, 2 * W, stripe);
  }
  tonal(g, rng, 90, 0.6, 3, 0.035);
  // a gently worn centre lane and the T, where serve-volleyers land
  for (const end of [-1, 1]) {
    blob(g, 0, end * 6.4, 1.6, 0.9, 'rgba(190,200,120,A)', 0.14);
    blob(g, 0, end * 6.6, 0.75, 0.55, 'rgba(165,160,98,A)', 0.3);
    for (let i = 0; i < 70; i++) {
      const x = (rng() + rng() - 1) * 1.1;
      const z = end * (6.6 + (rng() + rng() - 1) * 0.8);
      blob(g, x, z, 0.06 + rng() * 0.14, 0.05 + rng() * 0.1, rng() < 0.6 ? 'rgba(150,140,92,A)' : 'rgba(140,148,80,A)', 0.2 + rng() * 0.3, rng() * 3);
    }
  }
  // baseline wear: dry yellow-green halo, then bare earth broken up with tufts
  for (const end of [-1, 1]) {
    blob(g, 0, end * 12.4, 3.8, 1.9, 'rgba(165,170,95,A)', 0.38);
    for (const sx of [-1, 1]) blob(g, sx * 2.9, end * 12.6, 1.2, 1.0, 'rgba(175,175,100,A)', 0.3);
    for (let i = 0; i < 420; i++) {
      const u = rng() * 2 - 1;
      const v = rng() * 2 - 1;
      if (u * u + v * v > 1) continue;
      const fall = 1 - Math.sqrt(u * u + v * v);
      const x = u * 2.3;
      const z = end * (12.35 + v * 0.9);
      const earth = rng() < 0.7;
      blob(g, x, z, 0.08 + rng() * 0.22, 0.06 + rng() * 0.14, earth ? 'rgba(152,142,92,A)' : 'rgba(138,146,78,A)', (0.25 + 0.5 * fall) * (0.5 + rng() * 0.5), rng() * 3);
    }
    blob(g, 0, end * 12.25, 1.1, 0.45, 'rgba(150,138,90,A)', 0.5);
  }
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  // (polish pass 2: 0.12 -> 0.03. At your feet one of these texels is 2 cm: strong per-texel noise read
  // as a pixel mosaic; the blades are the detail map's)
  g.fillStyle = grainPattern(g, 128, rng, 0.03);
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  g.restore();
}

function paintSurface(id, quality) {
  const s = SURFACES[id];
  const cw = quality === 'low' ? 512 : 1024;
  const { c, g } = worldCanvas(cw, cw * 2);
  const rng = makeRng(id === 'hard' ? 11 : id === 'clay' ? 23 : 37);
  if (id === 'clay') paintClay(g, s, rng);
  else if (id === 'grass') paintGrass(g, s, rng);
  else paintHard(g, s, rng);
  return canvasTexture(c, { anisotropy: quality === 'low' ? 2 : 4 }); // (the lines are drawn by the shader: only wear and the logotypes)
}

// Acrylic sand: white noise, slightly softened (a grain's light spills into
// its neighbours), stretched around 0.5. N x N, tiling.
function acrylicSand(N, rng) {
  const fine = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) fine[i] = rng();
  const t = new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      t[i] = 0.6 * fine[i] + 0.2 * fine[y * N + ((x + 1) % N)] + 0.2 * fine[((y + 1) % N) * N + x];
    }
  }
  for (let i = 0; i < N * N; i++) t[i] = 0.5 + (t[i] - 0.5) * 1.6;
  return t;
}

// (polish pass 2) fine blades along z, thin and short, light tips and dark roots, for grass's grit octave
function grassBlades(N, rng) {
  const f = new Float32Array(N * N).fill(0.5);
  for (let k = 0; k < 9000; k++) {
    const x = Math.floor(rng() * N);
    const y = Math.floor(rng() * N);
    const len = 2 + Math.floor(rng() * 5);
    const v = rng();
    const lean = (rng() - 0.5) * 0.8;
    for (let j = 0; j < len; j++) {
      const xx = (((x + Math.round(lean * j)) % N) + N) % N;
      const yy = (y + j) % N;
      f[yy * N + xx] = 0.5 + (v - 0.5) * 0.9 + 0.25 * (j / len - 0.5);
    }
  }
  return f;
}
// (polish pass 2) crushed brick, for clay's grit octave (3 mm a texel: at 2 mm it was finer than a headset
// pixel and filtered away): dust, and on it distinct grains, each its own shade, some catching the light
// with a dark side under them
function clayGrains(N, rng) {
  const f = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) f[i] = rng();
  const t = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) t[y * N + x] = 0.5 * f[y * N + x] + 0.25 * f[y * N + ((x + 1) % N)] + 0.25 * f[((y + 1) % N) * N + x];
  for (let i = 0; i < N * N; i++) t[i] = 0.5 + (t[i] - 0.5) * 0.9;
  for (let k = 0; k < 6500; k++) {
    const x = Math.floor(rng() * N);
    const y = Math.floor(rng() * N);
    const v = rng();
    const light = v < 0.45;
    const g = light ? 0.66 + rng() * 0.32 : 0.36 - rng() * 0.28;
    const w = rng() < 0.3 ? 2 : 1;
    const h = rng() < 0.2 ? 2 : 1;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) t[((y + j) % N) * N + ((x + i) % N)] = g;
    if (light && w === 2) for (let i = 0; i < w; i++) t[((y + h) % N) * N + ((x + i) % N)] = 0.24; // its shade
  }
  let m = 0;
  for (let i = 0; i < N * N; i++) m += t[i];
  m = 0.5 - m / (N * N);
  for (let i = 0; i < N * N; i++) t[i] += m; // (the mean stays 0.5: the court's colour does not move)
  return t;
}

// 256² tiling detail: R = fine grain around 0.5, G = medium-scale variation,
// B = the hard court's finer grit octave (closing pass).
function paintDetail(id) {
  const N = 256;
  const rng = makeRng(id === 'hard' ? 5 : id === 'clay' ? 6 : 7);
  const c = makeCanvas(N, N);
  const g = c.getContext('2d');
  const med = fbmTile(N, 4, 4, rng, 0.55);
  const img = g.createImageData(N, N);
  const fine = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) fine[i] = rng();
  if (id === 'grass') {
    // blades: short streaks along z with random brightness
    fine.fill(0.5);
    for (let k = 0; k < 2600; k++) {
      const x = Math.floor(rng() * N);
      const y = Math.floor(rng() * N);
      const len = 3 + Math.floor(rng() * 9);
      const v = rng();
      const lean = rng() - 0.5;
      for (let j = 0; j < len; j++) {
        const xx = (((x + Math.round(lean * j * 0.6)) % N) + N) % N;
        const yy = (y + j) % N;
        fine[yy * N + xx] = v * (0.6 + 0.4 * (j / len));
      }
    }
  } else if (id === 'clay') {
    // coarse grit: blur the noise a little, then sprinkle bright and dark grains
    const t = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let sum = 0;
        for (let k = -1; k <= 1; k++) for (let m = -1; m <= 1; m++) sum += fine[((y + k + N) % N) * N + ((x + m + N) % N)];
        t[y * N + x] = sum / 9;
      }
    }
    for (let i = 0; i < N * N; i++) fine[i] = 0.5 + (t[i] - 0.5) * 1.4;
    // (polish pass 2) the brush's bristles: long fine streaks across the court, light and dark by turns
    for (let k = 0; k < 420; k++) {
      const x = Math.floor(rng() * N);
      const y = Math.floor(rng() * N);
      const len = 25 + Math.floor(rng() * 90);
      const v = (k % 2 ? 1 : -1) * (0.05 + rng() * 0.09);
      for (let j = 0; j < len; j++) fine[((y + Math.round(j * 0.02 * (k % 3))) % N) * N + ((x + j) % N)] += v * Math.sin((Math.PI * (j + 0.5)) / len);
    }
    for (let k = 0; k < 600; k++) {
      const x = Math.floor(rng() * N);
      const y = Math.floor(rng() * N);
      const v = rng() < 0.5 ? 0.95 : 0.1;
      fine[y * N + x] = v;
      fine[y * N + ((x + 1) % N)] = v * 0.8 + 0.1;
    }
  } else {
    // acrylic: fine sand, slightly softened
    const t = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const i = y * N + x;
        t[i] = 0.6 * fine[i] + 0.2 * fine[y * N + ((x + 1) % N)] + 0.2 * fine[((y + 1) % N) * N + x];
      }
    }
    for (let i = 0; i < N * N; i++) fine[i] = 0.5 + (t[i] - 0.5) * 1.6;
  }
  // B (closing pass, hard): the grit's finer octave, its own sand (court.js uGrit). (Polish pass 2)
  // clay and grass get theirs: the brick dust's grains and the grass's fine blades (the feet-down view
  // read as a blurry mosaic of the 256 tile's texels on both)
  const grit = id === 'hard' ? acrylicSand(N, makeRng(15)) : id === 'grass' ? grassBlades(N, makeRng(16)) : clayGrains(N, makeRng(17));
  for (let i = 0; i < N * N; i++) {
    img.data[i * 4] = Math.max(0, Math.min(255, fine[i] * 255));
    img.data[i * 4 + 1] = Math.max(0, Math.min(255, (0.5 + (med[i] - 0.5) * 2.2) * 255));
    img.data[i * 4 + 2] = grit ? Math.max(0, Math.min(255, grit[i] * 255)) : 128;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return canvasTexture(c, { srgb: false, repeat: true, anisotropy: 2 }); // (the grain within a few metres of you)
}

// Baked lighting for the ground. R: sun visibility (1 lit, 0 shadow).
// G: ambient occlusion. Painted with 'darken' so overlapping shadows don't double.
// Project the venue occluders (walls with the front row, back walls, the
// sweeping roof) onto the ground, one soft layer per kind: the farther the
// occluder, the wider its penumbra.
function paintVenueShadows(g, cw, ch) {
  const groups = { wall: 0.07, crowd: 0.16, back: 0.45, roof: 0.45 };
  const occ = occluders();
  const hasFilter = 'filter' in g;
  for (const [kind, blurM] of Object.entries(groups)) {
    const layer = makeCanvas(cw, ch);
    const lg = layer.getContext('2d');
    lg.setTransform(g.getTransform());
    lg.fillStyle = '#fff';
    lg.fillRect(-W - 2, -L - 2, 2 * W + 4, 2 * L + 4);
    lg.globalCompositeOperation = 'darken';
    let any = false;
    for (const q of occ) {
      if (q.kind !== kind) continue;
      const pts = q.pts.map(projectToGround);
      // skip shadows that land entirely outside the walls
      if (pts.every(([x, z]) => Math.abs(x) > W + 0.5 || Math.abs(z) > L + 0.5)) {
        const xs = pts.map((p) => p[0]);
        const zs = pts.map((p) => p[1]);
        const crosses = Math.min(...xs) < W && Math.max(...xs) > -W && Math.min(...zs) < L && Math.max(...zs) > -L;
        if (!crosses) continue;
      }
      const v = 1 - q.opacity * (1 - SHADOW_LEVEL);
      lg.fillStyle = `rgb(${Math.round(v * 255)},255,255)`;
      lg.beginPath();
      hull(pts).forEach(([x, z], i) => (i ? lg.lineTo(x, z) : lg.moveTo(x, z)));
      lg.closePath();
      lg.fill();
      // a thin outline in the same tone closes the antialiased seams
      // between neighbouring roof segments
      lg.strokeStyle = lg.fillStyle;
      lg.lineWidth = 0.08;
      lg.stroke();
      any = true;
    }
    if (!any) continue;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'darken';
    if (hasFilter) g.filter = `blur(${Math.max(0.5, blurM * (cw / (2 * W))).toFixed(1)}px)`;
    g.drawImage(layer, 0, 0);
    g.restore();
  }
  if (hasFilter) g.filter = 'none';
}

function paintShadows(quality, casters = []) {
  const cw = quality === 'low' ? 256 : 512;
  const { c, g, ppm } = worldCanvas(cw, cw * 2);
  g.fillStyle = '#ffffff';
  g.fillRect(-W, -L, 2 * W, 2 * L);
  const hasFilter = 'filter' in g;
  const blur = (m) => {
    if (hasFilter) g.filter = m > 0 ? `blur(${Math.max(0.5, m * ppm).toFixed(1)}px)` : 'none';
  };
  const sun = (v) => `rgb(${Math.round(v * 255)},255,255)`;
  const ao = (v, a = 1) => `rgba(255,${Math.round(v * 255)},255,${a})`;
  const off = shadowOffset;

  g.globalCompositeOperation = 'darken';
  // --- venue: walls, front row, roof
  paintVenueShadows(g, cw, cw * 2);
  g.globalCompositeOperation = 'darken';

  // --- net: translucent mesh band, the tape line, posts, sticks, strap
  blur(0.03);
  const xs = [-NET.postX, -NET.singlesStickX, 0, NET.singlesStickX, NET.postX];
  g.fillStyle = sun(0.6);
  g.beginPath();
  g.moveTo(-NET.postX, 0);
  g.lineTo(NET.postX, 0);
  for (let i = xs.length - 1; i >= 0; i--) {
    const h = netHeightAt(xs[i]) - 0.05;
    const p = off(h);
    g.lineTo(xs[i] + p.x, p.z);
  }
  g.closePath();
  g.fill();
  g.strokeStyle = sun(0.22);
  g.lineWidth = 0.06;
  g.beginPath();
  for (let i = 0; i < xs.length; i++) {
    const p = off(netHeightAt(xs[i]) - 0.025);
    if (i === 0) g.moveTo(xs[i] + p.x, p.z);
    else g.lineTo(xs[i] + p.x, p.z);
  }
  g.stroke();
  const stick = (x, h, w, v) => {
    const p = off(h);
    g.strokeStyle = sun(v);
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x + p.x, p.z);
    g.stroke();
  };
  for (const sx of [-1, 1]) {
    stick(sx * NET.postX, NET.postHeight + 0.05, NET.postRadius * 2, 0.15);
    stick(sx * NET.singlesStickX, NET.postHeight, 0.03, 0.3);
  }
  stick(0, NET.centreHeight, 0.05, 0.45);

  // --- umpire chair: legs, platform, seat + back, sun shade
  blur(0.12);
  const box = (x0, x1, z0, z1, h0, h1, v) => {
    // shadow of a solid box = hull of its bottom and top footprints
    const a = off(h0);
    const b = off(h1);
    const pts = [];
    for (const p of [a, b]) for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) pts.push([x + p.x, z + p.z]);
    g.fillStyle = sun(v);
    g.beginPath();
    hull(pts).forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
    g.closePath();
    g.fill();
  };
  // the umpire chair, benches, coolers, racks and line chairs (furniture.js)
  const furn = furnitureShadows();
  for (const [x0, x1, z0, z1, h0, h1, v] of furn.boxes) box(x0, x1, z0, z1, h0, h1, v);
  {
    // the speed display: a turned panel on a post
    const S = SPEED_BOARD;
    const c = Math.cos(SPEED_BOARD_YAW);
    const s = Math.sin(SPEED_BOARD_YAW);
    const hw = S.width / 2 + 0.08;
    const pts = [];
    for (const h of [S.y - S.height / 2 - 0.08, S.y + S.height / 2 + 0.23]) {
      const p = off(h);
      for (const [a, d] of [[-hw, -0.13], [hw, -0.13], [hw, 0], [-hw, 0]]) pts.push([S.x + a * c + d * s + p.x, S.z - a * s + d * c + p.z]);
    }
    g.fillStyle = sun(0.35);
    g.beginPath();
    hull(pts).forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
    g.closePath();
    g.fill();
    box(S.x - 0.05, S.x + 0.05, S.z - 0.05, S.z + 0.05, 0, S.y - S.height / 2, 0.3);
  }
  // people and cameras around the court: soft capsules along the sun
  blur(0.1);
  g.lineCap = 'round';
  for (const c of casters) {
    const p = off(c.h);
    g.strokeStyle = sun(0.38);
    g.lineWidth = 2 * c.r;
    g.beginPath();
    g.moveTo(c.x, c.z);
    g.lineTo(c.x + p.x * 0.92, c.z + p.z * 0.92);
    g.stroke();
  }

  // --- ambient occlusion
  g.globalCompositeOperation = 'multiply';
  blur(0);
  const d = 0.9;
  g.save();
  // left/right walls: gradients across x, full length in z
  let gr = g.createLinearGradient(-W, 0, -W + d, 0);
  gr.addColorStop(0, ao(0.5));
  gr.addColorStop(1, ao(1));
  g.fillStyle = gr;
  g.fillRect(-W - 0.1, -L - 0.1, d + 0.1, 2 * L + 0.2);
  gr = g.createLinearGradient(W, 0, W - d, 0);
  gr.addColorStop(0, ao(0.5));
  gr.addColorStop(1, ao(1));
  g.fillStyle = gr;
  g.fillRect(W - d, -L - 0.1, d + 0.1, 2 * L + 0.2);
  gr = g.createLinearGradient(0, -L, 0, -L + d);
  gr.addColorStop(0, ao(0.5));
  gr.addColorStop(1, ao(1));
  g.fillStyle = gr;
  g.fillRect(-W - 0.1, -L - 0.1, 2 * W + 0.2, d + 0.1);
  gr = g.createLinearGradient(0, L, 0, L - d);
  gr.addColorStop(0, ao(0.5));
  gr.addColorStop(1, ao(1));
  g.fillStyle = gr;
  g.fillRect(-W - 0.1, L - d, 2 * W + 0.2, d + 0.1);
  g.restore();
  blur(0.08);
  // under the net: a thin occlusion line, darker blobs at posts
  g.fillStyle = ao(0.8);
  g.fillRect(-NET.postX, -0.05, NET.postX * 2, 0.1);
  for (const sx of [-1, 1]) {
    blob(g, sx * NET.postX, 0, 0.18, 0.18, 'rgba(255,128,255,A)', 0.9);
  }
  blur(0.2);
  for (const [x, z, rx, rz, v] of furn.contact) {
    g.fillStyle = ao(Math.min(0.8, v + 0.05));
    g.fillRect(x - rx - 0.05, z - rz - 0.05, 2 * rx + 0.1, 2 * rz + 0.1);
  }
  for (const c of casters) blob(g, c.x, c.z, c.r * 1.6, c.r * 1.6, 'rgba(255,150,255,A)', 0.8);

  // --- contact occlusion (B): the tight darkening where things meet the
  // ground, which dims the sun as well as the sky (groundFragLight): a band
  // along the foot of every wall, and soft patches under the furniture, the
  // net posts and the people on court
  const contact = (v, a = 1) => `rgba(255,255,${Math.round(v * 255)},${a})`;
  blur(0);
  const cd = CONTACT.band;
  for (const [x0, z0, x1, z1, w, h] of [
    [-W, 0, -W + cd, 0, -W - 0.1, -L - 0.1],
    [W, 0, W - cd, 0, W - cd, -L - 0.1],
    [0, -L, 0, -L + cd, -W - 0.1, -L - 0.1],
    [0, L, 0, L - cd, -W - 0.1, L - cd],
  ]) {
    gr = g.createLinearGradient(x0, z0, x1, z1);
    gr.addColorStop(0, contact(CONTACT.wall));
    gr.addColorStop(0.45, contact((1 + CONTACT.wall) / 2 + 0.12));
    gr.addColorStop(1, contact(1));
    g.fillStyle = gr;
    if (x0 !== x1) g.fillRect(w, h, cd + 0.1, 2 * L + 0.2);
    else g.fillRect(w, h, 2 * W + 0.2, cd + 0.1);
  }
  blur(0.12);
  for (const [x, z, rx, rz, v] of furn.contact) blob(g, x, z, rx * 1.15, rz * 1.15, `rgba(255,255,${Math.round(v * 255)},A)`, 1);
  for (const sx of [-1, 1]) blob(g, sx * NET.postX, 0, 0.13, 0.13, 'rgba(255,255,150,A)', 1);
  for (const c of casters) blob(g, c.x, c.z, c.r * 1.1, c.r * 1.1, 'rgba(255,255,175,A)', 1);
  if (hasFilter) g.filter = 'none';
  g.globalCompositeOperation = 'source-over';
  return canvasTexture(c, { srgb: false, anisotropy: 1 }); // (soft: one trilinear fetch a level finer, groundFragLight)
}

// Convex hull (monotone chain) of [x, z] points.
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const up = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  up.pop();
  lo.pop();
  return lo.concat(up);
}

// ---------------------------------------------------------------- assembly

export function createCourt({ surface = 'hard', quality = 'high', casters = [], sunDir = null, sunColor = null, tod = null } = {}) {
  const geo = new THREE.PlaneGeometry(2 * W, 2 * L, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const uniforms = {
    uDetail: { value: null },
    uDetailSoft: { value: null },
    uShadow: { value: paintShadows(quality, casters) },
    uDetailScale: { value: 1 },
    uDetailAmt: { value: new THREE.Vector3() },
    uGrit: { value: new THREE.Vector4() },
    uLineColor: { value: new THREE.Color() },
    uLines: { value: lineRects() },
    uHalf: { value: new THREE.Vector2(W, L) },
    uSunDir: { value: sunDir ? sunDir.clone() : new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    uSunCol: { value: sunColor ? sunColor.clone() : new THREE.Color(0.85, 0.82, 0.76) },
    uSheen: { value: new THREE.Vector3() },
    uNightSpec: { value: 0 },
    // the time of day's session uniforms (world.js shares one set; timeOfDay.js TOD_GLSL)
    uTod: tod ? tod.uTod : { value: new THREE.Vector4(0, 0, 1, 1) },
    uTodPlane: tod ? tod.uTodPlane : { value: new THREE.Vector4(0, 0, 0, 0) },
    uTodLed: tod ? tod.uTodLed : { value: 0 },
  };
  let sheenK = 1; // the session's factor on the sheen (setSheen)
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + groundVert)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCourt = position.xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + groundFragPars)
      .replace('#include <map_fragment>', groundFragMap)
      .replace('#include <aomap_fragment>', groundFragLight);
  };
  mat.customProgramCacheKey = () => 'tennis-ground-v7';
  mat.userData.textures = [uniforms.uShadow.value];
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'court';
  mesh.userData.uniforms = uniforms;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();

  const cache = {};
  let current = null;
  function setSurface(id) {
    if (!SURFACES[id]) id = 'hard';
    if (id === current) return;
    current = id;
    if (!cache[id]) {
      cache[id] = { map: paintSurface(id, quality), detail: paintDetail(id) };
      cache[id].soft = cache[id].detail.clone();
      cache[id].soft.anisotropy = 1;
    }
    const look = SURFACE_LOOK[id];
    // free the previous surface's GPU copy (its canvas stays cached, so a
    // switch back re-uploads without repainting)
    if (mat.map && mat.map !== cache[id].map) mat.map.dispose();
    mat.map = cache[id].map;
    mat.needsUpdate = true;
    uniforms.uDetail.value = cache[id].detail;
    uniforms.uDetailSoft.value = cache[id].soft;
    mat.userData.textures = [uniforms.uShadow.value, cache[id].detail, cache[id].soft];
    uniforms.uDetailScale.value = look.detailScale;
    uniforms.uDetailAmt.value.set(look.detail, look.detail2, look.lineDust);
    uniforms.uGrit.value.fromArray(look.grit);
    uniforms.uLineColor.value.set(SURFACES[id].line);
    uniforms.uSheen.value.fromArray(look.sheen);
    if (sheenK !== 1) {
      uniforms.uSheen.value.x *= sheenK;
      uniforms.uSheen.value.z *= sheenK;
    }
    uniforms.uNightSpec.value = look.nightSpec;
  }
  setSurface(surface);
  // the time of day: the sun's (or the key light's) direction and colour for
  // the sheen, and a factor on its strength. Uniform writes only.
  function setLight(dir, color, sheen = 1) {
    uniforms.uSunDir.value.set(dir[0], dir[1], dir[2]);
    uniforms.uSunCol.value.copy(color);
    sheenK = sheen;
    const look = SURFACE_LOOK[current];
    uniforms.uSheen.value.fromArray(look.sheen);
    if (sheenK !== 1) {
      uniforms.uSheen.value.x *= sheenK;
      uniforms.uSheen.value.z *= sheenK;
    }
  }
  return { mesh, setSurface, setLight, get surface() { return current; } };
}

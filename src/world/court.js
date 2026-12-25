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
import { makeRng, makeCanvas, blob, grainPattern, hex, fbmTile } from './textures.js';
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
// (fourth audit: the walls stood on the court like cards. The sky's occlusion at their feet, `sky` of it left,
// reaches `reach` metres out, with most of it in the first half metre, and the contact is darker)
export const CONTACT = Object.freeze({ band: 0.6, wall: 0.46, sun: 0.7, sky: 0.38, reach: 1.8 });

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
  hard: { detailScale: 2.6, detail: 0.4, detail2: 0.085, grit: Object.freeze([0.4, 0.7, 0.045, 0.07]), lineDust: 0.0, windscreen: 0x1d3461, accent: 0x33609f, markColor: 0xd8dcc8, sheen: [0.09, 10, 0.04], nightSpec: 0.15 },
  clay: { detailScale: 1.4, detail: 0.3, detail2: 0.08, grit: Object.freeze([0.62, 1, 0, 0]), lineDust: 0.42, windscreen: 0x1f4239, accent: 0x32735e, markColor: 0x7a2c14, sheen: [0.025, 4, 0.12], nightSpec: 0.02 },
  grass: { detailScale: 2.3, detail: 0.5, detail2: 0.1, grit: Object.freeze([0.5, 0.9, 0, 0]), lineDust: 0.08, windscreen: 0x1d3a28, accent: 0x377350, markColor: 0x2c5222, sheen: [0.04, 5, 0.14], nightSpec: 0 },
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
// Golden hour's sky fill on the court (closing pass): its colour (the
// blue-violet sky) and amount (x the surface colour, x the ambient
// occlusion). The near half read at a luminance of 38-51 against 89-119 by
// day. (Third audit: it was in the shade only, and the sun orange, so the
// sunlit blue court was no lighter than the shaded one, L* 29 against 28,
// and greyer: the sky is above both, and GOLDEN_SUN is the sun's share where
// it reaches. Now 12 to 20 L* between them on every surface.)
export const GOLDEN_SUN = 1.85;
export const GOLDEN_FILL = Object.freeze({ color: Object.freeze([0.56, 0.64, 0.95]), amount: 0.5 });

// (Blind audit: the blue court under that orange sun was royal blue in the shade and hardly lighter in the
// sun.) What each surface makes of the evening, x the sun and x the sky on the paint (the lines keep the light
// itself: the grade is divided out of them): blue paint has almost no red to give back, so the sun is lifted there and the sky held
// down: 21 L* from shade to sun, warm on one side, a slate blue on the other. All of it in the ground's vertex
// shader, whose light is one value: nothing per pixel.
export const GOLDEN_GRADE = Object.freeze({
  hard: Object.freeze({ sun: Object.freeze([5.35, 2.2, 1.34]), sky: Object.freeze([0.34, 0.46, 0.41]) }),
  clay: Object.freeze({ sun: Object.freeze([1, 1, 1]), sky: Object.freeze([1, 1, 1]) }),
  grass: Object.freeze({ sun: Object.freeze([1.15, 1.05, 1]), sky: Object.freeze([0.9, 0.86, 0.8]) }),
});

// ... and what the painted lines make of it: the sky's light on them held to this white (luminance 1).
export const GOLDEN_LINE = Object.freeze({ color: Object.freeze([1.09, 0.99, 0.84]), amount: 0.85 });

// By day, the share of the sun's light on the ground (r, g, b) that comes from the open sky instead: what the
// stands' shade keeps.
export const DAY_SHADE = Object.freeze({ hard: [0, 0.01, 0.02], clay: [0.03, 0.085, 0.2], grass: [0, 0.01, 0.03] });

export const NIGHT = Object.freeze({ runOff: 0.44, ease: Object.freeze([0.1, 1.4]), windscreen: 0.95, exp: 90 });

// The grain fades out between GRAIN_FAR and twice that of its texels to a pixel (standing: about 3 to 4.3 m
// away; it is under a mip's average by then), sooner in the light program; how hard it breaks up the gloss.
const GRAIN_FAR = 4;
const GRAIN_FAR_LIGHT = 2.5;
// How much more of the grain there is on the ground at your feet, and how far the paint's edge is worn in (metres).
const GRAIN_NEAR = 1.45;
const LINE_WORN = 0.011;
const GRAIN_GLINT = 3;
// how much more of the sun's satin sheen at a level view (x the wear's square, 0.1-0.5) on the hard court
const LOW_SHEEN = 14;
const SPARKLE = [0.12, 0.3]; // of the gloss, everywhere in the sun: underfoot, and more at a level view

// The ground is drawn by its own short shaders (perf pass, docs/dev/reports/perf.md "The court"): it is
// half of the view, all of it at your feet. What does not change from pixel to pixel is not worked out
// per pixel: the wear, the squeegee's streaks and the slow gradient are baked into the colour map
// (bakeSurface), the light on a flat ground is one value (the vertex shader has three's own lights), the
// worn zones, the night's run-off and the banks' reflections come from the grid's vertices, and the lines
// are only evaluated in the grid's cells near one, against that cell's own two (aLineLo, aLineHi). (Perf pass 5: the
// sheen's lobes come from the vertices too. They are broad, a cell is 0.45 m, and they were a third of what every
// pixel worked out. Perf pass 7: the gloss as well, the night's pool and net shadow, the light on the white
// lines; the contact occlusion is in the shadow map's other channels, bakeShade; the rubber marks are in the grain.)
//
// Two programs, one set of uniforms: COURT_FULL (map, shade, grain, rubber marks) and the light one
// (map, shade and grain; no marks, gloss or back-scatter), for the Performance tier and for
// setDetail('low') inside a session. Same colours, same lines, same shadows.
const groundVert = /* glsl */ `
#include <common>
#include <lights_pars_begin>
attribute vec4 aShade; // the shade at the corner (bakeShade); a: the cell needs the map itself (its vertex b's, groundGeometry)
attribute vec4 aLineLo; // the cell's lines: one along z (x, z), one along x (x, z), from here ...
attribute vec4 aLineHi; // ... to here; none: past everything
varying vec2 vGUv;
varying vec3 vShade;
flat varying vec2 vCell; // the cell needs the shadow map; a line is near
flat varying vec4 vLineLo;
flat varying vec4 vLineHi;
varying vec3 vSpec; // the satin, the painted line's, the gloss
varying vec3 vLow; // the worn zone; the satin's rise at a low look; the sky's share (night: less on the run-off)
varying vec4 vTodV; // x: the sun (golden: unclamped; night: the pool), w: its most; the golden net shadow's height and x
flat varying vec3 vSunIrr; // direct / pi, on the flat ground: on the paint
flat varying vec3 vSkyIrr;
flat varying vec3 vSunLine; // ... and what the white lines make of it
flat varying vec3 vSkyLine;
uniform vec2 uHalf;
uniform float uNightSpec; // the banks' reflections at night (SURFACE_LOOK nightSpec)
uniform vec3 uSunDir; // world, toward the sun
uniform vec3 uLook;
uniform vec3 uSheen; // strength, shininess, opposition
uniform vec3 uSunCol; // the sun's diffuse irradiance factor (colour x intensity / pi)
uniform vec3 uGoldSun; // GOLDEN_GRADE
uniform vec3 uGoldSky;
uniform vec3 uDayShade; // DAY_SHADE
${TOD_GLSL}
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
// the worn zones (baseline middles, the service T's), 0..1: scuffs polish the gloss
float courtScuffZone(vec2 p) {
  vec2 a = abs(p);
  vec2 b = vec2(a.x / 2.4, (a.y - 12.1) / 1.1);
  vec2 t = vec2(a.x / 0.9, (a.y - 6.3) / 0.8);
  return exp(-dot(b, b)) + 0.55 * exp(-dot(t, t));
}
void main() {
  vec3 p = position;
  vGUv = (p.xz + uHalf) / (2.0 * uHalf);
  vLow = vec3(courtScuffZone(p.xz), 0.0, 1.0);
  vShade = aShade.rgb;
  vCell = vec2(aShade.a, step(aLineLo.x, 90.0) + step(aLineLo.w, 90.0));
  vLineLo = aLineLo;
  vLineHi = aLineHi;
  // the sun on the surface. Flat ground: N.H and V.H come from V.L and the heights
  vec3 V = normalize(cameraPosition - p);
  float vl = dot(V, uSunDir);
  float nh = max((V.y + uSunDir.y) * inversesqrt(2.0 + 2.0 * vl + 1e-4), 0.0);
  float satin = pow(nh, uSheen.y);
  // (the painted line's: tighter and stronger)
  vSpec = vec3(satin, 2.6 * pow(satin, 2.5), 0.0) * uSheen.x;
#ifdef COURT_FULL
  if (uLook.z > 0.0) {
    // (fourth audit) as acrylic does, more of the sun the lower you look along it, unevenly where it is worn
    vLow.y = ${LOW_SHEEN.toFixed(1)} * pow(1.0 - V.y, 4.0);
    // the acrylic's gloss, polished a little where the players' soles have worn it
    // (blind audit 11: "light lacks sparkle") and round it the sand's own glitter, stronger the lower you look
    vSpec.z = (pow(nh, 48.0) * (1.0 + 0.6 * vLow.x) + ${SPARKLE[0].toFixed(2)} + ${SPARKLE[1].toFixed(2)} * pow(1.0 - V.y, 3.0)) * uLook.z;
  }
#endif
  vec3 up = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
  vSunIrr = vec3(0.0);
#if NUM_DIR_LIGHTS > 0
  vSunIrr = directionalLights[0].color * (RECIPROCAL_PI * max(dot(up, directionalLights[0].direction), 0.0));
#endif
  vSkyIrr = ambientLightColor * RECIPROCAL_PI;
#if NUM_HEMI_LIGHTS > 0
  vSkyIrr += getHemisphereLightIrradiance(hemisphereLights[0], up) * RECIPROCAL_PI;
#endif
  // (blind audit 11: clay's shade was brown and dull) by day the open sky takes over a part of the sun's light, bluer:
  // the sunlit court keeps its colour, the shade gets lighter and cooler
  vec3 open = vSunIrr * uDayShade * ((1.0 - uTod.x) * (1.0 - uTod.y));
  vSunIrr -= open;
  vSkyIrr += open;
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  // the open sky above the court fills it at golden hour (GOLDEN_FILL): in the stand's long shadow, so the ball and
  // the lines stay readable there, and in the sun as well, which keeps the paint's own colour under it
  vSkyIrr += vec3(${GOLDEN_FILL.color.map((c) => (c * GOLDEN_FILL.amount).toFixed(4)).join(', ')}) * uTod.y;
  // white paint is what an adapted eye takes the light from: it read as cream under the warm sun, and as
  // lavender under the evening's sky (the same brightness)
  vSunLine = mix(vSunIrr, vec3(1.02, 1.0, 0.95) * dot(vSunIrr, LUMA), 0.85 - 0.45 * uTod.y);
  vSkyLine = mix(vSkyIrr, vec3(${GOLDEN_LINE.color.join(', ')}) * dot(vSkyIrr, LUMA), ${GOLDEN_LINE.amount} * uTod.y);
  // the back-scatter glow around your own shadow's direction
  float back = 1.0;
#ifdef COURT_FULL
  back += uSheen.z * pow(max(vl, 0.0), 16.0) * dot(uSunCol, LUMA) / max(dot(vSunIrr, LUMA), 1e-3);
#endif
  vTodV = vec4(back, 2.0, 0.0, back);
  if (uTod.y > 0.0) {
    vSunIrr *= mix(vec3(1.0), uGoldSun, uTod.y);
    vSkyIrr *= mix(vec3(1.0), uGoldSky, uTod.y);
    // golden: the half-space of the sun, linear in the place, so exact between vertices; the pixel clamps it
    // (the sunlit ground well over 1: an orange sun has little that blue paint gives back, GOLDEN_SUN)
    vTodV.x = 0.15 + ${(GOLDEN_SUN - 0.15).toFixed(2)} * (0.5 - uTodPlane.z * (uTodPlane.x * p.x + uTodPlane.y * p.z - uTodPlane.w) * 1.43);
    vTodV.x *= back;
    vTodV.w = ${GOLDEN_SUN.toFixed(2)} * back;
    // the height the ray toward the sun crosses the net's plane, and where
    float s = uTodPlane.y > 0.0 ? -p.z / uTodPlane.y : -1.0;
    vTodV.yz = vec2(s * uTodPlane.z, p.x + s * uTodPlane.x);
  }
  // night (NIGHT): the pool, the net's short shadows from the banks behind each end, the run-off outside the
  // doubles lines darker, the banks' long reflections on a glossy court
  if (uTod.x > 0.0) {
    float outside = max(abs(p.x) - ${(5.485).toFixed(3)}, abs(p.z) - ${(11.885).toFixed(3)});
    float ro = mix(1.0, ${NIGHT.runOff.toFixed(3)}, uTod.x * smoothstep(${NIGHT.ease[0].toFixed(2)}, ${NIGHT.ease[1].toFixed(2)}, outside));
    float pool = todPool(p.xz) * (1.0 - 0.2 * step(abs(p.x), ${NET.postX.toFixed(3)}) * (1.0 - smoothstep(0.15, 1.7, abs(p.z)))) * ro;
    vTodV.xw = vec2(pool * back, 2.0);
    vLow.z = ro;
    if (uNightSpec > 0.0) {
      // (over the pool, which the pixel multiplies all of the shine with)
      float banks = (bankAlongZ(p, V, 14.7, 10.2, 18.3) + bankAlongZ(p, V, -14.7, 9.9, 18.3) + bankAlongX(p, V, -23.8, 9.4, 9.1) + bankAlongX(p, V, 23.8, 15.0, 9.1)) * uNightSpec * uTod.x * ro * ro / pool;
      vLow.y *= vSpec.x / (vSpec.x + banks + 1e-4); // (the satin's alone)
      vSpec.xy += banks * vec2(1.0, 1.8);
    }
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

// mediump: a mobile GPU runs these at twice the rate; places and footprints stay highp
const groundFrag = /* glsl */ `
#include <common>
varying vec2 vGUv;
varying mediump vec3 vLow;
varying mediump vec3 vSpec;
uniform vec2 uHalf;
varying mediump vec3 vShade;
flat varying mediump vec2 vCell;
flat varying vec4 vLineLo;
flat varying vec4 vLineHi;
varying highp vec4 vTodV;
flat varying mediump vec3 vSunIrr;
flat varying mediump vec3 vSkyIrr;
flat varying mediump vec3 vSunLine;
flat varying mediump vec3 vSkyLine;
uniform mediump sampler2D uMap; // the painted court with what bakeSurface adds; a: the wear
uniform mediump sampler2D uShadow; // bakeShade. r: the sun, g: the sky, b: the sun at night (its contact occlusion alone)
uniform mediump sampler2D uGrain; // r: sand, crushed brick or blades, around 0.5; g: the rubber marks (hard)
uniform vec3 uGrainScale; // tiles a metre, texels a metre; the tile's offset (its mirror lines off the centre line)
uniform vec3 uLook; // grain, line dust, gloss (highp, as uTod: the vertex shader's too)
uniform mediump vec3 uLineColor;
uniform vec3 uSunCol;
uniform vec4 uTod;
void main() {
  vec2 vCourt = (vGUv * 2.0 - 1.0) * uHalf; // (from the one varying: each costs every pixel its interpolation)
  vec2 dx = dFdx(vCourt);
  vec2 dy = dFdy(vCourt);
  vec4 paint = texture2D(uMap, vGUv);
  mediump vec3 col = paint.rgb;
  mediump float wear = paint.a;
  // the grain and the marks: nothing is fetched where a pixel covers more than a couple of dozen of its texels
  vec2 dg = max(abs(dx), abs(dy));
  mediump float gFade = clamp(2.0 - max(dg.x, dg.y) * uGrainScale.y * GRAIN_FADE, 0.0, 1.0);
  mediump float grain = 0.0;
#ifdef COURT_FULL
  if (gFade > 0.0 || vLow.x > 0.1) {
    mediump vec2 g = texture2D(uGrain, vCourt * uGrainScale.x + uGrainScale.z).rg;
    grain = (g.r - 0.5) * gFade;
    // (graphics audit: the odd scuff and ball mark away from the worn zones as well, close to you)
    col *= 1.0 - g.g * max(clamp(vLow.x * 3.0 - 0.3, 0.0, 1.0), 0.4 * gFade) * (0.75 + grain * 1.6);
  }
#else
  if (gFade > 0.0) grain = (texture2D(uGrain, vCourt * uGrainScale.x).r - 0.5) * gFade;
#endif
  mediump vec3 sunIrr = vSunIrr;
  mediump vec3 skyIrr = vSkyIrr;
  // the sun on the surface: a broad satin highlight, uneven with wear, and the gloss, which the grit breaks up; only
  // where the sun reaches (below), so it agrees with the painted shadows
#ifdef COURT_FULL
  mediump float spec = vSpec.x * (0.7 + 0.6 * wear) * (1.0 + vLow.y * wear * wear) + vSpec.z * clamp(1.0 + grain * ${GRAIN_GLINT.toFixed(1)}, 0.0, 2.0);
#else
  mediump float spec = vSpec.x * (0.7 + 0.6 * wear);
#endif
  mediump float rough = grain * uLook.x * ${GRAIN_NEAR.toFixed(2)};
  if (vCell.y > 0.5) {
    // the share of the pixel's box on the cell's two lines. Its footprint is widened a little to kill crawl at
    // grazing angles, and at least 4 mm: paint has an edge
    vec2 w = max(sqrt(dx * dx + dy * dy) * 1.25, vec2(0.004));
    vec4 lo = (abs(vCourt) - 0.5 * w).xyxy;
    vec4 on = clamp((min(lo + w.xyxy, vLineHi) - max(lo, vLineLo)) / w.xyxy, 0.0, 1.0);
    mediump float cov = max(on.x * on.y, on.z * on.w);
    if (cov > 0.0) {
      // (graphics audit: the lines were cut with a razor) close to you the paint's edge is worn off: ragged by the
      // grit, more where the court is worn and where feet drag over it
      if (gFade > 0.0) {
        vec4 in4 = min(abs(vCourt).xyxy - vLineLo, vLineHi - abs(vCourt).xyxy);
        mediump float in1 = max(min(in4.x, in4.y), min(in4.z, in4.w)) * ${(1 / LINE_WORN).toFixed(1)};
        cov *= 1.0 - gFade * clamp((0.7 * wear + 0.5 * vLow.x + grain * 2.4 - in1) * 1.8, 0.0, 0.9);
      }
      // (worn a little through where the players stand, and torn by the grit)
      // (blind audit 11: speckles of whole grains, a mosaic: the dust lies over the line, the grain only thins it)
      mediump float dust = (uLook.y * clamp(wear * 2.0 - 0.42, 0.0, 1.0) + vLow.x * vLow.x * 0.2) * (1.0 + grain * 1.9);
      col = mix(col, mix(uLineColor, col * 1.5, dust), cov);
      sunIrr = mix(sunIrr, vSunLine, cov);
      skyIrr = mix(skyIrr, vSkyLine, cov);
      spec = mix(spec, vSpec.y + 0.5 * vSpec.z, cov);
      rough *= 1.0 - 0.66 * cov; // (the painted lines are smoother: a third of the grain)
    }
  }
  // the shadows: from the grid's corners where the map is flat between them (shadeGrid), else the map
  mediump vec3 sh = vShade;
  if (vCell.x > 0.5) sh = texture2D(uShadow, vGUv, -1.0).rgb; // (soft: a level finer, no anisotropy)
  mediump float sun = mix(sh.r, sh.b, uTod.x) * clamp(vTodV.x, 0.15, vTodV.w);
  // golden: the net's shadow along the low sun (mesh 0.55, the tape darker)
  if (vTodV.y > 0.0 && vTodV.y < 1.0 && abs(vTodV.z) < ${NET.postX.toFixed(3)}) sun *= 1.0 - clamp((1.0 - vTodV.y) * 16.0, 0.0, 1.0) * (0.45 + 0.3 * clamp(vTodV.y * 14.0 - 12.0, 0.0, 1.0));
  vec3 c = col * ((1.0 + rough) * (sunIrr * sun + skyIrr * (sh.g * vLow.z))) + uSunCol * (sun * spec);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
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
  // (to the middle of the outer lines: to their outer edge, a texel's blend showed beyond the line as a
  // thin sliver of the court's colour)
  g.fillStyle = hex(s.court);
  const x = COURT.doublesHalf - COURT.lineWidth / 2;
  const z = COURT.halfLength - COURT.baselineWidth / 2;
  g.fillRect(-x, -z, 2 * x, 2 * z);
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
  // (fourth audit) where nobody plays the paint keeps its colour: the run-off's corners, the alleys by the net
  // and the strip along it are a little deeper than the lanes the players use
  for (const sx of [-1, 1]) {
    for (const end of [-1, 1]) {
      blob(g, sx * 8.2, end * 15.6, 3.4, 4.2, 'rgba(4,14,34,A)', 0.13);
      blob(g, sx * 4.8, end * 2.6, 1.5, 3.6, 'rgba(4,14,40,A)', 0.09);
    }
    blob(g, sx * 2.1, 0, 2.6, 1.5, 'rgba(4,14,40,A)', 0.07);
  }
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
    for (let i = 0; i < 45; i++) {
      const [x, z] = baselineSpot(rng, end, 3.2, 2.2);
      g.strokeStyle = `rgba(20,24,30,${0.015 + rng() * 0.025})`; // (soft old ones; the crisp ones are paintMarksTile's)
      g.lineWidth = 0.09 + rng() * 0.08;
      g.lineCap = 'round';
      g.beginPath();
      const a = rng() * Math.PI * 2;
      const len = 0.08 + rng() * 0.3;
      g.moveTo(x, z);
      g.quadraticCurveTo(x + Math.cos(a) * len * 0.5 + (rng() - 0.5) * 0.2, z + Math.sin(a) * len * 0.5, x + Math.cos(a) * len, z + Math.sin(a) * len);
      g.stroke();
    }
  }
  // Ball marks (second audit: 360 even dabs, all of a size, read as scattered rice): under half as
  // many, half as strong, of every size, in loose groups where the balls of a match land: deep in the
  // boxes for serves, deep in the court for rallies. A faint smudge of felt, now and then with its skid.
  const spots = makeRng(73);
  for (let c = 0; c < 26; c++) {
    const end = c % 2 ? 1 : -1;
    const serve = c % 13 < 6;
    const cx = serve ? (spots() < 0.5 ? -1 : 1) * (0.5 + Math.abs(spots() + spots() - 1) * 3.2) : (spots() + spots() - 1) * COURT.singlesHalf * 0.95;
    const cz = end * (serve ? COURT.serviceLine - 0.35 - spots() * 1.6 : 8 + spots() * 3.2);
    const n = 2 + Math.floor(spots() * spots() * 9);
    for (let i = 0; i < n; i++) {
      const x = cx + (spots() + spots() - 1) * 0.75;
      const z = cz + (spots() + spots() - 1) * 1.1;
      const k = 0.55 + spots() * spots() * 1.5; // (most small, a few broad and faint)
      const an = (spots() - 0.5) * 0.7;
      blob(g, x, z, 0.03 * k, 0.06 * k * (1 + spots()), 'rgba(225,230,190,A)', (0.07 + spots() * 0.08) / Math.sqrt(k), an);
      if (!serve || spots() < 0.45) continue;
      // the skid of a serve: a thin streak along the ball's path, fading out
      const len = 0.06 + spots() * spots() * 0.26;
      g.save();
      g.translate(x, z);
      g.rotate(an * 0.5);
      const gr = g.createLinearGradient(0, -len * end, 0, len * end);
      const a = 0.03 + spots() * 0.06;
      gr.addColorStop(0, 'rgba(214,224,170,0)');
      gr.addColorStop(0.35, `rgba(214,224,170,${a})`);
      gr.addColorStop(1, 'rgba(214,224,170,0)');
      g.fillStyle = gr;
      g.fillRect(-0.02, -len, 0.04, 2 * len);
      g.restore();
    }
  }
  paintScuffs(g, makeRng(41)); // (closing pass: its own stream, the rest stays where it was)
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = grainPattern(g, 128, rng, 0.012); // (0.035 read as blurry noise underfoot: a texel is 2 cm; the sand is the grain tile's)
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
    blob(g, 0, zb + end * 0.25, 2.6, 0.75, 'rgba(214,222,232,A)', 0.06);
    blob(g, 0, zb + end * 0.1, 1.3, 0.45, 'rgba(222,228,236,A)', 0.05);
    for (let i = 0; i < 14; i++) blob(g, (rng() - 0.5) * 4, zb + end * (rng() * 1.2 - 0.2), 0.3 + rng() * 0.4, 0.12 + rng() * 0.15, 'rgba(220,226,234,A)', 0.045 + rng() * 0.05, (rng() - 0.5) * 0.4);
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
  // (graphics audit) this match's: the dark print where the ball bit, the brick it pushed up past it, paler, and
  // now and then its skid
  const m = makeRng(91);
  for (let i = 0; i < 130; i++) {
    const end = i % 2 ? 1 : -1;
    const x = (m() + m() - 1) * COURT.singlesHalf * 1.05;
    const z = end * (i % 3 ? 7.6 + 4.6 * m() : 3.4 + 2.9 * m());
    const an = (m() - 0.5) * 0.6;
    const k = 0.8 + 0.5 * m();
    blob(g, x, z, 0.045 * k, 0.075 * k, 'rgba(92,32,12,A)', 0.3 + 0.18 * m(), an);
    blob(g, x - Math.sin(an) * 0.075 * end * k, z + 0.075 * end * k, 0.05 * k, 0.03 * k, 'rgba(246,186,146,A)', 0.2 + 0.15 * m(), an);
    if (m() < 0.35) blob(g, x, z + 0.16 * end, 0.02, 0.14, 'rgba(105,38,15,A)', 0.16, an);
  }
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = grainPattern(g, 128, rng, 0.025); // 2 cm blotches up close; the grains are the detail map's
  g.fillRect(0, 0, g.canvas.width, g.canvas.height);
  g.restore();
}

const MOWN = Object.freeze({ soft: 0.12, steps: 5, wander: 0.025 });
function paintGrass(g, s, rng) {
  fillCourt(g, s);
  // mown stripes across the court (parallel to the net), aligned on the net
  const stripe = COURT.halfLength / 12;
  // (blind audit 11: their edge was cut with a knife) laid in strips a hand wide, each edge fading over MOWN.soft
  // m and wandering a few centimetres, as wheels do: `soft` is worked in steps of about two texels
  const pw = (2 * W) / g.canvas.width;
  const strip = 12 * pw;
  for (let i = -20; i < 20; i++) {
    for (let x = -W, n = 0; x < W; x += strip, n++) {
      const at = (j) => j * stripe + MOWN.wander * (0.6 * Math.sin(x * 0.9 + j * 4.1) + 0.4 * Math.sin(x * 2.7 + j * 1.7));
      for (let q = 0; q < MOWN.steps; q++) {
        const o = MOWN.soft * ((q + 0.5) / MOWN.steps - 0.5);
        g.fillStyle = i % 2 === 0 ? `rgba(255,255,230,${0.075 / MOWN.steps})` : `rgba(0,20,0,${0.06 / MOWN.steps})`;
        g.fillRect(x, at(i) + o, strip, at(i + 1) - at(i));
      }
    }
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
  return c;
}

// Acrylic sand, 1.5 mm a texel: dust, and on it distinct grains of 1.5-3 mm, a pale one here and a dark
// one there (their shaded side), as rolled acrylic with silica shows underfoot. N x N, tiling, mean 0.5.
function acrylicSand(N, rng) {
  const f = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) f[i] = rng();
  const t = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) t[y * N + x] = 0.5 + 0.55 * (0.6 * f[y * N + x] + 0.2 * f[y * N + ((x + 1) % N)] + 0.2 * f[((y + 1) % N) * N + x] - 0.5);
  for (let k = 0; k < 0.085 * N * N; k++) {
    const x = Math.floor(rng() * N);
    const y = Math.floor(rng() * N);
    const pale = rng() < 0.5;
    t[y * N + x] = pale ? 0.72 + rng() * 0.24 : 0.28 - rng() * 0.2;
    if (pale && rng() < 0.6) t[((y + 1) % N) * N + x] = 0.3; // its shade
  }
  return centred(t);
}
function centred(t) {
  let m = 0;
  for (let i = 0; i < t.length; i++) m += t[i];
  m = 0.5 - m / t.length;
  for (let i = 0; i < t.length; i++) t[i] += m; // (the mean stays 0.5: the court's colour does not move)
  return t;
}

// (polish pass 2) fine blades along z, thin and short, light tips and dark roots, for grass's grit octave
function grassBlades(N, rng) {
  const f = new Float32Array(N * N).fill(0.5);
  for (let k = 0; k < 0.137 * N * N; k++) {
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
  for (let k = 0; k < 0.099 * N * N; k++) {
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
  return centred(t);
}


// The grain tile (one fetch, near you only): both of a surface's grains in one, d1 x its amplitude plus
// its grit x its own, scaled to fill 0..1 around 0.5 (grainAmp gives it back). They were two fetches of
// two tiles; 512 texels a side so the pair repeats no sooner than they did.
const GRAIN_N = 512;
const grainTexels = (look) => look.detailScale * look.grit[1] * 256; // a metre
const grainAmp = (look) => look.detail + look.grit[0];
function paintGrain(id, marks) {
  const N = marks ? 2 * GRAIN_N : GRAIN_N; // (with the marks the tile is 2.2 m a side, mirrored: they repeat every 4.4 m)
  const rng = makeRng(id === 'hard' ? 5 : id === 'clay' ? 6 : 7);
  let fine = new Float32Array(N * N);
  let grit = null;
  if (id === 'grass') {
    // blades: short streaks along z with random brightness
    fine.fill(0.5);
    for (let k = 0; k < 0.04 * N * N; k++) {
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
    grit = grassBlades(N, makeRng(16));
  } else if (id === 'clay') {
    // coarse grit: blur the noise a little, then sprinkle bright and dark grains
    for (let i = 0; i < N * N; i++) fine[i] = rng();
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
    for (let k = 0; k < 1680; k++) {
      const x = Math.floor(rng() * N);
      const y = Math.floor(rng() * N);
      const len = 25 + Math.floor(rng() * 90);
      const v = (k % 2 ? 1 : -1) * (0.05 + rng() * 0.09);
      for (let j = 0; j < len; j++) fine[((y + Math.round(j * 0.02 * (k % 3))) % N) * N + ((x + j) % N)] += v * Math.sin((Math.PI * (j + 0.5)) / len);
    }
    for (let k = 0; k < 2400; k++) {
      const x = Math.floor(rng() * N);
      const y = Math.floor(rng() * N);
      const v = rng() < 0.5 ? 0.95 : 0.1;
      fine[y * N + x] = v;
      fine[y * N + ((x + 1) % N)] = v * 0.8 + 0.1;
    }
    grit = clayGrains(N, makeRng(17));
  } else fine = grit = acrylicSand(N, rng); // (one sand)
  const look = SURFACE_LOOK[id];
  const amp = grainAmp(look);
  const ch = marks ? 2 : 1;
  const data = new Uint8Array(N * N * ch);
  for (let i = 0; i < N * N; i++) data[i * ch] = Math.max(0, Math.min(255, Math.round((0.5 + ((fine[i] - 0.5) * look.detail + (grit[i] - 0.5) * look.grit[0]) / amp) * 255)));
  if (marks) paintMarks(data, N, grainTexels(look));
  const t = dataTexture(data, N, N, marks ? THREE.RGFormat : THREE.RedFormat, { repeat: true, anisotropy: 2 }); // (the grain within a few metres of you)
  if (marks) t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
  return t;
}

function dataTexture(data, w, h, format, { srgb = false, repeat = false, anisotropy = 1 } = {}) {
  const t = new THREE.DataTexture(data, w, h, format);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

// Rubber marks on the hard court (closing pass; perf pass: a tile, was worked out per pixel, and there
// were three times as many, hair-thin): a player's push-off drags 10-25 mm of sole, so each is a short
// broad smear with ragged edges, darkest where the sole bit, some a pair (the two edges of a shoe).
// Into the grain's green channel (perf pass 7: a texture and a fetch of their own before), one to a cell of
// 55 cm, clear of the tile's edges, where it is mirrored. mpx: texels a metre.
function paintMarks(data, N, mpx) {
  const mm = mpx / 1000;
  const rng = makeRng(61);
  const smear = (cx, cy, an, len, wide, bend, dark) => {
    const ca = Math.cos(an);
    const sa = Math.sin(an);
    const r = Math.ceil(len + wide + 2);
    const s1 = rng() * 50;
    for (let y = Math.max(-r, -cy); y <= Math.min(r, N - 1 - cy); y++) {
      for (let x = Math.max(-r, -cx); x <= Math.min(r, N - 1 - cx); x++) {
        const u = (x * ca + y * sa) / len; // along, -1..1
        if (u < -1 || u > 1) continue;
        const v = (-x * sa + y * ca - bend * (1 - u * u)) / wide; // across
        const body = Math.pow(1 - u * u, 0.35) * (0.8 + 0.2 * Math.sin(u * 7 + s1));
        const e = Math.max(0, Math.min(1, ((body - Math.abs(v)) * wide * 0.077) / mm + 0.1)); // (soft over 13 mm)
        if (e <= 0) continue;
        const i = ((cy + y) * N + cx + x) * 2 + 1;
        data[i] = Math.max(data[i], Math.round(255 * dark * (0.675 + 0.325 * u) * e));
      }
    }
  };
  const M = 4;
  for (let k = 0; k < M * M; k++) {
    const len = (45 + rng() * 60) * mm;
    const wide = (11 + rng() * 11) * mm;
    const at = (c) => Math.round(Math.max(len + wide, Math.min(N - len - wide, (c + rng()) * (N / M))));
    const x = at(k % M);
    const y = at(Math.floor(k / M));
    const an = rng() * Math.PI * 2;
    const bend = (rng() - 0.5) * 0.5 * len;
    const dark = 0.17 + 0.26 * rng();
    smear(x, y, an, len, wide, bend, dark);
    // (graphics audit) and a ball's own mark: a broad short print of felt, soft
    if (k % 3 === 1) smear(Math.round(Math.min(N - 60 * mm, Math.max(60 * mm, x + 190 * mm))), y, an, 34 * mm, 21 * mm, 0, 0.3);
    if (rng() < 0.3) smear(Math.round(x - Math.sin(an) * 34 * mm), Math.round(y + Math.cos(an) * 34 * mm), an, len * 0.7, wide * 0.7, bend * 0.7, dark * 0.7);
  }
}

// What the shader worked out per pixel and is the same every frame, into the painted court's own texels
// (perf pass): a medium noise (a 2.8 m tile of it, and the wear: that one and a 7.6 m one at an unrelated
// scale and angle, so no repeat or blotch shows from up high), the squeegee's faint streaks along the
// court, a gradient of +-4 % toward the sun's side. rgb: the colour, a: the wear (the sheen's).
export function bakeSurface(px, w, h, look, med, N) {
  // the noise at half the map's size: nothing in it is finer than a few of these texels
  const hw = w >> 1;
  const hh = h >> 1;
  const d2 = new Float32Array(hw * hh);
  const wear = new Float32Array(hw * hh);
  const at = (u, v) => {
    const x = u * N - 0.5;
    const y = v * N - 0.5;
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const m = N - 1;
    const a = (y0 & m) * N;
    const b = ((y0 + 1) & m) * N;
    const i = x0 & m;
    const j = (x0 + 1) & m;
    const p = med[a + i] + (med[a + j] - med[a + i]) * fx;
    return p + (med[b + i] + (med[b + j] - med[b + i]) * fx - p) * fy;
  };
  const S2 = look.detailScale * 0.137;
  const S3 = look.detailScale * 0.051;
  for (let y = 0; y < hh; y++) {
    const z = ((y + 0.5) / hh) * 2 * L - L;
    for (let x = 0; x < hw; x++) {
      const cx = ((x + 0.5) / hw) * 2 * W - W;
      const a = at(cx * S2 + 0.31, 1 - (z * S2 + 0.77));
      const b = at((0.8 * cx + 0.6 * z) * S3 + 0.63, 1 - ((-0.6 * cx + 0.8 * z) * S3 + 0.12));
      const i = y * hw + x;
      d2[i] = a;
      wear[i] = 0.5 + (a - 0.5) * 0.45 + (b - 0.5) * 0.35;
    }
  }
  const hash = (n) => {
    const s = Math.sin(n * 12.9898) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (x) => {
    const i = Math.floor(x);
    const f = x - i;
    return hash(i) + (hash(i + 1) - hash(i)) * f * f * (3 - 2 * f);
  };
  // the streaks run along z: one row of them, over x and the wear's slow drift
  const T = 4096;
  const table = new Float32Array(T);
  const X0 = -W * 14 - 4;
  const XS = (2 * W * 14 + 8) / T;
  for (let i = 0; i < T; i++) table[i] = noise(X0 + i * XS) * 0.65 + noise((X0 + i * XS) * 2.3 + 7.1) * 0.35 - 0.5;
  const E = 1 / 2.2; // a factor on the light is this power of it on the stored (sRGB) value
  const { detail2 } = look;
  const streak = look.grit[2];
  const last = T - 1;
  const dn = new Float32Array(hw); // the two rows of the half-size maps a row of the map lies between, summed
  const wn = new Float32Array(hw);
  for (let y = 0; y < h; y++) {
    const z = ((y + 0.5) / h) * 2 * L - L;
    const ya = Math.min(hh - 1, Math.max(0, (y - 1) >> 1)) * hw;
    const yb = Math.min(hh - 1, (y + 1) >> 1) * hw;
    for (let x = 0; x < hw; x++) {
      dn[x] = d2[ya + x] + d2[yb + x];
      wn[x] = wear[ya + x] + wear[yb + x];
    }
    const gz = (z / 18.3) * 0.45;
    let i = y * w * 4;
    for (let x = 0; x < w; x++, i += 4) {
      const xa = x > 0 ? (x - 1) >> 1 : 0;
      const xb = x < w - 1 ? (x + 1) >> 1 : hw - 1;
      const a = (dn[xa] + dn[xb]) * 0.25;
      const q = (wn[xa] + wn[xb]) * 0.25;
      const cx = ((x + 0.5) / w) * 2 * W - W;
      let k = (a - 0.5) * detail2;
      if (streak > 0) {
        const t = ((cx * 14 + (q - 0.5) * 3 - X0) / XS) | 0;
        k += table[t < 0 ? 0 : t > last ? last : t] * (0.6 + 0.8 * a) * streak;
      }
      const g = (cx / 9.1) * 0.55 + gz;
      const e = 1 + ((1 + k) * (1 + 0.04 * (g < -1 ? -1 : g > 1 ? 1 : g)) - 1) * E;
      // (a Uint8ClampedArray rounds and clamps by itself)
      px[i] *= e;
      px[i + 1] *= e;
      px[i + 2] *= e;
      px[i + 3] = q * 255;
    }
  }
  return px;
}

// A surface's two textures: the painted and baked map, the grain.
function surfaceTextures(id, quality) {
  const c = paintSurface(id, quality);
  const { width: w, height: h } = c;
  const img = c.getContext('2d').getImageData(0, 0, w, h);
  const N = 256;
  const med = fbmTile(N, 4, 4, makeRng(id === 'hard' ? 5 : id === 'clay' ? 6 : 7), 0.55);
  for (let i = 0; i < N * N; i++) med[i] = Math.max(0, Math.min(1, 0.5 + (med[i] - 0.5) * 2.2));
  const px = bakeSurface(img.data, w, h, SURFACE_LOOK[id], med, N);
  c.width = c.height = 0; // (the canvas has done its work: its 8 MB go back)
  return {
    map: dataTexture(new Uint8Array(px.buffer, px.byteOffset, px.length), w, h, THREE.RGBAFormat, { srgb: true, anisotropy: 2 }), // (perf pass 6: was 4 on the full venue; the lines are drawn by the shader: only wear and the logotypes)
    grain: paintGrain(id, quality !== 'low' && SURFACE_LOOK[id].grit[3] > 0),
  };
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
  const d = CONTACT.reach;
  const mid = 1 - (1 - CONTACT.sky) * 0.32;
  g.save();
  // left/right walls: gradients across x, full length in z
  let gr = g.createLinearGradient(-W, 0, -W + d, 0);
  gr.addColorStop(0, ao(CONTACT.sky));
  gr.addColorStop(0.35, ao(mid));
  gr.addColorStop(1, ao(1));
  g.fillStyle = gr;
  g.fillRect(-W - 0.1, -L - 0.1, d + 0.1, 2 * L + 0.2);
  gr = g.createLinearGradient(W, 0, W - d, 0);
  gr.addColorStop(0, ao(CONTACT.sky));
  gr.addColorStop(0.35, ao(mid));
  gr.addColorStop(1, ao(1));
  g.fillStyle = gr;
  g.fillRect(W - d, -L - 0.1, d + 0.1, 2 * L + 0.2);
  gr = g.createLinearGradient(0, -L, 0, -L + d);
  gr.addColorStop(0, ao(CONTACT.sky));
  gr.addColorStop(0.35, ao(mid));
  gr.addColorStop(1, ao(1));
  g.fillStyle = gr;
  g.fillRect(-W - 0.1, -L - 0.1, 2 * W + 0.2, d + 0.1);
  gr = g.createLinearGradient(0, L, 0, L - d);
  gr.addColorStop(0, ao(CONTACT.sky));
  gr.addColorStop(0.35, ao(mid));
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
  return c;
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

// The ground's grid, 0.45 m cells. The lines within LINE_REACH of a cell (wider than half a pixel's footprint at the
// far end) are the cell's: no cell has more than one along the court and one across it, so the pixel compares its
// box with those two rectangles (of |x|, |z|) and leaves the lines alone elsewhere. Flat: the cell's vertex b's.
export const LINE_REACH = Object.freeze([0.22, 0.3]); // m, x and z
export function groundGeometry() {
  const nx = Math.ceil((2 * W) / 0.45);
  const nz = Math.ceil((2 * L) / 0.45);
  const { halfLength: hl, singlesHalf: sh, doublesHalf: dh, serviceLine: sl, lineWidth: lw, baselineWidth: bw, centreMark: cm } = COURT;
  const across = [
    [0, dh, hl - bw, hl], // baselines
    [0, sh, sl - lw, sl], // service lines
  ];
  const along = [
    [dh - lw, dh, 0, hl], // doubles sidelines
    [sh - lw, sh, 0, hl], // singles sidelines
    [0, lw / 2, 0, sl], // centre service line
    [0, lw / 2, hl - bw - cm, hl], // centre marks (on under the baseline: no seam)
  ];
  const px = (i) => -W + (2 * W * i) / nx;
  const pz = (j) => -L + (2 * L * j) / nz;
  // (a pixel's footprint reaches a line from the next cell: far along the view, little across)
  const [MX, MZ] = LINE_REACH;
  const span = (a, b) => (a <= 0 && b >= 0 ? [0, Math.max(-a, b)] : [Math.min(Math.abs(a), Math.abs(b)), Math.max(Math.abs(a), Math.abs(b))]);
  const pos = new Float32Array((nx + 1) * (nz + 1) * 3);
  const lo = new Float32Array((nx + 1) * (nz + 1) * 4).fill(99);
  const hi = new Float32Array((nx + 1) * (nz + 1) * 4).fill(99);
  const idx = new Uint16Array(nx * nz * 6);
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const v = j * (nx + 1) + i;
      pos[v * 3] = px(i);
      pos[v * 3 + 2] = pz(j);
    }
  }
  let k = 0;
  for (let j = 0; j < nz; j++) {
    const z = span(pz(j), pz(j + 1));
    for (let i = 0; i < nx; i++) {
      const x = span(px(i), px(i + 1));
      const a = j * (nx + 1) + i;
      const b = a + nx + 1;
      [along, across].forEach((set, k) => {
        const r = set.find((q) => x[0] <= q[1] + MX && x[1] >= q[0] - MX && z[0] <= q[3] + MZ && z[1] >= q[2] - MZ);
        if (!r) return;
        // (what starts at 0 goes on past it: the other half's)
        lo.set([r[0] || -r[1], r[2] || -r[3]], b * 4 + k * 2);
        hi.set([r[1], r[3]], b * 4 + k * 2);
      });
      // (both triangles end on b, which no other cell's do: what is flat for the cell is that vertex's)
      idx[k++] = a + 1;
      idx[k++] = a;
      idx[k++] = b;
      idx[k++] = b + 1;
      idx[k++] = a + 1;
      idx[k++] = b;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aLineLo', new THREE.BufferAttribute(lo, 4));
  g.setAttribute('aLineHi', new THREE.BufferAttribute(hi, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.userData.cells = [nx, nz];
  return g;
}

// (perf pass 4) The shadow map on the grid's corners. Four fifths of it are flat (sunlit court, or the middle of
// the stand's shadow), and its fetch was a fifth of the ground's cost: a cell where the corners' values,
// interpolated as the rasteriser does, are within SHADE_ERR of every texel is drawn from them; the others (the shadows'
// edges, the feet of the walls, the net, under the furniture and the people) fetch the map. px: its texels, RGBA, w x h.
export const SHADE_ERR = 2; // of 255
export function shadeGrid(g, px, w, h) {
  const [nx, nz] = g.userData.cells;
  const out = new Uint8Array((nx + 1) * (nz + 1) * 4);
  const tex = (x, y, c) => px[(Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * 4 + c];
  for (let j = 0; j <= nz; j++) {
    for (let i = 0; i <= nx; i++) {
      const x = (i / nx) * w - 0.5;
      const y = (j / nz) * h - 0.5;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      for (let c = 0; c < 3; c++) {
        const top = tex(x0, y0, c) * (1 - fx) + tex(x0 + 1, y0, c) * fx;
        const low = tex(x0, y0 + 1, c) * (1 - fx) + tex(x0 + 1, y0 + 1, c) * fx;
        out[(j * (nx + 1) + i) * 4 + c] = Math.round(top + (low - top) * fy);
      }
    }
  }
  const flat = (i, j) => {
    const a = (j * (nx + 1) + i) * 4;
    const b = a + (nx + 1) * 4;
    const y1 = Math.min(h - 1, Math.ceil(((j + 1) / nz) * h));
    const x1 = Math.min(w - 1, Math.ceil(((i + 1) / nx) * w));
    for (let y = Math.max(0, Math.floor((j / nz) * h) - 1); y <= y1; y++) {
      const v = ((y + 0.5) / h) * nz - j;
      for (let x = Math.max(0, Math.floor((i / nx) * w) - 1); x <= x1; x++) {
        const u = ((x + 0.5) / w) * nx - i;
        for (let c = 0; c < 3; c++) {
          const p = out[a + 4 + c];
          const q = out[b + c];
          const at = u + v <= 1 ? out[a + c] + (p - out[a + c]) * u + (q - out[a + c]) * v : out[b + 4 + c] + (q - out[b + 4 + c]) * (1 - u) + (p - out[b + 4 + c]) * (1 - v);
          if (Math.abs(at - px[(y * w + x) * 4 + c]) > SHADE_ERR) return false;
        }
      }
    }
    return true;
  };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (!flat(i, j)) out[((j + 1) * (nx + 1) + i) * 4 + 3] = 255;
  g.setAttribute('aShade', new THREE.BufferAttribute(out, 4, true));
}

// (perf pass 7) What the ground's shader makes of the painted shade, in its texels: r the sun (x the contact's share of
// it), g the sky (its occlusion x the contact), b the sun at night, when the banks light the whole court.
export function bakeShade(px) {
  for (let i = 0; i < px.length; i += 4) {
    const contact = 1 + (px[i + 2] / 255 - 1) * CONTACT.sun;
    px[i + 1] = Math.round((px[i + 1] * px[i + 2]) / 255);
    px[i] = Math.round(px[i] * contact);
    px[i + 2] = Math.round(255 * contact);
  }
  return px;
}

export function createCourt({ surface = 'hard', quality = 'high', casters = [], sunDir = null, sunColor = null, tod = null } = {}) {
  const geo = groundGeometry();
  const painted = paintShadows(quality, casters);
  const { width: sw, height: sh } = painted;
  const shade = bakeShade(painted.getContext('2d').getImageData(0, 0, sw, sh).data);
  painted.width = painted.height = 0;
  shadeGrid(geo, shade, sw, sh);
  const shadow = dataTexture(new Uint8Array(shade.buffer, shade.byteOffset, shade.length), sw, sh, THREE.RGBAFormat); // (soft: one trilinear fetch a level finer; the far end first, as the colour map: they share their coordinates)
  const uniforms = {
    uMap: { value: null },
    uGrain: { value: null },
    uShadow: { value: shadow },
    uGrainScale: { value: new THREE.Vector3(1, GRAIN_N, 0) },
    uLook: { value: new THREE.Vector3() },
    uLineColor: { value: new THREE.Color() },
    uHalf: { value: new THREE.Vector2(W, L) },
    uSunDir: { value: sunDir ? sunDir.clone() : new THREE.Vector3(0.5, 0.8, 0.3).normalize() },
    uSunCol: { value: sunColor ? sunColor.clone() : new THREE.Color(0.85, 0.82, 0.76) },
    uSheen: { value: new THREE.Vector3() },
    uNightSpec: { value: 0 },
    uGoldSun: { value: new THREE.Vector3(1, 1, 1) },
    uGoldSky: { value: new THREE.Vector3(1, 1, 1) },
    uDayShade: { value: new THREE.Vector3(0, 0, 0) },
    // the time of day's session uniforms (world.js shares one set; timeOfDay.js TOD_GLSL)
    uTod: tod ? tod.uTod : { value: new THREE.Vector4(0, 0, 1, 1) },
    uTodPlane: tod ? tod.uTodPlane : { value: new THREE.Vector4(0, 0, 0, 0) },
    uTodLed: tod ? tod.uTodLed : { value: 0 },
  };
  let sheenK = 1; // the session's factor on the sheen (setSheen)
  // (a Lambert material for three's light uniforms; both shaders are this file's)
  const program = (full) => {
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      const def = full ? '#define COURT_FULL\n' : '';
      shader.vertexShader = def + groundVert;
      shader.fragmentShader = `${def}#define GRAIN_FADE ${(1 / (full ? GRAIN_FAR : GRAIN_FAR_LIGHT)).toFixed(4)}\n${groundFrag}`;
    };
    mat.customProgramCacheKey = () => (full ? 'tennis-ground-v13' : 'tennis-ground-v13-light');
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = full ? 'court' : 'court-light';
    mesh.userData.uniforms = uniforms;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  };
  const mesh = program(true);
  const light = program(false);
  // which of the two is drawn: 'high' | 'low' (both are compiled at the warm-up: world.js warmObjects)
  let detail = quality === 'low' ? 'low' : 'high';
  function setDetail(d) {
    detail = quality === 'low' || d === 'low' ? 'low' : 'high';
    mesh.visible = detail === 'high';
    light.visible = !mesh.visible;
  }
  setDetail(detail);

  const cache = {};
  let current = null;
  function setSurface(id) {
    if (!SURFACES[id]) id = 'hard';
    if (id === current) return;
    current = id;
    if (!cache[id]) cache[id] = surfaceTextures(id, quality);
    const look = SURFACE_LOOK[id];
    // free the previous surface's GPU copy (its texels stay cached, so a
    // switch back re-uploads without repainting)
    if (uniforms.uMap.value && uniforms.uMap.value !== cache[id].map) uniforms.uMap.value.dispose();
    uniforms.uMap.value = cache[id].map;
    uniforms.uGrain.value = cache[id].grain;
    for (const m of [mesh, light]) m.material.userData.textures = [uniforms.uShadow.value, cache[id].map, cache[id].grain];
    const texels = grainTexels(look);
    uniforms.uGrainScale.value.set(texels / cache[id].grain.image.width, texels, cache[id].grain.wrapS === THREE.MirroredRepeatWrapping ? 0.37 : 0);
    uniforms.uLook.value.set(grainAmp(look), look.lineDust, look.grit[3]);
    uniforms.uLineColor.value.set(SURFACES[id].line);
    uniforms.uSheen.value.fromArray(look.sheen);
    if (sheenK !== 1) {
      uniforms.uSheen.value.x *= sheenK;
      uniforms.uSheen.value.z *= sheenK;
    }
    uniforms.uNightSpec.value = look.nightSpec;
    uniforms.uGoldSun.value.fromArray(GOLDEN_GRADE[id].sun);
    uniforms.uGoldSky.value.fromArray(GOLDEN_GRADE[id].sky);
    uniforms.uDayShade.value.fromArray(DAY_SHADE[id]);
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
  return { mesh, light, setSurface, setLight, setDetail, get detail() { return detail; }, get surface() { return current; } };
}

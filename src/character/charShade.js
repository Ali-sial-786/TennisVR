// The players' shading terms (round 8), patched into the bodies', the hands'
// and the rackets' materials in their onBeforeCompile (their programs only
// change key: no program is added):
//   shade  the stands' shade (last character pass: by day too, not only
//          golden hour's half-space) multiplies the DIRECT light: each player
//          has a plane in the world (sunLine.js, one vec4 uniform), taken at
//          every vertex, so they go into the shade legs first, along the line
//          the court has. Per pixel a clamp and a multiply, no branch.
//   rim    (bodies only, not your own hands) a fresnel sky rim:
//          pow(1 - N.V, 3) x RIM.gain x the hemisphere's sky colour, more from
//          above than below, x RIM.night at night (the banks behind them), warm at
//          golden hour (1 + RIM.golden: the low sun round their edges);
//          it separates the far player's dark kit and hair from the navy
//          windscreen behind them at 24 m. Additive light, not albedo: dark
//          shorts get it too.
// The bodies' baked occlusion (inner arms and thighs next to the torso) is
// in their vertex colours (bodyMesh.js limbOcclusion).
import * as THREE from 'three';
import { TOD_UNIFORMS } from '../world/todUniforms.js';
import { SHADOW_LEVEL } from '../world/sunlight.js';
import { NEAR_SUN } from './sunLine.js';
import { CREASE, creaseTexture } from './shirtCreases.js';

// The rim is the surface's own colour in that light, not a white line round it (tint: the
// floor every surface gets, and the share of the square root of its albedo): on dark skin and
// dark cloth the same white light was a pale outline on knees, shins and hems.
export const RIM = Object.freeze({ gain: 0.8, power: 3, night: 1.45, golden: Object.freeze([2.6, 0.9, -0.35]), below: 0.55, tint: Object.freeze([0.05, 0.85]) });
// Under the floodlights the players take this much more of the direct light
// than the court does (venue pass 5: a show court's banks are aimed at them;
// at the court's own level a red shirt fell from 222 by day to 109).
export const NIGHT_KEY_GAIN = 1.85;
export const NIGHT_FILL_GAIN = 1.3; // ... and of the light from everywhere else: four banks, no black side
// (sixth audit: large surfaces read flat) The court's light on whoever stands on it: the lit ground's own colour
// from below (the hemisphere's ground light, which only the undersides had), from the feet up, gone at `top`
// metres; per vertex, one varying (feet on the world's floor: y is the height over the court). And the light that
// is left in the stands' shade is the sky's: cooler than in the sun, where the court's warm light joins it.
export const BOUNCE_UP = Object.freeze({ gain: 1.15, top: 1.35, side: 0.62, shade: 0.45 });
export const SHADE_TINT = Object.freeze({ cool: Object.freeze([0.86, 0.97, 1.16]), warm: Object.freeze([1.05, 1.0, 0.93]) });

// A 4 x 4 ordered dither on the screen (round 8: the forearm's fade, the far
// strings' fill): a fragment is kept when its alpha is over the pixel's
// threshold. Not alpha-to-coverage: the headset's MSAA is switched off on
// some paths (perfGovernor's MSAA plan), and coverage without MSAA is all or
// nothing; a dither fades the same with or without it.
export const DITHER_GLSL = /* glsl */ `
const float TVR_BAYER4[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
float tvrDither(vec2 fc) {
  ivec2 q = ivec2(mod(floor(fc), 4.0));
  return (TVR_BAYER4[q.y * 4 + q.x] + 0.5) / 16.0;
}`;

const VERT_PARS = /* glsl */ `
uniform vec4 uSunLine;
varying float vSunLine;
#ifdef TVR_BOUNCE
varying float vBounce;
#endif`;
const VERT_MAIN = /* glsl */ `
vec4 tvrWorld = modelMatrix * vec4( transformed, 1.0 );
vSunLine = dot( uSunLine, tvrWorld );
#ifdef TVR_BOUNCE
{
  float low = clamp( 1.0 - tvrWorld.y / ${BOUNCE_UP.top.toFixed(2)}, 0.0, 1.0 );
  vBounce = ${BOUNCE_UP.gain.toFixed(2)} * low * low * clamp( ${BOUNCE_UP.side.toFixed(2)} - 0.5 * dot( transformedNormal, viewMatrix[ 1 ].xyz ), 0.0, 1.0 );
}
#endif`;
const FRAG_PARS = /* glsl */ `
uniform vec4 uTod;
varying float vSunLine;
#ifdef TVR_BOUNCE
varying float vBounce;
#endif`;
// after lights_fragment_end: the direct light in the stands' shade (as much of it as the court there gets)
export const SHADE_GLSL = /* glsl */ `
float sunShade = ( ${SHADOW_LEVEL.toFixed(3)} + ${(1 - SHADOW_LEVEL).toFixed(3)} * clamp( vSunLine, 0.0, 1.0 ) ) * ( 1.0 + ${(NIGHT_KEY_GAIN - 1).toFixed(3)} * uTod.x );
reflectedLight.directDiffuse *= sunShade;
reflectedLight.directSpecular *= sunShade;
reflectedLight.indirectDiffuse *= 1.0 + ${(NIGHT_FILL_GAIN - 1).toFixed(3)} * uTod.x;`;
const v3 = (a) => `vec3( ${a.map((v) => v.toFixed(3)).join(', ')} )`;
export const BOUNCE_GLSL = /* glsl */ `
#if NUM_HEMI_LIGHTS > 0
{
  float inSun = clamp( vSunLine, 0.0, 1.0 );
  reflectedLight.indirectDiffuse *= mix( ${v3(SHADE_TINT.cool)}, ${v3(SHADE_TINT.warm)}, max( inSun, uTod.x ) );
  reflectedLight.indirectDiffuse += vBounce * mix( ${BOUNCE_UP.shade.toFixed(2)}, 1.0, inSun ) * diffuseColor.rgb * hemisphereLights[ 0 ].groundColor;
}
#endif`;
export const RIM_GLSL = /* glsl */ `
#if NUM_HEMI_LIGHTS > 0
{
  float rimNV = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
  float rimUp = inverseTransformDirection( normal, viewMatrix ).y;
  float rimK = pow( 1.0 - rimNV, ${RIM.power.toFixed(1)} ) * ${RIM.gain.toFixed(3)} * mix( 1.0, ${RIM.night.toFixed(3)}, uTod.x ) * mix( ${RIM.below.toFixed(3)}, 1.0, 0.5 + 0.5 * rimUp );
  reflectedLight.indirectDiffuse += rimK * ( ${RIM.tint[0].toFixed(3)} + ${RIM.tint[1].toFixed(3)} * sqrt( diffuseColor.rgb ) ) * hemisphereLights[ 0 ].skyColor * ( 1.0 + uTod.y * ${v3(RIM.golden)} );
}
#endif`;

// The bodies' skin and fabric (polish pass 2), per vertex from the aTvr
// attribute (meshKit.js MAT: wrap, subsurface, sheen, gloss), in the bodies'
// Lambert (its direct-light function replaced; same program, same key):
//   a wrapped terminator: the light reaches SKIN.wrap x wrap past N.L = 0, so
//   the shadow edge on a face or an arm is soft, and that wrapped light is
//   tinted SKIN.warm by subsurface (light scattered under the skin reddens
//   the edge); a Blinn-Phong sheen (sweat on skin, the eyes' glint, shoe
//   leather) from the sun; and a glint of the sky in the eyes (sheen > 0.5),
//   a catchlight that reads at 5 m even with the face in shadow.
//   On skin the light starts as a hyperbola (within `soft` of N.L = 0), not
//   at saturate()'s corner, which drew the terminator as an edge.
export const SKIN = Object.freeze({ wrap: 0.6, soft: 0.22, warm: Object.freeze([1.0, 0.45, 0.3]), sheen: 0.62, glint: 1.4 });
const SKIN_VERT_PARS = /* glsl */ `
attribute vec4 aTvr;
attribute vec4 aHair;
varying vec4 vTvr;
varying vec4 vHair;
varying vec3 vCrease;
varying vec3 vCreaseX;
varying vec3 vCreaseY;`;
// the shirt's creases (shirtCreases.js): where a vertex is on the garment, and which way that lies now
const CREASE_VERT = /* glsl */ `
vCrease = vec3( position.x / ${(2 * CREASE.x).toFixed(4)} + 0.5, ( position.y - ${CREASE.y0.toFixed(4)} ) / ${(CREASE.y1 - CREASE.y0).toFixed(4)}, position.z * 40.0 + 0.5 );
#ifdef USE_SKINNING
vCreaseX = normalMatrix * skinMatrix[ 0 ].xyz;
vCreaseY = normalMatrix * skinMatrix[ 1 ].xyz;
#else
vCreaseX = normalMatrix[ 0 ];
vCreaseY = normalMatrix[ 1 ];
#endif`;
const CREASE_PARS = /* glsl */ `
uniform sampler2D uCreases;
varying vec3 vCrease;
varying vec3 vCreaseX;
varying vec3 vCreaseY;`;
const CREASE_GLSL = /* glsl */ `
{
  vec4 folds = texture2D( uCreases, vCrease.xy ); // (the front's, the back's)
  vec2 crease = ( mix( folds.ba, folds.rg, clamp( vCrease.z, 0.0, 1.0 ) ) - 0.50196 ) * ${(2 * CREASE.slope).toFixed(3)};
  normal = normalize( normal - crease.x * vCreaseX - crease.y * vCreaseY );
}`;
export const SKIN_LAMBERT_GLSL = /* glsl */ `
varying vec3 vViewPosition;
varying vec4 vTvr;
struct LambertMaterial {
	vec3 diffuseColor;
	float specularStrength;
};
void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	float nl = dot( geometryNormal, directLight.direction );
	float w0 = vTvr.y * ${SKIN.soft.toFixed(3)};
	float lam = w0 > 0.0 ? 0.5 * ( nl + sqrt( nl * nl + w0 * w0 ) ) : saturate( nl );
	float w = vTvr.x * ${SKIN.wrap.toFixed(3)};
	float wrapped = saturate( ( nl + w ) / ( 1.0 + w ) );
	vec3 warm = mix( vec3( 1.0 ), vec3( ${SKIN.warm.map((v) => v.toFixed(3)).join(', ')} ), vTvr.y );
	vec3 irradiance = ( lam + ( wrapped - lam ) * warm ) * directLight.color;
	reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
	vec3 hv = normalize( directLight.direction + geometryViewDir );
	float sp = pow( saturate( dot( geometryNormal, hv ) ), exp2( 2.0 + 9.0 * vTvr.w ) ) * vTvr.z * lam;
	reflectedLight.directDiffuse += sp * ${SKIN.sheen.toFixed(3)} * directLight.color;
}
void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.indirectDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}
#define RE_Direct				RE_Direct_Lambert
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Lambert
`;
const GLINT_GLSL = /* glsl */ `
#if NUM_HEMI_LIGHTS > 0
{
  vec3 glintH = normalize( normalize( vViewPosition ) + 0.55 * ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
  float glint = pow( saturate( dot( normal, glintH ) ), 48.0 ) * step( 0.5, vTvr.z ) * ${SKIN.glint.toFixed(3)};
  reflectedLight.indirectDiffuse += glint * hemisphereLights[ 0 ].skyColor;
}
#endif`;
// Hair, beards and brows (graphics audit: hair a helmet, a beard a painted gradient), cut per pixel out of the layer the
// vertices carry (meshKit.js NO_HAIR: aHair). Two sizes of value noise along the strands (2 mm hairs, 5 mm locks) break the
// edge and vary the hair; each goes as it nears a pixel's size, and what is left is a clean soft edge. The skin just
// outside is in the hair's shade, which gives the edge its thickness. Only pixels of the head take the branch.
export const HAIR = Object.freeze({ fine: 6.5, lock: 2.6, soft: 0.07, shade: 0.34 });
const HAIR_PARS = /* glsl */ `
uniform vec3 uHair;
varying vec4 vHair;
float hairHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
float hairNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = p - i;
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hairHash( i ), hairHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( hairHash( i + vec2( 0.0, 1.0 ) ), hairHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y ) - 0.5;
}`;
const HAIR_GLSL = /* glsl */ `
if ( vHair.x > -1.2 ) {
  float px = 0.07 * length( vViewPosition ); // (cm: a pixel of the headset there)
  float along = vCrease.y * ${((CREASE.y1 - CREASE.y0) * 100).toFixed(1)};
  float torn = min( vHair.w, 1.0 );
  float fine = hairNoise( vec2( vHair.z * ${HAIR.fine.toFixed(1)}, along * 0.8 ) ) * clamp( 1.5 - 7.0 * px, 0.0, 1.0 );
  float locks = hairNoise( vec2( vHair.z * ${HAIR.lock.toFixed(1)} + 17.0, along * 0.35 ) ) * clamp( 1.5 - 2.2 * px, 0.0, 1.0 );
  float inside = vHair.x + torn * ( 0.6 * fine + 0.55 * locks );
  float soft = min( ${HAIR.soft.toFixed(2)} + 0.6 * px, 1.1 );
  float cover = smoothstep( -soft, soft, inside );
  diffuseColor.rgb *= 1.0 - ${HAIR.shade.toFixed(2)} * torn * clamp( 1.0 + inside * 4.0, 0.0, 1.0 );
  diffuseColor.rgb = mix( diffuseColor.rgb, uHair * vHair.y * ( 1.0 + 0.9 * fine + 0.8 * locks ), cover * min( 1.0, 2.0 - vHair.w ) );
}`;
// hair: { value: Color }, the body's hair colour (linear)
export function addBodySkin(shader, hair = { value: new THREE.Color(0x201a14) }) {
  shader.uniforms.uCreases = { value: creaseTexture() };
  shader.uniforms.uHair = hair;
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${SKIN_VERT_PARS}`).replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvTvr = aTvr;\n\tvHair = aHair;').replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>${CREASE_VERT}`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_lambert_pars_fragment>', SKIN_LAMBERT_GLSL + CREASE_PARS + HAIR_PARS).replace('#include <color_fragment>', `#include <color_fragment>${HAIR_GLSL}`).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${CREASE_GLSL}`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${GLINT_GLSL}`);
  return shader;
}

// Patch a Lambert / Standard shader (in onBeforeCompile). rim: add the sky rim; sun: the player's
// sunLine() (yours and the near body's by default).
export function addCharShade(shader, { rim = false, sun = NEAR_SUN } = {}) {
  Object.assign(shader.uniforms, TOD_UNIFORMS);
  shader.uniforms.uSunLine = sun;
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERT_PARS}`).replace('#include <project_vertex>', `#include <project_vertex>${VERT_MAIN}`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAG_PARS}`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${SHADE_GLSL}${rim ? BOUNCE_GLSL + RIM_GLSL : ''}`);
  if (rim) for (const k of ['vertexShader', 'fragmentShader']) shader[k] = `#define TVR_BOUNCE\n${shader[k]}`;
  return shader;
}

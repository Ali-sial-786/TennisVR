// The players' shading terms (round 8), patched into the bodies', the hands'
// and the rackets' materials in their onBeforeCompile (their programs only
// change key: no program is added):
//   shade  the time of day's golden-hour half-space (timeOfDay.js TOD_GLSL,
//          the same uniform objects world.setTime writes: todUniforms.js)
//          multiplies the DIRECT light per fragment, from the fragment's world
//          position, so a player walking into the stands' shade goes into it
//          legs first, as the court does. Behind todOn() like the world's
//          code: at Day the shaders run what they ran (pixel-identical).
//   rim    (bodies only, not your own hands) a fresnel sky rim:
//          pow(1 - N.V, 3) x RIM.gain x the hemisphere's sky colour, more from
//          above than below, x RIM.night at night (a floodlit backlight);
//          it separates the far player's dark kit and hair from the navy
//          windscreen behind them at 24 m. Additive light, not albedo: dark
//          shorts get it too.
// The bodies' baked occlusion (inner arms and thighs next to the torso) is
// in their vertex colours (bodyMesh.js limbOcclusion).
import { TOD_GLSL } from '../world/timeOfDay.js';
import { TOD_UNIFORMS } from '../world/todUniforms.js';

export const RIM = Object.freeze({ gain: 0.35, power: 3, night: 0.5, below: 0.55 });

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

// A fine screen noise for a fade (polish pass 2: your forearm's): the
// interleaved-gradient noise (Jimenez 2014) - no texture, no regular grid
// for the eye to lock on to, so a fade reads as a soft grain, where the
// 4 x 4 Bayer pattern read as a stipple at arm's length.
export const NOISE_GLSL = /* glsl */ `
float tvrNoise(vec2 fc) {
  return fract(52.9829189 * fract(dot(floor(fc), vec2(0.06711056, 0.00583715))));
}`;

const VERT_PARS = /* glsl */ `
varying vec3 vTodW;`;
const VERT_MAIN = /* glsl */ `
vTodW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`;
const FRAG_PARS = /* glsl */ `
varying vec3 vTodW;
${TOD_GLSL}`;
// after lights_fragment_end: the direct light in the session's shade
export const SHADE_GLSL = /* glsl */ `
if ( todOn() ) {
  float todShade = mix( 1.0, 0.15 + 0.85 * todPlaneLit( vTodW ), uTod.y );
  reflectedLight.directDiffuse *= todShade;
  reflectedLight.directSpecular *= todShade;
}`;
export const RIM_GLSL = /* glsl */ `
#if NUM_HEMI_LIGHTS > 0
{
  float rimNV = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
  float rimUp = inverseTransformDirection( normal, viewMatrix ).y;
  float rimK = pow( 1.0 - rimNV, ${RIM.power.toFixed(1)} ) * ${RIM.gain.toFixed(3)} * mix( 1.0, ${RIM.night.toFixed(3)}, uTod.x ) * mix( ${RIM.below.toFixed(3)}, 1.0, 0.5 + 0.5 * rimUp );
  reflectedLight.indirectDiffuse += rimK * hemisphereLights[ 0 ].skyColor;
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
export const SKIN = Object.freeze({ wrap: 0.6, warm: Object.freeze([1.0, 0.45, 0.3]), sheen: 0.45, glint: 1.4 });
const SKIN_VERT_PARS = /* glsl */ `
attribute vec4 aTvr;
varying vec4 vTvr;`;
export const SKIN_LAMBERT_GLSL = /* glsl */ `
varying vec3 vViewPosition;
varying vec4 vTvr;
struct LambertMaterial {
	vec3 diffuseColor;
	float specularStrength;
};
void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
	float nl = dot( geometryNormal, directLight.direction );
	float lam = saturate( nl );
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
export function addBodySkin(shader) {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${SKIN_VERT_PARS}`).replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvTvr = aTvr;');
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_lambert_pars_fragment>', SKIN_LAMBERT_GLSL).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${GLINT_GLSL}`);
  return shader;
}

// Patch a Lambert / Standard shader (in onBeforeCompile). rim: add the sky rim.
export function addCharShade(shader, { rim = false } = {}) {
  Object.assign(shader.uniforms, TOD_UNIFORMS);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERT_PARS}`).replace('#include <project_vertex>', `#include <project_vertex>${VERT_MAIN}`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAG_PARS}`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${SHADE_GLSL}${rim ? RIM_GLSL : ''}`);
  return shader;
}

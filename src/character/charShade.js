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

// Patch a Lambert / Standard shader (in onBeforeCompile). rim: add the sky rim.
export function addCharShade(shader, { rim = false } = {}) {
  Object.assign(shader.uniforms, TOD_UNIFORMS);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${VERT_PARS}`).replace('#include <project_vertex>', `#include <project_vertex>${VERT_MAIN}`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAG_PARS}`).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>${SHADE_GLSL}${rim ? RIM_GLSL : ''}`);
  return shader;
}

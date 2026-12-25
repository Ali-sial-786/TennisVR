// The light on what you hold (perf pass 7): your racket and your hands, each its own short fragment shader
// in place of MeshStandardMaterial's. The scene has one sun, one hemisphere and no environment map, so what the
// standard program works out for the rest (three textures, the multi-scatter table, a specular term for each
// light from everywhere) came to nothing, at 22 to 36 times a plain textured pixel on the racket.
//
// The same terms: GGX with Schlick's Fresnel for the sun, Lambert for the diffuse (x what the gloss does not
// take), the hemisphere, the roughness raised where the normal turns within a pixel, and the players' shade
// (charShade.js). The visibility term is Hammon's fit of Smith's (within a few per cent), the table is left out.
// The vertex shader stays three's, with charShade's lines in it.
import { SHADE_GLSL } from './charShade.js';

export const NEAR_LIT_PARS = /* glsl */ `
#include <common>
#include <lights_pars_begin>
varying vec3 vViewPosition;
varying vec3 vNormal;
uniform vec4 uTod;
varying float vSunLine;
// normal: unit; rough: perceptual; the light of the sun and the sky on it, in the players' shade
ReflectedLight nearLit(vec3 normal, vec3 color, float rough, float metal) {
  ReflectedLight reflectedLight = ReflectedLight(vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0));
  vec3 diffuse = color * ((1.0 - metal) * RECIPROCAL_PI);
#if NUM_DIR_LIGHTS > 0
  vec3 L = directionalLights[0].direction;
  float nl = dot(normal, L);
  if (nl > 0.0) {
    vec3 V = normalize(vViewPosition);
    vec3 H = normalize(L + V);
    float nv = max(dot(normal, V), 0.0);
    float nh = max(dot(normal, H), 0.0);
    float vh = max(dot(V, H), 0.0);
    vec3 dn = max(abs(dFdx(vNormal)), abs(dFdy(vNormal)));
    float r = min(max(rough, 0.045) + max(max(dn.x, dn.y), dn.z), 1.0);
    float a = r * r;
    float d = nh * nh * (a * a - 1.0) + 1.0;
    float ggx = a * a * 0.5 * RECIPROCAL_PI / (d * d * mix(2.0 * nl * nv, nl + nv, a) + 1e-5);
    vec3 F = mix(vec3(0.04), color, metal);
    F += (1.0 - F) * exp2((-5.55473 * vh - 6.98316) * vh);
    vec3 sun = directionalLights[0].color * nl;
    reflectedLight.directDiffuse = sun * diffuse * (1.0 - F.g);
    reflectedLight.directSpecular = sun * F * ggx;
  }
#endif
#if NUM_HEMI_LIGHTS > 0
  reflectedLight.indirectDiffuse = getHemisphereLightIrradiance(hemisphereLights[0], normal) * diffuse * 0.955;
#endif
  return reflectedLight;
}
`;
export const NEAR_LIT_SHADE = SHADE_GLSL;
export const NEAR_LIT_OUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;

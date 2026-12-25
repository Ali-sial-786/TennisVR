// The venue's colour pipeline: a highlight-only tone curve applied in every
// lit shader (no post-processing pass, so it works unchanged when three
// renders straight into the WebXR framebuffer: WebGLPrograms applies the
// renderer's tone mapping to any material with toneMapped = true when the
// target is null or an XR render target), and the surface-tinted bounce
// light of the hemisphere.
//
// Why a custom curve and not ACES / AgX / Neutral: those shift hue and
// saturation everywhere (AgX greys the yellow ball, ACES pushes it to
// orange; Neutral's toe subtracts the darkest channel, which re-saturates
// and darkens the navy windscreens behind the ball). This one is the
// identity below SHOULDER and only rolls highlights off above it,
// hue-preserving (scaled by the peak channel) with a slight move toward
// white, so the sunlit whites (lines, canopies, shirts, coolers, clouds)
// keep their gradation instead of clipping flat, and the sun can be a bit
// stronger than the shade without blowing out. Everything below the
// shoulder (the dark backdrop, the court colours, the crowd in shade) is
// exactly what it was.
//
// Interface materials (menus, boards, captions, cards, the HUD canvases)
// and the ball opt out per material with toneMapped: false: their colours
// are designed in display space and must not move.
import * as THREE from 'three';
import { SURFACES } from '../core/constants.js';

export const GRADE = Object.freeze({
  exposure: 1.0,
  shoulder: 0.74, // linear value where the roll-off starts (sRGB ~0.88)
  desaturate: 0.12, // how far a compressed highlight moves toward white
});

// The curve in JS (tests, and anyone checking a colour); the GLSL below is
// the same function.
export function gradeCurve(r, g, b, { exposure, shoulder, desaturate } = GRADE) {
  r *= exposure;
  g *= exposure;
  b *= exposure;
  const peak = Math.max(r, g, b);
  if (peak <= shoulder) return [r, g, b];
  const d = 1 - shoulder;
  const np = 1 - (d * d) / (peak + d - shoulder);
  const k = np / peak;
  const w = 1 - 1 / (desaturate * (peak - np) + 1);
  return [r * k + (np - r * k) * w, g * k + (np - g * k) * w, b * k + (np - b * k) * w];
}

const GLSL = /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
	color *= toneMappingExposure;
	float peak = max( color.r, max( color.g, color.b ) );
	if ( peak <= ${GRADE.shoulder.toFixed(4)} ) return color;
	const float d = 1.0 - ${GRADE.shoulder.toFixed(4)};
	float np = 1.0 - d * d / ( peak + d - ${GRADE.shoulder.toFixed(4)} );
	color *= np / peak;
	float w = 1.0 - 1.0 / ( ${GRADE.desaturate.toFixed(4)} * ( peak - np ) + 1.0 );
	return mix( color, vec3( np ), w );
}
`;

const STOCK = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
let patched = false;
function patchChunk() {
  if (patched) return true;
  const src = THREE.ShaderChunk.tonemapping_pars_fragment;
  if (!src.includes(STOCK)) return false; // a three.js that changed the chunk: stay untone-mapped
  THREE.ShaderChunk.tonemapping_pars_fragment = src.replace(STOCK, GLSL);
  patched = true;
  return true;
}

// (perf pass 8) The last step of every pixel, linear light to sRGB. three's takes a power of 1 / 2.4 a channel (a
// logarithm and an exponential each) and picks the dark end by a comparison. This is a cubic in the square root,
// within half a step of 255 of it everywhere (test/venueGrade.test.js), and the straight line three has below 0.0015 (5 of 255), where the cubic falls under it.
export const ENCODE = Object.freeze([-0.03246, 1.36151, -0.54877, 0.2217]);
export function encode(x) {
  const s = Math.sqrt(Math.max(0, x));
  return Math.max(Math.min(12.92 * x, 0.0194), ENCODE[0] + s * (ENCODE[1] + s * (ENCODE[2] + s * ENCODE[3])));
}
const STOCK_ENCODE = /vec4 sRGBTransferOETF\( in vec4 value \) \{[^}]*\}/;
function patchEncode() {
  const src = THREE.ShaderChunk.colorspace_pars_fragment;
  if (!STOCK_ENCODE.test(src)) return;
  THREE.ShaderChunk.colorspace_pars_fragment = src.replace(STOCK_ENCODE, `vec4 sRGBTransferOETF( in vec4 value ) {
	vec3 s = sqrt( max( value.rgb, 0.0 ) );
	return vec4( max( min( value.rgb * 12.92, 0.0194 ), ${ENCODE[0]} + s * ( ${ENCODE[1]} + s * ( ${ENCODE[2]} + s * ${ENCODE[3]} ) ) ), value.a );
}`);
}

// Set the renderer up for the venue's look. Call once, before anything is
// compiled (main.js right after creating the renderer; the previews too).
export function applyGrade(renderer) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  patchEncode();
  if (patchChunk()) {
    renderer.toneMapping = THREE.CustomToneMapping;
    renderer.toneMappingExposure = GRADE.exposure;
  } else renderer.toneMapping = THREE.NoToneMapping;
  return renderer;
}

// Light: the sky / ground hemisphere and the sun. The hemisphere's ground
// colour is the light bounced off the court and its surround, so it takes
// their hue per surface (blue-green on hard, warm on clay, green on grass) at
// the same brightness: the undersides of the canopies, the chair, the people
// and the stands pick up the court's colour. A uniform change on a surface
// swap, nothing recompiles.
export const LIGHT = Object.freeze({
  sky: 0xd7e6f7,
  skyIntensity: 0.92,
  ground: 0x5d6b52, // the old fixed bounce (its luminance is kept)
  sun: 0xffecd0,
  sunIntensity: 6.1,
});
const _a = new THREE.Color();
const _b = new THREE.Color();
const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
export function bounceColor(surfaceId, out = new THREE.Color()) {
  const s = SURFACES[surfaceId] || SURFACES.hard;
  // what a point above the court sees below it: about 40 % court, 60 % surround,
  // with the light-grey of the lines and the walls' navy mixed in a little
  _a.set(s.court).lerp(_b.set(s.surround), 0.6).lerp(_b.set(0x8a8c88), 0.25);
  const target = lum(_b.set(LIGHT.ground));
  return out.copy(_a).multiplyScalar(target / Math.max(1e-4, lum(_a)));
}

// Time of day: three sessions of the same venue, chosen in the settings
// ('time': Day / Golden hour / Night; ?time=day|golden|night).
//
//   day     the venue as it always was (every number below for 'day' is the
//           constant it replaced: test/timeOfDay.test.js holds them equal,
//           and the Day stills are pixel-identical to the tree before).
//   golden  a low warm sun from the same side (behind your right shoulder,
//           24 degrees up): the far and left stands and the far-left third
//           of the court in warm light, the rest in a cool shade whose edge
//           crosses the court diagonally; long shadows, a peach horizon,
//           warm-lit clouds, the floodlight lenses on.
//   night   a night session under floodlights: a dark blue sky with a light
//           dome over the stadium and a few stars, the court evenly lit and
//           the brightest thing in view, the stands falling off into dimmer
//           light, the floodlight banks along the roof edges glowing, the
//           fascia signage and the clock lit, every player with four faint
//           crossing shadows.
//
// How it is built: nothing is rebuilt and nothing new is lit per pixel. A
// session is a set of values for the lights the venue already has (the
// hemisphere and the one directional light: at night it is the floodlights'
// key, from above and behind you), for the sky shader's uniforms, and for a
// few session uniforms shared by the court, the venue and the crowd (uTod*,
// see world.js): golden hour's shade is one analytic half-space (a point is
// in the sun if it is above a plane rising away from the sun, the shadow of
// the near-right stands), night's light is a pool over the court and a
// fall-off with distance behind the walls. The only things added are one
// instanced draw (the floodlights' glow, night only: glow.js), one 64 x 64
// shadow texture (the players' four-lobe night shadow), and stars inside the
// sky shader. A switch is uniform writes (and a texture swap on the two
// player shadows): no program, no upload beyond the 16 kB shadow texture,
// which the warm-up uploads.
//
// Pure data and maths: imports cleanly in Node.
import { SUN_DIR, WALL } from './layout.js';

export const TIMES = Object.freeze(['day', 'golden', 'night']);
export const DEFAULT_TIME = 'day';
export const normalizeTime = (t) => (TIMES.includes(t) ? t : DEFAULT_TIME);

const unit = (x, y, z) => {
  const l = Math.hypot(x, y, z);
  return Object.freeze([x / l, y / l, z / l]);
};
// a direction toward a light at `elevation` degrees over the day sun's azimuth
const SUN_AZ = Math.atan2(SUN_DIR.z, SUN_DIR.x);
const fromElevation = (deg, az = SUN_AZ) => {
  const e = (deg * Math.PI) / 180;
  return unit(Math.cos(e) * Math.cos(az), Math.sin(e), Math.cos(e) * Math.sin(az));
};

// Golden hour's sun: 24 degrees up, the day sun's azimuth.
const GOLDEN_SUN = fromElevation(24);
// Its shade (the near-right stands' shadow), one half-space: a point is lit
// when y > tan(elevation) x (u - u0), u = its position along the sun's ground
// direction. On the court the edge is the line u = u0, which runs from the
// right sideline by the net to the near-left corner: the far court and the
// near-left in warm sun, your baseline and the near-right in shade. The day
// sun's baked shadows stay under it (the court multiplies them): the strip
// along the right wall reads as the right stand's shadow.
const G_GROUND = Math.hypot(GOLDEN_SUN[0], GOLDEN_SUN[2]);
const GOLDEN_PLANE = Object.freeze([GOLDEN_SUN[0] / G_GROUND, GOLDEN_SUN[2] / G_GROUND, GOLDEN_SUN[1] / G_GROUND, 2.5]);

// Night's key: the floodlight banks seen as one light from high above and
// behind the near baseline, so the far player's front and the far stand face
// it (no per-pixel lights: the hemisphere is the banks' fill from all round).
const NIGHT_KEY = unit(0.1, 0.9, 0.42);

const day = {
  // the hemisphere and the directional light (grade.js LIGHT): ground is a
  // factor on the surface's bounce colour (grade.js bounceColor)
  light: { sky: 0xd7e6f7, skyIntensity: 0.92, ground: 1, sun: 0xffecd0, sunIntensity: 6.1, sunDir: Object.freeze([SUN_DIR.x, SUN_DIR.y, SUN_DIR.z]) },
  // the sky shader (sky.js)
  sky: {
    zenith: 0x0a50ac, // (blind audit: deeper overhead, paler low down)
    horizon: 0xb6d8ea,
    ground: 0x6f7a72,
    sunColor: 0xfff1d6,
    cloudCover: 0.65, // (a third of the sky, and no whiter: the ball is seen against it)
    cloudShade: Object.freeze([0.36, 0.44, 0.58]),
    cloudLit: Object.freeze([0.655, 0.685, 0.735]),
    cloudSun: 0.35,
    lob: Object.freeze([5.4, 0.2, 0.4]), // how soon it deepens over the horizon (x sin elevation); the clouds' share where lobs are seen; the pale haze up to there
    sunDisc: 3.0,
    dome: 0x000000, // the stadium's light dome over the horizon (added)
    horizonGlow: Object.freeze([0, 0, 0]), // added to it (linear; it may take a colour away)
    stars: 0,
  },
  // the venue, crowd and court session uniforms (world.js)
  venue: {
    haze: 0xc4d4e4,
    hazeRange: Object.freeze([30, 95, 0.13]),
    night: 0, // 1: night light (the court's pool, the stands' fall-off), not the baked sun
    plane: 0, // 1: golden hour's half-space shade over the baked sun
    bounce: 1, // the self-lit roof undersides and structure (stadium.js BOUNCE)
    lamp: 1, // the floodlight lenses
    led: 0, // the fascia signage, the clock and the banners lit from inside
    // (polish pass 2) the sky's and the court's bounce into the shade of the stands and the roof, x the
    // hemisphere (todUniforms.js uShadeLift; it fades to the fourth value where the sun reaches: more at golden
    // hour, when the sun is behind most of the people you see and their faces have the sky): by day a
    // shaded stand opposite a bright court is about a third of the sunlit one, to an adapted eye half
    lift: Object.freeze([5.45, 5.4, 5.45, 1.3]),
  },
  // golden hour's half-space: [ground dir x, z, tan(elevation), u0]
  plane: Object.freeze([0, 0, 0, 0]),
  // the court's satin highlight and back-scatter (a factor on court.js SURFACE_LOOK sheen)
  sheen: 1,
  // the ball's and the players' blob shadows (ballView.js, presenter.js):
  // where they fall (ground direction and metres per metre of height, the
  // stretch along it) and how dark; night: under the floodlights, straight
  // down for the ball and four crossing lobes for a player
  shadow: { dir: null, perM: null, stretch: null, opacity: 1, cross: false }, // (+ plane: see finish)
  // the ball's own light (ballView.js): its emissive floor, and Easy's "swing
  // now" green (the emissive colour it turns to; kept clear of the drill's lit
  // lime targets under each session's light)
  ball: { emissive: 0.32, cue: Object.freeze([0.28, 1, 0.55]), rim: 1, loft: 0.5 }, // (loft: more of it high up, against the sky: ballView.js)
  // the emissive boards (presenter's scoreboard and speed display): a factor on their colour
  boards: 1,
  // the floodlights' glow sprites (glow.js): 0 = not drawn
  glow: 0,
};

const golden = {
  light: { sky: 0xa4b6e2, skyIntensity: 0.82, ground: 0.85, sun: 0xffc07e, sunIntensity: 4.5, sunDir: GOLDEN_SUN },
  sky: {
    zenith: 0x2358ae,
    horizon: 0xe89e4a,
    ground: 0x6a625e,
    sunColor: 0xffa95c,
    cloudCover: 0.6,
    cloudShade: Object.freeze([0.4, 0.33, 0.42]),
    cloudLit: Object.freeze([0.88, 0.575, 0.37]),
    cloudSun: 0.6,
    lob: Object.freeze([3.6, 0.2, 0]),
    sunDisc: 2.4,
    dome: 0x000000,
    horizonGlow: Object.freeze([0.74, 0.37, -0.28]), // (second audit) the low sun's glow along the horizon, warm where the blue made it lavender
    stars: 0,
  },
  venue: { haze: 0xd8c2b4, hazeRange: Object.freeze([28, 95, 0.17]), night: 0, plane: 1, bounce: 0.82, lamp: 1.6, led: 0.12, lift: Object.freeze([14, 9.7, 5.4, 2.9]) },
  plane: GOLDEN_PLANE,
  sheen: 1.15,
  shadow: { dir: null, perM: null, stretch: null, opacity: 0.9, cross: false },
  ball: { emissive: 0.6, cue: Object.freeze([0.1, 1, 0.68]), rim: 1, loft: 0.5 }, // (a bluer green: the warm sun adds red)
  boards: 1,
  glow: 0,
};

const night = {
  light: { sky: 0xc4d0ea, skyIntensity: 0.85, ground: 0.95, sun: 0xeef2ff, sunIntensity: 2.6, sunDir: NIGHT_KEY },
  sky: {
    zenith: 0x1f2b44,
    horizon: 0x2d3346,
    ground: 0x1b1e26,
    sunColor: 0x000000,
    cloudCover: 0.6,
    cloudShade: Object.freeze([0.04, 0.047, 0.064]),
    cloudLit: Object.freeze([0.092, 0.09, 0.1]),
    cloudSun: 0,
    lob: Object.freeze([3, 1, 0]),
    sunDisc: 0,
    dome: 0x2c2620,
    horizonGlow: Object.freeze([0, 0, 0]),
    stars: 1,
  },
  venue: { haze: 0x171c28, hazeRange: Object.freeze([24, 80, 0.32]), night: 1, plane: 0, bounce: 0.32, lamp: 3.0, led: 0.85, lift: Object.freeze([5, 4.9, 4.7, 1.3]) },
  plane: Object.freeze([0, 0, 0, 0]),
  sheen: 0.85,
  shadow: { dir: Object.freeze([0, 0]), perM: 0, stretch: 1, opacity: 1, cross: true },
  ball: { emissive: 0.8, cue: Object.freeze([0.28, 1, 0.55]), rim: 0.7, loft: 0 },
  boards: 0.88,
  glow: 1,
};

// Fill in what a session leaves to its light: its shadow direction and
// length from its sun (unless it says otherwise).
function finish(s) {
  const d = s.light.sunDir;
  const g = Math.hypot(d[0], d[2]);
  const sh = s.shadow;
  return Object.freeze({
    ...s,
    light: Object.freeze({ ...s.light }),
    sky: Object.freeze({ ...s.sky }),
    venue: Object.freeze({ ...s.venue }),
    ball: Object.freeze({ ...s.ball }),
    shadow: Object.freeze({
      dir: sh.dir || Object.freeze([-d[0] / g, -d[2] / g]),
      perM: sh.perM ?? g / d[1],
      stretch: sh.stretch ?? 1 / d[1],
      opacity: sh.opacity,
      cross: sh.cross,
      // golden hour: a blob shadow fades out where the half-space shade is (no shadow inside a shadow)
      plane: s.venue.plane ? s.plane : Object.freeze([0, 0, 0, 0]),
    }),
  });
}

export const SESSIONS = Object.freeze({ day: finish(day), golden: finish(golden), night: finish(night) });

export const session = (t) => SESSIONS[normalizeTime(t)];

// The session uniforms the court, the venue and the crowd share (world.js
// makes one set): uTod = (night 0..1, golden half-space 0..1, roof bounce
// gain, lamp gain), uTodPlane = SESSIONS[t].plane, uTodLed = the signage's
// glow. Every function is only called behind `todOn()`, so at Day the
// shaders run exactly the code they ran before (pixel-identical).
// night in the stands: the cool fill's tint, the warm lamps' pool (x the hemisphere: todAmb)
export const NIGHT_STANDS = Object.freeze({ fill: [0.92, 0.98, 1.18], lamp: [0.46, 0.315, 0.155] });
export const TOD_GLSL = /* glsl */ `
uniform vec4 uTod;
uniform vec4 uTodPlane;
uniform float uTodLed;
const vec3 NIGHT_FILL = vec3(${NIGHT_STANDS.fill.map((v) => v.toFixed(3)).join(', ')});
const vec3 NIGHT_LAMP = vec3(${NIGHT_STANDS.lamp.map((v) => v.toFixed(3)).join(', ')});
bool todOn() { return uTod.x + uTod.y > 0.0; }
// golden hour: sun above the plane rising away from the sun (soft 0.35 m)
float todPlaneLit(vec3 p) {
  float u = uTodPlane.x * p.x + uTodPlane.y * p.z;
  return clamp(0.5 + (p.y - uTodPlane.z * (u - uTodPlane.w)) * 1.43, 0.0, 1.0);
}
// night: how far behind the nearest wall (< 0 on court)
float todBehind(vec3 p) { return max(abs(p.x) - ${WALL.x.toFixed(3)}, abs(p.z) - ${WALL.z.toFixed(3)}); }
// night: the floodlights' pool on the ground, brightest over the middle of
// the court (all four banks), less toward the walls (third audit: evenly
// lit it had no drama; last pass: a little more of it over the middle)
float todPool(vec2 q) {
  vec2 e = q / vec2(9.5, 17.5);
  return max(1.42 - 0.72 * dot(e, e), 0.6);
}
// night: direct light on the stands and everything above the court: the
// spill falls off with the rows and under the roof, the roof's own front is
// behind the lamps. (Last pass: the stands a quarter darker on the screen, so
// the court is what glows)
float todSpill(vec3 p) {
  float d = todBehind(p);
  float stand = mix(0.23, 0.034, smoothstep(0.0, 8.0, d)) * (1.0 - 0.55 * smoothstep(9.0, 12.0, p.y));
  return mix(todPool(p.xz), stand, smoothstep(-0.6, 0.8, d));
}
// night: the hemisphere's share on the stands (the banks' fill reaches the
// back rows less). (Sixth audit: the stands were one grey-brown: a cool fill, a warm pool on the upper
// rows under each lamp (stadium.js floodlights(): every 4.57 m, 5.5 m behind the walls), and the lamps'
// light in the leaves and on the walls above the last row. The far stand, what a ball is seen against,
// has next to none of it, the trees behind it a little under half.)
vec3 todAmb(vec3 p) {
  vec2 o = abs(p.xz) - vec2(${WALL.x.toFixed(3)}, ${WALL.z.toFixed(3)});
  float d = max(o.x, o.y);
  float away = smoothstep(-18.0, -8.0, p.z);
  float pool = smoothstep(1.0, 5.5, d) * (1.0 - smoothstep(12.0, 34.0, d)) * (0.58 + 0.42 * cos(1.3743 * (o.x > o.y ? p.z : p.x)));
  vec3 stand = NIGHT_FILL * mix(0.33, 0.077, smoothstep(0.0, 8.0, d)) * mix(0.88, 1.5, away) + NIGHT_LAMP * (pool * mix(0.04 + 0.42 * smoothstep(10.4, 13.0, d), 1.0, away));
  return mix(vec3(1.0), stand, smoothstep(-0.6, 0.8, d));
}
// direct-light factor for the session from the baked sun visibility
float todDirect(float sunVis, vec3 p) {
  return mix(mix(sunVis, todSpill(p), uTod.x), 0.15 + 0.85 * todPlaneLit(p), uTod.y);
}
`;

// Golden hour's half-space test in JS (tests, tools): 0 shade .. 1 sun.
export function planeLit(x, y, z, plane = GOLDEN_PLANE, soft = 0.35) {
  const u = plane[0] * x + plane[1] * z;
  const t = (y - plane[2] * (u - plane[3])) / soft;
  return Math.max(0, Math.min(1, 0.5 + 0.5 * t));
}

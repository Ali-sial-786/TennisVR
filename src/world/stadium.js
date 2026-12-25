// The venue around the court: windscreen walls at the play boundary (with
// the TENNISVR OPEN logotype on the back and side screens), a ring of tiered
// stands with vomitories, aisle rails and planters, a cantilevered roof with
// a visible truss, floodlights and flags, the umpire chair, benches, line
// chairs, the scoreboard tower, a players' tunnel, the TV platform, court-
// level media and the officials, ball kids and a few spectators in the
// aisles. All of it except the windscreens goes into the shared MeshBuilder
// (ONE draw call, textured by the branding atlas); the windscreens are one
// textured mesh. The stand builder also returns the seat positions (with
// baked sun/shade) for the crowd, and shadow casters for the court.
import * as THREE from 'three';
import { makeRng, makeCanvas, canvasTexture } from './textures.js';
import {
  WALL,
  STANDS,
  rowFloor,
  rowFront,
  STAND_TOP,
  UMPIRE,
  BENCHES,
  LINE_CHAIRS,
  SCOREBOARD,
  SIDE_BOARD,
  SPEED_BOARD,
  SPEED_BOARD_YAW,
  VOM,
  ROOF,
  roofY,
  CAMERA_PLATFORM,
  TUNNEL,
  BALL_KIDS,
  PHOTOGRAPHERS,
  TV_CAMERA,
  OFFICIAL,
  inSightBlock,
} from './layout.js';
import { SIDES, sunFactor, standSun, underRoof, SHADOW_LEVEL, ROOF_SHADE } from './sunlight.js';
import { REGION, uvRect, uvSub, PLAIN_UV, ACCENT_UV, SPONSORS, sponsorRegion, regionAspect, ATLAS } from './branding.js';
import { addFigure, seatedPose, standingPose, kneelPose, KIT, RIG_PART_BASE } from './figures.js';
import { unitBox, GLOSS } from './builder.js';
import { FACE_GLSL } from './crowd.js';
import { HEAD_R } from './people.js';
import { TOD_GLSL } from './timeOfDay.js';
import { RIG, rigUniforms } from './officials.js';
import { addCrown, crownOf } from './crowns.js';
import { addUmpireChair, addBench, addLineChair } from './furniture.js';

const COL = {
  concrete: 0xa09b93,
  concreteDark: 0x827e77,
  aisle: 0xb4b0a7,
  backWall: 0x2a3440,
  canopy: 0x7c838c,
  lamp: 0xfff3dc,
  lampHousing: 0x3a4048,
  canopyBack: 0x69717b,
  purlin: 0x747c86,
  cap: 0x2c3136,
  metal: 0x9aa0a4,
  steel: 0x7d848b,
  white: 0xecebe6,
  board: 0x111418,
};
// Self-lit parts of the venue: an aSun above 1 adds (aSun - 1) x albedo as
// emission in the venue material (createVenueMaterial), and such a part
// takes no direct sun (all of them are under the roof or are the lamps). canopy / structure: the light bounced up from the
// sunlit court and stands onto the roof's underside; lamp: the floodlights.
export const BOUNCE = Object.freeze({ canopy: 1.5, structure: 1.4, lamp: 2.6, concourse: 1.5 });
// accent multipliers (vertex colour × per-surface accent)
const ACC = { seat: 0xd2d2d2, seatBack: 0xb0b0b0, chair: 0x9a9a9a, panel: 0x8a8a8a, fascia: 0x9c9c9c, planter: 0x7a7a7a, housing: 0x5a5a5a };
const acc = { uv: ACCENT_UV };

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
// side-local (along, d behind the wall, y) -> world Vector3
const P = (s, along, d, y) => V3(s.t[0] * along + s.n[0] * (s.D + d), y, s.t[1] * along + s.n[1] * (s.D + d));
const sideYaw = (s) => Math.atan2(-s.n[0], -s.n[1]); // facing the court
const alongRot = (s) => Math.atan2(-s.t[1], s.t[0]); // box local x along t
const clampAlong = (s, a, d) => Math.max(-(s.H + d), Math.min(s.H + d, a));
const rowAt = (d) => Math.max(0, Math.min(STANDS.rows - 1, Math.floor((d - STANDS.start) / STANDS.rowDepth)));

// ------------------------------------------------------------- windscreens

// mip levels added to the fabric's fetch: the coarse basket (2.5 cm) is full to about 4 m, half at 6 and gone by 8 m,
// before it is small enough to shimmer; the folds, the lacing and the seams, far wider, stay
const WEAVE_BIAS = 0.7;
// (blind audit: "big flat walls") One 3.2 m x 3.2 m panel of a show court's windscreen: vinyl-coated cloth on a
// frame, laced to it through grommets along the top and down both edges of every seam. The folds are a height
// field lit from the side (the light is its slope across), so a fold is a valley and a ridge that belong
// together: they fan out from the ties, lean a little, open toward the middle and draw in again at the foot.
function windscreenTexture(quality) {
  const N = quality === 'low' ? 256 : 512;
  const c = makeCanvas(N, N);
  const g = c.getContext('2d');
  const rng = makeRng(77);
  const ppm = N / 3.2;
  g.fillStyle = '#e2e2e2';
  g.fillRect(0, 0, N, N);
  const img = g.getImageData(0, 0, N, N);
  const TIES = 8;
  const folds = [];
  for (let k = 0; k < TIES; k++) {
    // under each tie one deep fold, and a softer one between two ties
    folds.push({ x: (k + 0.5) / TIES + (rng() - 0.5) * 0.02, w: 0.016 + 0.01 * rng(), a: 0.7 + 0.5 * rng(), lean: (rng() - 0.5) * 0.05, foot: 0.25 + 0.5 * rng() });
    folds.push({ x: (k + rng()) / TIES, w: 0.03 + 0.025 * rng(), a: 0.5 + 0.7 * rng(), lean: (rng() - 0.5) * 0.09, foot: 0.3 + 0.7 * rng() });
  }
  const slope = new Float32Array(N);
  for (let y = 0; y < N; y++) {
    const v = y / N; // 0 at the top
    slope.fill(0);
    for (const f of folds) {
      const w = f.w * (0.75 + 1.1 * Math.min(1, v * 2.2));
      const x0 = f.x + f.lean * v;
      const amp = f.a * (1 - (1 - f.foot) * v) * Math.min(1, 0.35 + v * 6);
      for (let i = Math.floor((x0 - 3 * w) * N); i <= (x0 + 3 * w) * N; i++) {
        const t = (i / N - x0) / w;
        slope[((i % N) + N) % N] += -t * Math.exp(-0.5 * t * t) * amp * (0.03 / (w + 0.012));
      }
    }
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      // (blind audit 11: one fold, all alike) broad billows across the panel under the folds, leaning, deeper
      // in the middle of its height, and a slack the wind has left low down
      const u = x / N;
      const T2 = Math.PI * 2;
      const billow = (0.075 * Math.sin(T2 * (u + 0.11 * v) + 0.7) + 0.06 * Math.sin(T2 * (2 * u - 0.23 * v) + 2.1) + 0.035 * Math.sin(T2 * (3 * u + 0.4 * v) + 4)) * (0.45 + 0.9 * Math.sin(Math.PI * Math.min(1, 0.12 + v * 0.95)));
      const slack = 0.05 * Math.exp(-(((v - 0.72 - 0.05 * Math.sin(T2 * u + 1)) / 0.07) ** 2)) * Math.sin(T2 * u * 2 + 0.6);
      // the cloth: a basket weave, two threads over and two under, even all over (no single one stands out)
      const over = ((x >> 2) + (y >> 2)) & 1;
      const thread = (over ? y : x) & 3;
      const weave = (over ? 3.2 : -3.2) + (thread === 0 ? -4.5 : thread === 2 ? 2.6 : 0.6) + (rng() - 0.5) * 5;
      const l = 1 + billow + slack + Math.max(-0.42, Math.min(0.3, 0.17 * slope[x]));
      for (let q = 0; q < 3; q++) img.data[i + q] = (img.data[i + q] + weave) * l;
    }
  }
  g.putImageData(img, 0, 0);
  const line = (x, y, w, h, col) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  };
  // the hems: the cloth doubled, lighter, under a stitched edge; along the top it hangs in shallow bows from tie to tie
  const hem = 0.075 * ppm;
  line(0, 0, N, hem, 'rgba(255,255,255,0.1)');
  for (let x = 0; x < N; x++) {
    const u = ((x / N) * TIES) % 1;
    const sag = 0.022 * ppm * Math.sin(Math.PI * ((u + 0.5) % 1));
    line(x, 0, 1, 0.008 * ppm + sag, 'rgba(0,0,0,0.5)'); // (the gap under the rail)
    line(x, hem + sag, 1, Math.max(1.5, 0.011 * ppm), 'rgba(0,0,0,0.26)');
  }
  // the seam: two panels lapped, a dark line with a lit lap beside it, a row of stitches each side
  line(0, 0, Math.max(2, 0.014 * ppm), N, 'rgba(0,0,0,0.42)');
  line(Math.max(2, 0.014 * ppm), 0, 0.05 * ppm, N, 'rgba(255,255,255,0.09)');
  line(N - 0.05 * ppm, 0, 0.05 * ppm, N, 'rgba(255,255,255,0.09)');
  line(0.062 * ppm, 0, Math.max(1, 0.008 * ppm), N, 'rgba(0,0,0,0.2)');
  line(N - 0.062 * ppm, 0, Math.max(1, 0.008 * ppm), N, 'rgba(0,0,0,0.2)');
  // grommets: a brass eye with the cord through it, and its shade
  const eye = (x, y, cord) => {
    const r = Math.max(2.2, 0.018 * ppm);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.arc(x + r * 0.35, y + r * 0.5, r * 1.25, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,250,236,0.95)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(40,40,40,0.9)';
    g.beginPath();
    g.arc(x, y, r * 0.45, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.75)';
    g.lineWidth = Math.max(1.2, 0.009 * ppm);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + cord[0], y + cord[1]);
    g.stroke();
  };
  for (let k = 0; k < TIES; k++) eye(((k + 0.5) / TIES) * N, hem * 0.62, [0, -hem * 0.62]);
  for (let y = 0.3 * ppm; y < N - 0.1 * ppm; y += 0.4 * ppm) {
    eye(0.036 * ppm, y, [-0.036 * ppm, 0.03 * ppm]);
    eye(N - 0.036 * ppm, y, [0.036 * ppm, -0.03 * ppm]);
  }
  // creases pulled from each tie: short, sharp, fading out over 20-40 cm
  for (let k = 0; k < TIES; k++) {
    const x = ((k + 0.5) / TIES) * N;
    for (const sgn of [-1, 1]) {
      const len = (0.2 + rng() * 0.2) * ppm;
      const ang = sgn * (0.3 + rng() * 0.35);
      const [x1, y1] = [x + Math.sin(ang) * len, hem + Math.cos(ang) * len];
      for (const [dx, col, a] of [[0, '0,0,0', 0.2], [2, '255,255,255', 0.12]]) {
        const gr = g.createLinearGradient(x, hem, x1, y1);
        gr.addColorStop(0, `rgba(${col},${a})`);
        gr.addColorStop(1, `rgba(${col},0)`);
        g.strokeStyle = gr;
        g.lineWidth = Math.max(1, 0.011 * ppm);
        g.beginPath();
        g.moveTo(x + dx, hem);
        g.lineTo(x1 + dx, y1);
        g.stroke();
      }
    }
  }
  // the foot: a weighted hem, and what a season leaves on it (dust, splashes, scuffs), densest at the ground
  line(0, N - 0.09 * ppm, N, 0.09 * ppm, 'rgba(0,0,0,0.12)');
  line(0, N - 0.09 * ppm, N, Math.max(1.5, 0.01 * ppm), 'rgba(0,0,0,0.3)');
  const dust = g.createLinearGradient(0, N - 0.6 * ppm, 0, N);
  dust.addColorStop(0, 'rgba(120,96,70,0)');
  dust.addColorStop(1, 'rgba(120,96,70,0.34)');
  line(0, N - 0.6 * ppm, N, 0.6 * ppm, dust);
  for (let k = 0; k < 130; k++) {
    const t = rng();
    const y = N - t * t * 0.55 * ppm;
    const r = (0.006 + 0.03 * rng() * (1 - t)) * ppm;
    g.fillStyle = `rgba(${rng() < 0.6 ? '96,78,58' : '150,132,108'},${(0.1 + 0.22 * rng()).toFixed(3)})`;
    g.beginPath();
    g.ellipse(rng() * N, y, r * (1 + 1.6 * rng()), r, 0, 0, Math.PI * 2);
    g.fill();
  }
  return canvasTexture(c, { repeat: true, anisotropy: 4 });
}

// Logotype placements on the screens, in side-local metres, and their ink.
// Back screens (behind each baseline): the whole 3.2 m wall is where a ball
// in the far court sits against the backdrop from the near baseline (eyes
// 1.5-1.9 m anywhere behind it), so it stays plain and dark there, as at
// real venues: the logotype is tone-on-tone, the fabric a little lighter
// (tint < 0: the fabric colour x (1 - tint)), never light lettering behind
// the opponent's contact. Side screens: light lettering (white x tint),
// level with the baselines, where no ball you track sits in front of them.
// Side screens also carry the emblem tone-on-tone (panel: the fabric x 1.5)
// either side of the chair, between the benches and the line judges, as
// the repeated sponsor panels of a real windscreen.
export const LOGO_TINT = Object.freeze({ side: 0.74, back: -1.3, panel: -0.5 });
export function screenLogos(si) {
  const s = SIDES[si];
  if (!s.long && s.n[1] < 0) return [{ a0: -3.5, a1: 3.5, y0: 0.4, y1: 0.4 + 7 / 6.4, tint: LOGO_TINT.back }];
  if (!s.long) {
    // (polish pass 2) behind your baseline no ball is ever tracked against the wall: a dressed back
    // wall, the event's lock-up in light lettering between two partners' boards
    const board = (c, sp) => ({ a0: c - 1.8, a1: c + 1.8, y0: 1.15, y1: 1.15 + 3.6 / regionAspect(REGION[sp.region]), tint: 0.92, sponsor: sp.region });
    return [board(-6.3, SPONSORS[4]), { a0: -3, a1: 3, y0: 0.95, y1: 0.95 + 6 / 6.4, tint: LOGO_TINT.side }, board(6.3, SPONSORS[1])];
  }
  // (polish pass 2) one of the two a partner's board (its own aspect), the other the event's
  const words = [-11.3, 11.3].map((c, k) => {
    const sp = k === (si === 0 ? 1 : 0) ? SPONSORS[si === 0 ? 0 : 3] : null;
    const asp = sp ? regionAspect(REGION[sp.region]) : 6.4;
    const w = sp ? 3.4 : 3.8;
    return { a0: c - w / 2, a1: c + w / 2, y0: 1.2, y1: 1.2 + w / asp, tint: sp ? 0.92 : LOGO_TINT.side, sponsor: sp ? sp.region : null };
  });
  const marks = [-4.8, 4.8].map((c) => ({ a0: c - 0.55, a1: c + 0.55, y0: 1.05, y1: 2.15, tint: LOGO_TINT.panel, emblem: true }));
  return words.concat(marks);
}
// tunnel gap on the left side (side 1: along = -z)
const TUNNEL_ALONG = -TUNNEL.z;
const tunnelGap = (si) => (si === 1 ? { a0: TUNNEL_ALONG - TUNNEL.width / 2, a1: TUNNEL_ALONG + TUNNEL.width / 2, y: TUNNEL.height } : null);

// (polish pass 2) The light on the four walls (right, left, behind you, the far one), x the Lambert
// lights: the bright court and the sky throw most of what a wall in the shade gets, and the fabric's dye
// is dark, so the right and near walls were near-black slabs filling a turn of the head. fabric: the
// plain fabric; letter: the event's light lettering; board: the partners' boards; ink and dye: the
// colour of that light on each (golden hour's is warm: the sky alone made white lettering lavender).
// The far wall is every incoming ball's backdrop: it stays as dark as it was, and the side walls ease
// down to it (WALL_FADE) from the net to the far corner. pure: how far the far wall and the left one (in
// the sun at golden hour) are held to the event's own colour under that light, at the same brightness (dye
// is for the walls that need lifting: on these two it turned the navy to charcoal).
export const WALL_LIGHT = Object.freeze({
  day: { fabric: [19, 3.4, 15.5, 0.69], letter: [6, 1.1, 6, 1], board: [5.4, 1.1, 5.4, 1], ink: [1, 0.99, 0.95], dye: [1.25, 1.02, 0.74], pure: 0.35 },
  // (blind audit) navy: what the evening makes of it (royal blue in the shade is what blue dye does under a blue
  // sky, and nothing an eye remembers): warmer and greyer, the same luminance; the far wall as well
  // gild: the far wall and the left one have the low sun full on them: x this up the far one's upper half (a ball at the hitting height is still seen
  // against the dark foot)
  golden: { fabric: [19, 2.6, 15, 1.2], letter: [8, 1, 8, 1], board: [6.5, 1.1, 6.5, 1], ink: [1.1, 0.96, 0.7], dye: [1.4, 1.02, 0.66], warm: true, pure: 0.9, navy: [1.62, 1.0, 0.76], gild: [null, [1.55, 1.5, 1.3], null, [4.2, 2.8, 1.35]] },
  night: { fabric: [7.6, 4.8, 7, 0.91], letter: [3, 2.4, 3, 1], board: [3, 2.4, 3, 1], ink: [1, 1, 0.97], dye: [1.15, 1.02, 0.84], pure: 0.35 },
});
// (Last pass) the walls beside and behind you up their height: x low at the foot .. top at the top, and the
// court's own colour thrown up at the foot, `bounce` of the light there, down to 1/e in `reach` m
export const WALL_RISE = Object.freeze({ low: 0.66, top: 1.16, bounce: 1.0, reach: 0.8, far: 0.28, farReach: 0.35, farDim: 1.25 });
const SUN_INK = [0.85, 1.0, 1.42]; // by day the left wall's lettering is in the warm sun: white to an adapted eye
export const WALL_FADE = Object.freeze({ from: 0, to: -WALL.z, end: 0.25, cuts: [0, -4.5, -9, -13.5] });
const wallFade = (z) => {
  const t = Math.max(0, Math.min(1, (z - WALL_FADE.from) / (WALL_FADE.to - WALL_FADE.from)));
  return 1 + (WALL_FADE.end - 1) * t * t * (3 - 2 * t);
};

// (Third audit: the side walls were one large empty band.) A show court's low boards along the side
// walls and behind you, 2 cm proud of the fabric: a darker strip under a light edge, the event's and the
// partners' names printed on it in turn. Nothing behind the far baseline (every incoming ball's
// backdrop); on the far half of the side walls it fades with the wall (WALL_FADE) and past z = -9 it is
// the plain strip. In side-local metres; the tunnel's opening stays clear.
export const DADO = Object.freeze({ h: 0.82, edge: 0.035, shade: 0.55, tint: 0.62, far: -9 });
export function dadoNames(si) {
  const s = SIDES[si];
  if (!s.long) return s.n[1] < 0 ? [] : [-6.6, -2.2, 2.2, 6.6].map((c, k) => dadoName(c, k));
  const out = [];
  // (5.1 on the right: clear of the service door)
  [15.6, 11.9, 8.2, si ? 4.5 : 5.1, 0.8, -2.9, -6.6].forEach((z, k) => out.push(dadoName(s.t[1] * z, k + si)));
  return out;
}
function dadoName(c, k) {
  const region = ['word', 'sp2', 'word', 'sp5'][k % 4];
  const h = region === 'sp5' ? 0.3 : 0.4;
  const w = h * regionAspect(REGION[region]);
  return { a0: c - w / 2, a1: c + w / 2, y0: (DADO.h - h) / 2, y1: (DADO.h + h) / 2, region };
}

function createWindscreens(quality, atlas) {
  const pos = [];
  const uv = [];
  const luv = [];
  const tint = [];
  const lit = []; // per vertex: side, 1 on a partner's board, the fade toward the far end (setLight)
  const col = [];
  const nor = [];
  const idx = [];
  const H = WALL.height;
  const word = uvRect(REGION.word, 2);
  const mark = uvRect(REGION.emblem, 3);
  const none = ACCENT_UV;
  const push = (s, si, along, y, k, lu, t, kind) => {
    const p = P(s, along, 0, y);
    pos.push(p.x, p.y, p.z);
    uv.push(along / 3.2, y / 3.2);
    nor.push(-s.n[0], 0, -s.n[1]);
    col.push(k, k, k);
    lit.push(si, kind, s.long ? wallFade(p.z) : 1);
    luv.push(lu[0], lu[1]);
    tint.push(t, t, t);
  };
  // sky occlusion up the wall: dark in the corner with the court (contact),
  // then the fabric sees more of the sky the higher it is (0.76 -> 1 over the
  // screen), so a 3.2 m wall of one navy shades like a wall, not a flat card. (Blind audit: and darker again
  // under the cap: 1 at TOP_LIT below it)
  const TOP_LIT = 0.75;
  const ao = (y) => (y <= 0 ? 0.34 : y < 0.35 ? 0.34 + 0.38 * (y / 0.35) : 0.72 + 0.28 * Math.min(1, (y - 0.35) / (H - TOP_LIT - 0.35))) * (y > H - 0.02 ? 0.5 : y > H - 0.2 ? 0.8 : 1);
  SIDES.forEach((s, si) => {
    const logos = screenLogos(si);
    const gap = tunnelGap(si);
    const over = s.long ? 0 : 0.03; // (the end walls run on behind the side walls: their shared edge showed bright pixels)
    const cuts = new Set([-s.H - over, s.H + over]);
    if (s.long) for (const z of WALL_FADE.cuts) cuts.add(s.t[1] * z); // (columns for the fade toward the far end)
    for (const l of logos) cuts.add(l.a0).add(l.a1);
    if (gap) cuts.add(gap.a0).add(gap.a1);
    const xs = [...cuts].sort((a, b) => a - b);
    // one set of rows for the whole side, so every column shares its neighbours' vertices (a board
    // beside plain fabric left T-junctions: a dotted line of bright pixels up the wall)
    const rows = [...new Set([0, 0.35, 0.9, H - 0.75, H - 0.17, H, ...logos.flatMap((l) => [l.y0, l.y1])])].sort((a, b) => a - b);
    for (let i = 0; i < xs.length - 1; i++) {
      const a = xs[i];
      const b = xs[i + 1];
      const mid = (a + b) / 2;
      const logo = logos.find((l) => mid > l.a0 && mid < l.a1);
      const inGap = gap && mid > gap.a0 && mid < gap.a1;
      const ys = inGap ? [gap.y, H] : rows;
      for (let r = 0; r < ys.length - 1; r++) {
        const y0 = ys[r];
        const y1 = ys[r + 1];
        const isLogo = logo && y0 >= logo.y0 && y1 <= logo.y1;
        const rc = logo && logo.emblem ? mark : logo && logo.sponsor ? uvRect(REGION[logo.sponsor], 2) : word;
        const lu = (al, y) => (isLogo ? [rc[0] + ((al - logo.a0) / (logo.a1 - logo.a0)) * (rc[2] - rc[0]), rc[1] + ((y - logo.y0) / (logo.y1 - logo.y0)) * (rc[3] - rc[1])] : none);
        const base = pos.length / 3;
        const t = isLogo ? logo.tint : 0;
        const kind = isLogo && logo.sponsor ? 1 : 0;
        push(s, si, a, y0, ao(y0), lu(a, y0), t, kind);
        push(s, si, b, y0, ao(y0), lu(b, y0), t, kind);
        push(s, si, b, y1, ao(y1), lu(b, y1), t, kind);
        push(s, si, a, y1, ao(y1), lu(a, y1), t, kind);
        // face toward the court
        idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    }
  });
  // the low boards (DADO)
  const plain = [(REGION.plain.x + REGION.plain.w / 2) / ATLAS, 1 - (REGION.plain.y + REGION.plain.h / 2) / ATLAS];
  SIDES.forEach((s, si) => {
    if (!s.long && s.n[1] < 0) return;
    const gap = tunnelGap(si);
    const strip = (a, b, y0, y1, out, k, rc, t) => {
      const base = pos.length / 3;
      for (const [al, y, u, v] of [[a, y0, 0, 0], [b, y0, 1, 0], [b, y1, 1, 1], [a, y1, 0, 1]]) {
        const z = P(s, al, 0, y).z;
        push(s, si, al, y, y < DADO.h ? k * (0.72 + 0.28 * (y / DADO.h)) : k, rc ? [rc[0] + u * (rc[2] - rc[0]), rc[1] + v * (rc[3] - rc[1])] : none, t * (s.long ? wallFade(z) : 1), 0);
        const i = pos.length - 3; // (proud of the fabric)
        pos[i] -= s.n[0] * out;
        pos[i + 2] -= s.n[1] * out;
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const cuts = [-s.H, ...(s.long ? WALL_FADE.cuts.map((z) => s.t[1] * z) : []), ...(gap ? [gap.a0, gap.a1] : []), s.H].sort((a, b) => a - b);
    for (let i = 0; i < cuts.length - 1; i++) {
      const [a, b] = [cuts[i], cuts[i + 1]];
      if (gap && (a + b) / 2 > gap.a0 && (a + b) / 2 < gap.a1) continue;
      strip(a, b, 0, DADO.h, 0.02, DADO.shade, null, 0);
      strip(a, b, DADO.h, DADO.h + DADO.edge, 0.02, 1, [plain[0], plain[1], plain[0], plain[1]], DADO.tint);
    }
    for (const n of dadoNames(si)) strip(n.a0, n.a1, n.y0, n.y1, 0.032, DADO.shade, uvRect(REGION[n.region], 2), DADO.tint);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('logoUv', new THREE.Float32BufferAttribute(luv, 2));
  geo.setAttribute('logoTint', new THREE.Float32BufferAttribute(tint, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  const fabric = windscreenTexture(quality);
  const mat = new THREE.MeshLambertMaterial({ map: fabric, vertexColors: true, color: 0x1b2d4f });
  const uniforms = { uAtlas: { value: atlas } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n#include <lights_pars_begin>\nattribute vec2 logoUv;\nattribute vec3 logoTint;\nvarying vec2 vLogoUv;\nvarying vec3 vLogoTint;\nvarying vec3 vWall;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vLogoUv = logoUv;
vLogoTint = logoTint;
// (perf pass 7) a wall is flat: one normal, one light
vWall = color * RECIPROCAL_PI;
#if NUM_DIR_LIGHTS > 0 && NUM_HEMI_LIGHTS > 0
vWall *= directionalLights[0].color * max(dot(transformedNormal, directionalLights[0].direction), 0.0) + getHemisphereLightIrradiance(hemisphereLights[0], transformedNormal);
#endif`);
    shader.fragmentShader = `
#include <common>
uniform vec3 diffuse;
uniform sampler2D map;
uniform sampler2D uAtlas;
varying vec2 vMapUv;
varying vec2 vLogoUv;
varying vec3 vLogoTint;
varying vec3 vWall;
void main() {
  // each 3.2 m panel its own dye lot: +-3 % (no texture, no repeat)
  vec3 color = diffuse * texture2D(map, vMapUv, ${WEAVE_BIAS.toFixed(1)}).rgb * (0.97 + 0.06 * fract(floor(vMapUv.x + 1e-3) * 0.7549));
  // (plain fabric, most of the wall, has tint 0 and no lettering: no second fetch. A quad's tint is
  // one value, so its pixels all go the same way and the fetch keeps its derivatives)
  if (vLogoTint.x != 0.0) {
    vec4 lg = texture2D(uAtlas, vLogoUv);
    // tint > 0: light lettering (white x tint); < 0: tone-on-tone
    vec3 ink = vLogoTint.x > 0.0 ? lg.rgb * vLogoTint : color * (1.0 - vLogoTint);
    color = mix(color, ink, lg.a);
  }
  gl_FragColor = vec4(color * vWall, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
  };
  mat.customProgramCacheKey = () => 'tennis-windscreen-v10';
  mat.userData.textures = [fabric, atlas];
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'windscreens';
  // the session's light on the walls (WALL_LIGHT), written into the vertices when it changes: no uniform,
  // no arithmetic per pixel of what is a third of the view when you turn your head
  const ao0 = Float32Array.from(col);
  const tint0 = Float32Array.from(tint);
  // (sky, ground: the hemisphere's colours; the lettering's ink is what it looks like, whatever they are:
  // clay's red bounce made it pink, golden hour's blue sky lavender)
  mesh.userData.setLight = (time, sky = null, ground = null) => {
    const L = WALL_LIGHT[time] || WALL_LIGHT.day;
    const amb = sky && ground ? [sky.r + ground.r, sky.g + ground.g, sky.b + ground.b] : [1, 1, 1];
    const lum = 0.2126 * amb[0] + 0.7152 * amb[1] + 0.0722 * amb[2];
    const C = geo.attributes.color.array;
    const T = geo.attributes.logoTint.array;
    // the event's colour held under the light: away from the light's own tint, toward the dye's, same luminance
    const base = [mat.color.r, mat.color.g, mat.color.b];
    const bl = 0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2];
    const hold = [0, 1, 2].map((c) => Math.pow(lum / Math.max(1e-3, amb[c]), L.pure) * Math.pow(base[c] / Math.max(1e-4, bl), 0.3 * L.pure + 0.1));
    const rich = L.warm && base[1] > base[2] ? [0, 1, 2].map((c) => Math.pow(base[c] / Math.max(1e-4, bl), 0.3)) : [1, 1, 1]; // (golden hour's red bounce greyed the greens; navy holds)
    const seen = (h) => 0.2126 * base[0] * amb[0] * h[0] + 0.7152 * base[1] * amb[1] * h[1] + 0.0722 * base[2] * amb[2] * h[2];
    const keep = seen([1, 1, 1]) / Math.max(1e-6, seen(hold));
    const navy = L.navy && base[2] > base[1] ? L.navy : null;
    const toned = navy ? seen([1, 1, 1]) / Math.max(1e-6, seen(navy)) : 1;
    const gl = ground ? Math.max(1e-3, 0.2126 * ground.r + 0.7152 * ground.g + 0.0722 * ground.b) : 1;
    const court = ground ? [ground.r / gl, ground.g / gl, ground.b / gl] : [1, 1, 1];
    const R = WALL_RISE;
    for (let i = 0; i < ao0.length; i += 3) {
      const side = lit[i];
      const f = lit[i + 2];
      const board = lit[i + 1] === 1;
      const gild = L.gild ? L.gild[side] : null;
      const y = pos[i + 1];
      const rise = side === 3 ? 1 : R.low + ((R.top - R.low) * y) / H;
      // (sixth audit: the far wall too, low and short, and only its colour, no lighter:
      // it is what a ball at the far end is seen against)
      const foot = side === 3 ? R.far * Math.exp(-y / R.farReach) : R.bounce * Math.exp(-y / R.reach) * f;
      for (let c = 0; c < 3; c++) {
        const ink = side === 1 && L.warm ? 1 : ((L.ink[c] * lum) / Math.max(1e-3, amb[c])) * (side === 1 && time === 'day' ? SUN_INK[c] : 1); // (golden hour's left wall faces the sun: warm already)
        let k = board ? L.board[side] * ink : (1 + (L.fabric[side] - 1) * f) * (side === 3 || (side === 1 && L.warm) ? hold[c] * keep : L.dye[c] * rich[c]) * (rise + foot * (side === 3 ? court[c] - R.farDim : court[c]));
        if (navy && !board) k *= navy[c] * toned;
        if (gild && !board) k *= 1 + (gild[c] - 1) * (side === 3 ? Math.max(0, Math.min(1, (y - 0.9) / (H - 1.65))) : 1);
        C[i + c] = ao0[i + c] * k;
        // (light lettering keeps its own light, whatever the fabric's: the lift is for the dark dye)
        T[i + c] = tint0[i + c] > 0 && !board ? (tint0[i + c] * L.letter[side] * ink) / k : tint0[i + c];
      }
    }
    geo.attributes.color.needsUpdate = true;
    geo.attributes.logoTint.needsUpdate = true;
  };
  mesh.userData.setLight('day');
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

// ------------------------------------------------------------------ stands

// Segment boundaries along a side for row i at offset d: aisles (wider where
// a vomitory cuts the row); the ends are mitred at the corners.
function segments(s, row) {
  const aisles = s.long ? STANDS.aislesLong : STANDS.aislesShort;
  const out = [];
  let lo = -Infinity;
  for (const a of aisles) {
    const vom = s.long && VOM.aisles.includes(a) && VOM.rows.includes(row);
    const half = vom ? VOM.half : STANDS.aisleHalf;
    out.push({ lo, hi: a - half, aisle: false });
    out.push({ lo: a - half, hi: a + half, aisle: true, vom, centre: a });
    lo = a + half;
  }
  out.push({ lo, hi: Infinity, aisle: false });
  return out;
}

// The sight-screen rows behind each baseline (layout.js inSightBlock):
// charcoal steps, dark seats, a dim stair nosing.
const SIGHT = { top: 0x30353c, aisle: 0x383d44, riser: 0x262a30, step: 0x2d3137, nosing: 0x5e5a44, seat: 0.42 };

// ambient occlusion factor for stand surfaces: darker under the roof
// (fourth audit: deeper at the back, under the stand above; the people there keep their light)
const standAO = (d) => 1 - 0.52 * underRoof(d);
// (ninth audit: and a step down where the roof's shade begins, sunlight.js ROOF_SHADE: the sky is gone there too)
const seatAO = (d) => (1 - 0.42 * underRoof(d)) * (1 - 0.2 * Math.max(0, Math.min(1, (d - ROOF_SHADE.d) / ROOF_SHADE.soft + 0.5)));
// and in the angle between a step and the riser behind it (baked in the vertices of both)
// (blind audit: stronger, 0.46 before: each row stands off the one behind it)
const NOOK = 0.27;
const shade = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

function addStands(b, seats, rng) {
  SIDES.forEach((s, si) => {
    const yaw = sideYaw(s);
    const rot = alongRot(s);
    for (let i = 0; i < STANDS.rows; i++) {
      const d0 = rowFront(i);
      const d1 = rowFront(i + 1);
      const y = rowFloor(i);
      const yPrev = i === 0 ? y - 0.45 : rowFloor(i - 1);
      const k0 = standAO(d0);
      const k1 = standAO(d1);
      const segs = segments(s, i);
      segs.forEach((g, gi) => {
        const a0 = clampAlong(s, g.lo, d0);
        const b0 = clampAlong(s, g.hi, d0);
        const a1 = clampAlong(s, g.lo, d1);
        const b1 = clampAlong(s, g.hi, d1);
        if (g.vom) return; // the vomitory pit is built separately
        // the sight-screen rows, and the stairs behind the far baseline all the way up
        const dark = !s.long && s.n[1] < 0 && (inSightBlock(s.long, i) || g.aisle);
        const top = dark ? (g.aisle ? SIGHT.aisle : SIGHT.top) : g.aisle ? COL.aisle : i % 2 ? COL.concrete : 0xa5a098;
        b.quad(P(s, a0, d0, y), P(s, b0, d0, y), P(s, b1, d1, y), P(s, a1, d1, y), shade(top, k0), shade(top, k1 * NOOK));
        const riserTop = shade(dark ? SIGHT.riser : g.aisle ? 0x9a958d : 0x8c8880, k0);
        const riserBot = shade(dark ? SIGHT.riser : COL.concreteDark, k0 * NOOK);
        if (s.long && i === VOM.back) {
          // leave the vomitory openings out of this riser
          let spans = [[a0, b0]];
          for (const va of VOM.aisles) spans = spans.flatMap(([u, w]) => [[u, Math.min(w, va - VOM.half)], [Math.max(u, va + VOM.half), w]]).filter(([u, w]) => w - u > 1e-3);
          for (const [u, w] of spans) b.quad(P(s, u, d0, yPrev), P(s, w, d0, yPrev), P(s, w, d0, y), P(s, u, d0, y), riserBot, riserTop);
        } else b.quad(P(s, a0, d0, yPrev), P(s, b0, d0, yPrev), P(s, b0, d0, y), P(s, a0, d0, y), riserBot, riserTop);
        if (g.aisle) {
          // half-height stair step in the aisle, with a contrasting nosing
          const dm = d0 + STANDS.rowDepth * 0.5;
          const ym = y + STANDS.riser * 0.5;
          const am = clampAlong(s, g.lo, dm);
          const bm = clampAlong(s, g.hi, dm);
          b.quad(P(s, am, dm, ym), P(s, bm, dm, ym), P(s, clampAlong(s, g.hi, d1), d1, ym), P(s, clampAlong(s, g.lo, d1), d1, ym), shade(dark ? SIGHT.aisle : COL.aisle, k1));
          b.quad(P(s, am, dm, y), P(s, bm, dm, y), P(s, bm, dm, ym), P(s, am, dm, ym), shade(dark ? SIGHT.step : 0x7d7973, k0));
          const nz = P(s, g.centre, d0 + 0.02, y + 0.005);
          b.box(nz.x, nz.y, nz.z, 2 * STANDS.aisleHalf, 0.012, 0.05, dark ? SIGHT.nosing : 0xd8c56a, { rotY: rot, skip: [0, 1, 3, 5] });
          return;
        }
        // seat run: cushion block + backrest, stopping short of the mitre
        const lim = s.H + d0 + 0.3;
        const lo = Math.max(g.lo, -lim);
        const hi = Math.min(g.hi, lim);
        if (hi - lo < 0.4) return;
        // (blind audit 11: on the Performance tier too, where the seats were slabs the length of a block)
        // (polish pass 2) whole seats only: what is left beside the aisle is the step, not a dark filler
        const full = Math.floor((hi - lo + 0.05) / STANDS.seatSpacing);
        const len = Math.min(hi - lo, full * STANDS.seatSpacing);
        const mid = lo + len / 2;
        const cs = P(s, mid, d0 + 0.6, y + 0.21);
        const sk = dark ? SIGHT.seat : 1;
        b.box(cs.x, cs.y, cs.z, len, 0.42, 0.4, shade(ACC.seat, k0 * sk), { rotY: rot, aoBottom: 0.4, aoHeight: y + 0.42, ...acc, sunPerVertex: true, skip: [3, 4, 5] });
        const cb = P(s, mid, d0 + 0.79, y + 0.62);
        b.box(cb.x, cb.y, cb.z, len, 0.42, 0.05, shade(ACC.seatBack, k1 * sk), { rotY: rot, ...acc, sunPerVertex: true, skip: [3, 4, 5] });
        // (polish pass 2) single seats, not a bench: the fronts of the backrests and the cushions
        // carry the atlas's strip of eight moulded seats (REGION.seats), one seat a place
        for (let q = 0; q < full; q += 8) {
          const n = Math.min(8, full - q);
          const u0 = lo + q * STANDS.seatSpacing;
          const u1 = Math.min(hi, u0 + n * STANDS.seatSpacing);
          const uvB = uvSub(REGION.seats, 0, 0, n / 8, 1);
          b.quad(P(s, u0, d0 + 0.765, y + 0.41), P(s, u1, d0 + 0.765, y + 0.41), P(s, u1, d0 + 0.765, y + 0.83), P(s, u0, d0 + 0.765, y + 0.83), shade(0xffffff, k1 * sk * 0.46), shade(0xffffff, k1 * sk * 1.06), { uvRect: uvB });
          b.quad(P(s, u0, d0 + 0.4, y), P(s, u1, d0 + 0.4, y), P(s, u1, d0 + 0.4, y + 0.42), P(s, u0, d0 + 0.4, y + 0.42), shade(0xffffff, k0 * sk * 0.35), shade(0xffffff, k0 * sk * 1.1), { uvRect: uvB });
        }
        // crowd seats along this run
        const section = si * 16 + gi;
        for (let a = lo + 0.3; a <= hi - 0.25; a += STANDS.seatSpacing) {
          const p = P(s, a + (rng() - 0.5) * 0.04, d0 + 0.4, y);
          const chest = P(s, a, d0 + 0.6, y + 1.0);
          const centre = 1 - Math.abs(a) / (s.H + d0); // 1 mid-stand, 0 corner
          seats.push({ x: p.x, y: p.y, z: p.z, yaw, row: i, centre, long: s.long, side: si, section, along: a, sun: standSun(chest.x, chest.y, chest.z), ao: seatAO(d0 + 0.5) * (!s.long && s.n[1] < 0 ? 0.6 : 1) });
        }
      });
    }
    addVomitories(b, s, si);
    addAisleRails(b, s);
    for (let k = 0; k < (s.long ? 6 : 3); k++) rng(); // (the roof is the surface's own, crowns.js; the seats after it stay who they were)
    addWall(b, s, si);
  });
}

// Stair tunnels into the long stands: a pit cut through rows 2-4 with a
// dark opening under row 5, parapets with rails, and a section sign.
let sectionNo = 0;
function addVomitories(b, s) {
  if (!s.long) return;
  const rot = alongRot(s);
  for (const a of VOM.aisles) {
    const h = VOM.half;
    const r0 = VOM.rows[0];
    const dA = rowFront(r0);
    const dB = rowFront(VOM.back);
    const yF = rowFloor(VOM.floorRow);
    const yTop = rowFloor(VOM.back);
    // floor
    b.quad(P(s, a - h, dA, yF), P(s, a + h, dA, yF), P(s, a + h, dB, yF), P(s, a - h, dB, yF), 0x77736c, 0x5d5a55);
    // dark opening in the back riser, framed
    b.quad(P(s, a - h + 0.2, dB, yF), P(s, a + h - 0.2, dB, yF), P(s, a + h - 0.2, dB, yTop), P(s, a - h + 0.2, dB, yTop), 0x4a4843, 0x1d1e20, { sun: 0.2 }); // (a passage with some light on its floor, not a black hole)
    b.quad(P(s, a - h, dB, yF), P(s, a - h + 0.2, dB, yF), P(s, a - h + 0.2, dB, yTop), P(s, a - h, dB, yTop), 0x6f6b65);
    b.quad(P(s, a + h - 0.2, dB, yF), P(s, a + h, dB, yF), P(s, a + h, dB, yTop), P(s, a + h - 0.2, dB, yTop), 0x6f6b65);
    // front face (riser of the first cut row down to the pit floor)
    b.quad(P(s, a - h, dA, yF), P(s, a + h, dA, yF), P(s, a + h, dA, rowFloor(r0)), P(s, a - h, dA, rowFloor(r0)), 0x6b6862, 0x7d7973);
    // parapet side walls (inner faces), stepped top approximated by a slope
    for (const sg of [-1, 1]) {
      const x = a + sg * (h - 0.015); // (clear of the end seats' sides, which end at the opening)
      const yt0 = rowFloor(r0) + 0.25;
      const yt1 = rowFloor(VOM.back - 1) + 0.25;
      const pts = [P(s, x, dA, yF), P(s, x, dB, yF), P(s, x, dB, yt1), P(s, x, dA, yt0)];
      if (sg < 0) b.quad(pts[0], pts[1], pts[2], pts[3], 0x76736c, 0x8f8b84);
      else b.quad(pts[1], pts[0], pts[3], pts[2], 0x76736c, 0x8f8b84);
      // parapet top + rail
      const t0 = P(s, x, dA, yt0);
      const t1 = P(s, x, dB, yt1);
      b.beam(t0.x, t0.y + 0.03, t0.z, t1.x, t1.y + 0.03, t1.z, 0.14, 0x9c978f, { skip: [] });
      b.beam(t0.x, t0.y + 0.9, t0.z, t1.x, t1.y + 0.9, t1.z, 0.04, COL.metal);
      for (const d of [dA + 0.05, (dA + dB) / 2, dB - 0.05]) {
        const yy = yt0 + ((d - dA) / (dB - dA)) * (yt1 - yt0);
        const p = P(s, x, d, yy);
        b.box(p.x, p.y + 0.45, p.z, 0.035, 0.9, 0.035, COL.metal, { skip: [2, 3] });
      }
    }
    // rail across the top of the opening (row 5 front edge)
    const l = P(s, a - h, dB - 0.05, yTop + 0.9);
    const r = P(s, a + h, dB - 0.05, yTop + 0.9);
    b.beam(l.x, l.y, l.z, r.x, r.y, r.z, 0.04, COL.metal);
    // section number on the rail
    const sn = sectionNo++ % 8;
    const c = P(s, a, dB - 0.08, yTop + 0.62);
    const ex = V3(s.t[0], 0, s.t[1]).multiplyScalar(0.45);
    const ey = V3(0, 0.16, 0);
    const dn = V3(-s.n[0], 0, -s.n[1]).multiplyScalar(0.001);
    const q0 = c.clone().sub(ex).sub(ey).add(dn);
    const q1 = c.clone().add(ex).sub(ey).add(dn);
    const q2 = c.clone().add(ex).add(ey).add(dn);
    const q3 = c.clone().sub(ex).add(ey).add(dn);
    const pc = P(s, a, dB - 0.06, yTop + 0.62);
    b.box(pc.x, pc.y, pc.z, 0.92, 0.34, 0.03, ACC.panel, { rotY: rot, ...acc, skip: [3] });
    b.quad(q0, q1, q2, q3, 0xffffff, null, { uvRect: uvSub(REGION.sections, sn / 8 + 0.02, 0.05, (sn + 1) / 8 - 0.02, 1) });
  }
}

// Handrails down the centre of every aisle (posts every other row).
function addAisleRails(b, s) {
  const aisles = s.long ? STANDS.aislesLong : STANDS.aislesShort;
  for (const a of aisles) {
    const vom = s.long && VOM.aisles.includes(a);
    const runs = vom ? [[0, VOM.rows[0] - 1], [VOM.back, STANDS.rows - 1]] : [[0, STANDS.rows - 1]];
    for (const [r0, r1] of runs) {
      if (r1 <= r0) continue;
      const p0 = P(s, a, rowFront(r0) + 0.2, rowFloor(r0) + 0.9);
      const p1 = P(s, a, rowFront(r1) + 0.6, rowFloor(r1) + 0.9 + STANDS.riser * 0.5);
      b.beam(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.04, COL.metal, { gloss: GLOSS.metal });
      for (let r = r0; r <= r1; r += 2) {
        const q = P(s, a, rowFront(r) + 0.3, rowFloor(r));
        b.box(q.x, q.y + 0.47, q.z, 0.035, 0.94, 0.035, COL.metal, { skip: [2, 3], gloss: GLOSS.metal });
      }
    }
  }
}

// Wind for the flags (unit, horizontal).
const WIND = new THREE.Vector3(0.94, 0, 0.34).normalize();

// Back wall, canopy, fascia (logotype every other bay), floodlights, a truss
// along the roof edge, ribs under the canopy, and flags on top.
// The back of the stand above the top row (polish pass 2; it was one near-black
// slab): a concrete parapet, then glazed hospitality levels, floor by floor up
// to the roof: a slab edge, a run of windows warm inside (a self-lit colour on
// the lamps' level: faint by day, glowing at night), mullions, a few people
// standing at the glass, a wall panel above the last floor. Behind the far
// baseline it is dim: a lob at the far end is seen against it.
function concourse(b, s, rng, { aB0, aB1, yB0, yB1, dB, farEnd, rot, named = false }) {
  const f = farEnd ? 0.4 : 1;
  const q = (a0, a1, d, y0, y1, c0, c1, o) => b.quad(P(s, a0, d, y0), P(s, a1, d, y0), P(s, a1, d, y1), P(s, a0, d, y1), c0, c1, o);
  const yP = STAND_TOP + 1.05;
  q(aB0, aB1, dB, STAND_TOP, yP, shade(0x7d7a74, f), shade(0x9a968e, f));
  const top = Math.min(yB0, yB1) + ROOF.thick;
  const floor = 2.75;
  let y = yP;
  const glow = { sun: 2.02 }; // (above 2: the lamps' level, timeOfDay.js venue.lamp)
  while (y + floor <= top + 0.2) {
    const slab = P(s, (aB0 + aB1) / 2, dB - 0.1, y + 0.16);
    b.box(slab.x, slab.y, slab.z, Math.abs(aB1 - aB0), 0.32, 0.3, shade(0xa8a49c, f), { rotY: rot, skip: [0, 1, 5] });
    const g0 = y + 0.32;
    const g1 = y + floor;
    // some rooms are lit more than others, a few dark (the lightest: a lob crosses them, seen from the far end)
    const lit = (0.4 + 0.45 * rng()) * (farEnd ? 0.16 : s.long ? 1 : 0.62);
    // (blind audit 11: "flat boxes": the room's back wall in shade under a lit ceiling, a lamp line along it)
    const gm = g1 - 0.62;
    q(aB0, aB1, dB, g0, gm, shade(farEnd ? 0x2c2f33 : 0x39424b, lit), shade(farEnd ? 0x47433d : 0x6f6c64, lit), glow);
    q(aB0, aB1, dB, gm, g1, shade(farEnd ? 0x504b44 : 0x9a948a, lit), shade(farEnd ? 0x35322e : 0x5f5c57, lit), glow);
    // (not behind the baselines: a ball 8 m up is seen against it from the other end)
    if (s.long) q(aB0 + 0.5, aB1 - 0.5, dB - 0.015, g1 - 0.4, g1 - 0.33, shade(0xfff0d2, 0.35 + lit), null, glow);
    const w = aB1 - aB0;
    const n = rng() < 0.6 ? 1 + Math.floor(rng() * 3) : 0;
    for (let i = 0; i < n; i++) {
      const a = aB0 + w * (0.1 + 0.8 * rng());
      const h = 1.62 + rng() * 0.22;
      const c = shade([0x1d2430, 0x4a4b50, 0x2a2320, 0x5a5650][Math.floor(rng() * 4)], f);
      // a figure at the glass: from the waist up, shoulders sloping to the neck, a head
      const D = dB - 0.03;
      b.quad(P(s, a - 0.16, D, g0 + 0.8), P(s, a + 0.16, D, g0 + 0.8), P(s, a + 0.21, D, g0 + h - 0.36), P(s, a - 0.21, D, g0 + h - 0.36), c, c);
      b.quad(P(s, a - 0.21, D, g0 + h - 0.36), P(s, a + 0.21, D, g0 + h - 0.36), P(s, a + 0.055, D, g0 + h - 0.24), P(s, a - 0.055, D, g0 + h - 0.24), c, c);
      const skin = shade([0x6b4d3a, 0x8a6a54, 0x3f2c22][i % 3], f);
      b.quad(P(s, a - 0.055, D, g0 + h - 0.26), P(s, a + 0.055, D, g0 + h - 0.26), P(s, a + 0.09, D, g0 + h - 0.13), P(s, a - 0.09, D, g0 + h - 0.13), skin, skin);
      b.quad(P(s, a - 0.09, D, g0 + h - 0.13), P(s, a + 0.09, D, g0 + h - 0.13), P(s, a + 0.05, D, g0 + h - 0.02), P(s, a - 0.05, D, g0 + h - 0.02), shade(0x3a2b22, f), shade(0x2a1f19, f));
    }
    for (let i = 0; i < 4; i++) q(aB0 + (w * i) / 4 - (i ? 0.03 : 0.11), aB0 + (w * i) / 4 + (i ? 0.03 : 0.11), dB - 0.06, g0, g1, shade(0x59616a, f), shade(0x6a727b, f));
    // a balustrade in front of them, in the surface's colour, with a pale rail
    q(aB0, aB1, dB - 0.09, g0, g0 + 0.92, shade(ACC.fascia, f * 1.2), shade(ACC.fascia, f * 1.8), acc);
    q(aB0, aB1, dB - 0.09, g0 + 0.92, g0 + 0.98, shade(0x9aa0a4, f), null);
    // the names along it, every other bay (and the shade under the next slab)
    if (!farEnd && named) {
      const lw = Math.min(w * 0.72, 0.52 * 6.4);
      const am = (aB0 + aB1) / 2;
      const kAt = (t) => shade(ACC.fascia, f * (1.2 + 0.6 * t));
      q(am - lw / 2, am + lw / 2, dB - 0.1, g0 + 0.46 - lw / 12.8, g0 + 0.46 + lw / 12.8, kAt(0.5 - lw / 11.8), kAt(0.5 + lw / 11.8), { uvRect: uvRect(REGION.word, 2) });
    }
    y += floor;
  }
  b.quad(P(s, aB0, dB, y), P(s, aB1, dB, y), P(s, aB1, dB, yB1 + ROOF.thick), P(s, aB0, dB, yB0 + ROOF.thick), shade(0x78818a, f), shade(0x565e67, f), { sun: BOUNCE.concourse });
}

function addRoof(b, s, si, rng) {
  const dB = ROOF.outer;
  const dC = ROOF.inner;
  const e = (d) => s.H + d;
  const rot = alongRot(s);
  const yAt = (along, d) => {
    const p = P(s, along, d, 0);
    return roofY(p.x, p.z);
  };
  // bays along the side at the fascia line
  const span = 2 * e(dC);
  const bays = Math.max(4, Math.round(span / 4.5));
  const word = uvRect(REGION.word, 2);
  for (let k = 0; k < bays; k++) {
    const f0 = -1 + (2 * k) / bays;
    const f1 = -1 + (2 * (k + 1)) / bays;
    const aB0 = f0 * e(dB);
    const aB1 = f1 * e(dB);
    const aC0 = f0 * e(dC);
    const aC1 = f1 * e(dC);
    const yB0 = yAt(aB0, dB);
    const yB1 = yAt(aB1, dB);
    const yC0 = yAt(aC0, dC);
    const yC1 = yAt(aC1, dC);
    // the back of the stand, above the top row (concourse)
    // (behind the far baseline it stays dark: a lob at the far end is seen against it from your baseline)
    const farEnd = !s.long && s.n[1] < 0;
    const cTop = farEnd ? 0x1c2126 : 0x3c434b;
    const cLow = farEnd ? 0x2c3238 : 0x7a8590;
    if (b.lod === 'low') {
      // the light venue (Performance): the one quad it had, in the concourse's tones (no extra triangles)
      b.quad(P(s, aB0, dB, STAND_TOP), P(s, aB1, dB, STAND_TOP), P(s, aB1, dB, yB1 + ROOF.thick), P(s, aB0, dB, yB0 + ROOF.thick), farEnd ? 0x1a2028 : 0x4a5058, farEnd ? COL.backWall : 0x343a42);
    } else {
      concourse(b, s, makeRng(701 + si * 40 + k), { aB0, aB1, yB0, yB1, dB, farEnd, rot, named: k % 2 === 0 && k > 0 && k < bays - 1 }); // (the corner bays' shade would show the name's own quad)
    }
    // canopy underside (faces down): darker toward the back. Under a
    // bright sun a real roof's underside is lit by the court and the stands
    // below it and reads mid-grey, not black: a bounce term (aSun > 1 is
    // emission in the venue material) stands in for that light.
    // (blind audit 11: "the flat grey roof": the court's light comes in from the front, the deck darkens toward the
    // back wall and, in cells, toward the rib and the purlins that shade it)
    if (b.lod === 'low') b.quad(P(s, aC0, dC, yC0), P(s, aB0, dB, yB0 + 0.25), P(s, aB1, dB, yB1 + 0.25), P(s, aC1, dC, yC1), COL.canopy, COL.canopyBack, { sun: BOUNCE.canopy });
    else {
      const T = [0, 0.3, 0.62, 1];
      const K0 = farEnd ? [1, 0.92, 0.72, 0.5] : [1.32, 1.06, 0.74, 0.46];
      const at = (u, t) => {
        const d = dC + (dB - dC) * t;
        const a = (f0 + (f1 - f0) * u) * e(d);
        return P(s, a, d, (yC0 + (yC1 - yC0) * u) * (1 - t) + (yB0 + (yB1 - yB0) * u + 0.25) * t);
      };
      const deck = new THREE.Color(COL.canopy);
      const cell = (u0, u1, k0, k1) => {
        for (let q = 0; q < 3; q++) {
          // (its corners on the rib's side darker: turned so that side is the quad's top or bottom)
          b.quad(at(u0, T[q]), at(u0, T[q + 1]), at(u1, T[q + 1]), at(u1, T[q]), deck.clone().multiplyScalar(k0 * ((K0[q] + K0[q + 1]) / 2)), deck.clone().multiplyScalar(k1 * ((K0[q] + K0[q + 1]) / 2)), { sun: BOUNCE.canopy });
        }
      };
      cell(0, 0.5, 1.1, 0.74);
      cell(0.5, 1, 0.74, 1.1);
    }
    // purlins across the ribs: the roof's structure, in bounce light too
    for (const t of [0.3, 0.62]) {
      const d = dC + (dB - dC) * t;
      const y0 = yAt(f0 * e(d), d) + 0.25 * t - 0.1;
      const y1 = yAt(f1 * e(d), d) + 0.25 * t - 0.1;
      const p0 = P(s, f0 * e(d), d, y0);
      const p1 = P(s, f1 * e(d), d, y1);
      b.beam(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.12, COL.purlin, { sun: BOUNCE.structure });
    }
    // fascia: alternate logotype / plain accent bays
    const logo = k % 2 === 1;
    const fA = P(s, aC0, dC, yC0);
    const fB = P(s, aC1, dC, yC1);
    const fC = P(s, aC1, dC, yC1 + ROOF.fascia);
    const fD = P(s, aC0, dC, yC0 + ROOF.fascia);
    // (polish pass 2) every other logo bay a partner's board, each side starting at a different one
    const j = (k - 1) / 2;
    const sponsor = logo && j % 2 === 1 ? sponsorRegion(si * 2 + (j - 1) / 2) : null;
    const bayUv = sponsor ? uvRect(sponsor, 2) : word;
    const aspect = sponsor ? regionAspect(sponsor) : 6.4;
    if (logo) {
      // logotype centred in the bay at its natural aspect
      const bw = Math.hypot(fB.x - fA.x, fB.z - fA.z);
      const lw = Math.min(bw * 0.9, ROOF.fascia * 0.82 * aspect);
      const m0 = (bw - lw) / 2 / bw;
      const m1 = 1 - m0;
      const lerp = (p, q, t) => p.clone().lerp(q, t);
      b.quad(fA, lerp(fA, fB, m0), lerp(fD, fC, m0), fD, ACC.fascia, null, acc);
      b.quad(lerp(fA, fB, m1), fB, fC, lerp(fD, fC, m1), ACC.fascia, null, acc);
      const lh = Math.min(ROOF.fascia * 0.82, lw / aspect);
      const y0 = (ROOF.fascia - lh) / 2 / ROOF.fascia;
      const y1 = 1 - y0;
      b.quad(lerp(lerp(fA, fB, m0), lerp(fD, fC, m0), y0), lerp(lerp(fA, fB, m1), lerp(fD, fC, m1), y0), lerp(lerp(fA, fB, m1), lerp(fD, fC, m1), y1), lerp(lerp(fA, fB, m0), lerp(fD, fC, m0), y1), sponsor ? 0xffffff : ACC.fascia, null, { uvRect: bayUv });
      b.quad(lerp(fA, fB, m0), lerp(fA, fB, m1), lerp(lerp(fA, fB, m1), lerp(fD, fC, m1), y0), lerp(lerp(fA, fB, m0), lerp(fD, fC, m0), y0), ACC.fascia, null, acc);
      b.quad(lerp(lerp(fA, fB, m0), lerp(fD, fC, m0), y1), lerp(lerp(fA, fB, m1), lerp(fD, fC, m1), y1), lerp(fC, fD, 1 - m1), lerp(fC, fD, 1 - m0), ACC.fascia, null, acc);
    } else {
      b.quad(fA, fB, fC, fD, ACC.fascia, null, acc);
    }
    // white trim line along the fascia foot
    b.quad(P(s, aC0, dC - 0.012, yC0 - 0.06), P(s, aC1, dC - 0.012, yC1 - 0.06), P(s, aC1, dC - 0.012, yC1 + 0.01), P(s, aC0, dC - 0.012, yC0 + 0.01), 0xe8e8e2);
    // fascia top / roof top (seen from high cameras)
    b.quad(fD, fC, P(s, aB1, dB, yB1 + ROOF.thick), P(s, aB0, dB, yB0 + ROOF.thick), 0x5a6068);
    // rib under the canopy from the back wall to the fascia
    const am = (aC0 + aC1) / 2;
    if (Math.abs(am) < s.H + 1) {
      const r0 = P(s, am, dB - 0.05, STAND_TOP + 1.2);
      const r1 = P(s, am, dC + 0.25, yAt(am, dC) - 0.02);
      b.beam(r0.x, r0.y, r0.z, r1.x, r1.y, r1.z, 0.14, COL.purlin, { sun: BOUNCE.structure });
    }
  }
  addLamps(b, s);
  // truss along the roof edge: bottom chord on the fascia top, top chord
  // behind and above it, zigzag diagonals; visible against the sky
  const trussH = 1.25;
  const nT = Math.round(span / 1.7);
  const topAt = (a) => yAt(a, dC) + ROOF.fascia;
  let prev = null;
  for (let k = 0; k <= nT; k++) {
    const a = -e(dC) + (k / nT) * span;
    const aT = (a / e(dC)) * e(dC + 0.5);
    const bot = P(s, a, dC + 0.05, topAt(a) + 0.03);
    const top = P(s, aT, dC + 0.5, topAt(a) + trussH);
    if (prev) {
      b.beam(prev.bot.x, prev.bot.y, prev.bot.z, bot.x, bot.y, bot.z, 0.07, COL.steel);
      b.beam(prev.top.x, prev.top.y, prev.top.z, top.x, top.y, top.z, 0.08, COL.steel);
      const [p0, p1] = k % 2 ? [prev.bot, top] : [prev.top, bot];
      b.beam(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.045, COL.steel);
    }
    if (k % 2 === 0) b.beam(bot.x, bot.y, bot.z, top.x, top.y, top.z, 0.045, COL.steel);
    prev = { bot, top };
  }
  // flags on the truss
  const nf = s.long ? 6 : 3;
  const flagRegions = [REGION.flag0, REGION.flag1, REGION.flag2];
  for (let k = 0; k < nf; k++) {
    const a = -e(dC) * 0.82 + ((k + 0.5) / nf) * 2 * e(dC) * 0.82;
    const aT = (a / e(dC)) * e(dC + 0.5);
    const base = P(s, aT, dC + 0.5, topAt(a) + trussH);
    addFlag(b, base, flagRegions[(k + si) % 3], rng() * 6.283);
  }
}

// Floodlight housings along the fascia foot (or the rail in its place, crowns.js), their lenses lit (the match
// lights are on for the late-afternoon session): a dark housing and a self-lit panel on its underside,
// angled toward the court.
function addLamps(b, s) {
  const dC = ROOF.inner;
  const rot = alongRot(s);
  const nl = Math.floor((2 * s.H) / 4.2);
  for (let k = 0; k <= nl; k++) {
    const a = -s.H + (k / nl) * 2 * s.H;
    const e = P(s, a, dC, 0);
    const y = roofY(e.x, e.z) - 0.12;
    const p = P(s, a, dC - 0.12, y);
    b.box(p.x, p.y, p.z, 0.7, 0.22, 0.18, COL.lampHousing, { rotY: rot, skip: [3] });
    const hw = 0.3;
    const lo = y - 0.115;
    b.quad(P(s, a - hw, dC - 0.04, lo + 0.02), P(s, a + hw, dC - 0.04, lo + 0.02), P(s, a + hw, dC - 0.22, lo), P(s, a - hw, dC - 0.22, lo), COL.lamp, null, { sun: BOUNCE.lamp });
  }
}

// Someone standing at the back of the stand: from the waist up, shoulders sloping to the neck, a head (12 triangles).
function onlooker(b, s, a, D, floor, rng, f = 1) {
  const h = 1.62 + rng() * 0.22;
  const pick = (l) => l[Math.floor(rng() * l.length)];
  const c = shade(pick([0x2b3a52, 0x8a3f38, 0xd8d2c4, 0x3e5a48, 0x6a6f78, 0xb8a27a]), f);
  const skin = shade(pick([0xd9a27a, 0xa86e4a, 0x6b3f26, 0xe6b48f]), f);
  const at = (da, y) => P(s, a + da, D, floor + y);
  const o = { sun: f < 1 ? 0.5 : 1 };
  b.quad(at(-0.16, 0.8), at(0.16, 0.8), at(0.21, h - 0.36), at(-0.21, h - 0.36), c, c, o);
  b.quad(at(-0.21, h - 0.36), at(0.21, h - 0.36), at(0.055, h - 0.24), at(-0.055, h - 0.24), c, c, o);
  b.quad(at(-0.055, h - 0.26), at(0.055, h - 0.26), at(0.09, h - 0.13), at(-0.09, h - 0.13), skin, skin, o);
  b.quad(at(-0.09, h - 0.13), at(0.09, h - 0.13), at(0.05, h - 0.01), at(-0.05, h - 0.01), shade(0x3a2b22, f), shade(0x2a1f19, f), o);
}

function addFlag(b, base, region, phase) {
  if (typeof region === 'number') region = [REGION.flag0, REGION.flag1, REGION.flag2][region % 3];
  const poleH = 2.1;
  b.beam(base.x, base.y, base.z, base.x, base.y + poleH + 0.05, base.z, 0.045, 0xd8d8d4, { sun: 1 });
  const fw = 1.25;
  const fh = 0.8;
  const top = base.y + poleH;
  const cols = 4;
  const r = uvRect(region, 2);
  const nrm = new THREE.Vector3().crossVectors(WIND, new THREE.Vector3(0, 1, 0)).normalize();
  const mv = (u) => {
    const amp = 0.16 * Math.pow(u, 1.1);
    return [nrm.x * amp, nrm.z * amp, phase - u * 3.4, 4.6];
  };
  for (let c = 0; c < cols; c++) {
    const u0 = c / cols;
    const u1 = (c + 1) / cols;
    const at = (u, dy) => new THREE.Vector3(base.x + WIND.x * fw * u, top - dy - u * 0.05, base.z + WIND.z * fw * u);
    const a = at(u0, fh);
    const bb = at(u1, fh);
    const cc = at(u1, 0);
    const d = at(u0, 0);
    const ru = [r[0] + (r[2] - r[0]) * u0, r[1], r[0] + (r[2] - r[0]) * u1, r[3]];
    const m = (i) => mv(i === 0 || i === 3 ? u0 : u1);
    b.quad(a, bb, cc, d, 0xffffff, null, { uvRect: ru, move: m, sun: 1 });
    // back face (mirrored print reads reversed, as on a real flag)
    b.quad(bb, a, d, cc, 0xffffff, null, { uvRect: [ru[2], ru[1], ru[0], ru[3]], move: (i) => mv(i === 0 || i === 3 ? u1 : u0), sun: 1 });
  }
}

const CAP_LIT = 0xb3aca0; // the far wall's cap: a pale rail, the low sun's edge along the darkest thing you look at
// Windscreen wall back face and cap (the textured face is separate), with
// the tunnel gap, and planters on the long sides' parapet.
function addWall(b, s, si) {
  const rot = alongRot(s);
  const gap = tunnelGap(si);
  const spans = gap ? [[-s.H - WALL.thickness, gap.a0], [gap.a1, s.H + WALL.thickness]] : [[-s.H - WALL.thickness, s.H + WALL.thickness]];
  for (const [a0, a1] of spans) {
    const c = P(s, (a0 + a1) / 2, WALL.thickness / 2, WALL.height + 0.025);
    // (closed underneath, as the planters: from the court you look up at them)
    b.box(c.x, c.y, c.z, a1 - a0, 0.05, WALL.thickness + 0.02, si === 3 ? CAP_LIT : COL.cap, { rotY: rot, skip: b.lod === 'low' ? [3] : [] });
    b.quad(P(s, a1, WALL.thickness, 0), P(s, a0, WALL.thickness, 0), P(s, a0, WALL.thickness, WALL.height), P(s, a1, WALL.thickness, WALL.height), 0x23282e);
  }
  if (gap) {
    // lintel back face and cap over the opening
    const c = P(s, TUNNEL_ALONG, WALL.thickness / 2, WALL.height + 0.025);
    b.box(c.x, c.y, c.z, gap.a1 - gap.a0, 0.05, WALL.thickness + 0.02, COL.cap, { rotY: rot, skip: [3] });
    b.quad(P(s, gap.a1, WALL.thickness, gap.y), P(s, gap.a0, WALL.thickness, gap.y), P(s, gap.a0, WALL.thickness, WALL.height), P(s, gap.a1, WALL.thickness, WALL.height), 0x23282e);
    const lb = P(s, TUNNEL_ALONG, WALL.thickness / 2, gap.y - 0.01);
    b.box(lb.x, lb.y, lb.z, gap.a1 - gap.a0, 0.02, WALL.thickness, 0x2a2d31, { rotY: rot });
  }
  if (!s.long) return;
  // planters along the parapet between the aisles
  const flowers = REGION.flowers;
  const fol = REGION.foliage;
  const aisles = STANDS.aislesLong;
  const edges = [-s.H + 0.4, ...aisles.flatMap((a) => [a - 0.75, a + 0.75]), s.H - 0.4];
  for (let i = 0; i < edges.length; i += 2) {
    const lo = edges[i];
    const hi = edges[i + 1];
    if (hi - lo < 1) continue;
    const yb = WALL.height + 0.05;
    // (polish pass 2: a low trough, 10 cm, not a 30 cm hedge: from the court it cut the front row to
    // domes floating over it; its greenery trails over the wall's cap instead)
    const c = P(s, (lo + hi) / 2, 0.12, yb + 0.03);
    b.box(c.x, c.y, c.z, hi - lo, 0.06, 0.44, ACC.planter, { rotY: rot, ...acc, skip: b.lod === 'low' ? [3] : [] });
    // flower beds on top, front foliage spilling over the lip: 2 m tiles
    const n = Math.max(1, Math.round((hi - lo) / 2));
    for (let k = 0; k < n; k++) {
      const a0 = lo + 0.03 + ((hi - lo - 0.06) * k) / n;
      const a1 = lo + 0.03 + ((hi - lo - 0.06) * (k + 1)) / n;
      const yt = yb + 0.1;
      b.quad(P(s, a0, -0.112, yt), P(s, a1, -0.112, yt), P(s, a1, 0.32, yt), P(s, a0, 0.32, yt), 0xffffff, null, { uvRect: uvRect(flowers, 3) });
      b.quad(P(s, a0, -0.112, yb - 0.1), P(s, a1, -0.112, yb - 0.1), P(s, a1, -0.112, yt), P(s, a0, -0.112, yt), 0xffffff, null, { uvRect: uvRect(fol, 3) });
    }
  }
}

// ----------------------------------------------------------- court furniture

// The umpire chair, benches and line chairs are in furniture.js.

// Scoreboard tower: housing, a logotype header and the clock / serve-speed
// readout on top. Built in the anchor's frame (+z faces the near baseline).
function addScoreboardMount(b, anchor) {
  const { width, height } = SCOREBOARD;
  const m = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const part = (lx, ly, lz, sx, sy, sz, color, o = {}) => {
    local.compose(V3(lx, ly, lz), new THREE.Quaternion(), V3(sx, sy, sz));
    m.multiplyMatrices(anchor.matrix, local);
    b.addGeometry(unitBox(o.skip || []), m, color, o);
  };
  const face = (cx, cy, z, w, h, rect) => {
    const pts = [V3(cx - w / 2, cy - h / 2, z), V3(cx + w / 2, cy - h / 2, z), V3(cx + w / 2, cy + h / 2, z), V3(cx - w / 2, cy + h / 2, z)].map((p) => p.applyMatrix4(anchor.matrix));
    b.quad(pts[0], pts[1], pts[2], pts[3], 0xffffff, null, { uvRect: rect });
  };
  part(0, 0, -0.08, width + 0.24, height + 0.24, 0.12, ACC.housing, acc); // housing
  // header with the logotype
  const hy = height / 2 + 0.12 + 0.3;
  part(0, hy, -0.09, width + 0.24, 0.6, 0.14, ACC.housing, acc);
  face(0, hy, -0.008, 0.48 * 6.4, 0.48, uvRect(REGION.word, 2));
  // the partner's panel (branding.js REGION.clock)
  const cy = hy + 0.3 + 0.06 + 0.47;
  part(0, cy, -0.1, 2.36, 0.98, 0.16, 0x1b1e23);
  face(0, cy, -0.008, 2.2, 0.894, uvRect(REGION.clock, 2));
  part(0, height / 2 + 0.11, -0.02, width + 0.24, 0.035, 0.04, 0x3b4148); // trim
  part(0, cy + 0.5, -0.1, 2.4, 0.03, 0.2, 0x3b4148);
  // two legs down to the wall cap
  const legH = SCOREBOARD.y - height / 2 - 0.12 - WALL.height;
  for (const lx of [-width / 3, width / 3]) part(lx, -height / 2 - 0.12 - legH / 2, -0.1, 0.1, legH, 0.1, 0x2a2f35, { skip: [2, 3] });
}

// Side scoreboard mount: a housing behind the face and two brackets back to
// the side wall. Built in the anchor's frame (+z faces the near baseline).
function addSideBoardMount(b, anchor) {
  const { width, height } = SIDE_BOARD;
  const m = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const part = (lx, ly, lz, sx, sy, sz, color, o = {}) => {
    local.compose(V3(lx, ly, lz), new THREE.Quaternion(), V3(sx, sy, sz));
    m.multiplyMatrices(anchor.matrix, local);
    b.addGeometry(unitBox(o.skip || []), m, color, o);
  };
  part(0, 0, -0.07, width + 0.14, height + 0.14, 0.1, ACC.housing, acc);
  part(0, -height / 2 - 0.06, -0.04, width + 0.14, 0.03, 0.05, 0x3b4148);
  for (const lx of [-width / 3, width / 3]) {
    for (const ly of [height * 0.3, -height * 0.3]) {
      const p0 = V3(lx, ly, -0.12).applyMatrix4(anchor.matrix);
      b.beam(p0.x, p0.y, p0.z, WALL.x + 0.05, p0.y + 0.15, p0.z, 0.06, 0x2a2f35, { skip: [] });
    }
  }
}

// Speed display mount: a dark LED housing with an accent frame and the
// logotype on a header strip, on a post with a base plate. Built in the
// anchor's frame (+z faces the near baseline); the presenter's LED face
// (its own canvas texture, one draw) sits on the anchor at z = 0.
function addSpeedBoardMount(b, anchor) {
  const { width, height } = SPEED_BOARD;
  const m = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const part = (lx, ly, lz, sx, sy, sz, color, o = {}) => {
    local.compose(V3(lx, ly, lz), new THREE.Quaternion(), V3(sx, sy, sz));
    m.multiplyMatrices(anchor.matrix, local);
    b.addGeometry(unitBox(o.skip || []), m, color, o);
  };
  const face = (cx, cy, z, w, h, rect) => {
    const pts = [V3(cx - w / 2, cy - h / 2, z), V3(cx + w / 2, cy - h / 2, z), V3(cx + w / 2, cy + h / 2, z), V3(cx - w / 2, cy + h / 2, z)].map((p) => p.applyMatrix4(anchor.matrix));
    b.quad(pts[0], pts[1], pts[2], pts[3], 0xffffff, null, { uvRect: rect });
  };
  part(0, 0, -0.07, width + 0.1, height + 0.1, 0.12, 0x1b1e23); // LED housing
  part(0, 0, -0.075, width + 0.16, height + 0.16, 0.1, ACC.housing, acc); // accent frame
  // header strip with the logotype
  const hy = height / 2 + 0.08 + 0.075;
  part(0, hy, -0.07, width + 0.16, 0.15, 0.1, ACC.housing, acc);
  face(0, hy, -0.018, 0.13 * 6.4, 0.13, uvRect(REGION.word, 2));
  // post and base plate
  const postH = SPEED_BOARD.y - height / 2 - 0.08;
  part(0, -height / 2 - 0.08 - postH / 2, -0.07, 0.09, postH, 0.09, 0x2a2f35, { skip: [2, 3] });
  part(0, -SPEED_BOARD.y + 0.015, -0.07, 0.5, 0.03, 0.36, 0x2a2f35, { aoBottom: 0.2, aoHeight: 0.1 });
}

// Players' tunnel through the left wall: lit corridor, accent frame, header.
function addTunnel(b) {
  const s = SIDES[1];
  const a = TUNNEL_ALONG;
  const hw = TUNNEL.width / 2;
  const h = TUNNEL.height;
  const D = TUNNEL.depth;
  const rot = alongRot(s);
  const sun = { sun: 0 };
  // floor, side walls, ceiling, back wall: dark, and darker toward the back, so it reads as an opening (third
  // audit: evenly grey walls were a flat slab from your end, and the floor faced down, so the
  // sky's glow showed through it, bright yellow at golden hour). The colours are what is left after that lift.
  const near = 0x353b43;
  const deep = 0x12151a;
  b.quad(P(s, a - hw, 0, 0.002), P(s, a + hw, 0, 0.002), P(s, a + hw, D, 0.002), P(s, a - hw, D, 0.002), 0x14171a, 0x08090b, sun);
  b.quad(P(s, a - hw, 0, h), P(s, a - hw, 0, 0), P(s, a - hw, D, 0), P(s, a - hw, D, h), near, deep, sun);
  b.quad(P(s, a + hw, 0, 0), P(s, a + hw, 0, h), P(s, a + hw, D, h), P(s, a + hw, D, 0), near, deep, sun);
  b.quad(P(s, a + hw, 0, h), P(s, a - hw, 0, h), P(s, a - hw, D, h), P(s, a + hw, D, h), 0x2a2e34, deep, sun);
  b.quad(P(s, a + hw, D, 0), P(s, a - hw, D, 0), P(s, a - hw, D, h), P(s, a + hw, D, h), 0x0c0e11, deep, sun);
  // a lit doorway at the end and a strip light
  b.quad(P(s, a + 0.45, D - 0.01, 0), P(s, a - 0.45, D - 0.01, 0), P(s, a - 0.45, D - 0.01, 2.05), P(s, a + 0.45, D - 0.01, 2.05), 0xd9dde2, 0xeef1f4, { sun: 1 });
  const lt = P(s, a, D * 0.5, h - 0.02);
  b.box(lt.x, lt.y, lt.z, 0.12, 0.02, D * 0.8, 0xf4f6f8, { rotY: rot, sun: 1 });
  // accent frame around the opening (court face) and the header sign
  const fz = -0.03;
  const fr = (al, y, w, hh) => {
    const p = P(s, al, fz, y);
    b.box(p.x, p.y, p.z, w, hh, 0.06, ACC.panel, { rotY: rot, ...acc });
  };
  fr(a - hw - 0.06, h / 2, 0.12, h + 0.06);
  fr(a + hw + 0.06, h / 2, 0.12, h + 0.06);
  const hc = P(s, a, -0.05, h + 0.36);
  b.box(hc.x, hc.y, hc.z, TUNNEL.width + 0.36, 0.62, 0.08, ACC.panel, { rotY: rot, ...acc });
  // PLAYERS lettering on the header (face toward the court = -n)
  const ex = V3(s.t[0], 0, s.t[1]);
  const c = P(s, a, -0.1, h + 0.36);
  const w = 1.15;
  const hh = w / 4;
  const q = (u, v) => c.clone().addScaledVector(ex, u).add(V3(0, v, 0));
  b.quad(q(-w, -hh), q(w, -hh), q(w, hh), q(-w, hh), 0xffffff, null, { uvRect: uvRect(REGION.players, 2) });
}

// The main TV platform on the near stand, two cameras with operators.
// (blind audit 11: the right-hand curtain was one long plain cloth) What a real one has in it, level with
// your half: a hatch where the photographers shoot through, its flap rolled up over two long lenses, and a
// service door with its lamp. In side-local metres along the right wall (world z).
export const HATCH = Object.freeze({ z: 8.35, w: 2.3, y0: 0.95, y1: 1.72 });
export const SERVICE_DOOR = Object.freeze({ z: 2.7, w: 1.02, h: 2.14 });
function addWallOpenings(b) {
  const s = SIDES[0];
  const q = (a0, a1, d, y0, y1, c0, c1 = null, o = {}) => b.quad(P(s, a0, -d, y0), P(s, a1, -d, y0), P(s, a1, -d, y1), P(s, a0, -d, y1), c0, c1, o);
  const bar = (a0, y0, a1, y1, d, t, c, o) => {
    const p = P(s, a0, -d, y0);
    const r = P(s, a1, -d, y1);
    b.beam(p.x, p.y, p.z, r.x, r.y, r.z, t, c, o);
  };
  {
    const { z, w, y0, y1 } = HATCH;
    const [a0, a1] = [z - w / 2, z + w / 2];
    // (graphics audit: the people in it were cut out of card) the pit is dark: two lenses out of it on the sill
    q(a0, a1, 0.036, y0, y1, 0x0b0d10, 0x020304, { sun: 0.15 });
    for (const [u, aim, white] of [[-0.52, -0.3, true], [0.46, -0.12, false]]) {
      const c = z + u;
      const lens = (d0, d1, rad, col, o) => {
        const p = P(s, c + aim * d0, -d0, y0 + 0.13 - 0.03 * d0);
        const r = P(s, c + aim * d1, -d1, y0 + 0.13 - 0.03 * d1);
        b.tube(p.x, p.y, p.z, r.x, r.y, r.z, rad, col, o);
      };
      lens(0.03, 0.2, 0.056, white ? 0xb9b7ae : 0x24262a, { sun: 0.4, gloss: GLOSS.coated });
      lens(0.2, 0.225, 0.059, 0x16181b, { sun: 0.4 });
      lens(0.225, 0.34, 0.06, white ? 0xc9c7be : 0x2a2c31, { sun: 0.7, gloss: GLOSS.coated });
      lens(0.34, 0.46, 0.072, 0x111316, { sun: 0.6, caps: true });
      lens(0.4605, 0.4615, 0.058, 0x1d3044, { sun: 0.6, gloss: GLOSS.metal, caps: true });
    }
    // the frame and the sill, the flap rolled up and tied
    for (const a of [a0, a1]) bar(a, y0 - 0.03, a, y1 + 0.03, 0.05, 0.05, 0x3a4048);
    bar(a0 - 0.03, y0 - 0.02, a1 + 0.03, y0 - 0.02, 0.07, 0.07, 0x555c64);
    const p = P(s, a0 - 0.06, -0.1, y1 + 0.05);
    const r = P(s, a1 + 0.06, -0.1, y1 + 0.05);
    b.tube(p.x, p.y, p.z, r.x, r.y, r.z, 0.075, shade(ACC.panel, 0.75), acc);
    for (const u of [-0.7, 0, 0.7]) bar(z + u, y1 - 0.06, z + u, y1 + 0.14, 0.185, 0.03, 0xc9c7bd);
  }
  {
    const { z, w, h } = SERVICE_DOOR;
    const [a0, a1] = [z - w / 2, z + w / 2];
    q(a0 - 0.08, a1 + 0.08, 0.036, 0, h + 0.08, 0x59616a, 0x8b939b, { sun: 0.4 });
    q(a0, a1, 0.04, 0.02, h, shade(ACC.panel, 0.5), shade(ACC.panel, 0.95), acc);
    q(a0 + 0.02, a0 + 0.05, 0.043, 0.02, h, 0x0c0e11);
    q(z - 0.2, z + 0.2, 0.044, 1.3, 1.78, 0x10161c, 0x2f3a44, { sun: 0.4 });
    bar(a0 + 0.12, 1.02, a1 - 0.1, 1.02, 0.08, 0.045, 0xb9bec2, { gloss: GLOSS.metal });
    q(a0 + 0.06, a1 - 0.06, 0.044, 0.05, 0.3, 0x4a5057, 0x6c737a, { sun: 0.4 });
    q(z - 0.2, z + 0.2, 0.06, h + 0.13, h + 0.29, 0x2f9c63, 0x46b87a, { sun: 1.7 });
  }
}

function addCameraPlatform(b, casters) {
  const s = SIDES[2];
  const C = CAMERA_PLATFORM;
  const rot = alongRot(s);
  // along = -x on the near side
  const a0 = -C.x1;
  const a1 = -C.x0;
  const am = (a0 + a1) / 2;
  const dm = (C.d0 + C.d1) / 2;
  const deck = P(s, am, dm, C.deck - 0.1);
  b.box(deck.x, deck.y, deck.z, a1 - a0, 0.2, C.d1 - C.d0, 0xb0b6bd, { rotY: rot });
  // posts down to the stand
  for (const al of [a0 + 0.15, a1 - 0.15]) {
    for (const d of [C.d0 + 0.15, C.d1 - 0.15]) {
      const y0 = rowFloor(rowAt(d));
      const p = P(s, al, d, (y0 + C.deck - 0.2) / 2);
      b.box(p.x, p.y, p.z, 0.12, C.deck - 0.2 - y0, 0.12, 0x7a828b, { skip: [2, 3] });
    }
  }
  // front rail with the banner (kept low: the game camera looks over it)
  const railH = 0.72;
  const fb = P(s, am, C.d0 + 0.03, C.deck + railH / 2 - 0.05);
  b.box(fb.x, fb.y, fb.z, a1 - a0, railH - 0.1, 0.04, ACC.panel, { rotY: rot, ...acc });
  const ex = V3(s.t[0], 0, s.t[1]);
  const lw = 3.2;
  const lh = lw / (REGION.camera.w / REGION.camera.h);
  const c = P(s, am, C.d0 - 0.006, C.deck + railH / 2 - 0.05);
  const q = (u, v) => c.clone().addScaledVector(ex, u).add(V3(0, v, 0));
  b.quad(q(-lw / 2, -lh / 2), q(lw / 2, -lh / 2), q(lw / 2, lh / 2), q(-lw / 2, lh / 2), 0xffffff, null, { uvRect: uvRect(REGION.camera, 2) });
  const rl = P(s, a0, C.d0 + 0.03, C.deck + railH);
  const rr = P(s, a1, C.d0 + 0.03, C.deck + railH);
  b.beam(rl.x, rl.y, rl.z, rr.x, rr.y, rr.z, 0.045, COL.metal);
  for (const al of [a0, a1]) {
    const p0 = P(s, al, C.d0 + 0.03, C.deck + railH);
    const p1 = P(s, al, C.d1, C.deck + 1.0);
    b.beam(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.04, COL.metal);
  }
  // cameras + operators, either side of the game camera's lens position
  for (const x of [-2.05, 2.05]) {
    const z = WALL.z + 5.45;
    addTvCamera(b, { x, y: C.deck, z, yaw: Math.PI + (x > 0 ? 0.08 : -0.08) }, { lens: 0.55 });
  }
  void casters;
}

// A broadcast camera on a tripod with its operator standing behind.
function addTvCamera(b, c, { lens = 0.42 } = {}) {
  const cos = Math.cos(c.yaw);
  const sin = Math.sin(c.yaw);
  const y0 = c.y || 0;
  const L = (lx, ly, lz) => V3(c.x + lx * cos + lz * sin, y0 + ly, c.z - lx * sin + lz * cos);
  const head = L(0, 1.3, 0);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.5;
    const f = L(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42);
    b.beam(head.x, head.y, head.z, f.x, f.y, f.z, 0.03, 0x2a2c30);
  }
  const body = L(0, 1.46, 0.02);
  b.roundBox(body.x, body.y, body.z, 0.22, 0.28, 0.46, 0.03, 0x1d1f23, { rotY: c.yaw, gloss: GLOSS.plastic });
  // lens barrel and hood: round, glossy black
  const l0 = L(0, 1.44, 0.25);
  const l1 = L(0, 1.44, 0.25 + lens);
  b.tube(l0.x, l0.y, l0.z, l1.x, l1.y, l1.z, 0.08, 0x2b2e33, { gloss: GLOSS.glossy });
  const h1 = L(0, 1.44, 0.3 + lens);
  b.tube(l1.x, l1.y, l1.z, h1.x, h1.y, h1.z, 0.1, 0x111214, { caps: true, gloss: GLOSS.plastic });
  const vf = L(-0.16, 1.58, -0.05);
  b.roundBox(vf.x, vf.y, vf.z, 0.12, 0.1, 0.16, 0.02, 0x16171a, { rotY: c.yaw, gloss: GLOSS.plastic });
  for (const sx of [-1, 1]) {
    const p0 = L(sx * 0.1, 1.36, -0.2);
    const p1 = L(sx * 0.2, 1.22, -0.5);
    b.beam(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, 0.025, 0x3a3c40);
  }
  addFigure(b, {
    look: false, // eye on the viewfinder
    x: c.x - sin * 0.68,
    y: y0,
    z: c.z - cos * 0.68,
    yaw: c.yaw,
    lean: 0.12,
    hip: V3(0, 0.93, 0),
    feet: [V3(-0.14, 0.085, -0.05), V3(0.16, 0.085, 0.12)],
    hands: [V3(-0.2, 1.2, 0.2), V3(0.2, 1.2, 0.2)],
    elbowPoles: [V3(-1, -0.5, -0.4), V3(1, -0.5, -0.4)],
    colors: { ...KIT.media, shirt: 0x202226, skin: 0xc68b63, hair: 0x2e2018, hat: 0x202226 },
    longSleeves: true,
  });
}

export const PEOPLE_SKINS = Object.freeze([0xf1c9a5, 0xe6b48f, 0xd9a27a, 0xc68b63, 0xa86e4a, 0x8a5636, 0x6b3f26]);
export const PEOPLE_HAIRS = Object.freeze([0x1c1511, 0x2e2018, 0x4a3221, 0x6b4a2e, 0x8f6a42, 0x9a9690]); // (the last: grey)
const DARK_HAIRS = [0x1c1511, 0x2a1d16, 0x33231a, 0x1c1511, 0x2a1d16];
// (third audit) hair that goes with the skin: a dark skin's is dark, or grey, and never grey on a child
export function hairFor(h, skin, child = false) {
  const grey = h === PEOPLE_HAIRS[5];
  if (grey && !child) return h;
  return PEOPLE_SKINS.indexOf(skin) >= 4 ? DARK_HAIRS[PEOPLE_HAIRS.indexOf(h) % 5] : grey ? 0x4a3221 : h;
}

// Everyone on court and around it (posed; round 9: the umpire, the line
// judges and the ball kids rigged, officials.js). rigs[i] = {hip, yaw}.
function addPeople(b, rng, casters, rigs = []) {
  const onRig = (i, hip, yaw, shoulders) => (rigs[i] = { hip, yaw, shoulders });
  const skins = PEOPLE_SKINS;
  const hairs = PEOPLE_HAIRS;
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const hairOf = (skin, child = false) => hairFor(pick(hairs), skin, child);
  const caster = (x, z, h, r = 0.22) => casters.push({ x, z, h, r });
  // (sixth audit) their feet on the ground: a tight dark patch under each shoe (d: how far ahead, w: apart) and,
  // for those who sit, the shade under the seat
  const planted = (x, z, yaw, d, w, seat = 0) => {
    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    for (const sg of [-1, 1]) for (const e of [-0.05, 0.07]) caster(x + sg * w * cos + (d + e) * sin, z - sg * w * sin + (d + e) * cos, 0.02, 0.085);
    if (seat) caster(x, z, 0.02, seat);
  };

  // chair umpire: on the seat, leaning in over the tablet
  {
    const U = UMPIRE;
    const sp = seatedPose(0, { lean: 0.18 });
    addFigure(b, {
      rig: RIG.umpire,
      onRig,
      x: U.x - 0.12,
      y: U.seatY + 0.04,
      z: U.z,
      yaw: Math.PI / 2,
      ...sp,
      hip: V3(0, 0.1, -0.02),
      feet: [V3(-0.14, 1.49 - (U.seatY + 0.04) + 0.085, 0.38), V3(0.14, 1.49 - (U.seatY + 0.04) + 0.085, 0.4)],
      hands: [V3(-0.12, 0.18, 0.25), V3(0.115, 0.175, 0.27)], // (on the thighs: at the desk its edge cut through the fingers)
      kneePole: V3(0, 1, 1),
      colors: { shirt: 0x1f2c4a, collar: 0x2b3a5e, legs: 0x3a3e46, skin: 0xe6b48f, hair: 0x3a2c22, shoes: 0x1d1e22, sole: 0x0b0c0d, tie: 0x8a2a34 },
      longSleeves: true,
      jacket: true,
      close: true,
    });
  }
  // line judges on their chairs
  LINE_CHAIRS.forEach((c, i) => {
    const lean = 0.05 + rng() * 0.05; // (graphics audit: bent over with the head down, asleep; they lean in when the ball comes, officials.js)
    const sp = seatedPose(0.485, { lean });
    const hat = i % 3 !== 1 ? 0xe8e3d4 : null;
    const skin = pick(skins);
    const hair = hairOf(skin);
    addFigure(b, {
      rig: RIG.judge0 + i,
      onRig,
      x: c.x - Math.sin(c.yaw) * 0.02,
      z: c.z - Math.cos(c.yaw) * 0.02,
      yaw: c.yaw,
      ...sp,
      headPitch: -0.4 * lean,
      // (polish pass 2: a navy polo with white at the collar and the sleeves, stone trousers)
      colors: { shirt: 0x22345a, collar: 0xe8e6dc, trim: 0xe8e6dc, legs: 0x77715f, skin, hair, shoes: 0x1d1e22, sole: 0x0b0c0d, hat: hat ?? undefined },
      bun: i % 3 === 1 || i === 6,
      close: Math.abs(c.z) < 10 && c.z > 0,
    });
    caster(c.x, c.z, 1.25, 0.25);
    planted(c.x, c.z, c.yaw, 0.4, 0.13, 0.3);
  });
  // ball kids
  BALL_KIDS.forEach((k, i) => {
    const pose = k.pose === 'kneel' ? kneelPose() : standingPose({ hands: 'behind', spread: 0.13 });
    const skin = pick(skins);
    const hair = hairOf(skin, true);
    addFigure(b, {
      rig: RIG.kid0 + i,
      onRig,
      x: k.x,
      z: k.z,
      yaw: k.yaw,
      scale: 0.86,
      ...pose,
      colors: { ...KIT.ballkid, skin, hair },
      close: k.pose === 'kneel' && k.z > 0,
      headPitch: k.pose === 'kneel' ? -0.2 : 0, // (they look up at the play, not at the ground)
      bareShins: true,
      headScale: 1.06, // (children)
      bun: i % 2 === 1,
    });
    // (no baked shadow: they run, and theirs with them, playerShadow.js KidShadows)
  });
  // photographers in the far-right corner: seated low, long lenses up
  PHOTOGRAPHERS.forEach((p, i) => {
    const h = 0.32;
    const cos = Math.cos(p.yaw);
    const sin = Math.sin(p.yaw);
    b.roundBox(p.x - sin * 0.05, h / 2, p.z - cos * 0.05, 0.3, h, 0.3, 0.025, 0x2b2d31, { rotY: p.yaw, gloss: GLOSS.plastic });
    const lean = 0.22;
    const sp = seatedPose(h, { lean });
    const headY = h + 0.1 + 0.52 * Math.cos(lean) + 0.13;
    const headZ = -0.06 + 0.65 * Math.sin(lean);
    addFigure(b, {
      rig: RIG.photo0 + i, // (sixth audit: the camera comes down between points, officials.js)
      onRig,
      x: p.x,
      z: p.z,
      yaw: p.yaw,
      ...sp,
      feet: [V3(-0.16, 0.085, 0.36), V3(0.18, 0.085, 0.3)],
      hands: [V3(-0.05, headY - 0.1, headZ + 0.3), V3(0.09, headY - 0.07, headZ + 0.18)],
      elbowPoles: [V3(-1, -1, 0), V3(1, -1, 0)],
      colors: { shirt: [0x23262b, 0x33362c, 0x17191d][i % 3], legs: 0x1c1c1c, skin: shade(pick(skins), 0.8), hair: pick(hairs), shoes: 0x1a1a1a, hat: i === 1 ? 0x2a2c30 : undefined },
      longSleeves: i !== 2,
    });
    // camera body at the eye and a long lens toward the court
    const L = (lx, ly, lz) => V3(p.x + lx * cos + lz * sin, ly, p.z - lx * sin + lz * cos);
    // (the camera is held: it goes with the right arm)
    const sh = rigs[RIG.photo0 + i].shoulders[1];
    const held = { move: () => [sh.x, sh.y, sh.z, RIG_PART_BASE + 16 * (RIG.photo0 + i) + 2] };
    const body = L(0.02, headY - 0.02, headZ + 0.14);
    b.roundBox(body.x, body.y, body.z, 0.15, 0.12, 0.1, 0.02, 0x111214, { rotY: p.yaw, ...held });
    // the long lens: a round barrel (white telephoto, or black), a darker
    // focus ring and a hood
    const lensCol = i === 2 ? 0x1b1c1f : 0xdedcd4;
    const la = L(0.02, headY - 0.05, headZ + 0.18);
    const lb = L(0.02, headY - 0.05, headZ + 0.5);
    const lr = L(0.02, headY - 0.05, headZ + 0.3);
    const lr2 = L(0.02, headY - 0.05, headZ + 0.36);
    const lh = L(0.02, headY - 0.05, headZ + 0.6);
    b.tube(la.x, la.y, la.z, lb.x, lb.y, lb.z, 0.052, lensCol, held);
    b.tube(lr.x, lr.y, lr.z, lr2.x, lr2.y, lr2.z, 0.056, 0x202124, held);
    b.tube(lb.x, lb.y, lb.z, lh.x, lh.y, lh.z, 0.062, 0x141518, { caps: true, ...held });
    caster(p.x, p.z, 1.0, 0.25);
    planted(p.x, p.z, p.yaw, 0.33, 0.17, 0.3);
  });
  // court-level TV camera in the far-left corner
  addTvCamera(b, TV_CAMERA);
  caster(TV_CAMERA.x, TV_CAMERA.z, 1.6, 0.3);
  caster(TV_CAMERA.x, TV_CAMERA.z, 0.02, 0.42);
  // an official by the tunnel
  addFigure(b, { rig: RIG.steward, onRig, x: OFFICIAL.x, z: OFFICIAL.z, yaw: OFFICIAL.yaw, ...standingPose({ hands: 'front' }), colors: { shirt: 0x24324f, legs: 0x2a2d33, skin: 0xd9a27a, hair: 0x9a9690, shoes: 0x16181b }, longSleeves: true });
  caster(OFFICIAL.x, OFFICIAL.z, 1.75, 0.25);
  planted(OFFICIAL.x, OFFICIAL.z, OFFICIAL.yaw, 0.04, 0.12);

  // the aisle stewards, standing and watching the play (ninth audit: they were spectators caught in
  // mid-stride, and stayed so the whole match): [side, along, row, hands]
  const ushers = [
    [0, -15, 8, 'behind'],
    [0, 15, 5, 'front'],
    [1, 0, 7, 'behind'],
    [1, -15, 8, 'front'],
    [2, 6.5, 6, 'behind'],
    [3, 6.5, 6, 'front'],
  ];
  for (const [si, a, row, hands] of ushers) {
    const s = SIDES[si];
    const d = rowFront(row) + 0.27;
    const p = P(s, a + (rng() - 0.5) * 0.3, d, rowFloor(row));
    const yaw = sideYaw(s) + (rng() - 0.5) * 0.5;
    addFigure(b, {
      x: p.x,
      y: p.y,
      z: p.z,
      yaw,
      ...standingPose({ hands, lean: 0.05 }),
      colors: { shirt: pick([0x24324f, 0x2c4a6e]), legs: 0x2a2d33, skin: pick(skins), hair: pick(hairs), shoes: 0x16181b, hat: rng() < 0.4 ? 0x24324f : undefined },
      lod: Math.hypot(p.x, p.z - 12.6) > 12 ? 'low' : undefined, // (among the crowd's 76-triangle people)
    });
  }
}

// ------------------------------------------------------------------ venue material

// Gloss on the props (builder.js GLOSS, per vertex in aMove.z): paint,
// plastic and vinyl get a white Blinn-Phong highlight from the sun (where
// the baked sun reaches) and a faint Fresnel sky sheen; metal (gloss >= 1)
// gets a sharper highlight tinted by its own colour, a sky / ground
// reflection by the hemisphere's colours and a third less diffuse, so a
// steel rail and a plastic cooler of the same grey no longer read alike.
// Both fade out past 30 m (thin rails would sparkle at a distance). Inside
// the venue's existing program: no new shader, no new texture.
const VENUE_GLOSS = /* glsl */ `
  if (vGloss > 0.0) {
    float dist = length(vViewPosition);
    float metal = step(1.0, vGloss);
    float k = (vGloss - metal) * (1.0 - smoothstep(14.0, 30.0, dist));
    if (k > 0.0) {
      vec3 V = vViewPosition / dist;
      float nv = max(dot(normal, V), 0.0);
      vec3 H = normalize(directionalLights[0].direction + V);
      float shin = mix(36.0, 80.0, metal);
      float spec = pow(max(dot(normal, H), 0.0), shin) * (shin + 8.0) / 25.13;
      vec3 tint = mix(vec3(1.0), color / max(max(color.r, color.g), max(color.b, 0.05)), 0.5 * metal);
      float f0 = mix(0.04, 0.55, metal);
      float fres = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0);
      float ry = dot(reflect(-V, normal), hemisphereLights[0].direction); // (up)
      vec3 env = mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, smoothstep(-0.25, 0.45, ry));
      light *= 1.0 - 0.35 * metal * k;
      gloss = (directionalLights[0].color * (spec * sunF * mix(0.5, 1.0, metal)) + env * (fres * mix(0.35, 0.8, metal) * RECIPROCAL_PI)) * tint * k;
    }
  }
`;

// (third round) golden hour's shade on the people and the furniture on the court, of the stands' own: about the
// light the ground around them has (three times as much made them glow in it)
export const COURT_SHADE = Object.freeze([0.35, 0.41, 0.49]);
// The session's light on the venue. (perf pass 7) What is the same over a triangle, or runs straight across it, is
// worked out at its corners:
//   vLit   x the sun's share: the baked one (vSun), at golden hour the session's half-space before its clamp (a
//          plane: straight), at night 1 (the floodlights' spill is the pixel's, todSpill); y the least it can be. Self-lit parts: 0
//   vEmit  what the part gives off itself: the roof's bounce and the lamps at the session's level, and the lit
//          signage (the logotype rows, the clock, the tunnel header and the camera banner of the atlas)
// (test/perfPass7.test.js: no triangle of the venue lies across two of these classes)
const VENUE_LIT_VERTEX = /* glsl */ `
{
  float e = max(vSun - 1.0, 0.0);
  vLit = e > 0.0 ? vec2(0.0) : uTod.y > 0.0 ? vec2(0.15 + 0.85 * (0.5 + (vTodP.y - uTodPlane.z * (uTodPlane.x * vTodP.x + uTodPlane.y * vTodP.z - uTodPlane.w)) * 1.43), 0.15) : vec2(uTod.x > 0.0 ? 1.0 : vSun, 0.0);
  vec3 gain = vec3(vSun > 2.0 ? uTod.w : uTod.z);
  if (vSun > 2.0 && vSun < 2.1) gain *= mix(vec3(1.0), vec3(1.12, 0.93, 0.62), uTod.x); // (windows and festoons: warm at night)
  vec2 a = uv;
  float sign = (a.y > 0.783 && a.y < 0.936) || (a.x > 0.25 && a.x < 0.75 && a.y > 0.524 && a.y < 0.726) || (a.x > 0.75 && a.y > 0.36 && a.y < 0.515) || (a.y > 0.94 && a.x > 0.095) || a.y < 0.068 || (a.x > 0.5 && a.y > 0.068 && a.y < 0.116) ? 1.0 : 0.0;
  vEmit = e * gain + sign * uTodLed;
}`;
// (perf pass 8) A part that points at the atlas's white or transparent texel (builder.js, `uv`): its place in the atlas
// is -2, which tells the pixel to fetch nothing; the accent is multiplied in here. (test/perfPass8.test.js: every
// triangle has all of its corners in one of the three classes.)
export const plainOf = (u, v) => (Math.hypot(u - PLAIN_UV[0], v - PLAIN_UV[1]) < 1e-4 ? 1 : Math.hypot(u - ACCENT_UV[0], v - ACCENT_UV[1]) < 1e-4 ? 2 : 0);
const VENUE_PLAIN_VERTEX = /* glsl */ `
if (distance(uv, vec2(${PLAIN_UV[0].toFixed(6)}, ${PLAIN_UV[1].toFixed(6)})) < 1e-4) vMapUv = vec2(-2.0);
else if (distance(uv, vec2(${ACCENT_UV[0].toFixed(6)}, ${ACCENT_UV[1].toFixed(6)})) < 1e-4) {
  vMapUv = vec2(-2.0);
  vColor.rgb *= uAccent;
}`;
// (perf pass 7) The venue's own fragment shader (three's Lambert before it: the same sum).
const VENUE_FRAG = /* glsl */ `
#include <common>
#include <lights_pars_begin>
uniform sampler2D map;
uniform vec4 uShadeLift;
uniform vec3 uAccent;
uniform vec3 uHaze;
varying vec4 vColor;
varying vec2 vMapUv;
varying vec3 vNormal;
varying vec3 vViewPosition;
varying vec2 vLit;
varying vec3 vEmit;
varying vec3 vTodP;
varying float vHaze;
varying vec3 vFaceP;
varying float vFace;
varying float vGloss;
${FACE_GLSL}
${TOD_GLSL}
void main() {
  vec3 color = vColor.rgb;
  // (perf pass 8) plain and accent parts, most of what is seen of the venue, need no texture: their colour comes from
  // the vertices (VENUE_PLAIN_VERTEX). All of a triangle is one or the other, so the fetch keeps its derivatives
  if (vMapUv.x > -1.0) {
    vec4 at = texture2D(map, vMapUv);
    color *= mix(uAccent, at.rgb, at.a);
  }
  if (vFace > 0.5) color *= facePaint(normalize(vFaceP));
  vec3 normal = normalize(vNormal);
  vec3 light = vec3(RECIPROCAL_PI);
  vec3 gloss = vec3(0.0);
#if NUM_DIR_LIGHTS > 0 && NUM_HEMI_LIGHTS > 0
  float sunF = clamp(vLit.x, vLit.y, 1.0);
  vec3 sky = mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, 0.5 * dot(normal, hemisphereLights[0].direction) + 0.5);
  if (uTod.x > 0.0) {
    if (sunF > 0.0) sunF *= todSpill(vTodP);
    sky *= todAmb(vTodP);
  }
  light = (directionalLights[0].color * (max(dot(normal, directionalLights[0].direction), 0.0) * sunF) + sky * mix(uShadeLift.rgb, uShadeLift.aaa, clamp(sunF, 0.0, 1.0))) * RECIPROCAL_PI;
${VENUE_GLOSS}
#endif
  gl_FragColor = vec4(mix(color * (light + vEmit) + gloss, uHaze, vHaze), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Lambert + vertex colours + the branding atlas; alpha 0 in the atlas means
// "accent colour" (per surface). Baked sun visibility scales direct light,
// flags sway in the vertex shader, and far stands pick up a little haze.
// The heads of the people on court (umpire, line judges, ball kids, media)
// turn toward the play: their vertices carry aMove = (head centre, -2 - (rest
// yaw + pi)) (figures.js), and the vertex shader turns them about that centre
// toward uLook (one uniform the world smooths toward the ball each frame:
// nothing is uploaded), within +-70 deg of where the body faces; the
// fragment shader paints a face at a distance on them (crowd.js FACE_GLSL).
// The time of day (timeOfDay.js, `tod`: the session uniforms world.js shares
// with the court and the crowd): at golden hour the direct light follows the
// session's half-space instead of the baked sun, at night the floodlights'
// spill and fill fall off behind the walls; the self-lit parts' emission is
// scaled (the roof's bounce, the lamps) and at night the signage in the atlas
// (the fascia logotypes, the clock, the banners: atlas rows of REGION.word,
// clock, players and camera) glows. All of it behind todOn(): at Day the
// shader computes what it did before.
export function createVenueMaterial(atlas, look = null, tod = null, rig = null) {
  const uniforms = {
    ...(rig || rigUniforms()), // (round 9) the rigged officials (officials.js)
    uTime: { value: 0 },
    uAccent: { value: new THREE.Color(0x1f3f73) },
    uHaze: { value: new THREE.Color(0xc4d4e4) },
    uHazeRange: { value: new THREE.Vector3(30, 95, 0.13) },
    uLook: { value: look ? look.fast : new THREE.Vector3(0, 1, 0) },
    ...(tod || todUniforms()),
  };
  if (!uniforms.uShadeLift) uniforms.uShadeLift = { value: new THREE.Vector4(1, 1, 1, 1) };
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, map: atlas });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aMove;
attribute float aSun;
uniform float uTime;
uniform vec3 uHazeRange;
uniform vec3 uAccent;
uniform vec3 uLook;
#ifndef RIG_STATIC
#define RIG_N ${RIG.count}
uniform vec4 uRigC[RIG_N];
uniform vec4 uRigP[RIG_N];
uniform vec4 uRigA[RIG_N];
uniform vec4 uRigT[RIG_N];
uniform vec4 uRigL[RIG_N];
#endif
varying vec2 vLit;
varying vec3 vEmit;
uniform float uTodLed;
uniform vec4 uTod;
uniform vec4 uTodPlane;
varying vec3 vTodP;
varying float vHaze;
varying vec3 vFaceP;
varying float vFace;
varying float vGloss;
vec3 rotYv(vec3 r, float a) { float c = cos(a), s = sin(a); return vec3(r.x * c + r.z * s, r.y, -r.x * s + r.z * c); }
// (round 9: a rigged head's w is -(10 (rig + 1) + 2 + rest + pi); an unrigged one's -(2 + rest + pi))
float headRest() { float hw = -aMove.w; return hw - 10.0 * floor(hw / 10.0) - 2.0 - 3.14159265; }
vec3 rotAx(vec3 v, vec3 a, float t) { float c = cos(t), s = sin(t); return v * c + cross(a, v) * s + a * dot(a, v) * (1.0 - c); }
// the rigged figure (-1 none) and part of this vertex: 0 torso and neck, 1-2 arms, 3-4 legs, 5 pelvis,
// 6-7 the shoulders (half of their arm's turn: the sleeve's root bends between the torso and the arm), 8 head,
// 9-10 the shins (about the knee, then with the thigh), 11-12 the knees (half of its bend)
// (round 9 final: RIG_STATIC, the fallback when this program does not link on a device: statues, as before round 9)
#ifdef RIG_STATIC
void rigOf(out int k, out float part) {
  k = -1;
  part = -1.0;
}
vec3 rigMove(vec3 v, float w, int k, float part) { return v; }
float rigTurn(int k) { return 0.0; }
#else
void rigOf(out int k, out float part) {
  k = -1;
  part = -1.0;
  if (aMove.w > 999.5) {
    float c = aMove.w - 1000.0;
    k = int(floor(c / 16.0 + 0.01));
    part = c - 16.0 * float(k);
  } else if (aMove.w < -9.5) {
    k = int(floor(-aMove.w / 10.0)) - 1;
    part = 8.0;
  }
}
float rigTurn(int k) { return k >= 0 ? uRigP[k].w : 0.0; }
// v: a point (w 1) or a normal (w 0) of the part of rigged figure k (officials.js rigUniforms)
vec3 rigMove(vec3 v, float w, int k, float part) {
  vec4 C = uRigC[k];
  vec4 P = uRigP[k];
  vec3 X = vec3(cos(C.w), 0.0, -sin(C.w));
  vec3 piv = aMove.xyz * w;
  if ((part > 0.5 && part < 2.5) || (part > 5.5 && part < 7.5)) {
    // an arm about its shoulder: raised forward (about the figure's x), then swung out (about y)
    vec4 A = uRigA[k] * (part > 5.5 ? 0.5 : 1.0);
    bool a1 = part > 5.5 ? part > 6.5 : part > 1.5;
    v = piv + rotAx(rotAx(v - piv, X, -(a1 ? A.z : A.x)), vec3(0.0, 1.0, 0.0), a1 ? A.w : -A.y);
  } else if ((part > 2.5 && part < 4.5) || part > 8.5) {
    // a leg: the shin about its knee, then all of it about the hip
    vec4 L = uRigL[k];
    vec2 hk = part > 8.5 ? (mod(part, 2.0) > 0.5 ? L.xy : L.zw) : (part > 3.5 ? L.zw : L.xy);
    if (part > 8.5) {
      v = piv + rotAx(v - piv, X, part > 10.5 ? 0.5 * hk.y : hk.y);
      piv = (C.xyz - vec3(0.0, 0.0086, 0.0)) * w; // (the hip joints: 1 cm under the pelvis's middle)
    }
    v = piv + rotAx(v - piv, X, hk.x);
  } else if (part > 7.5) {
    v = piv + rotAx(v - piv, X, P.y); // the head's pitch (down > 0)
  }
  // all but the legs and the pelvis lean about the hip
  if (part < 2.5 || (part > 5.5 && part < 8.5)) v = C.xyz * w + rotAx(v - C.xyz * w, X, P.x);
  if (P.w != 0.0) v = C.xyz * w + rotYv(v - C.xyz * w, P.w); // the whole figure turned (a kid's run)
  if (w > 0.5) {
    vec4 T = uRigT[k];
    v += vec3(T.x, P.z, T.y);
  }
  return v;
}
#endif
// (body: how far the figure itself has turned)
// k: the rig (its head may be held to a line or a camera: officials.js headHold)
float headTurn(float body, int k) {
  float d = atan(uLook.x - aMove.x, uLook.z - aMove.z) - headRest() - body;
  d = mod(d + 3.14159265, 6.2831853) - 3.14159265;
  d = clamp(d, -1.22, 1.22);
#ifndef RIG_STATIC
  if (k >= 0) {
    float h = uRigT[k].z;
    d = mix(d, (fract(h) - 0.5) * 6.2831853, h > 0.5 ? floor(h) * 0.01 : 0.0);
  }
#endif
  return d;
}`,
      )
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nint rigK;\nfloat rigPart;\nrigOf(rigK, rigPart);\nfloat rigBody = rigTurn(rigK);\nif (aMove.w < -1.5) objectNormal = rotYv(objectNormal, headTurn(rigBody, rigK));\nif (rigK >= 0) objectNormal = rigMove(objectNormal, 0.0, rigK, rigPart);')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
${VENUE_PLAIN_VERTEX}
vFace = 0.0;
vFaceP = vec3(0.0);
if (aMove.w < -1.5) {
  vec3 rel = transformed - aMove.xyz;
  vFaceP = rotYv(rel, -headRest()) * vec3(${(1 / HEAD_R[0]).toFixed(3)}, ${(1 / HEAD_R[1]).toFixed(3)}, ${(1 / HEAD_R[2]).toFixed(3)});
  vFace = step(0.0, aSun); // (figures.js: negative on hair and hats)
  transformed = aMove.xyz + rotYv(rel, headTurn(rigBody, rigK));
} else if (aMove.w < 999.5) transformed.xz += aMove.xy * sin(uTime * aMove.w + aMove.z);
if (rigK >= 0) transformed = rigMove(transformed, 1.0, rigK, rigPart);
// a static part (no sway, no head) carries its gloss in aMove.z (builder.js GLOSS)
vGloss = aMove.x == 0.0 && aMove.y == 0.0 && aMove.w == 0.0 ? aMove.z : 0.0;
float vSun = abs(aSun);
#ifndef RIG_STATIC
if (rigK >= 0 && uRigT[rigK].w != 0.0) vSun = clamp(vSun + uRigT[rigK].w, 0.14, 1.0); // (a kid running into the stand's shade, or out of it)
#endif
vTodP = (modelMatrix * vec4(transformed, 1.0)).xyz;
// golden hour, whatever stands on the court (inside the walls, below their top): the stand's shade is painted on the
// ground there under the session's half-space (court.js), so it is on the people too, who glowed in it. The
// place the pixel tests is lowered to where the half-space gives at most the baked share: nothing per pixel.
if (uTod.y > 0.0 && vSun <= 1.0 && vTodP.y < ${WALL.height.toFixed(2)} && abs(vTodP.x) < ${(WALL.x - 0.02).toFixed(3)} && abs(vTodP.z) < ${(WALL.z - 0.02).toFixed(3)}) {
  float todH = uTodPlane.z * (uTodPlane.x * vTodP.x + uTodPlane.y * vTodP.z - uTodPlane.w);
  vTodP.y = min(vTodP.y, todH + ((vSun - ${SHADOW_LEVEL.toFixed(2)}) / ${(1 - SHADOW_LEVEL).toFixed(2)} - 0.5) / 1.43);
  // and there they have the ground's shade, not the stands' (uShadeLift is for faces across the court)
  vColor.rgb *= mix(vec3(${COURT_SHADE.join(', ')}), vec3(1.0), clamp(0.5 + (vTodP.y - todH) * 1.43, 0.0, 1.0));
}
${VENUE_LIT_VERTEX}`,
      )
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHaze = uHazeRange.z * smoothstep(uHazeRange.x, uHazeRange.y, -mvPosition.z);');
    shader.fragmentShader = VENUE_FRAG;
  };
  mat.customProgramCacheKey = () => (mat.defines && 'RIG_STATIC' in mat.defines ? 'tennis-venue-v13-static' : 'tennis-venue-v13');
  mat.userData.textures = [atlas];
  // (round 9 final) the officials as statues: the program without the five rig arrays (85 uniform
  // vectors), when the rigged one fails to link on a device (main.js checkVenueShader, venueLinked)
  mat.userData.setRigStatic = () => {
    if (mat.defines && 'RIG_STATIC' in mat.defines) return false;
    mat.defines = { ...(mat.defines || {}), RIG_STATIC: '' };
    mat.needsUpdate = true;
    return true;
  };
  return { material: mat, uniforms };
}

// (round 9 final) Did the venue material's program link? true / false, or null
// when it has not been compiled yet (renderer: a WebGLRenderer; one
// getProgramParameter call: ask once, after the warm-up's compile).
export function venueLinked(renderer, material) {
  if (!renderer || !material || !renderer.properties || !renderer.getContext) return null;
  const p = renderer.properties.get(material).currentProgram;
  if (!p || !p.program) return null;
  if (p.diagnostics && p.diagnostics.runnable === false) return false;
  const gl = renderer.getContext();
  return !!gl.getProgramParameter(p.program, gl.LINK_STATUS);
}

// The floodlight housings along the fascia foot (addRoof builds them at the
// same places): their lenses' centres, the direction toward the court
// (nx, nz) and along the bank (tx, tz). The night glow (glow.js) sits on them.
export function floodlights() {
  const out = [];
  for (const s of SIDES) {
    const nl = Math.floor((2 * s.H) / 4.2);
    for (let k = 0; k <= nl; k++) {
      const a = -s.H + (k / nl) * 2 * s.H;
      const e = P(s, a, ROOF.inner, 0);
      const p = P(s, a, ROOF.inner - 0.13, roofY(e.x, e.z) - 0.12 - 0.115);
      out.push({ x: p.x, y: p.y, z: p.z, nx: -s.n[0], nz: -s.n[1], tx: s.t[0], tz: s.t[1] });
    }
  }
  return out;
}

// A set of session uniforms at Day (a venue material made without world.js's shared set).
export function todUniforms() {
  return { uTod: { value: new THREE.Vector4(0, 0, 1, 1) }, uTodPlane: { value: new THREE.Vector4(0, 0, 0, 0) }, uTodLed: { value: 0 } };
}

export function createStadium({ quality = 'high', atlas, rng = makeRng(99) } = {}) {
  const casters = [];
  const rigs = [];
  return {
    windscreens: createWindscreens(quality, atlas),
    casters,
    rigs, // (round 9) the rigged officials' hips and yaws, once built (officials.js)
    // crown: which top the far and the left stand get (crowns.js; null: none, world.js adds it itself)
    build(b, seats, crown = 'hard') {
      sectionNo = 0;
      b.sunFn = standSun; // (the court's props: the same as sunFactor)
      b.figureLod = quality === 'low' ? 'low' : 'high'; // figures.js: lighter people on the light venue
      b.lod = quality === 'low' ? 'low' : 'high'; // furniture.js: plain boxes and 4-sided tubes on the light venue
      addStands(b, seats, rng);
      addUmpireChair(b);
      for (const bench of BENCHES) addBench(b, bench);
      for (const c of LINE_CHAIRS) addLineChair(b, c);
      addTunnel(b);
      addWallOpenings(b);
      addCameraPlatform(b, casters);
      this.people = [b.vertexCount, 0];
      addPeople(b, makeRng(1234), casters, rigs);
      this.people[1] = b.vertexCount;
      if (crown) this.crown(b, crown);
    },
    people: null, // [first vertex, end) of everyone round the court, once built
    // (perf pass 7) the same people as the light venue's figures: what the light path's last level draws of them
    lightPeople(b) {
      const from = b.vertexCount;
      b.sunFn = standSun;
      b.figureLod = b.lod = 'low';
      addPeople(b, makeRng(1234), [], []);
      return [from, b.vertexCount];
    },
    crown(b, surface) {
      b.sunFn = sunFactor;
      b.lod = quality === 'low' ? 'low' : 'high';
      addCrown(b, crownOf(surface), { P, alongRot, BOUNCE, addRoof, addLamps, addFlag, onlooker });
    },
    scoreboardAnchor(b) {
      const anchor = new THREE.Object3D();
      anchor.name = 'scoreboard-anchor';
      anchor.position.set(SCOREBOARD.x, SCOREBOARD.y, SCOREBOARD.z);
      anchor.lookAt(0, 1.7, 12.3); // +z of the anchor faces the near baseline
      anchor.updateMatrix();
      anchor.userData.size = { width: SCOREBOARD.width, height: SCOREBOARD.height };
      addScoreboardMount(b, anchor);
      return anchor;
    },
    sideBoardAnchor(b) {
      const anchor = new THREE.Object3D();
      anchor.name = 'side-board-anchor';
      anchor.position.set(SIDE_BOARD.x, SIDE_BOARD.y, SIDE_BOARD.z);
      anchor.lookAt(...SIDE_BOARD.look);
      anchor.updateMatrix();
      anchor.userData.size = { width: SIDE_BOARD.width, height: SIDE_BOARD.height };
      addSideBoardMount(b, anchor);
      return anchor;
    },
    speedBoardAnchor(b) {
      const anchor = new THREE.Object3D();
      anchor.name = 'speed-board-anchor';
      anchor.position.set(SPEED_BOARD.x, SPEED_BOARD.y, SPEED_BOARD.z);
      anchor.rotation.y = SPEED_BOARD_YAW;
      anchor.updateMatrix();
      anchor.userData.size = { width: SPEED_BOARD.width, height: SPEED_BOARD.height };
      addSpeedBoardMount(b, anchor);
      return anchor;
    },
  };
}


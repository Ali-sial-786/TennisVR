// The Session report: what happened in this headset session, from the
// counters in src/game/diag.js, as ~8 short rows a player can read out or
// photograph, a one-line "What to try" picked by the dominant failure, and
// a 10-character report code (shown "XXXX-XXXX-XX") that carries the main
// numbers in 50 bits (docs/dev/reports/session-report.md; decoder:
// tools/decode-report.mjs). Pure logic: no DOM, no three.js. Built only
// when the pause menu's report page opens (and at most twice a second
// while it stays open) and at the session's end (the landing page's copy).
//
// Keys read (counts unless noted; the hit / serve / Auto-move code feeds most
// of them, main.js the frame, body, controller and error ones):
//   toss.trigger, toss.grip, toss.racketHand, toss.blocked, toss.unhit, serve.hit
//   contact.zone, contact.block, contact.touch, contact.early, contact.late, contact.carried
//   hit.clean (hitGrade.js 'clean': the summary's Clean hits)
//   miss.noSwing, miss.slow, miss.backward, miss.early, miss.late, miss.far
//   automove.carries, automove.arrived, automove.late, automove.stickCancel, automove.brakes
//   track.regains, track.emulatedFrames
//   samples: miss.lateMs, miss.earlyMs, miss.gapCm, swing.speed, snap.cm, automove.metres,
//            racket.angle, racket.rayDeg
//   values: toss.blockedWhy, pad.left.rest, pad.right.rest, pad.left.profile,
//           pad.right.profile, pad.hands, frame.hz, frame.late, body.eye,
//           body.floorFix, err.count, err.last, session.minutes, points.won, points.lost,
//           coach.shiftMs, coach.zone, coach.pace (round 6; count coach.suggest),
//           gl.officialsFallback (round 9 final: 1 when the venue shader did not link
//           and the officials were drawn still: the ERRORS row says "GL officials static"),
//           coach.edge (round 9 final: the session's highest edge; count coach.edgeOut:
//           your shots the edge shaped that ended the point out or in the net),
//           frame.p95 (the XR frame's CPU time, 95th percentile, ms), gfx.tier
//           (the graphics tiers the session ran, 'Q', 'Q>B', ...)
// Round 6: with frame.p95 or gfx.tier present (every session since), the
// FRAMES row reads "FRAMES  72 Hz · late 1 % · CPU 9 ms · Q>B" (CPU: the
// p95 frame CPU time) and the eye height moves to the end of the PADS row,
// so FRAMES stays one menu line; without them both rows read as before.

// Polish pass 2: the GRAPHICS line (graphicsText, from SessionStats.frameFacts)
// answers "did it hold its frame rate, and what stopped it": the refresh rate
// asked of the headset, the frames a second it really got, the share on time,
// the worst 1 %, the longest, the tier and the viewport scale with the times
// they changed, and whether the late frames were the GPU's or the JS's. The
// eye buffer, the MSAA path and the foveation are the LAYER row.

// Round 8: the player reads "Your session" (summary(): points won, serves
// in, the longest rally, the fastest serve, balls returned, clean hits, the frame rate in
// words) and "Try: …"; the rows above, the code and the graphics line are
// the Details (the headset's Details pages, the landing page's "Details for
// support"), what support asks the owner to read out. Extra keys read for
// the summary: serve.count, serve.in, serve.fastest, rally.longest
// (src/app/sessionStats.js).

export const REPORT_VERSION = 2; // (perf pass 8: ten characters; the eight of version 1 are still read)
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I, L, O, U
// The menu's page holds its 34 px text rows above a Back button: SERVE,
// RETURNS, AUTO-MOVE and PADS take up to two lines (ROW_CHARS), FRAMES,
// RACKET, ERRORS, COACH (round 6) and "Try" one each (LINE_CHARS).
export const ROW_CHARS = 84;
export const LINE_CHARS = 45;

// (contact.carried counts on top of one of these: the same ball, met while Auto-move carried you)
const CONTACT_KEYS = ['contact.zone', 'contact.block', 'contact.touch', 'contact.early', 'contact.late'];
// the miss kinds, in the code's order (index + 1; 0 = none, 7 = a blocked toss)
export const MISS_KINDS = Object.freeze(['noSwing', 'slow', 'backward', 'early', 'late', 'far']);
const MISS_WORDS = Object.freeze({ noSwing: 'no swing', slow: 'slow', backward: 'back', early: 'early', late: 'late', far: 'far' });

// What to try, by the dominant failure (one plain line).
// (each fits one menu line after "Try: ")
export const TRY = Object.freeze({
  noData: 'Play a few points, then look again.',
  good: 'Looking good! Try the next opponent up.',
  noSwing: 'Swing at every ball, even a small push.',
  slow: 'A short, brisk swing is enough.',
  backward: 'Swing toward the net, not back.',
  early: 'Wait a moment: swing as it lights up.',
  late: 'Swing earlier: as soon as it lights up.',
  far: 'Let Auto-move carry you, then reach.',
  blocked: 'Release the grip, then pull the trigger.',
  unhit: 'Swing at the ball while it is lit up.',
  stick: 'Leave the stick: Auto-move carries you.',
  frames: 'Settings › Graphics: Performance.',
  tracking: 'Keep the controllers in view, in light.',
  errors: 'Something went wrong: read out Details.',
});

// Late frames (%) from which the advice is about the frame rate (10 until perf pass 4: 'Some stutter' ended in
// 'Looking good!'). The governor's slow test starts there too (perfGovernor.js SLOW).
const FRAMES_ADVICE = 3;

// A snapshot (diag.snapshot()) as plain numbers.
function reader(snap) {
  const counts = (snap && snap.counts) || {};
  const samples = (snap && snap.samples) || {};
  const values = (snap && snap.values) || {};
  const c = (k) => (Number.isFinite(counts[k]) ? counts[k] : 0);
  const med = (k) => (samples[k] && samples[k].n > 0 ? samples[k].median : null);
  const v = (k) => values[k];
  const num = (k) => (Number.isFinite(values[k]) ? values[k] : null);
  return { c, med, v, num };
}

// The numbers the rows, the advice and the code share.
export function reportNumbers(snap) {
  const { c, med, v, num } = reader(snap);
  const tosses = c('toss.trigger') + c('toss.grip') + c('toss.racketHand');
  const serveHit = c('serve.hit');
  const contacts = CONTACT_KEYS.reduce((a, k) => a + c(k), 0);
  const misses = {};
  let missed = 0;
  for (const k of MISS_KINDS) {
    misses[k] = c(`miss.${k}`);
    missed += misses[k];
  }
  let mainMiss = '';
  for (const k of MISS_KINDS) if (misses[k] > 0 && (!mainMiss || misses[k] > misses[mainMiss])) mainMiss = k;
  const carries = c('automove.carries');
  return {
    tosses,
    trigger: c('toss.trigger'),
    grip: c('toss.grip'),
    racketHand: c('toss.racketHand'),
    blocked: c('toss.blocked'),
    unhit: c('toss.unhit'),
    blockedWhy: v('toss.blockedWhy'),
    serveHit,
    contacts,
    clean: Math.min(c('hit.clean'), contacts),
    missed,
    misses,
    mainMiss,
    lateMs: med('miss.lateMs'),
    earlyMs: med('miss.earlyMs'),
    carries,
    arrived: c('automove.arrived'),
    autoLate: c('automove.late'),
    stickCancel: c('automove.stickCancel'),
    brakes: c('automove.brakes'),
    metres: med('automove.metres'),
    regains: c('track.regains'),
    profileL: v('pad.left.profile'),
    profileR: v('pad.right.profile'),
    restL: num('pad.left.rest'),
    restR: num('pad.right.rest'),
    hands: num('pad.hands') || 0,
    hz: num('frame.hz'),
    late: num('frame.late'),
    cpuP95: num('frame.p95'),
    tier: typeof v('gfx.tier') === 'string' ? v('gfx.tier') : '',
    limit: typeof v('gfx.limit') === 'string' ? v('gfx.limit') : '',
    scale: num('gfx.scale') ?? 1,
    light: num('gfx.light') || 0,
    eye: num('body.eye'),
    floorFix: num('body.floorFix') || 0,
    racketAngle: med('racket.angle'),
    rayDeg: med('racket.rayDeg'),
    errors: num('err.count') || 0,
    errLast: v('err.last') || '',
    minutes: num('session.minutes') || 0,
    won: num('points.won') || 0,
    lost: num('points.lost') || 0,
    // the coach (round 6, src/game/coach.js): null when it never worked this session
    coachMs: num('coach.shiftMs'),
    coachZone: num('coach.zone'),
    coachPace: num('coach.pace'),
    coachSuggest: c('coach.suggest'),
    coachEdge: num('coach.edge'), // (round 9 final) the session's highest edge (null: never worked)
    coachEdgeOut: c('coach.edgeOut'),
    officialsFallback: num('gl.officialsFallback') || 0, // (round 9 final) the venue shader did not link: the officials stayed still
    // the summary's (round 8)
    served: num('serve.count') || 0,
    servesIn: num('serve.in') || 0,
    fastest: num('serve.fastest'),
    longest: num('rally.longest') || 0,
  };
}

// The frame rate in words: [words, tone] ('Smooth' under 2 % late frames,
// 'Some stutter' under 10 %, else 'Stutters a lot'; the Try line says what to
// do about it). null before any frame was counted.
export const FRAME_WORDS = Object.freeze({ smooth: 'Smooth', some: 'Some stutter', lots: 'Stutters a lot' });
export function frameVerdict(n) {
  if (n.late === null || n.hz === null) return null;
  if (n.late < 2) return [FRAME_WORDS.smooth, 'good'];
  if (n.late < 10) return [FRAME_WORDS.some, 'warn'];
  return [FRAME_WORDS.lots, 'danger'];
}

// The session as a player reads it: [label, value, tone?] rows (only the
// ones with something to say), e.g. Points won 9–5 · Serves in 12 of 14 ·
// Longest rally 6 · Fastest serve 96 km/h · Balls returned 31 of 35 · Clean
// hits 24 of 31 · Frame rate Smooth. Balls returned: every contact, of the
// balls that came; clean hits: those of them met well (hitGrade.js).
export function summaryRows(n) {
  const rows = [];
  if (n.won + n.lost > 0) rows.push(['Points won', `${n.won}–${n.lost}`]);
  if (n.served > 0) rows.push(['Serves in', `${Math.min(n.servesIn, n.served)} of ${n.served}`]);
  if (n.longest > 0) rows.push(['Longest rally', `${n.longest} ${n.longest === 1 ? 'shot' : 'shots'}`]);
  if (n.fastest !== null && n.fastest > 0) rows.push(['Fastest serve', `${Math.round(n.fastest)} km/h`]);
  const attempts = n.contacts + n.missed;
  if (attempts > 0) rows.push(['Balls returned', `${n.contacts} of ${attempts}`]);
  if (n.contacts > 0) rows.push(['Clean hits', `${n.clean} of ${n.contacts}`]);
  const f = frameVerdict(n);
  if (f) rows.push(['Frame rate', f[0], f[1]]);
  if (!rows.length) rows.push(['So far', 'Nothing played yet']);
  return rows;
}

// "COACH  60 ms late · zone 1.2× · pace 0.9×": the hit window moved 60 ms
// later for a late swinger, the zone 1.2x the Play style's, the feed 0.9x
// (one menu line: the longest, "… 150 ms early · zone 1.35× · pace 0.8×",
// is 44 characters; "off" when it never worked)
export function coachRow(n) {
  if (n.coachMs === null && n.coachZone === null && n.coachPace === null) return 'COACH  off, or not needed yet';
  const ms = Math.round(n.coachMs || 0);
  const t = ms === 0 ? 'on time' : `${Math.abs(ms)} ms ${ms > 0 ? 'late' : 'early'}`;
  const x = (v) => `${(Math.round((v ?? 1) * 100) / 100).toString()}×`;
  return `COACH  ${t} · zone ${x(n.coachZone)} · pace ${x(n.coachPace)}`;
}

// (round 9 final) "COACH EDGE  0.5 · aim help less · out/net 2": the coach's
// edge (Easy, for a player it no longer challenges) and the points your
// shots it shaped lost out or in the net; null when it never came on.
export function edgeRow(n) {
  if (!(n.coachEdge > 0) && !(n.coachEdgeOut > 0)) return null;
  return `COACH EDGE  ${(Math.round((n.coachEdge || 0) * 100) / 100).toString()} · aim help less · out/net ${n.coachEdgeOut || 0}`;
}

// "GRAPHICS  72 Hz · 71 fps · 98 % on time · worst 1 % 28 ms · longest 61 ms ·
// Balanced · view 90 % (3:12) · GPU-limited". f: SessionStats.frameFacts() with
// {hz, tier (the start's label), scale (now), changes: ['view 90 % 3:12', ...]}.
export const LIMIT_WORDS = Object.freeze({ none: 'keeps up', GPU: 'GPU-limited', CPU: 'CPU-limited', notPixels: 'not pixel-limited', draws: 'draw-limited' });
export function graphicsText(f) {
  const parts = [`${Math.round(f.hz)} Hz`];
  if (f.fps === null) parts.push('no frames counted yet');
  else {
    // (99.6 % reads 99, never a rounded-up 100)
    parts.push(`${Math.round(f.fps)} fps`, `${Math.floor(f.onTime + 1e-9)} % on time`, `worst 1 % ${Math.round(f.worst)} ms`, `longest ${Math.round(f.longest)} ms`);
  }
  parts.push(f.tier || '–');
  if (f.changes && f.changes.length) parts.push(`then ${f.changes.map((c) => c.replace(/ (\d+:\d\d)$/, ' ($1)')).join(', ')}`);
  else parts.push(`view ${Math.round((f.scale ?? 1) * 100)} %`);
  if (f.limit) parts.push(LIMIT_WORDS[f.limit]);
  return `GRAPHICS  ${parts.join(' · ')}`;
}

const clip = (s, n = ROW_CHARS) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
const pct = (a, b) => (b > 0 ? Math.round((100 * a) / b) : 0);
const pad = (p) => (typeof p === 'string' && p ? p.replace(/^(meta-quest-|oculus-|meta-)/, '') : '–');
const rest = (r) => (r === null ? '–' : r.toFixed(2).replace(/^0\./, '.'));

// The plain-language advice for these numbers.
export function whatToTry(n) {
  if (n.errors > 0) return TRY.errors;
  const attempts = n.contacts + n.missed;
  if (n.tosses + attempts < 3) return TRY.noData;
  if (n.blocked >= 3 && n.blocked >= n.serveHit) return TRY.blocked;
  if (n.unhit >= 3 && n.unhit >= n.serveHit) return TRY.unhit;
  if (n.late !== null && n.late >= FRAMES_ADVICE) return TRY.frames;
  if (n.missed >= 3 && n.missed >= 0.2 * attempts && n.mainMiss) return TRY[n.mainMiss];
  if (n.stickCancel >= 3 && n.stickCancel > 0.3 * n.carries) return TRY.stick;
  if (n.regains >= 10) return TRY.tracking;
  return TRY.good;
}

// The rows (strings), the advice and the code.
export function buildReport(snap) {
  const n = reportNumbers(snap);
  const rows = [];
  const why = typeof n.blockedWhy === 'string' && n.blockedWhy ? ` (${n.blockedWhy.slice(0, 14)})` : '';
  const how = [`trigger ${n.trigger}`, `grip ${n.grip}`];
  if (n.racketHand) how.push(`other hand ${n.racketHand}`);
  rows.push(clip(`SERVE  ${n.tosses} tosses (${how.join(', ')}) · hit ${n.serveHit} · unhit ${n.unhit} · blocked ${n.blocked}${why}`));
  const kinds = MISS_KINDS.filter((k) => k !== 'backward' || n.misses.backward > 0).map((k) => `${MISS_WORDS[k]} ${n.misses[k]}${k === 'late' && n.lateMs !== null ? ` (${Math.round(n.lateMs)} ms)` : k === 'early' && n.earlyMs !== null ? ` (${Math.round(n.earlyMs)} ms)` : ''}`);
  rows.push(clip(`RETURNS  hit ${n.contacts} of ${n.contacts + n.missed} · missed: ${kinds.join(', ')}`));
  rows.push(
    n.carries > 0
      ? clip(`AUTO-MOVE  ${n.carries} carries · arrived ${pct(n.arrived, n.carries)} % · ${n.metres !== null ? `${n.metres.toFixed(1)} m` : '– m'} · brakes ${n.brakes} · stick ${n.stickCancel}`)
      : 'AUTO-MOVE  no carries (off, or no balls yet)',
  );
  const eyes = `EYES ${n.eye !== null ? `${n.eye.toFixed(2)} m` : '–'}${n.floorFix ? ` (+${n.floorFix.toFixed(2)})` : ''}`;
  const late = `${n.hz !== null ? Math.round(n.hz) : '–'} Hz · late ${n.late !== null ? (n.late < 1 && n.late > 0 ? '<1' : Math.round(n.late)) : '–'} %`;
  const gfx = n.cpuP95 !== null || n.tier; // (round 6 sessions: the frame-time keys; see the header)
  rows.push(clip(`PADS  L ${pad(n.profileL)} · R ${pad(n.profileR)} · rest ${rest(n.restL)}/${rest(n.restR)} · lost ${n.regains}${n.hands ? ` · hands ${n.hands}` : ''}${gfx ? ` · ${eyes}` : ''}`));
  rows.push(clip(gfx ? `FRAMES  ${late} · CPU ${n.cpuP95 !== null ? Math.round(n.cpuP95) : '–'} ms${n.tier ? ` · ${n.tier.slice(0, 5)}` : ''}` : `FRAMES  ${late} · ${eyes}`, LINE_CHARS));
  rows.push(clip(`RACKET  ${n.racketAngle !== null ? `${Math.round(n.racketAngle)}° up` : '–'} when ready · grip/ray ${n.rayDeg !== null ? `${Math.round(n.rayDeg)}°` : '–'}`, LINE_CHARS));
  const gl = n.officialsFallback ? ' · GL officials static' : '';
  rows.push(clip(n.errors > 0 ? `ERRORS  ${n.errors}${gl} · ${String(n.errLast).replace(/\s+/g, ' ')}` : `ERRORS  none${gl}`, LINE_CHARS));
  rows.push(clip(coachRow(n), LINE_CHARS));
  const edge = edgeRow(n);
  if (edge) rows.push(clip(edge, LINE_CHARS));
  const advice = whatToTry(n);
  const code = formatCode(encodeReport(n));
  const status = `Code ${code} · ${Math.round(n.minutes)} min${n.won + n.lost > 0 ? ` · points ${n.won}–${n.lost}` : ''}`;
  const mins = Math.round(n.minutes);
  const headline = mins >= 1 ? `${mins} min this session` : 'Under a minute so far';
  return { rows, tryLine: `Try: ${advice}`, code, status, headline, summary: summaryRows(n), numbers: n };
}

// ------------------------------------------------------------------ code --
// 50 bits, most significant first (widths in bits):
//   version 2 · serve hit % 4 · tosses 3 · returns hit % 4 · return balls 3 ·
//   main miss 3 · its timing 2 · Auto-move arrived % 3 · carries 2 · frame
//   rate 2 · late frames 3 · errors 2 · tracking lost 3 · points won % 4 ·
//   (perf pass 8) the graphics tier at the end 2 · what limited the frames 3 ·
//   the most of the light path 3 · the smallest view 2
export const CODE_FIELDS = Object.freeze([
  ['version', 2],
  ['serveHit', 4],
  ['tosses', 3],
  ['returnHit', 4],
  ['returns', 3],
  ['mainMiss', 3],
  ['timing', 2],
  ['arrived', 3],
  ['carries', 2],
  ['hz', 2],
  ['late', 3],
  ['errors', 2],
  ['lost', 3],
  ['won', 4],
  ['tier', 2],
  ['limit', 3],
  ['light', 3],
  ['view', 2],
]);
const V1 = CODE_FIELDS.slice(0, 14); // (version 1: 40 bits, eight characters)
export const TIER_CODES = Object.freeze(['–', 'Quality', 'Balanced', 'Performance']);
const LIMITS = Object.freeze(['', 'none', 'GPU', 'CPU', 'notPixels', 'draws']);
export const VIEW_BUCKETS = Object.freeze(['100 %', '90 %', '80 %', 'under 80 %']);
// log-2 buckets: 0, 1, 2-3, 4-7, 8-15, 16-31, 32-63, 64+ (3 bits)
const log2b = (x) => (x <= 0 ? 0 : Math.min(7, Math.floor(Math.log2(x)) + 1));
export const LOG2_RANGES = Object.freeze(['0', '1', '2-3', '4-7', '8-15', '16-31', '32-63', '64+']);
const frac = (a, b, max) => (b > 0 ? Math.max(0, Math.min(max, Math.round((max * a) / b))) : 0);
export const HZ_BUCKETS = Object.freeze(['under 60', '60-76', '77-89', '90+']);
export const LATE_BUCKETS = Object.freeze(['0', 'under 1', '1-2', '2-5', '5-10', '10-20', '20-40', '40+']);
export const TIMING_BUCKETS = Object.freeze(['under 75 ms', '75-150 ms', '150-250 ms', '250+ ms']);
export const CARRY_BUCKETS = Object.freeze(['0', '1-9', '10-49', '50+']);
export const ERROR_BUCKETS = Object.freeze(['0', '1', '2-9', '10+']);

function fieldsOf(n) {
  const attempts = n.contacts + n.missed;
  const missIdx = n.blocked >= 3 && n.blocked >= n.serveHit && n.blocked >= n.missed ? 7 : n.mainMiss ? MISS_KINDS.indexOf(n.mainMiss) + 1 : 0;
  const ms = n.mainMiss === 'early' ? n.earlyMs : n.mainMiss === 'late' ? n.lateMs : null;
  const hz = n.hz === null ? 0 : n.hz < 60 ? 0 : n.hz < 77 ? 1 : n.hz < 90 ? 2 : 3;
  const l = n.late;
  const late = l === null || l <= 0 ? 0 : l < 1 ? 1 : l < 2 ? 2 : l < 5 ? 3 : l < 10 ? 4 : l < 20 ? 5 : l < 40 ? 6 : 7;
  return {
    version: REPORT_VERSION,
    serveHit: frac(n.serveHit, n.tosses, 15),
    tosses: log2b(n.tosses),
    returnHit: frac(n.contacts, attempts, 15),
    returns: log2b(attempts),
    mainMiss: missIdx,
    timing: ms === null ? 0 : ms < 75 ? 0 : ms < 150 ? 1 : ms < 250 ? 2 : 3,
    arrived: frac(n.arrived, n.carries, 7),
    carries: n.carries <= 0 ? 0 : n.carries < 10 ? 1 : n.carries < 50 ? 2 : 3,
    hz,
    late,
    errors: n.errors <= 0 ? 0 : n.errors === 1 ? 1 : n.errors < 10 ? 2 : 3,
    lost: log2b(n.regains),
    won: frac(n.won, n.won + n.lost, 15),
    tier: n.tier ? TIER_CODES.findIndex((t) => t[0] === n.tier.at(-1)) & 3 : 0,
    limit: Math.max(0, LIMITS.indexOf(n.limit)),
    light: n.light,
    view: n.scale > 0.95 ? 0 : n.scale > 0.85 ? 1 : n.scale > 0.78 ? 2 : 3,
  };
}

// The 50-bit value (a Number: exact below 2^53) for report numbers.
export function encodeReport(n) {
  const f = fieldsOf(n);
  let v = 0;
  for (const [k, bits] of CODE_FIELDS) v = v * 2 ** bits + (f[k] & (2 ** bits - 1));
  return v;
}

// "XXXX-XXXX-XX" (Crockford base 32, 10 characters).
export function formatCode(v) {
  let s = '';
  for (let i = 0; i < 10; i++) {
    s = B32[v % 32] + s;
    v = Math.floor(v / 32);
  }
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

// A code back to its fields (and their meanings). Accepts lower case, the
// dash or not, and Crockford's look-alikes (O -> 0, I / L -> 1).
export function decodeReportCode(code) {
  const s = String(code || '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{8}(?:[0-9A-HJKMNP-TV-Z]{2})?$/.test(s)) return null;
  const list = s.length === 8 ? V1 : CODE_FIELDS;
  let v = 0;
  for (const ch of s) v = v * 32 + B32.indexOf(ch);
  const f = {};
  for (let i = list.length - 1; i >= 0; i--) {
    const [k, bits] = list[i];
    f[k] = v % 2 ** bits;
    v = Math.floor(v / 2 ** bits);
  }
  const miss = f.mainMiss === 0 ? 'none' : f.mainMiss === 7 ? 'toss blocked (grip held)' : MISS_KINDS[f.mainMiss - 1];
  return {
    fields: f,
    text: {
      version: f.version,
      'serve hit / tosses': `${Math.round((100 * f.serveHit) / 15)} % of ${LOG2_RANGES[f.tosses]} tosses`,
      'returns hit': `${Math.round((100 * f.returnHit) / 15)} % of ${LOG2_RANGES[f.returns]} balls`,
      'main miss': miss,
      'its timing (median)': TIMING_BUCKETS[f.timing],
      'Auto-move arrived': `${Math.round((100 * f.arrived) / 7)} % of ${CARRY_BUCKETS[f.carries]} carries`,
      'frame rate': `${HZ_BUCKETS[f.hz]} Hz`,
      'late frames': `${LATE_BUCKETS[f.late]} %`,
      errors: ERROR_BUCKETS[f.errors],
      'tracking lost': LOG2_RANGES[f.lost],
      'points won': `${Math.round((100 * f.won) / 15)} %`,
      ...(list === V1 ? {} : { 'tier at the end': TIER_CODES[f.tier], 'what limited it': LIMIT_WORDS[LIMITS[f.limit]] || '–', 'light path, at most': `${f.light}`, 'smallest view': VIEW_BUCKETS[f.view] }),
    },
  };
}

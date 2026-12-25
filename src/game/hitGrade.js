// How a contact of yours should read (polish pass 2: "a clean hit is
// unmistakable, a mishit reads immediately"), one answer for the sound
// (audio.js hit), the hand (presenter: the haptic's pattern) and the eye
// (hitFlash, impactFx, the drawn ball's squash).
//
// On Easy every swing in reach is resolved at the sweet spot (easyHit.js), so
// the impact alone said "clean" even when the game had to bring the ball
// 80 cm to the strings. The distance it was brought (assist.snap, m) says how
// near the middle you really were: reach() is 0 up to REACH.from (the club
// player's rally contacts are 5-27 cm: at most a trace of it) and 1 from REACH.to. The hit itself is
// untouched (Easy's zone, its aim and the ball's flight are as they were):
// only what you hear, feel and see changes.
// (9 of 10 pass) Half of a novice's hits were "fetched" then: half of the first match sounded wrong. Between ~0.42 m and
// `fetched` m a hit is 'near' now: the clean hit's own sound without its crack and with half its body, the hand's
// ordinary tap; the dull one is for the ball Easy really had to fetch (a fifth of a novice's).
// What you hear in between (audio.js) is gradual: the clean pop's brightness gives way to the duller strings from
// `soften` m, wholly at `softened`, and the level falls with it, by `db` there; a fetched ball is plainly the quieter, duller one.
export const SOFTEN = Object.freeze({ soften: 0.3, softened: 0.66, db: -3.5 });
export function soften(e) {
  const a = e && e.human ? e.assist : null;
  if (!a || !(a.snap > SOFTEN.soften) || a.converted) return 0;
  return Math.min(1, (a.snap - SOFTEN.soften) / (SOFTEN.softened - SOFTEN.soften));
}

export const REACH = Object.freeze({ from: 0.2, to: 0.5, dull: 0.8, fetched: 0.62 }); // (audit pass: was 0.3 .. 0.7, dull from 0.5: a ball fetched 0.45 m sounded clean; now the duller sound starts at ~0.42 m)

// 0 (met by the strings) .. 1 (fetched from REACH.to m away or more); 0 off Easy.
export function reach(e) {
  const a = e && e.human ? e.assist : null;
  if (!a || !(a.snap > REACH.from) || a.converted) return 0;
  const u = Math.min(1, (a.snap - REACH.from) / (REACH.to - REACH.from));
  return u * u * (3 - 2 * u);
}

// 'clean' | 'near' (a little off your racket: it still sounds a good hit) | 'reach' (Easy fetched it) | 'off' (off-centre strings) | 'rescue' (a near miss turned into a hit) | 'frame'
export function hitGrade(e) {
  const a = e.assist;
  if (a && (a.kind === 'rescue' || a.converted)) return 'rescue';
  if (e.quality === 'frame' || e.quality === 'throat' || e.quality === 'handle') return 'frame';
  if (e.quality === 'strings' && (e.offCentre || 0) > 0.06) return 'off';
  return !(reach(e) >= REACH.dull) ? 'clean' : a.snap < REACH.fetched ? 'near' : 'reach';
}

// The hand's pattern for a fetched ball: one soft, longer thud in place of
// the clean hit's crisp tap (as impactHaptics' for a rescued near miss).
// intensity: the impact's own peak (0..1).
export function reachPulses(intensity) {
  return [0, 0.25 + 0.2 * Math.max(0, Math.min(1, intensity)), 85]; // (half a clean tap's strength, twice its length)
}

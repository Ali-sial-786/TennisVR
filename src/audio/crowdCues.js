// The crowd's reactions to how a point ended, on top of the game's own
// applause (which already scales with the rally length, the shot and the
// moment: game.js 'crowd' events). A show-court crowd also:
//   - goes "ooh" at a near miss: a ball out by a few centimetres (and, a
//     little, a first serve that just missed);
//   - goes "ooh" at a huge ace;
//   - lets out an "aww" (the groan) when a long rally ends on an error.
// The presenter asks on each 'decision' event and plays what comes back with
// GameAudio.crowd(kind, level). Pure, allocation-free (one scratch object).

export const NEAR_MISS_M = 0.12; // out by up to this much: "ooh"
export const NEAR_MISS_SERVE_M = 0.05;
export const BIG_ACE_KMH = 195;
export const LONG_RALLY = 9;

const out = { kind: '', level: 0 };

// e: the game's 'decision' event ({decision: {type, reason, call, winner},
// rallyLength, margin: m inside the line (+) or out (-), or null}).
// lastServeKmh: the speed of the serve that started the point.
// Returns {kind: 'ooh' | 'groan', level 0..1} (reused) or null.
export function pointReaction(e, lastServeKmh = 0) {
  const d = e && e.decision;
  if (!d) return null;
  const m = Number.isFinite(e.margin) ? e.margin : null;
  if (d.type === 'fault') {
    if (m !== null && m < 0 && -m <= NEAR_MISS_SERVE_M && e.serveNumber !== 2) return set('ooh', 0.3);
    return null;
  }
  if (d.type !== 'point') return null;
  if (m !== null && m < 0 && -m <= NEAR_MISS_M) return set('ooh', 0.5 + 0.4 * (1 + m / NEAR_MISS_M));
  if (d.reason === 'ace' && lastServeKmh >= BIG_ACE_KMH) return set('ooh', 0.55);
  if ((e.rallyLength || 0) >= LONG_RALLY && (d.call === 'NET' || d.call === 'OUT')) return set('groan', Math.min(0.8, 0.4 + 0.03 * e.rallyLength));
  return null;
}

function set(kind, level) {
  out.kind = kind;
  out.level = level;
  return out;
}

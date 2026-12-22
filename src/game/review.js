// Electronic line review: the player's challenge, the opponent's, and what
// the review finds. Pure logic (no three.js, no DOM): it runs in Node tests.
//
// The line judges (referee.js) call a bounce from the ball's CENTRE: in when
// it lies within the outer edge of the line plus LINE_TOLERANCE (3 cm), a
// fixed allowance for the ball's footprint. The review measures the real
// footprint instead, from the bounce the simulator actually flew:
//
//   - across the direction of travel the footprint is the contact patch of a
//     compressed ball: depth d = v_n * TAU (TAU = sqrt(m / k) = 1.3 ms, a
//     ball stiffness of ~34 kN/m at rally impact speeds), half-width
//     b = sqrt(2 R d - d^2): ~1.9 cm for a 4 m/s vertical impact, ~2.3 cm for
//     a rally ball (6.7 m/s), ~2.6 cm for a hard serve;
//   - along it the patch is dragged over the court for the contact time
//     (4.5 ms): the mark is the envelope of a patch that grows and shrinks
//     (r(t) = b sqrt(sin(pi t / tc))) while its centre moves at the ball's
//     horizontal speed, so a 20 m/s rally ball leaves a ~9 cm long, 4.5 cm
//     wide mark, a 35 m/s serve ~13 cm long. The bounce point the simulator
//     reports (centre at one radius above the court) is taken as the middle
//     of the contact.
//   - a ball is IN when any part of that footprint touches the line (the
//     line is part of the court it bounds), measured as the distance between
//     the footprint's edge and the line's outer edge (an ellipse sampled at
//     96 points: well under 0.1 mm of error).
//
// So the two can disagree, as real line judges and Hawk-Eye do: a ball
// skidding long on a baseline can be called out (centre 3-4.5 cm beyond the
// line) when its mark still touches it, and a ball landing just wide of a
// sideline can be called in (centre 2.3-3 cm beyond) when its narrower
// footprint misses. Nothing here ever changes a call by itself: only a
// challenge (or nothing: the call stands).
//
// Rules (ITF Rules of Tennis, electronic review procedures, as played on the
// ATP and WTA tours):
//   - a player may challenge a line call that ended the point, or a serve
//     fault, at once (an offer of REVIEW.offer s). Here: a bounce whose
//     centre is within REVIEW.window (10 cm) of the judged edge, called
//     against the player: their own shot called OUT, their serve called a
//     FAULT, or the opponent's shot called IN when it beat them (an ace or a
//     winner they never touched; a ball you played on can't be challenged);
//   - three incorrect challenges per player per set, plus one more in a
//     tiebreak; a correct challenge costs nothing; unused ones don't carry over;
//     the short formats (round 7, score.js FORMATS): Quick's 4-game set two
//     (plus one in its tiebreak), a Tiebreak-only match two in all
//     (REVIEW.perFormat; our own numbers, not a rule);
//   - the outcome when a call is overturned:
//       * a ball called OUT (or FAULT) shown IN: the call stopped play, so
//         the point is replayed, unless the shot was a clear winner the
//         opponent could not have reached (CLEAR below): then the hitter
//         wins it (a serve: an ace). A replayed point starts again with a
//         first serve (it is the whole point that is replayed). A serve
//         that clipped the net on its way (referee.letPending at the
//         bounce) and is shown in is a let instead: the same serve number
//         again, the fault taken back;
//       * a ball called IN shown OUT: the right call is applied as if it had
//         been made: the hitter loses the point (a return: a service winner;
//         a first serve becomes a fault and the second serve follows; a
//         second serve, a double fault).
//   - the opponent (CPU) challenges only very close calls (REVIEW.aiWindow),
//     more often when the review would prove it right; it never plays
//     differently because of it.
//   - on the Easy play style the prompt is simple and never holds play:
//     only your own challenge, offered for REVIEW.easyOffer s inside the
//     usual pause after the point (no CPU challenges, no automatic replays);
//     a replay plays only when you press A / X.
//   - with "Replay close calls" on, a call within REVIEW.autoWindow that
//     nobody challenged is shown anyway (the call stands whatever it shows,
//     as on television).
//
// The point's score waits for the review: a challengeable point's line call
// is made at once, its score when the offer has passed (or the review is
// over), as a chair umpire waits for a challenge before calling the score.
import { NEAR, FAR, other, COURT, BALL } from '../core/constants.js';
import { serviceBox, LINE_TOLERANCE } from './referee.js';
import { seedDoubles } from '../core/shape.js';

export const REVIEW = Object.freeze({
  window: 0.1, // m: a call this close (ball centre to the judged edge) can be challenged
  autoWindow: 0.03, // m: "Replay close calls" shows calls this close by itself
  perSet: 3, // incorrect challenges per player per set
  tiebreakBonus: 1, // ... plus one in a tiebreak
  // the short formats: [per set, the tiebreak's bonus] (the others: perSet, tiebreakBonus)
  perFormat: Object.freeze({ quick: Object.freeze([2, 1]), tiebreak: Object.freeze([2, 0]) }),
  offer: 3.2, // s the player has to challenge (A / X)
  easyOffer: 2.0, // ... on the Easy play style: inside the usual pause after a point, so it never holds play (round 8: 1.5 -> 2.0 s, the challenge is a 0.5 s hold now: main.js okButton)
  // s after the offer: on Easy an A / X press counts only from here. The line
  // call shows first and "CHALLENGE?" replaces it after the caption's minimum
  // hold (callout.js MIN_HOLD, 0.45 s), so this is 0.25 s after the prompt
  // appears: a press meant for something else is not a challenge
  easyMinPress: 0.7,
  aiThink: [0.8, 1.4], // s before the CPU decides
  aiWindow: 0.05, // m: the CPU only challenges calls this close
  aiChanceRight: 0.75, // ... how often when the review will prove it right
  aiChanceWrong: 0.22, // ... and when it will not (scaled down with the distance)
  reveal: 4.6, // s from the challenge to the verdict (the replay's length)
  after: 2.2, // s from the verdict to the next point (a game adds its own pause)
  sayDelay: 1.1, // s from the verdict to the score call
  tau: 0.0013, // s: compression depth per m/s of vertical impact speed (sqrt(m/k))
  contactTime: 0.0045, // s the ball is on the court
  minHalfWidth: 0.006, // m
  samples: 96, // points round the footprint's edge
});

// A clear winner: the receiver, from where they stood at the bounce, could
// not have got a racket on the ball within CLEAR.tMax s: at time t they cover
// reach + speed * (t - react) metres; the ball's ground track is the bounce
// point plus its horizontal velocity after the bounce times t (no drag: a
// slower real ball makes the test a little generous to the hitter).
export const CLEAR = Object.freeze({ reach: 1.25, speed: 6.0, react: 0.2, tMax: 1.0, dt: 0.02 });

const R = BALL.radius;

// The region a bounce had to land in: {xMin, xMax, zMin, zMax} to the outer
// edges of its lines, the net side open (a ball that never crossed is a
// 'net' call, not a line call).
//   opts: {service: {server, serveSide}} or {side: NEAR | FAR}
export function callRegion(opts, out = {}) {
  if (opts.service) {
    const b = serviceBox(opts.service.server, opts.service.serveSide);
    out.xMin = b.xMin;
    out.xMax = b.xMax;
    if (b.zMax === 0) {
      out.zMin = b.zMin;
      out.zMax = Infinity;
    } else {
      out.zMin = -Infinity;
      out.zMax = b.zMax;
    }
    out.service = true;
    return out;
  }
  out.xMin = -COURT.singlesHalf;
  out.xMax = COURT.singlesHalf;
  out.zMin = opts.side === FAR ? -COURT.halfLength : -Infinity;
  out.zMax = opts.side === FAR ? Infinity : COURT.halfLength;
  out.service = false;
  return out;
}

// Signed distance from (x, z) to the region, + inside (to the nearest edge),
// - outside (to the region), grown by `grow` m on every side.
export function regionDistance(x, z, r, grow = 0) {
  const dx = Math.max(r.xMin - grow - x, x - r.xMax - grow);
  const dz = Math.max(r.zMin - grow - z, z - r.zMax - grow);
  if (dx <= 0 && dz <= 0) return -Math.max(dx, dz);
  const ox = dx > 0 ? dx : 0;
  const oz = dz > 0 ? dz : 0;
  return -Math.sqrt(ox * ox + oz * oz);
}

// The line judge's margin: the ball centre against the edge + LINE_TOLERANCE
// (the same in / out as referee.isIn away from the net).
export const judgedMargin = (x, z, r) => regionDistance(x, z, r, LINE_TOLERANCE);

// The footprint of a bounce (see the header): {x, z, a (half-length along
// the travel), b (half-width), ux, uz (unit travel direction)}.
// vin / vout: the velocity just before / after the bounce ({x, y, z}).
export function footprint(x, z, vin, vout, out = {}) {
  const vn = Math.abs(vin.y);
  const d = Math.min(0.5 * R, vn * REVIEW.tau);
  const b = Math.max(REVIEW.minHalfWidth, Math.sqrt(Math.max(0, 2 * R * d - d * d)));
  const hx = 0.5 * (vin.x + (vout ? vout.x : vin.x));
  const hz = 0.5 * (vin.z + (vout ? vout.z : vin.z));
  const vh = Math.sqrt(hx * hx + hz * hz);
  const tc = REVIEW.contactTime;
  let a = b;
  for (let k = 0; k <= 24; k++) {
    const t = tc * (0.5 + (0.5 * k) / 24);
    const s = Math.sin((Math.PI * t) / tc);
    const reach = vh * (t - 0.5 * tc) + b * Math.sqrt(s > 0 ? s : 0);
    if (reach > a) a = reach;
  }
  out.x = x;
  out.z = z;
  out.a = a;
  out.b = b;
  out.ux = vh > 1e-6 ? hx / vh : 0;
  out.uz = vh > 1e-6 ? hz / vh : 1;
  return out;
}

// How the footprint lies against the region: > 0 it overlaps the court (by
// up to that much past the line's outer edge), < 0 it misses by that much.
// IN when >= 0: touching the line is in.
export function footprintGap(fp, r) {
  let best = regionDistance(fp.x, fp.z, r);
  const n = REVIEW.samples;
  const wx = -fp.uz;
  const wz = fp.ux;
  for (let i = 0; i < n; i++) {
    const th = (2 * Math.PI * i) / n;
    const c = Math.cos(th) * fp.a;
    const s = Math.sin(th) * fp.b;
    const d = regionDistance(fp.x + c * fp.ux + s * wx, fp.z + c * fp.uz + s * wz, r);
    if (d > best) best = d;
  }
  return best;
}

// Which line a bounce at (x, z) was judged against: the nearest finite edge.
// {axis: 'x' (a line along z, at x = value) | 'z', value, outward (+1 / -1:
// the out side), name}
export function judgedLine(x, z, r, out = {}) {
  let best = Infinity;
  const edge = (axis, value, outward, name) => {
    if (!Number.isFinite(value)) return;
    const d = Math.abs((axis === 'x' ? x : z) - value);
    if (d < best) {
      best = d;
      out.axis = axis;
      out.value = value;
      out.outward = outward;
      out.name = name;
    }
  };
  const xName = (v) => (Math.abs(Math.abs(v) - COURT.singlesHalf) < 1e-6 ? 'sideline' : 'centre line');
  edge('x', r.xMin, -1, xName(r.xMin));
  edge('x', r.xMax, 1, xName(r.xMax));
  edge('z', r.zMin, -1, r.service ? 'service line' : 'baseline');
  edge('z', r.zMax, 1, r.service ? 'service line' : 'baseline');
  return out;
}

// Could the player at (px, pz) not have reached the ball after its bounce at
// (x, z) leaving with velocity vout? (see CLEAR)
export function clearWinner(x, z, vout, px, pz) {
  for (let t = 0; t <= CLEAR.tMax + 1e-9; t += CLEAR.dt) {
    const bx = x + vout.x * t;
    const bz = z + vout.z * t;
    const d = Math.sqrt((bx - px) * (bx - px) + (bz - pz) * (bz - pz));
    if (d <= CLEAR.reach + CLEAR.speed * Math.max(0, t - CLEAR.react)) return false;
  }
  return true;
}

// The whole review of one bounce. Returns {in, gap, called, overturned,
// fp, line} where called is the line judge's call ('IN' | 'OUT').
export function reviewBounce(bounce, region, out = {}) {
  const fp = footprint(bounce.x, bounce.z, bounce.vin, bounce.vout, out.fp || {});
  const gap = footprintGap(fp, region);
  out.fp = fp;
  out.gap = gap;
  out.in = gap >= 0;
  out.called = judgedMargin(bounce.x, bounce.z, region) >= 0 ? 'IN' : 'OUT';
  out.overturned = out.in !== (out.called === 'IN');
  out.line = judgedLine(bounce.x, bounce.z, region, out.line || {});
  return out;
}

// ----------------------------------------------------------- ball trail --

// The last few seconds of the ball's flight for the replay: a ring buffer
// of (t, x, y, z) samples in one Float32Array (push allocates nothing), and
// a fixed-size clip the replay plays from, copied out of the ring around a
// bounce (also allocation-free).
export class BallTrail {
  constructor(capacity = 256) {
    this.capacity = capacity;
    this.data = new Float32Array(capacity * 4);
    this.head = 0; // next write
    this.count = 0;
  }

  clear() {
    this.head = 0;
    this.count = 0;
  }

  // t: seconds (game time). Samples must come in time order; a sample at or
  // before the last one replaces it (a bounce sample inserted on the frame).
  push(t, x, y, z) {
    if (this.count > 0) {
      const last = ((this.head - 1 + this.capacity) % this.capacity) * 4;
      if (t <= this.data[last]) {
        if (t < this.data[last] - 0.5) this.clear(); // time went back (a new game): start over
        else {
          // keep time order: drop the newer sample
          this.head = (this.head - 1 + this.capacity) % this.capacity;
          this.count--;
        }
      }
    }
    const i = this.head * 4;
    const d = this.data;
    d[i] = t;
    d[i + 1] = x;
    d[i + 2] = y;
    d[i + 3] = z;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
  }

  // The time of the oldest / newest sample (NaN when empty).
  get oldest() {
    return this.count ? this.data[((this.head - this.count + this.capacity) % this.capacity) * 4] : NaN;
  }

  get newest() {
    return this.count ? this.data[((this.head - 1 + this.capacity) % this.capacity) * 4] : NaN;
  }

  // Copy the samples with t0 <= t <= t1, oldest first, into clip.data
  // (a Float32Array of capacity * 4 floats); returns clip.n.
  copyWindow(t0, t1, clip) {
    const d = this.data;
    const out = clip.data;
    const max = out.length >> 2;
    let n = 0;
    for (let k = this.count; k >= 1 && n < max; k--) {
      const i = ((this.head - k + this.capacity) % this.capacity) * 4;
      const t = d[i];
      if (t < t0 || t > t1) continue;
      const o = n * 4;
      out[o] = t;
      out[o + 1] = d[i + 1];
      out[o + 2] = d[i + 2];
      out[o + 3] = d[i + 3];
      n++;
    }
    clip.n = n;
    return n;
  }
}

// A replay clip: n samples (t, x, y, z) and the bounce in them.
export function makeClip(capacity = 256) {
  // (round 9: the times and the bounce point doubles from the start, src/core/shape.js)
  return seedDoubles({ data: new Float32Array(capacity * 4), n: 0, bounceT: 0, bx: 0, by: 0, bz: 0, valid: false }, ['bounceT', 'bx', 'by', 'bz']);
}

// A clip from the bounce's own velocities when nothing was recorded (a
// test, or a bounce the trail missed): a drag-free arc in and out.
export function syntheticClip(clip, bounce, before = 1.0, after = 0.3, steps = 48) {
  const out = clip.data;
  const max = out.length >> 2;
  const n = Math.min(max, steps);
  const g = 9.81;
  for (let k = 0; k < n; k++) {
    const t = -before + ((before + after) * k) / (n - 1);
    const v = t < 0 ? bounce.vin : bounce.vout;
    const o = k * 4;
    out[o] = t;
    out[o + 1] = bounce.x + v.x * t;
    out[o + 2] = R + v.y * t - 0.5 * g * t * t;
    out[o + 3] = bounce.z + v.z * t;
  }
  clip.n = n;
  clip.bounceT = 0;
  clip.bx = bounce.x;
  clip.by = R;
  clip.bz = bounce.z;
  clip.valid = true;
  return clip;
}

// ------------------------------------------------------- the challenges --

const _region = {};
const _line = {};

// The game's line review. TennisGame owns one and calls it from four places:
// noteBounce (every live bounce), onDecision (every decision), update (each
// frame of 'pointOver') and challenge (A / X, or the CPU). It holds the
// point while an offer or a review runs, and settles it through the game's
// own methods (_scorePoint, the serve number, _next).
export class LineReview {
  // opts: {enabled, autoReplay, rng (the CPU's challenge choices: never the
  // game's own generator, so play is unchanged)}
  constructor(game, { enabled = false, autoReplay = false, rng = Math.random } = {}) {
    this.game = game;
    this.enabled = !!enabled;
    this.autoReplay = !!autoReplay;
    this.rng = rng;
    this.wrong = { near: 0, far: 0 }; // incorrect challenges this set
    this.made = { near: 0, far: 0 }; // this match
    this.won = { near: 0, far: 0 };
    this._set = 0;
    // the last first bounce of a shot (the one a line judge called)
    this.noted = { valid: false, x: 0, y: 0, z: 0, vin: { x: 0, y: 0, z: 0 }, vout: { x: 0, y: 0, z: 0 }, hitter: NEAR, serve: false, serveNumber: 1, server: NEAR, serveSide: 'deuce', rally: 0, time: 0, letPending: false, near: { x: 0, z: 0 }, far: { x: 0, z: 0 } };
    this.phase = 'idle'; // 'idle' | 'offer' | 'review'
    this.held = null; // the point (or fault) waiting for the review
    this.result = null;
    this.t = 0;
  }

  reset() {
    this.wrong.near = this.wrong.far = 0;
    this.made.near = this.made.far = 0;
    this.won.near = this.won.far = 0;
    this._set = 0;
    this.noted.valid = false;
    this.phase = 'idle';
    this.held = null;
    this.result = null;
  }

  // Holding the point (an offer or a review is running)?
  get busy() {
    return this.phase !== 'idle';
  }

  // Challenges this side has left in this set (+1 in a tiebreak).
  left(side) {
    const s = this.game.score;
    if (!s) return REVIEW.perSet;
    const n = s.completedSets.length;
    if (n !== this._set) {
      this._set = n;
      this.wrong.near = this.wrong.far = 0;
    }
    const f = REVIEW.perFormat[s.format];
    return Math.max(0, (f ? f[0] : REVIEW.perSet) + (s.isTiebreak ? (f ? f[1] : REVIEW.tiebreakBonus) : 0) - this.wrong[side]);
  }

  // The Easy play style: a simple prompt that never holds play.
  get simple() {
    return this.game.assist === 'easy';
  }

  // Can `side` challenge right now (an offer is open to it)?
  canChallenge(side) {
    return this.phase === 'offer' && !!this.held && this.held.challenger === side && !this.held.auto;
  }

  // A live bounce (before the referee sees it). The first bounce after a
  // hit is the one a line judge calls; its data is kept for a review.
  noteBounce(e, referee) {
    if (!referee || referee.bounces !== 0 || !referee.lastHitter) return;
    const g = this.game;
    const n = this.noted;
    n.valid = true;
    n.x = e.position.x;
    n.y = e.position.y;
    n.z = e.position.z;
    const vi = e.velocityIn || e.velocity;
    n.vin.x = vi.x;
    n.vin.y = vi.y;
    n.vin.z = vi.z;
    n.vout.x = e.velocity.x;
    n.vout.y = e.velocity.y;
    n.vout.z = e.velocity.z;
    n.hitter = referee.lastHitter;
    n.serve = referee.phase === 'serveFlight';
    n.serveNumber = referee.serveNumber;
    n.server = referee.server;
    n.serveSide = referee.serveSide;
    // a serve that clipped the net on its way: shown in by a review, it is a let, not an ace
    n.letPending = n.serve && !!referee.letPending;
    n.rally = referee.rallyLength;
    n.time = g.time;
    const near = g.nearIsHuman ? g.headWorld : g.nearAI.pose.position;
    n.near.x = near.x;
    n.near.z = near.z;
    n.far.x = g.far.pose.position.x;
    n.far.z = g.far.pose.position.z;
  }

  // The region the noted bounce had to land in.
  _region(n, out) {
    return n.serve ? callRegion({ service: { server: n.server, serveSide: n.serveSide } }, out) : callRegion({ side: other(n.hitter) }, out);
  }

  // A decision was made (TennisGame._decide, match mode only). Returns true
  // if the game must hold the point's score (an offer or a replay follows).
  onDecision(d, rallyLength, closeSub) {
    this.phase = 'idle';
    this.held = null;
    const g = this.game;
    const n = this.noted;
    if (!this.enabled || g.mode !== 'match' || !n.valid || n.rally !== rallyLength) return false;
    let called = null;
    if (d.type === 'fault' && d.reason === 'out' && n.serve) called = 'OUT';
    else if (d.type === 'point' && d.reason === 'double-fault' && d.detail === 'out' && n.serve) called = 'OUT';
    else if (d.type === 'point' && d.call === 'OUT' && (d.reason === 'out' || d.reason === 'service-winner') && !n.serve) called = 'OUT';
    else if (d.type === 'point' && (d.reason === 'ace' || d.reason === 'winner') && d.winner === n.hitter) called = 'IN';
    if (!called) return false;
    // the bounce must be the one this decision is about: a call made now (OUT), or the shot that beat the player (IN)
    if (called === 'OUT' && Math.abs(g.time - n.time) > 1e-6) return false;
    const region = this._region(n, _region);
    const margin = judgedMargin(n.x, n.z, region);
    if ((called === 'OUT') !== margin < 0 || Math.abs(margin) >= REVIEW.window) return false;
    const challenger = called === 'OUT' ? n.hitter : other(n.hitter);
    const human = g.nearIsHuman && challenger === NEAR;
    // Easy: only yours, offered inside the usual pause; no CPU challenges, no automatic replays
    const simple = this.simple;
    const canChallenge = this.left(challenger) > 0 && (human || !simple);
    const auto = !simple && this.autoReplay && Math.abs(margin) < REVIEW.autoWindow;
    if (!canChallenge && !auto) return false;
    const review = reviewBounce({ x: n.x, z: n.z, vin: n.vin, vout: n.vout }, region, {});
    this.held = {
      d,
      kind: d.type, // 'fault' | 'point'
      rallyLength,
      closeSub,
      called,
      margin,
      challenger,
      human,
      hitter: n.hitter,
      serve: n.serve,
      serveNumber: n.serveNumber,
      server: n.server,
      letPending: n.letPending,
      bounce: { x: n.x, y: n.y, z: n.z, vin: { ...n.vin }, vout: { ...n.vout }, time: n.time },
      region: { ...region },
      review,
      receiverAt: { ...(n.hitter === NEAR ? n.far : n.near) },
      auto: false,
      canChallenge,
      autoAfter: auto,
      aiAt: 0,
      simple,
      offer: simple ? REVIEW.easyOffer : REVIEW.offer,
    };
    this.result = null;
    this.phase = 'offer';
    this.t = 0;
    if (canChallenge) {
      const h = this.held;
      if (!human) {
        const [a, b] = REVIEW.aiThink;
        h.aiAt = a + (b - a) * this.rng();
      }
      g._emit({ type: 'challengeOffer', by: challenger, human, simple, seconds: human ? h.offer : h.aiAt, left: this.left(challenger), call: called, line: review.line.name });
    }
    return true;
  }

  // Each frame of 'pointOver' (after the game's clock moved). Returns true
  // while the point is held.
  update(dt) {
    if (this.phase === 'idle') return false;
    this.t += dt;
    const h = this.held;
    if (this.phase === 'offer') {
      if (h.canChallenge && !h.human) {
        if (this.t >= h.aiAt) {
          if (this._aiWants(h)) this._begin(h.challenger, false);
          else this._expire();
        }
      } else if (!h.canChallenge || this.t >= h.offer) this._expire();
      return this.phase !== 'idle';
    }
    if (this.phase === 'review' && this.t >= REVIEW.reveal) this._resolve();
    return this.phase !== 'idle';
  }

  // Does the CPU challenge? Only very close calls; more often when it is right.
  _aiWants(h) {
    const m = Math.abs(h.margin);
    if (m >= REVIEW.aiWindow) return false;
    const close = 1 - m / REVIEW.aiWindow;
    const p = h.review.overturned ? REVIEW.aiChanceRight : REVIEW.aiChanceWrong * close;
    return this.rng() < p;
  }

  // A / X (or the CPU): challenge the call on offer. During a replay, A / X
  // skips to the verdict. Returns true if something happened.
  challenge(side = NEAR) {
    if (this.phase === 'review') {
      if (side === NEAR && this.game.nearIsHuman && this.t < REVIEW.reveal - 0.3) {
        this.t = REVIEW.reveal; // skip the replay: the verdict next frame
        return true;
      }
      return false;
    }
    if (!this.canChallenge(side)) return false;
    if (this.held.simple && this.t < REVIEW.easyMinPress) return false; // too soon to be an answer to the prompt
    this._begin(side, false);
    return true;
  }

  // (round 8 integration) the offer declined (Easy: a tap of A / X skips the wait instead of challenging)
  decline() {
    if (this.phase !== 'offer') return false;
    this._expire();
    return true;
  }

  // The offer ran out with nobody challenging.
  _expire() {
    const h = this.held;
    // the prompt goes with the offer (presenter: "CHALLENGE?" is dismissed)
    if (h.canChallenge) this.game._emit({ type: 'challengeClosed', by: h.challenger, human: h.human });
    if (h.autoAfter) {
      this._begin(h.challenger, true);
      return;
    }
    this._settleOriginal();
    this._finish();
  }

  _begin(side, auto) {
    const g = this.game;
    const h = this.held;
    h.auto = auto;
    if (!auto) this.made[side]++;
    this.phase = 'review';
    this.t = 0;
    const r = h.review;
    g._emit({
      type: 'challenge',
      by: side,
      auto,
      human: h.human,
      called: h.called,
      serve: h.serve,
      line: r.line.name,
      bounce: h.bounce,
      footprint: { ...r.fp },
      region: h.region,
      lineEdge: { ...r.line },
      in: r.in,
      gap: r.gap,
      reveal: REVIEW.reveal,
      surface: g.surfaceId,
      left: this.left(side),
    });
    const who = side === NEAR && g.nearIsHuman ? 'YOU' : g.names[side];
    g._board({ info: auto ? `Review · ${h.called === 'OUT' ? 'called out' : 'called in'}` : `Challenge · ${capitalise(who)}`, sub: 'REVIEW' });
    if (!auto) {
      g._emit({ type: 'call', text: 'CHALLENGE', sub: who === 'YOU' ? 'YOU' : String(who).toUpperCase(), tone: 'let', seconds: 1.8 });
      const name = side === NEAR && g.nearIsHuman ? 'Challenge' : `${g.voiceNames[side] || capitalise(who)} is challenging`;
      g._emit({ type: 'say', text: `${name}. The ball was called ${h.called === 'OUT' ? 'out' : 'in'} on the ${r.line.name}.` });
    }
  }

  // The verdict: the call stands or is overturned, and the point goes on.
  _resolve() {
    const g = this.game;
    const h = this.held;
    const r = h.review;
    const side = h.challenger;
    const overturned = !h.auto && r.overturned;
    let outcome = 'stands';
    if (h.auto) outcome = 'shown';
    else if (!overturned) this.wrong[side]++;
    else this.won[side]++;
    const mm = Math.max(1, Math.round(Math.abs(r.gap) * 1000));
    const verdict = r.in ? 'IN' : 'OUT';
    let next = null; // the corrected decision, if any
    if (overturned) {
      if (h.called === 'OUT' && h.serve && h.letPending) {
        // a serve that clipped the net and landed in: a let, at the same serve number
        outcome = 'let';
      } else if (h.called === 'OUT') {
        // the ball was good and the call stopped play
        const at = h.receiverAt;
        if (clearWinner(h.bounce.x, h.bounce.z, h.bounce.vout, at.x, at.z)) {
          outcome = 'award';
          next = { type: 'point', winner: h.hitter, reason: h.serve ? 'ace' : 'winner', call: '', detail: 'review' };
        } else outcome = 'replay';
      } else {
        // called in, shown out: the right call
        outcome = 'corrected';
        if (h.serve) next = h.serveNumber === 1 ? { type: 'fault', reason: 'out', call: 'FAULT' } : { type: 'point', winner: other(h.server), reason: 'double-fault', call: 'DOUBLE FAULT', detail: 'out' };
        else next = { type: 'point', winner: other(h.hitter), reason: h.rallyLength === 2 && h.hitter !== h.server ? 'service-winner' : 'out', call: 'OUT', detail: 'review' };
      }
    }
    const left = this.left(side);
    g._emit({ type: 'review', by: side, auto: h.auto, human: h.human, in: r.in, gap: r.gap, mm, called: h.called, overturned, outcome, left, serve: h.serve, serveNumber: h.serveNumber, server: h.server, line: r.line.name });
    const centreOut = regionDistance(h.bounce.x, h.bounce.z, h.region) < 0;
    const what = r.in ? (centreOut ? 'CLIPS THE LINE' : 'IN THE COURT') : `BY ${mm} MM`;
    const sub = h.auto ? `${what}${r.overturned ? ' · NOT CHALLENGED' : ''}` : `${what} · ${overturned ? 'OVERTURNED' : 'CALL STANDS'}`;
    g._emit({ type: 'call', text: verdict, sub, tone: r.in ? 'good' : 'out', seconds: 2.2 });
    const who = side === NEAR && g.nearIsHuman ? 'You' : capitalise(g.names[side]);
    g._board({ info: `${h.auto ? 'Review' : `Challenge · ${who}`} · ${r.in ? 'in' : `out by ${mm} mm`}`, sub: h.auto ? 'REVIEW' : overturned ? 'OVERTURNED' : 'CALL STANDS' });
    if (h.auto) {
      this._settleOriginal(true);
    } else if (!overturned) {
      g._emit({ type: 'say', text: `The ball was ${r.in ? 'in' : 'out'}. The call stands.` });
      this._settleOriginal(true);
    } else if (outcome === 'let') {
      g._emit({ type: 'say', text: 'Call overturned. Let.' });
      g._emit({ type: 'call', text: 'LET', sub: h.serveNumber === 2 ? 'SECOND SERVE' : 'FIRST SERVE', tone: 'let', seconds: 1.8 });
      if (h.kind === 'fault') g.stats.faults--; // the fault call goes (a double fault was never scored: the score waited)
      g.stats.lets++;
      g.serveNumber = h.serveNumber; // the same serve again
      g._next = 'let';
      g._overTime = g.stateTime + REVIEW.after;
    } else if (outcome === 'replay') {
      g._emit({ type: 'say', text: 'Call overturned. Replay the point.' });
      g._emit({ type: 'call', text: 'REPLAY THE POINT', sub: 'FIRST SERVE', tone: 'let', seconds: 1.8 });
      if (h.kind === 'fault') g.stats.faults--;
      g.serveNumber = 1;
      g._next = 'point';
      g._overTime = g.stateTime + REVIEW.after;
    } else {
      g._emit({ type: 'say', text: next.type === 'point' ? `Call overturned. Point, ${g.voiceNames[next.winner] || capitalise(g.names[next.winner])}.` : 'Call overturned. Fault.' });
      this._applyCorrected(h, next);
    }
    this._finish();
  }

  // The decision as the line judge made it: score the held point (a fault
  // already stands).
  _settleOriginal(afterReview = false) {
    const g = this.game;
    const h = this.held;
    if (h.kind === 'point') {
      const base = g.stateTime;
      const before = g._overTime;
      g._scorePoint(h.d, h.rallyLength, h.closeSub, true);
      if (h.simple && !afterReview) {
        // Easy, not challenged: the pause it would have had anyway (the offer ran inside it)
        g._overTime = Math.max(g._overTime, base + 0.3);
        g._pendingSayAt = Math.max(g._pendingSayAt, base + 0.2);
        return;
      }
      const extra = Math.max(0, g._overTime - before);
      g._overTime = base + (afterReview ? REVIEW.after : 1.4) + extra;
      g._pendingSayAt = base + (afterReview ? REVIEW.sayDelay : 0.3);
    } else {
      g._overTime = Math.max(g._overTime, g.stateTime + (afterReview ? REVIEW.after * 0.75 : h.simple ? 0 : 0.3));
    }
  }

  // An overturned call with a new decision: a point (scored as if it had
  // been called so) or a fault.
  _applyCorrected(h, nd) {
    const g = this.game;
    const base = g.stateTime;
    if (h.kind === 'fault') {
      g.stats.faults--; // the fault call goes
      g.serveNumber = h.serveNumber;
    }
    if (h.serve && h.called === 'IN') g.stats.servesIn--; // that serve was not in after all
    else if (h.serve && h.called === 'OUT' && nd.reason === 'ace') g.stats.servesIn++; // ... or it was in after all (an ace)
    g._emit({ type: 'decision', decision: nd, server: g.server, serveSide: g.serveSide, serveNumber: h.serveNumber, rallyLength: h.rallyLength, margin: h.review.gap, corrected: true });
    if (nd.type === 'fault') {
      g.stats.faults++;
      g.serveNumber = 2;
      g._next = 'second';
      g._emit({ type: 'call', text: 'FAULT', sub: 'SECOND SERVE', tone: 'fault', seconds: 1.4 });
      g._overTime = base + REVIEW.after;
      return;
    }
    g._next = 'point';
    const before = g._overTime;
    g._scorePoint(nd, h.rallyLength, '', false, true); // the verdict already said it ("Call overturned. Point, …"): no second "Out"
    const extra = Math.max(0, g._overTime - before);
    g._overTime = base + REVIEW.after + extra;
    g._pendingSayAt = base + REVIEW.sayDelay;
  }

  _finish() {
    this.phase = 'idle';
    this.held = null;
    this.noted.valid = false;
    this.game._refreshBoard();
  }
}

const capitalise = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1).toLowerCase();

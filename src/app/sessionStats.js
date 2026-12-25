// The headset session's own numbers for the Session report (src/ui/
// sessionReport.js), kept here as plain fields (main.js feeds it every XR
// frame: no allocation, no Map writes) and written into src/game/diag.js
// only when the report is built (the pause menu's report page, at most twice
// a second while it is open) and when the session ends (the landing page's
// copy). Keys: frame.hz (measured), frame.late (% of frames over 1.5x the
// frame budget), body.eye (mean eye height, m), body.floorFix, err.count,
// err.last, session.minutes, points.won / points.lost, pad.left.profile /
// pad.right.profile (inputSource.profiles[0]), pad.hands (bare-hand sources
// seen), and the samples racket.angle (the racket shaft's angle above level
// while you wait between points, deg) and racket.rayDeg (the angle between
// the racket hand's grip and pointer rays, deg).
// Round 6: frame.p95 (the 95th percentile of the XR frame's own CPU time,
// ms: input, logic, presenter and the render call; main.js measures it with
// cpu()) and gfx.tier (the graphics tiers this session ran, first letters,
// e.g. 'Q' or 'Q>B'; main.js sets `tier`). Together with frame.late they
// tell a GPU-bound headset (late frames, CPU p95 well under the frame
// budget) from a CPU-bound one (CPU p95 at or over it).
// Round 8 ("Your session", the player's summary): serve.count (your serves:
// 'serveSpeed' events), serve.in (those that were not a fault, a double
// fault or a let), serve.fastest (km/h), rally.longest (shots).
// Polish pass 2 (the report's GRAPHICS line): interval() takes every XR frame's
// real interval and the JS time of the frame that made it: the average rate,
// the share on time (under 1.5x the refresh interval), the worst 1 %, the
// longest, and of the late ones how many had spent their time in JS (over
// CPU_SHARE of the budget: "CPU") or not (the GPU, or the system: "GPU").
// The first ENTRY_S seconds (the browser's fade, first uploads) and the frame
// after an overlay are left out. change() notes when the tier or the viewport
// scale changed.
import { NEAR } from '../core/constants.js';

const SAMPLE_EVERY = 1; // s between body / controller / racket samples
// the CPU time histogram: CPU_BIN ms bins up to CPU_BINS * CPU_BIN ms (the last bin holds everything above)
const CPU_BIN = 0.25;
const CPU_BINS = 256;
const INT_BIN = 0.5; // the intervals' histogram, ms (up to INT_BINS * INT_BIN; the last bin holds everything above)
const INT_BINS = 400;
const ENTRY_S = 4;
const CPU_SHARE = 0.8;
const GAP_MS = 3000; // longer: the headset was off or the app suspended, not a frame
export const CHANGES_KEPT = 6;

export class SessionStats {
  constructor(diag) {
    this.diag = diag;
    this._cpu = new Uint32Array(CPU_BINS);
    this._int = new Uint32Array(INT_BINS);
    this.reset();
  }

  // A new session: the numbers and the diagnostics start over.
  reset() {
    this.time = 0; // s of session, overlays included
    this.frames = 0; // frames counted for the rate (not under an overlay)
    this.frameTime = 0;
    this.late = 0;
    this.won = 0;
    this.lost = 0;
    this.serves = 0; // your serves hit
    this.serveMisses = 0; // ... a fault, a double fault or a let (not in)
    this.fastest = 0; // km/h, your fastest serve
    this.longest = 0; // the longest rally (shots)
    this.eyeSum = 0;
    this.eyeN = 0;
    this.hands = 0;
    this.profileL = '';
    this.profileR = '';
    this._sampleIn = 0;
    this._cpu.fill(0);
    this.cpuFrames = 0;
    this.tier = ''; // the graphics tiers of this session (main.js)
    this.startTier = ''; // the first one's label
    this.notPixels = false; // (perf pass 3) the governor tried a smaller picture and it changed nothing (main.js)
    this.minScale = 1; // (perf pass 8) the smallest drawn share of the eye buffer, the most of the light path, and
    this.light = 0; // ... whether fewer draws were what helped (main.js, from the governor)
    this.fewDraws = false;
    this.changes = []; // 'view 90 % 3:12', 'Balanced 4:05' (the first and the latest)
    this._int.fill(0);
    this.intFrames = 0;
    this.intMs = 0;
    this.intLate = 0;
    this.intLateCpu = 0;
    this.longestMs = 0; // ms, the longest interval
    this.longestAt = 0; // s
    this._wasHidden = true; // (a session's first interval is no frame's)
    if (this.diag) this.diag.reset();
  }

  // One XR frame's own CPU time (ms), not under an overlay.
  cpu(ms) {
    if (!(ms >= 0)) return;
    const i = Math.floor(ms / CPU_BIN);
    this._cpu[i < CPU_BINS ? i : CPU_BINS - 1]++;
    this.cpuFrames++;
  }

  // One XR frame's real interval (ms), the refresh interval it should have been, and the JS time of
  // the frame before it (which made it). hidden: under an overlay.
  interval(ms, budgetMs, cpuMs, hidden = false) {
    const skip = hidden || this._wasHidden;
    this._wasHidden = hidden;
    if (skip || this.time < ENTRY_S || !(ms > 0) || ms > GAP_MS) return;
    const i = Math.floor(ms / INT_BIN);
    this._int[i < INT_BINS ? i : INT_BINS - 1]++;
    this.intFrames++;
    this.intMs += ms;
    if (ms > this.longestMs) {
      this.longestMs = ms;
      this.longestAt = this.time;
    }
    if (ms > 1.5 * budgetMs) {
      this.intLate++;
      if (cpuMs > CPU_SHARE * budgetMs) this.intLateCpu++;
    }
  }

  // The graphics changed now ('Balanced', 'view 90 %'): kept with the session's time.
  change(what) {
    const s = Math.floor(this.time);
    if (this.changes.length >= CHANGES_KEPT) this.changes.splice(CHANGES_KEPT - 2, 1); // (the first ones and the last)
    this.changes.push(`${what} ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
  }

  // What the frames did (the GRAPHICS line): nulls before any was counted.
  // {fps, onTime (%), worst (ms: 1 % of the frames took this long or longer), longest (ms),
  //  limit: 'none' (under 1 % late) | 'GPU' | 'CPU' | 'notPixels' (not the JS, and a smaller picture did
  //  not help: draw calls, the browser, the system) | 'draws' (perf pass 8: fewer draws did) | null}
  frameFacts() {
    const n = this.intFrames;
    if (!n) return { fps: null, onTime: null, worst: null, longest: null, limit: null };
    let acc = 0;
    let i = INT_BINS - 1;
    for (; i > 0; i--) {
      acc += this._int[i];
      if (acc >= 0.01 * n) break;
    }
    return {
      fps: (1000 * n) / this.intMs,
      onTime: (100 * (n - this.intLate)) / n,
      worst: Math.min(this.longestMs, (i + 1) * INT_BIN),
      longest: this.longestMs,
      limit: this.fewDraws ? 'draws' : this.intLate < 0.01 * n ? 'none' : this.intLateCpu > 0.5 * this.intLate ? 'CPU' : this.notPixels ? 'notPixels' : 'GPU',
    };
  }

  // The q-quantile of the CPU times (ms, the top of its bin), or null.
  cpuQuantile(q) {
    const n = this.cpuFrames;
    if (!n) return null;
    const want = Math.ceil(q * n);
    let acc = 0;
    for (let i = 0; i < CPU_BINS; i++) {
      acc += this._cpu[i];
      if (acc >= want) return (i + 1) * CPU_BIN;
    }
    return CPU_BINS * CPU_BIN;
  }

  // One XR frame. dt: its real length (s); hidden: an overlay is up;
  // budget: the frame time the headset aims for (1 / its frame rate, s).
  frame(dt, hidden, budget) {
    this.time += dt;
    if (hidden || !(dt > 0)) return;
    this.frames++;
    this.frameTime += dt;
    if (budget > 0 && dt > 1.5 * budget) this.late++;
  }

  // The game's events this frame (before the presenter takes them): points you won or lost.
  // mode (round 8 integration): the game's ('match' when not given): the longest rally is a match's only
  // (the ball machine's feeds and rally practice are not rallies)
  events(events, nearIsHuman, mode = 'match') {
    if (!nearIsHuman) return;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'serveSpeed' && e.by === NEAR) {
        this.serves++;
        if (e.kmh > this.fastest) this.fastest = e.kmh;
        continue;
      }
      if (e.type !== 'decision' || !e.decision) continue;
      const d = e.decision;
      if (mode === 'match' && e.rallyLength > this.longest) this.longest = e.rallyLength;
      // your serve that did not land in: a fault or a double fault (round 8 integration: a let is neither in
      // nor missed, it is served again; a mid-rally 'invalid' let or a challenge overturned to a let even less)
      if (e.server === NEAR && (d.type === 'fault' || d.reason === 'double-fault')) this.serveMisses++;
      if (d.type !== 'point') continue;
      if (d.winner === NEAR) this.won++;
      else this.lost++;
    }
  }

  // Once a second at most (call it every frame): the eyes, the controllers,
  // the racket. input: XRInput; racketHand: its hand for the racket (or
  // null); game: the TennisGame.
  sample(dt, input, racketHand, game) {
    this._sampleIn -= dt;
    if (this._sampleIn > 0) return;
    this._sampleIn = SAMPLE_EVERY;
    if (input.head.tracked) {
      this.eyeSum += input.head.position.y;
      this.eyeN++;
    }
    if (input.handSources > this.hands) this.hands = input.handSources;
    const L = input.hands.left;
    const R = input.hands.right;
    if (L && L.source && L.source.profiles && L.source.profiles.length) this.profileL = L.source.profiles[0];
    if (R && R.source && R.source.profiles && R.source.profiles.length) this.profileR = R.source.profiles[0];
    if (!this.diag || !game || game.state !== 'ready' || !game.racket || !game.racket.valid) return;
    // the racket shaft (its +Y, handle to tip) above level, while you wait to play
    const e = game.racket.pose.matrix.elements;
    const y = Math.max(-1, Math.min(1, e[5] / Math.hypot(e[4], e[5], e[6])));
    this.diag.sample('racket.angle', (Math.asin(y) * 180) / Math.PI);
    // the grip ray (the handle, grip -Z) against the pointer ray (aim -Z): how the controller sits in the hand
    if (racketHand && racketHand.grip.valid && racketHand.aim.valid) {
      const d = zDot(racketHand.grip.quaternion, racketHand.aim.quaternion);
      this.diag.sample('racket.rayDeg', (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI);
    }
  }

  // Write the numbers into the diagnostics (the report reads them there).
  // errors: an ErrorLog; floorFix: m the last spawn lifted a wrong floor.
  flush(errors, floorFix = 0) {
    const d = this.diag;
    if (!d) return;
    d.set('frame.hz', this.frameTime > 0 ? this.frames / this.frameTime : null);
    d.set('frame.late', this.frames > 0 ? (100 * this.late) / this.frames : null);
    d.set('body.eye', this.eyeN ? this.eyeSum / this.eyeN : null);
    d.set('body.floorFix', floorFix || 0);
    d.set('err.count', errors ? errors.count : 0);
    d.set('err.last', errors ? errors.last : '');
    d.set('session.minutes', this.time / 60);
    d.set('points.won', this.won);
    d.set('points.lost', this.lost);
    d.set('serve.count', this.serves);
    d.set('serve.in', Math.max(0, this.serves - this.serveMisses));
    d.set('serve.fastest', this.fastest > 0 ? this.fastest : null);
    d.set('rally.longest', this.longest);
    d.set('pad.left.profile', this.profileL);
    d.set('pad.right.profile', this.profileR);
    d.set('pad.hands', this.hands);
    d.set('frame.p95', this.cpuQuantile(0.95));
    d.set('gfx.tier', this.tier || null);
    d.set('gfx.limit', this.frameFacts().limit);
    d.set('gfx.scale', this.minScale);
    d.set('gfx.light', this.light);
  }
}

// The dot product of two quaternions' local -Z (equivalently +Z) axes.
function zDot(a, b) {
  const ax = 2 * (a.x * a.z + a.w * a.y);
  const ay = 2 * (a.y * a.z - a.w * a.x);
  const az = 1 - 2 * (a.x * a.x + a.y * a.y);
  const bx = 2 * (b.x * b.z + b.w * b.y);
  const by = 2 * (b.y * b.z - b.w * b.x);
  const bz = 1 - 2 * (b.x * b.x + b.y * b.y);
  return ax * bx + ay * by + az * bz;
}

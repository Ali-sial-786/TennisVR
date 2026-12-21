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
const SAMPLE_EVERY = 1; // s between body / controller / racket samples

export class SessionStats {
  constructor(diag) {
    this.diag = diag;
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
    this.eyeSum = 0;
    this.eyeN = 0;
    this.hands = 0;
    this.profileL = '';
    this.profileR = '';
    this._sampleIn = 0;
    if (this.diag) this.diag.reset();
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
  events(events, nearIsHuman) {
    if (!nearIsHuman) return;
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type !== 'decision' || !e.decision || e.decision.type !== 'point') continue;
      if (e.decision.winner === 'near') this.won++;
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
    d.set('pad.left.profile', this.profileL);
    d.set('pad.right.profile', this.profileR);
    d.set('pad.hands', this.hands);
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

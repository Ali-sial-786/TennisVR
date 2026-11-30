// Are the controllers there? The game needs both Touch controllers: the
// racket is one, the ball hand and the stick the other. A controller can go
// away mid-session: its battery dies, it is put down and the headset turns
// on hand tracking (TennisVR does not request hand tracking, so the hands
// then give it nothing at all: no racket, no laser, no stick), or it sleeps.
// Without a word the player is left in a frozen world with no racket.
//
// ControllerWatch looks at XRInput every frame and reports a problem once a
// controller has been missing for a moment (MISSING_SEC: a reconnect or a
// handedness swap in between is not a problem), and when it is back:
//   problem: '' | 'racket' (your racket-hand controller) | 'off' (the other
//            one) | 'none' (no controller at all) | 'hands' (no controller,
//            but the headset is tracking your bare hands)
//   changed: true on the frame the problem appears, changes or clears
//   message: what to tell the player
// main.js pauses the game and shows `message` on the pause menu's note (the
// menu still works from the remaining controller; with none, the note says
// what to do, and Resume works once one is back). update() allocates nothing.

export const MISSING_SEC = 0.6;

const MESSAGES = {
  racket: (side) => `Your ${side} controller (the racket) is not connected. Wake it or check its battery, then Resume.`,
  off: (side) => `Your ${side} controller is not connected: it moves you and serves. Wake it or check its battery.`,
  none: () => 'No controllers found. Pick up both Touch controllers (press any button to wake them), then Resume.',
  hands: () => 'TennisVR is played with the Touch controllers, not bare hands. Pick them up and press any button, then Resume.',
};

export class ControllerWatch {
  constructor() {
    this.problem = '';
    this.changed = false;
    this.message = '';
    this._gone = { left: 0, right: 0 }; // seconds missing
  }

  reset() {
    this.problem = '';
    this.changed = false;
    this.message = '';
    this._gone.left = this._gone.right = 0;
  }

  // input: XRInput (after update). racketHand: 'left' | 'right'.
  update(dt, input, racketHand = 'right') {
    const g = this._gone;
    const d = dt > 0 ? dt : 0;
    g.left = input.hands.left ? 0 : g.left + d;
    g.right = input.hands.right ? 0 : g.right + d;
    const off = racketHand === 'left' ? 'right' : 'left';
    const racketGone = g[racketHand] >= MISSING_SEC;
    const offGone = g[off] >= MISSING_SEC;
    let p = '';
    if (racketGone && offGone) p = input.handSources > 0 ? 'hands' : 'none';
    else if (racketGone) p = 'racket';
    else if (offGone) p = 'off';
    this.changed = p !== this.problem;
    if (this.changed) {
      this.problem = p;
      this.message = p ? MESSAGES[p](p === 'racket' ? racketHand : off) : '';
    }
    return this;
  }
}

// Are the controllers there? The game needs both Touch controllers: the
// racket is one, the ball hand and the stick the other. A controller can go
// away mid-session: its battery dies, it is put down and the headset turns
// on hand tracking (TennisVR does not request hand tracking, so the hands
// then give it nothing at all: no racket, no laser, no stick), or it sleeps.
// Without a word the player is left in a frozen world with no racket.
//
// ControllerWatch looks at XRInput every frame and reports a problem once a
// controller has been missing for a while (MISSING_SEC), and when it is back:
//   problem: '' | 'racket' (your racket-hand controller) | 'off' (the other
//            one) | 'none' (no controller at all) | 'hands' (no controller,
//            but the headset is tracking your bare hands)
//   changed: true on the frame the problem appears, changes or clears
//   message: what to tell the player
// main.js pauses the game and shows `message` on the pause menu's note (the
// menu still works from the remaining controller; with none, the note says
// what to do, and Resume works once one is back). update() allocates nothing.
//
// What is NOT a missing controller (round 5, a real headset's failure modes;
// docs/dev/reports/easy-mode.md): a controller whose pose is missing for a
// moment (behind your back in the serve's trophy position, out of the
// cameras' view in a fast swing, dead-reckoned with emulatedPosition) is
// still listed by the runtime: XRInput keeps it (tracked = false) and this
// never counts it; RacketRig holds its racket. Only an input source that is
// gone from the session's list counts, and only for MISSING_SEC on end: a
// reconnect, a handedness swap or the runtime re-listing its sources when you
// put a controller down and pick it up again is not a problem. Time while the
// session is hidden or blurred (the system menu: Quest may drop the sources
// then) does not count. With Quest's multimodal input, hands listed next to
// the controllers are ignored (XRInput.isController): the controllers win.

export const MISSING_SEC = 1.5;

const MESSAGES = {
  racket: (side) => `Your ${side} controller (the racket) is not connected. Wake it or check its battery, then Resume.`,
  // (round 5b: on Easy and Assisted the racket hand's trigger serves meanwhile, game.js _humanToss)
  off: (side) => `Your ${side} controller is not connected: it moves you. Wake it or check its battery; to serve meanwhile, press your racket-hand trigger.`,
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

  // input: XRInput (after update). racketHand: 'left' | 'right'. hidden: the
  // session is not visible (that time does not count).
  update(dt, input, racketHand = 'right', hidden = false) {
    const g = this._gone;
    const d = dt > 0 && !hidden ? dt : 0;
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

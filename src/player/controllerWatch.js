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
import { diag } from '../game/diag.js';

export const MISSING_SEC = 1.5;

const MESSAGES = {
  // (round 8 integration: "(the racket)" only once a hand has been chosen for it)
  racket: (side, chosen = true) => `Your ${side} controller${chosen ? ' (the racket)' : ''} is not connected. Wake it or check its battery, then Resume.`,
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
  // handChosen (round 8 integration): the racket hand was chosen (the ready step, the menu)
  update(dt, input, racketHand = 'right', hidden = false, handChosen = true) {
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
      this.message = p ? MESSAGES[p](p === 'racket' ? racketHand : off, handChosen) : '';
    }
    return this;
  }
}

// B / Y and the pause menu (round 8, docs/dev/reports/vr.md "Round 8"): an
// accidental press mid-rally (a squeeze in a hard swing reaches B / Y) used
// to stop the point. While a ball is in play ('live', or your toss) the
// button must be held PAUSE_HOLD.hold s, and a press that starts within
// PAUSE_HOLD.afterHit s of your own hit is ignored until it is let go;
// between points (and in the menu) it is instant, as before.
// update(dt, held, pressed, live, sinceHit) returns true on the frame the
// menu should open. `progress` (0..1) is how far a hold has got (0: none).
// diag 'pause.held' (opened by a hold), 'pause.short' (a press let go too
// soon mid-rally), 'pause.afterHit' (a press ignored right after a hit).
// Round 8 integration: a hold begun in play that goes on past the point's
// end opens the menu then (no fresh press needed); `shortNow` is true on the
// frame a short press mid-point was let go (main.js says "Hold B / Y for the
// menu" once), `shorts` counts them.
export const PAUSE_HOLD = Object.freeze({ hold: 0.3, afterHit: 0.5 });
export class PauseHold {
  constructor() {
    this.shorts = 0;
    this.shortNow = false;
    this.reset();
  }

  reset() {
    this.t = 0; // s the button has been held (counting)
    this.ignored = false; // this hold started too soon after a hit: wait for the release
    this.fired = false; // this hold already opened the menu
  }

  get progress() {
    return this.ignored || this.fired ? 0 : Math.min(1, this.t / PAUSE_HOLD.hold);
  }

  update(dt, held, pressed, live, sinceHit = Infinity) {
    this.shortNow = false;
    if (!held) {
      if (this.t > 0 && !this.fired && !this.ignored) {
        diag.count('pause.short');
        this.shorts++;
        this.shortNow = true;
      }
      this.reset();
      return false;
    }
    if (!live) {
      // between points: the press itself, as before; a hold begun in play and still held: now
      if ((pressed || (this.t > 0 && !this.ignored)) && !this.fired) {
        this.fired = true;
        return true;
      }
      return false;
    }
    if (pressed && sinceHit < PAUSE_HOLD.afterHit) {
      this.ignored = true;
      diag.count('pause.afterHit');
    }
    if (this.ignored || this.fired) return false;
    this.t += dt > 0 ? dt : 0;
    if (this.t >= PAUSE_HOLD.hold) {
      this.fired = true;
      diag.count('pause.held');
      return true;
    }
    return false;
  }
}

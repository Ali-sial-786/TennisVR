// "Easily motion-sick?" asked on its own, once ever: between points, after the first point in which Auto-move
// carried you (a glide, not a blink; at least MOTION_ASK.carry s of it) or once you have turned smoothly for
// MOTION_ASK.turn s, while you still remember the feeling. It was one more sentence on the first card (the racket hand),
// before anyone had been moved. A / X while it is up takes away what moves your view: Auto-move blinks only (settings
// autoMove 'blinkOnly') and the turn is Snap 45 (the owner's playtest made it smooth), whichever of the two you have
// on. No answer changes nothing, and the menu has both rows. main.js reads the buttons and gives it the callout;
// nothing here allocates in play.

export const MOTION_ASK = Object.freeze({
  carry: 0.3,
  turn: 1,
  seconds: 9,
  read: 0.6, // s it must have been in view before A / X answers it (a press meant for something else must not)
  sub: 'Easily motion-sick?',
  both: Object.freeze({ key: 'A / X: snap turns, no gliding', done: 'Snap turns, quick blinks', doneSub: 'To change it: B / Y › Settings › Controls › Turn; B / Y › Auto-move' }),
  glide: Object.freeze({ key: 'A / X: no more gliding', done: 'Quick blinks only', doneSub: 'No more gliding. To change it: B / Y › Auto-move.' }),
  smooth: Object.freeze({ key: 'A / X: turn in 45° snaps', done: 'Turn: Snap 45°', doneSub: 'To change it: B / Y › Settings › Controls › Turn.' }),
});

export class MotionAsk {
  // callout: src/ui/callout.js; answer(blinks, snaps): A / X was pressed (set and store: Auto-move blinks only, Turn Snap 45);
  // asked(): it has been up (store that)
  constructor({ callout, answer, asked }) {
    this.callout = callout;
    this.answer = answer;
    this.asked = asked;
    this.carried = 0; // s carried in this point
    this.turned = 0; // s turned smoothly in this match or session
    this.seen = 0; // s the question has been in view
    this.due = false;
    this.told = false;
    this.text = null; // what is asked now (MOTION_ASK.both, glide or smooth)
    this.done = () => this._told();
  }

  _told() {
    if (this.told) return;
    this.told = true;
    this.asked();
  }

  // Is the question the callout's current one? (It may be faded out: a caption waits while the ball is in play.)
  get up() {
    const c = this.callout.current;
    return !!c && !!this.text && c.text === this.text.key;
  }

  // Once a frame. on: may it be asked (never asked before, a match, no menu or lesson up); glides: Auto-move may glide;
  // smooth: the turn is smooth; gliding: Auto-move is carrying you; turning: you turn smoothly now; state: the game's;
  // pressed: A / X went down. Returns true when it took the press.
  update(dt, on, glides, smooth, gliding, turning, state, pressed) {
    if (this.told || !on || (!glides && !smooth)) {
      this.carried = 0;
      return false;
    }
    if (smooth && turning) this.turned += dt;
    if (this.turned >= MOTION_ASK.turn) this.due = true;
    if (state === 'live') {
      if (glides && gliding) this.carried += dt;
      if (this.carried >= MOTION_ASK.carry) this.due = true;
    } else this.carried = 0;
    if (this.up) {
      // only a question you can see is answered: hidden through a rally, an A / X there set the turn to Snap unasked
      const c = this.callout;
      this.seen = c.held || !(c.vis >= 0.9) ? 0 : this.seen + dt;
      if (!pressed || this.seen < MOTION_ASK.read) return false;
      const T = this.text;
      this.callout.dismiss(T.key);
      this.answer(T !== MOTION_ASK.smooth, T !== MOTION_ASK.glide);
      this._told();
      this.callout.show(T.done, { big: true, sub: T.doneSub, color: '#dfe7f0', seconds: 5, priority: 'notice' });
      return true;
    }
    if (this.due && state === 'pointOver' && !(this.text && this.callout.pending(this.text.key))) {
      this.text = glides ? (smooth ? MOTION_ASK.both : MOTION_ASK.glide) : MOTION_ASK.smooth;
      this.callout.show(this.text.key, { big: true, sub: MOTION_ASK.sub, color: '#dfe7f0', seconds: MOTION_ASK.seconds, priority: 'notice', onDone: this.done });
    }
    return false;
  }
}

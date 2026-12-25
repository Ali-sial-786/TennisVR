// "Easily motion-sick?" asked on its own, once ever: between points, after the first point in which Auto-move
// carried you (a glide, not a blink; at least MOTION_ASK.carry s of it), while you still remember the feeling. It was
// one more sentence on the first card (the racket hand), before anyone had been moved. A / X while it is up: Auto-move
// blinks only, never a glide (settings autoMove 'blinkOnly'); no answer changes nothing, and the menu has the
// row. main.js reads the buttons and gives it the callout; nothing here allocates in play.

export const MOTION_ASK = Object.freeze({
  carry: 0.3,
  seconds: 9,
  key: 'A / X: no more gliding',
  sub: 'Easily motion-sick?',
  done: 'Quick blinks only',
  doneSub: 'No more gliding. To change it: B / Y › Auto-move.',
});

export class MotionAsk {
  // callout: src/ui/callout.js; answer(): A / X was pressed (set and store the setting); asked(): it has been up (store that)
  constructor({ callout, answer, asked }) {
    this.callout = callout;
    this.answer = answer;
    this.asked = asked;
    this.carried = 0; // s carried in this point
    this.due = false;
    this.told = false;
    this.done = () => this._told();
  }

  _told() {
    if (this.told) return;
    this.told = true;
    this.asked();
  }

  // Is the question on screen now?
  get up() {
    const c = this.callout.current;
    return !!c && c.text === MOTION_ASK.key;
  }

  // Once a frame. on: may it be asked (never asked before, Auto-move may glide, a match, no menu or lesson up);
  // gliding: Auto-move is carrying you; state: the game's; pressed: A / X went down. Returns true when it took the press.
  update(dt, on, gliding, state, pressed) {
    if (this.told || !on) {
      this.carried = 0;
      return false;
    }
    if (state === 'live') {
      if (gliding) this.carried += dt;
      if (this.carried >= MOTION_ASK.carry) this.due = true;
    } else this.carried = 0;
    if (this.up) {
      if (!pressed) return false;
      this.callout.dismiss(MOTION_ASK.key);
      this.answer();
      this._told();
      this.callout.show(MOTION_ASK.done, { big: true, sub: MOTION_ASK.doneSub, color: '#dfe7f0', seconds: 5, priority: 'notice' });
      return true;
    }
    if (this.due && state === 'pointOver' && !this.callout.pending(MOTION_ASK.key)) {
      this.callout.show(MOTION_ASK.key, { big: true, sub: MOTION_ASK.sub, color: '#dfe7f0', seconds: MOTION_ASK.seconds, priority: 'notice', onDone: this.done });
    }
    return false;
  }
}

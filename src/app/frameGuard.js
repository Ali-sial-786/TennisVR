// The frame loop's error handling (main.js), apart so it can be tested:
//
//   runFrame(logic, render, log, a, b)
//
// runs the frame's logic and then its render, each in its own try: a logic
// error that repeats every frame (a bad state, a null in a rare branch) no
// longer skips the render with it, so the world keeps drawing (and the head
// keeps tracking) instead of freezing or going black in the headset, and a
// render error never stops the next frame's logic. Every error goes to
// `log` (an ErrorLog): counted, the first one logged in full once, the last
// one kept short for the pause menu and the Session report (nobody can see
// the 2D page's console from inside a headset). No allocation unless
// something throws.

export const ERROR_TEXT = 60; // characters of the last error kept for the headset

export class ErrorLog {
  constructor({ onFirst = null } = {}) {
    this.count = 0;
    this.first = ''; // the first error, in full (stack)
    this.last = ''; // the last one: "TypeError: x is undefined" (ERROR_TEXT characters at most)
    this.onFirst = onFirst; // (err, text): the first error (main.js: console and the 2D page's status)
  }

  report(err) {
    this.count++;
    const msg = err && err.message !== undefined ? `${err.name || 'Error'}: ${err.message}` : String(err);
    this.last = msg.length > ERROR_TEXT ? `${msg.slice(0, ERROR_TEXT - 1)}…` : msg;
    if (this.count === 1) {
      this.first = String((err && (err.stack || err.message)) || err);
      if (this.onFirst) this.onFirst(err, this.last);
    }
  }

  // the line for the pause menu's first page ('' while nothing went wrong)
  line() {
    return this.count ? `Error${this.count > 1 ? ` (${this.count})` : ''}: ${this.last} · Help & report › Session report` : '';
  }

  reset() {
    this.count = 0;
    this.first = '';
    this.last = '';
  }
}

export function runFrame(logic, render, log, a, b) {
  try {
    logic(a, b);
  } catch (err) {
    log.report(err);
  }
  try {
    render();
  } catch (err) {
    log.report(err);
  }
}

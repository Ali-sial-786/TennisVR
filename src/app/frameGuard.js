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
// one kept short for the report's Details (nobody can see the 2D page's
// console from inside a headset). No allocation unless something throws.
//
// Round 8: the player never reads an exception. The first error shows a
// caption in plain words with the way out (ERROR_CAPTION, main.js); the
// pause menu's first page says the same (line()); the text of the error is
// only in the report's Details (ERRORS row) and the console. A logic error
// in every frame no longer freezes play silently: log.logicStreak counts the
// failed logic frames in a row, and at ERROR_RESTART.frames main.js starts
// the game again behind a fade (at most ERROR_RESTART.max times a session).

export const ERROR_TEXT = 60; // characters of the last error kept for the report's Details
export const ERROR_RESTART = Object.freeze({ frames: 30, max: 3 });
// (the menu path: Paused › Match › Restart match, src/ui/pauseMenu.js)
export const ERROR_CAPTION = Object.freeze({
  key: 'Something went wrong',
  sub: 'If play stops: B / Y › Match › Restart match',
  restarted: 'Match restarted',
  restartedSub: 'After an error. Your session goes on; Help › Your session › Details has it.',
});
export const ERROR_LINE = 'Something went wrong · Match › Restart match';

export class ErrorLog {
  constructor({ onFirst = null } = {}) {
    this.count = 0;
    this.first = ''; // the first error, in full (stack)
    this.last = ''; // the last one: "TypeError: x is undefined" (ERROR_TEXT characters at most)
    this.logicStreak = 0; // frames in a row whose logic threw (runFrame)
    this.onFirst = onFirst; // (err, text): the first error (main.js: console, the caption, the 2D page's status)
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

  // the line for the pause menu's first page ('' while nothing went wrong): words, never the error itself
  line() {
    return this.count ? ERROR_LINE : '';
  }

  reset() {
    this.count = 0;
    this.first = '';
    this.last = '';
    this.logicStreak = 0;
  }
}

export function runFrame(logic, render, log, a, b) {
  try {
    logic(a, b);
    log.logicStreak = 0;
  } catch (err) {
    log.logicStreak++;
    log.report(err);
  }
  try {
    render();
  } catch (err) {
    log.report(err);
  }
}

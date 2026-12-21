// What a headset session may change for good, and what it only uses (round 6
// review; main.js). Pure logic, tested in test/round6Fixes.test.js.
//
//   SessionMode   the warm-up's end card can start the ball machine (hold
//                 A / X there): that is this session's mode, not your saved
//                 one. settings.mode says 'drill' while the session lasts (the
//                 menu's Match page shows the drill's rows), what is stored
//                 keeps the mode you chose (toStore()), and the session's end
//                 puts it back (end()). Choosing a mode yourself (the menu,
//                 the landing page) makes it yours again (chosen()).
//   keepsBests    the ball machine's personal bests are written only from a
//                 real headset session (not the desktop robot, not ?fakexr),
//                 as the coach's memory is only read and written for one.

export class SessionMode {
  constructor(settings) {
    this.settings = settings;
    this.saved = null; // the mode you chose, while the session uses another
  }

  // Use `mode` for this session only. Returns true if the mode changed.
  useForSession(mode) {
    if (this.settings.mode === mode) return false;
    if (this.saved === null) this.saved = this.settings.mode;
    this.settings.mode = mode;
    return true;
  }

  // You set the mode yourself: it is the one to keep.
  chosen() {
    this.saved = null;
  }

  // The settings as they are to be stored (your own mode, not the session's).
  toStore() {
    return this.saved === null ? this.settings : { ...this.settings, mode: this.saved };
  }

  // The session is over: your mode again. Returns true if it changed.
  end() {
    if (this.saved === null) return false;
    this.settings.mode = this.saved;
    this.saved = null;
    return true;
  }
}

// May this run write the ball machine's personal bests? kind: main.js's mode
// ('xr' | 'robot' | 'exhibition'); presenting: a real XR session is on.
export function keepsBests(kind, presenting) {
  return kind === 'xr' && !!presenting;
}

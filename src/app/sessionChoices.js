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
    this.savedExtra = {}; // (round 8 integration) other settings this session uses (the lesson's slow forehands), yours kept
  }

  // Use `mode` for this session only (extra: other settings for this session
  // only, e.g. {drillPattern: 'forehand', drillSpeed: 'slow'}: the menu then
  // shows what is in use). Returns true if anything changed.
  useForSession(mode, extra = null) {
    let changed = false;
    if (this.settings.mode !== mode) {
      if (this.saved === null) this.saved = this.settings.mode;
      this.settings.mode = mode;
      changed = true;
    }
    if (extra) {
      for (const k of Object.keys(extra)) {
        if (this.settings[k] === extra[k]) continue;
        if (!(k in this.savedExtra)) this.savedExtra[k] = this.settings[k];
        this.settings[k] = extra[k];
        changed = true;
      }
    }
    return changed;
  }

  // You set the mode (or key) yourself: it is the one to keep.
  chosen(key = 'mode') {
    if (key === 'mode') this.saved = null;
    else delete this.savedExtra[key];
  }

  // The settings as they are to be stored (your own, not the session's).
  toStore() {
    const extra = Object.keys(this.savedExtra).length > 0;
    if (this.saved === null && !extra) return this.settings;
    return { ...this.settings, ...this.savedExtra, ...(this.saved === null ? {} : { mode: this.saved }) };
  }

  // The session is over: your mode (and the rest) again. Returns true if it changed.
  end() {
    let changed = false;
    for (const k of Object.keys(this.savedExtra)) {
      this.settings[k] = this.savedExtra[k];
      changed = true;
    }
    this.savedExtra = {};
    if (this.saved === null) return changed;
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

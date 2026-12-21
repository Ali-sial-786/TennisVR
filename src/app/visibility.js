// The XR session's visibility (main.js): 'visible', 'visible-blurred' (a
// system overlay: a notification, the Meta menu peeking in) or 'hidden'.
// Any overlay pauses the game; when the session is visible again the game
// waits READY_S more ("Ready…" shows) before the ball moves, so a rally
// does not carry on under your nose the instant the overlay goes. The pause
// menu is NOT opened by it: only a deliberate press (B / Y, a stick click)
// shows the menu.
export const READY_S = 1;

export class VisibilityPause {
  constructor() {
    this.state = 'visible';
    this.readyLeft = 0; // s of "Ready…" left
    this.overlays = 0; // overlays this session (the Session report could show them)
  }

  // A visibilitychange. Returns 'ready' when the game should show "Ready…"
  // now (back from an overlay), else null.
  set(state) {
    const was = this.state;
    this.state = state === 'visible-blurred' || state === 'hidden' ? state : 'visible';
    if (this.state !== 'visible') {
      if (was === 'visible') this.overlays++;
      this.readyLeft = 0;
      return null;
    }
    if (was !== 'visible') {
      this.readyLeft = READY_S;
      return 'ready';
    }
    return null;
  }

  // Each frame (the real frame time).
  update(dt) {
    if (this.readyLeft > 0) this.readyLeft = Math.max(0, this.readyLeft - dt);
  }

  // An overlay is up (the session's frames are not the player's).
  get hidden() {
    return this.state !== 'visible';
  }

  // The game must not move: an overlay, or the "Ready…" second after it.
  get paused() {
    return this.state !== 'visible' || this.readyLeft > 0;
  }

  reset() {
    this.state = 'visible';
    this.readyLeft = 0;
    this.overlays = 0;
  }
}

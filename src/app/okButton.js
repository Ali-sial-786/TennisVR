// One "OK" (round 8, the first ten minutes; main.js). A first-timer learns
// two things in the lesson: the trigger says yes ("Pull a trigger", the end
// card), A / X skips. Before this round the trigger took only the pre-match
// card, the end screen, the ball machine's summary and the tournament's
// panels wanted A / X, and on Easy A / X both skipped the wait after a point
// and took a Hawk-Eye challenge offered inside that very wait ("CHALLENGE?
// PRESS A / X"), so a player who had learned "A / X skips" challenged by
// accident. Now, outside the menu and the lesson:
//   - the trigger (either hand) takes the primary action of whatever card is
//     waiting for you (waitKey: the tournament's panels, the pre-match card,
//     the end screen, the ball machine's round), once that card has been up
//     OK.guard s (a trigger meant for a swing or a toss never answers a card
//     that just appeared), never with a ball in play; the cards' primary chip
//     says "Trigger or A / X" (callout.js OK_KEY);
//   - A / X does what it did (skip the wait, re-centre, the cards; on Easy
//     during a challenge offer a tap, let go before challengeHold, skips);
//   - on Easy a challenge takes A / X HELD OK.challengeHold s, the press
//     begun while the offer is open (a tap, or a press held over from
//     skipping, never challenges); the prompt says "HOLD A / X" and a light
//     tick in the racket hand answers the press, a firmer one the challenge.
// Pure logic: main.js reads the buttons and the game, and acts on the result.

// endGuard (round 8 integration): the end screen ('matchOver') waits longer: an
// Easy player pulls the trigger by reflex to serve the next point.
// gapGuard (fourth round): the trigger also skips the rest of the wait between points, as A / X does (you wait 5-6 s at the
// median otherwise), once the point has been over this long (a trigger squeezed in the swing that ended it is no
// skip), and never while a challenge is offered or a replay runs. The pull that skipped does not also toss: game.js
// takes a toss from a press, not from a trigger still down.
export const OK = Object.freeze({ guard: 0.6, endGuard: 1.5, challengeHold: 0.5, gapGuard: 1 });

export class OkButton {
  constructor() {
    this.waitKey = '';
    this.since = 0; // s the waiting card has been up
    this.gap = 0; // s the wait after a point has run
    this.hold = -1; // s A / X has been held in an Easy challenge offer (-1: not a press that counts)
  }

  // Once a frame. f: {aPressed (went down this frame), aDown (held), trigger
  // (went down this frame, either hand), waitKey ('' when no card waits;
  // anything that names it: a new one starts the guard), ballInPlay,
  // challenge (Easy's offer is open to you), gap (the wait after a point, nothing on offer)}. Returns what to do:
  //   'skip'       the trigger in the wait after a point, or A / X as before (main.js: the tournament's turn, else game.skip())
  //   'ok'         the trigger: the waiting card's primary action (as A / X would)
  //   'hold'       a challenge press started (a light tick)
  //   'challenge'  held long enough: challenge (main.js: game.challenge(NEAR); then cancel())
  //   ''           nothing
  update(dt, f) {
    if (f.waitKey !== this.waitKey) {
      this.waitKey = f.waitKey;
      this.since = 0;
    } else if (dt > 0) this.since += dt;
    this.gap = f.gap ? this.gap + (dt > 0 ? dt : 0) : 0;
    if (f.challenge) {
      if (f.aPressed) {
        this.hold = 0;
        return 'hold';
      }
      if (this.hold >= 0 && f.aDown) {
        this.hold += dt > 0 ? dt : 0;
        return this.hold >= OK.challengeHold ? 'challenge' : '';
      }
      // (round 8 integration) a tap (let go before challengeHold) skips the wait as A / X always did
      const tap = this.hold >= 0 && this.hold < OK.challengeHold;
      this.hold = -1;
      return tap ? 'skip' : '';
    }
    this.hold = -1;
    if (f.aPressed) return 'skip';
    if (f.trigger && f.waitKey && !f.ballInPlay && this.since >= (f.waitKey === 'matchOver' ? OK.endGuard : OK.guard)) return 'ok';
    if (f.trigger && f.gap && !f.waitKey && this.gap >= OK.gapGuard) return 'skip';
    return '';
  }

  // The challenge was taken (or the press should count no more).
  cancel() {
    this.hold = -1;
  }
}

// (round 8 integration) The press that closed the menu ("Resume" with the
// laser, a row that starts a game) belongs to the menu: main.js calls this
// from that frame until it returns false, and while a trigger or A / X is
// still down it clears them on the input's hands (pressed, held and the
// analog trigger), so the ready step, the lesson, a card's OK and the toss
// never take it. hands: XRInput hands ({buttons, pressed, trigger}).
export function swallowMenuPress(hands) {
  const down = (h) => !!h && !!(h.buttons.trigger || h.buttons.a || h.pressed.trigger || h.pressed.a || h.trigger > 0.1);
  if (!hands.some(down)) return false;
  for (const h of hands) {
    if (!h) continue;
    h.pressed.trigger = h.pressed.a = false;
    h.buttons.trigger = h.buttons.a = false;
    h.trigger = 0;
  }
  return true;
}

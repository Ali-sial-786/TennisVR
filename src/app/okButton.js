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
//   - A / X does what it did (skip the wait, re-centre, the cards);
//   - on Easy a challenge takes A / X HELD OK.challengeHold s, the press
//     begun while the offer is open (a tap, or a press held over from
//     skipping, never challenges); the prompt says "HOLD A / X" and a light
//     tick in the racket hand answers the press, a firmer one the challenge.
// Pure logic: main.js reads the buttons and the game, and acts on the result.

export const OK = Object.freeze({ guard: 0.6, challengeHold: 0.5 });

export class OkButton {
  constructor() {
    this.waitKey = '';
    this.since = 0; // s the waiting card has been up
    this.hold = -1; // s A / X has been held in an Easy challenge offer (-1: not a press that counts)
  }

  // Once a frame. f: {aPressed (went down this frame), aDown (held), trigger
  // (went down this frame, either hand), waitKey ('' when no card waits;
  // anything that names it: a new one starts the guard), ballInPlay,
  // challenge (Easy's offer is open to you)}. Returns what to do:
  //   'skip'       A / X as before (main.js: the tournament's turn, else game.skip())
  //   'ok'         the trigger: the waiting card's primary action (as A / X would)
  //   'hold'       a challenge press started (a light tick)
  //   'challenge'  held long enough: challenge (main.js: game.challenge(NEAR); then cancel())
  //   ''           nothing
  update(dt, f) {
    if (f.waitKey !== this.waitKey) {
      this.waitKey = f.waitKey;
      this.since = 0;
    } else if (dt > 0) this.since += dt;
    if (f.challenge) {
      if (f.aPressed) {
        this.hold = 0;
        return 'hold';
      }
      if (this.hold >= 0 && f.aDown) {
        this.hold += dt > 0 ? dt : 0;
        return this.hold >= OK.challengeHold ? 'challenge' : '';
      }
      this.hold = -1;
      return '';
    }
    this.hold = -1;
    if (f.aPressed) return 'skip';
    if (f.trigger && f.waitKey && !f.ballInPlay && this.since >= OK.guard) return 'ok';
    return '';
  }

  // The challenge was taken (or the press should count no more).
  cancel() {
    this.hold = -1;
  }
}

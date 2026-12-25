// The coach: help that adapts to whoever is playing (round 6,
// docs/dev/reports/coach-and-drills.md).
//
// Nobody developing TennisVR has a headset, and the owner found the game too
// hard even on Easy. Easy is tuned against scripted clumsy players; a real
// person differs from them in ways we cannot test (consistently late, a
// worse eye for depth, slow to react). So on Easy and Assisted the game
// watches how you play and moves its help toward you, within fixed bounds,
// never past the Play style's own values in the other direction:
//
//   timing  every swing at an opponent's ball gives a signed timing error
//           (how early (-) or late (+) its fastest moment was against the
//           ball crossing your hitting plane: easyHit.js TimingProbe). The
//           median of the last `biasN` is your bias; the centre of Easy's
//           hit window moves toward it, less a `dead` band (at most
//           `maxShift` s, `shiftRate` s a swing), and the "swing now" cue
//           moves by the same amount (a late player sees it earlier).
//           (On Assisted: the same, on its smaller zone.)
//   zone    your contact rate over the last `contactN` opponent balls you
//           could play: under `widenBelow`, the zone's radii and its timing
//           window grow by `widenStep` (every `widenEvery` balls, up to
//           `maxWiden` x the Play style's; closing pass: on Assisted, whose zone
//           starts small, COACH.full: under 85 %, 0.15 a step, up to 4 x; from Club up fullUp: under 92 %, up to 5 x); over `easeAbove` for
//           `easeBalls` balls in a row, one step back. Never below 1.
//   tight   (audit pass) the other way for the pull (how far from the strings
//           a ball may be taken, assist.js contact.snap): while you meet
//           >= `tight.contact` of the last balls (from `tight.minBalls`) and
//           the zone is not widened, the limit comes in, `tight.step` of the
//           way every `tight.every` balls, to `tight.room` x the longest of your
//           last `tight.n` pulls, at least `tight.snap` m (a player whose
//           strings are often far off keeps more, `tight.cap` m at most); under that rate it goes back out twice as fast. Never stored: a session starts at
//           the Play style's own.
//   pace    on Easy against the Beginner: the feed's (and its serve's) pace
//           x `pace.min`..1 from the same contact rate and Auto-move's
//           arrived rate (a struggling player gets a slower ball), and from
//           a timing bias beyond what the shift takes up; `pace.rate` a ball.
//   relief  (feel pass) for a player who is losing: 0 .. 1 from the points won
//           since this opponent and Play style began (the last `relief.n`, from
//           `relief.min`): 0 at `from` or more, 1 at `from` - `span` (per Play
//           style and opponent: `relief.easy.club` ...), `relief.rate` a point at most. Against
//           Club and up only as far as you also fail to reach the ball (your
//           return rate, `relief.ret`: a player who sends nearly everything
//           back gets none, however the score stands). The opponent then
//           plays a slower ball nearer to you, the Beginner misses more
//           (profiles.js RELIEF, aiPlayer.js setRelief). Its legs, reach and
//           judgement never change. Not in a tournament; never stored.
//           (9 of 10 pass) The other way too where a third and fourth number are given (`relief.easy.club`, `relief.full.club`): 0 at the
//           third, -1 a `span` (the fourth) above it: the opponent digs in, surer and a little quicker.
//   step    (9 of 10 pass) on Easy against the Beginner, the other way: 0 .. 1 of the way to Club (profiles.js
//           STEP_UP, aiPlayer.js setStep) for a player who wins nearly every point, so it stays a match without
//           another opponent chosen. After a point, over the last `step.n` of them (from `step.min`): a won one with `up`
//           won or more is `rate` up, a lost one with `down` or fewer `rate` down: it settles where you win 8 or 9
//           in 10. It starts only for a player who meets the ball: contact at `contact`, no help in use, and the
//           strings within `pull` m of it at the median of the last pulls (Easy brings it the rest: a
//           novice's 0.45-0.55 m, an able player's 0.13-0.25), so a novice's lucky run never does. Not in a
//           tournament; kept from match to match, never stored, never announced.
//   aim     (feel pass) on Light only, whose aim help is a blend: from the
//           share of your last `aim.n` rally balls that landed in, the blend
//           goes up toward `aim.strength` / `wild` / `check` for a player
//           whose hits miss (`aim.from` .. - `span`); 0 for one who lands them.
//   serve   `serve.after` floating tosses left unhit in a row: the next
//           one floats slower (x `serve.slow` a level) and lower down
//           before it drops (`serve.floorDrop` a level), up to
//           `serve.maxLevel`; a hit resets it.
//   toss    (Easy, round 7 review) the floating toss comes to where you swing:
//           after each serve swing, where the strings' path came nearest the
//           ball (easyHit.js TossReach: strings - ball, in the float's own
//           frame: to your racket side, up, forward) is where you swung; the
//           next float moves `toss.gain` of the way to where you swing (the
//           median of your last `toss.n` swings: one wild swing does not
//           move it), within `toss.box` of the Play
//           style's spot (assist.js ASSIST.easy.hang), never nearer the eyes
//           than `toss.minDist`, never less than `toss.minFore` in front,
//           and its apex never more than `toss.maxDeg` above the horizon
//           (in view); a float moved down drops that much lower too.
//   edge    (Easy, round 9 final pass, docs/dev/reports/playability.md) the
//           other way, for a player Easy no longer challenges, and only one
//           who has shown it AND chosen to stay: it may rise only on Easy, in
//           an ordinary match (never a tournament, a lesson, the ball machine,
//           a serve), against an opponent you have already beaten on Easy,
//           after the coach said "You're ready for more" for that opponent
//           and you started another match against it anyway (edgeEarned);
//           then over the last `edge.points` points OF THIS MATCH (a count of
//           points since the last reset: older points never count), won >=
//           `edge.won` with contact >= `edge.contact` and no help in use
//           (zone and pace at 1): `edge.step` up, to at most `edge.max`.
//           Whenever that fails it steps down (no dead band): a step a
//           point, straight to 0 under `edge.keep` won, under
//           `edge.easeContact` contact or with help in use. 0 and the
//           window restarted at every match start (matchStart), opponent or
//           Play style change, mode change (lesson, drill), tournament, "New
//           player" (edgeReset). Your groundstrokes then keep
//           `edge.strength` x edge of your own shot (Assisted's way, a
//           hard swing's error can cost the point: `edge.check`; a wild
//           swipe's blend never looser than the normal one: `edge.wild`),
//           inside a narrower margin. Visible (game.js: one caption between
//           points the first time in a match, "Aim help: reduced" on the
//           Paused page) and in the session report (coach.edge,
//           coach.edgeOut); never stored, each session starts at 0.
//   suggest after a game: won >= `up.won` of the last `points` points with
//           contact >= `up.contact` -> "You're ready for more"; won <
//           `down.won` with contact < `down.contact` on a harder style ->
//           the easier one. Once per session each, never automatic.
//           Round 9: at a match's end from `matchPoints` points (the first
//           tiebreak); "more" at won >= 0.65, "help" at won < 0.3; on Easy
//           against Club and up, "help" is the opponent before (in a
//           tournament nothing: game.js).
//           Round 8: on Easy "more" is the next opponent (Beginner -> Club
//           -> Pro -> Legend; in a tournament the next event, game.js), not
//           Assisted (round 8: a novice won ~3 % of points there, Auto-move
//           off, a cliff; the closing pass made it a middle step, ~40 %: its
//           zone, Auto-move and the cue kept, and on Assisted "back to Easy"
//           may come after any game from `downEarly` points). Assisted is suggested only once you have beaten
//           Pro (or Legend) on Easy (noteMatch; remembered across sessions:
//           save / restore `beaten`), as "Want more control? Try Assisted:
//           you place the racket, the game still helps aim".
//           Polish pass 2: at the end of a FIRST match won >= `strong.won`
//           with contact >= `strong.contact` and full swings (the median
//           peak of your last swings >= FIRST_MATCH.rallyPeak), "ready for
//           more" goes one step further: "try Assisted: you aim your own
//           shots" (still one suggestion a session).
//   first   (polish pass 2) the lesson's end: firstMatchComfortable() reads
//           what the Easy lesson saw (every step first time, the serve's and
//           the rally's swing speeds, the rally contact's timing and how far
//           Easy had to bring the ball to the strings) and says whether its
//           end card may offer the Club opponent for this session
//           (FIRST_MATCH; main.js, src/ui/tutorial.js). Thresholds from the
//           population (test/helpers/population.js): see docs/dev/STATUS.md
//           "Polish pass 2".
//
// Pure logic: no DOM, no three.js, no clock, no randomness (everything moves
// on game events). Nothing allocates after construction except the
// suggestion object (once a session) and save().
//
// Persistence (main.js, settings.js loadJSON / saveJSON): per Play style
// {bias, widen} (Easy also its toss {side, up, fore}), versioned (version 1,
// without the toss, still read), clamped on load, and 30 % of the way back to
// neutral each new session (restore()).

export const COACH = Object.freeze({
  biasN: 12, // swings in the timing estimate (a median: one wild swing does not move it)
  minSwings: 4, // swings before the estimate is used (before that: the saved bias)
  dead: 0.05, // s: the shift is the estimate less this (an unbiased player's median of 12 wanders ~+-50 ms) ...
  maxShift: 0.15, // s: ... and the hit window's centre moves at most this far
  shiftRate: 0.04, // s a swing at most
  contactN: 20, // opponent balls in the contact rate
  minBalls: 6, // ... before it is used
  widenBelow: 0.75,
  easeAbove: 0.92,
  easeBalls: 20,
  widenStep: 0.05,
  widenEvery: 2, // balls between two steps out (a step needs time to show in the rate)
  maxWiden: 1.35,
  // (closing pass) on Assisted the zone starts small (assist.js ASSISTED_CONTACT, about the old
  // sweep's reach) and grows for a struggler, faster and further: up to `maxWiden` x, `widenStep` a step
  full: Object.freeze({ widenStep: 0.15, maxWiden: 4, widenBelow: 0.85, easeAbove: 0.95 }),
  // (third round) ... and against Club and up a little earlier and further: a novice met 7 balls in 10 there and won no match
  fullUp: Object.freeze({ widenStep: 0.15, maxWiden: 5, widenBelow: 0.92, easeAbove: 0.97 }),
  // (feel pass) on Light: the real strings with a small near-miss band; the coach may grow it (more than Easy's
  // zone, less than Assisted's) for a player who meets under 80 %
  // (9 of 10 pass: and faster, from under 85 %: a novice who won most points on Assisted won 1 in 4 here)
  light: Object.freeze({ widenStep: 0.6, maxWiden: 5.5, widenBelow: 0.85, easeAbove: 0.92 }),
  start: Object.freeze({ full: 2.5, light: 3.5, serve: 6, n: 10, contact: 0.9 }), // (feel pass: _startZone)
  relief: Object.freeze({
    n: 14,
    min: 4,
    rate: 0.2,
    ret: Object.freeze([0.92, 0.8]), // (third round: was .86, .74: with the opponent's gentler first shots you return more) return rate (contactRate): none .. all of it
    easy: Object.freeze({ rookie: Object.freeze([0.72, 0.25]), club: Object.freeze([0.64, 0.16, 0.68, 0.16]), pro: Object.freeze([0.51, 0.18]), legend: Object.freeze([0.54, 0.18]) }), // [from, span] of the points won (fourth round: were .6, .45, .45 with .2 from Club up: what a novice lost by being moved less)
    // (9 of 10 pass: from Club up too: Auto-move's capped blink is the contest for a good player, not for one who is losing already)
    full: Object.freeze({ rookie: Object.freeze([0.55, 0.3]), club: Object.freeze([0.56, 0.16, 0.68, 0.16]), pro: Object.freeze([0.5, 0.25]), legend: Object.freeze([0.42, 0.25]) }), // ([.., from, span]: over that share won it digs in, down to -1)
    // Assisted and Light, Club and up: while under `below` of at least `from` points: up to `more` further
    deep: Object.freeze({ full: Object.freeze({ below: 0.5, from: 6, more: 1 }), light: Object.freeze({ below: 0.42, from: 6, more: 0.6 }) }),
    light: Object.freeze({ rookie: Object.freeze([0.5, 0.25]), club: Object.freeze([0.46, 0.25, 0.7, 0.16]), pro: Object.freeze([0.4, 0.25]), legend: Object.freeze([0.36, 0.25]) }),
  }),
  step: Object.freeze({ n: 8, min: 5, up: 0.86, down: 0.75, rate: 0.25, pull: 0.3, pulls: 6, contact: 0.95 }),
  // (9 of 10 pass: from .92, span .3, rate .35: a sloppy club player lands 82 % and got a third of it: 83 % of the points on Assisted, 47 % here)
  aim: Object.freeze({ n: 12, min: 1, from: 0.96, span: 0.15, rate: 1, strength: 0.96, wild: 0.98, check: 18 }),
  tight: Object.freeze({ contact: 0.95, minBalls: 10, every: 2, step: 0.125, snap: 0.6, cap: 0.9, n: 12, room: 1.15 }), // (audit pass: see the header; cap: once in, never further than this, however long the pulls were)
  // k = 1 - (1 - min) x the struggle: the worst of (from - contact or arrived rate) / span, and of
  // (|timing bias| - biasFrom) / biasSpan (a bias the window's shift cannot take up: a slower ball is more time to be late in)
  pace: { min: 0.8, from: 0.9, span: 0.3, biasFrom: 0.1, biasSpan: 0.15, rate: 0.02 },
  serve: { after: 2, slow: 0.75, floorDrop: 0.1, maxLevel: 2 },
  // the float's spot (m from the Play style's: to the racket side, up, forward): see the header
  // (down to shoulder height, 0.45 m: a sidearm swing's; up as far as the view allows)
  toss: { gain: 0.5, n: 3, box: [[-0.35, 0.35], [-0.45, 0.35], [-0.25, 0.25]], minDist: 0.45, minFore: 0.15, maxDeg: 29.5, minFloor: 0.45 },
  // (round 9) the edge: see the header. strength / margin are at edge 1 (Assisted's aim, assist.js
  // ASSIST.full.aim); the final pass caps it at `max` (half of round 9's: your shot keeps at most 12.5 %)
  edge: { points: 10, won: 0.7, contact: 0.95, keep: 0.55, easeContact: 0.9, step: 0.25, max: 0.5, strength: 0.25, margin: [0.9, 0.5], check: 13, wild: 0.9 },
  points: 30,
  matchPoints: 7, // (round 9) at a match's end, from this many points (a first tiebreak: 7 or more; it never had 30)
  up: { won: 0.65, contact: 0.9 }, // (round 9: was 0.7)
  down: { won: 0.3, contact: 0.95 }, // (round 9: was 0.2 / 0.6: a player losing 7 points in 10 wants help unless it returns nearly every ball)
  quick: Object.freeze({ points: 7, of: 8 }), // (audit pass) at a change of ends or the end, once you took all of the last 7, or 7 of the last 8: ready for more
  loss: Object.freeze({ points: 10, won: 0.4 }), // (afterLoss) a match lost with this share of its points or less, from this many
  downEarly: 12, // (closing pass) on Assisted, "Want more help? Try Easy" after any game from this many points (not 30)
  decay: 0.3, // of the way back to neutral, each new session
  version: 2,
  storageKey: 'tennisvr.coach',
  // (polish pass 2) the first match's "one step further" for the clearly strong (afterGame)
  strong: { won: 0.85, contact: 0.95, swings: 4 },
});

// (polish pass 2) The lesson's end: is this player comfortable enough to be
// offered the Club opponent for their first match? (see the header, `first`)
// serveHead: m/s, the fastest moment of every serve swing that hit;
// rallyHead / rallySnap: every rally contact's head speed (m/s) and how far
// Easy brought the ball onto the strings (m); rallyErr / rallyPeak: every
// rally swing's timing error (s, either way) and peak head speed (m/s).
// From the population (test/helpers/population.js, 12 seeds a cell, the
// lesson's records: scratch offer-pop.mjs): a novice swings 2-12 m/s, so
// its lucky lessons reach a rally contact at 8-10.6 m/s with good timing;
// the club player's, the able first-timer's and the robot's full swings
// meet it at 11-25 m/s; a fast or wild swinger's are mistimed (> 90 ms) or
// need Easy to bring the ball 33-90 cm. This rule: robot 12 / 12 lessons,
// able first-timer 9 / 12, club player 4 / 12 (its random swing is often
// a push), every other cell 0 / 12.
export const FIRST_MATCH = Object.freeze({ serveHead: 7.5, rallyHead: 11, rallyPeak: 10, rallyErr: 0.09, rallySnap: 0.3, level: 'club', label: 'Club' });

// rec: {firstTime (every step passed first time), serves: [{head}], rally:
// [{head, snap}], swings: [{err, peak}]} (src/ui/tutorial.js lessonResult).
export function firstMatchComfortable(rec) {
  const F = FIRST_MATCH;
  if (!rec || !rec.firstTime) return false;
  const sv = rec.serves || [];
  const ra = rec.rally || [];
  const sw = rec.swings || [];
  if (!sv.length || !ra.length || !sw.length) return false;
  for (let i = 0; i < sv.length; i++) if (!(sv[i].head >= F.serveHead)) return false;
  for (let i = 0; i < ra.length; i++) if (!(ra[i].head >= F.rallyHead) || !(ra[i].snap <= F.rallySnap)) return false;
  for (let i = 0; i < sw.length; i++) if (!(Math.abs(sw[i].err) <= F.rallyErr) || !(sw[i].peak >= F.rallyPeak)) return false;
  return true;
}

// (polish pass 2) "ready for more", one step further (afterGame: a first match, the clearly strong)
export const STRONG_SUGGESTION = Object.freeze({ sub: "You're ready for more", key: 'Try Assisted: you aim your own shots', end: 'Try Assisted, you aim your own shots: B / Y › Play style › Assisted' });

// The Play styles the coach works on, easiest first (the suggestions' ladder).
export const COACH_STYLES = Object.freeze(['easy', 'full']);
const STYLE_LABEL = Object.freeze({ easy: 'Easy', full: 'Assisted', light: 'Light', off: 'Simulation' });
const LEVELS = Object.freeze(['rookie', 'club', 'pro', 'legend']);
const LEVEL_LABEL = Object.freeze({ rookie: 'Beginner', club: 'Club', pro: 'Pro', legend: 'Legend' });
const PRO = LEVELS.indexOf('pro');
// (round 8) the suggestion of Assisted, once Pro is beaten on Easy
// (round 9 final) end: its words on the end screen (two lines at most there: presenter.js, callout.js FINAL)
// (closing pass: Assisted is now a middle step: your own aim, a smaller swing zone, Auto-move and the cue kept)
export const ASSISTED_SUGGESTION = Object.freeze({ sub: 'Want more control?', key: 'Try Assisted: you aim, a smaller swing zone still helps you hit', end: 'Try Assisted: B / Y › Play style › Assisted' });

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

export class Coach {
  constructor() {
    const C = COACH;
    this._err = new Float64Array(C.biasN);
    this._peak = new Float64Array(C.biasN); // (polish pass 2) each swing's peak head speed (m/s; NaN: not known)
    this._sort = new Float64Array(C.biasN);
    this._pulls = new Float64Array(C.tight.n);
    this._hit = new Uint8Array(C.contactN);
    this._in = new Uint8Array(C.aim.n); // your last rally balls: landed in
    this._pw = new Uint8Array(C.points); // points: won
    this._pb = new Uint16Array(C.points); // ... opponent balls played in it
    this._ph = new Uint16Array(C.points); // ... of them returned
    this.style = 'easy';
    this.returning = false; // (setReturning)
    this.beginner = false; // the opponent is the Beginner (setBeginner)
    // per Play style: what is remembered between sessions
    // (feel pass: Light's is this session's only: not stored)
    this.memory = { easy: { bias: 0, widen: 1, toss: [0, 0, 0] }, full: { bias: 0, widen: 1 }, light: { bias: 0, widen: 1 } };
    this.toss = new Float64Array(3); // the float's spot now (m from the Play style's: racket side, up, forward)
    this._spots = new Float64Array(COACH.toss.n * 3); // where your last serve swings went (the same frame)
    this._sortT = new Float64Array(COACH.toss.n);
    this.suggested = { up: false, down: false };
    this.beaten = { easy: -1, full: -1 }; // (round 8) per Play style, the hardest opponent beaten (LEVELS index; -1: none)
    // (round 9 final) the edge's permission: "ready for more" shown against this opponent ('' none), at this match count
    this._upFor = '';
    this._upAt = -1;
    this._matches = 0; // match starts this session (matchStart)
    this._ended = 0; // (polish pass 2) matches ended this session (afterGame with matchOver): the first is a "first match"
    this._edgeN = 0; // points since the edge's last reset (its window counts only these)
    // the derived tables, mutated in place (never re-created)
    this._contact = {};
    this._contactBase = null;
    this._contactVer = -1;
    this._hang = {};
    this._hangBase = null;
    this._hangVer = -1;
    this._aimCfg = {}; // (round 9: the edge's) the Play style's table with its aim replaced ...
    this._aim = {}; // ... by this
    this._aimBase = null;
    this._aimEdge = -1;
    this.version = 0; // bumps whenever shift / widen / serve change (the derived tables follow)
    this.reset();
  }

  // Forget everything learned for the current style (and the session's numbers).
  reset() {
    this._nErr = 0;
    this._iErr = 0;
    this._nBall = 0;
    this._iBall = 0;
    this.balls = 0;
    this.swings = 0;
    this._sinceWiden = 0;
    this._goodRun = 0;
    this._nPt = 0;
    this._iPt = 0;
    this._ptBalls = 0;
    this._ptHits = 0;
    this.prior = 0; // the saved bias, until the player's own swings take over
    this.bias = 0; // s, + = late (the estimate)
    this.shift = 0; // s, the window's centre now (+ = later)
    this.widen = 1;
    this.tight = 0; // (audit pass) 0 .. 1: the pull limit in from the Play style's to COACH.tight.snap
    this._sinceTight = 0;
    this._nPull = 0;
    this._iPull = 0;
    this.pace = 1;
    this.serveLevel = 0;
    this._unhit = 0;
    this._autoA = -1;
    this._autoL = -1;
    this._autoArr = 0;
    this._autoN = 0;
    this.edge = 0; // (round 9) see the header
    this._edgeN = 0;
    this.relief = 0; // (feel pass) see the header
    this._reliefN = 0;
    this.step = 0; // (9 of 10 pass) see the header
    this.aim = 0;
    this._nIn = 0;
    this._iIn = 0;
    this.toss.fill(0);
    this._nSpot = 0;
    this._iSpot = 0;
    this.version++;
  }

  // Forget what was learned for every style (the menu's Reset coach).
  resetAll() {
    this._neutral();
    this.beaten.easy = this.beaten.full = -1;
    this._upFor = '';
    this._upAt = -1;
    this.reset();
  }

  // (round 9 final) The edge back to 0 and its window restarted (an
  // opponent, Play style or mode change, a tournament, a lesson, the ball machine).
  edgeReset() {
    this._edgeN = 0;
    if (this.edge === 0) return;
    this.edge = 0;
    this.version++;
  }

  // (feel pass) Another opponent, a tournament: the relief starts again from nothing.
  reliefReset() {
    this._reliefN = 0;
    this.relief = 0;
    this.step = 0;
  }

  // (9 of 10 pass) After a point (reliefStep counted it): the Beginner's step up; on: it may have one here.
  stepStep(on) {
    const S = COACH.step;
    const n = Math.min(this._reliefN, this._nPt, S.n);
    if (!on) this.step = 0;
    if (!on || n < S.min) return;
    let won = 0;
    for (let i = 1; i <= n; i++) won += this._pw[(this._iPt - i + COACH.points) % COACH.points];
    const last = this._pw[(this._iPt - 1 + COACH.points) % COACH.points]; // (down after a lost point only, up after a won one)
    if (!last) {
      if (won / n <= S.down) this.step = Math.max(0, this.step - S.rate);
    } else if (won / n >= S.up && (this.step > 0 || this._able())) this.step = Math.min(1, this.step + S.rate);
  }

  // Meets nearly every ball, near the strings, without the coach's help?
  _able() {
    const S = COACH.step;
    return this.contactRate >= S.contact - 1e-9 && this.widen <= 1 + 1e-9 && this.pace > 0.995 && this._nPull >= S.pulls && this._medianPull() <= S.pull;
  }

  _medianPull() {
    const v = this._sort; // (tight.n <= biasN)
    const n = this._nPull;
    for (let i = 0; i < n; i++) {
      const x = this._pulls[i];
      let j = i - 1;
      while (j >= 0 && v[j] > x) {
        v[j + 1] = v[j];
        j--;
      }
      v[j + 1] = x;
    }
    return n % 2 ? v[(n - 1) / 2] : 0.5 * (v[n / 2 - 1] + v[n / 2]);
  }

  // (feel pass) After a point (notePoint counted it): R = COACH.relief's [from, span] for this Play style and
  // opponent, or null (none); returns: only as far as your return rate is low too; deep: L.deep applies.
  reliefStep(R, returns, deep = false) {
    const L = COACH.relief;
    this._reliefN++;
    let k = 0;
    const n = Math.min(this._reliefN, this._nPt, L.n);
    if (R && n >= L.min) {
      let won = 0;
      for (let i = 1; i <= n; i++) won += this._pw[(this._iPt - i + COACH.points) % COACH.points];
      k = clamp((R[0] - won / n) / R[1], 0, 1);
      if (R.length > 2 && won / n > R[2]) k = -clamp((won / n - R[2]) / R[3], 0, 1);
      // still losing heavily with all of it: further (never the Beginner, never Easy)
      const D = deep ? L.deep[this.style] : null;
      if (D && n >= D.from && won / n < D.below) k += D.more * clamp((D.below - won / n) / 0.15, 0, 1);
      if (returns && k > 0) k *= clamp((L.ret[0] - this.contactRate) / (L.ret[0] - L.ret[1]), 0, 1);
    }
    this.relief = clamp(k, this.relief - L.rate, this.relief + L.rate);
  }

  // (feel pass) One of your rally balls: did it land in? (Light's aim help follows it: aimLight)
  noteIn(ok) {
    const A = COACH.aim;
    this._in[this._iIn] = ok ? 1 : 0;
    this._iIn = (this._iIn + 1) % A.n;
    if (this._nIn < A.n) this._nIn++;
    if (this._nIn < A.min) return;
    let h = 0;
    for (let i = 0; i < this._nIn; i++) h += this._in[i];
    const a = clamp(clamp((A.from - h / this._nIn) / A.span, 0, 1), this.aim - A.rate, this.aim + A.rate);
    if (a !== this.aim) this.version++;
    this.aim = a;
  }

  // A match (or practice session) starts: the edge back to 0, its window restarted.
  matchStart() {
    this._matches++;
    this.edgeReset();
  }

  // May the edge rise against `difficulty` on Easy? Only once you have beaten
  // it on Easy, been told "You're ready for more" for it, and started another
  // match against it since (the caller checks Easy, an ordinary match, no tournament).
  edgeEarned(difficulty) {
    const L = LEVELS.indexOf(difficulty);
    return L >= 0 && this.beaten.easy >= L && this._upFor === difficulty && this._matches > this._upAt;
  }

  // A match lost heavily, on any Play style (Simulation too, where the coach itself is off): the end card's line.
  // won / points: this match's. Light and Simulation: Assisted, the game's help with your own swing; else the opponent
  // before; else (Assisted against the Beginner) Easy. Not in a tournament (game.js). null: it was close.
  afterLoss(won, points, difficulty, style) {
    const L = COACH.loss;
    if (points < L.points || won > L.won * points) return null;
    const i = LEVELS.indexOf(difficulty);
    if (style === 'light' || style === 'off') return { dir: 'down', style: 'full', key: `B / Y › Play style › ${STYLE_LABEL.full}`, sub: 'Want more help? Try' };
    if (i > 0) return { dir: 'down', difficulty: LEVELS[i - 1], key: `B / Y › Next opponent › ${LEVEL_LABEL[LEVELS[i - 1]]}`, sub: 'Try a level down' };
    return style === 'full' ? { dir: 'down', style: 'easy', key: `B / Y › Play style › ${STYLE_LABEL.easy}`, sub: 'Want more help? Try' } : null;
  }

  // A match over (round 8): won against `difficulty` on Play style `style`.
  noteMatch(won, difficulty, style) {
    const L = LEVELS.indexOf(difficulty);
    if (!won || L < 0 || !(style in this.beaten)) return;
    if (L > this.beaten[style]) this.beaten[style] = L;
  }

  _neutral() {
    for (const k of COACH_STYLES) this.memory[k] = k === 'easy' ? { bias: 0, widen: 1, toss: [0, 0, 0] } : { bias: 0, widen: 1 };
    this.memory.light = { bias: 0, widen: 1 };
  }

  // The Play style changed: keep what was learned for the old one, start the new one from its memory.
  setStyle(style) {
    if (style === this.style) return;
    this._remember();
    this.style = style;
    const m = this.memory[style];
    this.reset();
    if (m) {
      this.prior = m.bias;
      // (the same formula as a session's: the bias less the dead band, bounded)
      this.shift = shiftFor(m.bias);
      this.bias = m.bias;
      this.widen = m.widen;
      if (m.toss) for (let i = 0; i < 3; i++) this.toss[i] = m.toss[i];
    }
    this.version++;
  }

  _remember() {
    const m = this.memory[this.style];
    if (!m) return;
    m.bias = this._nErr >= COACH.minSwings ? this.bias : this.prior;
    m.widen = this.widen;
    if (m.toss) for (let i = 0; i < 3; i++) m.toss[i] = this.toss[i];
  }

  // ------------------------------------------------------------ inputs --

  // A swing at an opponent's ball: its timing error (s, + = late; easyHit.js
  // TimingProbe) and (polish pass 2) its peak head speed (m/s, optional).
  noteSwing(err, peak = NaN) {
    if (!Number.isFinite(err)) return;
    const C = COACH;
    this._err[this._iErr] = err;
    this._peak[this._iErr] = Number.isFinite(peak) ? peak : NaN;
    this._iErr = (this._iErr + 1) % C.biasN;
    if (this._nErr < C.biasN) this._nErr++;
    this.swings++;
    // the estimate: the median of the last biasN, the saved bias until there are minSwings
    if (this._nErr >= C.minSwings) {
      const k = this._nErr;
      const v = this._sort;
      // (an insertion sort of at most biasN: no subarray, nothing allocated)
      for (let i = 0; i < k; i++) {
        const x = this._err[i];
        let j = i - 1;
        while (j >= 0 && v[j] > x) {
          v[j + 1] = v[j];
          j--;
        }
        v[j + 1] = x;
      }
      this.bias = k % 2 ? v[(k - 1) / 2] : 0.5 * (v[k / 2 - 1] + v[k / 2]);
    }
    const b = this._nErr >= C.minSwings ? this.bias : this.prior;
    const target = shiftFor(b);
    const d = clamp(target - this.shift, -C.shiftRate, C.shiftRate);
    if (d !== 0) {
      this.shift += d;
      if (Math.abs(this.shift) < 1e-9) this.shift = 0;
      this.version++;
    }
  }

  // (polish pass 2) The swings noted since the count was `since` (this.swings
  // then), oldest first, at most biasN: [{err, peak}] (the lesson's end: allocates, once).
  swingsSince(since) {
    const k = Math.min(this.swings - since, this._nErr, COACH.biasN);
    const out = [];
    for (let j = k; j >= 1; j--) {
      const i = (this._iErr - j + COACH.biasN) % COACH.biasN;
      out.push({ err: this._err[i], peak: this._peak[i] });
    }
    return out;
  }

  // (polish pass 2) The median peak head speed of the last swings noted (NaN: fewer than n known).
  medianPeak(n = COACH.strong.swings) {
    const v = this._sort;
    let k = 0;
    for (let j = 1; j <= this._nErr; j++) {
      const x = this._peak[(this._iErr - j + COACH.biasN) % COACH.biasN];
      if (!Number.isFinite(x)) continue;
      let q = k - 1;
      while (q >= 0 && v[q] > x) {
        v[q + 1] = v[q];
        q--;
      }
      v[q + 1] = x;
      k++;
    }
    if (k < n) return NaN;
    return k % 2 ? v[(k - 1) / 2] : 0.5 * (v[k / 2 - 1] + v[k / 2]);
  }

  // An opponent's ball you could play is over: returned (hit) or not.
  // match: it was a match's ball (only those count toward the point's tally
  // the suggestions read; a warm-up or ball-machine ball still teaches the
  // zone and the pace).
  noteBall(hit, match = true) {
    const C = COACH;
    this._hit[this._iBall] = hit ? 1 : 0;
    this._iBall = (this._iBall + 1) % C.contactN;
    if (this._nBall < C.contactN) this._nBall++;
    this.balls++;
    if (match) {
      this._ptBalls++;
      if (hit) this._ptHits++;
    }
    this._sinceWiden++;
    if (this.beginner && this.style !== 'easy') this.version++; // (_startZone)
    if (this._nBall < C.minBalls) return;
    const rate = this.contactRate;
    // the zone: out a step at a time while the rate is low, back a step after easeBalls good balls in a row
    const W = this.style === 'full' ? (this.beginner ? C.full : C.fullUp) : this.style === 'light' ? C.light : C;
    if (rate < W.widenBelow) {
      this._goodRun = 0;
      if (this.widen < W.maxWiden - 1e-9 && this._sinceWiden >= C.widenEvery) {
        this.widen = Math.min(W.maxWiden, this.widen + W.widenStep);
        this._sinceWiden = 0;
        this.version++;
      }
    } else if (rate > W.easeAbove) {
      if (++this._goodRun >= C.easeBalls && this.widen > 1 + 1e-9) {
        this.widen = Math.max(1, this.widen - W.widenStep);
        this._goodRun = 0;
        this._sinceWiden = 0;
        this.version++;
      }
    } else this._goodRun = 0;
    // (audit pass) the pull's limit: in while nearly every ball is met, back out when not
    const G = C.tight;
    const t0 = this.tight;
    if (rate < G.contact - 1e-9 || this.widen > 1 + 1e-9) this.tight = Math.max(0, this.tight - 2 * G.step);
    else if (this._nBall >= G.minBalls && this.tight < 1 && ++this._sinceTight >= G.every) {
      this._sinceTight = 0;
      this.tight = Math.min(1, this.tight + G.step);
    }
    if (this.tight !== t0) this.version++;
    // the pace (read by the game only where it applies)
    const P = C.pace;
    // (Auto-move's arrived rate counts only while the contact suffers too: a player who walks
    // with the stick leaves the carries late and hits everything)
    const arr = this._autoN >= 4 && rate <= C.easeAbove ? this._autoArr / this._autoN : 1;
    const worst = Math.min(rate, arr);
    const tb = this._nErr >= C.minSwings ? Math.abs(this.bias) : 0;
    const struggle = Math.max(clamp((P.from - worst) / P.span, 0, 1), clamp((tb - P.biasFrom) / P.biasSpan, 0, 1));
    const k = 1 - (1 - P.min) * struggle;
    this.pace += clamp(k - this.pace, -P.rate, P.rate);
  }

  // (audit pass) How far (m) the strings were from a ball you met (assist.js contact.snap): the last tight.n.
  notePull(m) {
    if (!(m >= 0)) return;
    const G = COACH.tight;
    this._pulls[this._iPull] = m;
    this._iPull = (this._iPull + 1) % G.n;
    if (this._nPull < G.n) this._nPull++;
    if (this.tight > 0) this.version++;
  }

  // (feel pass) Against the Beginner on Assisted and Light the zone starts grown (COACH.start): a short match was over
  // before it had. It is the Play style's own once you have met nearly every one of `n` balls; for a
  // struggler `widen` has taken over by then.
  _startZone() {
    if (!this.beginner) return 1;
    const S = COACH.start;
    if (this.returning) {
      if (this.style === 'full') return S.serve;
      // (Light: gone after 4 balls for a player who meets them: so big a zone met a good swing early, off its line,
      // and a skilled player's returns went out: 70 % of the points against the Beginner, not 97 %)
      return this.style === 'light' && !(this._nBall >= 4 && this.contactRate >= S.contact) ? S.serve : 1;
    }
    const z = this.style === 'full' ? S.full : this.style === 'light' ? S.light : 1;
    return this._nBall >= S.n && this.contactRate >= S.contact ? 1 : z;
  }

  // (game.js) The ball coming is a serve: against the Beginner the return has the whole zone (one swing in four at
  // its slow serve missed on Assisted).
  setReturning(on) {
    if (this.returning === on) return;
    this.returning = on;
    if (this.beginner) this.version++;
  }

  // (game.js) The opponent is the Beginner (_startZone).
  setBeginner(on) {
    if (this.beginner === !!on) return;
    this.beginner = !!on;
    this.version++;
  }

  // The least the pull's limit may come in to now.
  _pullFloor(snap) {
    const G = COACH.tight;
    if (this._nPull < G.n) return snap;
    let m = G.snap;
    for (let i = 0; i < G.n; i++) if (this._pulls[i] * G.room > m) m = this._pulls[i] * G.room;
    if (m > G.cap) m = G.cap;
    return m < snap ? m : snap;
  }

  // Auto-move's running totals (HumanShell: carries that arrived before the ball, and late ones).
  noteAuto(arrived, late) {
    if (this._autoA < 0) {
      this._autoA = arrived;
      this._autoL = late;
      return;
    }
    const da = arrived - this._autoA;
    const dl = late - this._autoL;
    if (da <= 0 && dl <= 0) return;
    this._autoA = arrived;
    this._autoL = late;
    // an exponential memory of ~20 carries
    const n = da + dl;
    this._autoArr = this._autoArr * 0.95 ** n + da;
    this._autoN = this._autoN * 0.95 ** n + n;
  }

  // Your floating serve toss: hit, or it floated down unhit.
  noteToss(hit) {
    const S = COACH.serve;
    const old = this.serveLevel;
    if (hit) {
      this._unhit = 0;
      this.serveLevel = 0;
    } else {
      this._unhit++;
      this.serveLevel = Math.min(S.maxLevel, Math.floor(this._unhit / S.after));
    }
    if (this.serveLevel !== old) this.version++;
  }

  // Your serve swing at the floating toss (Easy): where the strings' path
  // came nearest it, strings - ball (m) to your racket side, up and forward;
  // base: the Play style's float (ASSIST.easy.hang). The next float moves
  // toss.gain of the way to where you swing (the median of the last toss.n),
  // within the bounds (see the header).
  noteServeSwing(side, up, fore, base) {
    if (!Number.isFinite(side) || !Number.isFinite(up) || !Number.isFinite(fore)) return;
    const C = COACH.toss;
    const T = this.toss;
    const S = this._spots;
    const i = this._iSpot * 3;
    S[i] = T[0] + side;
    S[i + 1] = T[1] + up;
    S[i + 2] = T[2] + fore;
    this._iSpot = (this._iSpot + 1) % C.n;
    if (this._nSpot < C.n) this._nSpot++;
    const n = this._nSpot;
    const v = this._sortT;
    for (let a = 0; a < 3; a++) {
      // the median of the last n (an insertion sort: nothing allocated)
      for (let k = 0; k < n; k++) {
        const x = S[k * 3 + a];
        let j = k - 1;
        while (j >= 0 && v[j] > x) {
          v[j + 1] = v[j];
          j--;
        }
        v[j + 1] = x;
      }
      const m = n % 2 ? v[(n - 1) / 2] : 0.5 * (v[n / 2 - 1] + v[n / 2]);
      T[a] += C.gain * (m - T[a]);
    }
    this._tossBounds(base);
    this.version++;
  }

  // The float's spot within the box, and (with the Play style's table) in view, in front, not too near.
  _tossBounds(base) {
    const C = COACH.toss;
    const T = this.toss;
    for (let i = 0; i < 3; i++) T[i] = clamp(T[i], C.box[i][0], C.box[i][1]);
    if (!base || base.inFront === undefined) return;
    let s = base.side + T[0];
    let u = base.aboveEyes + T[1];
    let f = base.inFront + T[2];
    if (f < C.minFore) f = C.minFore;
    // never nearer the eyes than minDist (out in front)
    const r2 = s * s + u * u + f * f;
    if (r2 < C.minDist * C.minDist) f = Math.sqrt(Math.max(0, C.minDist * C.minDist - s * s - u * u));
    // its apex (apexAboveContact over it) at most maxDeg above the horizon
    const top = Math.tan((C.maxDeg * Math.PI) / 180) * Math.sqrt(s * s + f * f) - (base.apexAboveContact || 0);
    if (u > top) u = top;
    T[0] = s - base.side;
    T[1] = u - base.aboveEyes;
    T[2] = f - base.inFront;
  }

  // The point in progress is abandoned (a restart, a new mode): its balls
  // count for no point.
  clearPoint() {
    this._ptBalls = 0;
    this._ptHits = 0;
  }

  // A point is over (won: you won it). edgeOk: the edge may rise in this
  // match (game.js: Easy, an ordinary match, no tournament, edgeEarned).
  notePoint(won, edgeOk = false) {
    const N = COACH.points;
    this._pw[this._iPt] = won ? 1 : 0;
    this._pb[this._iPt] = Math.min(65535, this._ptBalls);
    this._ph[this._iPt] = Math.min(65535, this._ptHits);
    this._iPt = (this._iPt + 1) % N;
    if (this._nPt < N) this._nPt++;
    this._ptBalls = 0;
    this._ptHits = 0;
    this._edgeN++;
    this._edgeStep(edgeOk);
  }

  // (round 9) The edge after a point: over the last edge.points points of
  // this match (see the header). ok: it may rise here (notePoint).
  _edgeStep(ok) {
    const E = COACH.edge;
    const N = COACH.points;
    const n = Math.min(this._edgeN, this._nPt, E.points);
    let won = 0;
    let balls = 0;
    let hits = 0;
    for (let k = 1; k <= n; k++) {
      const i = (this._iPt - k + N) % N;
      won += this._pw[i];
      balls += this._pb[i];
      hits += this._ph[i];
    }
    const w = n > 0 ? won / n : 0;
    const c = balls > 0 ? hits / balls : 1;
    const help = this.widen > 1 + 1e-9 || this.pace < 0.995;
    const old = this.edge;
    if (ok && n >= E.points && w >= E.won && c >= E.contact && !help) this.edge = Math.min(E.max, this.edge + E.step);
    else if (this.edge > 0) {
      // (no dead band) a step down a point, straight to 0 when it is clearly not earned
      if (!ok || help || w < E.keep || c < E.easeContact) this.edge = 0;
      else this.edge = Math.max(0, this.edge - E.step);
    }
    if (this.edge < 1e-9) this.edge = 0;
    if (this.edge !== old) this.version++;
  }

  // (audit pass) The last points all but one yours (COACH.quick)? (9 of 10 pass) Or, eight points in, the
  // Beginner is stepped up (`step`): earned the same way, and its harder play must not hold the offer back.
  _dominant() {
    const Q = COACH.quick;
    const n = Math.min(this._nPt, Q.of);
    let won = 0;
    for (let k = 1; k <= n; k++) won += this._pw[(this._iPt - k + COACH.points) % COACH.points];
    return won >= Q.points || (n === Q.of && this.step > 0);
  }

  // After a game: a suggestion to move up or down, once a session each, or
  // null. ctx: {style, difficulty, matchOver} (matchOver: that game ended the
  // match, and the menu's first page offers the next opponent; mid-match the
  // opponent is on the Match page). Returns {dir: 'up' | 'down', key, sub, style?, difficulty?}.
  // ctx.tournament (round 9 final): in a tournament an opponent is no
  // suggestion (a level up is the next event, ctx.nextEvent, game.js; none:
  // nothing); a suggestion not shown is not used up.
  afterGame(ctx) {
    const C = COACH;
    // (polish pass 2) this ends the session's first match (counted before anything returns)
    const first = !!ctx.matchOver && this._ended === 0;
    if (ctx.matchOver) this._ended++;
    const need = ctx.matchOver ? C.matchPoints : C.points;
    // (closing pass) on Assisted "back to Easy" may come after any game from downEarly points
    const needDown = ctx.style === 'full' && !ctx.matchOver ? Math.min(need, C.downEarly) : need;
    const quick = (ctx.changeEnds || ctx.matchOver) && this._dominant();
    if (ctx.midGame && !quick) return null; // (a tiebreak's change of ends: only this)
    if (this._nPt < Math.min(need, needDown) && !quick) return null;
    let won = 0;
    let balls = 0;
    let hits = 0;
    for (let i = 0; i < this._nPt; i++) {
      won += this._pw[i];
      balls += this._pb[i];
      hits += this._ph[i];
    }
    const w = won / this._nPt;
    const c = balls > 0 ? hits / balls : 1;
    const style = ctx.style;
    const shown = (s) => !(ctx.tournament && s.difficulty && !(s.dir === 'up' && ctx.nextEvent));
    if ((quick || (this._nPt >= need && w >= C.up.won)) && !this.suggested.up && c >= C.up.contact) {
      const i = COACH_STYLES.indexOf(style);
      const L = LEVELS.indexOf(ctx.difficulty);
      let s = null;
      // (polish pass 2) a first match won >= strong.won, contact >= strong.contact, full swings: one step further
      const strong = first && !ctx.tournament && style === 'easy' && w >= C.strong.won && c >= C.strong.contact && this.medianPeak() >= FIRST_MATCH.rallyPeak;
      if (strong) s = { dir: 'up', style: 'full', key: STRONG_SUGGESTION.key, sub: STRONG_SUGGESTION.sub, end: STRONG_SUGGESTION.end, strong: true };
      // (round 8) Easy: Assisted only once Pro is beaten on Easy and you are playing Pro or Legend; else the next opponent
      else if (style === 'easy' && this.beaten.easy >= PRO && (L >= PRO || L < 0)) s = { dir: 'up', style: 'full', key: ASSISTED_SUGGESTION.key, sub: ASSISTED_SUGGESTION.sub, end: ASSISTED_SUGGESTION.end };
      else if (i >= 0 && L >= 0 && L < LEVELS.length - 1) {
        const next = LEVELS[L + 1];
        const where = ctx.matchOver ? 'Next opponent' : 'Match › Opponent';
        s = { dir: 'up', difficulty: next, key: `B / Y › ${where} › ${LEVEL_LABEL[next]}`, sub: "You're ready for more" };
      }
      if (s && shown(s)) {
        this.suggested.up = true;
        // (round 9 final) the edge's permission: told against this opponent (edgeEarned)
        // (audit pass: told again against the same one, now also at a change of ends: the first time counts)
        if (!ctx.tournament && L >= 0 && this._upFor !== ctx.difficulty) {
          this._upFor = ctx.difficulty;
          this._upAt = this._matches;
        }
        return s;
      }
    }
    if (this._nPt >= Math.min(need, needDown) && !this.suggested.down && w < C.down.won && c < C.down.contact) {
      const i = COACH_STYLES.indexOf(style);
      const L = LEVELS.indexOf(ctx.difficulty);
      let s = null;
      if (style === 'easy' && L > 0) {
        // (round 9) Easy: the opponent before
        const prev = LEVELS[L - 1];
        s = { dir: 'down', difficulty: prev, key: `B / Y › Match › Opponent › ${LEVEL_LABEL[prev]}`, sub: 'Want more help? Try' };
      } else {
        const easier = i > 0 ? COACH_STYLES[i - 1] : style === 'light' || style === 'off' ? 'full' : null;
        if (easier) s = { dir: 'down', style: easier, key: `B / Y › Play style › ${STYLE_LABEL[easier]}`, sub: 'Want more help? Try' };
      }
      if (s && shown(s)) {
        this.suggested.down = true;
        return s;
      }
    }
    return null;
  }

  // ------------------------------------------------------------ outputs --

  // The contact rate over the last contactN balls (1 with none yet).
  get contactRate() {
    if (!this._nBall) return 1;
    let h = 0;
    for (let i = 0; i < this._nBall; i++) h += this._hit[i];
    return h / this._nBall;
  }

  // The swing-now cue moves with the window: + = the cue that much earlier (a late player).
  get cueShift() {
    return this.shift;
  }

  // Easy's contact table with the coach's centre and widening (the same
  // object every time, refreshed when something changed). base: ASSIST.easy.contact.
  contactCfg(base) {
    if (this._contactBase === base && this._contactVer === this.version) return this._contact;
    const c = this._contact;
    Object.assign(c, base);
    const w = Math.max(this.widen, this._startZone());
    c.headR = base.headR * w;
    c.handR = base.handR * w;
    c.armR = base.armR * w;
    c.window = base.window * w;
    if (base.snap > 0) c.snap = base.snap + (this._pullFloor(base.snap) - base.snap) * this.tight; // (audit pass)
    c.centre = -this.shift; // easyHit: the ball's time offset at the centre (a late swing meets the ball's past)
    // the assisted sweep (Assisted): a bigger ball and near-miss band, and the
    // contact-time window stretched toward the bias
    if (base.ballScale !== undefined && !base.zone) {
      c.ballScale = base.ballScale * w;
      c.grow = base.grow * w;
      c.growAcross = base.growAcross * w;
      // (feel pass: the timing window and the longest jump grow too: a swing 60 ms off is what misses, not the ball's size)
      c.lookBack = (base.lookBack || 0) * w + Math.max(0, this.shift);
      c.lookAhead = (base.lookAhead || 0) * w + Math.max(0, -this.shift);
      c.maxJump = (base.maxJump || 0) * Math.min(w, 2.5) + 6 * Math.abs(this.shift);
      if (base.plane > 0) c.plane = base.plane * w;
    }
    this._contactBase = base;
    this._contactVer = this.version;
    return c;
  }

  // (round 9) Easy's table with the edge's aim (see the header): base itself
  // while the edge is 0, else the same object every time, refreshed when
  // the edge changes. base: ASSIST.easy (the whole Play style table).
  aimCfg(base) {
    const e = Math.min(this.edge, COACH.edge.max);
    if (!(e > 0) || !base || !base.aim) return base;
    if (this._aimBase === base && this._aimEdge === e) return this._aimCfg;
    const E = COACH.edge;
    const a = Object.assign(this._aim, base.aim);
    a.strength = 1 - E.strength * e;
    a.margin = E.margin[0] + (E.margin[1] - E.margin[0]) * e;
    a.check = E.check;
    a.wild = Math.max(E.wild, a.strength); // (a wild swipe's one blend: never looser than the normal one)
    Object.assign(this._aimCfg, base);
    this._aimCfg.aim = a;
    this._aimBase = base;
    this._aimEdge = e;
    return this._aimCfg;
  }

  // (feel pass) Light's table with the coach's aim help: base itself while it is 0 (aim: see the header).
  aimLight(base) {
    if (!(this.aim > 0) || !base || !base.aim) return base;
    if (this._aimBase === base && this._aimEdge === -2 - this.aim) return this._aimCfg;
    const A = COACH.aim;
    const k = this.aim;
    const a = Object.assign(this._aim, base.aim);
    a.strength = base.aim.strength + (A.strength - base.aim.strength) * k;
    a.wild = base.aim.wild + (A.wild - base.aim.wild) * k;
    a.check = base.aim.check + (A.check - base.aim.check) * k;
    Object.assign(this._aimCfg, base);
    this._aimCfg.aim = a;
    this._aimBase = base;
    this._aimEdge = -2 - k;
    return this._aimCfg;
  }

  // Easy's floating toss with the coach's serve level (the same object every time).
  // (and its spot where you swing: toss)
  hangCfg(base) {
    const T = this.toss;
    const moved = T[0] !== 0 || T[1] !== 0 || T[2] !== 0;
    if (this.serveLevel === 0 && !moved) return base;
    if (this._hangBase === base && this._hangVer === this.version) return this._hang;
    const h = this._hang;
    Object.assign(h, base);
    const k = COACH.serve.slow ** this.serveLevel;
    h.speed = base.speed * k;
    h.fast = base.fast * k;
    h.floor = base.floor - COACH.serve.floorDrop * this.serveLevel;
    if (moved && base.inFront !== undefined) {
      this._tossBounds(base); // (a spot restored from storage: within this table's view)
      h.side = base.side + T[0];
      h.aboveEyes = base.aboveEyes + T[1];
      h.inFront = base.inFront + T[2];
      if (T[1] < 0) h.floor = Math.max(COACH.toss.minFloor, h.floor + T[1]); // (a lower float as long a float)
    }
    this._hangBase = base;
    this._hangVer = this.version;
    return h;
  }

  // ------------------------------------------------------- persistence --

  // What to store: {v, styles: {easy: {bias, widen, toss: {side, up, fore}}, full: {bias, widen}}, beaten?: {easy: 'pro', ...}}.
  save() {
    this._remember();
    const styles = {};
    for (const k of COACH_STYLES) {
      const m = this.memory[k];
      styles[k] = { bias: round3(m.bias), widen: round3(m.widen) };
      if (m.toss) styles[k].toss = { side: round3(m.toss[0]), up: round3(m.toss[1]), fore: round3(m.toss[2]) };
    }
    const out = { v: COACH.version, styles };
    // (round 8) the hardest opponent beaten on each Play style: kept as it is (no decay)
    for (const k of COACH_STYLES) {
      if (this.beaten[k] < 0) continue;
      out.beaten = out.beaten || {};
      out.beaten[k] = LEVELS[this.beaten[k]];
    }
    return out;
  }

  // A new session from what was stored (anything: validated, clamped), each
  // value COACH.decay of the way back to neutral. Starts the current style from it.
  restore(stored) {
    this._neutral();
    const v = stored && typeof stored === 'object' ? Number(stored.v) : NaN;
    if ((v === COACH.version || v === 1) && stored.styles && typeof stored.styles === 'object') {
      for (const k of COACH_STYLES) {
        const s = stored.styles[k];
        if (!s || typeof s !== 'object') continue;
        const b = Number(s.bias);
        const w = Number(s.widen);
        const keep = 1 - COACH.decay;
        if (Number.isFinite(b)) this.memory[k].bias = round3(clamp(b, -COACH.maxShift, COACH.maxShift) * keep);
        if (Number.isFinite(w)) this.memory[k].widen = round3(1 + (clamp(w, 1, k === 'full' ? COACH.fullUp.maxWiden : COACH.maxWiden) - 1) * keep);
        const t = s.toss;
        const mt = this.memory[k].toss;
        if (mt && t && typeof t === 'object') {
          const box = COACH.toss.box;
          const xs = [Number(t.side), Number(t.up), Number(t.fore)];
          for (let i = 0; i < 3; i++) if (Number.isFinite(xs[i])) mt[i] = round3(clamp(xs[i], box[i][0], box[i][1]) * keep);
        }
      }
    }
    this.beaten.easy = this.beaten.full = -1;
    const bt = stored && typeof stored === 'object' && stored.beaten && typeof stored.beaten === 'object' ? stored.beaten : null;
    if (bt) for (const k of COACH_STYLES) this.beaten[k] = LEVELS.indexOf(bt[k]);
    const style = this.style;
    this.style = '';
    this.setStyle(style);
  }
}

const round3 = (x) => Math.round(x * 1000) / 1000;

// The window's shift for a timing bias b (s): b less the dead band, at most
// maxShift either way (a session's notes and a restored style alike).
function shiftFor(b) {
  const C = COACH;
  return clamp(b > C.dead ? b - C.dead : b < -C.dead ? b + C.dead : 0, -C.maxShift, C.maxShift);
}

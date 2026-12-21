// Tennis scoring: points, games, sets, tiebreaks and who serves from where.
//
// MatchScore only counts. The referee decides who won each point; the game
// calls pointWonBy(side) and gets back a list of things worth announcing
// (game, set, match, deuce, tiebreak start, change of ends). An ordinary
// point returns an empty list.
//
// Rules (ITF):
//   - games: 0, 15, 30, 40, game; at 40-40 it's deuce and a player needs two
//     points in a row (advantage, then game)
//   - sets: first to 6 games, win by 2; at 6-6 a 7-point tiebreak (win by 2)
//     decides the set 7-6
//   - the server alternates every game, across sets. In a tiebreak the player
//     due to serve serves one point, then each player serves two in turn; the
//     player who received first in the tiebreak serves the next set's first game
//   - the first point of a game (or tiebreak) is served from the deuce court
//     (the server's right), then the sides alternate point by point
//   - players change ends after the 1st, 3rd, 5th... game of a set, at the end
//     of a set with an odd number of games, and every 6 points of a tiebreak
//
// Match formats (round 7, FORMATS; docs/dev/reports/tournament.md). These
// rules were written from memory, not checked against the ITF rulebook:
//   'one'      one set as above (the default: new MatchScore() is exactly it)
//   'three'    best of three such sets (the deciding set is a full set)
//   'quick'    "Quick", the Fast4 rules: one set, first to 4 games; no-ad
//              scoring (at 40-40 one deciding point, served to the deuce
//              court: Fast4 lets the receiver choose, the court the
//              alternation gives is the deuce court anyway); at 3-3 a
//              tiebreak to 5 points with a deciding point at 4-4 (no
//              two-point margin); the tiebreak's serving and change of ends
//              as a standard one (1, then 2 each; ends every 6 points)
//   'tiebreak' "Tiebreak only": the match is one tiebreak to 7, win by 2,
//              from 0-0 (1, then 2 each; ends every 6 points); it counts as a
//              set won 1-0 (completedSets [[1, 0]], tiebreaks [[7, 5]])
import { NEAR, FAR, other } from '../core/constants.js';

// Each format's numbers: sets to win, games to win a set (by 2), the games
// all at which the tiebreak starts (0: the set is a tiebreak from the
// start), the tiebreak's points to win and margin, no-ad games.
export const FORMATS = Object.freeze({
  one: Object.freeze({ id: 'one', setsToWin: 1, setGames: 6, tiebreakAt: 6, tiebreakTo: 7, tiebreakBy: 2, noAd: false }),
  three: Object.freeze({ id: 'three', setsToWin: 2, setGames: 6, tiebreakAt: 6, tiebreakTo: 7, tiebreakBy: 2, noAd: false }),
  quick: Object.freeze({ id: 'quick', setsToWin: 1, setGames: 4, tiebreakAt: 3, tiebreakTo: 5, tiebreakBy: 1, noAd: true }),
  tiebreak: Object.freeze({ id: 'tiebreak', setsToWin: 1, setGames: 1, tiebreakAt: 0, tiebreakTo: 7, tiebreakBy: 2, noAd: false }),
});
export const FORMAT_IDS = Object.freeze(['tiebreak', 'quick', 'one', 'three']);
// What a format is called: the menu's value, the match card's line, the board's tag.
export const FORMAT_LABEL = Object.freeze({ tiebreak: 'Tiebreak to 7', quick: 'Quick: first to 4', one: 'One set', three: 'Best of 3' });
export const FORMAT_RULES = Object.freeze({
  tiebreak: 'One tiebreak to 7 · win by 2',
  quick: 'First to 4 games · deciding point at deuce · tiebreak to 5 at 3–3',
  one: 'One set · tiebreak at 6–6',
  three: 'Best of 3 sets · tiebreak at 6–6',
});
export const formatId = (f) => (typeof f === 'string' && FORMATS[f] ? f : f === 3 ? 'three' : f === 1 ? 'one' : 'one');

const POINT_NAMES = ['0', '15', '30', '40'];
const POINT_WORDS = ['love', 'fifteen', 'thirty', 'forty'];
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const DASH = '–'; // en dash, as on a broadcast scoreboard

// callText's default: you are near, the other player is 'Opponent'.
const DEFAULT_NAMES = Object.freeze({ near: 'You', far: 'Opponent', you: NEAR });

const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const numberWord = (n) => NUMBER_WORDS[n] ?? String(n);

// callText accepts {near, far, you} (you: the side the human plays, if any:
// that side is addressed as "you"), or a side string meaning "this side is
// you". A missing name reads 'Opponent'.
function resolveNames(names) {
  if (typeof names === 'string') {
    return names === FAR ? { near: 'Opponent', far: 'You', you: FAR } : { ...DEFAULT_NAMES };
  }
  if (!names) return { ...DEFAULT_NAMES };
  return { near: names.near || 'Opponent', far: names.far || 'Opponent', you: names.you === NEAR || names.you === FAR ? names.you : null };
}

export class MatchScore {
  // {format ('one' | 'three' | 'quick' | 'tiebreak', FORMATS), or the older
  // setsToWin / tiebreakAt (a format's numbers win over them), firstServer}
  constructor({ format = null, setsToWin = 1, tiebreakAt = 6, firstServer = NEAR } = {}) {
    const F = format ? FORMATS[formatId(format)] : null;
    this.format = F ? F.id : setsToWin === 2 && tiebreakAt === 6 ? 'three' : setsToWin === 1 && tiebreakAt === 6 ? 'one' : 'custom';
    this.setsToWin = F ? F.setsToWin : setsToWin;
    this.tiebreakAt = F ? F.tiebreakAt : tiebreakAt;
    this.setGames = F ? F.setGames : tiebreakAt;
    this.tiebreakTo = F ? F.tiebreakTo : 7;
    this.tiebreakBy = F ? F.tiebreakBy : 2;
    this.noAd = F ? F.noAd : false;
    this.firstServer = firstServer;
    this.reset();
  }

  reset() {
    this.completedSets = []; // [[near, far], ...]
    this.tiebreaks = []; // by set index: [near, far] tiebreak points of a set decided by one (else undefined)
    this.setsWon = { near: 0, far: 0 };
    this.games = { near: 0, far: 0 }; // current set
    this.points = { near: 0, far: 0 }; // current game or tiebreak (raw counts)
    this.isTiebreak = this.tiebreakAt === 0; // ('tiebreak': the set is one from 0-0)
    this.isOver = false;
    this.winner = null;
    this.gameServer = this.firstServer; // serves the current game (or opened the tiebreak)
    this.pointsPlayed = 0; // total points in the match
    this._lastCall = null; // umpire call for a point that just ended a game
    return this;
  }

  clone() {
    const c = Object.create(MatchScore.prototype);
    c.format = this.format;
    c.setsToWin = this.setsToWin;
    c.tiebreakAt = this.tiebreakAt;
    c.setGames = this.setGames;
    c.tiebreakTo = this.tiebreakTo;
    c.tiebreakBy = this.tiebreakBy;
    c.noAd = this.noAd;
    c.firstServer = this.firstServer;
    c.completedSets = this.completedSets.map((s) => s.slice());
    c.tiebreaks = this.tiebreaks.map((s) => (s ? s.slice() : s));
    c.setsWon = { ...this.setsWon };
    c.games = { ...this.games };
    c.points = { ...this.points };
    c.isTiebreak = this.isTiebreak;
    c.isOver = this.isOver;
    c.winner = this.winner;
    c.gameServer = this.gameServer;
    c.pointsPlayed = this.pointsPlayed;
    c._lastCall = this._lastCall ? { ...this._lastCall } : null;
    return c;
  }

  // Points played in the current game (or tiebreak).
  get pointsInGame() {
    return this.points.near + this.points.far;
  }

  // Who serves the next point.
  get server() {
    if (!this.isTiebreak) return this.gameServer;
    // tiebreak: A serves point 0, B points 1-2, A points 3-4, ...
    const p = this.pointsInGame;
    return Math.floor((p + 1) / 2) % 2 === 1 ? other(this.gameServer) : this.gameServer;
  }

  get receiver() {
    return other(this.server);
  }

  // 'deuce' (server's right) after an even number of points, 'ad' after odd.
  get serveSide() {
    return this.pointsInGame % 2 === 0 ? 'deuce' : 'ad';
  }

  // Every set as [near, far] games: completed sets plus the one in progress.
  get sets() {
    const s = this.completedSets.map((x) => x.slice());
    if (!this.isOver) s.push([this.games.near, this.games.far]);
    return s;
  }

  get setNumber() {
    return this.completedSets.length + (this.isOver ? 0 : 1);
  }

  // Would `side` win the current game / tiebreak by winning the next point?
  _winsGameWithPoint(side) {
    const a = this.points[side] + 1;
    const b = this.points[other(side)];
    if (this.isTiebreak) return a >= this.tiebreakTo && a - b >= this.tiebreakBy;
    return a >= 4 && a - b >= (this.noAd ? 1 : 2);
  }

  _winsSetWithGame(side) {
    if (this.isTiebreak) return true;
    const a = this.games[side] + 1;
    const b = this.games[other(side)];
    return a >= this.setGames && a - b >= 2;
  }

  // The next point decides the game (or tiebreak) whoever wins it: no-ad's
  // deciding point at 40-40, the Quick tiebreak's at 4-4.
  get decidingPoint() {
    return !this.isOver && this._winsGameWithPoint(NEAR) && this._winsGameWithPoint(FAR);
  }

  // Side that holds a game point / break point / set point / match point now, or null.
  get gamePointFor() {
    if (this.isOver) return null;
    if (this._winsGameWithPoint(NEAR)) return NEAR;
    if (this._winsGameWithPoint(FAR)) return FAR;
    return null;
  }

  // The receiver wins the game with the next point (a no-ad deciding point
  // is a break point too, as well as the server's game point).
  get isBreakPoint() {
    return !this.isOver && !this.isTiebreak && this._winsGameWithPoint(this.receiver);
  }

  // Set point / match point: each side is tested (round 7 review). With
  // advantage scoring only one side can hold game point, so these are the
  // older answers exactly; on a no-ad deciding point (or the Quick
  // tiebreak's 4-4) both sides hold game point and either, or both, may be
  // on set or match point: the getters name NEAR first when both are,
  // setPointBoth / matchPointBoth say so.
  _setPointHeld(side) {
    return !this.isOver && this._winsGameWithPoint(side) && this._winsSetWithGame(side);
  }

  _matchPointHeld(side) {
    return this._setPointHeld(side) && this.setsWon[side] + 1 >= this.setsToWin;
  }

  get setPointFor() {
    return this._setPointHeld(NEAR) ? NEAR : this._setPointHeld(FAR) ? FAR : null;
  }

  get matchPointFor() {
    return this._matchPointHeld(NEAR) ? NEAR : this._matchPointHeld(FAR) ? FAR : null;
  }

  // Both players are on set (match) point: the next point decides it either way.
  get setPointBoth() {
    return this._setPointHeld(NEAR) && this._setPointHeld(FAR);
  }

  get matchPointBoth() {
    return this._matchPointHeld(NEAR) && this._matchPointHeld(FAR);
  }

  pointWonBy(side) {
    if (this.isOver) return [];
    if (side !== NEAR && side !== FAR) throw new Error(`MatchScore.pointWonBy: bad side ${side}`);
    const events = [];
    const servedBy = this.server;
    this.pointsPlayed++;
    this._lastCall = null;
    this.points[side]++;
    const a = this.points[side];
    const b = this.points[other(side)];

    if (this.isTiebreak) {
      if (a >= this.tiebreakTo && a - b >= this.tiebreakBy) {
        this._winGame(side, servedBy, events);
      } else {
        if ((a + b) % 6 === 0) events.push({ type: 'change-ends' });
        if (this.decidingPoint) events.push({ type: 'deciding-point' }); // (Quick: 4-4)
      }
      return events;
    }

    if (a >= 4 && a - b >= (this.noAd ? 1 : 2)) {
      this._winGame(side, servedBy, events);
    } else if (a >= 3 && a === b) {
      events.push({ type: this.noAd ? 'deciding-point' : 'deuce' });
    } else if (a >= 4 && a - b === 1) {
      events.push({ type: 'advantage', side });
    }
    return events;
  }

  _winGame(side, servedBy, events) {
    const wasTiebreak = this.isTiebreak;
    const tiebreakPoints = wasTiebreak ? [this.points.near, this.points.far] : null;
    this.games[side]++;
    this.points.near = 0;
    this.points.far = 0;
    const games = [this.games.near, this.games.far];
    events.push({
      type: 'game',
      winner: side,
      games,
      server: servedBy,
      broken: !wasTiebreak && servedBy !== side,
      tiebreak: wasTiebreak,
    });
    const totalGames = this.games.near + this.games.far;
    let call = 'game';

    // Next game's server. A tiebreak counts as one game, but the rule is
    // stated directly: whoever received first in it serves next.
    this.gameServer = other(this.gameServer);

    const g = this.games[side];
    const o = this.games[other(side)];
    if (wasTiebreak || (g >= this.setGames && g - o >= 2)) {
      this.isTiebreak = this.tiebreakAt === 0; // (a next set of 'tiebreak' starts as one)
      this.completedSets.push(games.slice());
      this.tiebreaks[this.completedSets.length - 1] = tiebreakPoints ? tiebreakPoints.slice() : undefined;
      this.setsWon[side]++;
      const setEvent = { type: 'set', winner: side, games: games.slice(), setIndex: this.completedSets.length - 1 };
      if (tiebreakPoints) setEvent.tiebreak = tiebreakPoints;
      events.push(setEvent);
      this.games.near = 0;
      this.games.far = 0;
      call = 'set';
      if (this.setsWon[side] >= this.setsToWin) {
        this.isOver = true;
        this.winner = side;
        events.push({ type: 'match', winner: side, sets: this.completedSets.map((s) => s.slice()) });
        this._lastCall = { kind: 'match', side };
        return;
      }
    } else if (this.tiebreakAt > 0 && this.games.near === this.tiebreakAt && this.games.far === this.tiebreakAt) {
      this.isTiebreak = true;
      events.push({ type: 'tiebreak-start' });
    }
    if (totalGames % 2 === 1) events.push({ type: 'change-ends' });
    this._lastCall = { kind: call, side };
  }

  // Broadcast-style points, server's score first: '15–30', 'Deuce', 'Ad In',
  // 'Ad Out', '0–0'; in a tiebreak the raw counts, e.g. '5–4'.
  pointsText() {
    const s = this.server;
    const a = this.points[s];
    const b = this.points[other(s)];
    if (this.isTiebreak) return `${a}${DASH}${b}`;
    if (a >= 3 && b >= 3) {
      if (a === b) return this.noAd ? 'Deciding point' : 'Deuce';
      return a > b ? 'Ad In' : 'Ad Out';
    }
    return `${POINT_NAMES[a]}${DASH}${POINT_NAMES[b]}`;
  }

  // What the chair umpire says after the last point, the way a chair umpire
  // says it: 'Fifteen–love', 'Thirty all', 'Deuce', 'Advantage, Moretti',
  // 'Game, Moretti', 'Game and set, Moretti', 'Game, set and match, Moretti';
  // tiebreak 'Four–two, Moretti', 'Three all'; no-ad's 40-40 'Deuce, deciding
  // point', the Quick tiebreak's 4-4 'Four all, deciding point'. The player you are is
  // addressed directly: 'Your advantage', 'Game to you', 'Game and set to
  // you', 'Game, set and match to you', 'Four–two to you'.
  // `names` = {near, far, you} (see resolveNames), or a side string (that side is you).
  callText(names) {
    const n = resolveNames(names);
    // "<call>, Name" or "<call> to you"
    const to = (call, side) => (n.you === side ? `${call} to you` : `${call}, ${n[side]}`);
    if (this._lastCall) {
      const side = this._lastCall.side;
      if (this._lastCall.kind === 'match') return to('Game, set and match', side);
      if (this._lastCall.kind === 'set') return to('Game and set', side);
      return to('Game', side);
    }
    const s = this.server;
    const a = this.points[s];
    const b = this.points[other(s)];
    if (this.isTiebreak) {
      // (the Quick tiebreak's 4-4 in the last set: the next point wins the match for either player)
      const both = this.matchPointBoth ? ', match point both ways' : this.setPointBoth ? ', set point both ways' : '';
      if (a === b) return `${capitalise(numberWord(a))} all${this.decidingPoint ? `, deciding point${both}` : ''}`;
      const lead = a > b ? s : other(s);
      const hi = Math.max(a, b);
      const lo = Math.min(a, b);
      return to(`${capitalise(numberWord(hi))}${DASH}${numberWord(lo)}`, lead);
    }
    if (a >= 3 && b >= 3) {
      if (a === b) return this.noAd ? `Deuce, deciding point${this.matchPointBoth ? ', match point both ways' : this.setPointBoth ? ', set point both ways' : ''}` : 'Deuce';
      const lead = a > b ? s : other(s);
      return n.you === lead ? 'Your advantage' : `Advantage, ${n[lead]}`;
    }
    if (a === b) return `${capitalise(POINT_WORDS[a])} all`;
    return `${capitalise(POINT_WORDS[a])}${DASH}${POINT_WORDS[b]}`;
  }

  // Plain object for the scoreboard.
  snapshot() {
    let points;
    if (this.isOver) {
      points = { near: '0', far: '0' };
    } else if (this.isTiebreak) {
      points = { near: String(this.points.near), far: String(this.points.far) };
    } else {
      const { near, far } = this.points;
      if (near >= 3 && far >= 3) {
        points = {
          near: near > far ? 'AD' : '40',
          far: far > near ? 'AD' : '40',
        };
      } else {
        points = { near: POINT_NAMES[near], far: POINT_NAMES[far] };
      }
    }
    return {
      sets: this.sets,
      points,
      server: this.isOver ? null : this.server,
      serveSide: this.serveSide,
      isTiebreak: this.isTiebreak,
      isOver: this.isOver,
      winner: this.winner,
      setsWon: { ...this.setsWon },
      setsToWin: this.setsToWin,
      text: this.pointsText(),
      format: this.format,
      tiebreaks: this.tiebreaks.map((t) => (t ? t.slice() : null)),
      deciding: this.decidingPoint,
    };
  }

  // The score by set as text, `first` side's games first ('6–4  7–6(5)'; a
  // tiebreak-only match is its points, '7–5'); the loser's tiebreak points
  // in brackets after a set decided by one.
  scoreText(first = NEAR) {
    const i = first === FAR ? 1 : 0;
    const out = [];
    for (let k = 0; k < this.completedSets.length; k++) {
      const s = this.completedSets[k];
      const tb = this.tiebreaks[k];
      if (this.format === 'tiebreak' && tb) out.push(`${tb[i]}${DASH}${tb[1 - i]}`);
      else out.push(`${s[i]}${DASH}${s[1 - i]}${tb ? `(${Math.min(tb[0], tb[1])})` : ''}`);
    }
    return out.join('  ');
  }
}

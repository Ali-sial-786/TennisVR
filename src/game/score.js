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
import { NEAR, FAR, other } from '../core/constants.js';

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
  constructor({ setsToWin = 1, tiebreakAt = 6, firstServer = NEAR } = {}) {
    this.setsToWin = setsToWin;
    this.tiebreakAt = tiebreakAt;
    this.firstServer = firstServer;
    this.reset();
  }

  reset() {
    this.completedSets = []; // [[near, far], ...]
    this.setsWon = { near: 0, far: 0 };
    this.games = { near: 0, far: 0 }; // current set
    this.points = { near: 0, far: 0 }; // current game or tiebreak (raw counts)
    this.isTiebreak = false;
    this.isOver = false;
    this.winner = null;
    this.gameServer = this.firstServer; // serves the current game (or opened the tiebreak)
    this.pointsPlayed = 0; // total points in the match
    this._lastCall = null; // umpire call for a point that just ended a game
    return this;
  }

  clone() {
    const c = Object.create(MatchScore.prototype);
    c.setsToWin = this.setsToWin;
    c.tiebreakAt = this.tiebreakAt;
    c.firstServer = this.firstServer;
    c.completedSets = this.completedSets.map((s) => s.slice());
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
    const need = this.isTiebreak ? 7 : 4;
    return a >= need && a - b >= 2;
  }

  _winsSetWithGame(side) {
    if (this.isTiebreak) return true;
    const a = this.games[side] + 1;
    const b = this.games[other(side)];
    return a >= this.tiebreakAt && a - b >= 2;
  }

  // Side that holds a game point / break point / set point / match point now, or null.
  get gamePointFor() {
    if (this.isOver) return null;
    if (this._winsGameWithPoint(NEAR)) return NEAR;
    if (this._winsGameWithPoint(FAR)) return FAR;
    return null;
  }

  get isBreakPoint() {
    const s = this.gamePointFor;
    return !this.isTiebreak && s !== null && s === this.receiver;
  }

  get setPointFor() {
    const s = this.gamePointFor;
    return s !== null && this._winsSetWithGame(s) ? s : null;
  }

  get matchPointFor() {
    const s = this.setPointFor;
    return s !== null && this.setsWon[s] + 1 >= this.setsToWin ? s : null;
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
      if (a >= 7 && a - b >= 2) {
        this._winGame(side, servedBy, events);
      } else if ((a + b) % 6 === 0) {
        events.push({ type: 'change-ends' });
      }
      return events;
    }

    if (a >= 4 && a - b >= 2) {
      this._winGame(side, servedBy, events);
    } else if (a >= 3 && a === b) {
      events.push({ type: 'deuce' });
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
    if (wasTiebreak || (g >= this.tiebreakAt && g - o >= 2)) {
      this.isTiebreak = false;
      this.completedSets.push(games.slice());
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
    } else if (this.games.near === this.tiebreakAt && this.games.far === this.tiebreakAt) {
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
      if (a === b) return 'Deuce';
      return a > b ? 'Ad In' : 'Ad Out';
    }
    return `${POINT_NAMES[a]}${DASH}${POINT_NAMES[b]}`;
  }

  // What the chair umpire says after the last point, the way a chair umpire
  // says it: 'Fifteen–love', 'Thirty all', 'Deuce', 'Advantage, Moretti',
  // 'Game, Moretti', 'Game and set, Moretti', 'Game, set and match, Moretti';
  // tiebreak 'Four–two, Moretti', 'Three all'. The player you are is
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
      if (a === b) return `${capitalise(numberWord(a))} all`;
      const lead = a > b ? s : other(s);
      const hi = Math.max(a, b);
      const lo = Math.min(a, b);
      return to(`${capitalise(numberWord(hi))}${DASH}${numberWord(lo)}`, lead);
    }
    if (a >= 3 && b >= 3) {
      if (a === b) return 'Deuce';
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
    };
  }
}

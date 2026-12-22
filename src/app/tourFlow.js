// The tournament's flow in the headset (round 7; moved out of main.js in the
// round 7 review so it can be tested): which game is a tournament match,
// what A / X does on its panels, when a result counts, and the menu's rows.
// main.js owns the side effects and passes them in (deps, below); this module
// has no DOM and no three.js.
//
// A tournament match is its own TennisGame (the event's level, the entrant's
// name, hand, style and kit, the round's format and court, the round on the
// board; the coach carries over) carrying opts.tourKey: the key of the match
// it was started for (tournament.js matchKeyOf). Rules (review findings):
//   - a result counts only for the match the tournament is at (the game's
//     key is the tournament's matchKey): a won match played again ("Restart
//     match" on its end screen, the warm-up lesson after it) never counts
//     as the next round, and a lost one replayed outside "Play it again"
//     never drops its result silently: a restart in a tournament game starts
//     the current match (startMatch), replays a lost one, or, with no
//     tournament on, goes back to a normal match (restartMatch);
//   - the result is kept at the point that ends the match (the 'score'
//     event: presenter.onMatchDecided), not when the end screen comes 4 s of
//     play later (an Exit VR or a menu row in between lost a won match);
//   - a panel that waits for A / X holds the game and stays up while it
//     does (tick: shown again if it timed out or was cleared), and every one
//     says how to go on (A / X) and how to get out (B / Y: the menu);
//   - "is a tournament game" (inMatch) needs a current tournament of that
//     game's event and seed: after the trophy the game's rows are yours again;
//   - the pre-match card (tournamentCards.js preMatchCard) stays up until
//     you are ready: A / X, a trigger, or your toss (the game waits for your
//     serve anyway; when the opponent serves first the game is held until
//     then), gone at once for a player who knows it; the first match in a
//     format (any match, tournament or not) explains the format.
//     Round 8 integration: since round 8 every ordinary match's card is this
//     panel; it holds the game (the opponent serving first) only for a
//     tournament match or a format it explains, as round 7 did (else it goes
//     with the opponent's toss). You serve first in a format new to you (the
//     match after the lesson, a new tournament format, a Match length change:
//     main.js), so the hold is left to ?server=far and a tournament match
//     whose coin toss gives the opponent the serve. Every held card carries
//     its primary chip ("Trigger or A / X  Play"), and the hold belongs to the
//     match it was shown for: a restart, a new mode or another game (tick),
//     a menu row that starts one, the lesson or a session's end let it go.
//
// deps: {
//   game(), xr()                    the game on, and whether it is the headset's
//   startGame(extra, coach)         a new headset game (extra: TennisGame options or null)
//   setVenue(surface, time, far)    the court, the light and the far player's body
//                                   ({handed, kit}): behind one fade (src/app/venue.js)
//   showCard(card), clearCards(), cardUp(), dismissCard(card)   the presenter's callout
//   showIntro(game)                 the presenter's match card (calls introCard)
//   closeMenu(), menuOpen(), pauseGo(page), pauseRefresh()
//   warmupActive(), stopWarmup(reason)
//   store()                         keep the record (storeTournament: a real headset session only)
//   seed()                          a new tournament's seed
//   savedTime(), savedSurface()     your saved Time of day (null: no such setting) and court
//   worldTime()                     the light in use
//   minutes()                       the match's length so far (min)
//   formatsSeen(), markFormat(f)    the formats you have played (FORMATS_SEEN_KEY)
//   firstServerLine(game)           "You serve first" | "Okafor serves first"
//   ordinaryIntro(game, first)      {title, opponent, surface, style} of an ordinary match's card
// }
import { EVENTS, eventById, matchKeyOf, tournamentKeyOf, TOURNAMENT_KEY } from '../game/tournament.js';
import { NEAR } from '../core/constants.js';
import { keepsBests } from './sessionChoices.js';
import { bracketCard, championCard, preMatchCard, formatIntroCard, endCardFields, nextLine, formatSeen, EVENT_SHORT, OK_KEY } from '../ui/tournamentCards.js';

// The record goes to storage only from a real headset session (never the
// desktop robot, ?fakexr or a test): the guard main.js's storeTour uses.
export function storeTournament(storage, tour, mode, presenting) {
  if (!storage || !keepsBests(mode, presenting)) return false;
  try {
    storage.setItem(TOURNAMENT_KEY, JSON.stringify(tour.toJSON()));
    return true;
  } catch {
    return false; // storage blocked
  }
}

const MENU = Object.freeze(['B / Y', 'Menu']);

export class TourFlow {
  constructor(tour, deps) {
    this.tour = tour;
    this.d = deps;
    this.hold = false; // a panel is up: the game waits for A / X
    this.await = null; // what A / X does then: 'play' | 'resume' | 'champion' | 'replay' | 'close' | 'intro'
    this.after = null; // the tournament match just over: 'through' | 'out' | 'champion'
    this.pending = null; // an event picked on the landing page: it starts with the next headset session
    this.replace = false; // ... and you confirmed it replaces the tournament you are in
    this.game = null; // the tournament game this flow started
    this.result = null; // {game, res}: the result kept for that game
    this.panel = null; // the card waiting for A / X (shown again while the game is held)
    this.serveFirst = false; // (round 8) the next match is the first after the lesson: you serve first (main.js)
    this._introOf = null; // (round 8 integration) the match the pre-match card was shown for: {game, score}
  }

  // ------------------------------------------------------------ queries --

  // The game on is one this flow started (a tournament match's game), in the headset.
  ownsGame(g = this.d.game()) {
    return !!g && g === this.game && !!g.opts && !!g.opts.tourKey && this.d.xr();
  }

  // A game of the current tournament is on (its rows: Length / Court / Time for this match).
  inMatch(g = this.d.game()) {
    const c = this.tour.current;
    return this.ownsGame(g) && !!c && tournamentKeyOf(g.opts.tourKey) === tournamentKeyOf(matchKeyOf(c));
  }

  // ... and its match is the one the tournament is at, in play (it still counts).
  live(g = this.d.game()) {
    return this.inMatch(g) && g.opts.tourKey === this.tour.matchKey && g.state !== 'matchOver';
  }

  // The first page's match-point rows apply (a tournament match just over, the trophy's included).
  overMatch(g = this.d.game()) {
    return this.ownsGame(g) && g.state === 'matchOver' && !!this.after;
  }

  // The light of this tournament's match (null: no Time of day setting).
  light() {
    const saved = this.d.savedTime();
    return saved === null || saved === undefined ? null : this.tour.light(saved);
  }

  state() {
    return { hold: this.hold, await: this.await, after: this.after, inMatch: this.inMatch(), live: this.live(), panel: this.panel ? this.panel.kind : null };
  }

  // ------------------------------------------------------------ matches --

  // Start the tournament's current match (a new game). draw: show the draw
  // first and hold the game until A / X (else straight to the pre-match
  // card); actions: the draw's (default: play the match / the menu).
  startMatch({ draw = true, actions = null } = {}) {
    const t = this.tour;
    if (!t.active || !this.d.xr()) return false;
    if (this.d.warmupActive()) this.d.stopWarmup('skipped');
    this.d.closeMenu();
    const o = t.matchOptions();
    this.after = null;
    this.result = null;
    this.hold = draw;
    this.await = draw ? 'play' : null;
    this.panel = null;
    const prev = this.d.game();
    // (round 8) you serve first in a format you have not played (the card explains it then) and after the lesson
    const first = this.serveFirst || !formatSeen(this.d.formatsSeen(), o.format) ? { firstServer: NEAR } : {};
    this.serveFirst = false;
    this.game = this.d.startGame({ mode: 'match', difficulty: o.difficulty, surface: o.surface, format: o.format, names: o.names, farHanded: o.farHanded, farStyle: o.farStyle, round: o.round, tournament: o.tournament, tourKey: o.tourKey, nextEvent: o.nextEvent, gracious: o.gracious, ...first }, prev ? prev.coach : null);
    this.d.setVenue(o.surface, this.light(), { handed: o.farHanded, kit: o.kit });
    if (draw) {
      this.d.clearCards();
      const m = t.match();
      // (the chips' words are few: the line above them names the round and its light)
      this.showDraw(actions || [[OK_KEY, 'Play'], MENU], 'play');
    }
    return true;
  }

  // Back to a normal game (left the tournament, practice or the lesson
  // mid-way, or the trophy won): your settings, your court and light, the
  // usual opponent's body. The tournament stays as it is (its match starts
  // again from 0-0 when you come back to it).
  leaveGame() {
    this.hold = false;
    this.await = null;
    this.after = null;
    this.panel = null;
    this.result = null;
    const prev = this.d.game();
    this.game = null;
    this.d.startGame(null, prev ? prev.coach : null);
    this.d.setVenue(this.d.savedSurface(), this.d.savedTime(), { handed: 'right', kit: null });
  }

  // "Restart match" / "Play again" in a tournament game: the match the
  // tournament is at (a won match is never played again as if it were
  // the next one), a lost one replayed (its result counts again), or a
  // normal match when no tournament is on. False: not a tournament game.
  restartMatch() {
    if (!this.ownsGame()) return false;
    const t = this.tour;
    if (t.active) this.startMatch({ draw: false });
    else if (t.current && t.current.status === 'lost') {
      t.replay();
      this.d.store();
      this.startMatch({ draw: false });
    } else this.leaveGame();
    return true;
  }

  // The session ended (or the flow is being left): nothing of it carries on.
  endSession() {
    const owned = !!this.game;
    this.hold = false;
    this.await = null;
    this.after = null;
    this.panel = null;
    this.result = null;
    this.game = null;
    return owned;
  }

  // ------------------------------------------------------------- panels --

  // The draw (held: A / X does `await`). actions: [[key, label], ...].
  showDraw(actions, awaitWhat) {
    const view = this.tour.bracket();
    if (!view) return false;
    const c = this.tour.current;
    const m = this.tour.match();
    const next = c && c.status === 'playing' ? nextLine(m, this.light()) : c && c.status === 'lost' ? `Lost the ${m.roundName.toLowerCase()} to ${m.opponent.name}` : '';
    const card = bracketCard(view, { actions, formats: c ? { ...view.event.formats, ...c.formats } : null, surface: m ? m.surface : null, next });
    this.hold = true;
    this.await = awaitWhat;
    this.panel = card;
    this.d.clearCards();
    this.d.showCard(card);
    return true;
  }

  showChampion() {
    const L = this.tour.lastChampion;
    if (!L) return false;
    const next = EVENTS[EVENTS.indexOf(L.event) + 1];
    const card = championCard(L, { actions: [[OK_KEY, next ? `Next: ${EVENT_SHORT[next.id]}` : 'Play a match'], MENU] });
    this.hold = true;
    this.await = 'champion';
    this.panel = card;
    this.d.clearCards();
    this.d.showCard(card);
    return true;
  }

  // Each frame: a panel that holds the game stays up (shown again once the
  // menu is closed if it timed out or something cleared it).
  tick() {
    if (this.await === 'intro') {
      // the pre-match card goes with your toss (or the first serve, however it starts), and with its
      // match: a restart (a new score), a new mode or another game (round 8 integration)
      const g = this.d.game();
      const of = this._introOf;
      if (!g || (g.state !== 'ready' && g.state !== 'setup') || g.mode !== 'match' || (of && (of.game !== g || of.score !== g.score))) {
        this._release(true);
        return false;
      }
    }
    if (!(this.hold || this.await === 'intro') || !this.panel || this.d.menuOpen() || this.d.cardUp()) return false;
    this.d.showCard(this.panel);
    return true;
  }

  // The presenter's match card (presenter.introCard): a tournament match's
  // own (held until you are ready), an ordinary one's when its format is
  // new to you; null: the presenter's usual card; false: later (a draw is up).
  introCard(g, first) {
    const own = this.ownsGame(g);
    if (own && this.hold && this.await !== 'intro') return false;
    const fmt = g.format;
    const explain = !formatSeen(this.d.formatsSeen(), fmt);
    let card = null;
    if (own) {
      const m = this.tour.match();
      if (!m || g.opts.tourKey !== this.tour.matchKey) return null;
      card = preMatchCard(m, first, { light: this.light(), explain });
    } else if (g.mode === 'match') {
      // (round 8: every match's card at the panel's size, >= 1.2 deg; the format explained the first time)
      card = formatIntroCard({ ...this.d.ordinaryIntro(g, first), format: fmt, firstServer: first, explain });
    }
    if (!card) return null;
    if (explain) this.d.markFormat(fmt);
    // (you serve first: the game waits for your toss anyway; the opponent: held until you are ready,
    // a tournament match's card or a format explained; an ordinary match's goes with the toss: round 8 integration)
    this.hold = g.server !== NEAR && (own || explain);
    this.await = 'intro';
    this.panel = card;
    this._introOf = { game: g, score: g.score };
    return card;
  }

  // A trigger outside the menu: a pre-match card goes (you are ready).
  trigger() {
    if (this.await !== 'intro') return false;
    this._release(true);
    return true;
  }

  // only: just this panel goes (a call or the serve hint may be up too)
  _release(only = false) {
    const p = this.panel;
    this.hold = false;
    this.await = null;
    this.panel = null;
    if (only && p && this.d.dismissCard) this.d.dismissCard(p);
    else this.d.clearCards();
  }

  // A / X outside the menu: the tournament's turn first. True if it acted.
  press() {
    if (this.await) {
      const a = this.await;
      this._release(a === 'intro');
      const t = this.tour;
      if (a === 'play') this.d.showIntro(this.d.game()); // (the match is set up: its card, then play)
      else if (a === 'replay') {
        t.replay();
        this.d.store();
        this.startMatch({ draw: false });
      } else if (a === 'champion') {
        const L = t.lastChampion;
        const next = L ? EVENTS[EVENTS.indexOf(L.event) + 1] : null;
        if (next) {
          t.start(next.id, this.d.seed());
          this.d.store();
          this.startMatch({ draw: true });
        } else this.leaveGame();
      }
      // ('resume', 'close', 'intro': the panel goes, play goes on)
      return true;
    }
    const g = this.d.game();
    if (this.ownsGame(g) && g.state === 'matchOver' && this.after) {
      if (this.after === 'through') this.startMatch({ draw: true });
      else if (this.after === 'out') {
        if (this.tour.replay()) this.d.store();
        this.startMatch({ draw: false });
      } else if (this.after === 'champion') this.showChampion();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ results --

  // The match is decided (the point that ended it): its result counts now,
  // once, and only for the match the tournament is at.
  record(g, winner, stats) {
    if (!this.ownsGame(g)) return null;
    if (this.result && this.result.game === g) return this.result.res;
    if (g.opts.tourKey !== this.tour.matchKey) return null;
    const won = winner === NEAR;
    const near = (stats && stats.near) || { points: 0, aces: 0, winners: 0 };
    const far = (stats && stats.far) || { points: 0 };
    const res = this.tour.finish({ won, text: g.score.scoreText(winner), points: [near.points, near.points + far.points], aces: near.aces, winners: near.winners, minutes: Math.max(1, Math.round(this.d.minutes())) }, g.opts.tourKey);
    if (!res) return null;
    this.result = { game: g, res };
    this.after = res.kind;
    if (this.await === 'intro') this._release(true); // (the match is over: its pre-match card has nothing to wait for)
    this.d.store();
    return res;
  }

  // presenter.onMatchDecided: the 'score' event carrying the match
  onMatchDecided(g, e, stats) {
    const m = e && e.events ? e.events.find((x) => x.type === 'match') : null;
    if (m) this.record(g, m.winner, stats);
  }

  // presenter.onMatchCard: the end screen's tournament fields (the result
  // kept already; kept now if the score event was missed), or null
  matchCard(g, e, stats) {
    const res = this.record(g, e.winner, stats);
    return res ? endCardFields(res) : null;
  }

  // ------------------------------------------------------------ the menu --

  // The pause menu's tournament rows (src/ui/tournamentMenu.js ids).
  onAction(id, dir = 1, cycle = null) {
    const t = this.tour;
    if (id.startsWith('tour:start:')) {
      if (!t.start(id.slice(11), this.d.seed())) return;
      this.d.store();
      this.startMatch({ draw: true });
    } else if (id === 'tour:back') this.d.closeMenu();
    else if (id === 'tour:play') this.startMatch({ draw: false });
    else if (id === 'tour:restart') {
      if (!this.restartMatch()) this.startMatch({ draw: false });
    } else if (id === 'tour:replay') {
      t.replay();
      this.d.store();
      this.startMatch({ draw: false });
    } else if (id === 'tour:draw') {
      this.d.closeMenu();
      // mid-match: a look, then back to it; between matches: the draw, then the match;
      // out: the draw with the way back in; no tournament on (the last champion's): a look
      if (this.live()) this.showDraw([[OK_KEY, 'Resume'], MENU], 'resume');
      else if (t.active) this.startMatch({ draw: true });
      else if (t.current && t.current.status === 'lost') this.showDraw([[OK_KEY, 'Play it again'], MENU], 'replay');
      else this.showDraw([[OK_KEY, 'Close'], MENU], 'close');
    } else if (id === 'tour:matchLength' || id === 'tour:surface') {
      const m = t.match();
      if (!m || !cycle) return;
      const key = id.slice(5);
      this.setting(key, cycle(key, key === 'surface' ? m.surface : m.format, dir));
    } else if (id === 'tour:leave') {
      t.leave();
      this.d.store();
      if (this.ownsGame()) this.leaveGame();
      this.d.pauseGo('game');
    } else if (id === 'tour:trophy') {
      this.d.closeMenu();
      this.showChampion();
    }
  }

  // This tournament match's length, court or light (your saved ones stay yours).
  setting(key, value) {
    const t = this.tour;
    const ok = key === 'matchLength' ? t.setFormat(value) : key === 'surface' ? t.setSurface(value) : key === 'time' ? t.setTime(value) : false;
    if (!ok) return false;
    this.d.store();
    const m = t.match();
    const g = this.d.game();
    if (key === 'time' && this.inMatch(g)) this.d.setVenue(g.surfaceId, this.light()); // (the light you see: now)
    else if (this.live(g) && m) {
      if (key === 'surface') {
        this.d.setVenue(m.surface, this.light());
        g.configure({ surface: m.surface });
      } else this.startMatch({ draw: false }); // (a new length starts the match again: asked first, tournamentMenu confirm)
    }
    this.d.pauseRefresh();
    return true;
  }

  // ------------------------------------------------------- landing page --

  // An event picked on the landing page. Returns {confirm: text} when it
  // would replace an unfinished tournament (nothing changes until
  // confirmPick), else {pending}.
  pick(id) {
    if (this.pending === id) {
      this.pending = null;
      this.replace = false;
      return { pending: null };
    }
    const c = this.tour.current;
    const ev = eventById(id);
    if (!ev) return { pending: this.pending };
    if (c && c.id !== id) {
      const m = this.tour.match();
      const where = c.status === 'lost' ? `You are out in the ${m.roundName.toLowerCase()}` : `You are in the ${m.roundName.toLowerCase()}`;
      return { confirm: `${where} of the ${eventById(c.id).name}. Start the ${ev.name} instead?`, id };
    }
    this.pending = id;
    this.replace = false;
    return { pending: id };
  }

  confirmPick(id) {
    if (!eventById(id)) return false;
    this.pending = id;
    this.replace = true;
    return true;
  }

  // The landing page's pick, once the session (and its lesson) is ready: an
  // unfinished tournament is never replaced without its confirm (it goes on).
  startPending() {
    if (!this.pending || !this.d.xr() || this.d.warmupActive()) return false;
    const id = this.pending;
    const replace = this.replace;
    this.pending = null;
    this.replace = false;
    const c = this.tour.current;
    if (!c || (c.id !== id && replace)) this.tour.start(id, this.d.seed());
    if (this.tour.current && this.tour.current.status === 'lost') this.tour.replay();
    this.d.store();
    return this.startMatch({ draw: true });
  }

  // A headset session starts (no lesson): the landing page's pick, else a
  // tournament in progress offered on its draw ("Next: semi-final · golden
  // hour", A / X Continue · B / Y Menu) instead of dropping it silently.
  sessionStart() {
    if (this.pending) return this.startPending();
    if (!this.tour.active || this.d.warmupActive()) return false;
    return this.startMatch({ draw: true, actions: [[OK_KEY, 'Continue'], MENU] }); // (the line above: "Next: semi-final · golden hour")
  }
}

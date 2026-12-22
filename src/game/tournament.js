// "TennisVR Open": the tournament mode (round 7, docs/dev/reports/tournament.md).
//
// Four tournaments, one per CPU level, each an 8-player knockout (quarter-
// final, semi-final, final: three matches for you). All four can be entered
// from the start; the menu marks the ones a level up as "after the …"
// (recommended order, never a lock). The seven other entrants come from the
// tournament's seed: an initial and a surname from NAMES (fictional; no real
// player's), a racket hand, a playing style within the tournament's level
// (STYLES: a few profile numbers moved, src/ai/profiles.js resolveProfile's
// style hook; win-rate evidence in the report) and a kit colour. The level's
// own named opponent (Pemberton, Adeyemi, Moretti, Sandoval) is the top seed,
// in the other half: the one you are likely to meet in the final. The other
// matches are simulated at once from the seed (plausible scores in that
// round's format, no AI-vs-AI match is played): the whole draw follows from
// the seed alone, and it is revealed round by round as you go.
//
// Pure logic: no DOM, no three.js, no storage access of its own. main.js
// loads and saves the record (TOURNAMENT_KEY) only from a real headset
// session (src/app/sessionChoices.js keepsBests), like the coach's memory.
//
// The record (validated on load: anything malformed is dropped, a corrupt
// record is a fresh one; v: STORE_VERSION):
//   { v, current: null | { id, seed, round 0..2, status 'playing' | 'lost',
//       results: [{ won, text, opp, points: [won, played], aces, winners, minutes }],
//       formats: { qf?, sf?, f? } (your choice for a round), surface: null | id,
//       time: null | 'day' | 'golden' | 'night' (the light you chose during
//       this tournament: from then on it is the light of every round) },
//     trophies: { <event id>: { count, best } } }   best: the furthest you got,
//       0 out in the quarter-final, 1 the semi-final, 2 the final, 3 champion
// A champion's `current` is dropped (the trophy is in `trophies`).
import { FORMAT_IDS, FORMAT_LABEL } from './score.js';

export const TOURNAMENT_KEY = 'tennisvr.tournament';
export const STORE_VERSION = 1;

export const ROUNDS = Object.freeze(['qf', 'sf', 'f']);
export const ROUND_NAME = Object.freeze({ qf: 'Quarter-final', sf: 'Semi-final', f: 'Final' });
export const ROUND_SHORT = Object.freeze({ qf: 'QF', sf: 'SF', f: 'F' });
// what a best of 0..3 means ("Club Open · semi-final")
export const BEST_WORDS = Object.freeze(['quarter-final', 'semi-final', 'final', 'champion']);

// The four events. formats: each round's match length (score.js FORMATS);
// you can change it before a match (the menu), the simulated matches use these.
export const EVENTS = Object.freeze([
  Object.freeze({ id: 'club', name: 'Club Open', level: 'rookie', levelLabel: 'Beginner', surface: 'hard', formats: Object.freeze({ qf: 'tiebreak', sf: 'tiebreak', f: 'quick' }) }),
  Object.freeze({ id: 'city', name: 'City Championship', level: 'club', levelLabel: 'Club', surface: 'clay', formats: Object.freeze({ qf: 'quick', sf: 'quick', f: 'one' }) }),
  Object.freeze({ id: 'national', name: 'National Masters', level: 'pro', levelLabel: 'Pro', surface: 'grass', formats: Object.freeze({ qf: 'quick', sf: 'quick', f: 'one' }) }),
  Object.freeze({ id: 'grand', name: 'TennisVR Grand Final', level: 'legend', levelLabel: 'Legend', surface: 'hard', formats: Object.freeze({ qf: 'quick', sf: 'quick', f: 'one' }) }),
]);
export const eventById = (id) => EVENTS.find((e) => e.id === id) || null;
const SURFACES = Object.freeze(['hard', 'clay', 'grass']);
const LIGHTS = Object.freeze(['day', 'golden', 'night']);
// what a light is called on the cards ("Semi-final · golden hour")
export const LIGHT_WORDS = Object.freeze({ day: 'day session', golden: 'golden hour', night: 'night session' });

// The light a round is played in: yours (saved) for a quarter-final, golden
// hour for a semi-final, night for the final; the light you chose during
// this tournament (chosen) wins over all of them.
export function roundLight(round, saved = 'day', chosen = null) {
  if (LIGHTS.includes(chosen)) return chosen;
  return round >= 2 ? 'night' : round === 1 ? 'golden' : LIGHTS.includes(saved) ? saved : 'day';
}

// The key of a tournament match: event, seed and round. A game started for
// one match carries it (TennisGame opts.tourKey); a result is recorded only
// for the match the tournament is at (Tournament.finish), so a replayed
// match that is already won (or lost) never counts as the next one.
export const matchKeyOf = (c) => (c ? `${c.id}:${c.seed >>> 0}:${c.round}` : null);
// the event and seed part: the same tournament (any round)
export const tournamentKeyOf = (key) => (typeof key === 'string' ? key.slice(0, key.lastIndexOf(':')) : null);

// The level's named opponent (game.js OPPONENTS: kept in step by a test).
const STARS = Object.freeze({ rookie: 'Pemberton', club: 'Adeyemi', pro: 'Moretti', legend: 'Sandoval' });
// Fictional surnames, no real player's (checked by hand against the tours'
// best-known names; the exhibition's Halvorsen and Okafor among them).
export const NAMES = Object.freeze([
  'Okafor', 'Halvorsen', 'Lindqvist', 'Brennan', 'Takeda', 'Varga', 'Castellan', 'Ashworth', 'Delacroix', 'Fairbank',
  'Marchetti', 'Oyelaran', 'Petrakis', 'Quiroga', 'Sorensen', 'Ueda', 'Valcourt', 'Whitlock', 'Yilmaz', 'Zeller',
  'Abernathy', 'Bergstrom', 'Chandra', 'Dunmore', 'Esposito', 'Ferraro', 'Gallagher', 'Haddad', 'Ivers', 'Kariuki',
  'Laurent', 'Mendez', 'Orsini', 'Pereira', 'Silvestre', 'Thorne', 'Vance', 'Wexler', 'Achterberg', 'Moreau',
]);
const INITIALS = 'ABCDEFGHJKLMNPRSTVW';
// Shirt colours (the far player's kit; shorts dark or white). The top seed wears the level's usual coral.
export const KITS = Object.freeze([
  Object.freeze({ shirt: 0x2f9e6e, shorts: 0xf2f2ee }),
  Object.freeze({ shirt: 0x7a4fd0, shorts: 0x23262e }),
  Object.freeze({ shirt: 0xf0b429, shorts: 0x23262e }),
  Object.freeze({ shirt: 0x1f8fd6, shorts: 0xf2f2ee }),
  Object.freeze({ shirt: 0xd23f7a, shorts: 0x23262e }),
  Object.freeze({ shirt: 0x3c4655, shorts: 0xf2f2ee }),
  Object.freeze({ shirt: 0x15a3a3, shorts: 0x23262e }),
  Object.freeze({ shirt: 0xb5512b, shorts: 0xf2f2ee }),
]);
export const STAR_KIT = Object.freeze({ shirt: 0xe4553f, shorts: 0x23262e });

// Playing styles within a level: a few numbers of the level's profile moved
// one way and paid for another, so the level's strength stays in its band
// (each style vs the level's own profile: 50 ± 5 % of points, 6 seeds × 150
// points; docs/dev/reports/tournament.md "Styles"). Applied through
// resolveProfile's style hook to a deep copy of the level's profile.
const mulShots = (p, k) => {
  for (const s of Object.values(p.shots)) s.speed[0] *= k;
};
const mulErr = (e, k) => {
  for (const key of Object.keys(e)) e[key] *= k;
};
const mulServe = (sv, k) => {
  for (const t of Object.keys(sv.speed)) sv.speed[t][0] *= k;
};
export const STYLES = Object.freeze({
  // the level's own player (the named opponent plays this)
  allround: Object.freeze({ id: 'allround', label: 'all-rounder', apply: null }),
  // more pace and a flatter first serve; a less steady rally ball
  bigServer: Object.freeze({
    id: 'bigServer',
    label: 'big server',
    apply(p) {
      const f = p.serve.first;
      mulServe(f, 1.08);
      f.types = { flat: Math.min(0.9, (f.types.flat || 0.6) + 0.15), slice: 0, ...('kick' in f.types ? { kick: 0 } : {}) };
      f.types.slice = 1 - f.types.flat;
      f.dirs = [f.dirs[0] + 0.1, Math.max(0.05, f.dirs[1] - 0.15), f.dirs[2] + 0.05];
      mulErr(f.err, 1.1);
      mulErr(p.err, 1.05);
      p.serveVolley = Math.min(0.3, (p.serveVolley || 0) + 0.12); // (closing pass: was + 0.05: a big server follows it in)
    },
  }),
  // deep and steady, retrieves everything, rarely goes for much
  counter: Object.freeze({
    id: 'counter',
    label: 'counter-puncher',
    apply(p) {
      p.baseDepth += 0.5;
      p.maxBehind += 0.4;
      mulShots(p, 0.92);
      p.risk *= 0.6;
      p.defendSpeed = Math.min(1, p.defendSpeed + 0.06);
      p.netRush = 0;
      p.lobRate = Math.min(0.6, p.lobRate + 0.1);
      p.defLob = Math.min(0.5, (p.defLob || 0) + 0.08);
    },
  }),
  // comes in behind approach shots, and serves and volleys now and then
  netRusher: Object.freeze({
    id: 'netRusher',
    label: 'net-rusher',
    apply(p) {
      p.netRush = Math.min(0.6, (p.netRush || 0) + 0.3);
      p.serveVolley = Math.min(0.35, (p.serveVolley || 0) + 0.12);
      p.approachDepth += 1.0;
      p.aggression = Math.min(0.8, p.aggression + 0.08);
      mulErr(p.err, 1.04);
    },
  }),
  // slow, high, safe: everything comes back, nothing hurts
  pusher: Object.freeze({
    id: 'pusher',
    label: 'pusher',
    apply(p) {
      mulShots(p, 0.86);
      mulErr(p.err, 1.06);
      p.risk *= 0.4;
      p.depth = [p.depth[0] + 0.5, p.depth[1] + 0.6];
      p.sideMargin = [p.sideMargin[0] + 0.3, p.sideMargin[1] + 0.3];
      p.awayRate *= 0.6;
    },
  }),
});
export const STYLE_IDS = Object.freeze(['bigServer', 'counter', 'netRusher', 'pusher', 'allround']);
// the style as resolveProfile's hook (null: the level's own profile)
export const styleFn = (id) => (STYLES[id] && STYLES[id].apply) || null;

// ---------------------------------------------------------------- random --

// mulberry32 on a 32-bit seed; streams by (seed, k) so each part of the
// draw is independent of the order things are asked for
function rngFor(seed, k) {
  let a = (Math.imul((seed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(k + 1, 0xc2b2ae35)) >>> 0 || 1;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, list) => list[Math.floor(rng() * list.length) % list.length];
const shuffle = (rng, list) => {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// ----------------------------------------------------------------- draw --

// The eight entrants of event `id` with this seed. Slot 0 is you; slot 7 the
// top seed (the level's named opponent). Each: {slot, name ('R. Okafor'),
// surname, board ('OKAFOR'), handed, style, styleLabel, kit, rating (-1..1, the
// simulation's only), you?, star?}.
export function makeDraw(id, seed) {
  const ev = eventById(id) || EVENTS[0];
  const rng = rngFor(seed, 1);
  const star = STARS[ev.level];
  const names = shuffle(rng, NAMES.filter((n) => n !== star)).slice(0, 6);
  const styles = shuffle(rng, ['bigServer', 'counter', 'netRusher', 'pusher', 'bigServer', 'counter']);
  styles[Math.floor(rng() * 6)] = pick(rng, STYLE_IDS); // (some draws have two of a kind, or an all-rounder)
  const kits = shuffle(rng, KITS.map((_, i) => i));
  const out = [{ slot: 0, name: 'You', surname: 'You', board: 'YOU', handed: 'right', style: '', styleLabel: '', kit: null, rating: 0, you: true }];
  for (let i = 0; i < 6; i++) {
    const surname = names[i];
    const initial = INITIALS[Math.floor(rng() * INITIALS.length)];
    const handed = rng() < 0.22 ? 'left' : 'right';
    out.push({ slot: i + 1, name: `${initial}. ${surname}`, surname, board: surname.toUpperCase(), handed, style: styles[i], styleLabel: STYLES[styles[i]].label, kit: KITS[kits[i]], rating: Math.round((rng() * 1.6 - 0.8) * 100) / 100 });
  }
  const initial = INITIALS[(seed >>> 3) % INITIALS.length];
  out.push({ slot: 7, name: `${initial}. ${star}`, surname: star, board: star.toUpperCase(), handed: 'right', style: 'allround', styleLabel: STYLES.allround.label, kit: STAR_KIT, rating: 1, star: true });
  return out;
}

// Match k of the draw (0..3 quarter-finals, 4..5 semi-finals, 6 the final):
// its round and the two matches or slots that feed it.
export const MATCH_ROUND = Object.freeze([0, 0, 0, 0, 1, 1, 2]);
const FEEDS = Object.freeze({ 4: [0, 1], 5: [2, 3], 6: [4, 5] });
export const YOUR_MATCH = Object.freeze([0, 4, 6]); // your match in each round

// A plausible score for a match in `format` won by the first player:
// {sets: [[w, l], ...], tiebreaks: [[w, l] | null, ...]} (winner first).
export function simulateScore(rng, format) {
  const tb7 = () => {
    if (rng() < 0.15) {
      const l = 6 + Math.floor(rng() * 3);
      return [l + 2, l];
    }
    return [7, Math.floor(rng() * 6)];
  };
  const set6 = (won = true) => {
    const r = rng();
    let s;
    let t = null;
    if (r < 0.12) {
      t = tb7();
      s = [7, 6];
    } else if (r < 0.27) s = [7, 5];
    else s = [6, Math.floor(rng() * 5)];
    return won ? { s, t } : { s: [s[1], s[0]], t: t ? [t[1], t[0]] : null };
  };
  if (format === 'tiebreak') return { sets: [[1, 0]], tiebreaks: [tb7()] };
  if (format === 'quick') {
    const l = Math.floor(rng() * 4);
    if (l === 3) return { sets: [[4, 3]], tiebreaks: [[5, Math.floor(rng() * 5)]] };
    return { sets: [[4, l]], tiebreaks: [null] };
  }
  if (format === 'three') {
    const a = set6(true);
    const lostOne = rng() < 0.35;
    const parts = lostOne ? (rng() < 0.5 ? [set6(false), a, set6(true)] : [a, set6(false), set6(true)]) : [a, set6(true)];
    return { sets: parts.map((p) => p.s), tiebreaks: parts.map((p) => p.t) };
  }
  const a = set6(true);
  return { sets: [a.s], tiebreaks: [a.t] };
}

// The score as text from the winner's side ('6–4', '7–6(5)', a tiebreak-only '7–5').
export function scoreLine(sc, format) {
  return sc.sets
    .map((s, i) => {
      const t = sc.tiebreaks[i];
      if (format === 'tiebreak' && t) return `${t[0]}–${t[1]}`;
      return `${s[0]}–${s[1]}${t ? `(${Math.min(t[0], t[1])})` : ''}`;
    })
    .join(' ');
}

// The simulated result of match k (not yours): {a, b (slots), winner (slot), text}.
// It depends on the seed and k only (the players in it come from the earlier
// simulated matches, never from yours: your matches feed only your own path).
function simulated(draw, seed, ev, k, players) {
  const [a, b] = players;
  const rng = rngFor(seed, 100 + k);
  const ra = draw[a].rating;
  const rb = draw[b].rating;
  const pA = Math.min(0.85, Math.max(0.15, 0.5 + 0.22 * (ra - rb)));
  const winner = rng() < pA ? a : b;
  const fmt = ev.formats[ROUNDS[MATCH_ROUND[k]]];
  return { a, b, winner, text: scoreLine(simulateScore(rng, fmt), fmt), format: fmt };
}

// Every match's players and winner as they stand (true results: the
// simulated ones in full, yours as far as you have played; undefined where
// a match is still to be played by you).
function resolveDraw(ev, draw, seed, results) {
  const out = [];
  for (let k = 0; k < 7; k++) {
    const round = MATCH_ROUND[k];
    const players = k < 4 ? [2 * k, 2 * k + 1] : FEEDS[k].map((m) => out[m].winner);
    const [a, b] = players;
    let m;
    if (a === undefined || b === undefined) m = { a: a ?? null, b: b ?? null, winner: undefined, text: '', format: ev.formats[ROUNDS[round]] };
    else if (a === 0 || b === 0) {
      const r = results[round];
      const them = a === 0 ? b : a;
      m = { a, b, winner: r ? (r.won ? 0 : them) : undefined, text: r ? r.text : '', format: ev.formats[ROUNDS[round]] };
    } else m = simulated(draw, seed, ev, k, players);
    out.push({ ...m, k, round, mine: a === 0 || b === 0 });
  }
  return out;
}

// The whole bracket as known now. results: your results so far ({won, text}
// per round played). Returns {event, draw, matches: [{k, round, a, b
// (slots, null while unknown), winner (slot, null until revealed), text,
// decided, mine}], champion (slot or null)}. A round's other results are
// revealed once you have played your match in it; all of them once you are
// out or champion.
export function bracket(id, seed, results = [], status = 'playing') {
  const ev = eventById(id) || EVENTS[0];
  const draw = makeDraw(ev.id, seed);
  const all = resolveDraw(ev, draw, seed, results);
  const out = status === 'champion' || results.some((r) => !r.won);
  const matches = all.map((m) => {
    const decided = m.winner !== undefined && (m.mine ? !!results[m.round] : out || m.round < results.length);
    return { k: m.k, round: m.round, a: m.a, b: m.b, winner: decided ? m.winner : null, text: decided ? m.text : '', decided, mine: m.mine, format: m.format };
  });
  // a later round's players are shown once the matches feeding it are decided (your own side: you, once you won)
  for (const m of matches) {
    if (m.k < 4) continue;
    const [f0, f1] = FEEDS[m.k];
    m.a = matches[f0].decided ? matches[f0].winner : null;
    m.b = matches[f1].decided ? matches[f1].winner : null;
  }
  return { event: ev, draw, matches, champion: matches[6].decided ? matches[6].winner : null };
}

// Your opponent in round `round` (a draw entrant): the other player of your
// match in that round (you won the rounds before it).
export function opponentFor(id, seed, round) {
  const ev = eventById(id) || EVENTS[0];
  const draw = makeDraw(ev.id, seed);
  const wins = [0, 1, 2].slice(0, round).map(() => ({ won: true, text: '' }));
  const m = resolveDraw(ev, draw, seed, wins)[YOUR_MATCH[round]];
  return draw[m.a === 0 ? m.b : m.a];
}

// ---------------------------------------------------------------- record --

const clampInt = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
const shortText = (v, n = 40) => (typeof v === 'string' ? v.slice(0, n) : '');

export function freshRecord() {
  return { v: STORE_VERSION, current: null, trophies: {} };
}

// A valid record from anything (the stored JSON): clamped, unknown parts
// dropped; a record that isn't one, or from a newer version, is a fresh one.
export function validateRecord(raw) {
  const out = freshRecord();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  if (raw.v !== STORE_VERSION) return out; // (no older versions exist yet; a newer one we cannot read)
  if (raw.trophies && typeof raw.trophies === 'object') {
    for (const ev of EVENTS) {
      const t = raw.trophies[ev.id];
      if (!t || typeof t !== 'object') continue;
      const count = clampInt(t.count, 0, 999, 0);
      const best = clampInt(t.best, -1, 3, -1);
      if (count > 0 || best >= 0) out.trophies[ev.id] = { count, best: count > 0 ? 3 : best };
    }
  }
  const c = raw.current;
  if (c && typeof c === 'object' && eventById(c.id) && Number.isFinite(c.seed)) {
    const results = Array.isArray(c.results) ? c.results.slice(0, 3).filter((r) => r && typeof r === 'object').map(validResult) : [];
    // results must be wins then at most one loss, and the round follows them
    let ok = true;
    for (let i = 0; i < results.length; i++) if (!results[i].won && i !== results.length - 1) ok = false;
    const lost = results.length > 0 && !results[results.length - 1].won;
    const round = lost ? results.length - 1 : results.length;
    if (ok && round <= 2) {
      const formats = {};
      if (c.formats && typeof c.formats === 'object') for (const r of ROUNDS) if (FORMAT_IDS.includes(c.formats[r])) formats[r] = c.formats[r];
      out.current = { id: c.id, seed: c.seed >>> 0, round, status: lost ? 'lost' : 'playing', results, formats, surface: SURFACES.includes(c.surface) ? c.surface : null, time: LIGHTS.includes(c.time) ? c.time : null };
    }
  }
  return out;
}

function validResult(r) {
  const pts = Array.isArray(r.points) ? r.points : [];
  return {
    won: !!r.won,
    text: shortText(r.text, 32),
    opp: shortText(r.opp, 24),
    points: [clampInt(pts[0], 0, 9999, 0), clampInt(pts[1], 0, 9999, 0)],
    aces: clampInt(r.aces, 0, 999, 0),
    winners: clampInt(r.winners, 0, 999, 0),
    minutes: clampInt(r.minutes, 0, 999, 0),
  };
}

// ------------------------------------------------------------ the state --

// The tournament state machine over a record:
//   idle --start(id, seed)--> playing(round 0)
//   playing --win--> playing(round + 1) | champion (round 2: trophy, current dropped)
//   playing --loss--> lost (best round kept) --replay--> playing (same round, 0-0)
//                                            --leave--> idle
//   playing --leave--> idle;  a match abandoned mid-way (practice, a restart,
//   the session's end) leaves the state as it is: that match starts again from 0-0.
export class Tournament {
  constructor(record = null) {
    this.record = validateRecord(record);
    this.lastChampion = null; // the champion's summary, kept for its card after current is dropped
  }

  get current() {
    return this.record.current;
  }

  get active() {
    return !!this.current && this.current.status === 'playing';
  }

  get event() {
    return this.current ? eventById(this.current.id) : null;
  }

  // The event recommended next (the first one without a trophy), or null.
  get recommended() {
    return EVENTS.find((e) => !(this.record.trophies[e.id] && this.record.trophies[e.id].count > 0)) || null;
  }

  // Trophies won in all ({total, events: [{id, name, count, best}]}).
  trophies() {
    const events = EVENTS.map((e) => ({ id: e.id, name: e.name, count: (this.record.trophies[e.id] || {}).count || 0, best: (this.record.trophies[e.id] || { best: -1 }).best }));
    return { total: events.reduce((n, e) => n + e.count, 0), events };
  }

  start(id, seed) {
    const ev = eventById(id);
    if (!ev) return false;
    this.record.current = { id: ev.id, seed: seed >>> 0, round: 0, status: 'playing', results: [], formats: {}, surface: null, time: null };
    this.lastChampion = null;
    this._best(ev.id, 0);
    return true;
  }

  // The key of the match the tournament is at (matchKeyOf), or null when
  // there is no match to play (none on, or out: replay() first).
  get matchKey() {
    return this.active ? matchKeyOf(this.current) : null;
  }

  // The match you play next (or are playing): {event, round, roundId,
  // roundName, opponent (draw entrant), format, surface, final, key,
  // timeChosen (the light you chose during this tournament, or null)}.
  match() {
    const c = this.current;
    if (!c) return null;
    const ev = eventById(c.id);
    const roundId = ROUNDS[c.round];
    return {
      event: ev,
      round: c.round,
      roundId,
      roundName: ROUND_NAME[roundId],
      opponent: opponentFor(ev.id, c.seed, c.round),
      format: c.formats[roundId] || ev.formats[roundId],
      formatChosen: !!c.formats[roundId],
      surface: c.surface || ev.surface,
      final: c.round === 2,
      key: matchKeyOf(c),
      timeChosen: c.time || null,
    };
  }

  // The light of the match (roundLight): saved is your own Time of day.
  light(saved = 'day') {
    const c = this.current;
    return c ? roundLight(c.round, saved, c.time) : null;
  }

  // The match's settings for TennisGame (and the presenter's far player).
  matchOptions() {
    const m = this.match();
    if (!m) return null;
    const o = m.opponent;
    const next = EVENTS[EVENTS.indexOf(m.event) + 1];
    return {
      difficulty: m.event.level,
      surface: m.surface,
      format: m.format,
      names: { near: 'YOU', far: o.board, levels: { near: '', far: ROUND_SHORT[m.roundId] } },
      farHanded: o.handed,
      farStyle: styleFn(o.style),
      kit: o.kit,
      round: m.roundName,
      tournament: m.event.id,
      tourKey: m.key,
      nextEvent: next ? next.name : '',
      gracious: m.final,
    };
  }

  // Your choice of format / surface for this match (null: the event's).
  setFormat(format) {
    const c = this.current;
    if (!c || !FORMAT_IDS.includes(format)) return false;
    const r = ROUNDS[c.round];
    if (format === eventById(c.id).formats[r]) delete c.formats[r];
    else c.formats[r] = format;
    return true;
  }

  setSurface(surface) {
    const c = this.current;
    if (!c || !SURFACES.includes(surface)) return false;
    c.surface = surface === eventById(c.id).surface ? null : surface;
    return true;
  }

  // The light you chose for this match: kept for the rest of this
  // tournament (the semi-final's golden hour and the final's night no
  // longer imposed); your saved Time of day is not touched.
  setTime(time) {
    const c = this.current;
    if (!c || !LIGHTS.includes(time)) return false;
    c.time = time;
    return true;
  }

  // The match is over. res: {won, text (your score first), points: [won,
  // played], aces, winners, minutes}. key: the match's key (the game's
  // opts.tourKey); a result for any other match than the one the
  // tournament is at is not recorded (null). Returns {kind: 'through' |
  // 'champion' | 'out', next (the next match) | null, best}.
  finish(res, key = undefined) {
    const c = this.current;
    if (!c || c.status !== 'playing') return null;
    if (key !== undefined && key !== matchKeyOf(c)) return null;
    const m = this.match();
    const r = validResult({ ...res, opp: m.opponent.name });
    c.results.push(r);
    const ev = eventById(c.id);
    if (!r.won) {
      c.status = 'lost';
      return { kind: 'out', next: null, best: c.round, match: m };
    }
    if (c.round >= 2) {
      const t = this.record.trophies[ev.id] || { count: 0, best: -1 };
      this.record.trophies[ev.id] = { count: Math.min(999, t.count + 1), best: 3 };
      this.lastChampion = { event: ev, seed: c.seed, results: c.results.map((x) => ({ ...x })) };
      this.record.current = null;
      return { kind: 'champion', next: null, best: 3, match: m };
    }
    c.round++;
    this._best(ev.id, c.round);
    return { kind: 'through', next: this.match(), best: c.round, match: m };
  }

  // Play the lost match again (from 0-0).
  replay() {
    const c = this.current;
    if (!c || c.status !== 'lost') return false;
    c.results.pop();
    c.status = 'playing';
    return true;
  }

  leave() {
    const had = !!this.record.current;
    this.record.current = null;
    return had;
  }

  _best(id, round) {
    const t = this.record.trophies[id] || { count: 0, best: -1 };
    this.record.trophies[id] = { count: t.count, best: Math.max(t.best, round) };
  }

  // The bracket as known now (see bracket()); with no tournament on, the last champion's.
  bracket() {
    const c = this.current;
    if (c) return bracket(c.id, c.seed, c.results, c.status);
    const L = this.lastChampion;
    return L ? bracket(L.event.id, L.seed, L.results, 'champion') : null;
  }

  toJSON() {
    return JSON.parse(JSON.stringify(this.record));
  }
}

// ----------------------------------------------------------------- words --

// "Quarter-final · vs R. Okafor · left-handed · big server · Tiebreak to 7 · Clay"
export function matchLine(m) {
  if (!m) return '';
  const o = m.opponent;
  const sf = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  return [m.roundName, `vs ${o.name}`, o.handed === 'left' ? 'left-handed' : 'right-handed', o.styleLabel, FORMAT_LABEL[m.format], sf(m.surface)].filter(Boolean).join(' · ');
}

// The menu's resume row: "Continue: semi-final vs R. Okafor"
export function continueLine(t) {
  const m = t && t.match();
  if (!m) return '';
  const verb = t.current.status === 'lost' ? 'Replay' : 'Continue';
  return `${verb}: ${m.roundName.toLowerCase()} vs ${m.opponent.name}`;
}

// The landing page's line: "2 trophies · Club Open ★ · City Championship ★"
export function trophyLine(t) {
  const T = t.trophies();
  if (!T.total) {
    const reached = T.events.filter((e) => e.best >= 0);
    return reached.length ? `No trophies yet · best: ${reached.map((e) => `${e.name} ${BEST_WORDS[e.best]}`).join(' · ')}` : '';
  }
  const won = T.events.filter((e) => e.count > 0).map((e) => `${e.name} ${'★'.repeat(Math.min(3, e.count))}${e.count > 3 ? `×${e.count}` : ''}`);
  return `${T.total} ${T.total === 1 ? 'trophy' : 'trophies'} · ${won.join(' · ')}`;
}

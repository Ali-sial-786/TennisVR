// The score as words a player reads (round 8): the umpire's call as a
// caption before each serve, and the pause menu's status line. The umpire's
// voice may be off, or the Quest Browser may have no speech voice at all
// (then the call is beeps only), and the scoreboards are 0.65-0.88 deg tall
// from the baseline: this is the one place the score reads at >= 1.2 deg.
// Pure: a MatchScore (src/game/score.js) and names in, strings out.
//
//   scoreCaption(score, names, serveNumber) -> {text, sub, key} | null
//     text: the points the way the chair umpire orders them, the server's
//     first: '15–30', 'Deuce', 'Deuce · deciding point', 'Advantage you';
//     a tiebreak's points yours first with both names, 'You 3–4 Pemberton'
//     (round 8 integration: its server changes every two points, so server
//     first flipped the order), the sub then 'Tiebreak · …'; at a new game
//     the games: 'You 3–2 Pemberton'.
//     sub: who serves ('Your serve' / 'Pemberton to serve'), after the
//     moment if there is one ('Break point · your serve', 'Second serve').
//     key: the same score and serve again gives the same key (a toss caught
//     and served again is not shown twice). null on the match's first
//     point (the match card is up then) and once the match is over.
//   scoreStatus(score, names) -> 'You 3–2 Pemberton\n30–15 · your serve'
//     (two lines for the pause menu's status; '' once over)
//   umpireCall(score, names, call) -> the chair umpire's words as on tour
//     (polish pass 2): call is the game's (score.callText); a game adds the
//     games and the set ("Game, Pemberton. Pemberton leads two games to one,
//     first set." / "Game to you. Two games all, first set."), a set its
//     games ("Game and set, Pemberton, six games to four."); every other
//     call as it is, a full stop at its end (the engine's cadence).
import { NEAR, FAR } from '../core/constants.js';

const DASH = '–';
const POINTS = ['0', '15', '30', '40'];
const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1).toLowerCase();

// names: {near, far} (any case: the board's 'PEMBERTON' or the voice's 'Pemberton'); near is you
function who(names) {
  const far = cap((names && names.far) || 'Opponent');
  return { far, name: (side) => (side === NEAR ? 'you' : far) };
}

// The points, server first, as the umpire calls them.
export function pointsWords(score, names) {
  const W = who(names);
  const s = score.server;
  const r = s === NEAR ? FAR : NEAR;
  const a = score.points[s];
  const b = score.points[r];
  // (round 8 integration) a tiebreak's points change server every two: yours first, with both names, so the
  // order never flips under you (as the pause status line has it)
  if (score.isTiebreak) return `You ${score.points.near}${DASH}${score.points.far} ${W.far}`;
  if (a >= 3 && b >= 3) {
    if (a === b) return score.noAd ? 'Deuce · deciding point' : 'Deuce';
    return `Advantage ${W.name(a > b ? s : r)}`;
  }
  return `${POINTS[a]}${DASH}${POINTS[b]}`;
}

// The games, yours first, with both names: 'You 3–2 Pemberton'.
export function gamesWords(score, names) {
  const W = who(names);
  return `You ${score.games.near}${DASH}${score.games.far} ${W.far}`;
}

function serveWords(score, names) {
  const W = who(names);
  return score.server === NEAR ? 'your serve' : `${W.far} to serve`;
}

const sentence = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function scoreCaption(score, names, serveNumber = 1) {
  if (!score || score.isOver) return null;
  const pts = score.pointsInGame;
  const games = score.games.near + score.games.far;
  const first = pts === 0 && games === 0 && score.completedSets.length === 0;
  if (first) return null; // (the match card says who serves first)
  const newGame = pts === 0 && !score.isTiebreak;
  const text = newGame ? gamesWords(score, names) : pointsWords(score, names);
  const tb = score.isTiebreak ? 'Tiebreak · ' : '';
  const moment = score.matchPointFor ? 'Match point' : score.setPointFor ? 'Set point' : score.isBreakPoint ? 'Break point' : serveNumber === 2 ? 'Second serve' : '';
  const sub = sentence(`${tb}${moment ? `${moment} · ` : ''}${serveWords(score, names)}`);
  return { text, sub, key: `${score.completedSets.length}|${score.games.near}|${score.games.far}|${score.points.near}|${score.points.far}|${serveNumber}` };
}

export function scoreStatus(score, names) {
  if (!score || score.isOver) return '';
  const W = who(names);
  const sets = score.completedSets.length ? ` · sets ${score.setsWon.near}${DASH}${score.setsWon.far}` : '';
  // a tiebreak-only match: its points are the score
  const tbOnly = score.isTiebreak && score.format === 'tiebreak';
  const line1 = tbOnly ? `You ${score.points.near}${DASH}${score.points.far} ${W.far}` : `${gamesWords(score, names)}${sets}`;
  const pts = score.pointsInGame === 0 && !score.isTiebreak ? 'New game' : tbOnly ? 'Tiebreak' : pointsWords(score, names);
  return `${line1}\n${pts} · ${serveWords(score, names)}`;
}

// (polish pass 2) The chair umpire's words, as on tour (see the header).
const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth'];
const WORD = ['love', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen'];
const num = (n) => WORD[n] ?? String(n);
const plural = (n, w) => `${num(n)} ${n === 1 ? w : `${w}s`}`;
export function umpireCall(score, names, call) {
  const text = String(call || '').trim();
  if (!text) return '';
  const stop = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
  if (!score) return stop(text);
  const W = who(names);
  const nameOf = (side) => (side === NEAR ? 'You' : W.far);
  if (/^game and set\b/i.test(text)) {
    const s = score.completedSets[score.completedSets.length - 1];
    if (!s || score.format === 'tiebreak') return stop(text);
    const g = Array.isArray(s) ? s : [s.near ?? s[0], s.far ?? s[1]];
    const hi = Math.max(g[0], g[1]);
    const lo = Math.min(g[0], g[1]);
    return `${text}, ${num(hi)} games to ${num(lo)}.`;
  }
  if (/^game\b/i.test(text) && !/^game,? set/i.test(text)) {
    const a = score.games.near;
    const b = score.games.far;
    const set = ORDINAL[score.completedSets.length] || `set ${score.completedSets.length + 1}`;
    if (a === b) return `${stop(text)} ${cap(plural(a, 'game'))} all, ${set} set.`;
    const lead = a > b ? NEAR : FAR;
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    return `${stop(text)} ${nameOf(lead)} ${lead === NEAR ? 'lead' : 'leads'} ${plural(hi, 'game')} to ${num(lo)}, ${set} set.`;
  }
  return stop(text);
}

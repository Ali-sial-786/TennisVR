// The tournament's panels in the headset (round 7, src/game/tournament.js):
//
//   the draw     who plays whom in each round, the results so far, your path
//                lit (your rows on the accent's tint with its bar), the
//                trophy by the champion; the actions waiting for you
//   the champion your path (three rows: round, opponent, score) and your
//                totals over the three matches, under a trophy banner
//
// Both are painted on the Callout's end-screen canvas (1024 px wide, once,
// between matches; Callout paints a card that carries `paint`) and shown on
// a PANEL.width m plane PANEL.dist m away, like the end screen. Every line of
// text is at least PANEL.minFont px: its cap height (0.71 of the font size,
// as callout.js / scoreboard.js measure it) is
//   h = 46 × 0.71 × 1.3 / 1024 = 41.5 mm at 1.9 m, angle = 2·atan(h / 2d) = 1.25°
// (the brief asks >= 1.2°; test/tournament.test.js checks every font used).
//
// The card before a match is a panel of its own at the same sizes (round 7
// review: the callout's 512 px facts card read at 0.90 deg): preMatchCard
// (a tournament match: the round and its light, the opponent, the format,
// the court, who serves; held until you are ready) and formatIntroCard (an
// ordinary match whose format is new to you); either carries, the first
// time you play a format, its two-line explanation (FORMAT_EXPLAIN; the
// formats you have seen are kept in localStorage, FORMATS_SEEN_KEY). After
// the match, the end screen's fields for a tournament match (endCardFields:
// the banner, the next match, the actions), drawn by callout.js paintFinal
// at these sizes too (card.tourLines).
import { roundRect } from './scoreboard.js';
import { FONT, COLORS } from './theme.js';
import { drawTrophy, OK_KEY, actionSlot, actionsBlockH } from './callout.js';
import { ROUND_NAME, ROUNDS, matchLine, BEST_WORDS, LIGHT_WORDS } from '../game/tournament.js';
import { FORMAT_LABEL } from '../game/score.js';

export const PANEL = Object.freeze({
  w: 1024, // canvas px (the end screen's canvas)
  width: 1.3, // m
  dist: 1.9, // m (Callout's FINAL.dist)
  minFont: 46,
  font: { title: 60, head: 46, name: 48, score: 48, kicker: 46, key: 46, action: 46, total: 52 },
  headH: 136,
  roundH: 64,
  rowH: 70,
  gap: 14,
  actionsH: 92,
});
export const CAP = 0.71;
// the angle (deg) of a font's capitals on the panel
export const capDeg = (px, P = PANEL) => (2 * Math.atan((px * CAP * (P.width / P.w)) / 2 / P.dist) * 180) / Math.PI;

const ROUND_HEAD = Object.freeze({ qf: 'QUARTER-FINALS', sf: 'SEMI-FINALS', f: 'FINAL' });
// the events' names where a line has no room for the whole one
export const EVENT_SHORT = Object.freeze({ club: 'Club Open', city: 'City', national: 'National', grand: 'Grand Final' });
const sf = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);

// Draw text condensed sideways to fit maxW (letters keep their height).
function fit(g, text, x, y, maxW, align = 'left') {
  const w = g.measureText(text).width;
  const k = w > maxW ? maxW / w : 1;
  g.save();
  g.translate(x, y);
  g.scale(k, 1);
  g.textAlign = align;
  g.fillText(text, 0, 0);
  g.restore();
  return k;
}

function backing(g, h, color) {
  const W = PANEL.w;
  g.clearRect(0, 0, W, Math.max(h, 1152));
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(6, 10, 18, 0.93)';
  roundRect(g, 0, 0, W, h, 30);
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = COLORS.panelEdge;
  roundRect(g, 1.5, 1.5, W - 3, h - 3, 29);
  g.stroke();
  g.fillStyle = color;
  roundRect(g, 0, 0, 14, h, 7);
  g.fill();
}

function header(g, title, right, color, trophy = false) {
  const F = PANEL.font;
  const W = PANEL.w;
  let x = 44;
  if (trophy) {
    drawTrophy(g, 78, 62, 40, color);
    x = 128;
  }
  g.font = `900 ${F.title}px ${FONT}`;
  g.fillStyle = color;
  const rw = right ? Math.min(400, measure(g, `800 ${F.kicker}px ${FONT}`, right) + 10) : 0;
  fit(g, String(title).toUpperCase(), x, 64, W - x - 40 - rw - 20);
  if (right) {
    g.font = `800 ${F.kicker}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    fit(g, String(right).toUpperCase(), W - 40, 66, 400, 'right');
  }
  g.fillStyle = COLORS.rule;
  g.fillRect(36, PANEL.headH - 18, W - 72, 3);
}

function measure(g, font, text) {
  const f = g.font;
  g.font = font;
  const w = g.measureText(String(text).toUpperCase()).width;
  g.font = f;
  return w;
}

// The actions as key chips along the bottom ([[key, label], ...]); returns the height used.
function actions(g, acts, y) {
  if (!acts || !acts.length) return 0;
  const F = PANEL.font;
  const W = PANEL.w;
  const y0 = y;
  for (let i = 0; i < acts.length; i++) {
    const [key, label] = acts[i];
    const [ax, dy, aw] = actionSlot(i, acts.length, 36, W - 72, PANEL.actionsH); // (round 8: the OK on a row of its own)
    y = y0 + dy;
    g.fillStyle = i === 0 ? COLORS.accentSoft : 'rgba(255,255,255,0.07)';
    roundRect(g, ax, y, aw, PANEL.actionsH, 20);
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = i === 0 ? 'rgba(217, 242, 62, 0.55)' : COLORS.panelEdge;
    roundRect(g, ax + 1, y + 1, aw - 2, PANEL.actionsH - 2, 19);
    g.stroke();
    g.font = `900 ${F.key}px ${FONT}`;
    const kw = g.measureText(key).width + 26;
    g.fillStyle = i === 0 ? COLORS.accent : 'rgba(255,255,255,0.18)';
    roundRect(g, ax + 14, y + 12, kw, PANEL.actionsH - 24, 12);
    g.fill();
    g.fillStyle = i === 0 ? COLORS.accentInk : COLORS.ink;
    g.textAlign = 'center';
    g.fillText(key, ax + 14 + kw / 2, y + PANEL.actionsH / 2 + 2);
    g.font = `800 ${F.action}px ${FONT}`;
    g.fillStyle = COLORS.ink;
    fit(g, String(label), ax + 14 + kw + 16, y + PANEL.actionsH / 2 + 2, aw - kw - 44, 'left');
  }
  return actionsBlockH(acts, PANEL.actionsH) + 26;
}

// ------------------------------------------------------------------ draw --

// The draw's height for its rows and actions (px).
export function bracketHeight(card) {
  const P = PANEL;
  const rows = 4 + 2 + 1 + (card.next ? 1 : 0);
  return Math.min(1152, P.headH + 3 * (P.roundH + P.gap) + rows * P.rowH + 14 + (card.actions && card.actions.length ? actionsBlockH(card.actions, P.actionsH) + 26 : 0));
}

// card: {kind: 'bracket', view (tournament.js bracket()), title?, right?, actions, color?}
export function paintBracket(g, card) {
  const P = PANEL;
  const F = P.font;
  const W = P.w;
  const v = card.view;
  const h = bracketHeight(card);
  const color = card.color || COLORS.accent;
  backing(g, h, color);
  const ev = v.event;
  header(g, card.title || ev.name, card.right || `${ev.levelLabel} · ${sf(card.surface || ev.surface)}`, color, v.champion === 0);
  const D = v.draw;
  const name = (slot) => (slot === null || slot === undefined ? '—' : D[slot].you ? 'YOU' : D[slot].name.toUpperCase());
  let y = P.headH;
  for (let r = 0; r < 3; r++) {
    const rid = ROUNDS[r];
    const ms = v.matches.filter((m) => m.round === r);
    // the round's head: its name, and its format on the right
    g.font = `800 ${F.head}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    g.textAlign = 'left';
    fit(g, ROUND_HEAD[rid], 44, y + P.roundH / 2, 420);
    g.fillStyle = COLORS.faint;
    fit(g, (FORMAT_LABEL[card.formats && card.formats[rid] ? card.formats[rid] : ms[0].format] || '').toUpperCase(), W - 44, y + P.roundH / 2, 480, 'right');
    y += P.roundH;
    for (const m of ms) {
      const mine = m.a === 0 || m.b === 0;
      const cy = y + P.rowH / 2;
      // your path: the accent's tint and bar; the others a faint stripe
      g.fillStyle = mine ? 'rgba(217, 242, 62, 0.15)' : 'rgba(255,255,255,0.045)';
      roundRect(g, 32, y + 4, W - 64, P.rowH - 8, 14);
      g.fill();
      if (mine) {
        g.fillStyle = color;
        roundRect(g, 32, y + 4, 10, P.rowH - 8, 5);
        g.fill();
      }
      const left = m.a;
      const right = m.b;
      const won = (s) => m.decided && m.winner === s;
      const lost = (s) => m.decided && m.winner !== s;
      // the names: the winner bright and heavy, the loser muted
      for (const [slot, x, align] of [
        [left, 60, 'left'],
        [right, W - 60, 'right'],
      ]) {
        g.font = `${won(slot) ? 900 : 700} ${F.name}px ${FONT}`;
        g.fillStyle = lost(slot) ? COLORS.faint : slot === 0 ? COLORS.accent : COLORS.ink;
        fit(g, name(slot), x, cy + 2, 330, align);
      }
      // the middle: the score (winner first) or "v"
      g.font = `800 ${F.score}px ${FONT}`;
      g.fillStyle = m.decided ? COLORS.ink : COLORS.faint;
      const mid = m.decided ? m.text : 'v';
      fit(g, mid, W / 2, cy + 2, 200, 'center');
      if (m.decided) {
        // an arrow toward the winner's side
        g.fillStyle = COLORS.good;
        const ax = m.winner === left ? W / 2 - 122 : W / 2 + 122;
        const d = m.winner === left ? -1 : 1;
        g.beginPath();
        g.moveTo(ax + d * 12, cy);
        g.lineTo(ax - d * 4, cy - 11);
        g.lineTo(ax - d * 4, cy + 11);
        g.closePath();
        g.fill();
      }
      y += P.rowH;
    }
    y += P.gap;
  }
  // your next match and its light ("Next: semi-final · golden hour")
  if (card.next) {
    g.font = `800 ${F.name}px ${FONT}`;
    g.fillStyle = color;
    g.textAlign = 'left';
    fit(g, String(card.next), 44, y + P.rowH / 2, W - 88);
    y += P.rowH;
  }
  actions(g, card.actions, y + 8);
  return h;
}

// next: the line under the draw (your next match and its light), or ''
export function bracketCard(view, { actions: acts = [], title = '', right = '', formats = null, surface = null, next = '', color = COLORS.accent } = {}) {
  return { kind: 'bracket', paint: paintBracket, height: bracketHeight, width: PANEL.width, dist: PANEL.dist, view, actions: acts, title: title || view.event.name, right, formats, surface, next, color, footer: acts.length ? acts.map((a) => `${a[0]}  ${a[1]}`).join('   ·   ') : '', seconds: 600, force: true }; // (force: shown while the game is held, on real time)
}

// "Next: semi-final · golden hour" (m: Tournament.match(), light: the light it is played in)
export function nextLine(m, light) {
  if (!m) return '';
  return `Next: ${m.roundName.toLowerCase()}${light && LIGHT_WORDS[light] ? ` · ${LIGHT_WORDS[light]}` : ''}`;
}

// -------------------------------------------------------------- champion --

export function championHeight(card) {
  const P = PANEL;
  return Math.min(1152, P.headH + P.roundH + 3 * P.rowH + P.gap + P.roundH + 2 * P.rowH + 20 + (card.actions && card.actions.length ? actionsBlockH(card.actions, P.actionsH) + 26 : 0));
}

// card: {kind: 'champion', event, results: [{won, text, opp, points, aces, winners, minutes}], trophies (count of this event), actions}
export function paintChampion(g, card) {
  const P = PANEL;
  const F = P.font;
  const W = P.w;
  const h = championHeight(card);
  const color = COLORS.accent;
  backing(g, h, color);
  header(g, 'Champion', card.event.name, color, true);
  let y = P.headH;
  g.font = `800 ${F.head}px ${FONT}`;
  g.fillStyle = COLORS.muted;
  g.textAlign = 'left';
  fit(g, 'YOUR PATH', 44, y + P.roundH / 2, 400);
  y += P.roundH;
  const R = card.results || [];
  for (let i = 0; i < 3; i++) {
    const r = R[i] || { opp: '', text: '' };
    const cy = y + P.rowH / 2;
    g.fillStyle = 'rgba(217, 242, 62, 0.13)';
    roundRect(g, 32, y + 4, W - 64, P.rowH - 8, 14);
    g.fill();
    g.font = `800 ${F.name}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    fit(g, ROUND_NAME[ROUNDS[i]].toUpperCase(), 60, cy + 2, 300);
    g.fillStyle = COLORS.ink;
    fit(g, String(r.opp || '').toUpperCase(), 380, cy + 2, 380);
    g.font = `900 ${F.score}px ${FONT}`;
    g.fillStyle = COLORS.accent;
    fit(g, String(r.text || ''), W - 60, cy + 2, 200, 'right');
    y += P.rowH;
  }
  y += P.gap;
  g.font = `800 ${F.head}px ${FONT}`;
  g.fillStyle = COLORS.muted;
  fit(g, 'YOUR TOURNAMENT', 44, y + P.roundH / 2, 600);
  y += P.roundH;
  let pw = 0;
  let pp = 0;
  let aces = 0;
  let winners = 0;
  let mins = 0;
  for (const r of R) {
    pw += (r.points && r.points[0]) || 0;
    pp += (r.points && r.points[1]) || 0;
    aces += r.aces || 0;
    winners += r.winners || 0;
    mins += r.minutes || 0;
  }
  const tiles = [
    [`${pw}/${pp}`, 'points won'],
    [String(winners), 'winners'],
    [String(aces), 'aces'],
    [`${mins}′`, 'played'],
  ];
  const tw = (W - 64 - 3 * 14) / 4;
  for (let i = 0; i < 4; i++) {
    const x = 32 + i * (tw + 14);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    roundRect(g, x, y + 4, tw, 2 * P.rowH - 8, 16);
    g.fill();
    g.textAlign = 'center';
    g.font = `900 ${F.total}px ${FONT}`;
    g.fillStyle = COLORS.ink;
    fit(g, tiles[i][0], x + tw / 2, y + P.rowH * 0.62, tw - 20, 'center');
    g.font = `700 ${PANEL.minFont}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    fit(g, tiles[i][1], x + tw / 2, y + P.rowH * 1.42, tw - 20, 'center');
  }
  y += 2 * P.rowH + 20;
  actions(g, card.actions, y + 8);
  return h;
}

export function championCard(champ, { actions: acts = [] } = {}) {
  return { kind: 'champion', paint: paintChampion, height: championHeight, width: PANEL.width, dist: PANEL.dist, event: champ.event, results: champ.results, actions: acts, title: `CHAMPION · ${champ.event.name}`, footer: acts.length ? acts.map((a) => `${a[0]}  ${a[1]}`).join('   ·   ') : '', seconds: 600, color: COLORS.accent, force: true };
}

// ------------------------------------------------------ before and after --

// one line of each format's rules that fits the card's value column
export const RULES_SHORT = Object.freeze({ tiebreak: 'First to 7, win by 2', quick: 'Deciding point at deuce', one: 'Tiebreak at 6–6', three: 'Two sets wins' });

// The first match you ever play in a format: how it works, in two lines
// (each fits the panel's width at its size: cut words, never smaller type).
export const FORMAT_EXPLAIN = Object.freeze({
  tiebreak: Object.freeze(['First to 7 points, win by 2', 'Serves: 1, then 2 each']),
  quick: Object.freeze(['First to 4 games · 3–3: tiebreak', 'At 40–40 the next point wins']),
  one: Object.freeze(['First to 6 games, win by 2', 'At 6–6: a tiebreak to 7']),
  three: Object.freeze(['Best of 3 sets of 6 games', 'At 6–6: a tiebreak to 7']),
});
// The formats you have played (a comma list in localStorage, like the lesson markers)
export const FORMATS_SEEN_KEY = 'tennisvr.formatsSeen';
const seenList = (stored) => String(stored || '').split(',').filter((x) => x in FORMAT_EXPLAIN);
export const formatSeen = (stored, format) => seenList(stored).includes(format);
export function markFormatSeen(stored, format) {
  const list = seenList(stored);
  if (format in FORMAT_EXPLAIN && !list.includes(format)) list.push(format);
  return list.join(',');
}

// a format's name in the explanation's head ("How it works · Quick")
const FORMAT_NAME = Object.freeze({ tiebreak: 'Tiebreak to 7', quick: 'Quick', one: 'One set', three: 'Best of 3' });
const INTRO_ACTIONS = Object.freeze([Object.freeze([OK_KEY, 'Play']), Object.freeze(['B / Y', 'Menu'])]);
export { OK_KEY };

// The card before a match, on the panel: a title (the round and its light),
// rows of facts (label, value), the format's explanation the first time,
// and the actions. card: {kind: 'intro', title, rows: [[label, value]],
// explain: [line, line] | null, explainHead, actions}
export function introHeight(card) {
  const P = PANEL;
  const n = (card.rows || []).length;
  const ex = card.explain && card.explain.length ? P.roundH + card.explain.length * P.rowH + P.gap + 8 : 0;
  return Math.min(1152, P.headH + n * P.rowH + P.gap + ex + (card.actions && card.actions.length ? actionsBlockH(card.actions, P.actionsH) + 34 : 0));
}

export function paintIntro(g, card) {
  const P = PANEL;
  const F = P.font;
  const W = P.w;
  const h = introHeight(card);
  const color = card.color || COLORS.accent;
  backing(g, h, color);
  header(g, card.title, card.right || '', color);
  let y = P.headH;
  for (const [label, value] of card.rows || []) {
    const cy = y + P.rowH / 2 + 2;
    g.textAlign = 'left';
    g.font = `600 ${F.name}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    fit(g, String(label), 44, cy, 236);
    g.font = `800 ${F.name}px ${FONT}`;
    g.fillStyle = COLORS.ink;
    fit(g, String(value), 300, cy, W - 300 - 44);
    y += P.rowH;
  }
  y += P.gap;
  const ex = card.explain || [];
  if (ex.length) {
    // the first time in this format: how it works, on the accent's tint
    g.fillStyle = 'rgba(217, 242, 62, 0.12)';
    roundRect(g, 32, y, W - 64, P.roundH + ex.length * P.rowH + 8, 16);
    g.fill();
    g.font = `800 ${F.head}px ${FONT}`;
    g.fillStyle = color;
    fit(g, String(card.explainHead || 'How it works').toUpperCase(), 56, y + P.roundH / 2 + 4, W - 112);
    y += P.roundH;
    for (const line of ex) {
      g.font = `800 ${F.name}px ${FONT}`;
      g.fillStyle = COLORS.ink;
      fit(g, String(line), 56, y + P.rowH / 2, W - 112);
      y += P.rowH;
    }
    y += P.gap + 8;
  }
  actions(g, card.actions, y + 8);
  return h;
}

function introCard(fields) {
  const acts = fields.actions || INTRO_ACTIONS;
  return { kind: 'intro', paint: paintIntro, height: introHeight, width: PANEL.width, dist: PANEL.dist, actions: acts, footer: acts.map((a) => `${a[0]}  ${a[1]}`).join('   ·   '), seconds: 600, force: true, color: COLORS.accent, ...fields };
}

// The pre-match card of a tournament match (m: Tournament.match()):
// light: the light it is played in; explain: the format's explanation (the
// first time you play it). Held until you are ready (main.js / tourFlow.js:
// A / X or a trigger).
export function preMatchCard(m, firstServer, { light = null, explain = false } = {}) {
  const o = m.opponent;
  const ex = explain ? FORMAT_EXPLAIN[m.format] : null;
  const rows = [
    ['Event', m.event.name],
    ['Opponent', `${o.name} · ${o.handed === 'left' ? 'left-handed' : 'right-handed'}`],
    ['Plays', sf(o.styleLabel)],
    ['Format', FORMAT_LABEL[m.format]],
  ];
  if (!ex) rows.push(['Rules', RULES_SHORT[m.format]]);
  rows.push(['Court', `${sf(m.surface)}${m.surface !== m.event.surface ? ' (your choice)' : ''}`]);
  rows.push(['Serve', firstServer]);
  return introCard({
    title: `${m.roundName}${light && LIGHT_WORDS[light] ? ` · ${LIGHT_WORDS[light]}` : ''}`,
    rows,
    explain: ex ? ex.slice() : null,
    explainHead: `How it works · ${FORMAT_NAME[m.format] || FORMAT_LABEL[m.format]}`,
    line: matchLine(m),
    format: m.format,
  });
}

// An ordinary match whose format you have not played before: the match
// card at the panel's size, with the format's explanation.
// f: {title ('YOU vs PEMBERTON'), opponent, surface, format, style, firstServer}
// (round 8: every ordinary match's card; explain: false once the format is known, then its rules in a row)
export function formatIntroCard(f) {
  const ex = f.explain !== false;
  const rows = [
    ['Opponent', f.opponent],
    ['Court', f.surface],
    ['Format', FORMAT_LABEL[f.format] || FORMAT_LABEL.one],
  ];
  if (!ex) rows.push(['Rules', RULES_SHORT[f.format] || RULES_SHORT.one]);
  rows.push(['Play style', f.style], ['Serve', f.firstServer]);
  return introCard({
    title: f.title,
    rows,
    explain: ex ? (FORMAT_EXPLAIN[f.format] || FORMAT_EXPLAIN.one).slice() : null,
    explainHead: `How it works · ${FORMAT_NAME[f.format] || FORMAT_NAME.one}`,
    format: f.format,
  });
}

// The end screen's fields for a tournament match (src/game/presenter.js
// _matchCard merges them): r = Tournament.finish()'s result. tourLines:
// callout.js paintFinal draws the kicker, the facts line and the actions at
// the panel's sizes (>= PANEL.minFont on the same 1.3 m at 1.9 m), so each
// line is cut to fit that width rather than drawn smaller.
export function endCardFields(r) {
  const m = r.match;
  const ev = m.event;
  const kicker = `${m.roundName}  ·  ${EVENT_SHORT[ev.id] || ev.name}`;
  if (r.kind === 'through') {
    const n = r.next;
    return {
      kicker,
      banner: `Through to the ${n.roundName.toLowerCase()}`,
      facts: `Next: ${n.roundName.toLowerCase()} vs ${n.opponent.name}`,
      actions: [
        [OK_KEY, 'Next match'],
        ['B / Y', 'Menu'],
      ],
      footer: `${OK_KEY}  Next match   ·   B / Y  Menu`,
      tourLines: true,
    };
  }
  if (r.kind === 'champion') {
    return {
      kicker,
      banner: 'Champion!',
      facts: `You won the ${ev.name}`,
      eventName: ev.name, // (closing pass: engraved on the trophy's plate, presenter.startCeremony)
      actions: [
        [OK_KEY, 'Your trophy'],
        ['B / Y', 'Menu'],
      ],
      footer: `${OK_KEY}  Your trophy   ·   B / Y  Menu`,
      champion: true,
      tourLines: true,
    };
  }
  // out: kind words, and the way back in
  return {
    kicker,
    banner: 'Well played',
    facts: `Your best here: ${BEST_WORDS[Math.max(0, r.best)]}`,
    actions: [
      [OK_KEY, 'Play it again'],
      ['B / Y', 'Menu'],
    ],
    footer: `${OK_KEY}  Play it again   ·   B / Y  Menu`,
    lost: true,
    tourLines: true,
  };
}

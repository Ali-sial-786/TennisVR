// Every text style the player reads in the headset, with its world height,
// its viewing distance and its angle (cap height, 2·atan(h / 2d)), computed
// from the code's own constants (round 9, docs/dev/reports/ui.md "Text
// sizes"; test/round9Polish.test.js holds the floors).
//
//   node tools/text-sizes.mjs          prints the table (Markdown)
//
// role: 'key' and 'body' must be >= 1.2 deg, 'secondary' >= 1.0 deg;
// 'ambient' (the venue's boards, which repeat what the score caption and the
// menu say) >= 0.6 deg (test/venueUi.test.js).
import { CALLOUT, FINAL, TOUR_FINAL, COMPARE, HERO, CAP_RATIO } from '../src/ui/callout.js';
import { WARMUP } from '../src/ui/tutorial.js';
import { PANEL } from '../src/ui/tournamentCards.js';
import { MENU_PX, MENU_SIZE, MENU_FONTS, MIN_FONT } from '../src/ui/vrMenu.js';
import { COUNTER, COUNTER_GLYPH } from '../src/ui/drillCounter.js';
import { HAWK, HAWK_TEXT } from '../src/world/hawkEye.js';
import { BOARD_LAYOUT } from '../src/ui/scoreboard.js';
import { SPEED_LAYOUT, SPEED_BOARD_PX } from '../src/ui/speedBoard.js';
import { SCOREBOARD, SIDE_BOARD, SPEED_BOARD, READ_EYE } from '../src/world/layout.js';

export const FLOOR = Object.freeze({ key: 1.2, body: 1.2, secondary: 1.0, ambient: 0.6 });
const DEG = 180 / Math.PI;
export const angle = (capM, distM) => 2 * Math.atan(capM / 2 / distM) * DEG;

// the menu: 1.2 m ahead and 0.28 m below the eyes (vrMenu.js)
const MENU_D = Math.hypot(1.2, 0.28);
// the drill plate from the drill's spot (drillCounter.js)
const PLATE_D = COUNTER.position.distanceTo(COUNTER.lookAt);
const eyeTo = (p) => Math.hypot(p.x - READ_EYE.x, p.y - READ_EYE.y, p.z - READ_EYE.z);

// [panel, style, role, cap height (m), distance (m), note]
export function textStyles() {
  const rows = [];
  // a font of px on a canvas canvasW px wide shown widthM wide
  const canvas = (panel, canvasW, widthM, dist) => (style, px, role, note = '') =>
    rows.push({ panel, style, role, px, cap: (px * CAP_RATIO * widthM) / canvasW, dist, note });
  const quad = (panel, dist) => (style, capM, role, note = '') => rows.push({ panel, style, role, px: null, cap: capM, dist, note });

  // the lesson's panel (src/ui/tutorial.js)
  const L = canvas('Lesson panel', WARMUP.canvas.w, WARMUP.width, WARMUP.dist);
  const F = WARMUP.font;
  L('key line', F.key, 'key');
  L('ready step question', F.readyKey, 'key');
  L('step title', F.title, 'body');
  L('body', F.body, 'body');
  L('tip', F.tip, 'body');
  L('end card choices', F.choice, 'key');
  L('action (welcome)', F.action, 'body');
  L('kicker (LESSON · STEP 2 OF 5)', F.kicker, 'secondary');
  L('footer (Hold A / X: skip …)', F.footer, 'secondary');

  // captions and instructions (src/ui/callout.js)
  const C = canvas('Caption', CALLOUT.canvas.labelW, CALLOUT.labelW, CALLOUT.dist);
  C('call (OUT, 15–30 …)', CALLOUT.font.main, 'key');
  C('second line (score caption, who serves)', CALLOUT.font.sub, 'body');
  C('note title', CALLOUT.font.noteTitle, 'body');
  C('note', CALLOUT.font.note, 'body');
  const I = canvas('Instruction', CALLOUT.canvas.hintW, CALLOUT.hint.width, CALLOUT.hint.dist);
  I('key line', CALLOUT.font.key, 'key');
  I('lines under it', CALLOUT.font.body, 'body');

  // cards: the set break, practice / ball machine summaries (512 layout px)
  const K = canvas('Card (set break, practice)', CALLOUT.canvas.w, CALLOUT.cardW, CALLOUT.cardDist);
  K('title', CALLOUT.font.cardTitle, 'key');
  K('kicker over the title', CALLOUT.font.cardSub, 'secondary');
  K('rows (label and value)', CALLOUT.font.cardRow, 'body');
  K('footer (its actions)', CALLOUT.font.cardFooter, 'key');
  K('stats row value', COMPARE.value, 'body');
  K('stats row label', COMPARE.label, 'secondary');
  K('names over the stats', COMPARE.name, 'secondary');
  K('practice: big number', HERO.value, 'key');
  K('practice: its label', HERO.label, 'secondary');
  K('practice: tile value', HERO.tileValue, 'body');
  K('practice: tile label', HERO.tileLabel + 2, 'secondary');

  // the end screen (FINAL) and a tournament match's lines on it
  const E = canvas('End screen', FINAL.w, FINAL.width, FINAL.dist);
  const FF = FINAL.font;
  E('banner (YOU WIN)', FF.banner, 'key');
  E('names, games', Math.min(FF.name, FF.games), 'body');
  E('facts line, coach line', FF.facts, 'body');
  E('stats rows', Math.min(FF.label, FF.value), 'body');
  E('actions, key chips', Math.min(FF.key, FF.action), 'key');
  E('kicker, MATCH STATS', FF.kicker, 'secondary');
  E('names over the stats', FF.head, 'secondary');
  E('tiebreak points', FF.tiebreak, 'secondary');
  E('tournament lines', Math.min(TOUR_FINAL.kicker, TOUR_FINAL.facts, TOUR_FINAL.key, TOUR_FINAL.action), 'body');

  // the tournament's panels and the pre-match card (src/ui/tournamentCards.js)
  const T = canvas('Pre-match / draw / champion', PANEL.w, PANEL.width, PANEL.dist);
  T('title', PANEL.font.title, 'key');
  T('every other line', Math.min(...Object.values(PANEL.font), PANEL.minFont), 'body');

  // the pause menu, Your session and its Details (src/ui/vrMenu.js)
  const M = canvas('Menu (and Your session, Details)', MENU_PX, MENU_SIZE, MENU_D);
  M('page title', MENU_FONTS.title, 'key');
  M('rows, status, footer, text pages', MIN_FONT, 'body');

  // the Hawk-Eye panel (word atlas cells: the word's box is the cell)
  const hawkH = HAWK.panel.width * (HAWK.rt.h / HAWK.rt.w);
  const small = (CAP_RATIO * HAWK_TEXT.small.font) / HAWK_TEXT.small.cell;
  const big = (CAP_RATIO * HAWK_TEXT.big.font) / HAWK_TEXT.big.cell;
  const Hq = quad('Hawk-Eye panel', HAWK.panel.dist);
  Hq('verdict (OUT / IN)', HAWK_TEXT.verdict * hawkH * big, 'key');
  Hq('distance (7 MM)', HAWK_TEXT.digits * hawkH * big, 'secondary');
  Hq('CHALLENGE / REVIEW tag', HAWK_TEXT.tag * hawkH * small, 'secondary');
  Hq('CALLED OUT / IN', HAWK_TEXT.called * hawkH * small, 'secondary');
  Hq('OVERTURNED / CALL STANDS', HAWK_TEXT.umpire * hawkH * small, 'secondary');

  // the ball machine's plate (glyph quads; cap ~0.68 of a quad)
  const glyph = (CAP_RATIO * COUNTER_GLYPH.font) / COUNTER_GLYPH.cell;
  const P = quad('Ball machine plate', PLATE_D);
  P('numbers (7/20, ×3)', COUNTER.bigH * glyph, 'key');
  P('target (DEEP CROSS)', COUNTER.lineH * glyph, 'body');
  P('word (BALL / IN)', COUNTER.smallH * glyph, 'secondary');

  // the venue's boards, from the near baseline (ambient: the score caption
  // before each serve and the menu's status say the score at >= 1.2 deg)
  const B = BOARD_LAYOUT;
  const far = canvas('Far scoreboard (31 m)', B.canvas.w, SCOREBOARD.width, eyeTo(SCOREBOARD));
  far('names', B.font.name, 'ambient', 'the score caption says it at 1.56°');
  far('score digits', Math.min(B.font.games, B.font.points), 'ambient');
  const side = canvas('Side scoreboard (16 m)', B.canvas.w, SIDE_BOARD.width, eyeTo(SIDE_BOARD));
  side('names, strip', Math.min(B.font.name, B.font.strip), 'ambient');
  side('score digits', Math.min(B.font.games, B.font.points), 'ambient');
  const sp = canvas('Speed display (13 m)', SPEED_BOARD_PX.w, SPEED_BOARD.width, eyeTo(SPEED_BOARD));
  sp('word (KM/H, SPEED)', SPEED_LAYOUT.font, 'ambient');
  rows.push({ panel: 'Speed display (13 m)', style: 'digits (full height)', role: 'ambient', px: null, cap: (SPEED_LAYOUT.digit.h / SPEED_BOARD_PX.h) * SPEED_BOARD.height, dist: eyeTo(SPEED_BOARD), note: '' });

  for (const r of rows) {
    r.deg = angle(r.cap, r.dist);
    r.floor = FLOOR[r.role];
  }
  return rows;
}

export function markdownTable(rows = textStyles(), before = null) {
  const out = ['| Panel | Text | Role | px | Cap height (mm) | Distance (m) | Angle (°) |' + (before ? ' Round 8 (°) |' : ''), '| --- | --- | --- | ---: | ---: | ---: | ---: |' + (before ? ' ---: |' : '')];
  for (const r of rows) {
    const b = before ? before[`${r.panel} / ${r.style}`] : null;
    out.push(`| ${r.panel} | ${r.style} | ${r.role} | ${r.px ?? '–'} | ${(r.cap * 1000).toFixed(1)} | ${r.dist.toFixed(2)} | ${r.deg.toFixed(2)} |${before ? ` ${b === undefined || b === null ? '–' : b} |` : ''}`);
  }
  return out.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(markdownTable());

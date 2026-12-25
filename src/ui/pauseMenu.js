// The pause menu's pages on top of VRMenu. Round 8 (the menu's information
// architecture): at most MAX_ROWS (7) rows a page, so every label reads at
// >= 1.2 deg (src/ui/vrMenu.js MIN_FONT), and what a struggling first-timer
// needs (Play style, Auto-move, Match length, the lesson, the ball machine,
// the racket hand, seated play) is at most two pulls from the first page.
//
//   Paused              Resume · Play style › · Auto-move · Match › ·
//                       Settings › · Help › · Exit VR (the status: the
//                       score, "You 3–2 Pemberton / 30–15 · your serve",
//                       else the practice so far; a note for you, e.g. a
//                       missing controller, or "Something went wrong" first.
//                       Auto-move only where it works: Easy and Assisted)
//     during the lesson   Resume · Play style › · Auto-move · End lesson ·
//                       Settings › · Help › · Exit VR
//     at match point    Play again · Next opponent (one level up) · Play
//                       style › · Match › · Settings › · Help › · Exit VR (a
//                       tournament match: its own first rows, tournamentMenu.js)
//   Play style          Easy · start here · Assisted · Light · Simulation
//                       (each with what it is in one line, a tick on yours;
//                       a pull chooses that one) · Auto-move · Back
//   Match (page 'game') Tournament › · Mode · Opponent · Court · Match
//                       length · Restart match · Back (the status: the
//                       challenges left); the ball machine: Tournament › ·
//                       Mode · Pattern · Speed · Court · Restart practice ·
//                       Back; a tournament match: Tournament › · Mode ·
//                       Match length (this match) · Court (this match) ·
//                       Restart match · Back
//   Tournament          (round 7, the `tour` provider's rows) · Back
//   Trophies            each event's trophies and best round · Back
//   Settings            Controls › · Sound & display › · Racket setup › ·
//                       Graphics ("Auto · Balanced") · Challenges (On / On +
//                       replays / Off: the challenges and the replay of close
//                       calls nobody challenged, one row) · Back
//   Controls            Racket hand · Backhand · Seated mode (Off / On) ·
//                       Turn · Turn stick · Movement & comfort › · Back
//   Movement & comfort  Measure me… · Move toward · Move speed · Comfort
//                       vignette · (Assisted only: Recover to centre ·
//                       Auto side-step) · Back (· result line)
//   Measure me          the instruction · Cancel (the racket-hand trigger measures)
//   Sound & display     Volume · Sound mix › · Umpire voice · Split-step tick ·
//                       Hands (skin tone) · Time of day · Back
//   Sound mix           Ball & racket · Crowd · Umpire · Opponent breathing · Back
//   Racket setup        Align to my hand › · Grip roll · Racket tilt · Slide ·
//                       Swing power · Reset · Back (· result line)
//   Align to my hand    the instruction · Cancel (the racket-hand trigger captures)
//   Help                Lesson · Coach · Reset coach · (Simulation only:
//                       Toss assist) · Your session › · New player: reset
//                       everything · Back
//   Your session        the session in words: points won, serves in, the
//                       longest rally, the fastest serve, clean hits, the
//                       frame rate ("Smooth"), "Try: …" · Details › · Back.
//                       Built when the page opens, then at most every
//                       REPORT_EVERY s while it is open and only if a number
//                       changed (each rebuild repaints and uploads the menu's
//                       canvas): nothing at all while it is closed.
//   Details             the diagnostic rows (src/ui/sessionReport.js), as
//                       many pages as they need (More ›), the report code in
//                       the status: what support asks you to read out.
//
// B / Y on a page goes back; on the first page it resumes.
//
// Destructive rows (Restart, Exit VR, the racket Reset, Reset coach, New
// player) never act on one pull: the first turns the row into "Restart?
// Pull again to confirm" for CONFIRM_S seconds and the second pull within
// that time acts; anything else (another row, a page change, the timeout)
// cancels it. A choice that would restart or leave a match in progress asks
// the same way: Mode ("Again to leave match"), Match length and Opponent
// ("Again to restart"), with the value it would take, in danger red; the
// second pull applies that value. "In progress": a point has been played
// and the match is not over (matchInProgress()), or the tournament's own
// rule (the `tour` provider's confirm(id)).
//
// The controller only builds items and turns clicks into intents. main.js
// does the side effects: handle(id, dir) returns
//   {type:'setting', key, value}  -> apply, save, refresh the panel, then menu.refresh()
//                                    (restart: true when a confirmed choice restarts the match)
//   {type:'settings', values}     -> several settings at once (the Challenges row)
//   {type:'action', id}           -> 'resume' | 'restart' | 'exit' | 'resetRacket' | 'resetCoach' |
//                                    'warmup' | 'endWarmup' | 'playAgain' | 'newPlayer' |
//                                    'nextOpponent' (with value: the new difficulty)
//   {type:'tour', id, dir}        -> a tournament row ('tour:…', the `tour` provider's ids)
//   {type:'tourSetting', key, value} -> Match length / Court / Time for this tournament match only
//   {type:'confirm', id}          -> a destructive row is armed (nothing to do)
//   {type:'align'}                -> the align page is waiting for the racket trigger
//   {type:'measure'}              -> the measure page is waiting for the racket trigger
//   {type:'page'}                 -> navigation only (already done)
// tick(now) reverts an armed row when its time is up (call it each frame
// while the menu is open).
import { SETTING_OPTIONS, formatSetting, cycleSetting, stepSetting, ROW_SHOWN } from './settings.js';

export const AIM_REDUCED = 'Aim help: reduced';
export const PAGES = Object.freeze({
  main: 'Paused',
  style: 'Play style',
  game: 'Match',
  tour: 'Tournament',
  trophies: 'Trophies',
  settings: 'Settings',
  comfort: 'Controls',
  body: 'Movement & comfort',
  av: 'Sound & display',
  mix: 'Sound mix',
  racket: 'Racket setup',
  align: 'Align to my hand',
  measure: 'Measure me',
  help: 'Help',
  report: 'Your session',
  details: 'Details',
});
// where B / Y (and Back) goes from each page ('report' remembers where it was opened from)
export const PARENT = Object.freeze({ style: 'main', game: 'main', settings: 'main', help: 'main', tour: 'game', trophies: 'tour', comfort: 'settings', av: 'settings', racket: 'settings', body: 'comfort', mix: 'av', align: 'racket', measure: 'body', report: 'help', details: 'report' });
export const REPORT_EVERY = 0.5; // s between the open report page's refreshes (2 a second at most)
export const MAIN_TITLES = Object.freeze({ paused: 'Paused', warmup: 'Lesson', matchOver: 'Match over' });

export const ALIGN_TEXT = 'Hold the racket so the strings face the far wall, edge up — then pull the trigger';
export const MEASURE_TEXT = 'Stand tall and raise your racket arm straight up — then pull the trigger';
// (round 8: Easy's floating toss goes to a fixed height over your eyes; Assisted's and a seated player's lift use the reach)
export const MEASURE_HINT = 'It sets how high the Assisted toss goes, and how high a seated player is lifted.';

// The footers (one line each at the menu's MIN_FONT: short)
export const FOOTERS = Object.freeze({
  main: 'Trigger: choose  ·  B / Y: resume',
  over: 'Trigger: choose  ·  B / Y: close',
  page: 'Trigger: choose  ·  B / Y: back',
  racket: 'Watch the racket  ·  B / Y: back',
  align: 'Trigger: set  ·  B / Y: cancel',
  measure: 'Trigger: measure  ·  B / Y: cancel',
  details: 'Read out for support  ·  B / Y: back',
});

// The Play style page's rows: what each style is, in one line
export const STYLE_ROWS = Object.freeze([
  // (closing pass: each line says truly what the style helps with; docs/dev/reports/playability.md)
  Object.freeze({ value: 'easy', label: 'Easy · start here', desc: 'Swing near the ball and it goes in' }),
  Object.freeze({ value: 'full', label: 'Assisted', desc: 'You aim; a small zone helps you hit' }),
  Object.freeze({ value: 'light', label: 'Light', desc: 'A bigger ball and a little aim help' }),
  Object.freeze({ value: 'off', label: 'Simulation', desc: 'Real physics: beginners mostly miss' }),
]);

const STYLE_ICON = Object.freeze({ easy: 'sparkle', full: 'target', light: 'ball', off: 'racket' }); // (third audit: they were dots)

// a tournament match's Match page: its Match length and Court are this match's (your saved ones stay)
export const TOUR_MATCH_STATUS = 'Match length and court: this match only';
export const CONFIRM_S = 4;
// What the Help page says once Reset coach is confirmed (main.js; as Reset racket's note)
export const COACH_RESET_NOTE = 'Coach reset: it starts fresh';
export const NEW_PLAYER_NOTE = 'Reset: everything is new (your trophies stay)';
export const DESTRUCTIVE = Object.freeze({
  restart: 'Restart? Pull again to confirm',
  exit: 'Exit VR? Pull again to confirm',
  resetRacket: 'Reset? Pull again to confirm',
  resetCoach: 'Reset coach? Pull again to confirm',
  newPlayer: 'Again to reset · trophies stay',
  'tour:leave': 'Leave? Pull again to confirm',
  'tour:restart': 'Restart? Pull again to confirm',
});
// a choice that restarts or leaves the match in progress (the tournament's say the same: tournamentMenu.js)
export const ASKS = Object.freeze({ matchLength: 'Again to restart', difficulty: 'Again to restart', mode: 'Again to leave match' });

export const VR_STEPS = Object.freeze({ gripRollDeg: 5, gripPitchDeg: 5, gripOffsetMm: 10, swingScale: 0.05, moveSpeed: 0.05, volume: 0.1, sfxVolume: 0.1, crowdVolume: 0.1, voiceVolume: 0.1 });

// (a key the settings table doesn't have is left out)
const PAGE_KEYS = Object.freeze({
  game: ['tour', 'mode', 'difficulty', 'surface', 'matchLength'],
  // a tournament match (round 7): its opponent is the draw's; length and court are this match's
  tourMatch: ['tour', 'mode', 'matchLength', 'surface'],
  // the ball-machine drill (round 6): its pattern and speed in the opponent's and the match's place
  drill: ['tour', 'mode', 'drillPattern', 'drillSpeed', 'surface'],
  comfort: ['hand', 'backhand', 'stance', 'turn', 'turnStick'],
  body: ['moveDir', 'moveSpeed', 'vignette', 'recover', 'sidestep'],
  av: ['volume', 'voice', 'splitCue', 'handTone', 'time'],
  mix: ['sfxVolume', 'crowdVolume', 'voiceVolume', 'effort'],
  racket: ['gripRollDeg', 'gripPitchDeg', 'gripOffsetMm', 'swingScale'],
});
// rows that only do something on one Play style (shown only there); (closing fixes) Recover and
// Side-step only on Assisted with Auto-move off (settings.js ROW_SHOWN: under Auto-move they do nothing)
const ONLY_ON = Object.freeze({ recover: 'full', sidestep: 'full', tossAssist: 'off', serveHelp: 'off' });
const LABELS = Object.freeze({ gripOffsetMm: 'Slide', turn: 'Turn', recover: 'Recover to centre', sidestep: 'Auto side-step', stance: 'Seated mode', surface: 'Court', autoMove: 'Auto-move', challenges: 'Challenges' });

// The Measure me row's value: what is stored ("Eyes 168 · reach 52 cm")
const measured = (s) => (s.eyeHeight > 0 && s.reach > 0 ? `Eyes ${Math.round(s.eyeHeight * 100)} · reach ${Math.round(s.reach * 100)} cm` : 'Not measured');

// "Turn" combines turnMode and snapDeg into one choice
const TURNS = [
  { value: 'smooth', label: 'Smooth', turnMode: 'smooth', snapDeg: null },
  { value: 'snap45', label: 'Snap 45°', turnMode: 'snap', snapDeg: 45 },
  { value: 'snap30', label: 'Snap 30°', turnMode: 'snap', snapDeg: 30 },
];
export const turnValue = (s) => (s.turnMode === 'smooth' ? 'smooth' : s.snapDeg === 30 ? 'snap30' : 'snap45');

// Auto-move as one row (round 8). The stored values stay humanShell.js's
// ('auto' | 'autoBlink' and 'on' | 'onBlink': since the closing pass all on
// Easy AND Assisted, Assisted keeping Auto-move at your setting; 'off'); the
// row: On (glide + blink) · On (glide) · On (moves you less) · On (blink only) · Off, the same on both Play styles
// (a choice keeps the stored family). Off everywhere: 'off'.
// 'blinkOnly': never carried, for whoever glides trouble (every move a blink; none when it is too late for one)
// 'less': as 'blink', but a ball two steps away moves you nowhere and a move ends a step short (humanShell.js AUTO_MOVE_HYBRID.less)
export const AUTO_MOVE_STEPS = Object.freeze(['blink', 'glide', 'less', 'blinkOnly', 'off']);
// (closing pass: 'blink' is the hybrid: a slow glide for a short move, a blink for a long one)
export const AUTO_MOVE_WORDS = Object.freeze({ blink: 'On (glide + blink)', less: 'On (moves you less)', glide: 'On (glide)', blinkOnly: 'On (blink only)', off: 'Off' });
export function autoMoveState(s) {
  const v = s.autoMove;
  const blink = v === 'autoBlink' || v === 'onBlink';
  if (v === 'off' || v === 'blinkOnly' || v === 'less') return v;
  return blink ? 'blink' : 'glide'; // (closing pass: on Assisted too, at your setting)
}
// (closing fixes: the legacy 'on' / 'onBlink' load as 'auto' / 'autoBlink', settings.js aliases: one family)
export function autoMoveValue(s, step) {
  if (step === 'off' || step === 'blinkOnly' || step === 'less') return step;
  return step === 'blink' ? 'autoBlink' : 'auto';
}
export const autoMoveApplies = (s) => s.assist === 'easy' || s.assist === 'full';

// The Challenges row: the challenges and the replay of close calls nobody
// challenged (which needs the challenges on: src/game/review.js), as one choice.
export const CHALLENGE_STEPS = Object.freeze(['on', 'replays', 'off']);
export const CHALLENGE_WORDS = Object.freeze({ on: 'On', replays: 'On + replays', off: 'Off' });
export const challengeState = (s) => (!s.challenges ? 'off' : s.autoReplay ? 'replays' : 'on');
export const challengeValues = (step) => ({ challenges: step !== 'off', autoReplay: step === 'replays' });

const stepOf = (list, cur, dir) => list[(Math.max(0, list.indexOf(cur)) + (dir < 0 ? list.length - 1 : 1)) % list.length];

export class PauseMenu {
  // menu: VRMenu. opts: {settings (live object), exitLabel, restartLabel(),
  //   sessionLine() (the practice so far), scoreLine() (the match's score,
  //   two lines: src/ui/scoreCall.js scoreStatus), autoTier() (the label of
  //   the tier 'auto' graphics is on)}
  // more opts: warmupActive() (the lesson is running), matchOver() (the
  //   match is over: the first page offers the next one), nextOpponent()
  //   ({value, label} one level up, or null), matchInProgress() (a point of
  //   an ordinary match has been played: its Mode, Match length and Opponent
  //   ask first)
  // more: report() ({rows, tryLine, status, summary, headline, code, gfx}:
  //   the session report, built on demand), errorLine() (the first page's
  //   status after an error, '' for none)
  // tour (round 7): the tournament's provider (main.js; null: no Tournament row):
  //   row() -> the Match page's Tournament row's value; inMatch() -> a
  //   tournament match is on; value(key) -> this match's Match length /
  //   Court; page(name) -> {items, title, footer, status} for 'tour' /
  //   'trophies'; overItems() -> the first page's rows at a tournament match point;
  //   overMatch() -> those rows apply (else inMatch()); confirm(id) -> a
  //   label when a change of that row would restart or leave the match in
  //   play ('' when it needs no confirm)
  constructor(menu, { settings, exitLabel = 'Exit VR', restartLabel = () => 'Restart match', sessionLine = () => '', scoreLine = () => '', aimLine = () => '', challengeLine = () => '', autoTier = () => '', warmupActive = () => false, matchOver = () => false, matchInProgress = () => false, nextOpponent = () => null, report = null, errorLine = () => '', tour = null, now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000 } = {}) {
    this.menu = menu;
    this.tour = tour;
    this.report = report;
    this.errorLine = errorLine;
    this._reportKey = ''; // what the report page shows (a rebuild only when it changes)
    this._reportAt = 0;
    this._reportFrom = 'help';
    this._detailsAt = 0; // the Details page shown (0, 1, ...)
    this.reportBuilds = 0;
    this.warmupActive = warmupActive;
    this.matchOver = matchOver;
    this.matchInProgress = matchInProgress;
    this.nextOpponent = nextOpponent;
    this.now = now;
    this.armed = null; // the destructive row waiting for its second pull
    this.armedUntil = 0;
    this.armedDir = 1; // (a choice that asks first: the direction its second pull applies)
    this._armedAsk = null; // ... and its row while armed: {label, value}
    this.autoTier = autoTier;
    this.settings = settings;
    this.exitLabel = exitLabel;
    this.restartLabel = restartLabel;
    this.sessionLine = sessionLine;
    this.scoreLine = scoreLine;
    this.aimLine = aimLine; // (round 9 final) "Aim help: reduced" while the coach's edge is on, '' else
    this.challengeLine = challengeLine; // the Match page's status: challenges left ("Challenges left", under it "You 3 · Moretti 2")
    this.page = 'main';
    this.note = ''; // a result line on the racket page ("Aligned: roll +10°, tilt −20°")
    this.noteTone = 'good';
  }

  get isOpen() {
    return this.menu.isOpen;
  }

  open(headPose) {
    this.page = 'main';
    this.note = '';
    this.armed = null;
    this._build();
    this.menu.open(headPose);
  }

  close() {
    this.menu.close();
  }

  go(page) {
    if (page === 'report' && this.page !== 'report' && this.page !== 'details') this._reportFrom = this.page === 'main' ? 'main' : 'help';
    if (page === 'details' && this.page !== 'details') this._detailsAt = 0;
    this.page = page;
    this.armed = null;
    if (page !== 'racket' && page !== 'body' && page !== 'help') this.note = '';
    this._reportKey = '';
    this._build();
  }

  // B / Y: back one page; on the first page, close. Returns true if it closed.
  back() {
    if (this.page === 'main') {
      this.close();
      return true;
    }
    if (this.page === 'details' && this._detailsAt > 0) {
      this._detailsAt--;
      this.armed = null;
      this._reportKey = '';
      this._build();
      return false;
    }
    this.go(this.page === 'report' ? this._reportFrom : PARENT[this.page] || 'main');
    return false;
  }

  // Rebuild the current page (values changed).
  refresh() {
    this._build();
  }

  setNote(text, tone = 'good') {
    this.note = text || '';
    this.noteTone = tone;
    this._build();
  }

  // Revert an armed destructive row once its time is up; refresh the open
  // report pages (at most every REPORT_EVERY s, only if they changed).
  tick(now = this.now()) {
    if (this.armed && now >= this.armedUntil) {
      this.armed = null;
      this._armedAsk = null;
      this._build();
    }
    if ((this.page === 'report' || this.page === 'details') && this.menu.isOpen && now - this._reportAt >= REPORT_EVERY) this._build();
  }

  // The label a change of row `id` asks with first ('' : none).
  _ask(id) {
    const t = this.tour && this.tour.confirm ? this.tour.confirm(id) : '';
    if (t) return t;
    if (id in ASKS && !this._tourMatch() && this.matchInProgress()) return ASKS[id];
    return '';
  }

  // A click on item `id` (dir from VRMenu.clickDir). See the header.
  handle(id, dir = 1) {
    // a change that would restart or leave the match in progress: asks first
    const ask = this._ask(id);
    let confirmed = false;
    if (ask) {
      const t = this.now();
      if (this.armed === id && t < this.armedUntil) {
        dir = this.armedDir;
        this.armed = null;
        this._armedAsk = null;
        confirmed = true;
      } else {
        this.armed = id;
        this.armedDir = dir;
        this.armedUntil = t + CONFIRM_S;
        this._armedAsk = { label: ask, value: this._preview(id, dir) };
        this._build();
        return { type: 'confirm', id };
      }
    }
    if (id in DESTRUCTIVE) {
      const t = this.now();
      if (this.armed === id && t < this.armedUntil) {
        this.armed = null;
        this._build();
        return { type: 'action', id };
      }
      this.armed = id;
      this.armedUntil = t + CONFIRM_S;
      this._armedAsk = null;
      this._build();
      return { type: 'confirm', id };
    }
    if (this.armed) {
      this.armed = null;
      this._armedAsk = null;
      this._build();
    }
    if (id === 'back') {
      this.back();
      return { type: 'page' };
    }
    if (id === 'details:more') {
      this._detailsAt++;
      this._reportKey = '';
      this._build();
      return { type: 'page' };
    }
    if (id.startsWith('page:')) {
      this.go(id.slice(5));
      return { type: 'page' };
    }
    if (id === 'align') {
      this.go('align');
      return { type: 'align' };
    }
    if (id === 'alignCancel') {
      this.go('racket');
      return { type: 'page' };
    }
    if (id === 'measure') {
      this.go('measure');
      return { type: 'measure' };
    }
    if (id === 'measureCancel') {
      this.go('body');
      return { type: 'page' };
    }
    if (id.startsWith('style:')) return { type: 'setting', key: 'assist', value: id.slice(6) };
    if (id.startsWith('tour:')) return { type: 'tour', id, dir };
    // a tournament match's length, court and light are its own (the saved settings stay yours)
    if ((id === 'matchLength' || id === 'surface' || id === 'time') && this._tourMatch()) return { type: 'tourSetting', key: id, value: cycleSetting(id, this.tour.value(id), dir) };
    if (id === 'nextOpponent') {
      const n = this.nextOpponent();
      return n ? { type: 'action', id, value: n.value } : { type: 'page' };
    }
    if (id === 'turn') {
      const i = Math.max(0, TURNS.findIndex((t) => t.value === turnValue(this.settings)));
      const t = TURNS[(i + (dir < 0 ? TURNS.length - 1 : 1)) % TURNS.length];
      return { type: 'turn', turnMode: t.turnMode, snapDeg: t.snapDeg };
    }
    if (id === 'autoMove') return { type: 'setting', key: 'autoMove', value: autoMoveValue(this.settings, stepOf(AUTO_MOVE_STEPS, autoMoveState(this.settings), dir)) };
    if (id === 'challenges') return { type: 'settings', values: challengeValues(stepOf(CHALLENGE_STEPS, challengeState(this.settings), dir)) };
    if (id in SETTING_OPTIONS) {
      const spec = SETTING_OPTIONS[id];
      const v = this.settings[id];
      const value = spec.type === 'range' ? stepSetting(id, v, dir, VR_STEPS[id]) : cycleSetting(id, v, dir);
      // (a confirmed Opponent change starts the match again: its "Again to restart" said so)
      return confirmed && id === 'difficulty' ? { type: 'setting', key: id, value, restart: true } : { type: 'setting', key: id, value };
    }
    return { type: 'action', id };
  }

  _build() {
    const s = this.settings;
    const m = this.menu;
    const items = [];
    const back = { id: 'back', label: 'Back' };
    if (this.page === 'main') {
      const warm = this.warmupActive();
      const over = !warm && this.matchOver();
      if (over && this._tourOver() && this.tour.overItems) {
        for (const it of this.tour.overItems()) items.push(it.id in DESTRUCTIVE ? { ...it, ...this._destructive(it.id, it.label) } : it);
      } else if (over) {
        items.push({ id: 'playAgain', label: 'Play again', tone: 'primary' });
        const next = this.nextOpponent();
        if (next) items.push({ id: 'nextOpponent', label: 'Next opponent', value: next.label });
      } else items.push({ id: 'resume', label: 'Resume', tone: 'primary' });
      items.push(this._styleRow());
      // Auto-move where it works (Easy, Assisted); at match point it is one pull away (Play style ›)
      if (!over && autoMoveApplies(s)) items.push(this._item('autoMove'));
      // the lesson: End lesson in the Match page's place (a new mode ends the lesson anyway)
      if (warm) items.push({ id: 'endWarmup', label: 'End lesson' });
      else items.push({ id: 'page:game', label: 'Match', nav: true });
      items.push({ id: 'page:settings', label: 'Settings', nav: true, icon: 'gauge' });
      items.push({ id: 'page:help', label: 'Help', nav: true });
      items.push(this._destructive('exit', this.exitLabel));
      // the status: a note for you (a controller gone), else an error, else the score or the practice so far
      let status = this.note || this.errorLine() || (warm ? '' : this.scoreLine() || this.sessionLine());
      // (round 9 final) the coach's edge on: said on the status's first line (honest: Easy helps your aim less now)
      const aim = !this.note && !warm ? this.aimLine() : '';
      if (aim) status = status ? status.replace(/^[^\n]*/, (l) => `${l} · ${aim}`) : aim;
      m.setTitle(warm ? MAIN_TITLES.warmup : over ? MAIN_TITLES.matchOver : MAIN_TITLES.paused, over ? FOOTERS.over : FOOTERS.main, status);
    } else if (this.page === 'style') {
      for (const r of STYLE_ROWS) {
        const on = s.assist === r.value;
        items.push({ id: `style:${r.value}`, label: r.label, desc: r.desc, icon: on ? 'check' : STYLE_ICON[r.value] || 'dot', tone: on ? 'primary' : undefined, current: on });
      }
      if (autoMoveApplies(s)) items.push(this._item('autoMove'));
      if ('serveHelp' in SETTING_OPTIONS && s.assist === ONLY_ON.serveHelp) items.push(this._item('serveHelp')); // (audit pass)
      items.push(back);
      m.setTitle(PAGES.style, FOOTERS.page, '');
    } else if (this.page === 'settings') {
      items.push({ id: 'page:comfort', label: 'Controls', nav: true });
      items.push({ id: 'page:av', label: 'Sound & display', nav: true });
      items.push({ id: 'page:racket', label: 'Racket setup', nav: true });
      items.push(this._item('graphics'));
      items.push(this._item('challenges'));
      items.push(back);
      m.setTitle(PAGES.settings, FOOTERS.page, '');
    } else if (this.page === 'help') {
      items.push({ id: 'warmup', label: 'Lesson', value: '1 min' });
      // the coach (round 6, src/game/coach.js): on / off, and forget what it learned
      if ('coach' in SETTING_OPTIONS) {
        items.push(this._item('coach'));
        items.push(this._destructive('resetCoach', 'Reset coach'));
      }
      // Toss assist is Simulation's toss (the other styles set the toss themselves)
      if ('tossAssist' in SETTING_OPTIONS && s.assist === ONLY_ON.tossAssist) items.push(this._item('tossAssist'));
      if (this.report) items.push({ id: 'page:report', label: 'Your session', nav: true });
      items.push({ ...this._destructive('newPlayer', 'New player: reset everything'), icon: 'person' });
      items.push(back);
      if (this.note) items.push({ id: 'note', kind: 'text', label: this.note, tone: this.noteTone }); // ("Coach reset: it starts fresh")
      m.setTitle(PAGES.help, FOOTERS.page, '');
    } else if ((this.page === 'tour' || this.page === 'trophies') && this.tour) {
      const P = this.tour.page(this.page);
      for (const it of P.items) items.push(it.id in DESTRUCTIVE ? { ...it, ...this._destructive(it.id, it.label) } : it); // (keeps its icon)
      items.push(back);
      if (this.note) items.push({ id: 'note', kind: 'text', label: this.note, tone: this.noteTone });
      m.setTitle(P.title || PAGES[this.page], P.footer || FOOTERS.page, P.status || '');
    } else if (this.page === 'report' || this.page === 'details') {
      this._reportAt = this.now();
      const r = this.report ? this.report() : null;
      const details = this.page === 'details';
      const key = r ? `${details ? `d${this._detailsAt}` : 's'}|${r.status}|${r.tryLine}|${r.rows.join('|')}|${(r.summary || []).map((x) => x.join(':')).join('|')}|${r.gfx || ''}` : '';
      if (key === this._reportKey) return; // nothing changed: no repaint, no upload
      this._reportKey = key;
      this.reportBuilds++;
      if (details) {
        // the diagnostic rows, as many pages as they need (the code in the status)
        const rows = r ? r.rows.concat(r.gfx ? [r.gfx] : []) : [];
        const pages = detailPages(rows, (t) => this._lines(t));
        const k = Math.min(this._detailsAt, pages.length - 1);
        this._detailsAt = Math.max(0, k);
        const part = pages[this._detailsAt] || [];
        for (let i = 0; i < part.length; i++) items.push({ id: `report${i}`, kind: 'text', label: part[i], dense: true });
        if (this._detailsAt < pages.length - 1) items.push({ id: 'details:more', label: 'More', value: `${this._detailsAt + 2} of ${pages.length}`, nav: true, icon: 'list' });
        items.push(back);
        m.setTitle(pages.length > 1 ? `${PAGES.details} ${this._detailsAt + 1}/${pages.length}` : PAGES.details, FOOTERS.details, r ? `Code ${r.code}` : '');
      } else {
        // the session in words (dense: the same type, closer together)
        const sum = r && r.summary ? r.summary : [];
        for (let i = 0; i < sum.length; i++) items.push({ id: `stat${i}`, kind: 'stat', label: sum[i][0], value: sum[i][1], tone: sum[i][2], dense: true });
        if (r) items.push({ id: 'reportTry', kind: 'text', label: r.tryLine, tone: 'good', dense: true });
        if (r) items.push({ id: 'page:details', label: 'Details', nav: true, icon: 'list' });
        items.push(back);
        m.setTitle(PAGES.report, FOOTERS.page, r ? r.headline || '' : '');
      }
    } else if (this.page === 'align') {
      items.push({ id: 'alignText', kind: 'text', label: ALIGN_TEXT });
      items.push({ id: 'alignHint', kind: 'text', label: 'Like holding it up to wave at your opponent: palm toward the net, tip to the sky.' });
      items.push({ id: 'alignCancel', label: 'Cancel' });
      m.setTitle(PAGES.align, FOOTERS.align, '');
    } else if (this.page === 'measure') {
      items.push({ id: 'measureText', kind: 'text', label: MEASURE_TEXT });
      items.push({ id: 'measureHint', kind: 'text', label: MEASURE_HINT });
      items.push({ id: 'measureCancel', label: 'Cancel' });
      m.setTitle(PAGES.measure, FOOTERS.measure, '');
    } else {
      if (this.page === 'racket') items.push({ id: 'align', label: 'Align to my hand', nav: true });
      if (this.page === 'body') items.push({ id: 'measure', label: 'Measure me', value: measured(s) });
      const keys = this.page === 'game' && s.mode === 'drill' ? PAGE_KEYS.drill : this.page === 'game' && this._tourMatch() ? PAGE_KEYS.tourMatch : PAGE_KEYS[this.page] || [];
      for (const k of keys) {
        if (k === 'tour') {
          if (this.tour) items.push({ id: 'page:tour', label: 'Tournament', value: this.tour.row(), icon: 'trophy' }); // (a page link that shows its value: no chevron)
          continue;
        }
        if (k in ONLY_ON && s.assist !== ONLY_ON[k]) continue;
        if (k in ROW_SHOWN && !ROW_SHOWN[k](s)) continue;
        if (k === 'turn' || k in SETTING_OPTIONS) items.push(this._item(k));
        if (this.page === 'av' && k === 'volume') items.push({ id: 'page:mix', label: 'Sound mix', nav: true });
      }
      if (this.page === 'comfort') items.push({ id: 'page:body', label: 'Movement & comfort', nav: true });
      if (this.page === 'game' && !this.warmupActive()) items.push(this._destructive('restart', this.restartLabel()));
      if (this.page === 'racket') items.push(this._destructive('resetRacket', 'Reset'));
      if ((this.page === 'racket' || this.page === 'body') && this.note) items.push({ id: 'note', kind: 'text', label: this.note, tone: this.noteTone });
      items.push(back);
      const status = this.page === 'game' ? (this._tourMatch() ? TOUR_MATCH_STATUS : this.challengeLine()) : '';
      m.setTitle(PAGES[this.page] || '', this.page === 'racket' ? FOOTERS.racket : FOOTERS.page, status);
    }
    // a choice waiting for its confirm: the question, and the value it would take
    const A = this._armedAsk;
    m.setItems(A && this.armed ? items.map((it) => (it.id === this.armed ? { ...it, label: A.label, value: A.value, tone: 'danger', armed: true } : it)) : items);
  }

  // Lines a text row takes on the menu (the menu's own wrap; an estimate without one).
  _lines(text) {
    if (this.menu && typeof this.menu.lineCount === 'function') return this.menu.lineCount(text);
    return Math.max(1, Math.ceil(String(text).length / 36));
  }

  // The value a choice row would take with one step `dir` (its confirm row shows it).
  _preview(id, dir) {
    const key = id.startsWith('tour:') ? id.slice(5) : id;
    if (!(key in SETTING_OPTIONS)) return '';
    const from = (key === 'matchLength' || key === 'surface' || key === 'time') && this.tour && (id.startsWith('tour:') || this._tourMatch()) ? this.tour.value(key) : this.settings[key];
    return formatSetting(key, cycleSetting(key, from, dir));
  }

  // A destructive row: its label, or the confirm prompt while armed.
  _destructive(id, label) {
    const armed = this.armed === id;
    return { id, label: armed ? DESTRUCTIVE[id] : label, tone: armed || id === 'exit' ? 'danger' : undefined, armed };
  }

  _tourMatch() {
    return !!(this.tour && this.tour.inMatch());
  }

  _tourOver() {
    return !!(this.tour && (this.tour.overMatch ? this.tour.overMatch() : this.tour.inMatch()));
  }

  // The first page's Play style row: a page link with the style you are on
  _styleRow() {
    const c = SETTING_OPTIONS.assist.choices.find((x) => x.value === this.settings.assist);
    return { id: 'page:style', label: 'Play style', value: c ? c.label : '', nav: true, icon: 'sparkle' };
  }

  _item(key) {
    if (((key === 'matchLength' || key === 'surface') && this.page === 'game') || (key === 'time' && this.page === 'av')) {
      if (this._tourMatch()) {
        // this match's own (the tournament's, or what you chose for it); the light: the one in use
        // (the Match page's status says these two are this match's: "Match length (this match)" would not fit beside its value)
        const label = key === 'surface' ? 'Court' : key === 'time' ? 'Time (this match)' : 'Match length';
        return { id: key, kind: 'choice', label, value: formatSetting(key, this.tour.value(key)) };
      }
    }
    if (key === 'turn') {
      const t = TURNS.find((x) => x.value === turnValue(this.settings));
      return { id: 'turn', kind: 'choice', label: LABELS.turn, value: t ? t.label : '' };
    }
    if (key === 'autoMove') return { id: 'autoMove', kind: 'choice', label: LABELS.autoMove, value: AUTO_MOVE_WORDS[autoMoveState(this.settings)], icon: 'compass' };
    if (key === 'challenges') return { id: 'challenges', kind: 'choice', label: LABELS.challenges, value: CHALLENGE_WORDS[challengeState(this.settings)], icon: 'court' };
    const spec = SETTING_OPTIONS[key];
    let value = formatSetting(key, this.settings[key]);
    if (key === 'graphics' && this.settings.graphics === 'auto') {
      const tier = this.autoTier();
      if (tier) value = `Auto · ${tier}`;
    }
    if (key === 'stance') value = this.settings.stance === 'seated' ? 'On' : 'Off';
    return {
      id: key,
      kind: spec.type === 'range' ? 'stepper' : 'choice',
      label: LABELS[key] || spec.label,
      value,
    };
  }
}

// The Details rows split into pages: each page's rows fit the panel above its
// two buttons (More, Back) at the menu's type (lines(text): the lines a row takes).
export const DETAIL_LINES = 9;
export function detailPages(rows, lines = (t) => Math.max(1, Math.ceil(String(t).length / 36))) {
  const pages = [];
  let cur = [];
  let n = 0;
  for (const r of rows) {
    const k = lines(r);
    if (cur.length && n + k > DETAIL_LINES) {
      pages.push(cur);
      cur = [];
      n = 0;
    }
    cur.push(r);
    n += k;
  }
  if (cur.length || !pages.length) pages.push(cur);
  return pages;
}

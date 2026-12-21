// The pause menu's pages on top of VRMenu:
//
//   Paused              Resume · Play style · Match… · Controls & comfort… ·
//                       Sound & display… · Racket setup… · Help & report… ·
//                       Exit VR (Play style: Easy / Assisted / Light /
//                       Simulation, its value with a few words on what it is
//                       ("Easy · start here"), the first thing to change if
//                       hitting feels hard or too easy; the session so far is
//                       the title block's status; a note, e.g. a missing
//                       controller, or the last error, takes its place)
//     during the warm-up  … · End warm-up · Exit VR
//     at match point    Play again · Next opponent (one level up) · Play
//                       style · Session report… · Controls… · Sound… ·
//                       Racket setup… · Exit VR (nothing destructive left
//                       to confirm)
//   Help & report       Warm-up lesson · Coach (on / off) · Reset coach ·
//                       Toss assist · Session report… · Back (Reset coach
//                       asks to confirm; Toss assist is the Simulation toss:
//                       Easy, Assisted and Light set the toss themselves, and
//                       the row says so; round 7 moved it here from the
//                       Match page, which has the Tournament row now)
//   Session report      ~8 rows of what happened this session (src/ui/
//                       sessionReport.js, from src/game/diag.js), "Try: …",
//                       Back; the report code in the title block. Built when
//                       the page opens, then at most every REPORT_EVERY s
//                       while it is open and only if a number changed (each
//                       rebuild repaints and uploads the menu's canvas):
//                       nothing at all while it is closed.
//   Match (page 'game') Tournament… · Mode · Opponent · Surface · Match
//                       length · Challenges · Restart match · Back (the
//                       status line has the challenges left in a match);
//                       with the ball-machine drill: Tournament… · Mode ·
//                       Pattern · Speed · Surface · Restart practice · Back;
//                       in a tournament match: Tournament… · Mode · Match
//                       length · Surface (this match's, not your saved ones)
//                       · Challenges · Restart match · Back
//   Tournament          (round 7, src/game/tournament.js; the rows come from
//                       the `tour` provider main.js passes) with none on:
//                       the four events · Trophies… · Back; with one on:
//                       Continue / Replay · View the draw · Match length ·
//                       Surface · Leave tournament · Back
//   Trophies            each event's trophies and best round · Back
//   Controls & comfort  Racket hand · Backhand (one / two-handed) · Turn ·
//                       Move toward · Move speed · Comfort vignette · Body &
//                       movement… · Back
//   Body & movement     Measure me… · Play (standing / seated) · Auto-move
//                       (Easy only / Easy & Assisted / Off) · Recover to
//                       centre · Auto side-step · Split-step tick · Back
//                       (· result line)
//   Measure me          the instruction · Cancel (the racket-hand trigger measures)
//   Sound & display     Volume · Sound mix… · Umpire voice · Hands (skin
//                       tone) · Graphics · Time of day (Day / Golden hour /
//                       Night) · Replay close calls · Back (Graphics shows the tier Auto
//                       is on: "Auto · Balanced")
//   Sound mix           Ball & racket · Crowd · Umpire (levels) · Opponent
//                       breathing · Back (to Sound & display)
//   Racket setup        Align to my hand… · Grip roll · Racket tilt · Slide ·
//                       Swing power · Reset · Back (· result line)
//   Align to my hand    the instruction · Cancel (the racket-hand trigger captures)
//
// Twelve settings on one 0.9 m panel would shrink the labels below what reads
// comfortably at Quest resolution, so they are split into pages of <= 8
// rows. B / Y on a page goes back; on the first page it resumes.
//
// Destructive rows (Restart, Exit VR, the racket Reset) never act on one
// pull: the first turns the row into "Restart? Press again to confirm" for
// CONFIRM_S seconds and the second pull within that time acts; anything
// else (another row, a page change, the timeout) cancels it. A choice that
// would restart or leave the tournament match in play (its Length, the
// Mode; round 7 review: the `tour` provider's confirm(id) says which) asks
// the same way: "Again to restart" (or "Again to leave match") in danger
// red, with the value it would take; the second pull applies that value. Restart is on
// the Match page, at its bottom above Back, so no pull on the first page can
// restart a match; Exit sits at the bottom of the first page, away from Resume.
//
// The controller only builds items and turns clicks into intents. main.js
// does the side effects: handle(id, dir) returns
//   {type:'setting', key, value}  -> apply, save, refresh the panel, then menu.refresh()
//   {type:'action', id}           -> 'resume' | 'restart' | 'exit' | 'resetRacket' | 'resetCoach' |
//                                    'warmup' | 'endWarmup' | 'playAgain' |
//                                    'nextOpponent' (with value: the new difficulty)
//   {type:'tour', id, dir}        -> a tournament row ('tour:…', the `tour` provider's ids)
//   {type:'tourSetting', key, value} -> Match length / Surface for this tournament match only
//   {type:'confirm', id}          -> a destructive row is armed (nothing to do)
//   {type:'align'}                -> the align page is waiting for the racket trigger
//   {type:'measure'}              -> the measure page is waiting for the racket trigger
//   {type:'page'}                 -> navigation only (already done)
// tick(now) reverts an armed row when its time is up (call it each frame
// while the menu is open).
import { SETTING_OPTIONS, formatSetting, cycleSetting, stepSetting } from './settings.js';

export const PAGES = Object.freeze({ main: 'Paused', game: 'Match', tour: 'Tournament', trophies: 'Trophies', comfort: 'Controls & comfort', body: 'Body & movement', av: 'Sound & display', mix: 'Sound mix', racket: 'Racket setup', align: 'Align to my hand', measure: 'Measure me', help: 'Help & report', report: 'Session report' });
export const REPORT_EVERY = 0.5; // s between the open report page's refreshes (2 a second at most)
export const MAIN_TITLES = Object.freeze({ paused: 'Paused', warmup: 'Warm-up', matchOver: 'Match over' });

export const ALIGN_TEXT = 'Hold the racket so the strings face the far wall, edge up — then pull the trigger';
export const MEASURE_TEXT = 'Stand tall and raise your racket arm straight up — then pull the trigger';

// The VR menu's step for each range setting (the landing panel keeps the
// finer step of SETTING_OPTIONS).
export const CONFIRM_S = 4;
// What the Help page says once Reset coach is confirmed (main.js; as Reset racket's note)
export const COACH_RESET_NOTE = 'Coach reset: it starts fresh';
export const DESTRUCTIVE = Object.freeze({ restart: 'Restart? Press again to confirm', exit: 'Exit VR? Press again to confirm', resetRacket: 'Reset? Press again to confirm', resetCoach: 'Reset coach? Press again to confirm', 'tour:leave': 'Leave? Press again to confirm', 'tour:restart': 'Restart? Press again to confirm' });

export const VR_STEPS = Object.freeze({ gripRollDeg: 5, gripPitchDeg: 5, gripOffsetMm: 10, swingScale: 0.05, moveSpeed: 0.05, volume: 0.1, sfxVolume: 0.1, crowdVolume: 0.1, voiceVolume: 0.1 });

// (a key the settings table doesn't have is left out)
const PAGE_KEYS = Object.freeze({
  game: ['tour', 'mode', 'difficulty', 'surface', 'matchLength', 'challenges'],
  // a tournament match (round 7): its opponent is the draw's; length and surface are this match's
  tourMatch: ['tour', 'mode', 'matchLength', 'surface', 'challenges'],
  // the ball-machine drill (round 6): its pattern and speed in the opponent's and the match's place
  drill: ['tour', 'mode', 'drillPattern', 'drillSpeed', 'surface'],
  comfort: ['hand', 'backhand', 'turn', 'moveDir', 'moveSpeed', 'vignette'],
  body: ['stance', 'autoMove', 'recover', 'sidestep', 'splitCue'],
  av: ['volume', 'voice', 'handTone', 'graphics', 'time', 'autoReplay'],
  mix: ['sfxVolume', 'crowdVolume', 'voiceVolume', 'effort'],
  racket: ['gripRollDeg', 'gripPitchDeg', 'gripOffsetMm', 'swingScale'],
});
const NAV = Object.freeze([
  { id: 'page:game', label: 'Match', nav: true },
  { id: 'page:comfort', label: 'Controls & comfort', nav: true },
  { id: 'page:av', label: 'Sound & display', nav: true },
  { id: 'page:racket', label: 'Racket setup', nav: true },
]);
const LABELS = Object.freeze({ gripOffsetMm: 'Slide', turn: 'Turn' });

// The Measure me row's value: what is stored ("Eyes 168 · reach 52 cm")
const measured = (s) => (s.eyeHeight > 0 && s.reach > 0 ? `Eyes ${Math.round(s.eyeHeight * 100)} · reach ${Math.round(s.reach * 100)} cm` : 'Not measured');

// "Turn" combines turnMode and snapDeg into one choice
const TURNS = [
  { value: 'snap45', label: 'Snap 45°', turnMode: 'snap', snapDeg: 45 },
  { value: 'snap30', label: 'Snap 30°', turnMode: 'snap', snapDeg: 30 },
  { value: 'smooth', label: 'Smooth', turnMode: 'smooth', snapDeg: null },
];
export const turnValue = (s) => (s.turnMode === 'smooth' ? 'smooth' : s.snapDeg === 30 ? 'snap30' : 'snap45');

export class PauseMenu {
  // menu: VRMenu. opts: {settings (live object), exitLabel, restartLabel(),
  //   sessionLine(), autoTier() (the label of the tier 'auto' graphics is on)}
  // more opts: warmupActive() (the warm-up lesson is running), matchOver()
  //   (the match is over: the first page offers the next one),
  //   nextOpponent() ({value, label} one level up, or null)
  // more: report() ({rows, tryLine, status}: the Session report, built on
  //   demand), errorLine() (the last error, '' for none: the first page's status)
  // tour (round 7): the tournament's provider (main.js; null: no Tournament row):
  //   row() -> the Match page's Tournament row's value; inMatch() -> a
  //   tournament match is on; value(key) -> this match's Match length /
  //   Surface; page(name) -> {items, title, footer, status} for 'tour' /
  //   'trophies'; overItems() -> the first page's rows at a tournament match point;
  //   overMatch() -> those rows apply (else inMatch()); confirm(id) -> a
  //   label when a change of that row would restart or leave the match in
  //   play ('' when it needs no confirm)
  constructor(menu, { settings, exitLabel = 'Exit VR', restartLabel = () => 'Restart match', sessionLine = () => '', challengeLine = () => '', autoTier = () => '', warmupActive = () => false, matchOver = () => false, nextOpponent = () => null, report = null, errorLine = () => '', tour = null, now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000 } = {}) {
    this.menu = menu;
    this.tour = tour;
    this.report = report;
    this.errorLine = errorLine;
    this._reportKey = ''; // what the report page shows (a rebuild only when it changes)
    this._reportAt = 0;
    this._reportFrom = 'help';
    this.reportBuilds = 0;
    this.warmupActive = warmupActive;
    this.matchOver = matchOver;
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
    this.challengeLine = challengeLine; // the Match page's status: challenges left ("Challenges left: You 3 · Moretti 2")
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
    if (page === 'report' && this.page !== 'report') this._reportFrom = this.page === 'main' ? 'main' : 'help';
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
    this.go(this.page === 'align' ? 'racket' : this.page === 'mix' ? 'av' : this.page === 'measure' ? 'body' : this.page === 'body' ? 'comfort' : this.page === 'report' ? this._reportFrom : this.page === 'trophies' ? 'tour' : this.page === 'tour' ? 'game' : 'main');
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
  // report page (at most every REPORT_EVERY s, only if it changed).
  tick(now = this.now()) {
    if (this.armed && now >= this.armedUntil) {
      this.armed = null;
      this._build();
    }
    if (this.page === 'report' && this.menu.isOpen && now - this._reportAt >= REPORT_EVERY) this._build();
  }

  // A click on item `id` (dir from VRMenu.clickDir). See the header.
  handle(id, dir = 1) {
    // a change that would restart or leave the tournament match in play: asks first
    const ask = this.tour && this.tour.confirm ? this.tour.confirm(id) : '';
    if (ask) {
      const t = this.now();
      if (this.armed === id && t < this.armedUntil) {
        dir = this.armedDir;
        this.armed = null;
        this._armedAsk = null;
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
      this._build();
      return { type: 'confirm', id };
    }
    if (this.armed) {
      this.armed = null;
      this._build();
    }
    if (id === 'back') {
      this.back();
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
    if (id in SETTING_OPTIONS) {
      const spec = SETTING_OPTIONS[id];
      const v = this.settings[id];
      const value = spec.type === 'range' ? stepSetting(id, v, dir, VR_STEPS[id]) : cycleSetting(id, v, dir);
      return { type: 'setting', key: id, value };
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
        for (const it of this.tour.overItems()) items.push(it.id in DESTRUCTIVE ? this._destructive(it.id, it.label) : it);
      } else if (over) {
        items.push({ id: 'playAgain', label: 'Play again', tone: 'primary' });
        const next = this.nextOpponent();
        if (next) items.push({ id: 'nextOpponent', label: 'Next opponent', value: next.label });
      } else items.push({ id: 'resume', label: 'Resume', tone: 'primary' });
      items.push(this._item('assist'));
      // at match point the Session report takes the Match page's place (Play again / Next opponent are the match's choices now)
      for (const n of NAV) items.push(over && n.id === 'page:game' && this.report ? { id: 'page:report', label: 'Session report', nav: true } : { ...n });
      if (warm) items.push({ id: 'endWarmup', label: 'End warm-up' });
      else if (!over) items.push({ id: 'page:help', label: 'Help & report', nav: true });
      items.push(this._destructive('exit', this.exitLabel));
      // the status: a note for you (a controller gone), else the last error, else the session so far
      const status = this.note || this.errorLine() || (warm ? '' : this.sessionLine());
      m.setTitle(warm ? MAIN_TITLES.warmup : over ? MAIN_TITLES.matchOver : MAIN_TITLES.paused, over ? 'Point and pull the trigger  ·  B / Y to close' : 'Point and pull the trigger  ·  B / Y to resume', status);
    } else if (this.page === 'help') {
      items.push({ id: 'warmup', label: 'Warm-up lesson', value: '1 min' });
      // the coach (round 6, src/game/coach.js): on / off, and forget what it learned
      if ('coach' in SETTING_OPTIONS) {
        items.push(this._item('coach'));
        items.push(this._destructive('resetCoach', 'Reset coach'));
      }
      if ('tossAssist' in SETTING_OPTIONS) items.push(this._item('tossAssist'));
      if (this.report) items.push({ id: 'page:report', label: 'Session report', nav: true });
      items.push(back);
      if (this.note) items.push({ id: 'note', kind: 'text', label: this.note, tone: this.noteTone }); // ("Coach reset: it starts fresh")
      m.setTitle(PAGES.help, 'Point and pull the trigger  ·  B / Y back', '');
    } else if ((this.page === 'tour' || this.page === 'trophies') && this.tour) {
      const P = this.tour.page(this.page);
      for (const it of P.items) items.push(it.id in DESTRUCTIVE ? this._destructive(it.id, it.label) : it);
      items.push(back);
      if (this.note) items.push({ id: 'note', kind: 'text', label: this.note, tone: this.noteTone });
      m.setTitle(P.title || PAGES[this.page], P.footer || 'Point and pull the trigger  ·  B / Y back', P.status || '');
    } else if (this.page === 'report') {
      this._reportAt = this.now();
      const r = this.report ? this.report() : null;
      const rows = r ? r.rows : [];
      const key = r ? `${r.status}|${r.tryLine}|${rows.join('|')}` : '';
      if (key === this._reportKey) return; // nothing changed: no repaint, no upload
      this._reportKey = key;
      this.reportBuilds++;
      // (dense: the rows sit closer together, the same type: 8 rows and the advice fit above Back)
      for (let i = 0; i < rows.length; i++) items.push({ id: `report${i}`, kind: 'text', label: rows[i], dense: true });
      if (r) items.push({ id: 'reportTry', kind: 'text', label: r.tryLine, tone: 'good', dense: true });
      items.push(back);
      m.setTitle(PAGES.report, 'Read it out or take a photo  ·  B / Y back', r ? r.status : '');
    } else if (this.page === 'align') {
      items.push({ id: 'alignText', kind: 'text', label: ALIGN_TEXT });
      items.push({ id: 'alignHint', kind: 'text', label: 'Like holding it up to wave at your opponent: palm toward the net, tip to the sky.' });
      items.push({ id: 'alignCancel', label: 'Cancel' });
      m.setTitle(PAGES.align, 'Racket-hand trigger to set  ·  B / Y to cancel', '');
    } else if (this.page === 'measure') {
      items.push({ id: 'measureText', kind: 'text', label: MEASURE_TEXT });
      items.push({ id: 'measureHint', kind: 'text', label: 'It sets how high the Easy and Assisted toss goes, and how high a seated player is lifted.' });
      items.push({ id: 'measureCancel', label: 'Cancel' });
      m.setTitle(PAGES.measure, 'Racket-hand trigger to measure  ·  B / Y to cancel', '');
    } else {
      if (this.page === 'racket') items.push({ id: 'align', label: 'Align to my hand', nav: true });
      if (this.page === 'body') items.push({ id: 'measure', label: 'Measure me', value: measured(s) });
      const keys = this.page === 'game' && s.mode === 'drill' ? PAGE_KEYS.drill : this.page === 'game' && this._tourMatch() ? PAGE_KEYS.tourMatch : PAGE_KEYS[this.page] || [];
      for (const k of keys) {
        if (k === 'tour') {
          if (this.tour) items.push({ id: 'page:tour', label: 'Tournament', value: this.tour.row(), icon: 'trophy' }); // (a page link that shows its value: no chevron)
          continue;
        }
        if (k === 'turn' || k in SETTING_OPTIONS) items.push(this._item(k));
        if (this.page === 'av' && k === 'volume') items.push({ id: 'page:mix', label: 'Sound mix', nav: true });
      }
      if (this.page === 'comfort') items.push({ id: 'page:body', label: 'Body & movement', nav: true });
      if (this.page === 'game' && !this.warmupActive()) items.push(this._destructive('restart', this.restartLabel()));
      if (this.page === 'racket') items.push(this._destructive('resetRacket', 'Reset'));
      if ((this.page === 'racket' || this.page === 'body') && this.note) items.push({ id: 'note', kind: 'text', label: this.note, tone: this.noteTone });
      items.push(back);
      m.setTitle(PAGES[this.page] || '', this.page === 'racket' ? 'The racket stays live: watch it change  ·  B / Y back' : 'Point and pull the trigger  ·  B / Y back', this.page === 'game' ? this.challengeLine() : '');
    }
    // a choice waiting for its confirm: the question, and the value it would take
    const A = this._armedAsk;
    m.setItems(A && this.armed ? items.map((it) => (it.id === this.armed ? { ...it, label: A.label, value: A.value, tone: 'danger', armed: true } : it)) : items);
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

  _item(key) {
    if (((key === 'matchLength' || key === 'surface') && this.page === 'game') || (key === 'time' && this.page === 'av')) {
      if (this._tourMatch()) {
        // this match's own (the tournament's, or what you chose for it); the light: the one in use
        const label = key === 'surface' ? 'Court (this match)' : key === 'time' ? 'Time (this match)' : 'Length (this match)';
        return { id: key, kind: 'choice', label, value: formatSetting(key, this.tour.value(key)) };
      }
    }
    if (key === 'turn') {
      const t = TURNS.find((x) => x.value === turnValue(this.settings));
      return { id: 'turn', kind: 'choice', label: LABELS.turn, value: t ? t.label : '' };
    }
    const spec = SETTING_OPTIONS[key];
    let value = formatSetting(key, this.settings[key]);
    if (key === 'graphics' && this.settings.graphics === 'auto') {
      const tier = this.autoTier();
      if (tier) value = `Auto · ${tier}`;
    }
    // the Play style sets the toss in Easy, Assisted and Light (src/game/assist.js)
    if (key === 'tossAssist' && this.settings.assist === 'easy') value = 'Floats (Easy)';
    else if (key === 'tossAssist' && this.settings.assist === 'full') value = 'Ideal (Assisted)';
    else if (key === 'tossAssist' && this.settings.assist === 'light') value = 'On (Light)';
    // the Play style's row says what each one is, in a few words ("Easy · start here")
    if (key === 'assist') {
      const c = spec.choices.find((x) => x.value === this.settings.assist);
      if (c && c.short) value = `${c.label} · ${c.short.toLowerCase()}`;
    }
    return {
      id: key,
      kind: spec.type === 'range' ? 'stepper' : 'choice',
      label: LABELS[key] || spec.label,
      value,
    };
  }
}

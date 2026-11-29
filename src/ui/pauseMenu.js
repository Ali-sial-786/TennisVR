// The pause menu's pages on top of VRMenu:
//
//   Paused              Resume · Restart · Game… · Comfort & controls… ·
//                       Racket setup… · (session line) · Exit VR
//   Game                Mode · Opponent · Surface · Match length · Racket hand ·
//                       Hands (skin tone) · Graphics · Back (Graphics shows the
//                       tier Auto is on: "Auto · Balanced"; 8 rows, full)
//   Comfort & controls  Turn · Comfort vignette · Move speed · Toss assist ·
//                       Volume · Umpire voice · Back
//   Racket setup        Align to my hand… · Grip roll · Racket tilt · Slide ·
//                       Swing power · Reset · Back (· result line)
//   Align to my hand    the instruction · Cancel (the racket-hand trigger captures)
//
// Twelve settings on one 0.9 m panel would shrink the labels below what reads
// comfortably at Quest resolution, so they are split into pages of <= 8
// rows. B / Y on a page goes back; on the first page it resumes.
//
// The controller only builds items and turns clicks into intents. main.js
// does the side effects: handle(id, dir) returns
//   {type:'setting', key, value}  -> apply, save, refresh the panel, then menu.refresh()
//   {type:'action', id}           -> 'resume' | 'restart' | 'exit' | 'resetRacket'
//   {type:'align'}                -> the align page is waiting for the racket trigger
//   {type:'page'}                 -> navigation only (already done)
import { SETTING_OPTIONS, formatSetting, cycleSetting, stepSetting } from './settings.js';

export const PAGES = Object.freeze({ main: 'Paused', game: 'Game', comfort: 'Comfort & controls', racket: 'Racket setup', align: 'Align to my hand' });

export const ALIGN_TEXT = 'Hold the racket so the strings face the far wall, edge up — then pull the trigger';

// The VR menu's step for each range setting (the landing panel keeps the
// finer step of SETTING_OPTIONS).
export const VR_STEPS = Object.freeze({ gripRollDeg: 5, gripPitchDeg: 5, gripOffsetMm: 10, swingScale: 0.05, moveSpeed: 0.05, volume: 0.1 });

const PAGE_KEYS = Object.freeze({
  game: ['mode', 'difficulty', 'surface', 'sets', 'hand', 'handTone', 'graphics'],
  comfort: ['turn', 'vignette', 'moveSpeed', 'tossAssist', 'volume', 'voice'],
  racket: ['gripRollDeg', 'gripPitchDeg', 'gripOffsetMm', 'swingScale'],
});
const LABELS = Object.freeze({ gripOffsetMm: 'Slide', turn: 'Turn' });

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
  constructor(menu, { settings, exitLabel = 'Exit VR', restartLabel = () => 'Restart match', sessionLine = () => '', autoTier = () => '' } = {}) {
    this.menu = menu;
    this.autoTier = autoTier;
    this.settings = settings;
    this.exitLabel = exitLabel;
    this.restartLabel = restartLabel;
    this.sessionLine = sessionLine;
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
    this._build();
    this.menu.open(headPose);
  }

  close() {
    this.menu.close();
  }

  go(page) {
    this.page = page;
    if (page !== 'racket') this.note = '';
    this._build();
  }

  // B / Y: back one page; on the first page, close. Returns true if it closed.
  back() {
    if (this.page === 'main') {
      this.close();
      return true;
    }
    this.go(this.page === 'align' ? 'racket' : 'main');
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

  // A click on item `id` (dir from VRMenu.clickDir). See the header.
  handle(id, dir = 1) {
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
      items.push({ id: 'resume', label: 'Resume', tone: 'primary' });
      items.push({ id: 'restart', label: this.restartLabel() });
      items.push({ id: 'page:game', label: 'Game', nav: true });
      items.push({ id: 'page:comfort', label: 'Comfort & controls', nav: true });
      items.push({ id: 'page:racket', label: 'Racket setup', nav: true });
      const line = this.sessionLine();
      if (line) items.push({ id: 'session', kind: 'text', label: line });
      items.push({ id: 'exit', label: this.exitLabel, tone: 'danger' });
      m.setTitle(PAGES.main, 'Point and pull the trigger  ·  B / Y to resume');
    } else if (this.page === 'align') {
      items.push({ id: 'alignText', kind: 'text', label: ALIGN_TEXT });
      items.push({ id: 'alignHint', kind: 'text', label: 'Like holding it up to wave at your opponent: palm toward the net, tip to the sky.' });
      items.push({ id: 'alignCancel', label: 'Cancel' });
      m.setTitle(PAGES.align, 'Racket-hand trigger to set  ·  B / Y to cancel');
    } else {
      if (this.page === 'racket') items.push({ id: 'align', label: 'Align to my hand', nav: true });
      for (const k of PAGE_KEYS[this.page] || []) items.push(this._item(k));
      if (this.page === 'racket') {
        items.push({ id: 'resetRacket', label: 'Reset' });
        if (this.note) items.push({ id: 'note', kind: 'text', label: this.note, tone: this.noteTone });
      }
      items.push(back);
      m.setTitle(PAGES[this.page] || '', this.page === 'racket' ? 'The racket stays live: watch it change  ·  B / Y back' : 'Point and pull the trigger  ·  B / Y back');
    }
    m.setItems(items);
  }

  _item(key) {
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
    return {
      id: key,
      kind: spec.type === 'range' ? 'stepper' : 'choice',
      label: LABELS[key] || spec.label,
      value,
    };
  }
}

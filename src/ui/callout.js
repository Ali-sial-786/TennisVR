// The world-space caption: a restrained broadcast lower-third ('OUT',
// 'ACE · 189 KM/H', 'BREAK POINT · MORETTI') that floats low in front of
// the player for a moment, a quiet note for instructions, or a stats card
// (match summary, practice bests). It lazily follows head yaw rather than
// being head-locked (a head-locked label smears with every head movement);
// it settles in your view the way a broadcast caption would.
//
// Look and rules:
//   - small: a caption is at most 1.0 m x 0.25 m at 2.2 m and only as wide
//     as its words (round 8: the plane hugs the text), its main word 1.56 deg
//     tall (cap height), the second line 1.27 deg (every line a player reads
//     is >= 1.2 deg); a card 1.12 m wide at 1.9 m (round 9);
//   - low and out of the ball's way: 17 deg below eye level (the far court,
//     the net and a serve toss are all above that), centred;
//   - see-through: a dark translucent backing with an accent bar on the
//     left, no frame, no glow;
//   - depth-tested: it sits 2.2 m out, so your racket and hands (closer)
//     draw in front of it, never behind;
//   - never while you toss, nor while a ball is coming at you: the caller
//     passes hold = true and the caption fades out and waits (a call that
//     waited more than WAIT_MAX s is dropped, a card waits for its moment);
//   - capitals: calls are all caps on both lines (names, "8 CM OUT"); notes
//     (instructions, hints) keep sentence case under an all-caps title;
//   - instructions (round 5b: the serve hint, and show(text, {big, sub})):
//     bigger, nearer and higher (CALLOUT.hint: 0.96 m at 1.8 m, 9 deg below
//     eye level), a key line 1.63 deg and the rest 1.22 deg, on their own
//     canvases (the hint's painted when the Play style changes, a big
//     note's when it starts); `force` ("Ready…") starts at once through a
//     hold and is timed on real time while the game is paused.
//
// Uploads: a caption is one 640 x 160 canvas (no mipmaps: it is shown at
// ~1:1, 400 KB per paint), a card its own 768 x 696 canvas (2.1 MB, only at
// a match's start and end or a practice's end); each is painted only when it
// starts, which only happens while the caller says it is safe. The serve
// hint has its own canvas, painted once at construction (warmGPU uploads it
// with everything else), so showing it while you hold the ball uploads
// nothing. The per-frame update moves, scales and fades it (no allocations).
//
// A card may carry a footer (card.footer: the actions it is waiting for),
// drawn on a strip along its bottom.
//
// The end-of-match screen (a card with kind 'final', see paintFinal) is
// bigger and closer: its own 1024 x 1408 canvas (5.8 MB, painted and
// uploaded once, at match point) on a 1.3 m plane 1.9 m away, 6 deg below
// eye level; its names, stats rows, facts line and actions >= 1.2 deg, its
// kickers >= 1.0 deg (round 9). It is pre-rendered blank and
// uploaded by warmGPU with the others, so its first show only re-uploads.
import * as THREE from 'three';
import { roundRect } from './scoreboard.js';
import { FONT, COLORS } from './theme.js';

const W = 512;
const H = 464; // a card's canvas (8 stat rows and a footer; round 9: five practice tiles and a two-line footer), in layout px
// (round 9) the card's canvas is CARD_SCALE x its layout (768 x 696 px): the
// card is bigger and nearer now (CALLOUT.cardW at CALLOUT.cardDist), so it
// keeps ~23 px a degree, about the Quest 3's own
export const CARD_SCALE = 1.5;
const LABEL_W = 640; // a caption's canvas (round 8: wider, for 1.2 deg on every line)
const LABEL_H = 160;
const HINT_W = 640; // an instruction's canvas (the serve hint's, and the note canvas)
const HINT_H = 280; // ... a key line or two and up to four lines under it
const FOOTER_LINE = 44; // a card's action strip: one line per action ("A / X  another round")

export const CALLOUT = Object.freeze({
  dist: 2.2, // m in front of the head
  dropDeg: 17, // the caption's centre below eye level
  cardDropDeg: 13,
  labelW: 1.0, // m: the caption canvas's full width (a caption is as wide as its words)
  // a card (the set break, the practice and ball-machine summaries; round 9:
  // 1.12 m at 1.9 m, was 0.96 m at 2.2 m where its rows read at 0.90 deg)
  cardW: 1.12,
  cardDist: 1.9,
  // (round 9 final) a transient card (the set break) sits low enough that its top edge is at least
  // this far below eye level: clear of the far server and the toss (-4 .. +2.5 deg); presenter.js
  // drops it at once when the far player tosses
  transientTopDeg: 6,
  canvas: { w: W, h: H, labelW: LABEL_W, labelH: LABEL_H, hintW: HINT_W, hintH: HINT_H },
  // round 8 (cap height 0.71 em, >= 1.2 deg for every line a player reads):
  // a caption's main 54 px (1.56 deg) and sub 44 px (1.27 deg) on 640 px over
  // 1.0 m at 2.2 m. Round 9, a card (512 layout px over 1.12 m at 1.9 m,
  // 0.047 deg a px): its rows 26 px (1.22 deg), the kicker over the title
  // 22 px (1.03 deg), the footer (its actions) 36 px (1.69 deg)
  font: { main: 54, sub: 44, noteTitle: 46, note: 44, cardTitle: 32, cardSub: 22, cardRow: 26, cardFooter: 36, key: 48, body: 36 },
  // An instruction (the serve hint, a `big` note: what to do now, in the
  // first minutes of a session): bigger, nearer and higher than a call, so
  // its key line reads at 1.63 deg (48 px on 640 px over 0.96 m at 1.8 m)
  // and the lines under it at 1.22 deg (36 px); 9 deg below eye level (the
  // ball is in your hand or dead whenever one shows: a serve hint goes with
  // the toss, a held caption waits), 30 deg wide.
  hint: Object.freeze({ width: 0.96, dist: 1.8, dropDeg: 9 }),
});
export const CAP_RATIO = 0.71;
const IN_T = 0.18;
const OUT_T = 0.3;
export const MIN_HOLD = 0.45; // a queued caption waits at least this long before replacing the current one
const QUEUE_MAX = 3;
export const WAIT_MAX = 2.5; // s a held call may wait before it is dropped (cards wait)

// Round 8 integration: one slot, many producers, so every caption has a class
// (docs/dev/reports/ui.md "The caption slot"):
//   urgent  4  "Ready…", "Something went wrong", the Hawk-Eye prompt, the room's
//              "Step back" while its hold lasts (force without a card, or priority 'urgent')
//   card    3  the match cards, the end screen, the practice summaries, the
//              ball machine's "another round" prompt (they wait for you)
//   call    2  point calls, GAME / SET / MATCH, the score caption, the serve
//              hint and the toss prompt, the ball machine's instruction
//   notice  1  advice and one-time notes: the coach's suggestion, the blink
//              and stick notices, Graphics adjusted, Height set, Floor looks
//              off, Racket looks tilted? (a `big` note unless told otherwise)
// A newcomer of a higher class takes the slot after MIN_HOLD (a forced one at
// once); a card or notice it cut comes back after it. One of the same
// class cuts a call or a card after MIN_HOLD as before; a notice is never cut
// by another notice. A lower class waits. Calls that waited WAIT_MAX s are
// dropped (stale); cards and notices are never dropped, nor by clear() (a
// notice: see clear). A notice shows for at least NOTICE.minS s or
// NOTICE.perWord s a word, only between points (`quiet`), never during the
// lesson (`lessonActive`), and at most one per gap between points (`gap`, a
// key the presenter changes at each point's end: null, no such limit);
// onDone runs once it has been up its whole time (a one-time flag is
// cleared then, never when it is only queued). The slot ages on real time
// (the presenter: whenever the pause menu is not open).
export const CAPTION_CLASS = Object.freeze({ urgent: 4, card: 3, call: 2, notice: 1 });
// (closing fixes) resumeBack: a notice cut by a higher class comes back for what it had left, and this
// many s more (at least minS), not from its start (_requeueCurrent)
// (verification) what it was up before a cut counts toward its time: readShare of it read, or `cuts` cuts
// with minS s seen in all, and it is done; it comes back for at least minLeft s
export const NOTICE = Object.freeze({ minS: 3, perWord: 0.35, resumeBack: 1, minLeft: 1.5, readShare: 0.75, cuts: 4 });
export function noticeSeconds(text, sub = '', seconds = 0) {
  const words = `${text} ${sub}`.split(/\s+/).filter(Boolean).length;
  return Math.max(seconds, NOTICE.minS, NOTICE.perWord * words);
}

const _head = new THREE.Vector3();

export class Callout {
  constructor({ canvas = null, hintText = '' } = {}) {
    this.canvas = canvas || document.createElement('canvas');
    this.canvas.width = LABEL_W;
    this.canvas.height = LABEL_H;
    this.ctx = this.canvas.getContext('2d');
    this.texture = noMips(new THREE.CanvasTexture(this.canvas));
    // cards (match intro, match summary, practice bests)
    this.cardCanvas = document.createElement('canvas');
    this.cardCanvas.width = W * CARD_SCALE;
    this.cardCanvas.height = H * CARD_SCALE;
    this.cardCtx = this.cardCanvas.getContext('2d');
    this.cardTexture = noMips(new THREE.CanvasTexture(this.cardCanvas));
    // the end-of-match screen
    this.finalCanvas = document.createElement('canvas');
    this.finalCanvas.width = FINAL.w;
    this.finalCanvas.height = FINAL.h;
    this.finalCtx = this.finalCanvas.getContext('2d');
    this.finalTexture = noMips(new THREE.CanvasTexture(this.finalCanvas));
    // the serve hint, painted once
    this.hintText = hintText;
    this.hintCanvas = document.createElement('canvas');
    this.hintCanvas.width = HINT_W;
    this.hintCanvas.height = HINT_H;
    this.hintTexture = noMips(new THREE.CanvasTexture(this.hintCanvas));
    if (hintText) paintInstruction(this.hintCanvas.getContext('2d'), instructionParts(hintText), '#e8f5a8');
    // big notes (instructions: show(text, {big: true, sub})): their own canvas, painted when one starts
    this.noteCanvas = document.createElement('canvas');
    this.noteCanvas.width = HINT_W;
    this.noteCanvas.height = HINT_H;
    this.noteCtx = this.noteCanvas.getContext('2d');
    this.noteTexture = noMips(new THREE.CanvasTexture(this.noteCanvas));
    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      depthTest: true, // the racket and hands are closer: they draw in front
      depthWrite: false,
      toneMapped: false,
      opacity: 0,
    });
    this.material.userData.textures = [this.texture, this.hintTexture, this.noteTexture, this.cardTexture, this.finalTexture]; // warmGPU uploads all five
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.material);
    this.mesh.renderOrder = 900; // after the opaque world, depth-tested
    this.mesh.frustumCulled = false;
    this.object3D = new THREE.Group();
    this.object3D.name = 'callout';
    this.object3D.add(this.mesh);
    this.object3D.visible = false;

    this.queue = [];
    this.current = null;
    this.age = 0;
    this.yaw = 0;
    this.placed = false;
    this.vis = 0; // 0..1: faded out while held
    this.held = false; // the last update's hold
    // (round 8 integration) the slot's rules (see CAPTION_CLASS): set by the presenter / main.js each frame
    this.quiet = true; // between points: a notice may start
    this.lessonActive = false; // the ready step or the lesson: no notice starts
    this.gap = null; // the gap between points (a key; null: no one-notice-per-gap limit)
    this._noticeGap = undefined; // the gap the last notice started in
    this.paints = 0; // canvas paints (each one is an upload)
  }

  // Show a caption. If one is already up it gives way after MIN_HOLD seconds.
  // opts: {sub, color (CSS colour of the main line and the accent bar),
  //   seconds = 1.6, small / note (an instruction: sentence case, quieter),
  //   card ({title, sub, cols:[a, b], rows:[[label, a, b?, better?]]}),
  //   big (an instruction: `text` is its key line, `sub` the lines under it,
  //   drawn at CALLOUT.hint's size and place), force (now, replacing
  //   whatever shows, through a hold, timed in real time: "Ready…" after a
  //   system overlay)}
  // now (round 8, the score before a serve): start at once if nothing is up
  // and nothing holds, else drop it (it never waits for a later moment, so
  // it is never painted, nor uploaded, later in a point). Returns false if dropped.
  // priority (round 8 integration): 'urgent' | 'card' | 'call' | 'notice'
  // (default: force urgent, a card card, a big note notice, else call);
  // onDone: called once the caption has been up its whole time.
  show(text, { sub = '', color = '#ffffff', seconds = 1.6, small = false, note = false, card = null, big = false, force = false, now = false, priority = '', onDone = null } = {}) {
    const hint = !!this.hintText && String(text) === this.hintText;
    const cls = CAPTION_CLASS[priority] || (card ? CAPTION_CLASS.card : force ? CAPTION_CLASS.urgent : big && !hint ? CAPTION_CLASS.notice : CAPTION_CLASS.call); // (a card shown with force, held on real time, is still a card)
    const notice = cls === CAPTION_CLASS.notice;
    const item = { text: String(text), sub: sub ? String(sub) : '', color, seconds: notice ? noticeSeconds(text, sub, seconds) : Math.max(0.5, seconds), note: !!(small || note || big), big: !!big && !hint, force: !!force, card, waits: !!(card && !card.transient) || notice, hint, waited: 0, cls, onDone, cut: false };
    if (now) {
      if (this.current || this.held || this.queue.length || !this._may(item)) return false;
      this._start(item);
      return true;
    }
    if (item.force) {
      // at once (a card or notice up comes back after it; waiting calls are stale now)
      this._requeueCurrent();
      for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].cls === CAPTION_CLASS.call) this.queue.splice(i, 1);
      this._start(item);
      return true;
    }
    if (!this.current) {
      // nothing up: start now unless the last frame said to hold (then the
      // next safe update starts it), or something waits, or it may not start yet
      if (this.held || this.queue.length || !this._may(item)) this._enqueue(item);
      else this._start(item);
      return true;
    }
    // same text again (e.g. repeated 'FAULT'): just restart it
    if (this.current.text === item.text && this.current.sub === item.sub && this.queue.length === 0) {
      if (!notice) this.age = Math.min(this.age, IN_T);
      this.current.seconds = Math.max(item.seconds, notice ? this.current.seconds : 0);
      return true;
    }
    if (notice && this.pending(item.text)) return true; // (already waiting: never twice)
    this._enqueue(item);
    return true;
  }

  // Is a caption with this text up or waiting?
  pending(text) {
    const t = String(text);
    return (!!this.current && this.current.text === t) || this.queue.some((q) => q.text === t);
  }

  // In the queue by class (higher first; in order within a class); calls beyond QUEUE_MAX: the oldest goes.
  _enqueue(item, front = false) {
    let i = this.queue.findIndex((q) => (front ? q.cls <= item.cls : q.cls < item.cls));
    if (i < 0) i = this.queue.length;
    this.queue.splice(i, 0, item);
    let calls = 0;
    for (const q of this.queue) if (q.cls === CAPTION_CLASS.call) calls++;
    if (calls > QUEUE_MAX) this.queue.splice(this.queue.findIndex((q) => q.cls === CAPTION_CLASS.call), 1);
  }

  // May this item start now (a notice: between points, not in the lesson, one a gap)?
  _may(item, hold = this.held) {
    if (item.force) return true;
    if (hold) return false;
    // (round 9 final) the lesson's panel (tutorial.js WARMUP, az 3-37 deg) overlaps an instruction-size
    // note's corner (az to 15 deg, el -7 .. -2): none of that size over the lesson, urgent ones excepted
    if (this.lessonActive && (item.big || item.hint) && item.cls < CAPTION_CLASS.urgent) return false;
    if (item.cls !== CAPTION_CLASS.notice) return true;
    return this.quiet && !this.lessonActive && (this.gap === null || this.gap !== this._noticeGap);
  }

  // The first item in the queue that may start now (-1: none).
  _nextIndex(hold) {
    for (let i = 0; i < this.queue.length; i++) if (this._may(this.queue[i], hold)) return i;
    return -1;
  }

  // The current card or notice, cut by a higher class: back in the queue (a card from its start;
  // closing fixes: a notice for what it had left, NOTICE.resumeBack s more, at least NOTICE.minS: the CPU
  // serves ~2 s after its point's call now, and an 8 s notice cut by every point's call never finished,
  // so its one-time flag stayed due).
  _requeueCurrent() {
    const cur = this.current;
    if (!cur) return;
    cur.cut = true;
    let seconds = cur.seconds;
    let full = cur.seconds;
    let shown = 0;
    let cuts = 0;
    if (cur.cls === CAPTION_CLASS.notice) {
      // (closing pass, verification) what it has been up so far counts, over however many gaps: with only
      // a second or two between a point's call and the next toss, a floor of minS s "left" never ran out
      // and the notice came back in every gap for ever. Read for most of its time, or cut NOTICE.cuts
      // times with minS s seen in all: done (its one-time flag clears), it does not come back.
      full = cur.full || cur.seconds;
      shown = (cur.shown || 0) + Math.max(0, this.age - IN_T);
      cuts = (cur.cuts || 0) + 1;
      if (!cur.dismissed && (shown >= NOTICE.readShare * full || (cuts >= NOTICE.cuts && shown >= NOTICE.minS))) {
        this.current = null;
        if (cur.onDone) {
          const f = cur.onDone;
          cur.onDone = null;
          f();
        }
        return;
      }
      seconds = Math.min(full, Math.max(NOTICE.minLeft, full - shown + NOTICE.resumeBack));
    }
    if (cur.waits && !cur.dismissed) this._enqueue({ ...cur, seconds, full, shown, cuts, waited: 0, cut: false }, true); // (first of its class again)
    this.current = null;
  }

  // A different serve hint (the Play style changed): repainted now, from a
  // settings change, never in play (main.js uploads it at once). Returns
  // true if it changed.
  setHint(text) {
    text = String(text || '');
    if (text === this.hintText) return false;
    if (this.current && this.current.hint) this.clear();
    this.hintText = text;
    paintInstruction(this.hintCanvas.getContext('2d'), instructionParts(text), '#e8f5a8');
    this.hintTexture.needsUpdate = true;
    return true;
  }

  // Everything goes, except the notices (round 8 integration: never lost; the
  // one up starts again later). all: the notices too (a session's end).
  clear(all = false) {
    const keep = all ? [] : this.queue.filter((q) => q.cls === CAPTION_CLASS.notice);
    const cur = this.current;
    if (!all && cur && cur.cls === CAPTION_CLASS.notice && !cur.dismissed) keep.unshift({ ...cur, waited: 0, cut: false });
    this.queue.length = 0;
    for (const q of keep) this.queue.push(q);
    this.current = null;
    this.object3D.visible = false;
    this.vis = 0;
  }

  // Fade the current caption out now (if it shows `text`, when given), and
  // drop it from the queue if it has not started.
  dismiss(text = null) {
    for (let i = this.queue.length - 1; i >= 0; i--) if (text !== null && this.queue[i].text === text) this.queue.splice(i, 1);
    const cur = this.current;
    if (!cur || (text !== null && cur.text !== text)) return;
    cur.dismissed = true; // (not "done": its onDone does not run)
    this.age = Math.max(this.age, cur.seconds - OUT_T);
  }

  get active() {
    return !!this.current || this.queue.length > 0;
  }

  _start(item) {
    this.current = item;
    this.age = 0;
    if (item.cls === CAPTION_CLASS.notice) this._noticeGap = this.gap;
    const card = !!item.card;
    const final = card && item.card.kind === 'final';
    // a card that paints itself on the end screen's canvas (round 7: the
    // tournament's draw and champion panels, src/ui/tournamentCards.js):
    // paint(g, card) returns the drawn height; card.width m wide
    const custom = card && typeof item.card.paint === 'function';
    if (custom) {
      this.material.map = this.finalTexture;
      const h = Math.min(FINAL.h, item.card.paint(this.finalCtx, item.card) || FINAL.h);
      this.finalTexture.needsUpdate = true;
      this.paints++;
      this.finalTexture.repeat.set(1, h / FINAL.h);
      this.finalTexture.offset.set(0, 1 - h / FINAL.h);
      const w = item.card.width || FINAL.width;
      this.mesh.scale.set(w, (w * h) / FINAL.w, 1);
      this.object3D.visible = true;
      return;
    }
    if (item.hint) {
      this.material.map = this.hintTexture;
    } else if (item.big) {
      this.material.map = this.noteTexture;
      paintInstruction(this.noteCtx, { key: item.text, body: item.sub }, item.color);
      this.noteTexture.needsUpdate = true;
      this.paints++;
    } else if (final) {
      this.material.map = this.finalTexture;
      paintFinal(this.finalCtx, item.card);
      this.finalTexture.needsUpdate = true;
      this.paints++;
      const frac = finalHeight(item.card) / FINAL.h;
      this.finalTexture.repeat.set(1, frac);
      this.finalTexture.offset.set(0, 1 - frac);
      this.mesh.scale.set(FINAL.width, (FINAL.width * finalHeight(item.card)) / FINAL.w, 1);
      this.object3D.visible = true;
      return;
    } else if (card) {
      this.material.map = this.cardTexture;
      paintCard(this.cardCtx, item.card, item.color);
      this.cardTexture.needsUpdate = true;
      this.paints++;
      // the mesh shows the drawn part (the top of the canvas)
      const frac = cardHeight(item.card) / H;
      this.cardTexture.repeat.set(1, frac);
      this.cardTexture.offset.set(0, 1 - frac);
    } else {
      this.material.map = this.texture;
      // the plane shows the drawn part only (as wide as the words)
      const pw = paintLabel(this.ctx, item, LABEL_H);
      this.texture.repeat.set(pw / LABEL_W, 1);
      this.texture.offset.set(0, 0);
      this.texture.needsUpdate = true;
      this.paints++;
      this.mesh.scale.set((CALLOUT.labelW * pw) / LABEL_W, (CALLOUT.labelW * LABEL_H) / LABEL_W, 1);
      this.object3D.visible = true;
      return;
    }
    const instruction = item.hint || item.big;
    const w = card ? CALLOUT.cardW : CALLOUT.hint.width;
    this.mesh.scale.set(w, card ? (w * cardHeight(item.card)) / W : (w * HINT_H) / HINT_W, 1);
    this.object3D.visible = true;
    void instruction;
  }

  // camera: the (XR) camera; its matrixWorld gives the head pose.
  // hold: true while a caption must not show (your toss, a ball coming at
  // you): the current one fades out and waits, nothing new starts.
  update(dt, camera, hold = false) {
    if (this.current && this.current.force) hold = false; // ("Ready…": shown while the game waits)
    this.held = hold;
    // waiting calls go stale (held, or behind a higher class; cards and notices wait for their moment)
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i];
      if (hold || (this.current && this.current.cls > q.cls)) q.waited += dt;
      if (!q.waits && !q.note && q.waited > WAIT_MAX) this.queue.splice(i, 1);
    }
    if (!this.current) {
      const j = this._nextIndex(hold);
      if (j < 0) {
        this.object3D.visible = false;
        return;
      }
      this._start(this.queue.splice(j, 1)[0]);
    }
    let cur = this.current;
    this.vis = hold ? Math.max(0, this.vis - dt * 8) : Math.min(1, this.vis + dt * 6);
    if (hold) {
      cur.waited += dt;
      if (!cur.waits && !cur.note && cur.waited > WAIT_MAX) this.age = cur.seconds; // stale: drop it
    } else this.age += dt;

    const j = this._nextIndex(hold);
    const nx = j >= 0 ? this.queue[j] : null;
    if (nx && nx.cls > cur.cls && (nx.force || this.age >= MIN_HOLD)) {
      // a higher class takes the slot now (the card or notice it cut comes back after it)
      this.queue.splice(j, 1);
      this._requeueCurrent();
      this._start(nx);
      cur = nx;
    } else if (nx && nx.cls === cur.cls && cur.cls !== CAPTION_CLASS.notice && this.age < cur.seconds - OUT_T && this.age >= MIN_HOLD) {
      // one of its class cuts it short (but never before MIN_HOLD; a notice is never cut by a notice)
      this.age = Math.max(this.age, cur.seconds - OUT_T);
      cur.cut = true;
    }
    if (this.age >= cur.seconds) {
      this.current = null;
      if (!cur.cut && !cur.dismissed && cur.onDone) {
        const f = cur.onDone;
        cur.onDone = null;
        f();
      }
      const k = this._nextIndex(hold);
      const next = k >= 0 ? this.queue.splice(k, 1)[0] : null;
      if (next) this._start(next);
      else {
        this.object3D.visible = false;
        this.placed = false;
        this.vis = 0;
        return;
      }
    }
    const item = this.current;

    // head pose from the camera's world matrix
    const e = camera.matrixWorld.elements;
    _head.set(e[12], e[13], e[14]);
    let fx = -e[8];
    let fz = -e[10];
    if (fx * fx + fz * fz < 1e-6) {
      // looking straight up/down: use the camera's up vector instead
      fx = e[4];
      fz = e[6];
    }
    const targetYaw = Math.atan2(fx, fz);
    if (!this.placed) {
      this.yaw = targetYaw;
      this.placed = true;
    } else {
      let d = targetYaw - this.yaw;
      d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
      // lazy: drift slowly for small head turns, catch up faster for big ones
      const rate = Math.abs(d) > 0.6 ? 5 : Math.abs(d) > 0.2 ? 2.5 : 0.8;
      this.yaw += d * (1 - Math.exp(-rate * dt));
    }

    const a = this.age;
    const t = item.seconds;
    let opacity = 1;
    let lift = 0;
    if (a < IN_T) opacity = a / IN_T;
    else if (a > t - OUT_T) {
      const k = Math.min(1, (a - (t - OUT_T)) / OUT_T);
      opacity = 1 - k * k;
      lift = 0.02 * k;
    }
    const final = item.card && (item.card.kind === 'final' || typeof item.card.paint === 'function');
    const instruction = item.hint || item.big;
    const dist = final ? (item.card.dist || FINAL.dist) : item.card ? CALLOUT.cardDist : instruction ? CALLOUT.hint.dist : CALLOUT.dist;
    let dropDeg = final ? FINAL.dropDeg : item.card ? CALLOUT.cardDropDeg : instruction ? CALLOUT.hint.dropDeg : CALLOUT.dropDeg;
    // (round 9 final) a transient card's top edge at least transientTopDeg below the eyes
    if (item.card && item.card.transient) dropDeg = Math.max(dropDeg, CALLOUT.transientTopDeg + (Math.atan(this.mesh.scale.y / 2 / dist) * 180) / Math.PI);
    const drop = (dropDeg * Math.PI) / 180;
    const o = this.object3D;
    const horiz = dist * Math.cos(drop);
    o.position.set(_head.x + Math.sin(this.yaw) * horiz, _head.y - dist * Math.sin(drop) + lift, _head.z + Math.cos(this.yaw) * horiz);
    o.lookAt(_head); // Object3D.lookAt uses three's internal scratch, no allocation
    this.material.opacity = opacity * this.vis;
    o.visible = this.material.opacity > 0.002;
  }

  // (round 9 final) The far player starts a toss: a transient card (the set
  // break) goes at once, and any waiting (it would cover the server and the toss).
  dropTransient() {
    for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].card && this.queue[i].card.transient) this.queue.splice(i, 1);
    const c = this.current;
    if (c && c.card && c.card.transient && this.age < c.seconds) {
      this.age = c.seconds;
      c.cut = true;
      this.object3D.visible = false;
    }
  }

  dispose() {
    this.texture.dispose();
    this.hintTexture.dispose();
    this.noteTexture.dispose();
    this.cardTexture.dispose();
    this.finalTexture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

function noMips(t) {
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}

// Draw text condensed sideways to fit maxW (letters keep their height).
function fitDraw(g, text, x, y, maxW, align = 'left') {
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

// Greedy word wrap to maxW with the current font, at most `max` lines.
export function wrapLines(g, text, maxW, max = 2) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (line && g.measureText(t).width > maxW && lines.length < max - 1) {
      lines.push(line);
      line = w;
    } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

// The caption's text as drawn: calls in capitals, notes as written.
export function captionText(item) {
  if (item.note) return { title: item.sub ? item.text.toUpperCase() : '', body: item.sub || item.text };
  return { main: item.text.toUpperCase(), sub: item.sub.toUpperCase() };
}

// A caption on the top h px of the caption canvas: translucent backing,
// accent bar on the left, only as wide as its words (the plane shows the
// drawn part: the returned width, px). A note wraps to two lines.
export const LABEL_MIN_W = 260; // px: a short call ("OUT") still has a caption's shape
export function paintLabel(g, item, h = LABEL_H) {
  const F = CALLOUT.font;
  const x = 30;
  const maxW = LABEL_W - x - 26;
  g.clearRect(0, 0, LABEL_W, LABEL_H);
  g.textBaseline = 'middle';
  // what is drawn, and how wide
  let lines;
  if (item.note) {
    const { title, body } = captionText(item);
    g.font = `600 ${F.note}px ${FONT}`;
    lines = [title ? { t: title, font: `800 ${F.noteTitle}px ${FONT}`, color: item.color } : null, ...wrapLines(g, body, maxW, title ? 1 : 2).map((t) => ({ t, font: `600 ${F.note}px ${FONT}`, color: COLORS.body }))].filter(Boolean);
  } else {
    const { main, sub } = captionText(item);
    lines = [{ t: main, font: `900 ${F.main}px ${FONT}`, color: item.color }];
    if (sub) lines.push({ t: sub, font: `700 ${F.sub}px ${FONT}`, color: COLORS.body });
  }
  let tw = 0;
  for (const l of lines) {
    g.font = l.font;
    tw = Math.max(tw, Math.min(maxW, g.measureText(l.t).width));
  }
  const w = Math.min(LABEL_W, Math.max(LABEL_MIN_W, Math.ceil(x + tw + 26)));
  g.fillStyle = 'rgba(6, 10, 18, 0.7)';
  roundRect(g, 0, 0, w, h, 16);
  g.fill();
  g.fillStyle = item.color;
  roundRect(g, 0, 0, 10, h, 5);
  g.fill();
  const ys = lines.length > 1 ? [h * 0.31, h * 0.73] : [h / 2 + 2];
  for (let i = 0; i < lines.length && i < 2; i++) {
    g.font = lines[i].font;
    g.fillStyle = lines[i].color;
    fitDraw(g, lines[i].t, x, ys[i], maxW);
  }
  return w;
}

// An instruction's text: "key line\nthe rest" (a serve hint) as its parts.
export function instructionParts(text) {
  const s = String(text || '');
  const i = s.indexOf('\n');
  return i < 0 ? { key: s, body: '' } : { key: s.slice(0, i), body: s.slice(i + 1) };
}

// An instruction on the HINT_H canvas: the key line big (up to two lines),
// the rest under it (up to four), on the caption's backing with its accent
// bar. Returns the lines drawn (tests).
export function paintInstruction(g, { key, body }, color) {
  const F = CALLOUT.font;
  const h = HINT_H;
  g.clearRect(0, 0, HINT_W, h);
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(6, 10, 18, 0.78)';
  roundRect(g, 0, 0, HINT_W, h, 18);
  g.fill();
  g.fillStyle = color;
  roundRect(g, 0, 0, 10, h, 5);
  g.fill();
  const x = 30;
  const maxW = HINT_W - x - 24;
  g.font = `800 ${F.key}px ${FONT}`;
  g.fillStyle = color;
  const keys = wrapLines(g, key, maxW, 2);
  g.font = `600 ${F.body}px ${FONT}`;
  const rest = body ? wrapLines(g, body, maxW, keys.length > 1 ? 3 : 4) : [];
  const KL = F.key + 6;
  const BL = F.body + 6;
  const total = keys.length * KL + (rest.length ? 8 + rest.length * BL : 0);
  let y = Math.max(14, (h - total) / 2) + KL / 2;
  g.font = `800 ${F.key}px ${FONT}`;
  g.fillStyle = color;
  for (const l of keys) {
    fitDraw(g, l, x, y, maxW);
    y += KL;
  }
  y += 8 - KL / 2 + BL / 2;
  g.font = `600 ${F.body}px ${FONT}`;
  g.fillStyle = COLORS.body;
  for (const l of rest) {
    fitDraw(g, l, x, y, maxW);
    y += BL;
  }
  return { keys, rest };
}

// ------------------------------------------------------------------ cards --
//
// A card is drawn on the card canvas (512 px wide, 0.96 m at 2.2 m) in one
// of three layouts, all on the same dark backing with the accent bar on the
// left, a capitals kicker (sub) and the title:
//   facts    (the match intro) a label column and a value after it;
//   compare  (the set break: rows with two values) the two names over the
//            columns, each row's label in the middle, the values at the
//            edges and a pair of bars under it, growing out from the
//            centre, the better value of the pair in full white;
//   hero     (practice: card.hero) the first row as one big number, the
//            others as tiles beside it.
// card: {title, sub, cols: [nameA, nameB], rows: [[label, a, b?, better?,
// barA?, barB?]], footer?, hero?, transient?} where better is 'high'
// (default) | 'low' | 'none'. A transient card (the set break) is dropped
// like a call if a point starts before it could be read; the others wait.
// The card's height follows its rows (the mesh shows the drawn part only).
//
// The end-of-match screen (card.kind 'final') has its own 1024 px canvas
// on a 1.3 m plane 1.9 m away (FINAL): a winner banner, the final score by
// set (tiebreak points small), a line of facts, the two players' comparison
// rows with bars, and the actions waiting for you as key chips.
export const CARD_GRID = Object.freeze({ x: 24, colA: 372, colB: 488, rowY: 122, rowH: 31, headY: 94, factX: 196 });
// (round 9: the row's label 24 px, 1.12 deg; its values 26 px, 1.22 deg; the names over the columns `name` 22 px, 1.03 deg)
export const COMPARE = Object.freeze({ headY: 100, rowY: 136, rowH: 46, label: 24, value: 26, name: 22, bar: 5, barMax: 150 });
// Round 9 final pass (review): the end screen was up to 49 deg tall (+18.5
// to -30.5 deg: eleven rows, then the advice and the actions under them,
// below a comfortable -25 deg). Now five stat rows (presenter.js FINAL_ROWS:
// the rest on Your session › Details), the actions directly under the score,
// the advice under them (wrapped to two lines, never condensed), then the
// stats and, at the foot, the facts line: at its longest (advice, two rows
// of actions) <= `maxH` px, 40 deg, centred `dropDeg` below the eyes:
// +15 .. -25 deg.
export const FINAL = Object.freeze({
  w: 1024,
  h: 1408, // the canvas (round 8: room for the bigger actions under eleven stat rows; round 9: and the 45 px rows); the mesh shows the drawn part
  width: 1.3, // m
  dist: 1.9, // m from the head
  dropDeg: 5, // its centre below eye level (final pass: was 6)
  maxH: 1088, // px: 2 x atan(maxH x width / w / 2 / dist) = 40 deg (final pass)
  // (last pass: still crammed with eight rows. Five at most, `gap` px at least between the groups (score,
  // actions, advice, stats, facts), up to `gapMax` where the card is short of maxH)
  maxRows: 5,
  gap: 16,
  gapMax: 26,
  banner: 132,
  scoreRow: 58,
  rowH: 66,
  rowMax: 74, // (a card without the advice)
  adviceLine: 48, // (final pass) the advice's line, two at most
  factsH: 46,
  headH: 58, // the rule over the stats and the names under it
  foot: 20,
  // round 8: the actions and their key chips 46 px (1.25 deg), as the
  // tournament's (TOUR_FINAL). Round 9 (0.0272 deg a px): the names, the
  // facts line and the stats rows 45 px (1.22 deg), the kickers, the names
  // over the stats and a tiebreak's points 38 px (1.03 deg)
  font: { kicker: 38, banner: 72, name: 45, games: 46, tiebreak: 38, facts: 45, head: 38, label: 45, value: 45, key: 46, action: 46 },
  actionsH: 84, // (final pass: was 92; the chip 60 px for its 46 px key)
});
// A tournament match's lines on the end screen (card.tourLines: its kicker,
// the next-match line and the actions, src/ui/tournamentCards.js
// endCardFields): at the tournament panels' size, 46 px on this 1024 px
// canvas, 1.3 m at 1.9 m = 1.25 deg cap height (the brief's >= 1.2 deg), the
// facts line in full white; the words are cut to fit, the type never shrinks.
export const TOUR_FINAL = Object.freeze({ kicker: 46, facts: 46, key: 46, action: 46, actionsH: 84 });
// the two players' colours on the end screen's bars and score
export const SIDE_COLORS = Object.freeze({ near: COLORS.accent, far: '#9ec5ff' });

function cardBacking(g, ch, color) {
  // (round 9) layout px to the canvas's own: a canvas CARD_SCALE x the layout
  if (g.setTransform && g.canvas && g.canvas.width === W * CARD_SCALE) g.setTransform(CARD_SCALE, 0, 0, CARD_SCALE, 0, 0);
  g.clearRect(0, 0, W, H);
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(6, 10, 18, 0.84)';
  roundRect(g, 0, 0, W, ch, 16);
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = COLORS.panelEdge;
  roundRect(g, 1, 1, W - 2, ch - 2, 15);
  g.stroke();
  g.fillStyle = color;
  roundRect(g, 0, 0, 10, ch, 5);
  g.fill();
}

function cardHead(g, card, color) {
  const F = CALLOUT.font;
  const G = CARD_GRID;
  g.textAlign = 'left';
  g.fillStyle = COLORS.muted;
  g.font = `800 ${F.cardSub}px ${FONT}`;
  if (card.sub) fitDraw(g, String(card.sub).toUpperCase(), G.x, 24, W - G.x - 20);
  g.fillStyle = color;
  g.font = `900 ${F.cardTitle}px ${FONT}`;
  fitDraw(g, String(card.title || '').toUpperCase(), G.x, 56, W - G.x - 20);
  g.fillStyle = COLORS.rule;
  g.fillRect(G.x, 78, W - G.x - 20, 2);
}

// The footer's lines: its actions, one a line ("A / X  another round · B /
// Y › Match › Pattern" is two), so each reads at the footer's size (round 8).
export const footerLines = (footer) => String(footer || '').split(/\s+·\s+/).map((x) => x.trim()).filter(Boolean);
const footerH = (card) => (card.footer ? footerLines(card.footer).length * FOOTER_LINE + 14 : 0);
function cardFooter(g, card, ch) {
  if (!card.footer) return;
  const lines = footerLines(card.footer);
  const fh = footerH(card);
  const fy = ch - fh;
  g.fillStyle = 'rgba(255,255,255,0.07)';
  g.fillRect(10, fy, W - 10, fh - 6);
  g.font = `800 ${CALLOUT.font.cardFooter}px ${FONT}`;
  g.fillStyle = COLORS.body;
  for (let i = 0; i < lines.length; i++) fitDraw(g, lines[i].replace(/\s+/g, ' '), G_FOOTER_X, fy + 4 + FOOTER_LINE / 2 + i * FOOTER_LINE, W - G_FOOTER_X - 20, 'left');
}
const G_FOOTER_X = 24;

// Which of a pair is better: > 0 a, < 0 b, 0 neither.
export function better(a, b, rule = 'high') {
  const na = typeof a === 'number' ? a : parseFloat(a);
  const nb = typeof b === 'number' ? b : parseFloat(b);
  if (rule === 'none' || !Number.isFinite(na) || !Number.isFinite(nb) || na === nb) return 0;
  return rule === 'low' ? nb - na : na - nb;
}

const isPaired = (rows) => rows.some((r) => r.length > 2 && r[2] !== undefined && r[2] !== null);
const cardLayout = (card) => (card.kind === 'final' ? 'final' : card.hero ? 'hero' : isPaired(card.rows || []) ? 'compare' : 'facts');

function paintCard(g, card, color = COLORS.accent) {
  const layout = cardLayout(card);
  const ch = cardHeight(card);
  cardBacking(g, ch, color);
  cardHead(g, card, color);
  if (layout === 'hero') paintHero(g, card, color);
  else if (layout === 'compare') paintCompareCard(g, card);
  else paintFacts(g, card);
  cardFooter(g, card, ch);
}

// the match intro: labels in a narrow column, values left-aligned after them
function paintFacts(g, card) {
  const F = CALLOUT.font;
  const G = CARD_GRID;
  let y = G.headY + 4;
  for (const [label, a] of card.rows || []) {
    g.textAlign = 'left';
    g.font = `600 ${F.cardRow}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    fitDraw(g, String(label), G.x, y, G.factX - G.x - 12);
    g.font = `800 ${F.cardRow}px ${FONT}`;
    g.fillStyle = COLORS.ink;
    fitDraw(g, String(a), G.factX, y, W - G.factX - 20);
    y += G.rowH;
  }
}

// Two players' rows, broadcast style: values at the edges, the label in the
// middle, twin bars growing out from the centre under it.
// L: {x0, x1 (the drawable span), y (first row's centre), rowH, label, value,
// bar, barMax, gap (between the two bars)}
function paintCompareRows(g, rows, L, colors = SIDE_COLORS) {
  const cx = (L.x0 + L.x1) / 2;
  let y = L.y;
  let odd = false;
  for (const r of rows) {
    // (third audit) every other row on a paler band, so a line of numbers is followed across
    if (L.bands && (odd = !odd)) {
      g.fillStyle = 'rgba(255,255,255,0.055)';
      roundRect(g, L.x0 - 18, y - L.rowH / 2 + 1, L.x1 - L.x0 + 36, L.rowH - 2, 8);
      g.fill();
    }
    const [label, a, b, rule = 'high'] = r;
    const ba = Number(r[4] ?? (typeof a === 'number' ? a : parseFloat(a))) || 0;
    const bb = Number(r[5] ?? (typeof b === 'number' ? b : parseFloat(b))) || 0;
    const cmp = better(r[4] ?? a, r[5] ?? b, rule);
    // (the end screen's bands: the bar 3 px off the band's foot, the words in the middle of what is over it)
    const by = L.bands ? y + L.rowH / 2 - 4 - L.bar : y + L.rowH * 0.34 - L.bar / 2;
    const ty = L.bands ? (y - L.rowH / 2 + 1 + by) / 2 + CAP_MID * L.value : y - L.rowH * 0.13;
    g.font = `800 ${L.label}px ${FONT}`;
    g.fillStyle = COLORS.body;
    fitDraw(g, String(label), cx, ty, (L.x1 - L.x0) * 0.58, 'center');
    g.font = `900 ${L.value}px ${FONT}`;
    g.fillStyle = cmp >= 0 ? COLORS.ink : COLORS.muted;
    fitDraw(g, String(a), L.x0, ty, (L.x1 - L.x0) * 0.2, 'left');
    g.fillStyle = cmp <= 0 ? COLORS.ink : COLORS.muted;
    fitDraw(g, String(b), L.x1, ty, (L.x1 - L.x0) * 0.2, 'right');
    // the bars: each side's share of the larger value
    const max = Math.max(ba, bb, 1e-9);
    g.fillStyle = COLORS.track;
    g.fillRect(cx - L.gap / 2 - L.barMax, by, L.barMax, L.bar);
    g.fillRect(cx + L.gap / 2, by, L.barMax, L.bar);
    const wa = ba > 0 ? Math.max(L.bar, (L.barMax * ba) / max) : 0;
    const wb = bb > 0 ? Math.max(L.bar, (L.barMax * bb) / max) : 0;
    g.globalAlpha = cmp >= 0 ? 1 : 0.55;
    g.fillStyle = colors.near;
    g.fillRect(cx - L.gap / 2 - wa, by, wa, L.bar);
    g.globalAlpha = cmp <= 0 ? 1 : 0.55;
    g.fillStyle = colors.far;
    g.fillRect(cx + L.gap / 2, by, wb, L.bar);
    g.globalAlpha = 1;
    y += L.rowH;
  }
  return y;
}

function paintCompareCard(g, card) {
  const C = COMPARE;
  const G = CARD_GRID;
  const cols = card.cols || ['', ''];
  const x0 = G.x + 4;
  const x1 = W - 22;
  // the names over the columns, each with its colour's dot
  g.font = `800 ${C.name}px ${FONT}`;
  g.fillStyle = SIDE_COLORS.near;
  g.beginPath();
  g.arc(x0 + 6, C.headY, 6, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = COLORS.ink;
  fitDraw(g, String(cols[0]).toUpperCase(), x0 + 20, C.headY, (x1 - x0) / 2 - 40, 'left');
  g.fillStyle = SIDE_COLORS.far;
  g.beginPath();
  g.arc(x1 - 6, C.headY, 6, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = COLORS.ink;
  fitDraw(g, String(cols[1]).toUpperCase(), x1 - 20, C.headY, (x1 - x0) / 2 - 40, 'right');
  const rows = (card.rows || []).filter((r) => r[2] !== undefined && r[2] !== null);
  const y = paintCompareRows(g, rows, { x0, x1, y: C.rowY, rowH: C.rowH, label: C.label, value: C.value, bar: C.bar, barMax: C.barMax, gap: 12 });
  // a single-value row (e.g. the longest rally) as a line under the pairs
  const singles = (card.rows || []).filter((r) => r[2] === undefined || r[2] === null);
  let sy = y - C.rowH / 2 + 18;
  for (const [label, a] of singles) {
    g.font = `600 ${C.label}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    fitDraw(g, `${label}  `, x0, sy, 260, 'left');
    g.font = `900 ${C.value}px ${FONT}`;
    g.fillStyle = COLORS.ink;
    fitDraw(g, String(a), x1, sy, 120, 'right');
    sy += 34;
  }
}

// Practice: the first row as a big number, the others as tiles.
export const HERO = Object.freeze({ top: 96, h: 150, value: 92, label: 22, tileValue: 34, tileLabel: 20, tileMin: 40, tileGap: 6 });
// (round 9) the hero block's height: room for every tile at tileMin px (five tiles overflowed their 24 px rows)
export const heroHeight = (card) => {
  const n = Math.max(1, (card.rows || []).length - 1);
  return Math.max(HERO.h, n * HERO.tileMin + (n - 1) * HERO.tileGap);
};
function paintHero(g, card, color) {
  const R = card.rows || [];
  const G = CARD_GRID;
  const top = HERO.top;
  if (!R.length) return;
  const [label, value] = R[0];
  const hh = heroHeight(card);
  // the hero tile
  const hw = 196;
  g.fillStyle = 'rgba(255,255,255,0.06)';
  roundRect(g, G.x, top, hw, hh, 14);
  g.fill();
  g.textAlign = 'center';
  g.font = `900 ${HERO.value}px ${FONT}`;
  g.fillStyle = color;
  fitDraw(g, String(value), G.x + hw / 2, top + hh / 2 - 11, hw - 24, 'center');
  g.font = `800 ${HERO.label}px ${FONT}`;
  g.fillStyle = COLORS.muted;
  fitDraw(g, String(label).toUpperCase(), G.x + hw / 2, top + hh - 26, hw - 20, 'center');
  // the other numbers, stacked beside it
  const tx = G.x + hw + 14;
  const tw = W - 20 - tx;
  const n = Math.max(1, R.length - 1);
  const th = (hh - (n - 1) * HERO.tileGap) / n;
  for (let i = 1; i < R.length; i++) {
    const y = top + (i - 1) * (th + HERO.tileGap);
    g.fillStyle = 'rgba(255,255,255,0.045)';
    roundRect(g, tx, y, tw, th, 12);
    g.fill();
    // the value first: the label gets what is left
    g.font = `900 ${HERO.tileValue}px ${FONT}`;
    const vw = Math.min(150, g.measureText(String(R[i][1])).width);
    g.fillStyle = COLORS.ink;
    fitDraw(g, String(R[i][1]), tx + tw - 14, y + th / 2 + 1, 150, 'right');
    g.font = `600 ${HERO.tileLabel + 2}px ${FONT}`;
    g.fillStyle = COLORS.muted;
    fitDraw(g, String(R[i][0]), tx + 14, y + th / 2, tw - 14 - vw - 14 - 12, 'left');
  }
}

// The card's drawn height for its rows (and footer), at most the canvas.
export function cardHeight(card) {
  const layout = cardLayout(card);
  if (layout === 'final') return finalHeight(card);
  const rows = card.rows || [];
  let body;
  if (layout === 'hero') body = HERO.top + heroHeight(card) + 18;
  else if (layout === 'compare') {
    const singles = rows.filter((r) => r[2] === undefined || r[2] === null).length;
    body = COMPARE.rowY + (rows.length - singles - 0.5) * COMPARE.rowH + singles * 34 + 14;
  } else body = CARD_GRID.headY + 4 + Math.max(0, rows.length - 0.5) * CARD_GRID.rowH + 12;
  return Math.min(H, Math.ceil(body + footerH(card)));
}

// ------------------------------------------------------------ end screen --

// card: {kind: 'final', banner ('YOU WIN'), kicker, winner ('near' | 'far'),
// cols: [nameNear, nameFar], sets: [[near, far]...], tiebreaks: [[near,
// far] | undefined...], facts (one line), rows (as compare), actions:
// [[key, label]...], color, lost (you lost: a quieter banner)}
// The actions waiting on a card, as key chips (round 8): the first, what a
// trigger or A / X does (its key OK_KEY: main.js takes the trigger as the
// OK on every waiting card), on a row of its own the card's width; the rest
// side by side on a row under it. The tournament panels use the same
// (src/ui/tournamentCards.js).
export const OK_KEY = 'Trigger or A / X';
export const ACTION_GAP = 14; // px between the two rows
export const actionRows = (acts) => (acts && acts.length > 1 ? 2 : acts && acts.length ? 1 : 0);
// the chips' block height (px), rows of rowH
export const actionsBlockH = (acts, rowH) => {
  const r = actionRows(acts);
  return r ? r * rowH + (r - 1) * ACTION_GAP : 0;
};
// action i of n: [x, y offset, width] in a block x0..x0 + width, rows of rowH
export function actionSlot(i, n, x0, width, rowH, gap = 20) {
  if (i === 0) return [x0, 0, width];
  const m = n - 1;
  const w = (width - gap * (m - 1)) / m;
  return [x0 + (i - 1) * (w + gap), rowH + ACTION_GAP, w];
}

// Top to bottom: the banner, the score, the actions, the advice (two lines' room), the names over the stats,
// the stats, the facts. The groups stand `gap` px apart or more; what is left under maxH goes to the gaps, then the rows
function finalLayout(card) {
  const F = FINAL;
  const acts = card.actions || [];
  const rows = Math.min((card.rows || []).length, F.maxRows);
  const actsH = acts.length ? actionsBlockH(acts, card.tourLines ? TOUR_FINAL.actionsH : F.actionsH) : 0;
  const adviceH = card.advice ? 2 * F.adviceLine : 0;
  const factsH = card.facts ? F.factsH : 0;
  const groups = 2 + !!actsH + !!adviceH + !!factsH; // each with a gap over it
  const head = F.banner + 2 * F.scoreRow + actsH + adviceH + F.headH + factsH + F.foot;
  const rowH = Math.max(F.rowH, Math.min(F.rowMax, Math.floor((F.maxH - head - groups * F.gapMax) / Math.max(1, rows))));
  const solid = head + rows * rowH;
  const gap = Math.max(F.gap, Math.min(F.gapMax, Math.floor((F.maxH - solid) / groups)));
  const scoreY = F.banner + gap; // the first score row's top
  const actionsY = scoreY + 2 * F.scoreRow + gap;
  let y = actionsY + (actsH ? actsH + gap : 0);
  const adviceY = y + F.adviceLine / 2; // the first line's centre
  if (adviceH) y += adviceH + gap;
  const ruleY = y;
  const headY = y + 33; // the names' centre
  const top = y + F.headH; // the first row's top
  y = top + rows * rowH + (factsH ? gap : 0);
  const factsY = y + F.factsH / 2;
  return { scoreY, factsY, ruleY, headY, rowsY: top + rowH / 2, rowH, rows, gap, adviceY, actionsY, h: Math.min(F.h, Math.ceil(y + factsH + F.foot)) };
}
export const finalRowsDrawn = (card) => finalLayout(card).rows;
// Text centred by its capitals: 'middle' centres the font's em box, whose capitals stand this much (x the
// size) above the middle
const CAP_MID = 0.067;
export const finalHeight = (card) => finalLayout(card).h;

function paintFinal(g, card) {
  const F = FINAL;
  const T = card.tourLines ? TOUR_FINAL : null;
  const FS = T ? { ...F.font, kicker: T.kicker, facts: T.facts, key: T.key, action: T.action } : F.font;
  const actionsH = T ? T.actionsH : F.actionsH;
  const chipPad = 12; // (the key chip's inset, top and bottom)
  const Wf = F.w;
  const L = finalLayout(card);
  const color = card.color || COLORS.accent;
  const lost = !!card.lost;
  g.clearRect(0, 0, Wf, F.h);
  g.textBaseline = 'middle';
  // the backing
  g.fillStyle = 'rgba(6, 10, 18, 0.92)';
  roundRect(g, 0, 0, Wf, L.h, 32);
  g.fill();
  g.lineWidth = 3;
  g.strokeStyle = COLORS.panelEdge;
  roundRect(g, 1.5, 1.5, Wf - 3, L.h - 3, 31);
  g.stroke();
  // the banner: the winner in the tone colour (yours) or a deep slate
  g.save();
  roundRect(g, 0, 0, Wf, L.h, 32);
  g.clip();
  const band = g.createLinearGradient(0, 0, Wf, F.banner);
  if (lost) {
    band.addColorStop(0, '#2a3548');
    band.addColorStop(1, '#1a2232');
  } else {
    band.addColorStop(0, color);
    band.addColorStop(1, mix(color, '#7fa01a', 0.35));
  }
  g.fillStyle = band;
  g.fillRect(0, 0, Wf, F.banner);
  g.restore();
  const ink = lost ? COLORS.ink : COLORS.accentInk;
  const iconX = 92;
  drawTrophy(g, iconX, F.banner / 2 + 3, 46, ink, lost);
  g.textAlign = 'left';
  g.font = `800 ${FS.kicker}px ${FONT}`;
  g.fillStyle = lost ? COLORS.muted : 'rgba(16, 22, 10, 0.72)';
  fitDraw(g, String(card.kicker || '').toUpperCase(), 160, T ? 35 : 33, Wf - 200);
  g.font = `900 ${FS.banner}px ${FONT}`;
  g.fillStyle = ink;
  fitDraw(g, String(card.banner || card.title || '').toUpperCase(), 158, T ? 96 : 94, Wf - 200);

  // the final score, one row per player
  const sets = card.sets || [];
  const tbs = card.tiebreaks || [];
  const colW = 78;
  const setsX = Wf - 56 - sets.length * colW; // the first set column's left edge
  const names = card.cols || ['', ''];
  for (let p = 0; p < 2; p++) {
    const side = p === 0 ? 'near' : 'far';
    const y = L.scoreY + p * F.scoreRow;
    const cy = y + F.scoreRow / 2;
    g.fillStyle = p === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.025)';
    g.fillRect(40, y + 3, Wf - 80, F.scoreRow - 6);
    // the player's colour, and a tick for the winner
    g.fillStyle = SIDE_COLORS[side];
    g.fillRect(40, y + 3, 8, F.scoreRow - 6);
    const won = card.winner === side;
    g.textAlign = 'left';
    g.font = `${won ? 900 : 700} ${FS.name}px ${FONT}`;
    g.fillStyle = won ? COLORS.ink : COLORS.muted;
    const nameMax = setsX - 70 - 64 - 20;
    const k = fitDraw(g, String(names[p]).toUpperCase(), 70, cy + CAP_MID * FS.name, nameMax);
    if (won) {
      const nw = Math.min(nameMax, g.measureText(String(names[p]).toUpperCase()).width * k);
      drawTick(g, 70 + nw + 30, cy, 15, COLORS.good);
    }
    for (let s = 0; s < sets.length; s++) {
      const mine = sets[s][p];
      const theirs = sets[s][1 - p];
      const x = setsX + s * colW + colW / 2;
      g.textAlign = 'center';
      g.font = `900 ${FS.games}px ${FONT}`;
      g.fillStyle = mine > theirs ? COLORS.ink : COLORS.faint;
      g.fillText(String(mine), x - 6, cy + CAP_MID * FS.games);
      const tb = tbs[s];
      if (tb && mine < theirs) {
        // the loser's tiebreak points, small and raised (7–6 with 5 → 6⁵)
        g.font = `800 ${FS.tiebreak}px ${FONT}`;
        g.fillStyle = COLORS.muted;
        g.textAlign = 'left';
        g.fillText(String(tb[p]), x + 12, cy - 9);
      }
    }
  }
  // facts, at the card's foot: the longest rally, where, who (a tournament's: what is next)
  g.textAlign = 'center';
  g.font = `${T ? 800 : 600} ${FS.facts}px ${FONT}`;
  g.fillStyle = T ? COLORS.ink : COLORS.muted;
  if (card.facts) fitDraw(g, String(card.facts), Wf / 2, L.factsY + CAP_MID * FS.facts, Wf - 120, 'center');
  g.fillStyle = COLORS.rule;
  g.fillRect(40, L.ruleY, Wf - 80, 2);

  // the comparison
  const x0 = 56;
  const x1 = Wf - 56;
  g.font = `800 ${FS.head}px ${FONT}`;
  for (let p = 0; p < 2; p++) {
    const side = p === 0 ? 'near' : 'far';
    const x = p === 0 ? x0 : x1;
    g.fillStyle = SIDE_COLORS[side];
    g.beginPath();
    g.arc(p === 0 ? x + 8 : x - 8, L.headY, 8, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = COLORS.ink;
    fitDraw(g, String(names[p]).toUpperCase(), p === 0 ? x + 28 : x - 28, L.headY, 270, p === 0 ? 'left' : 'right');
  }
  g.font = `800 ${F.font.kicker}px ${FONT}`;
  g.fillStyle = COLORS.faint;
  fitDraw(g, 'MATCH STATS', Wf / 2, L.headY, 260, 'center');
  paintCompareRows(g, (card.rows || []).slice(0, L.rows), { x0, x1, y: L.rowsY, rowH: L.rowH, label: FS.label, value: FS.value, bar: 4, barMax: 300, gap: 16, bands: true });

  if (card.advice) {
    // (final pass) wrapped to two lines, never condensed (a one-line advice in the middle of its room)
    g.font = `800 ${FS.facts}px ${FONT}`;
    g.fillStyle = COLORS.accent;
    const lines = wrapLines(g, String(card.advice), Wf - 80, 2);
    const y0 = lines.length > 1 ? L.adviceY : L.adviceY + F.adviceLine / 2;
    for (let i = 0; i < lines.length; i++) fitDraw(g, lines[i], Wf / 2, y0 + i * F.adviceLine, Wf - 80, 'center');
  }
  // the actions waiting for you
  const acts = card.actions || [];
  if (acts.length) {
    for (let i = 0; i < acts.length; i++) {
      const [key, label] = acts[i];
      const [ax, dy, aw] = actionSlot(i, acts.length, 40, Wf - 80, actionsH); // (round 8: the OK on a row of its own)
      const ay = L.actionsY + dy;
      g.fillStyle = i === 0 ? COLORS.accentSoft : 'rgba(255,255,255,0.07)';
      roundRect(g, ax, ay, aw, actionsH, 18);
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = i === 0 ? 'rgba(217, 242, 62, 0.55)' : COLORS.panelEdge;
      roundRect(g, ax + 1, ay + 1, aw - 2, actionsH - 2, 17);
      g.stroke();
      // the key, as a chip
      g.font = `900 ${FS.key}px ${FONT}`;
      const kw = g.measureText(key).width + 28;
      g.fillStyle = i === 0 ? COLORS.accent : 'rgba(255,255,255,0.18)';
      roundRect(g, ax + 16, ay + chipPad, kw, actionsH - 2 * chipPad, 10);
      g.fill();
      g.fillStyle = i === 0 ? COLORS.accentInk : COLORS.ink;
      g.textAlign = 'center';
      g.fillText(key, ax + 16 + kw / 2, ay + actionsH / 2 + 1);
      g.font = `800 ${FS.action}px ${FONT}`;
      g.fillStyle = COLORS.ink;
      fitDraw(g, String(label), ax + 16 + kw + 16, ay + actionsH / 2 + 1, aw - kw - 48, 'left');
    }
  }
}

// a #rrggbb colour mixed toward another
function mix(a, b, t) {
  const p = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
}

// Icons drawn with canvas strokes (no assets): a trophy, a tick.
export function drawTrophy(g, x, y, s, color, outline = false) {
  g.save();
  g.translate(x, y);
  g.lineWidth = s * 0.11;
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.strokeStyle = color;
  g.fillStyle = color;
  // the cup
  g.beginPath();
  g.moveTo(-s * 0.55, -s * 0.7);
  g.lineTo(s * 0.55, -s * 0.7);
  g.quadraticCurveTo(s * 0.55, s * 0.12, 0, s * 0.22);
  g.quadraticCurveTo(-s * 0.55, s * 0.12, -s * 0.55, -s * 0.7);
  g.closePath();
  if (outline) g.stroke();
  else g.fill();
  // the handles
  g.beginPath();
  g.arc(-s * 0.58, -s * 0.38, s * 0.26, Math.PI * 0.5, Math.PI * 1.5);
  g.moveTo(s * 0.58, -s * 0.64);
  g.arc(s * 0.58, -s * 0.38, s * 0.26, -Math.PI * 0.5, Math.PI * 0.5);
  g.stroke();
  // stem and base
  g.fillRect(-s * 0.07, s * 0.2, s * 0.14, s * 0.32);
  g.fillRect(-s * 0.38, s * 0.52, s * 0.76, s * 0.16);
  g.restore();
}

export function drawTick(g, x, y, s, color) {
  g.save();
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, s, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#0b1a0e';
  g.lineWidth = s * 0.27;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(x - s * 0.46, y + s * 0.04);
  g.lineTo(x - s * 0.12, y + s * 0.38);
  g.lineTo(x + s * 0.5, y - s * 0.35);
  g.stroke();
  g.restore();
}

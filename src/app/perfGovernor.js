// Frame-rate governor: keeps the headset at a frame rate it can hold, with
// no human tuning, and the desktop exhibition gentle on weak machines.
//
// Pure logic (no three.js, no DOM, no clock of its own), so it runs and is
// tested in Node. main.js feeds it one timestamp per frame and applies the
// tier it reports.
//
// Tiers (XR_TIERS, best first):
//   quality      90 Hz  framebuffer x1.0  fixed foveation 1    venue 'high'
//                (x1.1 / 0.75, then x1.2 / 0.5 once earned: QUALITY_LEVELS)
//   balanced     72 Hz  framebuffer x1.1  fixed foveation 1    venue 'high'
//   performance  72 Hz  framebuffer x1.0  fixed foveation 1    venue 'low'  2x MSAA
// Fixed foveation only lowers resolution at the edges of the lenses, where
// the optics blur anyway: it is the cheapest thing to give up.
//
// (polish pass 2) The first answer to missed frames is the viewport scale
// (VIEW_SCALE): the share of the eye buffer that is drawn, 1 -> 0.9 -> 0.8,
// inside the session and without a new layer (WebXR's dynamic viewport
// scaling, src/app/viewScale.js). Only at 0.8, on a browser without it, or
// when the frame's own JS time is what is late (a smaller picture would not
// help) does a tier step. See PerfGovernor.scale.
//
// (perf pass 3) Two things the game can do inside a session besides:
//   - whether pixels are the problem is measured, not assumed. When both scale
//     steps together took away less than PIXEL_TEST.cut of the late frames, the
//     picture goes back to full size, `notPixels` says so (the report's "not
//     pixel-limited") and the governor takes the other route: the light path,
//     a lower refresh rate, a lower tier. (It used to stay blurred at 0.8 with
//     every frame late: a session held up by draw calls or by the browser.)
//   - the light path (`light`, LIGHT; main.js applies it): 1 draws less (the
//     ground's shorter program, the small effects), 2 also does the frame's far
//     work every other frame. It is taken back after a clean spell, like the
//     scale and with the same growing waits, so it cannot go back and forth.
// The order (_remedy): the scale while pixels may be the problem; at a tier
// that still has a refresh rate to give, the tier (each frame gets 25 % more
// time); then the light path; then the tiers that are left. If the last tier
// is late too, the scale gets one more try: a GPU so far over that 0.8 changed
// nothing before may make it with everything else already lowered.
//
// (perf pass 4) The slow test (SLOW): a GPU or CPU 2-9 % over its budget misses that share of the
// frames, a steady stutter that no 1 s window shows as bad (more than 10 % late). So the late share of the
// last SLOW.windows windows is watched too: over SLOW.late, with late frames in most of them, is
// answered like two bad windows, by the same _remedy with the same growing waits. A window counts for
// at most lateFraction, so a hitch, a hiccup or a point's end cannot carry the sum. The one thing it does not do at
// once is step to a tier with no lower refresh rate when pixels were shown not to be the problem: a mild stutter
// that nothing helped is not worth a plainer venue from then on, unless that venue is what ends it.
//
// (perf pass 7) So that step is tried (TRIAL): when the slow test has gone on asking for a minute with nothing left to
// give, the tier steps on trial and the late frames of the next half minute decide. Fewer by TRIAL.cut:
// it stays, like any other step. Not: everything goes back, and it is not tried again this session. report() gives
// the tier before the trial until it is decided, so a session killed in between stores nothing.
//
// (perf pass 8) Clearly fewer draws (LIGHT.few) are the last answer, and they are only ever on trial: with that tier step,
// or by themselves at the last tier when the late frames go on with everything else given (there at once when the
// windows are bad, after the same minute when it is the slow test that asks). Kept, they come back like
// the rest of the light path after a clean spell, down to what the tier leaves out.
//
// (perf pass 7) What a step to Performance gives inside a session: LIGHT.least (the light venue's people, the whole
// crowd in one draw) from then on, never taken back below it, and the tier's smaller eye buffer as a viewport scale
// (tierScale: 1.0 / 1.1), unless pixels were shown not to matter. Only its 2x MSAA waits for the next session.
//
// How a step is judged (PerfGovernor.feed):
//   - every frame interval (from the XRFrame callback's own `time`, not
//     performance.now()) is compared with the session's current target
//     interval; one longer than 1.5x the target is a late frame (a frame the
//     compositor had to repeat or reproject).
//   - frames are counted in windows of 1 s. A window with more than 10 %
//     late frames is bad; two bad windows in a row step down one tier: a
//     sustained miss steps 2-3 s after it starts (round 6; the windows were
//     2.5 s, 5-7.5 s of missed frames before a step). One window needs 10 %
//     of its frames late (9 at 90 Hz), so single hitches and a short burst
//     (a GC, a point's end) never make a bad window, let alone two.
//   - main.js applies a step's refresh rate at once (the remedy: 72 Hz gives
//     each frame 13.9 ms instead of 11.1) and its stronger foveation (a
//     visible change at the edges of the view) only between points.
//   - intervals the game causes itself are not counted: the first 4 s of a
//     session (the browser's entry fade, the first frames' uploads; round 6:
//     4 s, was 3), anything during a fade and
//     the second after it (spawns, teleports, surface changes all happen
//     behind one), the pause menu, the session not 'visible' (system menu),
//     and gaps longer than 0.5 s (the app was not running).
//   - never a step up within a session (that oscillates). The lowest tier
//     that held is stored for the next session; a later session may start
//     one tier higher if the previous one ran >= 3 min with < 1 % late
//     frames (chooseStartTier / recordSession).
// The desktop uses the same class with criterion 'mean': a window whose
// average frame interval is over 33 ms steps the pixel ratio down
// (desktopTiers: 2 -> 1.5 -> 1).
//
// feed() does no allocation: counters, and a preallocated ring buffer of the
// recent intervals for snapshot(), which is only called for debugging.
//
// Round 8 (docs/dev/reports/vr.md, "Round 8: real-device hardening"):
//   - a first launch (nothing stored) starts at Balanced, not Quality: the
//     owner's first session judges the game, and the framebuffer scale can
//     only drop at the next session. A clean 3-minute session then probes
//     Quality (the step-up below); an explicit Graphics choice still wins;
//   - main.js asks for a step's lower refresh rate between points, like its
//     foveation (the rate switch mid-rally was a visible hitch);
//   - msaaPlan(): which way three r187 resolves the eye buffer's MSAA on this
//     session's layer, and what main.js does about the costly way (below).

export const XR_TIERS = Object.freeze([
  Object.freeze({ id: 'quality', label: 'Quality', hz: 90, fbScale: 1.0, foveation: 1, venue: 'high', msaa: 4 }),
  Object.freeze({ id: 'balanced', label: 'Balanced', hz: 72, fbScale: 1.1, foveation: 1, venue: 'high', msaa: 4 }),
  Object.freeze({ id: 'performance', label: 'Performance', hz: 72, fbScale: 1.0, foveation: 1, venue: 'low', msaa: 2 }),
]);

// (polish pass 2) What Quality draws, by what this headset has shown (perfState.quality, stored):
// it starts at level 0, whose pixels a second (532 M for both eyes at the 1680 x 1760 an eye assumed
// everywhere here) are within 3 % of Balanced's (515 M), so a headset that holds Balanced is asked
// for a faster screen, not for more pixels. Each session of 3 minutes at Quality with under 1 % late
// frames and the viewport never lowered earns the next level (644 M, 766 M); one that had to step or
// shrink loses one (recordQuality). docs/dev/reports/perf.md "Tier defaults" has the arithmetic.
export const QUALITY_LEVELS = Object.freeze([
  Object.freeze({ fbScale: 1.0, foveation: 1 }),
  Object.freeze({ fbScale: 1.1, foveation: 0.75 }),
  Object.freeze({ fbScale: 1.2, foveation: 0.5 }),
]);
// A tier as this headset has earned it (level: 0-2, Quality only).
export function earnedTier(tier, level = 0) {
  if (tier.id !== 'quality') return tier;
  const q = QUALITY_LEVELS[Math.max(0, Math.min(QUALITY_LEVELS.length - 1, level | 0))];
  return { ...tier, fbScale: q.fbScale, foveation: q.foveation };
}

// The viewport scale (see PerfGovernor): the levels; the clean time (windows with at most `clean`
// late frames, s) before one step up, doubled at every step down of the session and doubled again
// when the step down comes within `trial` s of a step up (it could not hold it): over a session the
// waits grow 60, 120 (240), ... s, so the picture cannot go back and forth. cpuShare: a window whose
// frames' own JS time averages over this share of the frame budget is not the GPU's: no scaling.
// maxWait: a step down asked for in a rally waits this long (s) for the point's end, then comes anyway
// (0.9 is 10 % fewer pixels a side: a softer picture, no hitch); steps up only between points.
export const VIEW_SCALE = Object.freeze({ levels: Object.freeze([1, 0.9, 0.8]), raiseAfter: 60, trial: 60, clean: 0.02, cpuShare: 0.8, maxWait: 3 });

// (perf pass 3) Both scale steps cut the late frames by less than this share: pixels are not the problem.
// mildCut: the share the slow test asks for (perf pass 4): 36 % fewer pixels end a GPU's few per cent over its
// budget outright, and a few per cent of late frames in 14 s vary by a fifth on their own.
export const PIXEL_TEST = Object.freeze({ cut: 0.2, mildCut: 0.5 });
// (perf pass 4) The slow test (the header): over `sure` of the frames of `windows` seconds, or over `late`
// for as many seconds again (random misses at 1.5-2 % pass 3 % now and then, but do not stay there),
// `spread` of the seconds with a late frame in them.
export const SLOW = Object.freeze({ windows: 14, late: 0.03, sure: 0.037, spread: 0.7 });
// (perf pass 7) A tier step on trial (the header): after `after` s of a slow test with nothing left to answer it
// (asked again within `gap` s each time), judged over `windows` seconds; kept when the late share fell by `cut`.
export const TRIAL = Object.freeze({ after: 60, gap: 90, windows: 28, cut: 0.35 });
// The light path's levels (PerfGovernor.light). least: only with a tier step (perf pass 7); few: only on trial (perf pass 8).
export const LIGHT = Object.freeze({ off: 0, draw: 1, work: 2, least: 3, few: 4 });

// Round 9 (docs/dev/reports/perf.md "Governor"): what the newer extras cost
// at each tier (tierFx). racketShadow: your racket's shadow on the court (a
// transparent quad's fill under your swing); confetti: the share of the
// champion's confetti drawn (overlapping transparent quads right in front of
// you). The Performance tier drops the first and halves the second; the
// presenter applies a change between points (Presenter.setTierFx). The
// footsteps (equal-power voices, src/audio/audio.js) and the swing cue's ring
// (in the ball's own draw) cost too little to switch.
// (polish pass 2, the venue) venueExtras: what the full venue adds over the light one the
// Performance tier builds (its venue 'low', which the world reads as `quality`): the near crowd's
// rigged figure, the skyline in the sky shader, the concourse's columns and parapet, the crowd's head
// pitch; the Performance tier keeps its old cost. The shade lift, the partners' boards (atlas texels),
// the silhouette shadow (the same quad and texture) and the ball's rim cost nothing to switch.
// (polish pass 2) impactFx: the impact effects' share (src/world/impactFx.js: the main layer of each
// event only, dimmer, at 0.5).
export const TIER_FX = Object.freeze({
  quality: Object.freeze({ racketShadow: true, confetti: 1, impactFx: 1, venueExtras: true }),
  balanced: Object.freeze({ racketShadow: true, confetti: 1, impactFx: 1, venueExtras: true }),
  performance: Object.freeze({ racketShadow: false, confetti: 0.5, impactFx: 0.5, venueExtras: false }),
});
export const tierFx = (id) => TIER_FX[id] || TIER_FX.quality;

export const tierIndex = (id, tiers = XR_TIERS) => Math.max(0, tiers.findIndex((t) => t.id === id));

// The desktop pixel-ratio ladder for a screen with this devicePixelRatio:
// the screen's own ratio capped at 2, then 1.5 and 1 where they are lower.
export function desktopTiers(devicePixelRatio = 1) {
  const cap = Math.min(2, Math.max(1, Number(devicePixelRatio) || 1));
  const out = [{ id: `${cap}x`, pixelRatio: cap }];
  for (const r of [1.5, 1]) if (r < cap - 1e-6) out.push({ id: `${r}x`, pixelRatio: r });
  return Object.freeze(out.map((t) => Object.freeze(t)));
}

// The explicit graphics setting on the desktop ladder.
export function desktopTierFor(graphics, tiers) {
  if (graphics === 'performance') return tiers.length - 1;
  if (graphics === 'balanced') {
    const i = tiers.findIndex((t) => t.pixelRatio <= 1.5 + 1e-6);
    return i < 0 ? tiers.length - 1 : i;
  }
  return 0;
}

// A tier with the URL switches (?hz= ?fbscale= ?foveation= ?quality=) on top.
// overrides: {hz, fbScale, foveation, venue}, each null when not given.
export function effectiveTier(tier, overrides = {}) {
  const o = overrides || {};
  return {
    id: tier.id,
    label: tier.label,
    hz: o.hz ?? tier.hz,
    fbScale: o.fbScale ?? tier.fbScale,
    foveation: o.foveation ?? tier.foveation,
    venue: o.venue ?? tier.venue,
    msaa: tier.msaa,
  };
}

export const XR_GOVERNOR = Object.freeze({ windowSeconds: 1, warmup: 4, lateFactor: 1.5, lateFraction: 0.1, windowsToStep: 2, settle: 1, gapMs: 500 });
export const DESKTOP_GOVERNOR = Object.freeze({ criterion: 'mean', windowSeconds: 3, warmup: 3, meanLimitMs: 33.3, windowsToStep: 2, settle: 2, gapMs: 500 });

export class PerfGovernor {
  // tiers: best first. tier: the starting index. auto: false only measures.
  constructor({
    tiers = XR_TIERS,
    tier = 0,
    auto = true,
    criterion = 'late', // 'late': fraction of late frames; 'mean': average interval
    windowSeconds = 2.5,
    warmup = 3,
    lateFactor = 1.5,
    lateFraction = 0.1,
    meanLimitMs = 33.3,
    windowsToStep = 2,
    settle = 1, // s not counted after a step (the new rate / ratio settles)
    gapMs = 500,
    capacity = 512,
    scales = null, // VIEW_SCALE, or null: no viewport scaling (the desktop)
  } = {}) {
    this.tiers = tiers;
    this.index = Math.min(tiers.length - 1, Math.max(0, tier | 0));
    this.auto = auto;
    this.criterion = criterion;
    this.windowMs = windowSeconds * 1000;
    this.warmupMs = warmup * 1000;
    this.lateFactor = lateFactor;
    this.lateFraction = lateFraction;
    this.meanLimitMs = meanLimitMs;
    this.windowsToStep = windowsToStep;
    this.settleMs = settle * 1000;
    this.gapMs = gapMs;
    // (perf pass 4) the last SLOW.windows windows: late frames (at most lateFraction of each) and frames
    this._slowLate = new Float32Array(SLOW.windows);
    this._slowAll = new Float32Array(SLOW.windows);
    this._ring = new Float32Array(capacity);
    this._ringLate = new Uint8Array(capacity);
    this.steps = 0; // over the governor's life (all sessions)
    this.lastStep = null; // {from, to, value} of the last step, for logging
    // the viewport scale: levels[scaleIndex] is what the session should draw (main.js applies it).
    // canScale: the browser has it (main.js sets it false once a request changed nothing).
    this.scales = scales;
    this.canScale = !!scales;
    this.canLight = !!scales; // the light path exists (the desktop has none)
    this.canDrawLess = true; // LIGHT.draw has something to leave out (main.js: not in a session that started with the light venue)
    this.lightFloor = LIGHT.off;
    this.startIndex = this.index;
    this.startSession();
  }

  get tier() {
    return this.tiers[this.index];
  }

  get atBottom() {
    return this.index >= this.tiers.length - 1;
  }

  // The viewport scale the session should draw at (1: all of the eye buffer).
  get scale() {
    return this.scales ? this.scales.levels[this.scaleIndex] * this.tierScale : 1;
  }

  // (perf pass 7) The eye buffer of a lower tier, in a session that made its layer at a higher one.
  get tierScale() {
    if (!this.canScale || this.notPixels || this.index <= this.startIndex) return 1;
    return Math.min(1, this.tier.fbScale / this.tiers[this.startIndex].fbScale);
  }

  get onTrial() {
    return this.trial !== null;
  }

  // The browser cannot (or can) change the viewport: without it every step is a tier's.
  setCanScale(can) {
    this.canScale = !!can && !!this.scales;
    if (!this.canScale) this.scaleIndex = 0;
  }

  // What the light path should be at (LIGHT): the frame's work too when its JS is what is late, or when
  // pixels were shown not to be.
  get _lightWanted() {
    return this.cpuBound || this.notPixels ? LIGHT.work : this.canDrawLess ? LIGHT.draw : LIGHT.off;
  }

  // A new session (or a new desktop run): warm-up, fresh windows and totals.
  // The tier is kept (set it with setTier first if it should change).
  startSession() {
    this._last = -1; // no timestamp yet
    this._pendingHoldMs = this.warmupMs;
    this._holdUntil = -Infinity;
    this._resetWindow();
    this._resetSlow();
    this.slowSteps = 0; // answers the slow test asked for
    this.streak = 0;
    this.windows = 0;
    this.badWindows = 0;
    this.lastWindow = 0; // late fraction (or mean interval, ms) of the last closed window
    this.frames = 0; // intervals seen this session
    this.ignored = 0; // ...of which not counted
    this.sessionSteps = 0;
    this.startIndex = this.index;
    this.targetHz = 0;
    this.scaleIndex = 0;
    this.scaleDowns = 0;
    this.scaleUps = 0;
    this.minScale = 1; // the smallest this session
    this.light = LIGHT.off;
    this.lightMost = LIGHT.off; // the most this session
    this.notPixels = false; // a smaller picture was tried and changed nothing (PIXEL_TEST)
    this.pixelTests = 0; // how often that was found
    this._before = 0; // the late share before the first scale step (0: no test running)
    this._prevWindow = 0;
    this._cleanMs = 0; // clean time since the last change (or bad window)
    this._raiseMs = this.scales ? this.scales.raiseAfter * 1000 : 0;
    this._sinceUpMs = Infinity; // counted time since the last step up
    this._streakFrom = 0; // when the late frames of the first bad window in a row were (ms, their mean)
    this._failedUps = 0;
    this._downs = 0; // steps down of the scale and the light path
    this.lightFloor = LIGHT.off; // (perf pass 7) LIGHT.least after a step to a tier with the light venue
    this.trial = null; // {from (tier), light, floor, before, late, frames, windows}: a step being judged
    this.tried = false; // one a session
    this.verdict = ''; // 'kept' | 'back'
    this._tried = 0; // the late share it was to cure
    this._stuckFrom = -1; // when the slow test first asked with nothing left to give (ms)
    this._stuckAt = -Infinity; // ...and last
    this.cpuBound = false; // the last window's frames spent most of their budget in JS
    this._ringN = 0;
    this._ringHead = 0;
    this._resetTierTotals();
  }

  setTier(index) {
    this.index = Math.min(this.tiers.length - 1, Math.max(0, index | 0));
    this.trial = null; // (the player's own choice)
    if (this.light >= LIGHT.least) this.light = LIGHT.off;
    this.lightFloor = LIGHT.off;
    this._lightVenue();
    this._resetWindow();
    this._resetSlow();
    this.streak = 0;
    this._resetTierTotals();
  }

  // Don't count the next `seconds` (from the last frame fed; from the first
  // frame if none has been fed yet).
  hold(seconds) {
    const ms = seconds * 1000;
    if (this._last < 0) this._pendingHoldMs = Math.max(this._pendingHoldMs, ms);
    else if (this._last + ms > this._holdUntil) this._holdUntil = this._last + ms;
  }

  // One frame. timeMs: the frame's timestamp (ms). targetHz: the session's
  // current target frame rate (0 / undefined: the tier's own rate).
  // ignore: true while the frame is known not to count (menu open, hidden).
  // cpuMs: the JS time of the frame that made this interval (0: not known).
  // Returns true when this frame changed the tier: a step down (lastStep; onTrial: to be judged), or a trial's
  // step taken back (a change of `scale`
  // returns false: read it). A trial that is kept changes nothing (verdict).
  feed(timeMs, targetHz = 0, ignore = false, cpuMs = 0) {
    const last = this._last;
    this._last = timeMs;
    if (last < 0) {
      if (this._pendingHoldMs > 0) this._holdUntil = timeMs + this._pendingHoldMs;
      this._pendingHoldMs = 0;
      return false;
    }
    const dt = timeMs - last;
    if (!(dt > 0)) return false;
    this.frames++;
    if (ignore || timeMs < this._holdUntil || dt > this.gapMs) {
      this.ignored++;
      return false;
    }
    const hz = targetHz > 0 ? targetHz : this.tiers[this.index].hz || 60;
    this.targetHz = hz;
    const late = this.criterion === 'late' && dt > (this.lateFactor * 1000) / hz;
    const h = this._ringHead;
    this._ring[h] = dt;
    this._ringLate[h] = late ? 1 : 0;
    this._ringHead = h + 1 === this._ring.length ? 0 : h + 1;
    if (this._ringN < this._ring.length) this._ringN++;

    this._wFrames++;
    this._wMs += dt;
    this._wCpu += cpuMs;
    this._tFrames++;
    this._tMs += dt;
    if (late) {
      this._wLate++;
      this._wLateAt += (timeMs - this._wLateAt) / this._wLate; // (their mean time)
      this._tLate++;
    }
    if (this._wMs < this.windowMs) return false;

    // a window closed
    const value = this.criterion === 'late' ? this._wLate / this._wFrames : this._wMs / this._wFrames;
    const bad = this.criterion === 'late' ? value > this.lateFraction : value > this.meanLimitMs;
    this.lastWindow = value;
    this.windows++;
    const wMs = this._wMs;
    const lateAt = this._wLateAt;
    const slow = this.scales ? this._slowShare(this._wLate, this._wFrames) : 0;
    this.cpuBound = this._wCpu / this._wFrames > (this.scales ? this.scales.cpuShare : 0.8) * (1000 / hz);
    this._resetWindow();
    const recent = (value + this._prevWindow) / 2; // the late share of the last two windows (the ones a step answers)
    this._prevWindow = value;
    if (bad) {
      this.badWindows++;
      if (this.streak++ === 0) this._streakFrom = lateAt;
    } else this.streak = 0;
    if (!this.auto) return false;
    if (this.trial !== null) return this._judge(timeMs, value);
    if (this.scales) {
      this._sinceUpMs += wMs;
      this._cleanMs = value <= this.scales.clean ? this._cleanMs + wMs : 0;
      // the headroom is back: the sharp picture first, then what the light path left out
      if (this._cleanMs >= this._raiseMs && (this.scaleIndex > 0 || this.light > this.lightFloor)) {
        if (this.scaleIndex > 0) this._scaleTo(this.scaleIndex - 1, timeMs);
        else this._lightTo(this.lightFloor, timeMs);
        return false;
      }
    }
    // (perf pass 4) the late frames of the first and the last bad window lie a window apart, give or take: a
    // single stall that falls across the edge of two is a hitch
    if (this.streak >= this.windowsToStep && (this.criterion !== 'late' || lateAt - this._streakFrom >= 0.7 * this.windowMs)) return this._remedy(value, recent, timeMs);
    this._slowFor = slow > SLOW.late ? this._slowFor + 1 : 0;
    if (!(slow > SLOW.sure) && this._slowFor < SLOW.windows) return false;
    this.slowSteps++;
    this._resetSlow(); // (one answer, then a full look at what it did)
    return this._remedy(slow, slow, timeMs, true);
  }

  // A closed window into the slow test's ring; the late share of the whole ring, 0 while it is not full or
  // the late frames sit in too few of its windows.
  _slowShare(late, frames) {
    const n = SLOW.windows;
    const i = this._slowN++ % n;
    this._slowLate[i] = Math.min(late, this.lateFraction * frames);
    this._slowAll[i] = frames;
    if (this._slowN < n) return 0;
    let l = 0;
    let all = 0;
    let hit = 0;
    for (let k = 0; k < n; k++) {
      l += this._slowLate[k];
      all += this._slowAll[k];
      if (this._slowLate[k] > 0) hit++;
    }
    return hit >= SLOW.spread * n ? l / all : 0;
  }

  _resetSlow() {
    this._slowN = 0; // windows in the ring so far
    this._slowFor = 0; // windows in a row with the share over SLOW.late
  }

  // Two bad windows in a row, or the slow test (mild): the next thing to give up (the header's order).
  // True: the tier stepped.
  _remedy(value, recent, timeMs, mild = false) {
    const scaling = this.canScale && !this.cpuBound && !this.notPixels;
    const last = this.canScale ? this.scales.levels.length - 1 : 0;
    if (scaling && this.scaleIndex < last) {
      if (this.scaleIndex === 0) this._before = recent;
      this._scaleTo(this.scaleIndex + 1, timeMs);
      return false;
    }
    if (scaling && this._before > 0) {
      // all of the scale is used and it is still late: did it do anything?
      const helped = recent < this._before * (1 - (mild ? PIXEL_TEST.mildCut : PIXEL_TEST.cut));
      this._before = 0;
      if (!helped) {
        this.notPixels = true;
        this.pixelTests++;
        this.scaleIndex = 0; // (sharp again: the blur bought nothing)
      }
    }
    const want = this.canLight ? this._lightWanted : LIGHT.off;
    // a lower rate first where the next tier has one (unless it is the JS that is late: the light path
    // halves some of that and comes back, a tier does not)
    const slower = !this.atBottom && this.tiers[this.index + 1].hz < this.tier.hz;
    if (this.light < want && (!slower || this.cpuBound)) {
      this._lightTo(want, timeMs);
      return false;
    }
    if (this.atBottom) {
      if (this.canScale && this.notPixels && !this.cpuBound && this.pixelTests < 2) {
        this.notPixels = false; // (one more try with everything else lowered)
        this._before = recent;
        this._scaleTo(1, timeMs);
        return false;
      }
      // (perf pass 8) and at last fewer draws: tried once, or what a trial has shown to help
      if (!this.canLight || this.light >= LIGHT.few || (this.tried && this.verdict !== 'kept')) return false;
      if (this.verdict !== 'kept') {
        if (mild && !this._stuck(timeMs)) return false;
        this._try(value);
      }
      this._lightTo(LIGHT.few, timeMs);
      return false;
    }

    // (SLOW: nothing here has helped so far; TRIAL: whether this does is tried once)
    if (mild && this.notPixels && !slower) {
      if (!this._stuck(timeMs) || this.tried) return false;
      this._try(value);
    }

    // a trial has shown what this step does; only something twice as bad is another matter
    if (this.verdict === 'back' && this.notPixels && !slower && recent < 2 * this._tried) return false;

    // step down one tier
    const from = this.index;
    this.index++;
    this.steps++;
    this.sessionSteps++;
    this.lastStep = { from: this.tiers[from].id, to: this.tiers[this.index].id, value };
    this.streak = 0;
    this._cleanMs = 0;
    this._before = 0; // (the late share at another tier is another number)
    this._lightVenue();
    if (this.trial !== null && this.canLight) this.light = this.lightMost = LIGHT.few; // (perf pass 8: all there is to leave out, or the trial says little)
    this._resetSlow();
    this._resetTierTotals();
    this._holdUntil = timeMs + this.settleMs;
    return true;
  }

  // Has the slow test gone on asking for TRIAL.after s with nothing left to give?
  _stuck(timeMs) {
    if (timeMs - this._stuckAt > TRIAL.gap * 1000) this._stuckFrom = timeMs;
    this._stuckAt = timeMs;
    return timeMs - this._stuckFrom >= TRIAL.after * 1000;
  }

  // What comes next is on trial (_judge): before is the late share it is to cure.
  _try(before) {
    this.tried = true;
    this._tried = before;
    this.trial = { from: this.index, light: this.light, floor: this.lightFloor, most: this.lightMost, before, late: 0, frames: 0, windows: 0 };
  }

  // (perf pass 7) A tier with the light venue, in a session that was built with the full one.
  _lightVenue() {
    if (!this.canLight || !this.canDrawLess || this.tier.venue !== 'low' || this.index <= this.startIndex) return;
    this.lightFloor = this.light = this.lightMost = LIGHT.least;
  }

  // (perf pass 7) A window of a trial, counted as the slow test counts them (all of its late frames where that is
  // what it was tried against). True: a tier step was taken back.
  _judge(timeMs, value) {
    const T = this.trial;
    const n = this._slowAll[(this._slowN + SLOW.windows - 1) % SLOW.windows]; // (the window _slowShare just took)
    T.late += (T.before > this.lateFraction ? value : Math.min(value, this.lateFraction)) * n;
    T.frames += n;
    if (++T.windows < TRIAL.windows) return false;
    const share = T.late / T.frames;
    this.trial = null;
    this._resetSlow();
    if (share <= T.before * (1 - TRIAL.cut)) {
      this.verdict = 'kept';
      return false;
    }
    this.verdict = 'back';
    if (T.from === this.index) { // (fewer draws alone)
      this.light = T.light;
      this.lightMost = T.most;
      this._stepped(true, timeMs);
      return false;
    }
    this.lastStep = { from: this.tier.id, to: this.tiers[T.from].id, value: share };
    this.index = T.from;
    this.light = T.light;
    this.lightFloor = T.floor;
    this.lightMost = T.most;
    this.steps--;
    this.sessionSteps--;
    this.streak = 0;
    this._cleanMs = 0;
    this._resetTierTotals();
    this._holdUntil = timeMs + this.settleMs;
    return true;
  }

  // A step down (or up) of the scale or the light path: the wait for the next step up grows with every
  // step down, and doubles again when it came within `trial` s of a step up.
  _stepped(down, timeMs) {
    if (down) {
      this._raiseMs = this.scales.raiseAfter * 1000 * 2 ** (this._downs++ + (this._failedUps += this._sinceUpMs < this.scales.trial * 1000 ? 1 : 0));
      this._sinceUpMs = Infinity;
    } else this._sinceUpMs = 0;
    this._cleanMs = 0;
    this.streak = 0;
    this._resetSlow();
    this._holdUntil = timeMs + this.settleMs;
  }

  _lightTo(level, timeMs) {
    const down = level > this.light;
    this.light = level;
    if (level > this.lightMost) this.lightMost = level;
    this._stepped(down, timeMs);
  }

  // One level of the viewport scale down (index + 1) or up.
  _scaleTo(index, timeMs) {
    const down = index > this.scaleIndex;
    this.scaleIndex = index;
    if (down) {
      this.scaleDowns++;
      if (this.scale < this.minScale) this.minScale = this.scale;
    } else {
      this.scaleUps++;
      this._before = 0;
    }
    this._stepped(down, timeMs);
  }

  // How the session went at the current tier (since the last step):
  // {tier, seconds (counted), lateFraction, stepped}
  report() {
    return {
      tier: this.tiers[this.trial !== null ? this.trial.from : this.index].id, // (a trial counts once it is kept)
      seconds: this._tMs / 1000,
      lateFraction: this._tFrames ? this._tLate / this._tFrames : 0,
      meanMs: this._tFrames ? this._tMs / this._tFrames : 0,
      stepped: this.sessionSteps > (this.trial !== null ? 1 : 0),
      from: this.tiers[this.startIndex].id, // the tier the session started at
      minScale: this.minScale,
      light: this.lightMost,
      notPixels: this.pixelTests > 0,
    };
  }

  // A plain object for window.__tvr.perf (allocates: debugging only).
  snapshot() {
    let late = 0;
    let sum = 0;
    let max = 0;
    for (let i = 0; i < this._ringN; i++) {
      late += this._ringLate[i];
      sum += this._ring[i];
      if (this._ring[i] > max) max = this._ring[i];
    }
    const r = this.report();
    return {
      tier: this.tier.id,
      tierIndex: this.index,
      auto: this.auto,
      criterion: this.criterion,
      targetHz: this.targetHz,
      windows: this.windows,
      badWindows: this.badWindows,
      streak: this.streak,
      lastWindow: this.lastWindow,
      steps: this.steps,
      sessionSteps: this.sessionSteps,
      slowSteps: this.slowSteps,
      lastStep: this.lastStep,
      scale: this.scale,
      canScale: this.canScale,
      scaleDowns: this.scaleDowns,
      scaleUps: this.scaleUps,
      raiseAfter: this._raiseMs / 1000,
      light: this.light,
      onTrial: this.onTrial,
      verdict: this.verdict,
      canLight: this.canLight,
      notPixels: this.notPixels,
      cpuBound: this.cpuBound,
      frames: this.frames,
      ignored: this.ignored,
      holding: this._last >= 0 && this._last < this._holdUntil,
      recent: { frames: this._ringN, lateFraction: this._ringN ? late / this._ringN : 0, meanMs: this._ringN ? sum / this._ringN : 0, maxMs: max },
      atTier: r,
    };
  }

  _resetWindow() {
    this._wFrames = 0;
    this._wLate = 0;
    this._wLateAt = 0;
    this._wMs = 0;
    this._wCpu = 0;
  }

  _resetTierTotals() {
    this._tFrames = 0;
    this._tLate = 0;
    this._tMs = 0;
  }
}

// --------------------------------------------------------- stored tier --
// localStorage 'tennisvr.perf' (separate from the settings, which the player
// chooses; this is what the device has shown it can hold):
//   {tier, last: {tier, seconds, lateFraction, scale, cpu}, backoff, notified,
//    quality}
// scale: the smallest viewport scale of that session; cpu: the 95th percentile
// of its frames' JS time (ms); quality: the QUALITY_LEVELS level it has earned.

export const PERF_STORAGE_KEY = 'tennisvr.perf';
export const FIRST_LAUNCH_TIER = 'balanced'; // (round 8, see the header)
// The step from Balanced to Quality is earned: the last session ran at least minSeconds at Balanced
// with under maxLateFraction late frames, never needed a smaller viewport, and its JS time leaves
// room in Quality's 11.1 ms frame (its p95 under maxCpuMs). A failed try waits backoffSessions.
export const STEP_UP = Object.freeze({ minSeconds: 180, maxLateFraction: 0.01, backoffSessions: 3, proveSeconds: 60, maxCpuMs: 8 });

const validTier = (id) => (XR_TIERS.some((t) => t.id === id) ? id : null);

export function loadPerfState(storage) {
  const out = { tier: null, last: null, backoff: 0, notified: false, quality: 0 };
  try {
    const text = storage ? storage.getItem(PERF_STORAGE_KEY) : null;
    const s = text ? JSON.parse(text) : null;
    if (!s || typeof s !== 'object') return out;
    out.tier = validTier(s.tier);
    if (s.last && typeof s.last === 'object' && validTier(s.last.tier) && Number.isFinite(s.last.seconds) && Number.isFinite(s.last.lateFraction)) {
      out.last = { tier: s.last.tier, seconds: s.last.seconds, lateFraction: s.last.lateFraction };
      if (Number.isFinite(s.last.scale)) out.last.scale = s.last.scale;
      if (Number.isFinite(s.last.cpu)) out.last.cpu = s.last.cpu;
      if (Number.isFinite(s.last.light)) out.last.light = s.last.light;
    }
    out.backoff = Number.isInteger(s.backoff) && s.backoff > 0 ? Math.min(10, s.backoff) : 0;
    out.notified = s.notified === true;
    out.quality = Number.isInteger(s.quality) ? Math.max(0, Math.min(QUALITY_LEVELS.length - 1, s.quality)) : 0;
  } catch {
    /* bad JSON or blocked storage: a first launch */
  }
  return out;
}

export function savePerfState(storage, state) {
  if (!storage) return false;
  try {
    storage.setItem(PERF_STORAGE_KEY, JSON.stringify({ tier: state.tier, last: state.last, backoff: state.backoff | 0, notified: !!state.notified, quality: state.quality | 0 }));
    return true;
  } catch {
    return false;
  }
}

// The tier an 'auto' session starts at.
//   supportedFrameRates: the session's list (or null when not known yet).
// Returns {index, reason: 'default' | 'no-90hz' | 'stored' | 'step-up', probe}
//   - first launch (nothing stored): balanced (round 8; it was quality, or
//     balanced when the headset reports frame rates without 90 Hz).
//   - otherwise the stored tier, or one tier higher ('step-up', probe: true)
//     when the last session ran at the stored tier >= 3 min with < 1 % late
//     frames, never drew the light scene (LIGHT) and no failed step-up is backing off.
export function chooseStartTier(state, supportedFrameRates = null) {
  const rates = supportedFrameRates && supportedFrameRates.length ? Array.from(supportedFrameRates) : null;
  const no90 = !!rates && !rates.some((r) => Math.abs(r - 90) < 0.5);
  if (!state || !state.tier) {
    return no90 ? { index: tierIndex('balanced'), reason: 'no-90hz', probe: false } : { index: tierIndex(FIRST_LAUNCH_TIER), reason: 'default', probe: false };
  }
  let index = tierIndex(state.tier);
  if (no90 && XR_TIERS[index].hz === 90) index = tierIndex('balanced');
  const last = state.last;
  const clean = last && last.tier === state.tier && last.seconds >= STEP_UP.minSeconds && last.lateFraction < STEP_UP.maxLateFraction && !(last.scale < 1) && !(last.light > 0) && !(XR_TIERS[index].id === 'balanced' && last.cpu > STEP_UP.maxCpuMs);
  if (clean && index > 0 && !(state.backoff > 0)) {
    const up = index - 1;
    if (!(no90 && XR_TIERS[up].hz === 90)) return { index: up, reason: 'step-up', probe: true };
  }
  return { index, reason: 'stored', probe: false };
}

// The stored state after a session. base: the state as it was when the
// session started; start: chooseStartTier's result; report: the governor's
// report() at the end (or at a checkpoint: this is idempotent, so a session
// the browser kills without a 'sessionend' still counts).
export function recordSession(base, start, report) {
  const next = { tier: base.tier, last: base.last, backoff: base.backoff | 0, notified: !!base.notified, quality: recordQuality(base.quality | 0, report) };
  if (start.reason === 'stored' && next.backoff > 0) next.backoff--; // a session that did not probe uses up one backing-off session
  if (start.probe) {
    if (report.stepped) {
      next.backoff = STEP_UP.backoffSessions; // it could not hold the higher tier
      next.tier = report.tier;
    } else if (report.seconds >= STEP_UP.proveSeconds) next.tier = report.tier; // the higher tier held
    // a probe too short to tell keeps the old tier
  } else next.tier = report.tier; // the lowest tier that held (never higher than the start)
  next.last = { tier: report.tier, seconds: Math.round(report.seconds * 10) / 10, lateFraction: Math.round(report.lateFraction * 1e4) / 1e4 };
  if (report.minScale < 1) next.last.scale = report.minScale;
  if (report.light > 0) next.last.light = report.light;
  if (report.cpuP95 > 0) next.last.cpu = Math.round(report.cpuP95 * 10) / 10;
  return next;
}

// The Quality level (QUALITY_LEVELS) after a session that started at `level`:
// one up when it held Quality with room (as STEP_UP's clean session), one down
// when it had to lower the viewport or left Quality; unchanged otherwise.
export function recordQuality(level, report) {
  if (report.from === 'quality' ? report.stepped || report.minScale < 1 : report.tier === 'quality' && report.minScale < 1) return Math.max(0, level - 1);
  if (report.tier !== 'quality' || report.stepped || report.light > 0 || report.seconds < STEP_UP.minSeconds || !(report.lateFraction < STEP_UP.maxLateFraction)) return level;
  return Math.min(QUALITY_LEVELS.length - 1, level + 1);
}

// ------------------------------------------------------------------ MSAA --
// Round 8. How three r187 resolves the eye buffer's 4x MSAA (read from its
// source: WebXRManager.setSession, WebGLRenderer.setRenderTargetTextures,
// WebGLTextures.useMultisampledRTT / updateMultisampleRenderTarget):
//   - no XRWebGLBinding.createProjectionLayer: an XRWebGLLayer, which the
//     browser antialiases itself (layerInit.antialias): 'browser';
//   - a projection layer: three's render target has samples 4 (antialias)
//     and resolveDepthBuffer = (layer.ignoreDepthValues === false). Every
//     frame setRenderTargetTextures sets __autoAllocateDepthBuffer =
//     !resolveDepthBuffer and, when the depth is to be resolved,
//     __useRenderToTexture = false (and nothing ever sets it back);
//     useMultisampledRTT() = samples > 0 && WEBGL_multisampled_render_to_texture
//     && __useRenderToTexture !== false. True: the MSAA lives and resolves on
//     the tile ('tile'). False: three renders into a multisampled renderbuffer
//     and blits it (colour, and depth when resolveDepthBuffer) into the
//     layer's textures after every frame ('blit': with the extension missing;
//     'blit-depth': the layer wants the depth). On a tiled mobile GPU the blit
//     is a full-resolution 4x store, read and resolve every frame.
// What main.js does ('auto'): on 'blit-depth' with the extension present,
// the layer is made again without depth (the compositor then has no depth
// to want: ignoreDepthValues) and three's target is told not to resolve
// depth, so render-to-texture is used: 'tile-forced' ("MSAA 4 on tile
// (forced)"). The compositor loses depth-aided reprojection, which only
// matters for frames it has to make up. Without the extension no layer gets
// render-to-texture, and 'auto' leaves three's default alone: the blit with
// its MSAA ('blit' / 'blit-depth': "MSAA 4 blit (no extension)"). Round 8
// integration: such a browser is desktop-class (PC VR, the emulator), where
// the blit is affordable and an aliased image is not acceptable; Quest's has
// the extension and keeps the forced on-tile path above. ?msaa=tile forces
// the tile (on a layer without depth), ?msaa=off drops MSAA ('off-forced'),
// ?msaa=blit leaves three alone (A / B on a headset).
//   info: {projection (createProjectionLayer exists), samples (three's: 4 /
//   0), ignoreDepthValues (the layer's, undefined: none), rtt (the
//   extension)}, mode: 'auto' | 'tile' | 'blit' | 'off'.
// Returns {path: what three would do, plan: what happens, stripDepth (make
// the layer without depth), noDepthResolve (the target resolves no depth),
// samples (the target's), label (the GRAPHICS line's)}.
export const MSAA_MODES = Object.freeze(['auto', 'tile', 'blit', 'off']);
export function msaaPlan(info, mode = 'auto') {
  const m = MSAA_MODES.includes(mode) ? mode : 'auto';
  const samples = info && info.samples > 0 ? info.samples : 0;
  const out = { path: 'browser', plan: 'browser', stripDepth: false, noDepthResolve: false, samples, label: 'MSAA by the browser' };
  if (!info || !info.projection) return out;
  const depth = info.ignoreDepthValues === false;
  out.path = samples === 0 ? 'none' : !depth && info.rtt ? 'tile' : depth ? 'blit-depth' : 'blit';
  out.plan = out.path;
  if (samples === 0) {
    out.label = 'MSAA off';
    return out;
  }
  if (m === 'blit') {
    out.label = out.path === 'tile' ? `MSAA ${samples} on tile` : `MSAA ${samples} blit${depth ? ' (depth)' : ''}`;
    return out;
  }
  if (m === 'off') {
    out.plan = 'off-forced';
    out.samples = 0;
    out.stripDepth = depth;
    out.noDepthResolve = true;
    out.label = 'MSAA off (?msaa=off)';
    return out;
  }
  if (!info.rtt && m === 'auto') {
    // (round 8 integration) no extension: a desktop-class browser; three's blit, MSAA kept
    out.label = `MSAA ${samples} blit (no extension)`;
    return out;
  }
  // 'auto' with the extension, or 'tile'
  if (out.path === 'tile') {
    out.label = `MSAA ${samples} on tile`;
    return out;
  }
  out.plan = info.rtt ? 'tile-forced' : 'blit';
  out.stripDepth = depth;
  out.noDepthResolve = true;
  out.label = info.rtt ? `MSAA ${samples} on tile (forced)` : `MSAA ${samples} blit (no extension)`;
  return out;
}

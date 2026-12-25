// The light path (perf pass 3): what a running session can stop spending when
// its frames come late, and take back when the headroom returns. The governor
// (perfGovernor.js, PerfGovernor.light) says when; main.js applies a change
// between points (or after VIEW_SCALE.maxWait s of a rally).
//
//   level 1 (LIGHT.draw)  the ground's lighter program (world/court.js), the
//                         first rows' people as the far crowd's figure, the
//                         Performance tier's small effects (TIER_FX)
//   level 2 (LIGHT.work)  also: everyone but the far end as a 60-triangle
//                         figure (perf pass 6), the far player's
//                         body and the officials every other frame, and the
//                         CPU player's planning in half slices
//   level 3 (LIGHT.least) also, with a tier step only (perf pass 7): the whole crowd as the Performance
//                         venue's figure in one draw, the light venue's people on court, no speed display
//   level 4 (LIGHT.few)   also, only on trial and kept only if it helps (perf pass 8): no score on the boards, no
//                         glow at the lamps, no ball marks (the landing ring stays)
//
// Everything a level draws was compiled and uploaded by the warm-up (world.js
// warmObjects), so a change is visibility flags and a few fields: nothing
// is linked, uploaded or allocated in play.
//
// Never touched: the ball, your racket and hands, contact, the simulation's
// step. The far body goes back to every frame while it plays a stroke or holds
// the ball (Presenter.halfRate). Half planning slices do not change the match:
// a plan is the same whatever its slices (test/aiMatch.test.js). The crowd's
// animation stays at the full rate: it is a clock the vertex shader reads, so
// half of it would save nothing and only stutter.
import { LIGHT, tierFx } from './perfGovernor.js';

export class LightPath {
  // presenter(), world(): the current ones; tuning: AI_TUNING ({predictSlice, solveSlice}).
  constructor({ presenter, world, tuning }) {
    this.presenter = presenter;
    this.world = world;
    this.tuning = tuning;
    this.predictSlice = tuning.predictSlice;
    this.solveSlice = tuning.solveSlice;
    this.level = LIGHT.off;
    this.tier = 'quality';
  }

  // The tier's own extras (TIER_FX), or fewer.
  setTier(id) {
    this.tier = id;
    this.presenter().setTierFx(tierFx(this.level > LIGHT.off ? 'performance' : id));
  }

  // Also after a new world (rebuildWorld): it starts at full detail.
  set(level) {
    this.level = level;
    const half = level >= LIGHT.work;
    this.world().setDetail(level);
    this.presenter().halfRate = half;
    this.tuning.predictSlice = half ? this.predictSlice / 2 : this.predictSlice;
    this.tuning.solveSlice = half ? this.solveSlice / 2 : this.solveSlice;
    this.setTier(this.tier);
  }
}

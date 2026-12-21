// A competent player aiming at a drill's lit target (round 6,
// docs/dev/reports/coach-and-drills.md) for RobotHuman (opts.aimAt,
// opts.shapeSwing). On Simulation the robot's own physical solve already
// sends the ball there. On the helped Play styles the assisted launch takes
// its direction from the racket head's path (Easy entirely, Assisted 80 %)
// and its depth from the swing's speed (assist.js aim.depth over
// aim.swing; a drill on Easy: drill.js EASY_DRILL_AIM), so a player who has
// learnt the game swings the path at the target, briskly for a deep one,
// gently for a short one: shapeSwing turns the planned racket velocity's
// horizontal heading to the target and sets its speed for the target's depth.
import { COURT } from '../../src/core/constants.js';
import { drillAssistCfg } from '../../src/game/drill.js';

// It also corrects itself the way a person does: where its last ball for
// the same target (zone and side) landed against the zone's centre moves
// its next aim point the other way (a swing's path at contact lags its
// plan, the arc keeps turning: an aim learnt, not computed).
export function drillAimer() {
  const fix = new Map(); // zone:side -> {x, z}
  let seen = -1;
  let lastKey = '';
  let lastAim = null;
  return {
    aimAt(g) {
      if (g.mode !== 'drill') return null;
      const D = g.drill;
      // learn from the last landing (once per result)
      const r = D.lastResult;
      if (r && r.kind !== 'miss' && D.done !== seen && lastAim) {
        seen = D.done;
        const f = fix.get(lastKey) || { x: 0, z: 0 };
        f.x = Math.max(-4, Math.min(4, f.x + 0.8 * (lastAim.x - r.x)));
        f.z = Math.max(-3, Math.min(3, f.z + 0.5 * (lastAim.z - r.z)));
        fix.set(lastKey, f);
      }
      const p = D.aimPoint();
      lastKey = `${D.active}:${D.side}`;
      lastAim = p.clone();
      const f = fix.get(lastKey);
      if (f) p.set(p.x + f.x, 0, p.z + f.z);
      return p;
    },
    shapeSwing(plan, from, target, g) {
      const cfg = g.assistCfg;
      if (!cfg || g.mode !== 'drill') return;
      const aim = drillAssistCfg(cfg).aim;
      const Vr = plan.Vr;
      const h = Math.hypot(Vr.x, Vr.z);
      if (!(h > 1e-6)) return;
      const dx = target.x - from.x;
      const dz = target.z - from.z;
      const d = Math.hypot(dx, dz) || 1;
      // the depth wanted (m inside the far baseline) -> the head speed the aim maps to it
      const depth = COURT.halfLength + target.z;
      const [d0, d1] = aim.depth;
      const [s0, s1] = aim.swing;
      const u = Math.min(1, Math.max(0, (depth - d0) / (d1 - d0)));
      const speed = s0 + u * (s1 - s0);
      const k = speed / Math.max(1e-6, Vr.length());
      const vy = Vr.y * k;
      const hz = Math.sqrt(Math.max(0, speed * speed - vy * vy)) || h * k;
      // the swing's arc keeps only the part of Vr across the handle (RobotHuman _makeSwing: the
      // tangent of a rotation about Y x Vr): find the heading whose projection heads at the target
      const Y = plan.Y;
      const want = Math.atan2(dx, -dz);
      const projected = (a) => {
        const vx = Math.sin(a) * hz;
        const vz = -Math.cos(a) * hz;
        const dot = vx * Y.x + vy * Y.y + vz * Y.z;
        return Math.atan2(vx - dot * Y.x, -(vz - dot * Y.z));
      };
      let a = want;
      for (let it = 0; it < 6; it++) {
        const e = projected(a) - want;
        if (Math.abs(e) < 1e-4) break;
        const de = (projected(a + 1e-3) - projected(a)) / 1e-3;
        a -= Math.abs(de) > 0.05 ? e / de : e;
        a = Math.max(-1.2, Math.min(1.2, a));
      }
      Vr.set(Math.sin(a) * hz, vy, -Math.cos(a) * hz);
    },
  };
}

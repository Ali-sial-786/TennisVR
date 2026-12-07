// Physics audit: representative shots through the game's ball simulator on
// each court, the ITF court-pace and drop tests, and the lift curve, printed
// next to the published figures (test/helpers/physicsAudit.js holds the
// shots and their sources). The tables in docs/dev/reports/physics-realism.md
// come from this.
//
//   node tools/physics-audit.mjs            # everything
//   node tools/physics-audit.mjs --json     # raw numbers
import { SHOTS, flyShot, cprTest, dropTest, liftTable, SURFACE_IDS } from '../test/helpers/physicsAudit.js';
import { SURFACES } from '../src/core/constants.js';

const json = process.argv.includes('--json');
const f = (x, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? '–' : x.toFixed(d));
const out = { surfaces: {}, shots: [], lift: liftTable() };

for (const id of SURFACE_IDS) {
  const s = SURFACES[id];
  out.surfaces[id] = { cpr: cprTest(s), drop: dropTest(s) };
}
for (const shot of SHOTS) {
  const row = { id: shot.id, label: shot.label, ref: shot.ref, by: {} };
  for (const id of SURFACE_IDS) row.by[id] = flyShot(shot, SURFACES[id]);
  out.shots.push(row);
}
if (json) {
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
}

console.log('\nCourts (ITF tests)');
console.log('| court | e (16 deg) | mu | CPR | out speed m/s | out angle | mode | drop rebound m |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const id of SURFACE_IDS) {
  const c = out.surfaces[id].cpr;
  console.log(`| ${id} | ${f(c.e, 3)} | ${f(c.mu, 3)} | ${f(c.cpr, 1)} | ${f(c.speedOut, 1)} | ${f(c.angleOut, 1)} | ${c.slid ? 'slide' : 'grip'} | ${f(out.surfaces[id].drop, 3)} |`);
}

console.log('\nLift coefficient C_L(S)');
console.log('| S | model | Stepanek 1988 | S/(2S+1) |');
console.log('| --- | --- | --- | --- |');
for (const r of out.lift) console.log(`| ${r.S} | ${f(r.model, 3)} | ${f(r.stepanek, 3)} | ${f(r.crossForm, 3)} |`);

console.log('\nShots (hard court; clay / grass where the bounce differs)');
console.log('| shot | launch deg | net height / clear m | apex m | lands m inside | t s | in km/h, deg | out km/h, deg | spin out rpm | side kick deg | apex after m | at baseline m, km/h | 1 m behind m |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const row of out.shots) {
  for (const id of SURFACE_IDS) {
    const r = row.by[id];
    if (!r) {
      console.log(`| ${row.label} (${id}) | no solution |`);
      continue;
    }
    const b = r.bounce;
    const serve = row.id.endsWith('Serve');
    const inside = serve ? 6.4 + b.z : b.depthInside;
    const name = id === 'hard' ? row.label : `  ${id}`;
    const pre = id === 'hard' ? `${f(r.launchDeg, 1)} | ${f(r.netHeight)} / ${f(r.netClear)} | ${f(r.apex)} | ${f(inside, 1)}${serve ? ' (box)' : ''} | ${f(b.t)}` : ' | | | | ';
    console.log(`| ${name} | ${pre} | ${f(b.speedIn * 3.6, 0)}, ${f(b.angleIn, 1)} | ${f(b.speedOut * 3.6, 0)}, ${f(b.angleOut, 1)} ${b.slid ? 'slide' : 'grip'} | ${f(b.spinOut, 0)} | ${f(r.sideKick, 1)} | ${f(r.apex2)} | ${r.baseline ? `${f(r.baseline.y)}, ${f(r.baseline.kmh, 0)}` : '–'} | ${r.behind1 ? f(r.behind1.y) : '–'} |`);
  }
}
console.log('\nPublished figures each shot is held to (test/physicsReference.test.js):');
for (const row of out.shots) {
  for (const [k, v] of Object.entries(row.ref || {})) console.log(`  ${row.id}.${k}: ${v[0]}-${v[1]} (${v[2]})`);
}

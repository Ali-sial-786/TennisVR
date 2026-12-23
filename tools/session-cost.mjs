// The first minutes of a session: how long a frame's logic takes and what it
// allocates, from the first frame on, cold or after the landing page's JIT
// warm-up (src/app/jitWarm.js), in Chromium: the V8 (Ignition, Sparkplug,
// Maglev, TurboFan, compiler threads) a browser has, which Node's is not.
//
//   NO_SSL=1 npx vite --port 5404 &
//   node tools/session-cost.mjs [--base http://localhost:5404] [--warm both|on|off] [--throttle 1,4]
//                               [--seconds 120] [--runs 1] [--assist easy] [--difficulty rookie]
//                               [--exhibition 20] [--slow] [--sites 30] [--json out.json]
//
// The frame is main.js's: HumanShell.update, TennisGame.step, Presenter.update
// (no rendering, a stub world); the scripted player is not counted. First
// --exhibition seconds of the landing page's CPU match, as a visitor sees.
// Bytes: Chromium's used JS heap (--enable-precise-memory-info) around each
// part, with a 64 MB young generation so no scavenge falls inside; it moves in
// steps of the allocation buffer, so read the means. Times: performance.now()
// around the same parts, with Chromium's CPU throttling for the 4x column;
// compare them with another run on this machine, never with a headset.
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright'); // as tools/shoot.mjs: not a project dependency
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const BASE = opt('base', 'http://localhost:5404');
const SECONDS = Number(opt('seconds', 120));
const WARM = { both: [false, true], on: [true], off: [false] }[opt('warm', 'both')];
const THROTTLE = opt('throttle', '1,4').split(',').map(Number);
const SITES = Number(opt('sites', 0)); // the N functions that allocate most (V8's sampling heap profiler)
const RUNS = Number(opt('runs', 1));
const DT = 1 / 72;
const pct = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN);

const browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc --min-semi-space-size=64 --max-semi-space-size=64'] });
const all = [];
try {
  for (const rate of THROTTLE) {
    for (const warm of WARM) {
      const runs = [];
      let sites = null;
      for (let k = 0; k < RUNS; k++) {
        const page = await (await browser.newContext()).newPage();
        page.on('pageerror', (e) => console.log('pageerror', e.message));
        await page.route('**/__session-cost', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>session-cost</title>' }));
        await page.goto(`${BASE}/__session-cost`);
        const cdp = await page.context().newCDPSession(page);
        if (rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        const o = { seconds: SECONDS, warm, assist: opt('assist', 'easy'), difficulty: opt('difficulty', 'rookie'), seed: Number(opt('seed', 7)), exhibition: Number(opt('exhibition', 20)) };
        await page.evaluate((x) => import('/tools/session-cost-page.js').then((m) => m.prepare(x)), o);
        if (SITES) {
          await cdp.send('HeapProfiler.enable');
          await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
        }
        runs.push(await page.evaluate(() => import('/tools/session-cost-page.js').then((m) => m.session())));
        if (SITES) sites = (await cdp.send('HeapProfiler.stopSampling')).profile;
        await page.context().close();
      }
      // the same seed plays the same frames in every run: a frame's least time over the runs is what the code
      // needs, without what else this machine was doing (an interruption hits a frame in one run, not in all)
      const least = { ...runs[0], ms: runs[0].ms.map((_, i) => Math.min(...runs.map((r) => r.ms[i]))) };
      const w = runs[0].warm;
      console.log(`\n${rate}x CPU slowdown, ${warm ? `after the warm-up (${w.frames} frames, ${w.ms.toFixed(0)} ms in ${w.slices} slices: p50 ${w.p50.toFixed(1)}, p99 ${w.p99.toFixed(1)}, max ${w.max.toFixed(1)} ms)` : 'no warm-up'}`);
      console.log('  window         KB a frame: mean / p50    logic ms: p50 / p95 / p99 / max    frames over 2 ms');
      const row = (label, a, z, every = false, from = runs) => {
        const B = [];
        const T = [];
        for (const r of from) {
          for (let i = Math.round(a / DT); i < Math.min(r.ms.length, Math.round(z / DT)); i++) {
            if (!every && !r.live[i]) continue;
            if (r.bytes[i] >= 0) B.push(r.bytes[i]);
            T.push(r.ms[i]);
          }
        }
        if (!T.length) return;
        B.sort((x, y) => x - y);
        T.sort((x, y) => x - y);
        const r = { rate, warm, label, frames: T.length, kb: B.reduce((x, y) => x + y, 0) / B.length / 1024, kbP50: pct(B, 0.5) / 1024, p50: pct(T, 0.5), p95: pct(T, 0.95), p99: pct(T, 0.99), max: pct(T, 1), over2: T.filter((x) => x > 2).length };
        all.push(r);
        console.log(`  ${label.padEnd(16)}${r.kb.toFixed(1).padStart(8)} / ${r.kbP50.toFixed(1)}            ${r.p50.toFixed(2)} / ${r.p95.toFixed(2)} / ${r.p99.toFixed(2)} / ${r.max.toFixed(1)}            ${r.over2} of ${r.frames}`);
      };
      for (const [a, z] of [[0, 15], [15, 30], [30, 60], [60, 120], [120, 300], [300, 900]]) if (z <= SECONDS) row(`live ${a}-${z} s`, a, z);
      row('live, all', 0, 1e9);
      row('every frame', 0, 1e9, true);
      if (RUNS > 1) {
        console.log(`  ... each frame's least time over the ${RUNS} runs:`);
        for (const [a, z] of [[0, 15], [15, 60], [60, 1e9]]) if (a < SECONDS) row(`least ${a}-${Math.min(z, SECONDS)} s`, a, z, false, [least]);
        row('least, live', 0, 1e9, false, [least]);
        row('least, every', 0, 1e9, true, [least]);
      }
      if (sites) {
        const by = new Map();
        const walk = (n, at) => {
          const f = n.callFrame;
          if (f.url.includes('/src/')) at = `${f.functionName || '(anon)'} ${f.url.replace(/^.*\/src\//, 'src/').replace(/\?.*$/, '')}:${f.lineNumber + 1}`;
          if (n.selfSize && at) by.set(at, (by.get(at) || 0) + n.selfSize);
          for (const c of n.children) walk(c, at);
        };
        walk(sites.head, null);
        const n = Math.round(SECONDS / DT);
        for (const [k, v] of [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, SITES)) console.log(`  ${(v / n).toFixed(0).padStart(7)} B a frame  ${k}`);
      }
      if (args.includes('--slow')) {
        const r = least;
        const med = pct([...r.ms].sort((x, y) => x - y), 0.5);
        const idx = r.ms.map((_, i) => i).sort((x, y) => r.ms[y] - r.ms[x]).slice(0, 14).sort((x, y) => x - y);
        console.log(`  slowest frames (median ${med.toFixed(2)} ms): ${idx.map((i) => `${(i * DT).toFixed(1)} s ${r.ms[i].toFixed(1)} ms${r.what[i] ? ` (${r.what[i].trim()})` : ''}`).join(' · ')}`);
      }
    }
  }
} finally {
  await browser.close();
}
if (opt('json', '')) fs.writeFileSync(opt('json', ''), JSON.stringify(all));

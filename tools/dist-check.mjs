// Check a BUILT site the way GitHub Pages serves it (round 9 final pass).
//
//   NO_SSL=1 npx vite build --outDir /tmp/dist
//   node tools/dist-check.mjs --dist /tmp/dist [--seconds 20] [--port 0]
//
// Every other tool runs the game through Vite's dev server, but the players
// get the built files under a sub-path (https://<user>.github.io/TennisVR/).
// This serves --dist from a tiny static http server under /TennisVR/ (real
// MIME types, 404s for anything missing), opens it in headless Chromium
// (Playwright, `chromium.launch()`) and checks:
//   1. no console error, no failed request, no 4xx / 5xx response, no page error;
//   2. the landing page becomes interactive: it draws (window.__tvr with
//      ?debug), the panel's toggle hides and shows it, a setting changes the game;
//   3. the exhibition match runs: the ball moves and points are played for
//      --seconds (?nopanel&speed=4);
//   4. a session through the fake headset (?fakexr=1, src/app/fakeXR.js, as
//      tools/shoot.mjs uses it): its frame loop runs a few seconds without an
//      exception, and again with the officials' shader fallback forced
//      (?officialsFallback: the venue still draws);
// then prints OK or FAILED (with what failed) and exits non-zero on failure.
// Headless Chromium draws with software GL: this checks that the build runs,
// not how fast.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const DIST = path.resolve(opt('dist', 'dist'));
const SECONDS = Number(opt('seconds', '20'));
const PORT = Number(opt('port', '0'));
const SUB = '/TennisVR/';
if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`FAILED: no index.html in ${DIST} (build first: NO_SSL=1 npx vite build --outDir ${DIST})`);
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

// ---------------------------------------------------------------- server --
const served = [];
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = decodeURIComponent(url.pathname);
  if (p === '/TennisVR') {
    res.writeHead(301, { Location: SUB + url.search });
    res.end();
    return;
  }
  if (!p.startsWith(SUB)) {
    served.push([404, p]);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not under /TennisVR/');
    return;
  }
  p = p.slice(SUB.length) || 'index.html';
  if (p.endsWith('/')) p += 'index.html';
  const file = path.resolve(DIST, p);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    served.push([404, url.pathname]);
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
    return;
  }
  served.push([200, url.pathname]);
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(PORT, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${server.address().port}${SUB}`;

// ---------------------------------------------------------------- checks --
const failures = [];
const notes = [];
// Chromium's software GL chatter is not the app's
const IGNORE = [/GL Driver Message/i, /GPU stall/i, /WebGL: INVALID_ENUM/i, /Automatic fallback to software WebGL/i];

async function open(browser, query, { wait = true } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const problems = [];
  page.on('console', (m) => {
    const t = m.type();
    if (t === 'error' && !IGNORE.some((r) => r.test(m.text()))) problems.push(`console ${t}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()} (${r.failure() && r.failure().errorText})`));
  page.on('response', (r) => {
    if (r.status() >= 400) problems.push(`HTTP ${r.status()}: ${r.url()}`);
  });
  await page.goto(`${BASE}${query}`, { waitUntil: 'load', timeout: 60000 });
  if (wait) await page.waitForFunction(() => window.__tvr && window.__tvr.game && window.__tvr.stats.calls > 0, null, { timeout: 90000 });
  return { page, problems };
}
function report(name, problems, extra = '') {
  if (problems.length) failures.push(`${name}:\n    ${problems.slice(0, 10).join('\n    ')}`);
  notes.push(`${problems.length ? 'FAIL' : 'ok  '} ${name}${extra ? `: ${extra}` : ''}`);
}

const browser = await chromium.launch();
try {
  // 1-2. the landing page: it draws, the panel's toggle works, a setting reaches the game
  {
    const { page, problems } = await open(browser, '?debug&seed=3');
    const r = await page.evaluate(async () => {
      const t = window.__tvr;
      const body = document.body;
      const toggle = document.getElementById('toggle');
      const was = body.classList.contains('panel-hidden');
      toggle.click();
      await new Promise((ok) => setTimeout(ok, 300));
      const flipped = body.classList.contains('panel-hidden') !== was;
      toggle.click();
      await new Promise((ok) => setTimeout(ok, 300));
      const sel = document.getElementById('surface');
      let setting = 'no #surface';
      if (sel) {
        const want = [...sel.querySelectorAll('[value]')].map((o) => o.value || o.getAttribute('value')).find((v) => v && v !== t.settings.surface);
        const opt = sel.tagName === 'SELECT' ? null : sel.querySelector(`[value="${want}"]`);
        if (sel.tagName === 'SELECT') {
          sel.value = want;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (opt) opt.click();
        await new Promise((ok) => setTimeout(ok, 500));
        setting = t.settings.surface === want ? '' : `surface ${t.settings.surface}, wanted ${want}`;
      }
      return { ready: document.readyState, calls: t.stats.calls, flipped, setting, panel: !!document.getElementById('panel') };
    });
    const bad = [...problems];
    if (r.ready !== 'complete' || !r.panel) bad.push(`landing not ready (${r.ready}, panel ${r.panel})`);
    if (!r.flipped) bad.push('the panel toggle did nothing');
    if (r.setting) bad.push(`a setting did not reach the game: ${r.setting}`);
    report('landing page interactive', bad, `${r.calls} draw calls, toggle ${r.flipped ? 'works' : 'dead'}, setting ${r.setting || 'applied'}`);
    await page.close();
  }
  // 3. the exhibition: the ball moves, points are played
  {
    const { page, problems } = await open(browser, '?nopanel&debug&seed=3&speed=4');
    const p0 = await page.evaluate(() => window.__tvr.game.ball.state.position.toArray());
    let moved = 0;
    let last = p0;
    const t0 = Date.now();
    while (Date.now() - t0 < SECONDS * 1000) {
      await page.waitForTimeout(500);
      const p = await page.evaluate(() => window.__tvr.game.ball.state.position.toArray());
      moved += Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]);
      last = p;
    }
    const st = await page.evaluate(() => ({ points: window.__tvr.game.stats.points, serves: window.__tvr.game.stats.serves, time: window.__tvr.game.time, err: window.__tvr.lastError || '' }));
    const bad = [...problems];
    if (st.err) bad.push(`__tvr.lastError: ${st.err}`);
    if (moved < 5) bad.push(`the ball hardly moved (${moved.toFixed(1)} m sampled)`);
    if (st.points < 1) bad.push(`no point played in ${SECONDS} s (game time ${st.time.toFixed(1)} s)`);
    report('exhibition match', bad, `${st.points} points, ${st.serves} serves, ball moved ${moved.toFixed(0)} m (sampled), game time ${st.time.toFixed(0)} s`);
    await page.close();
  }
  // 4. a session through the fake headset: the XR frame loop for a few seconds, then with the officials' fallback
  for (const [name, q] of [
    ['fake-XR session', '?nopanel&debug&fakexr=1&seed=4'],
    ['fake-XR session, officials fallback', '?nopanel&debug&fakexr=1&seed=4&officialsFallback'],
  ]) {
    const { page, problems } = await open(browser, q);
    const a = await page.evaluate(() => ({ fake: window.__tvr.fake.time, game: window.__tvr.game.time }));
    await page.waitForTimeout(6000);
    const b = await page.evaluate(() => ({ fake: window.__tvr.fake.time, game: window.__tvr.game.time, calls: window.__tvr.stats.calls, err: window.__tvr.lastError || '', presenting: window.__tvr.presenter.vr, fallback: window.__tvr.world && window.__tvr.world.venueMaterial ? 'RIG_STATIC' in (window.__tvr.world.venueMaterial.defines || {}) : null }));
    const bad = [...problems];
    if (!(b.fake > a.fake)) bad.push(`the fake headset's frames did not run (fake time ${a.fake} -> ${b.fake})`);
    if (!b.presenting) bad.push('not a headset session (presenter.vr false)');
    if (b.err) bad.push(`__tvr.lastError: ${b.err}`);
    if (!(b.calls > 0)) bad.push('nothing drawn');
    if (q.includes('officialsFallback') && b.fallback !== true) bad.push('the officials fallback did not switch the venue program');
    if (!q.includes('officialsFallback') && b.fallback !== false) bad.push(`the venue program is the fallback without a link failure (${b.fallback})`);
    report(name, bad, `fake time ${a.fake.toFixed(1)} -> ${b.fake.toFixed(1)} s, ${b.calls} draw calls, venue ${b.fallback ? 'static officials' : 'rigged officials'}`);
    await page.close();
  }
} catch (e) {
  failures.push(`the check itself failed: ${e && e.stack ? e.stack : e}`);
} finally {
  await browser.close();
  server.close();
}
const missing = served.filter((s) => s[0] !== 200);
if (missing.length) failures.push(`files not served: ${[...new Set(missing.map((m) => m[1]))].join(', ')}`);
notes.push(`${served.length} requests served from ${DIST} under ${SUB}`);
for (const n of notes) console.log(n);
if (failures.length) {
  console.log(`FAILED\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('OK');

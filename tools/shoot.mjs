// Screenshot + smoke test of the running game in headless Chromium.
//
//   NO_SSL=1 npx vite --port 5201 &            (or npx vite preview --port 5201)
//   node tools/shoot.mjs [--base http://localhost:5201] [--out shots/] [--only name,name]
//                        [--soak 40] [--list]
//
// Each scenario opens a URL with ?debug, waits for moments in the game
// (window.__tvr exposes the live TennisGame), freezes the game on the exact
// event when it matters (__tvr.pauseWhen) and saves a PNG at device scale 1.
// It fails (exit code 1) on any console error or warning from the app, any
// page error, a non-empty __tvr.lastError, or a game that doesn't play points.
// Headless Chromium renders with software GL: judge looks and correctness
// here, not frame rate.
import { SETTINGS_VERSION } from '../src/ui/settings.js';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Playwright is not a project dependency: resolve it the CommonJS way, which
// also finds a globally installed copy (NODE_PATH).
const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const BASE = opt('base', 'http://localhost:5201');
const OUT = opt('out', 'shots');
const ONLY = opt('only', '')
  .split(',')
  .filter(Boolean);
const SOAK = Number(opt('soak', '40')); // seconds of ?speed=8 play (≈ 5 simulated minutes)
fs.mkdirSync(OUT, { recursive: true });

// Console noise that is not the app: Chromium's software GL driver chatter
// and Vite's dev-client messages.
const IGNORE = [/GL Driver Message/i, /GPU stall/i, /\[vite\]/i, /WebGL: INVALID_ENUM/i, /Automatic fallback to software WebGL/i];

const failures = [];
const notes = [];

// The fake headset's prologue (src/app/fakeXR.js FAKE_SCRIPT) runs on fake-XR
// time, and each frame advances it by at most 1/30 s. Headless Chromium's
// software GL draws the 90-degree fake-XR view at ~4 frames a second here
// (measured on this tree and on 36e8103 alike: the menu's Game page at ~47 s
// of wall time, the prologue over at ~92 s), so fake time runs at ~0.13x
// real time and the old 30 s waits were always too short on a machine this
// slow (they passed only where the page drew 15+ fps). Every fake-time wait
// gets this budget instead.
const FAKE_WAIT = Number(opt('fakeWait', '180')) * 1000;

async function open(browser, url, { width = 1280, height = 720, init = null } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  if (init) await page.addInitScript(init);
  const problems = [];
  page.on('console', (m) => {
    const t = m.type();
    if ((t === 'error' || t === 'warning') && !IGNORE.some((r) => r.test(m.text()))) problems.push(`${t}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(`${BASE}${url}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__tvr && window.__tvr.game && window.__tvr.stats.calls > 0, null, { timeout: 30000 });
  return { page, problems };
}

const shot = async (page, name) => {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  notes.push(`saved ${file}`);
  return file;
};

// Freeze the game on the first event matching `pred` (a function source
// string evaluated in the page), wait a frame so it is drawn, run `then`.
async function freezeOn(page, predSrc, timeout = 60000) {
  await page.evaluate((src) => {
    window.__tvr.pauseWhen = new Function('e', 'game', `return (${src})(e, game);`);
  }, predSrc);
  await page.waitForFunction(() => window.__tvr.pausedOn, null, { timeout, polling: 50 });
  await page.waitForTimeout(250); // let a frame or two render with the game frozen
}
const resume = (page) => page.evaluate(() => window.__tvr.resume());
const waitFor = (page, src, timeout = 60000) => page.waitForFunction(new Function(`return (${src})(window.__tvr);`), null, { timeout, polling: 50 });

async function check(name, page, problems, { minPoints = 0 } = {}) {
  const st = await page.evaluate(() => {
    const t = window.__tvr;
    const g = t.game;
    return {
      lastError: t.lastError,
      points: g.stats.points,
      serves: g.stats.serves,
      hits: g.stats.hits,
      humanHits: g.stats.humanHits,
      score: g.mode === 'match' ? g.score.snapshot() : null,
      calls: t.stats.calls,
      triangles: t.stats.triangles,
      state: g.state,
      counts: t.counts,
    };
  });
  if (problems.length) failures.push(`${name}: console/page problems:\n  ${problems.slice(0, 8).join('\n  ')}`);
  if (st.lastError) failures.push(`${name}: __tvr.lastError = ${st.lastError}`);
  if (st.points < minPoints) failures.push(`${name}: only ${st.points} points played (wanted >= ${minPoints})`);
  notes.push(`${name}: points ${st.points}, serves ${st.serves}, hits ${JSON.stringify(st.hits)}, human hits ${st.humanHits}, draw calls ${st.calls}, triangles ${st.triangles}, score ${st.score ? JSON.stringify(st.score.sets) + ' ' + st.score.text : '-'}`);
  return st;
}

// Round 8: Easy's "swing now" cue OFF and ON on a ball 6 m in front of the
// fake headset's eyes (a little to the racket side, at hip height), for a
// court and a time of day: the game frozen at an opponent's hit, the ball
// placed by hand, the cue's uniforms written by hand (ballView.js setGlow /
// setRing). The ball's screen position goes into cue-<tag>.json for the crop
// (tools: the round 8 report crops and enlarges them and measures the ball's
// luminance).
async function cueShots(browser, surface, time) {
  const tag = `${surface}-${time}`;
  const { page, problems } = await open(browser, `/?nopanel&debug&fakexr=1&seed=4&warmup=0&assist=easy&surface=${surface}&time=${time}`);
  await page.evaluate(() => (window.__tvr.fake.time = 60)); // (past the scripted prologue)
  await freezeOn(page, `(e) => e.type === 'hit' && e.by === 'far' && !e.serve`, 240000);
  const at = await page.evaluate(() => {
    const t = window.__tvr;
    const p = t.presenter;
    const bv = p.ballView;
    p._swingCue = () => {}; // (the frame logic is held anyway; nothing else writes the cue)
    t.fake.headPitch = -0.12;
    const h = t.camera.getWorldPosition(new t.camera.position.constructor());
    const side = t.settings.hand === 'left' ? -1 : 1;
    const pos = h.clone().set(h.x + side * 0.55, 1.1, h.z - 6);
    bv.update(pos, pos.clone().set(0, 0, 0), 0, true);
    bv.mesh.scale.setScalar(1);
    t.presenter.callout.clear();
    return { x: pos.x, y: pos.y, z: pos.z, eye: [h.x, h.y, h.z] };
  });
  const out = { tag, ball: at };
  for (const on of [false, true]) {
    await page.evaluate((on) => {
      const bv = window.__tvr.presenter.ballView;
      bv.setGlow(0, on ? 1 : 0);
      bv.setRing(on, 0);
      if (on) bv.setRing(true, 1); // (the ring closed in: it holds)
    }, on);
    await page.waitForTimeout(700);
    const scr = await page.evaluate(({ x, y, z }) => {
      const t = window.__tvr;
      const c = t.renderer.xr.isPresenting ? t.renderer.xr.getCamera() : t.camera;
      c.updateMatrixWorld();
      const v = c.position.clone().set(x, y, z).project(c);
      const el = t.renderer.domElement;
      const w = el.clientWidth;
      const hh = el.clientHeight;
      // the ball's radius on screen (px): its angular size against the vertical field of view
      const d = c.getWorldPosition(c.position.clone()).distanceTo(c.position.clone().set(x, y, z));
      const fov = ((c.fov || 90) * Math.PI) / 180;
      return { px: ((v.x + 1) / 2) * w, py: ((1 - v.y) / 2) * hh, r: (0.0335 / d / Math.tan(fov / 2)) * (hh / 2), w, h: hh };
    }, at);
    out[on ? 'on' : 'off'] = scr;
    await shot(page, `cue-${tag}-${on ? 'on' : 'off'}`);
    // the same through a long lens aimed at the ball (~13 px radius: the ring and the felt can be judged)
    const zr = await page.evaluate(({ x, y, z }) => {
      const t = window.__tvr;
      const c = t.camera;
      const fov0 = c.fov;
      c.fov = 16;
      c.lookAt(x, y, z);
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
      const el = t.renderer.domElement;
      const d = c.getWorldPosition(c.position.clone()).distanceTo(c.position.clone().set(x, y, z));
      return { fov0, px: el.clientWidth / 2, py: el.clientHeight / 2, r: (0.0335 / d / Math.tan((16 * Math.PI) / 360)) * (el.clientHeight / 2), w: el.clientWidth, h: el.clientHeight };
    }, at);
    await page.waitForTimeout(700);
    out[on ? 'onZoom' : 'offZoom'] = zr;
    await shot(page, `cue-${tag}-${on ? 'on' : 'off'}-zoom`);
    await page.evaluate((f) => {
      const c = window.__tvr.camera;
      c.fov = f;
      c.updateProjectionMatrix();
    }, zr.fov0);
  }
  fs.writeFileSync(path.join(OUT, `cue-${tag}.json`), JSON.stringify(out));
  notes.push(`cue ${tag}: ball at ${JSON.stringify(out.off)}`);
  await check(`cue-${tag}`, page, problems);
  await page.close();
}

const SCENARIOS = {
  // round 6: the ball-machine drill (src/game/drill.js). Flat: the broadcast
  // view and the robot's eyes on the machine, a lit target, a hit's burst of
  // sparks; fake XR: the same through main.js's XR handler, and the round's
  // summary card. Draw calls: the drill adds the machine, the targets and the
  // counter and hides the CPU player (checked: at most +3 on a match frame).
  async drill(browser) {
    const D = '&mode=drill&drillPattern=alternate&drillSpeed=slow&assist=easy';
    {
      const { page, problems } = await open(browser, `/?nopanel&debug&robot=1&seed=5${D}`);
      await freezeOn(page, `(e) => e.type === 'drillFeed'`, 90000);
      await resume(page);
      await waitFor(page, `(t) => t.game.ball.state.position.z > -4`, 30000);
      await page.evaluate(() => (window.__tvr.game.paused = true));
      await page.waitForTimeout(300);
      await shot(page, 'drill-flat-machine');
      const v = await page.evaluate(() => {
        const p = window.__tvr.presenter;
        return { machine: p.machine.visible, targets: p.targets.mesh.visible, counter: p.counter.mesh.visible, far: p.farBody.group.visible, calls: window.__tvr.stats.calls, zone: window.__tvr.game.drill.zoneName };
      });
      if (!v.machine || !v.targets || !v.counter || v.far) failures.push(`drill: views ${JSON.stringify(v)}`);
      // the draw-call cost on this very frame: the drill's views off and the CPU player back (a match's frame) vs on
      const dc = await page.evaluate(async () => {
        const t = window.__tvr;
        const p = t.presenter;
        const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        p._drillView = function () {}; // (hold the views as set here for the two frames)
        await frame();
        const on = t.stats.calls;
        p.machine.visible = p.targets.mesh.visible = p.counter.mesh.visible = false;
        p.farBody.group.visible = true;
        await frame();
        const off = t.stats.calls;
        delete p._drillView;
        return { on, off };
      });
      if (dc.on - dc.off > 3) failures.push(`drill: ${dc.on - dc.off} more draw calls than a match frame (wanted <= 3)`);
      notes.push(`drill: draw calls on the same frame: drill ${dc.on}, as a match (views off, the CPU player shown) ${dc.off}: ${dc.on - dc.off >= 0 ? '+' : ''}${dc.on - dc.off}`);
      await resume(page);
      // a lit target hit: the burst
      await freezeOn(page, `(e) => e.type === 'drillScore' && e.result.kind === 'target'`, 240000);
      await resume(page);
      await page.waitForTimeout(120);
      await page.evaluate(() => (window.__tvr.game.paused = true));
      await page.waitForTimeout(300);
      await shot(page, 'drill-flat-burst');
      const d = await page.evaluate(() => ({ score: window.__tvr.game.drill.score, fed: window.__tvr.game.drill.fed, board: window.__tvr.game.board.names }));
      notes.push(`drill (flat): views ${JSON.stringify(v)}; after the first target: score ${d.score}, ball ${d.fed}, board ${JSON.stringify(d.board)}`);
      await resume(page);
      await check('drill-flat', page, problems);
      await page.close();
    }
    {
      const { page, problems } = await open(browser, `/?nopanel&debug&robot=1&fp=1&seed=7${D}`);
      await freezeOn(page, `(e) => e.type === 'drillFeed'`, 90000);
      await resume(page);
      await waitFor(page, `(t) => t.game.ball.state.position.z > 2`, 30000);
      await page.evaluate(() => (window.__tvr.game.paused = true));
      await page.waitForTimeout(300);
      await shot(page, 'drill-fp-incoming');
      await resume(page);
      await check('drill-fp', page, problems);
      await page.close();
    }
    {
      // fake XR: the prologue (walk, turn, the menu's Match page: in a drill Mode · Pattern · Speed · Surface), then the robot plays the drill
      const { page, problems } = await open(browser, `/?nopanel&debug&fakexr=1&seed=4${D}`);
      await waitFor(page, `(t) => t.menu.isOpen && t.pause.page === 'game'`, FAKE_WAIT);
      await page.waitForTimeout(200);
      await shot(page, 'drill-fakexr-menu');
      const rows = await page.evaluate(() => window.__tvr.menu.items.map((i) => i.id));
      if (rows.join(',') !== 'page:tour,mode,drillPattern,drillSpeed,surface,restart,back') failures.push(`drill: the Match page in a drill has ${rows.join(', ')}`);
      await waitFor(page, `(t) => t.fake.prologueDone && !t.menu.isOpen`, FAKE_WAIT);
      // round 6 review: the one-line instruction before the first ball (once a session; the
      // prologue's menu may have taken it down: a new round shows it again here)
      await page.evaluate(() => {
        const t = window.__tvr;
        t.presenter.drillIntroShown = false;
        t.game.restart();
      });
      await waitFor(page, `(t) => t.presenter.callout.current && t.presenter.callout.current.text === 'Hit into the lit zone' && t.presenter.callout.material.opacity > 0.95 && t.xrShell.spawnPhase === 'idle'`, FAKE_WAIT);
      await page.evaluate(() => window.__tvr.freeze('intro'));
      await page.waitForTimeout(300);
      await shot(page, 'drill-fakexr-intro');
      const intro = await page.evaluate(() => ({ state: window.__tvr.game.state, fed: window.__tvr.game.drill.fed }));
      if (intro.state !== 'ready' || intro.fed !== 0) failures.push(`drill: the instruction should show before the first ball ${JSON.stringify(intro)}`);
      await resume(page);
      await freezeOn(page, `(e) => e.type === 'drillFeed'`, FAKE_WAIT);
      await resume(page);
      await waitFor(page, `(t) => t.game.ball.state.position.z > 0`, FAKE_WAIT);
      await page.evaluate(() => (window.__tvr.game.paused = true));
      await page.waitForTimeout(400);
      await shot(page, 'drill-fakexr-machine-target');
      const calls = await page.evaluate(() => window.__tvr.stats.calls);
      await resume(page);
      await freezeOn(page, `(e) => e.type === 'drillScore' && e.result.kind === 'target'`, FAKE_WAIT * 2);
      await resume(page);
      await page.waitForTimeout(400);
      await page.evaluate(() => (window.__tvr.game.paused = true));
      await page.waitForTimeout(400);
      await shot(page, 'drill-fakexr-burst');
      await resume(page);
      // every ball says how it went: a return in the court elsewhere ("IN +2"), then one out ("OUT")
      try {
        await freezeOn(page, `(e) => e.type === 'drillScore' && e.result.kind === 'in'`, FAKE_WAIT * 2);
        await resume(page);
        await waitFor(page, `(t) => t.presenter.callout.current && /^IN /.test(t.presenter.callout.current.text) && t.presenter.callout.material.opacity > 0.95`, 20000);
        await page.evaluate(() => window.__tvr.freeze('in'));
      } catch {
        notes.push('drill: no return landed in but off the target in time: the IN caption shown from a result');
        await page.evaluate(() => {
          const t = window.__tvr;
          t.freeze('in');
          t.presenter.callout.clear();
          t.presenter._drillCall({ kind: 'in', points: 2, mult: 1 });
          t.presenter.callout.update(0.5, t.camera, false);
        });
      }
      await page.waitForTimeout(400);
      await shot(page, 'drill-fakexr-in');
      // (the robot hardly ever hits one out: the caption and its sound from a result, through the presenter's own call)
      const out = await page.evaluate(() => {
        const t = window.__tvr;
        t.presenter.callout.clear();
        const n = t.audio.stats.slices;
        t.presenter._drillCall({ kind: 'out', points: 0, mult: 1 });
        t.presenter.callout.update(0.5, t.camera, false);
        return { text: t.presenter.callout.current && t.presenter.callout.current.text, missing: t.audio.stats.missingLast, n };
      });
      await page.waitForTimeout(400);
      await shot(page, 'drill-fakexr-out');
      if (out.text !== 'OUT') failures.push(`drill: the OUT caption ${JSON.stringify(out)}`);
      // the counter from where you stand: turned to the right, toward the net post
      // (a held frame does not move the fake head: a few frames run with it turned, then it holds)
      await page.evaluate(() => {
        const t = window.__tvr;
        t.presenter.callout.clear();
        t.fake.headYaw = -0.6;
        t.fake.headPitch = 0.02;
        t.resume();
      });
      await page.waitForTimeout(150);
      await page.evaluate(() => window.__tvr.freeze('counter'));
      await page.waitForTimeout(400);
      await shot(page, 'drill-fakexr-counter');
      await page.evaluate(() => {
        const t = window.__tvr;
        t.fake.headYaw = 0;
        t.fake.headPitch = 0;
        t.resume();
      });
      // the round's summary card (a whole round is too long to wait for here): from this run's numbers
      await page.evaluate(() => {
        const t = window.__tvr;
        t.freeze();
        t.fake.headPitch = 0;
        t.presenter.callout.clear();
        const g = t.game;
        g.drill.done = Math.max(g.drill.done, 1);
        t.presenter._drillCard(g, { summary: g.drill.summary(), pattern: g.drill.pattern, speed: g.drill.speed });
        t.presenter.callout.update(0.5, t.camera, false);
      });
      await page.waitForTimeout(500);
      await shot(page, 'drill-fakexr-summary-card');
      // the round really over, and its card gone (it waits 60 s): the prompt stays on the counter and the side board
      const over = await page.evaluate(() => {
        const t = window.__tvr;
        const g = t.game;
        t.presenter.callout.clear();
        g.ball.stop();
        g.drill.pending = false;
        g.drill.fed = g.drill.done = 20;
        g._next = 'drillOver';
        g._afterPoint();
        t.fake.headYaw = -0.62;
        t.fake.headPitch = 0.12;
        t.resume();
        return { state: g.state, info: g.board.info };
      });
      await page.waitForTimeout(1200); // (the board repaints between points, in bands)
      await page.evaluate(() => {
        const t = window.__tvr;
        t.freeze('over');
        t.presenter.callout.clear(); // (as the card times out: it waits 60 s)
      });
      await page.waitForTimeout(400);
      await shot(page, 'drill-fakexr-round-over');
      if (over.state !== 'drillOver' || !/A \/ X: another round/.test(over.info)) failures.push(`drill: the round-over prompt ${JSON.stringify(over)}`);
      // ... and, looking ahead again, the instruction that stays until you choose
      await page.evaluate(() => {
        const t = window.__tvr;
        t.fake.headYaw = 0;
        t.fake.headPitch = 0;
        t.resume();
      });
      // (round 8: the note is "Trigger or A / X: another round", presenter.js DRILL_AGAIN_NOTE: the trigger is the OK of every waiting card)
      await waitFor(page, `(t) => t.presenter.callout.current && /^(Trigger or )?A \\/ X: another round$/.test(t.presenter.callout.current.text) && t.presenter.callout.material.opacity > 0.95`, 20000);
      await page.evaluate(() => window.__tvr.freeze('again'));
      await page.waitForTimeout(400);
      await shot(page, 'drill-fakexr-round-over-note');
      notes.push(`drill (fake XR): round over, board info "${over.info}"`);
      await page.evaluate(() => {
        const t = window.__tvr;
        t.fake.headYaw = 0;
        t.fake.headPitch = 0;
      });
      notes.push(`drill (fake XR): draw calls with the machine and a ball in play ${calls}`);
      await check('drill-fakexr', page, problems);
      await page.close();
    }
  },

  // the landing page with the settings panel over the exhibition
  async landing(browser) {
    const { page, problems } = await open(browser, '/?debug&seed=3');
    await page.waitForTimeout(3500);
    await shot(page, 'landing-panel');
    await check('landing', page, problems);
    await page.close();
    // round 8: a returning player (a kept session report, trophies, a tournament on) and a first-time
    // player, at desktop and phone widths; the details for support opened; Enter VR refused; a start-up
    // that throws. On a phone (a narrow touch screen) the exhibition waits for "Watch the exhibition".
    const KEPT = {
      code: 'ESKA-Z519',
      status: 'Code ESKA-Z519 · 14 min · points 9–5',
      rows: ['SERVE  14 tosses (trigger 12, grip 2) · hit 12 · unhit 2 · blocked 0', 'RETURNS  hit 31 of 35 · missed: no swing 1, slow 0, early 1, late 2 (120 ms), far 0', 'AUTO-MOVE  38 carries · arrived 95 % · 1.4 m · brakes 2 · stick 0', 'PADS  L touch-plus · R touch-plus · rest .02/.00 · lost 3 · EYES 1.62 m', 'FRAMES  90 Hz · late 1 % · CPU 9 ms · Q', 'RACKET  40° up when ready · grip/ray 12°', 'ERRORS  none', 'COACH  60 ms late · zone 1.2× · pace 0.9×'],
      tryLine: 'Try: Looking good! Try the next opponent up.',
      gfx: 'GRAPHICS  Q · 90 Hz asked · projection 3456x1920 · MSAA 4 on tile · fov 0.5 · depth out',
      summary: [['Points won', '9–5'], ['Serves in', '12 of 14'], ['Longest rally', '6 shots'], ['Fastest serve', '96 km/h'], ['Balls returned', '31 of 35'], ['Clean hits', '24 of 31'], ['Frame rate', 'Smooth', 'good']],
      headline: '14 min this session',
      problems: [],
      at: '2026-12-20T18:00:00.000Z',
    };
    const TOUR = { v: 1, current: { id: 'city', seed: 77, results: [{ won: true, text: '4–2' }], formats: {} }, trophies: { club: { count: 1, best: 3 } } };
    const variants = [
      { name: 'landing-returning-desktop', width: 1280, height: 900, returning: true },
      { name: 'landing-returning-phone', width: 390, height: 844, mobile: true, returning: true },
      { name: 'landing-first-time-desktop', width: 1280, height: 900 },
      { name: 'landing-first-time-phone', width: 390, height: 844, mobile: true },
    ];
    for (const v of variants) {
      const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: 1, isMobile: !!v.mobile, hasTouch: !!v.mobile });
      if (v.returning) await ctx.addInitScript(([kept, tour]) => {
        localStorage.setItem('tennisvr.lastReport', JSON.stringify(kept));
        localStorage.setItem('tennisvr.tournament', JSON.stringify(tour));
        localStorage.setItem('tennisvr.warmup', 'easy-1');
      }, [KEPT, TOUR]);
      const p = await ctx.newPage();
      const probs = [];
      p.on('console', (m) => {
        if ((m.type() === 'error' || m.type() === 'warning') && !IGNORE.some((r) => r.test(m.text()))) probs.push(`${m.type()}: ${m.text()}`);
      });
      p.on('pageerror', (e) => probs.push(`pageerror: ${e.message}`));
      await p.goto(`${BASE}/?debug&seed=3`, { waitUntil: 'load' });
      await p.waitForFunction(() => window.__tvr && window.__tvr.game && window.__tvr.stats.calls > 0, null, { timeout: 60000 });
      await p.waitForTimeout(2500);
      await shot(p, v.name);
      const st = await p.evaluate(() => ({ t: window.__tvr.game.time, report: !document.getElementById('session-report').hidden, order: [...document.querySelectorAll('#panel h2')].map((h) => h.textContent) }));
      if (v.mobile) {
        // dormant: nothing plays behind the panel until "Watch the exhibition"
        if (st.t > 0.01) failures.push(`landing: the exhibition plays behind a phone's panel (game time ${st.t})`);
        await p.evaluate(() => document.getElementById('watch') && document.getElementById('watch').click());
        await p.waitForTimeout(1500);
        const t2 = await p.evaluate(() => window.__tvr.game.time);
        if (!(t2 > 0)) failures.push('landing: "Watch the exhibition" did not start it on a phone');
        await shot(p, `${v.name}-watching`);
      } else if (!(st.t > 0)) failures.push('landing: the exhibition does not play on a desktop');
      if (v.returning) {
        await p.evaluate(() => {
          document.getElementById('toggle') && document.body.classList.remove('panel-hidden');
          const box = document.getElementById('session-report');
          box.querySelector('details').open = true;
          box.scrollIntoView();
        });
        await p.waitForTimeout(400);
        await p.locator('#panel').screenshot({ path: path.join(OUT, `${v.name}-details.png`) });
        notes.push(`saved ${path.join(OUT, `${v.name}-details.png`)}`);
      }
      if (st.order[0] !== 'Play style') failures.push(`landing: the sections ${st.order.join(', ')} (Play style first)`);
      if (v.returning && !st.report) failures.push('landing: the kept report is not shown');
      notes.push(`${v.name}: ${JSON.stringify(st)}`);
      if (probs.length) failures.push(`${v.name}: ${probs.join('; ')}`);
      await ctx.close();
    }
    // Enter VR refused: a headset browser whose requestSession is denied
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      await ctx.addInitScript(() => {
        const xr = {
          isSessionSupported: () => Promise.resolve(true),
          requestSession: () => Promise.reject(Object.assign(new Error('The user denied permission to use the device.'), { name: 'NotAllowedError' })),
          addEventListener() {},
          removeEventListener() {},
        };
        Object.defineProperty(navigator, 'xr', { value: xr, configurable: true });
      });
      const p = await ctx.newPage();
      await p.goto(`${BASE}/?debug&seed=3`, { waitUntil: 'load' });
      await p.waitForFunction(() => window.__tvr && window.__tvr.game && window.__tvr.stats.calls > 0 && document.querySelector('#vr-slot > button'), null, { timeout: 60000 });
      await p.click('#vr-slot > button');
      await p.waitForTimeout(600);
      const r = await p.evaluate(() => ({ msg: document.getElementById('vr-error').innerText, hidden: document.getElementById('vr-error').hidden, button: document.querySelector('#vr-slot > button').textContent }));
      await p.locator('#panel').screenshot({ path: path.join(OUT, 'landing-vr-failed.png') });
      notes.push(`saved ${path.join(OUT, 'landing-vr-failed.png')}; ${JSON.stringify(r)}`);
      if (r.hidden || !/Couldn’t start VR/.test(r.msg) || !/ENTER VR/i.test(r.button)) failures.push(`landing: Enter VR refused ${JSON.stringify(r)}`);
      await ctx.close();
    }
    // a start-up that throws: "Couldn't load the game" and a Reload button, not "Getting the court ready" forever
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      const p = await ctx.newPage();
      await p.route('**/src/main.js', (route) => route.fulfill({ contentType: 'application/javascript', body: 'await new Promise((r) => setTimeout(r, 300)); throw new Error("a start-up error (shoot.mjs)");' }));
      await p.goto(`${BASE}/?debug&seed=3`, { waitUntil: 'load' });
      await p.waitForTimeout(1500);
      const r = await p.evaluate(() => ({ msg: document.getElementById('vr-error').innerText, hidden: document.getElementById('vr-error').hidden, kept: localStorage.getItem('tennisvr.bootError') }));
      await p.locator('#panel').screenshot({ path: path.join(OUT, 'landing-boot-failed.png') });
      notes.push(`saved ${path.join(OUT, 'landing-boot-failed.png')}; ${JSON.stringify(r)}`);
      if (r.hidden || !/Couldn’t load the game/.test(r.msg) || !r.kept) failures.push(`landing: a failed start-up ${JSON.stringify(r)}`);
      await ctx.close();
    }
  },

  // round 8: every menu page (its flat canvas and the fake-XR view), the Play
  // style page, an armed confirm mid-match, the score caption before a
  // serve, the end screen, Your session and its Details, the drill plate.
  async menus(browser) {
    const { page, problems } = await open(browser, '/?nopanel&debug&fakexr=1&seed=4&assist=easy&matchLength=one');
    const flat = async (name, which = 'menu') => {
      const url = await page.evaluate((w) => {
        const t = window.__tvr;
        return (w === 'menu' ? t.menu.canvas : w === 'final' ? t.presenter.callout.finalCanvas : t.presenter.callout.canvas).toDataURL('image/png');
      }, which);
      const file = path.join(OUT, `${name}.png`);
      fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      notes.push(`saved ${file}`);
    };
    await page.evaluate(() => (window.__tvr.fake.time = 60));
    await waitFor(page, `(t) => t.fake.prologueDone && !t.menu.isOpen && t.xrShell.spawnPhase === 'idle'`, FAKE_WAIT);
    // the score before a serve (not the first point's: the match card says who serves then). The fake
    // headset runs at a few frames a second on a loaded machine: the score is set and the serve's
    // moment is played through the presenter's own steps rather than waited for.
    await waitFor(page, `(t) => t.game.state === 'ready' && t.game.spawned`, FAKE_WAIT);
    await page.evaluate(() => {
      const t = window.__tvr;
      const g = t.game;
      const P = t.presenter;
      t.freeze('score');
      t.flow.trigger(); // (the match card: ready)
      for (const w of ['near', 'far', 'far', 'near', 'near', 'far']) g.score.pointWonBy(w); // deuce
      g.score.pointWonBy('far'); // advantage to the receiver: a break point
      P.callout.clear();
      P.callout.held = false;
      P._scoreCall(g, { type: 'serveReady', server: g.score.server, serveNumber: 1 });
      P._scoreDueFrame(g, t.camera);
      P.callout.update(0.5, t.camera, false);
    });
    await page.waitForTimeout(500);
    await shot(page, 'menus-score-caption-xr');
    await flat('menus-score-caption-flat', 'caption');
    const cap = await page.evaluate(() => ({ text: window.__tvr.presenter.callout.current.text, sub: window.__tvr.presenter.callout.current.sub, state: window.__tvr.game.state, scale: window.__tvr.presenter.callout.mesh.scale.x }));
    notes.push(`menus: the score caption ${JSON.stringify(cap)}`);
    if (cap.state !== 'ready' || !/ADVANTAGE|DEUCE|–/i.test(cap.text)) failures.push(`menus: the score caption ${JSON.stringify(cap)}`);
    await resume(page);
    // every page of the menu, mid-match (the score in the first page's status)
    const pages = ['main', 'style', 'game', 'tour', 'settings', 'comfort', 'body', 'av', 'mix', 'racket', 'help', 'report', 'details', 'align', 'measure'];
    const rows = {};
    for (const pg of pages) {
      await page.evaluate((pg) => {
        const t = window.__tvr;
        t.freeze(`menu-${pg}`);
        if (!t.menu.isOpen) t.openMenu();
        t.pause.go(pg);
      }, pg);
      await page.waitForTimeout(350);
      await shot(page, `menus-${pg}-xr`);
      await flat(`menus-${pg}-flat`);
      rows[pg] = await page.evaluate(() => ({ title: window.__tvr.menu.title, status: window.__tvr.menu.status, items: window.__tvr.menu.items.map((x) => x.id) }));
      const n = rows[pg].items.filter((id) => !/^(stat|report)\d|^note$|Text$|Hint$|^reportTry$/.test(id)).length;
      if (n > 7) failures.push(`menus: ${pg} has ${n} rows`);
      await resume(page);
    }
    notes.push(`menus: pages ${JSON.stringify(rows)}`);
    // an armed confirm: Match length mid-match
    const armed = await page.evaluate(() => {
      const t = window.__tvr;
      t.freeze('armed');
      t.pause.go('game');
      const inProgress = t.game.score.pointsPlayed;
      t.onMenuAction('matchLength', 1);
      const i = t.menu.items.findIndex((it) => it.id === 'matchLength');
      if (i >= 0) t.menu._setHover(i, 0);
      const it = t.menu.items[i];
      return { inProgress, label: it.label, value: it.value, tone: it.tone };
    });
    await page.waitForTimeout(350);
    await shot(page, 'menus-armed-confirm-xr');
    await flat('menus-armed-confirm-flat');
    notes.push(`menus: the armed confirm ${JSON.stringify(armed)}`);
    if (armed.inProgress > 0 && armed.label !== 'Again to restart') failures.push(`menus: Match length mid-match ${JSON.stringify(armed)}`);
    // the match-over first page and the end screen
    await page.evaluate(() => {
      const t = window.__tvr;
      t.closeMenu();
      t.presenter.callout.clear();
      t.presenter.callout.held = false;
      t.presenter.menuOpen = false; // (the held frame logic would set it next frame)
      t.presenter._matchCard(t.game, { winner: 'near', sets: [[6, 4]] });
      t.presenter.callout.update(0.5, t.camera, false);
    });
    await page.waitForTimeout(500);
    await shot(page, 'menus-end-screen-xr');
    await flat('menus-end-screen-flat', 'final');
    await page.evaluate(() => {
      const t = window.__tvr;
      t.game.state = 'matchOver';
      t.openMenu();
    });
    await page.waitForTimeout(350);
    await shot(page, 'menus-match-over-xr');
    await flat('menus-match-over-flat');
    await check('menus', page, problems);
    await page.close();
    // the lesson's first page, and the drill's plate
    {
      const { page: p2, problems: pr2 } = await open(browser, '/?nopanel&debug&fakexr=1&seed=5&mode=drill&drillPattern=alternate&drillSpeed=slow&assist=easy');
      await p2.evaluate(() => (window.__tvr.fake.time = 60));
      await waitFor(p2, `(t) => t.fake.prologueDone && !t.menu.isOpen && t.xrShell.spawnPhase === 'idle'`, FAKE_WAIT);
      await freezeOn(p2, `(e) => e.type === 'drillFeed'`, 90000);
      await p2.evaluate(() => {
        const t = window.__tvr;
        t.fake.headYaw = -0.62;
        t.fake.headPitch = -0.02;
        t.freeze('plate');
      });
      await p2.waitForTimeout(800);
      await shot(p2, 'menus-drill-plate-xr');
      const plate = await p2.evaluate(() => {
        const c = window.__tvr.presenter.counter;
        const G = 'SCOREBALTDPNGHIWYX0123456789×/★: ';
        return { visible: c.mesh.visible, text: Array.from(c.glyphs).map((g) => (g < 0 ? '.' : G[g % 100])).join('') };
      });
      notes.push(`menus: the drill plate ${JSON.stringify(plate)}`);
      if (!plate.visible || /SCORE|★/.test(plate.text)) failures.push(`menus: the drill plate ${JSON.stringify(plate)}`);
      await p2.evaluate(() => {
        const t = window.__tvr;
        t.fake.headYaw = 0;
        t.fake.headPitch = 0;
        t.resume();
        t.startWarmup();
        t.freeze('lesson');
        t.openMenu();
      });
      await p2.waitForTimeout(400);
      await shot(p2, 'menus-lesson-main-xr');
      const lp = await p2.evaluate(() => window.__tvr.menu.items.map((x) => x.id));
      notes.push(`menus: the lesson's first page ${lp.join(', ')}`);
      await check('menus-drill', p2, pr2);
      await p2.close();
    }
  },

  // AI vs AI exhibition on each surface: serve toss, rally, hit, callout, scoreboard
  async exhibition(browser) {
    for (const surface of ['hard', 'clay', 'grass']) {
      const { page, problems } = await open(browser, `/?nopanel&debug&seed=3&surface=${surface}`);
      await freezeOn(page, `(e, g) => e.type === 'toss' && g.ball.state.position.z < 0`);
      await resume(page);
      await waitFor(page, `(t) => t.game.state === 'toss' && t.game.ball.state.position.y > 2.6`);
      await shot(page, `exh-${surface}-serve-toss`);
      await freezeOn(page, `(e, g) => e.type === 'hit' && !e.serve && g.referee && g.referee.rallyLength >= 3`);
      await shot(page, `exh-${surface}-rally-hit`);
      await resume(page);
      await freezeOn(page, `(e) => e.type === 'call'`, 90000);
      await page.evaluate(() => window.__tvr.resume());
      await page.waitForTimeout(500);
      await shot(page, `exh-${surface}-callout`);
      // the courtside speed display shows the serves in the exhibition too
      const sb = await page.evaluate(() => window.__tvr.presenter.speedBoard.shown);
      if (sb.kind !== 'serve') failures.push(`exhibition-${surface}: the speed display shows ${JSON.stringify(sb)}, not a serve`);
      else notes.push(`exhibition-${surface}: speed display ${sb.digits} km/h ${sb.mid} ${sb.low}`);
      await check(`exhibition-${surface}`, page, problems, { minPoints: 1 });
      await page.close();
    }
  },

  // (assist=full: on Easy a perfect scripted player rallies ~20 shots a point, too long for these waits;
  // Easy itself is covered by the firstPerson and fakexr scenarios and tools/xr-emu.mjs --only easy)
  // RobotHuman on the near side through the real human pipeline, broadcast view
  async robot(browser) {
    const { page, problems } = await open(browser, '/?nopanel&debug&robot=1&seed=5&assist=full');
    await freezeOn(page, `(e) => e.type === 'hit' && e.human && !e.serve`, 90000);
    await shot(page, 'robot-hit');
    await resume(page);
    await waitFor(page, `(t) => t.game.stats.points >= 1`, 90000);
    await check('robot', page, problems, { minPoints: 1 });
    await page.close();
  },

  // the closest thing to the headset view: the robot's eyes, racket in hand
  async firstPerson(browser) {
    for (const surface of ['hard', 'clay', 'grass']) {
      const { page, problems } = await open(browser, `/?nopanel&debug&robot=1&fp=1&seed=5&server=near&surface=${surface}`);
      if (surface === 'hard') {
        // the robot's first toss can come before this listener is in on a slow machine; the next
        // one is a whole point away, and a point on Easy can be a long rally
        await freezeOn(page, `(e, g) => e.type === 'toss' && e.by === 'near'`, 240000);
        await resume(page);
        await waitFor(page, `(t) => t.game.state === 'toss' && t.game.ball.state.velocity.y < 1.5`, 30000);
        await page.evaluate(() => (window.__tvr.game.paused = true));
        await page.waitForTimeout(250);
        await shot(page, 'fp-serve-toss');
        await resume(page);
      }
      await freezeOn(page, `(e, g) => e.type === 'hit' && e.by === 'far' && !e.serve`, 90000);
      await resume(page);
      await waitFor(page, `(t) => t.game.ball.state.position.z > 7 && t.game.ball.state.velocity.z > 0`, 30000);
      await page.evaluate(() => (window.__tvr.game.paused = true));
      await page.waitForTimeout(250);
      await shot(page, `fp-${surface}-incoming`);
      await resume(page);
      await freezeOn(page, `(e) => e.type === 'hit' && e.human`, 60000);
      await shot(page, `fp-${surface}-hit`);
      await resume(page);
      // your shot appears on the speed display during the rally, never near your contact
      await waitFor(page, `(t) => t.presenter.speedBoard.shown.kind !== 'blank'`, 60000);
      const sp = await page.evaluate(() => ({ shown: window.__tvr.presenter.speedBoard.shown, state: window.__tvr.game.state, repaints: window.__tvr.presenter.speedRepaints }));
      notes.push(`firstPerson-${surface}: speed display ${sp.shown.digits} km/h ${sp.shown.mid} ${sp.shown.low} (game ${sp.state}, ${sp.repaints} repaints)`);
      await check(`firstPerson-${surface}`, page, problems);
      await page.close();
    }
    // (round 8) Easy's "swing now" cue off and on, 6 m out: hard / day, clay / golden hour, hard / night
    for (const [surface, time] of [['hard', 'day'], ['clay', 'golden'], ['hard', 'night']]) await cueShots(browser, surface, time);
  },

  // scripted fake XRFrame through main.js's XR handler: walk, snap turn,
  // pause menu pages (Game: change the surface; Racket setup: Grip roll +),
  // then the robot plays via XRInput. Screenshots: the Game page, the Racket
  // setup page before and after the change, the racket in your hand, a far
  // ball (VR legibility scaling), a hit, and the match summary card.
  async fakexr(browser) {
    const { page, problems } = await open(browser, '/?nopanel&debug&fakexr=1&seed=4');
    const start = await page.evaluate(() => ({ z: window.__tvr.xrShell.headWorld().z, yaw: window.__tvr.xrShell.rig.rotation.y, surface: window.__tvr.settings.surface, roll: window.__tvr.settings.gripRollDeg }));
    await waitFor(page, `(t) => t.menu.isOpen && t.pause.page === 'game' && t.menu.hoveredId === 'surface'`, FAKE_WAIT);
    await page.waitForTimeout(150);
    await shot(page, 'fakexr-menu');
    await waitFor(page, `(t) => t.pause.page === 'racket' && t.menu.hoveredId === 'gripRollDeg' && t.menu.hoverPart === 1`, FAKE_WAIT);
    await page.waitForTimeout(150);
    await shot(page, 'fakexr-racket-setup');
    await waitFor(page, `(t) => t.settings.gripRollDeg !== ${JSON.stringify(start.roll)}`, FAKE_WAIT);
    await page.waitForTimeout(150);
    await shot(page, 'fakexr-racket-setup-changed');
    const setup = await page.evaluate(() => ({ roll: window.__tvr.settings.gripRollDeg, rigRoll: window.__tvr.game.racket.trims.rollDeg, saved: JSON.parse(localStorage.getItem('tennisvr.settings') || '{}').gripRollDeg }));
    await waitFor(page, `(t) => t.fake.prologueDone && !t.menu.isOpen`, FAKE_WAIT);
    const mid = await page.evaluate(() => ({ log: window.__tvr.fake.log, surface: window.__tvr.settings.surface, yaw: window.__tvr.xrShell.rig.rotation.y }));
    // look down at the racket in your hand
    await page.evaluate(() => {
      window.__tvr.fake.headPitch = -0.85;
      window.__tvr.game.paused = true;
    });
    await page.waitForTimeout(400);
    await shot(page, 'fakexr-hand');
    const hand = await page.evaluate(() => ({ racket: window.__tvr.presenter.racket.visible, grip: window.__tvr.presenter.gripHand.visible, off: window.__tvr.presenter.offHand.visible }));
    await page.evaluate(() => {
      window.__tvr.fake.headPitch = -0.35;
    });
    await resume(page);
    await freezeOn(page, `(e) => e.type === 'hit' && e.human`, 90000);
    await shot(page, 'fakexr-hit');
    await resume(page);
    await page.evaluate(() => (window.__tvr.fake.headPitch = 0));
    await freezeOn(page, `(e) => e.type === 'hit' && e.by === 'far'`, 90000);
    const far = await page.evaluate(() => ({ scale: window.__tvr.presenter.ballScale, z: window.__tvr.game.ball.state.position.z }));
    await shot(page, 'fakexr-far-ball');
    await resume(page);
    await page.waitForTimeout(3000);
    const end = await page.evaluate(() => ({ haptics: window.__tvr.fake.haptics.length, humanHits: window.__tvr.game.stats.humanHits, tossRetries: window.__tvr.game.stats.tossRetries, hints: window.__tvr.presenter.counters.hints, ticks: window.__tvr.presenter.counters.ticks }));
    // the match summary card, from this run's real stats (a whole set is too long to wait for here)
    await page.evaluate(() => {
      const t = window.__tvr;
      t.freeze(); // hold the frame logic: a point in play would hold the card back
      t.fake.headPitch = 0;
      t.presenter.callout.clear();
      t.presenter._matchCard(t.game, { winner: 'near', sets: [[6, 4]] });
      t.presenter.callout.update(0.5, t.camera, false); // fade it in (the held frames don't)
    });
    await page.waitForTimeout(500);
    await shot(page, 'fakexr-summary-card');
    const did = mid.log.map((x) => x.what);
    const want = ['walk', 'snapRight', 'snapLeft', 'menuOpen', 'aim:page:game', 'click:page:game', 'aim:surface', 'click:surface', 'aim:back', 'click:back', 'aim:page:settings', 'click:page:settings', 'aim:page:racket', 'click:page:racket', 'aim:gripRollDeg+', 'click:gripRollDeg', 'menuClose'];
    for (const w of want) if (!did.includes(w)) failures.push(`fakexr: prologue step ${w} did not run`);
    if (mid.surface === start.surface) failures.push(`fakexr: menu click did not change the surface (${start.surface})`);
    if (setup.roll !== start.roll + 5) failures.push(`fakexr: Grip roll + went ${start.roll} -> ${setup.roll} (wanted +5)`);
    if (setup.rigRoll !== setup.roll) failures.push(`fakexr: the racket rig has roll ${setup.rigRoll}, settings ${setup.roll}`);
    if (setup.saved !== setup.roll) failures.push(`fakexr: the roll was not saved (${setup.saved})`);
    if (!hand.racket || !hand.grip) failures.push(`fakexr: racket / racket hand not visible (${JSON.stringify(hand)})`);
    if (!(far.scale > 1.3)) failures.push(`fakexr: a far ball is not enlarged in VR (scale ${far.scale} at z ${far.z})`);
    if (end.haptics < 1) failures.push('fakexr: no haptic pulse reached the fake actuator');
    if (end.humanHits < 1) failures.push('fakexr: the racket never hit the ball through XRInput');
    notes.push(`fakexr: surface ${start.surface} -> ${mid.surface}; roll ${start.roll} -> ${setup.roll}; prologue ${did.join(', ')}; haptic pulses ${end.haptics}; human hits ${end.humanHits}; serve hints ${end.hints}; ball scale at a far hit ${far.scale.toFixed(2)} (z ${far.z.toFixed(1)}); hands ${JSON.stringify(hand)}`);
    await check('fakexr', page, problems);
    await page.close();
  },

  // (round 8) Easy's "swing now" cue alone (firstPerson runs it too)
  async cue(browser) {
    for (const [surface, time] of [['hard', 'day'], ['clay', 'golden'], ['hard', 'night']]) await cueShots(browser, surface, time);
  },

  // the first-session warm-up (src/ui/tutorial.js) through main.js's XR
  // handler: it stands on the practice court with the game held, the fake
  // walk ticks off "move", its panel shows, and ending it hands the match back
  async warmup(browser) {
    // (assist=full: the classic lesson, whose first steps are move and turn; the Easy lesson: the report scenario)
    const { page, problems } = await open(browser, '/?nopanel&debug&fakexr=1&seed=4&warmup=1&assist=full');
    const s0 = await page.evaluate(() => {
      const t = window.__tvr;
      const w = t.warmup;
      const r = { active: w.active, step: w.step, mode: t.game.mode, holding: w.holding, visible: w.object3D.visible };
      w.skipStep(); // past the welcome (nobody pulls a trigger here)
      return r;
    });
    await waitFor(page, `(t) => t.warmup.completed.includes('move')`, FAKE_WAIT);
    await waitFor(page, `(t) => t.warmup._shown.phase === 'success'`, FAKE_WAIT);
    await page.evaluate(() => window.__tvr.freeze());
    await page.waitForTimeout(250);
    await shot(page, 'warmup-move-done');
    // round 6 review: the end card says both ways on (a trigger: the match; hold A / X: the ball machine)
    await page.evaluate(() => {
      const t = window.__tvr;
      t.resume();
      t.warmup._go(t.warmup.steps.indexOf('done'));
    });
    // (round 9) the fake walk of the move step stopped first: its sprint's comfort ring is not the end card's
    // (on a held lesson step only your own stick motion rings it now: main.js)
    await waitFor(page, `(t) => t.warmup._shown.step === 'done' && !t.warmup.dirty && t.xrShell.loco.speed < 0.05`, FAKE_WAIT);
    await page.evaluate(() => {
      const t = window.__tvr;
      t.freeze('done');
      t.warmup._vis = 1;
      t.warmup.material.opacity = 1;
    });
    await page.waitForTimeout(400);
    await shot(page, 'warmup-done-card');
    const s1 = await page.evaluate(() => {
      const t = window.__tvr;
      t.resume();
      t.warmup.stop('skipped');
      return { mode: t.game.mode, active: t.warmup.active, stored: localStorage.getItem('tennisvr.warmup'), paints: t.warmup.paints };
    });
    if (!s0.active || s0.step !== 'welcome' || s0.mode !== 'rally' || !s0.holding || !s0.visible) failures.push(`warmup: start ${JSON.stringify(s0)}`);
    if (s1.mode !== 'match' || s1.active || s1.stored !== 'classic-1') failures.push(`warmup: end ${JSON.stringify(s1)}`);
    notes.push(`warmup: start ${JSON.stringify(s0)}; the fake walk ticked off "move"; end ${JSON.stringify(s1)}`);
    await check('warmup', page, problems);
    await page.close();
  },

  // a whole match through the robot, fast-forwarded: the summary card and
  // the scoreboard's summary line appear at match point
  async summary(browser) {
    const { page, problems } = await open(browser, '/?nopanel&debug&robot=1&seed=9&speed=16&mode=match&assist=full&matchLength=one');
    await freezeOn(page, `(e) => e.type === 'matchOver'`, 240000);
    await page.waitForTimeout(400);
    const r = await page.evaluate(() => {
      const t = window.__tvr;
      const c = t.presenter.lastCard;
      return { title: c && c.title, rows: c && c.rows, line: t.presenter.summaryLine, board: t.presenter.scoreboard.extras.info, score: t.game.score.snapshot().sets };
    });
    await shot(page, 'summary-board');
    if (!r.title || !r.rows) failures.push('summary: no match summary card at match point');
    else {
      const pts = r.rows.find((x) => x[0] === 'Total points won');
      if (!pts || pts[1] + pts[2] < 24) failures.push(`summary: implausible points won ${JSON.stringify(pts)}`);
    }
    if (!r.line || r.board !== r.line) failures.push(`summary: scoreboard info "${r.board}" is not the summary "${r.line}"`);
    notes.push(`summary: ${r.title}; ${JSON.stringify(r.rows)}; board "${r.board}"; sets ${JSON.stringify(r.score)}`);
    await check('summary', page, problems);
    await page.close();
  },

  // the session start / end handlers (no real XRSession here): start -> end ->
  // start -> end must not throw, and the exhibition must come back and play
  async session(browser) {
    const { page, problems } = await open(browser, '/?nopanel&debug&seed=2');
    const r = await page.evaluate(async () => {
      const t = window.__tvr;
      const xr = t.renderer.xr;
      const kinds = [];
      for (let i = 0; i < 2; i++) {
        xr.dispatchEvent({ type: 'sessionstart' });
        kinds.push(t.game.nearIsHuman ? 'human' : 'ai');
        await new Promise((res) => setTimeout(res, 400));
        xr.dispatchEvent({ type: 'sessionend' });
        kinds.push(t.game.nearIsHuman ? 'human' : 'ai');
        await new Promise((res) => setTimeout(res, 400));
      }
      return { kinds, error: t.lastError };
    });
    if (r.kinds.join() !== 'human,ai,human,ai') failures.push(`session: game kinds ${r.kinds.join()}`);
    await waitFor(page, `(t) => t.game.stats.serves >= 1`, 60000);
    notes.push(`session: start/end x2 -> ${r.kinds.join(' ')}`);
    await check('session', page, problems);
    await page.close();
  },

  // the frame-rate governor through main.js's own XR handler, fed synthetic
  // frame times (no real XRSession here): a 50 Hz session steps to balanced,
  // 36 Hz to performance with one notice; session end rebuilds the venue at
  // 'low'; the next page load starts at the stored tier; a fixed choice
  // rebuilds it at 'high'.
  async graphics(browser) {
    const { page, problems } = await open(browser, '/?nopanel&debug&seed=2');
    const infos = [];
    page.on('console', (m) => {
      if (m.type() === 'info' && m.text().startsWith('perf:')) infos.push(m.text());
    });
    const r = await page.evaluate(async () => {
      const t = window.__tvr;
      const xr = t.renderer.xr;
      const before = { tier: t.perf.tier.id, venue: t.perf.venue, graphics: t.perf.graphics };
      xr.dispatchEvent({ type: 'sessionstart' });
      // (round 8 integration: no notice shows over the ready step or the lesson, the caption slot's rule:
      // this scenario is about the governor, so the first session's lesson goes first)
      if (t.warmup.active) t.warmup.stop('skipped');
      t.presenter.callout.clear(); // the first-session how-to would hold the notice back
      let time = 1000;
      const feed = (seconds, hz) => {
        for (let i = 0; i < seconds * hz; i++) {
          time += 1000 / hz;
          t.xrPerfFrame(time);
        }
      };
      feed(10, 90);
      const steady = t.perf.tier.id;
      feed(10, 50); // 20 ms frames: late at 90 Hz, on time at 72 Hz
      const mid = t.perf.tier.id;
      // (perf pass 3) 36 Hz whatever is drawn: the governor finds out that pixels are not the problem before it
      // steps a tier. Each change of what it asks for and of what is applied, in order
      const path = [];
      const state = () => {
        const p = t.perf;
        return `${p.tier.id} view ${p.xr.scale} light ${p.light}${p.xr.notPixels ? ' not-pixels' : ''}`;
      };
      path.push(state());
      for (let k = 0; k < 160; k++) {
        feed(0.5, 36);
        const now = state();
        if (now !== path[path.length - 1]) path.push(now);
      }
      const low = t.perf;
      // the frames on time again: everything the session can take back comes back, and stays
      const back = [];
      for (let k = 0; k < 160; k++) {
        feed(10, 72);
        const now = state();
        if (now !== (back.length ? back[back.length - 1] : path[path.length - 1])) back.push(now);
      }
      const notice = t.presenter.callout.current ? t.presenter.callout.current.text : '';
      // (round 8 integration: "once per device" is stored once the notice has been up its whole time)
      await new Promise((res) => setTimeout(res, 300));
      // (no XR frame loop runs in this synthetic session: the slot is aged here, as the headset's frames would)
      for (let k = 0; k < 72 * 10 && t.presenter.callout.pending('Graphics adjusted'); k++) t.presenter.callout.update(1 / 72, t.camera, false);
      const world0 = t.world;
      xr.dispatchEvent({ type: 'sessionend' });
      await new Promise((res) => setTimeout(res, 300));
      return { before, steady, mid, path, back, tier: low.tier.id, stepped: low.xr.sessionSteps, pendingVenue: low.tier.venue, notice, rebuilt: t.world !== world0, venue: t.perf.venue, stored: JSON.parse(localStorage.getItem('tennisvr.perf') || '{}'), error: t.lastError };
    });
    await waitFor(page, `(t) => t.game.stats.serves >= 1`, 60000);
    await shot(page, 'graphics-venue-low');
    // the next page load starts at the stored tier, with the light venue
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.__tvr && window.__tvr.game && window.__tvr.stats.calls > 0, null, { timeout: 30000 });
    const reload = await page.evaluate(() => ({ tier: window.__tvr.perf.tier.id, venue: window.__tvr.perf.venue }));
    // a fixed Quality choice on the desktop rebuilds the full venue at once
    const fixed = await page.evaluate(() => {
      const t = window.__tvr;
      t.applySetting('graphics', 'quality');
      return { tier: t.perf.tier.id, venue: t.perf.venue, auto: t.perf.xr.auto };
    });
    await waitFor(page, `(t) => t.game.stats.serves >= 1`, 60000);
    // (round 8, the device pass: a first launch starts at Balanced, perfGovernor.js FIRST_LAUNCH_TIER; a steady
    // 90 Hz keeps it there for the session, 50 Hz frames are on time at its 72 Hz, 36 Hz steps once to Performance)
    if (r.before.graphics !== 'auto' || r.before.tier !== 'balanced' || r.before.venue !== 'high') failures.push(`graphics: first launch ${JSON.stringify(r.before)}`);
    if (r.steady !== 'balanced') failures.push(`graphics: steady 90 Hz moved to ${r.steady}`);
    if (r.mid !== 'balanced' || r.tier !== 'performance' || r.stepped !== 1) failures.push(`graphics: steps ${r.steady} -> ${r.mid} -> ${r.tier} (${r.stepped})`);
    // smaller twice, back to full size (no better for it), then the light path, then the tier, once, with its own light
    // level (perf pass 7: LIGHT.least, 3, kept from then on); the scale's one more try there, and back
    const order = ['balanced view 1 light 0', 'balanced view 0.9 light 0', 'balanced view 0.8 light 0', 'balanced view 1 light 2 not-pixels', 'performance view 1 light 3 not-pixels'];
    if (r.path.slice(0, order.length).join(' > ') !== order.join(' > ')) failures.push(`graphics: the governor's order ${r.path.join(' > ')}`);
    // (perf pass 8: then the fewest draws, light 4, on trial once: taken back here, where nothing helps)
    if (r.path.filter((x) => /light 4/.test(x)).join() !== 'performance view 1 light 4 not-pixels' || r.path.some((x) => /^performance/.test(x) && !/light [34]/.test(x)) || r.path[r.path.length - 1] !== order[4]) failures.push(`graphics: at the end of its answers it rests at ${r.path[r.path.length - 1]}`);
    // (a step to Performance is never taken back below its light level, so there is nothing left to take back)
    if (r.back.some((x) => !/^performance view 1 light 3/.test(x)) || r.back.length > 1) failures.push(`graphics: with the frames on time again ${r.back.join(' > ')}`);
    if (!/Graphics adjusted/.test(r.notice)) failures.push(`graphics: no notice ("${r.notice}")`);
    if (!r.rebuilt || r.venue !== 'low') failures.push(`graphics: venue after session end ${r.venue} (rebuilt ${r.rebuilt})`);
    if (r.stored.tier !== 'performance' || r.stored.notified !== true) failures.push(`graphics: stored ${JSON.stringify(r.stored)}`);
    if (reload.tier !== 'performance' || reload.venue !== 'low') failures.push(`graphics: after reload ${JSON.stringify(reload)}`);
    if (fixed.tier !== 'quality' || fixed.venue !== 'high' || fixed.auto) failures.push(`graphics: fixed Quality ${JSON.stringify(fixed)}`);
    if (!infos.some((x) => /^perf: starting at balanced \(first launch\)$/.test(x)) || !infos.some((x) => /^perf: performance \(late frames \d+ %\)$/.test(x))) failures.push(`graphics: console lines ${JSON.stringify(infos)}`);
    notes.push(`graphics: ${r.steady} -> ${r.mid} -> ${r.path.join(' > ')}; on time again ${r.back.join(' > ')}; notice "${r.notice}"; venue ${r.venue} after the session; stored ${JSON.stringify(r.stored)}; reload ${JSON.stringify(reload)}; fixed ${JSON.stringify(fixed)}; ${infos.join(' | ')}`);
    await check('graphics', page, problems);
    await page.close();
  },

  // the line-call review (src/game/review.js, src/world/hawkEye.js).
  // 2D page (?speed=4: no two bounces in one frame): a real close call on
  // offer is challenged and the game's review runs end to end. Fake headset
  // (software GL runs it at ~1/5 real time, too slow to wait for a close
  // call): the game's real last line-judged bounce is replayed from the
  // presenter's real trail, the challenge built in the page. The replay's
  // clock is held at set moments for the shots (the flight, the slowed
  // bounce, the close-up, the verdict). Checks: a recorded clip (not the
  // fallback), the draw calls with the panel shown and hidden (and the one
  // render-target pass), no render-target pass once it is gone, nothing
  // linked while it runs.
  async hawkeye(browser) {
    const runs = [
      // (round 8 integration: since round 7's opponent changes seed 6's first close call comes ~19 points in
      // (~420 s of play: past the wait at speed 4 on a software-GL machine); seed 7 has one in its first points;
      // speed 4 kept: at 8 the presenter's trail missed the challenged flight, "no recorded flight")
      { name: 'flat', url: '/?nopanel&debug&seed=7&speed=4&matchLength=one', xr: false },
      { name: 'xr', url: '/?nopanel&debug&fakexr=1&seed=4&matchLength=one', xr: true },
    ];
    for (const run of runs) {
      const { page, problems } = await open(browser, run.url);
      const tag = `hawkeye-${run.name}`;
      let info;
      if (run.xr) {
        await waitFor(page, `(t) => t.fake.prologueDone && !t.menu.isOpen`, 300000);
        await waitFor(page, `(t) => t.game.state === 'live'`, 300000);
        await waitFor(page, `(t) => t.game.state === 'pointOver' && t.game.review.noted.valid`, 600000);
      } else await freezeOn(page, `(e, g) => e.type === 'challengeOffer' && Math.abs(g.review.held.margin) < 0.06`, 400000);
      const before = await page.evaluate(() => ({ links: window.__tvr.prof.links, uploads: window.__tvr.prof.events.filter((e) => e.bytes >= 16384).length }));
      if (run.xr) {
        info = await page.evaluate(async () => {
          const t = window.__tvr;
          const g = t.game;
          const p = t.presenter;
          const R = await import('/src/game/review.js');
          const n = g.review.noted;
          g._overTime = 1e9; // stay between points while the shots are taken
          const region = n.serve ? R.callRegion({ service: { server: n.server, serveSide: n.serveSide } }) : R.callRegion({ side: n.hitter === 'near' ? 'far' : 'near' });
          const rv = R.reviewBounce({ x: n.x, z: n.z, vin: n.vin, vout: n.vout }, region);
          // the presenter's own clip round that bounce, from its trail
          Object.assign(p._clipAt, { t: n.time, x: n.x, y: n.y, z: n.z });
          p._clipDue = 0;
          const ev = { type: 'challenge', by: 'near', auto: false, human: true, called: rv.called, serve: n.serve, line: rv.line.name, bounce: { x: n.x, y: n.y, z: n.z, vin: { ...n.vin }, vout: { ...n.vout }, time: n.time }, footprint: { ...rv.fp }, region, lineEdge: { ...rv.line }, in: rv.in, gap: rv.gap, reveal: 4.6, surface: g.surfaceId, left: 3 };
          p._startReplay(g, ev);
          p.hawkEye.hold = true;
          t._hawkReview = { type: 'review', by: 'near', auto: false, human: true, in: rv.in, gap: rv.gap, mm: Math.max(1, Math.round(Math.abs(rv.gap) * 1000)), called: rv.called, overturned: rv.overturned, outcome: rv.overturned ? 'replay' : 'stands' };
          return { ok: true, by: 'near', human: true, called: rv.called, margin: R.judgedMargin(n.x, n.z, region), line: rv.line.name };
        });
      } else {
        info = await page.evaluate(() => {
          const t = window.__tvr;
          const g = t.game;
          const h = g.review.held;
          const r = { by: h.challenger, human: h.human, called: h.called, margin: h.margin, line: h.review.line.name };
          r.ok = g.challenge(h.challenger);
          t.presenter.hawkEye.hold = true;
          return r;
        });
      }
      await waitFor(page, `(t) => t.presenter.hawkEye.active`, 20000);
      const clip = await page.evaluate(() => {
        const p = window.__tvr.presenter;
        // the fallback (syntheticClip) starts at t = -HAWK.before; a recorded one at the game's clock
        return { n: p.clip.n, valid: p.clip.valid, recorded: Math.abs(p.clip.data[0] + 1.15) > 1e-3 };
      });
      const moments = [
        ['flight', 1.0],
        ['bounce', 2.55],
        ['zoom', 3.7],
      ];
      for (const [what, t] of moments) {
        await page.evaluate((s) => window.__tvr.presenter.hawkEye.seek(s), t);
        await page.waitForTimeout(run.xr ? 1500 : 400);
        await shot(page, `r4-hawk-${run.name}-${what}`);
      }
      // the draw calls of one view with the panel shown and hidden, and of one render-target pass
      const draws = await page.evaluate(() => {
        const t = window.__tvr;
        const h = t.presenter.hawkEye;
        const r = t.renderer;
        const count = (vis) => {
          const v = h.object3D.visible;
          h.object3D.visible = vis;
          r.render(t.scene, t.camera);
          h.object3D.visible = v;
          return r.info.render.calls;
        };
        const shown = count(true);
        const hidden = count(false);
        h._render(r);
        const pass = r.info.render.calls;
        h.renders--;
        return { shown, hidden, pass, renders: h.renders };
      });
      // the verdict
      if (run.xr) await page.evaluate(() => window.__tvr.presenter._onReview(window.__tvr.game, window.__tvr._hawkReview));
      else {
        await resume(page);
        await page.evaluate(() => (window.__tvr.game.review.t = 4.6)); // skip to the verdict (as a second A / X press does)
      }
      await waitFor(page, `(t) => t.presenter.hawkEye.info && t.presenter.hawkEye.info.revealed`, 20000);
      if (!run.xr) await page.evaluate(() => window.__tvr.freeze('hawkeye'));
      await page.evaluate(() => window.__tvr.presenter.hawkEye.seek(window.__tvr.presenter.hawkEye.revealAt + 0.9));
      await page.waitForTimeout(run.xr ? 1500 : 400);
      await shot(page, `r4-hawk-${run.name}-verdict`);
      const verdict = await page.evaluate(() => ({ ...window.__tvr.presenter.hawkEye.info, calls: window.__tvr.calls.slice(-4) }));
      const after = await page.evaluate(() => ({ links: window.__tvr.prof.links, uploads: window.__tvr.prof.events.filter((e) => e.bytes >= 16384).length }));
      // let it finish: hidden, and no more render-target passes
      await page.evaluate(() => (window.__tvr.presenter.hawkEye.hold = false));
      if (!run.xr) await resume(page);
      await waitFor(page, `(t) => !t.presenter.hawkEye.active`, 90000);
      const r0 = await page.evaluate(() => window.__tvr.presenter.hawkEye.renders);
      await page.waitForTimeout(1500);
      const end = await page.evaluate(() => ({ renders: window.__tvr.presenter.hawkEye.renders, visible: window.__tvr.presenter.hawkEye.object3D.visible }));
      if (run.xr) await page.evaluate(() => (window.__tvr.game._overTime = 0));
      if (!info.ok) failures.push(`${tag}: the challenge was refused ${JSON.stringify(info)}`);
      if (!clip.valid || !clip.recorded) failures.push(`${tag}: the replay used no recorded flight ${JSON.stringify(clip)}`);
      if (draws.shown - draws.hidden !== 1 || draws.pass !== 1) failures.push(`${tag}: draw calls ${JSON.stringify(draws)} (wanted +1 for the panel, 1 for the pass)`);
      if (!(draws.renders > 10)) failures.push(`${tag}: only ${draws.renders} render-target passes while it showed`);
      if (end.renders !== r0 || end.visible) failures.push(`${tag}: still rendering once hidden (${r0} -> ${end.renders}, visible ${end.visible})`);
      if (after.links !== before.links) failures.push(`${tag}: ${after.links - before.links} shader programs linked during the review`);
      notes.push(`${tag}: ${info.by}${info.human ? ' (you)' : ''} challenged a ${info.called} call on the ${info.line} (judged margin ${(info.margin * 100).toFixed(1)} cm); review ${verdict.in ? 'IN' : 'OUT'} ${verdict.mm} mm${verdict.overturned ? ', overturned' : ''}; clip ${clip.n} samples (recorded ${clip.recorded}); calls ${JSON.stringify(verdict.calls)}; draw calls per view ${draws.hidden} -> ${draws.shown} with the panel, + ${draws.pass} for the render-target pass; RT passes while shown ${draws.renders}; programs linked ${after.links - before.links}; texture uploads >= 16 kB during it ${after.uploads - before.uploads}`);
      await check(tag, page, problems);
      await page.close();
    }
  },

  // Round 5b's first-run flow (src/ui/tutorial.js Easy lesson, the Session
  // report page, the serve hint, "Ready…" after an overlay), in the fake
  // headset and flat (the canvases as painted, and the landing page's copy
  // of the report after a session). Example numbers are fed into the
  // diagnostics (the brief's example), so the report page shows a full set.
  async report(browser) {
    const { page, problems } = await open(browser, '/?nopanel&debug&fakexr=1&seed=4&warmup=1&assist=easy&ready=1');
    const flat = async (name, what) => {
      const url = await page.evaluate((w) => (w === 'menu' ? window.__tvr.menu.canvas : window.__tvr.warmup.canvas).toDataURL('image/png'), what);
      const file = path.join(OUT, `${name}.png`);
      fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      notes.push(`saved ${file}`);
    };
    // (round 8) the ready step first: which hand holds the racket, then (eyes under 1.35 m) "Playing seated?";
    // held at once (the fake headset's robot pulls triggers of its own), each card painted and placed by hand
    const r0 = await page.evaluate(() => {
      const t = window.__tvr;
      t.freeze('ready');
      t.fake.time = 60; // past the scripted prologue (walk, turns, menu clicks): this scenario drives the lesson itself
      const w = t.warmup;
      const was = { step: w.step, steps: [...w.steps], handsHidden: w.handsHidden };
      if (w.step !== 'ready') {
        w.stop('skipped');
        t.startWarmup({ ready: true });
      }
      return was;
    });
    if (r0.step !== 'ready' || r0.steps[0] !== 'ready' || !r0.handsHidden) failures.push(`report: the ready step did not come first ${JSON.stringify(r0)}`);
    for (const phase of ['hand', 'confirm', 'seated']) {
      await page.evaluate((phase) => {
        const t = window.__tvr;
        const w = t.warmup;
        const P = t.presenter;
        w.readyPhase = phase;
        w.readyHand = 'right';
        w._paint();
        w._placed = false;
        w._place(0, t.camera, t.game);
        w._vis = 1;
        w.material.opacity = 1;
        for (const m of [P.racket, P.gripHand, P.offHand]) m.visible = phase !== 'hand';
        t.fake.headPitch = phase === 'hand' ? 0 : 0;
      }, phase);
      await page.waitForTimeout(600);
      await shot(page, `ready-${phase}-xr`);
      await flat(`ready-${phase}-flat`, 'warmup');
    }
    const s0 = await page.evaluate(() => {
      const t = window.__tvr;
      const w = t.warmup;
      w.readyPhase = 'seatedConfirm';
      w._next(); // (the lesson's clocks start now)
      return { active: w.active, lesson: w.lesson, steps: [...w.steps], step: w.step, mode: t.game.mode, holding: w.holding, stepTime: w.stepTime };
    });
    if (!s0.active || s0.lesson !== 'easy' || s0.step !== 'serve' || s0.mode !== 'serve' || s0.stepTime !== 0) failures.push(`report: the Easy lesson did not start after the ready step ${JSON.stringify(s0)}`);
    const cards = [
      ['serve', 'try'],
      ['serve', 'hold'],
      ['serve', 'tip'],
      ['serve', 'tips'],
      ['serve', 'success'],
      ['rally', 'try'],
      ['done', 'try'],
      ['done', 'practise'],
    ];
    for (const [id, variant] of cards) {
      const i = s0.steps.indexOf(id) - 1; // (the card's number in the lesson: the ready step is not one)
      await page.evaluate(
        ([id, variant]) => {
          const t = window.__tvr;
          const w = t.warmup;
          t.resume();
          if (variant === 'practise') w.notDone.push('serve'); // (a step not really done: the end card leads to practice)
          w._go(w.steps.indexOf(id));
          if (variant === 'tip') w._tip();
          if (variant === 'tips') for (let k = 0; k < 5; k++) w._fail(); // (round 8: the second of the tips, and the skip offered)
          if (variant === 'success') {
            // (held at once and painted: in play the tick waits for a safe moment, and Easy moves on without it
            // if the robot's toss or rally never gives one; round 8)
            t.freeze('report');
            w._success('84 km/h');
            w._paint();
          }
        },
        [id, variant],
      );
      await waitFor(page, `(t) => t.warmup._shown.step === '${id}' && t.warmup._shown.phase === '${variant === 'success' ? 'success' : 'try'}' && !t.warmup.dirty`, FAKE_WAIT);
      // (a ball step does not wait in the try phase: the robot may serve it off for real before the shot)
      await page.evaluate(([variant]) => {
        const w = window.__tvr.warmup;
        if (variant !== 'success' && w.phase !== 'try') {
          w.phase = 'try';
          w._paint();
        }
      }, [variant]);
      // (round 7) a step that switches the practice mode respawns you behind a fade: freezing
      // mid-fade shot a black frame (easy-3-done-xr). Wait for the spawn and the fade to be over.
      if (variant !== 'success') await waitFor(page, `(t) => { const s = t.xrShell; const f = s && s.fade; return (!s || s.spawnPhase === 'idle') && (!f || f.isClear) && !(t.game && t.game.spawnRequest); }`, FAKE_WAIT);
      await page.evaluate((variant) => {
        const t = window.__tvr;
        const w = t.warmup;
        t.freeze('report');
        w._vis = 1;
        w.material.opacity = 1;
        w.skipMaterial.opacity = 1;
        if (variant === 'hold') {
          w._skipArmed = true;
          w._skipT = 0;
          w.holdSkip(0.45, true); // A / X held for 0.45 s of the 0.8
        }
      }, variant);
      await page.waitForTimeout(600);
      const tag = `easy-${i + 1}-${id}${variant === 'try' ? '' : `-${variant}`}`;
      await shot(page, `${tag}-xr`);
      await flat(`${tag}-flat`, 'warmup');
      await page.evaluate(() => {
        const w = window.__tvr.warmup;
        w.holdSkip(0, false);
      });
    }
    const lesson = await page.evaluate(() => {
      const t = window.__tvr;
      t.resume();
      const w = t.warmup;
      const r = { bottom: w.lastBottom, h: w.canvas.height };
      w.stop('skipped');
      return { ...r, mode: t.game.mode, stored: localStorage.getItem('tennisvr.warmup') };
    });
    if (lesson.stored !== 'easy-1' || lesson.mode !== 'match') failures.push(`report: after the Easy lesson ${JSON.stringify(lesson)}`);
    // the serve hint, while you hold the ball (the robot may toss first: then it is skipped)
    try {
      await waitFor(page, `(t) => t.presenter.callout.current && t.presenter.callout.current.hint && t.presenter.callout.material.opacity > 0.9`, 60000);
      await page.evaluate(() => window.__tvr.freeze('hint'));
      await page.waitForTimeout(600);
      await shot(page, 'serve-hint-xr');
      await page.evaluate(() => window.__tvr.resume());
    } catch {
      // the robot tosses at once: show the hint as it would be shown while you hold the ball
      await page.evaluate(() => {
        const t = window.__tvr;
        t.freeze('hint');
        const c = t.presenter.callout;
        c.clear();
        c.show(c.hintText, { small: true, seconds: 600 });
        c.update(0.5, t.camera, false);
      });
      await page.waitForTimeout(600);
      await shot(page, 'serve-hint-xr');
      await page.evaluate(() => window.__tvr.resume());
      notes.push('report: the robot tossed before the serve hint could be caught: shown by hand for the shot');
    }
    // "Ready…" after a system overlay (no menu)
    const ready = await page.evaluate(() => {
      const t = window.__tvr;
      t.onVisibility('visible-blurred');
      const r = { pausedBlurred: t.vis.paused, menu: t.menu.isOpen };
      t.onVisibility('visible');
      return { ...r, ready: t.presenter.callout.current && t.presenter.callout.current.text };
    });
    await waitFor(page, `(t) => t.presenter.callout.current && t.presenter.callout.current.text === 'Ready…' && t.presenter.callout.material.opacity > 0.9`, 30000);
    await page.evaluate(() => window.__tvr.freeze('ready'));
    await page.waitForTimeout(500);
    await shot(page, 'ready-after-overlay-xr');
    if (!ready.pausedBlurred || ready.menu || ready.ready !== 'Ready…') failures.push(`report: overlay ${JSON.stringify(ready)}`);
    // the Session report page, with the brief's example numbers fed in
    const rep = await page.evaluate(() => {
      const t = window.__tvr;
      t.resume();
      const d = t.diag;
      const c = { 'toss.trigger': 9, 'toss.grip': 3, 'toss.blocked': 4, 'toss.unhit': 2, 'serve.hit': 10, 'contact.zone': 26, 'contact.early': 3, 'contact.late': 2, 'miss.noSwing': 1, 'miss.slow': 1, 'miss.early': 2, 'miss.late': 5, 'automove.carries': 38, 'automove.arrived': 36, 'automove.brakes': 2, 'track.regains': 3 };
      for (const k in c) d.count(k, c[k]);
      for (const ms of [60, 90, 120, 95, 85]) d.sample('miss.lateMs', ms);
      for (const m of [1.2, 1.4, 1.6]) d.sample('automove.metres', m);
      d.set('toss.blockedWhy', 'grip held');
      d.set('pad.left.rest', 0.02);
      d.set('pad.right.rest', 0);
      t.openMenu();
      t.pause.go('help');
      const help = t.menu.items.map((x) => x.id);
      t.pause.go('report');
      return { help, items: t.menu.items.map((x) => (x.kind === 'stat' ? `${x.label}  ${x.value}` : x.label || x.id)), status: t.menu.status, rects: t.menu.rects.map((r) => r.h) };
    });
    await page.waitForTimeout(800);
    await page.evaluate(() => window.__tvr.freeze('report'));
    await page.waitForTimeout(400);
    await shot(page, 'session-report-xr');
    await flat('session-report-flat', 'menu');
    // (round 8) its Details: the diagnostic rows and the code, as many pages as they need
    const det = [];
    for (let k = 0; k < 4; k++) {
      const d = await page.evaluate((k) => {
        const t = window.__tvr;
        if (k === 0) t.pause.go('details');
        else t.onMenuAction('details:more');
        return { title: t.menu.title, status: t.menu.status, more: t.menu.items.some((x) => x.id === 'details:more'), rows: t.menu.items.filter((x) => x.kind === 'text').map((x) => x.label) };
      }, k);
      await page.waitForTimeout(400);
      await shot(page, `session-details-${k + 1}-xr`);
      await flat(`session-details-${k + 1}-flat`, 'menu');
      det.push(d);
      if (!d.more) break;
    }
    notes.push(`report: Details ${JSON.stringify(det)}`);
    if (rep.help.join() !== 'warmup,coach,resetCoach,page:report,newPlayer,back') failures.push(`report: Help rows ${rep.help}`);
    if (!/^Code [0-9A-Z]{4}-[0-9A-Z]{4}/.test(det[0].status)) failures.push(`report: the Details' status "${det[0].status}"`);
    if (/Code/.test(rep.status)) failures.push(`report: the code on the player's page "${rep.status}"`);
    if (rep.rects[rep.rects.length - 1] < 84) failures.push(`report: the Back row is ${rep.rects[rep.rects.length - 1]} px`);
    notes.push(`report: the Easy lesson ${JSON.stringify(s0)}; after it ${JSON.stringify(lesson)}; overlay ${JSON.stringify(ready)}; report rows:\n    ${rep.items.join('\n    ')}\n    status: ${rep.status}; row heights ${rep.rects.join(' ')}`);
    await check('report-xr', page, problems);
    await page.close();
    // flat: the landing page's copy after a session ends
    const p2 = await open(browser, '/?debug&seed=3');
    const landing = await p2.page.evaluate(async () => {
      const t = window.__tvr;
      const xr = t.renderer.xr;
      xr.dispatchEvent({ type: 'sessionstart' });
      const d = t.diag;
      const c = { 'toss.trigger': 9, 'toss.grip': 3, 'serve.hit': 10, 'contact.zone': 26, 'miss.late': 5, 'automove.carries': 38, 'automove.arrived': 36 };
      for (const k in c) d.count(k, c[k]);
      await new Promise((res) => setTimeout(res, 300));
      xr.dispatchEvent({ type: 'sessionend' });
      await new Promise((res) => setTimeout(res, 300));
      const box = document.getElementById('session-report');
      box.scrollIntoView();
      return { hidden: box.hidden, text: box.innerText, stored: !!localStorage.getItem('tennisvr.lastReport') };
    });
    await p2.page.waitForTimeout(400);
    const pf = path.join(OUT, 'session-report-landing.png');
    await p2.page.locator('#panel').screenshot({ path: pf });
    notes.push(`saved ${pf}`);
    if (landing.hidden || !landing.stored || !/Clean hits|Serves in|Points won/.test(landing.text) || /SERVE/.test(landing.text)) failures.push(`report: landing copy ${JSON.stringify(landing)}`);
    await check('report-landing', p2.page, p2.problems);
    await p2.page.close();
    // (round 8) a player whose stored Auto-move was the old default (the glide) is moved to the blink once,
    // and told at the next session start (settings.js version 7; the fake headset shows it with ?notice=1)
    const p3 = await open(browser, '/?nopanel&debug&fakexr=1&seed=4&notice=1', {
      init: () => {
        if (!sessionStorage.getItem('r8notice')) {
          sessionStorage.setItem('r8notice', '1');
          localStorage.setItem('tennisvr.settings', JSON.stringify({ v: 6, autoMove: 'auto', hand: 'right' }));
        }
      },
    });
    await p3.page.evaluate(() => (window.__tvr.fake.time = 60));
    // (it waits for the first point's end: the fake headset's first rally can be long. Round 8 integration: on
    // Easy the scripted player hardly ever misses, so a rally can outlast the wait: after 30 s a live point is
    // ended through the game's own decision, a winner for you)
    for (let k = 0; k < 60; k++) {
      const st = await p3.page.evaluate(() => ({ state: window.__tvr.game.state, points: window.__tvr.game.stats.points }));
      if (st.points > 0) break;
      if (k >= 6 && st.state === 'live') {
        await p3.page.evaluate(() => window.__tvr.game._decide({ type: 'point', winner: 'near', reason: 'winner' }, null));
        break;
      }
      await p3.page.waitForTimeout(5000);
    }
    // (closing fixes: the notice's words since the closing pass's hybrid, settings.js BLINK_NOTICE: "Auto-move now glides
    // you a short way, or blinks you to a far ball"; this waited for "quick blink", round 8's, until its timeout)
    await waitFor(p3.page, `(t) => t.presenter.callout.current && /blinks you to a far ball/.test(t.presenter.callout.current.text) && t.presenter.callout.material.opacity > 0.9`, 3 * FAKE_WAIT);
    await p3.page.evaluate(() => window.__tvr.freeze('notice'));
    await p3.page.waitForTimeout(500);
    await shot(p3.page, 'blink-notice-xr');
    // (round 8 integration: the one-time flag is cleared once the notice has been up its whole time, src/ui/callout.js onDone)
    await p3.page.evaluate(() => window.__tvr.resume());
    // (closing fixes) the CPU's serve no longer waits for a notice (game.js SERVE_GATE: a notice does not hold
    // it): the notice is up only between points now, a few seconds a gap (cut by each point's call, it comes
    // back for what it had left: callout.js NOTICE.resumeBack), over several points; the scripted rallies on
    // Easy can be long, so as for the first point above a live point still going after 10 s is ended through
    // the game's decision, for up to 72 x 5 s
    for (let k = 0; k < 72; k++) {
      const st = await p3.page.evaluate(() => ({ pending: window.__tvr.presenter.callout.pending('Auto-move now glides you a short way, or blinks you to a far ball'), state: window.__tvr.game.state }));
      if (!st.pending) break;
      if (st.state === 'live' && k % 2 === 1) await p3.page.evaluate(() => window.__tvr.game._decide({ type: 'point', winner: 'near', reason: 'winner' }, null));
      await p3.page.waitForTimeout(5000);
    }
    await waitFor(p3.page, `(t) => !t.presenter.callout.pending('Auto-move now glides you a short way, or blinks you to a far ball')`, FAKE_WAIT);
    const nt = await p3.page.evaluate(() => ({ autoMove: window.__tvr.settings.autoMove, notice: window.__tvr.settings.blinkNotice, stored: JSON.parse(localStorage.getItem('tennisvr.settings')) }));
    if (nt.autoMove !== 'autoBlink' || nt.notice !== false || nt.stored.blinkNotice !== false || nt.stored.v !== SETTINGS_VERSION) failures.push(`report: the blink notice ${JSON.stringify(nt)}`);
    notes.push(`report: the blink notice: ${JSON.stringify({ autoMove: nt.autoMove, notice: nt.notice, storedV: nt.stored.v, storedNotice: nt.stored.blinkNotice })}`);
    await check('report-blink-notice', p3.page, p3.problems);
    await p3.page.close();
  },

  // round 7: the time of day (src/world/timeOfDay.js; ?time=day|golden|night).
  // For each session: the robot's eyes with an incoming ball on each surface
  // (as firstPerson), the broadcast view of the exhibition, the fake headset's
  // Sound & display page with the Time of day row, and one frame on the
  // Performance tier (the light venue). On one frozen rally frame of the
  // exhibition, the renderer's own counters at each session: Day draws what
  // the page drew before any switch, golden hour and night at most +2; at most
  // 2 programs over Day's start-up set, and none linked by a switch; the
  // switch's time, uploads and links. Optional: --times night,golden.
  async time(browser) {
    const TIMES = opt('times', 'day,golden,night').split(',');
    const SURF = ['hard', 'clay', 'grass'];
    // the renderer's counters on the frozen frame, switching through every session
    const counts = async (page) =>
      page.evaluate(async (times) => {
        const t = window.__tvr;
        const gl = t.renderer.getContext();
        const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        let links = 0;
        let uploads = 0;
        let bytes = 0;
        const link = gl.linkProgram.bind(gl);
        gl.linkProgram = (p) => (links++, link(p));
        const wrap = (name) => {
          const f = gl[name].bind(gl);
          gl[name] = (...a) => {
            uploads++;
            const w = a.find((x) => x && x.width) || null;
            bytes += w ? w.width * w.height * 4 : typeof a[5] === 'number' && typeof a[4] === 'number' ? a[3] * a[4] * 4 : 0;
            return f(...a);
          };
        };
        wrap('texImage2D');
        wrap('texSubImage2D');
        const start = t.settings.time;
        await new Promise((r) => setTimeout(r, 7000)); // the frozen frame settles (the hit's flash, a callout, the bounce marks fading on their own clock)
        await frame();
        const out = { start, programs0: t.renderer.info.programs.length, rows: [] };
        for (const time of [...times, start]) {
          const l0 = links;
          const u0 = uploads;
          const b0 = bytes;
          const t0 = performance.now();
          t.applySetting('time', time);
          const ms = performance.now() - t0;
          await frame();
          const c1 = t.stats.calls;
          await frame();
          out.rows.push({ time, calls: Math.max(c1, t.stats.calls), programs: t.renderer.info.programs.length, textures: t.renderer.info.memory.textures, tris: t.stats.triangles, ms: Math.round(ms * 100) / 100, links: links - l0, uploads: uploads - u0, kb: Math.round((bytes - b0) / 1024), glow: t.world.group.getObjectByName('floodlight-glow').visible });
        }
        gl.linkProgram = link;
        return out;
      }, TIMES);
    // 1. the robot's eyes, an incoming ball, each surface
    for (const time of TIMES) {
      for (const surface of SURF) {
        const name = `time-${time}-fp-${surface}`;
        const { page, problems } = await open(browser, `/?nopanel&debug&robot=1&fp=1&seed=5&server=near&surface=${surface}&time=${time}`);
        await freezeOn(page, `(e, g) => e.type === 'hit' && e.by === 'far' && !e.serve`, 240000);
        await resume(page);
        await waitFor(page, `(t) => t.game.ball.state.position.z > 7 && t.game.ball.state.velocity.z > 0`, 30000);
        await page.evaluate(() => (window.__tvr.game.paused = true));
        await page.waitForTimeout(250);
        await shot(page, `${name}-incoming`);
        const w = await page.evaluate(() => ({ time: window.__tvr.world.time, setting: window.__tvr.settings.time }));
        if (w.time !== time || w.setting !== time) failures.push(`${name}: ?time=${time} gave world ${w.time}, setting ${w.setting}`);
        await check(name, page, problems);
        await page.close();
      }
    }
    // 2. the exhibition's broadcast view, and the counters on its frozen rally frame
    for (const time of TIMES) {
      const name = `time-${time}-exh`;
      const { page, problems } = await open(browser, `/?nopanel&debug&seed=3&surface=hard&time=${time}`);
      await freezeOn(page, `(e, g) => e.type === 'hit' && !e.serve && g.referee && g.referee.rallyLength >= 2`, 120000);
      await shot(page, `${name}-rally`);
      if (time === TIMES[0]) {
        const c = await counts(page);
        const row = (x) => c.rows.find((r) => r.time === x);
        const base = c.rows[c.rows.length - 1]; // back at the start session: what the page drew before
        const day = row('day') || base;
        for (const r of c.rows) {
          const extra = r.time === 'day' ? 0 : 2;
          if (r.calls - day.calls > extra) failures.push(`time: ${r.time} draws ${r.calls} on the frozen rally frame, Day ${day.calls} (wanted at most +${extra})`);
          if (r.links) failures.push(`time: switching to ${r.time} linked ${r.links} shader programs`);
          if (r.kb > 64) failures.push(`time: switching to ${r.time} uploaded ${r.kb} kB`);
          if (r.time === 'night' ? !r.glow : r.glow) failures.push(`time: the floodlight glow is ${r.glow ? 'drawn' : 'not drawn'} at ${r.time}`);
        }
        if (Math.max(...c.rows.map((r) => r.programs)) > c.programs0) failures.push(`time: programs ${c.programs0} at start, ${c.rows.map((r) => r.programs).join(' / ')} after the switches`);
        notes.push(`time: counters on the frozen rally frame (start ${c.start}, ${c.programs0} programs): ${c.rows.map((r) => `${r.time} ${r.calls} draws, ${r.tris} tris, ${r.programs} programs, ${r.textures} textures, switch ${r.ms} ms / ${r.uploads} uploads ${r.kb} kB / ${r.links} links`).join('; ')}`);
      }
      await check(name, page, problems);
      await page.close();
    }
    // 3. the fake headset: the Sound & display page, the Time of day row hovered, and a switch from it
    for (const time of TIMES) {
      const name = `time-${time}-fakexr`;
      const { page, problems } = await open(browser, `/?nopanel&debug&fakexr=1&seed=4&time=${time}`);
      await page.evaluate(() => (window.__tvr.fake.time = 60)); // past the scripted prologue: this drives the menu itself
      await waitFor(page, `(t) => t.fake.prologueDone && t.xrShell.headWorld().z > 5`, FAKE_WAIT); // standing at the baseline: the menu opens in front of the head
      const m = await page.evaluate(async () => {
        const t = window.__tvr;
        t.closeMenu();
        t.openMenu();
        t.pause.go('av');
        const i = t.menu.items.findIndex((it) => it.id === 'time');
        if (i >= 0) t.menu._setHover(i, 0);
        return { ids: t.menu.items.map((it) => it.id), row: i >= 0 ? t.menu.items[i] : null };
      });
      await page.waitForTimeout(600);
      await shot(page, `${name}-menu`);
      if (!m.row || m.row.label !== 'Time of day') failures.push(`${name}: no Time of day row on Sound & display (${m.ids.join(', ')})`);
      // a click on the row steps to the next session, through the menu's own path (behind the fade)
      const sw = await page.evaluate(async () => {
        const t = window.__tvr;
        const before = t.settings.time;
        t.onMenuAction('time', 1);
        await new Promise((r) => setTimeout(r, 2500));
        return { before, after: t.settings.time, world: t.world.time, saved: JSON.parse(localStorage.getItem('tennisvr.settings') || '{}').time, row: t.menu.items.find((it) => it.id === 'time').value };
      });
      const next = { day: 'golden', golden: 'night', night: 'day' }[time];
      if (sw.after !== next || sw.world !== next || sw.saved !== next) failures.push(`${name}: the menu row went ${sw.before} -> ${sw.after} (world ${sw.world}, saved ${sw.saved})`);
      notes.push(`${name}: row "${m.row && m.row.value}"; a click: ${sw.before} -> ${sw.after} ("${sw.row}")`);
      await check(name, page, problems);
      await page.close();
    }
    // 4. the Performance tier (the light venue: no stars, every other floodlight halo)
    for (const time of TIMES) {
      const name = `time-${time}-performance`;
      const { page, problems } = await open(browser, `/?nopanel&debug&seed=3&surface=hard&graphics=performance&time=${time}`);
      await freezeOn(page, `(e, g) => e.type === 'hit' && !e.serve`, 120000);
      await shot(page, `${name}`);
      const v = await page.evaluate(() => ({ venue: window.__tvr.perf.venue, calls: window.__tvr.stats.calls, tris: window.__tvr.stats.triangles }));
      if (v.venue !== 'low') failures.push(`${name}: venue ${v.venue}`);
      notes.push(`${name}: ${v.calls} draws, ${v.tris} triangles`);
      await check(name, page, problems);
      await page.close();
    }
  },

  // round 7: the tournament (src/game/tournament.js) through main.js's XR
  // handler in the fake headset: the Match page's Tournament row, the
  // Tournament page, the draw, the pre-match card, the side board's round,
  // a win's card, a loss's card, the trophy moment, the champion panel, the
  // trophy cabinet; then the landing page's tournament line (a record put in
  // storage first: fake XR never writes it). Matches are decided by scoring
  // points through the game (a whole match is too long to play here). Flat
  // copies of the panels' canvases go next to the views. Round 7 review
  // (src/app/tourFlow.js): the pre-match card at the panel's size with the
  // format explained the first time and the light named, the Tournament page
  // mid-match (Back to the match), the restart's confirm, Time (this match),
  // the draw after a loss with its actions, a new session's "continue" draw,
  // the far player's rebuild timed (warmGPU at a match start), and the
  // landing page's confirm before another event replaces this one.
  async tournament(browser) {
    const { page, problems } = await open(browser, '/?nopanel&debug&fakexr=1&seed=4&assist=easy&matchLength=tiebreak');
    const flat = async (name, which) => {
      const url = await page.evaluate((w) => {
        const t = window.__tvr;
        const c = w === 'menu' ? t.menu.canvas : t.presenter.callout.finalCanvas;
        return c.toDataURL('image/png');
      }, which);
      const file = path.join(OUT, `${name}.png`);
      fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      notes.push(`saved ${file}`);
    };
    const shown = (kind) => `(t) => { const c = t.presenter.callout.current; return !!c && !!c.card && (c.card.kind === '${kind}') && t.presenter.callout.material.opacity > 0.95; }`;
    // a match decided through the game: `side` wins every point, then the end screen
    const decide = (side) =>
      page.evaluate((side) => {
        const t = window.__tvr;
        const g = t.game;
        g.paused = false;
        for (let i = 0; i < 200 && !g.score.isOver; i++) {
          // (the decision the match stats count, as _decide would emit it)
          const d = { type: 'point', winner: i % 7 === 3 ? (side === 'near' ? 'far' : 'near') : side, reason: i % 5 === 1 ? 'ace' : 'winner' };
          g.events.push({ type: 'decision', decision: d, server: g.score.server, serveSide: g.score.serveSide, serveNumber: 1, rallyLength: d.reason === 'ace' ? 1 : 3 + (i % 4), margin: null });
          g._scorePoint(d, 3 + (i % 4), '');
          g.events = g.events.filter((e) => e.type === 'score' || e.type === 'decision'); // (the match stats' events; the calls would queue up)
        }
        g._setState('pointOver');
        g._afterPoint();
        return { over: g.score.isOver, text: g.score.scoreText(g.score.winner), state: g.state };
      }, side);
    await page.evaluate(() => {
      window.__tvr.fake.time = 60; // past the scripted prologue: this scenario drives the menu itself
    });
    await waitFor(page, `(t) => t.fake.prologueDone && !t.menu.isOpen && t.xrShell.spawnPhase === 'idle'`, FAKE_WAIT);
    // 1. the Match page with its Tournament row, and the Tournament page
    await page.evaluate(() => {
      const t = window.__tvr;
      t.openMenu();
      t.pause.go('game');
    });
    await page.waitForTimeout(400);
    await shot(page, 'tour-1-match-page');
    await flat('tour-1-match-page-flat', 'menu');
    const rows = await page.evaluate(() => window.__tvr.menu.items.map((i) => i.id));
    if (rows[0] !== 'page:tour' || rows.length > 8) failures.push(`tournament: the Match page's rows ${rows.join(', ')}`);
    await page.evaluate(() => window.__tvr.onMenuAction('page:tour'));
    await page.waitForTimeout(300);
    await shot(page, 'tour-2-tournament-page');
    await flat('tour-2-tournament-page-flat', 'menu');
    // 2. start the City Championship: the draw, the game held
    await page.evaluate(() => window.__tvr.onMenuAction('tour:start:city'));
    await waitFor(page, shown('bracket'), FAKE_WAIT);
    await page.waitForTimeout(300);
    await shot(page, 'tour-3-draw');
    await flat('tour-3-draw-flat', 'final');
    const s1 = await page.evaluate(() => ({ ...window.__tvr.tourFlow.state(), paused: window.__tvr.game.paused, far: window.__tvr.game.names.far, round: window.__tvr.game.roundTag, fmt: window.__tvr.game.format, surface: window.__tvr.world.surface }));
    if (!s1.hold || s1.await !== 'play' || !s1.inMatch || s1.fmt !== 'quick' || s1.surface !== 'clay') failures.push(`tournament: after the start ${JSON.stringify(s1)}`);
    // 3. A / X: the pre-match card (the first Quick match: the format explained)
    await page.evaluate(() => window.__tvr.tourFlow.tourPress());
    await waitFor(page, `(t) => { const c = t.presenter.callout.current; return !!c && !!c.card && /^Quarter-final/.test(c.card.title) && t.presenter.callout.material.opacity > 0.95; }`, FAKE_WAIT);
    await page.evaluate(() => window.__tvr.freeze('intro'));
    await page.waitForTimeout(300);
    await shot(page, 'tour-4-prematch');
    await flat('tour-4-prematch-flat', 'final');
    const pre = await page.evaluate(() => {
      const c = window.__tvr.presenter.callout.current.card;
      return { title: c.title, explain: c.explain, kind: c.kind, await: window.__tvr.flow.await, seen: localStorage.getItem('tennisvr.formatsSeen') };
    });
    notes.push(`tournament: pre-match card ${JSON.stringify(pre)}`);
    if (pre.kind !== 'intro' || !pre.explain || !/·/.test(pre.title) || pre.await !== 'intro') failures.push(`tournament: the pre-match card ${JSON.stringify(pre)}`);
    // 4. the side board with the round, between points: look right at it
    await resume(page);
    await page.evaluate(() => {
      const t = window.__tvr;
      t.flow.trigger(); // (ready: the pre-match card goes)
      t.presenter.callout.clear();
      t.game.paused = false;
      t.fake.headYaw = -0.62;
      t.fake.headPitch = 0.05;
    });
    await waitFor(page, `(t) => t.game.board.sub && t.game.board.sub.includes('QUARTER') && t.presenter.boardRepaints > 0 && !t.presenter.scoreboard.pending`, FAKE_WAIT);
    await page.evaluate(() => window.__tvr.freeze('board'));
    await page.waitForTimeout(500);
    await shot(page, 'tour-5-board-round');
    const tag = await page.evaluate(() => window.__tvr.game.board.sub);
    notes.push(`tournament: the side board's tag "${tag}"`);
    await page.evaluate(() => {
      const t = window.__tvr;
      t.fake.headYaw = 0;
      t.fake.headPitch = 0;
    });
    await resume(page);
    // the Match page during a tournament match: this match's length and court
    await page.evaluate(() => {
      const t = window.__tvr;
      t.openMenu();
      t.pause.go('game');
    });
    await page.waitForTimeout(300);
    await flat('tour-5b-match-page-in-match-flat', 'menu');
    const rowsIn = await page.evaluate(() => window.__tvr.menu.items.map((i) => i.id).join(','));
    if (rowsIn !== 'page:tour,mode,matchLength,surface,restart,back') failures.push(`tournament: the Match page in a tournament match: ${rowsIn}`);
    // the Tournament page mid-match: Back to the match first; Restart this match asks first
    await page.evaluate(() => window.__tvr.onMenuAction('page:tour'));
    await page.waitForTimeout(300);
    await shot(page, 'tour-5c-tournament-page-in-match');
    await flat('tour-5c-tournament-page-in-match-flat', 'menu');
    const tp = await page.evaluate(() => window.__tvr.menu.items.map((i) => `${i.id}:${i.label}`));
    if (!/^tour:back:Back to the match$/.test(tp[0])) failures.push(`tournament: the Tournament page mid-match ${tp.join(', ')}`);
    // (round 8 integration) an armed row reverts after CONFIRM_S s of wall time, which a slow software-GL
    // machine can spend before a later evaluate reads it: the confirm's clock is frozen while it is checked
    // and shot (and the row read in the same evaluate as the click), then given back
    const rc = await page.evaluate(() => {
      const t = window.__tvr;
      const n0 = t.pause.now();
      window.__shootPauseNow = t.pause.now;
      t.pause.now = () => n0;
      t.onMenuAction('tour:restart');
      const i = t.menu.items.findIndex((it) => it.id === 'tour:restart');
      if (i >= 0) t.menu._setHover(i, 0);
      return { row: t.menu.items.find((it) => it.id === 'tour:restart').label, same: t.game.opts.tourKey };
    });
    await page.waitForTimeout(300);
    await shot(page, 'tour-5d-restart-confirm');
    await flat('tour-5d-restart-confirm-flat', 'menu');
    if (rc.row !== 'Restart? Pull again to confirm') failures.push(`tournament: the restart row ${JSON.stringify(rc)}`); // (round 9: 'Pull', the trigger's verb everywhere)
    // Length (this match) mid-match asks first too
    const lc = await page.evaluate(() => {
      const t = window.__tvr;
      t.pause.go('game');
      t.onMenuAction('matchLength', 1);
      const i = t.menu.items.findIndex((it) => it.id === 'matchLength');
      if (i >= 0) t.menu._setHover(i, 0);
      return { ...t.menu.items.find((it) => it.id === 'matchLength') };
    });
    await page.waitForTimeout(300);
    await flat('tour-5e-length-confirm-flat', 'menu');
    await page.evaluate(() => {
      // (the confirm's clock back: see the restart row above)
      if (window.__shootPauseNow) window.__tvr.pause.now = window.__shootPauseNow;
      window.__tvr.pause.armed = null;
    });
    if (!/^Again to restart$/.test(lc.label) || lc.tone !== 'danger') failures.push(`tournament: the Length row mid-match ${JSON.stringify(lc)}`);
    // Sound & display: Time (this match), the light in use
    await page.evaluate(() => {
      const t = window.__tvr;
      t.pause.go('av');
      const i = t.menu.items.findIndex((it) => it.id === 'time');
      if (i >= 0) t.menu._setHover(i, 0);
    });
    await page.waitForTimeout(300);
    await shot(page, 'tour-5f-time-this-match');
    await flat('tour-5f-time-this-match-flat', 'menu');
    const tr = await page.evaluate(() => ({ row: window.__tvr.menu.items.find((it) => it.id === 'time'), world: window.__tvr.world.time }));
    if ('time' in (await page.evaluate(() => window.__tvr.settings)) && (!tr.row || tr.row.label !== 'Time (this match)')) failures.push(`tournament: the Time row in a tournament match ${JSON.stringify(tr)}`);
    notes.push(`tournament: Time row ${JSON.stringify(tr.row && { label: tr.row.label, value: tr.row.value })}, world ${tr.world}`);
    await page.evaluate(() => window.__tvr.closeMenu());
    // 5. a win: through to the semi-final
    const w1 = await decide('near');
    await waitFor(page, shown('final'), FAKE_WAIT);
    await page.evaluate(() => window.__tvr.freeze('win'));
    await page.waitForTimeout(400);
    await shot(page, 'tour-6-win-card');
    await flat('tour-6-win-card-flat', 'final');
    const after1 = await page.evaluate(() => ({ ...window.__tvr.tourFlow.state(), banner: window.__tvr.presenter.lastCard.banner, round: window.__tvr.tour.current.round }));
    if (after1.after !== 'through' || after1.round !== 1) failures.push(`tournament: after a win ${JSON.stringify(after1)}`);
    // 6. A / X: the next match (the draw with the quarter-finals' results, A / X again), then a loss
    await resume(page);
    await page.evaluate(() => window.__tvr.tourFlow.tourPress());
    await waitFor(page, shown('bracket'), FAKE_WAIT);
    await page.waitForTimeout(300);
    await flat('tour-7-draw-after-qf-flat', 'final');
    await page.evaluate(() => window.__tvr.tourFlow.tourPress());
    await decide('far');
    await waitFor(page, shown('final'), FAKE_WAIT);
    await page.evaluate(() => window.__tvr.freeze('loss'));
    await page.waitForTimeout(400);
    await shot(page, 'tour-8-loss-card');
    await flat('tour-8-loss-card-flat', 'final');
    const after2 = await page.evaluate(() => ({ ...window.__tvr.tourFlow.state(), status: window.__tvr.tour.current.status, time: window.__tvr.world.time }));
    if (after2.after !== 'out' || after2.status !== 'lost') failures.push(`tournament: after a loss ${JSON.stringify(after2)}`);
    // 6b. B / Y › Tournament › View the draw after the loss: its way back in and its way out
    await resume(page);
    await page.evaluate(() => {
      const t = window.__tvr;
      t.openMenu();
      t.onMenuAction('page:tour');
      t.onMenuAction('tour:draw');
    });
    await waitFor(page, shown('bracket'), FAKE_WAIT);
    await page.waitForTimeout(300);
    await shot(page, 'tour-8b-draw-after-loss');
    await flat('tour-8b-draw-after-loss-flat', 'final');
    const dl = await page.evaluate(() => ({ actions: window.__tvr.presenter.callout.current.card.actions, ...window.__tvr.tourFlow.state() }));
    if (!dl.actions.length || dl.actions[0][1] !== 'Play it again' || dl.await !== 'replay' || !dl.hold) failures.push(`tournament: the draw after a loss ${JSON.stringify(dl)}`);
    // 7. A / X: play it again (the pre-match card: the semi-final at golden hour), win it, then the final at night: won, the trophy moment
    await page.evaluate(() => window.__tvr.tourFlow.tourPress());
    await waitFor(page, `(t) => { const c = t.presenter.callout.current; return !!c && !!c.card && /^Semi-final/.test(c.card.title) && t.presenter.callout.material.opacity > 0.95; }`, FAKE_WAIT);
    await waitFor(page, `(t) => t.xrShell.spawnPhase === 'idle' && t.camera.getObjectByName('comfort-fade').material.uniforms.uFade.value === 0`, FAKE_WAIT);
    await page.evaluate(() => window.__tvr.freeze('intro-sf'));
    await page.waitForTimeout(300);
    await shot(page, 'tour-8c-prematch-semi-final');
    await flat('tour-8c-prematch-semi-final-flat', 'final');
    const sfc = await page.evaluate(() => ({ title: window.__tvr.presenter.callout.current.card.title, explain: window.__tvr.presenter.callout.current.card.explain, time: window.__tvr.world.time }));
    notes.push(`tournament: the semi-final's card ${JSON.stringify(sfc)}`);
    if ('time' in (await page.evaluate(() => window.__tvr.settings)) && !/golden hour/i.test(sfc.title)) failures.push(`tournament: the semi-final's light is not named ${JSON.stringify(sfc)}`);
    await resume(page);
    // 7b. a new headset session with the tournament on: its draw, "continue the semi-final"
    await page.evaluate(() => window.__tvr.flow.sessionStart());
    await waitFor(page, shown('bracket'), FAKE_WAIT);
    await waitFor(page, `(t) => t.xrShell.spawnPhase === 'idle' && t.camera.getObjectByName('comfort-fade').material.uniforms.uFade.value === 0`, FAKE_WAIT);
    await page.waitForTimeout(300);
    await shot(page, 'tour-8d-session-continue');
    await flat('tour-8d-session-continue-flat', 'final');
    const sc = await page.evaluate(() => ({ actions: window.__tvr.presenter.callout.current.card.actions, next: window.__tvr.presenter.callout.current.card.next, ...window.__tvr.tourFlow.state() }));
    if (!sc.actions.length || sc.actions[0][1] !== 'Continue' || !/semi-final/.test(sc.next) || !sc.hold) failures.push(`tournament: the session's continue panel ${JSON.stringify(sc)}`);
    notes.push(`tournament: the session's continue panel ${JSON.stringify(sc)}`);
    // the far player's rebuild at a match start (a new body + warmGPU, behind the venue's fade: src/app/venue.js),
    // timed: ms, the fade's opacity when it ran, uploads, programs linked (two rebuilds)
    const fp = await page.evaluate(async () => {
      const t = window.__tvr;
      const fadeU = t.camera.getObjectByName('comfort-fade').material.uniforms.uFade;
      const n0 = t.farLog.length;
      for (const kit of [{ shirt: 0x7a4fd0, shorts: 0x23262e }, { shirt: 0x2f9e6e, shorts: 0xf2f2ee }]) {
        const n = t.farLog.length;
        t.setVenue(t.world.surface, t.world.time, { handed: n > n0 ? 'right' : 'left', kit });
        for (let i = 0; i < 2400 && t.farLog.length === n; i++) await new Promise((r) => setTimeout(r, 25));
        for (let i = 0; i < 2400 && fadeU.value > 0; i++) await new Promise((r) => setTimeout(r, 25));
      }
      return t.farLog.slice(n0);
    });
    if (fp.length !== 2 || fp.some((r) => !r.built || r.opacity < 0.999 || r.links > 0)) failures.push(`tournament: the far player's rebuild ${JSON.stringify(fp)} (wanted: behind a black fade, no program linked)`);
    notes.push(`tournament: the far player's rebuild + warmGPU at a match start ${JSON.stringify(fp)}`);
    await page.evaluate(() => window.__tvr.tourFlow.tourPress()); // the pre-match card
    await page.waitForTimeout(300);
    await page.evaluate(() => window.__tvr.flow.trigger());
    await decide('near');
    await waitFor(page, shown('final'), FAKE_WAIT);
    await resume(page);
    await page.evaluate(() => window.__tvr.tourFlow.tourPress()); // the draw
    await waitFor(page, shown('bracket'), FAKE_WAIT);
    await page.evaluate(() => window.__tvr.tourFlow.tourPress()); // the final
    await page.waitForTimeout(600);
    const fin = await page.evaluate(() => ({ time: window.__tvr.world.time, fmt: window.__tvr.game.format, gracious: window.__tvr.game.opts.gracious }));
    const calls0 = await page.evaluate(() => window.__tvr.stats.calls);
    await decide('near');
    // (round 8, the art pass: round 7's gold sparks (bursts counted in _ceremony.n) are now the cup on its
    // table and the confetti, src/world/ceremony.js: two draws while it lasts; the confetti well under way here)
    await waitFor(page, `(t) => t.presenter.ceremonyActive && t.presenter._ceremony.t >= 1.5 && t.presenter.callout.material.opacity > 0.9`, FAKE_WAIT);
    await page.evaluate(() => window.__tvr.freeze('ceremony'));
    await page.waitForTimeout(300);
    // the ceremony's cost on this very frame: the cup and the confetti shown vs hidden
    const dcs = await page.evaluate(async () => {
      const t = window.__tvr;
      const objs = t.presenter.ceremony.objects;
      const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await frame();
      const on = t.stats.calls;
      for (const o of objs) o.visible = false;
      await frame();
      const off = t.stats.calls;
      for (const o of objs) o.visible = true;
      await frame();
      return { on, off };
    });
    const calls1 = dcs.on;
    if (dcs.on - dcs.off !== 2) failures.push(`tournament: the cup and the confetti cost ${dcs.on - dcs.off} draw calls (wanted 2)`);
    notes.push(`tournament: draw calls on the ceremony's frame: cup and confetti on ${dcs.on}, off ${dcs.off}`);
    await shot(page, 'tour-9-trophy-moment');
    await flat('tour-9-champion-end-flat', 'final');
    // the sparks without the card in front of them
    await page.evaluate(() => {
      const t = window.__tvr;
      t.presenter.callout.object3D.visible = false;
    });
    await page.waitForTimeout(300);
    await shot(page, 'tour-9b-sparks');
    const cer = await page.evaluate(() => ({ sparks: window.__tvr.presenter.ceremony.confetti.visible && window.__tvr.presenter.ceremony.trophy.visible, reaction: window.__tvr.game.far.pose.reaction, trophies: window.__tvr.tour.record.trophies, stored: localStorage.getItem('tennisvr.tournament') }));
    notes.push(`tournament: the final ${JSON.stringify(fin)}; ceremony ${JSON.stringify({ sparks: cer.sparks, reaction: cer.reaction })}; draw calls before the final point ${calls0}, in the ceremony ${calls1}; trophies ${JSON.stringify(cer.trophies)}`);
    if (!cer.sparks || cer.reaction !== 'apology' || !(cer.trophies.city && cer.trophies.city.count === 1)) failures.push(`tournament: the trophy moment ${JSON.stringify(cer)}`);
    if (cer.stored !== null) failures.push('tournament: fake XR wrote the real record');
    if ('time' in (await page.evaluate(() => window.__tvr.settings)) && fin.time !== 'night') failures.push(`tournament: the final is not at night (${fin.time})`);
    // 8. A / X: the champion panel
    await resume(page);
    await page.evaluate(() => window.__tvr.tourFlow.tourPress());
    await waitFor(page, shown('champion'), FAKE_WAIT);
    await page.waitForTimeout(300);
    await shot(page, 'tour-10-champion');
    await flat('tour-10-champion-flat', 'final');
    // 9. the trophy cabinet
    await page.evaluate(() => {
      const t = window.__tvr;
      t.presenter.callout.clear();
      t.openMenu();
      t.pause.go('tour');
      t.pause.go('trophies');
    });
    await page.waitForTimeout(400);
    await shot(page, 'tour-11-trophies');
    await flat('tour-11-trophies-flat', 'menu');
    await page.evaluate(() => window.__tvr.closeMenu());
    await check('tournament', page, problems);
    await page.close();
    // 10. the landing page's line, from a stored record
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
      await ctx.addInitScript(() => {
        localStorage.setItem('tennisvr.tournament', JSON.stringify({ v: 1, current: { id: 'national', seed: 77, results: [{ won: true, text: '4–2' }], formats: {} }, trophies: { club: { count: 1, best: 3 }, city: { count: 2, best: 3 }, national: { count: 0, best: 1 } } }));
      });
      const p2 = await ctx.newPage();
      const probs = [];
      p2.on('console', (m) => {
        if ((m.type() === 'error' || m.type() === 'warning') && !IGNORE.some((r) => r.test(m.text()))) probs.push(`${m.type()}: ${m.text()}`);
      });
      p2.on('pageerror', (e) => probs.push(`pageerror: ${e.message}`));
      await p2.goto(`${BASE}/?debug&seed=3`, { waitUntil: 'load' });
      await p2.waitForFunction(() => window.__tvr && window.__tvr.game && window.__tvr.stats.calls > 0, null, { timeout: 60000 });
      await p2.evaluate(() => document.getElementById('tournament').scrollIntoView({ block: 'center' }));
      await p2.waitForTimeout(800);
      await shot(p2, 'tour-12-landing');
      const line = await p2.evaluate(() => document.querySelector('#tournament [data-tour=line]').textContent + ' | ' + document.querySelector('#tournament [data-tour=continue]').textContent);
      notes.push(`tournament: the landing page says "${line}"`);
      if (!/^3 trophies · Club Open ★ · City Championship ★★/.test(line)) failures.push(`tournament: the landing line "${line}"`);
      // another event while this one is unfinished: the page asks first (keep it is the default)
      await p2.evaluate(() => document.querySelector('#tournament [data-event=club]').click());
      await p2.waitForTimeout(300);
      await shot(p2, 'tour-12b-landing-confirm');
      const ask = await p2.evaluate(() => ({ shown: !document.querySelector('#tournament [data-tour=confirm]').hidden, q: document.querySelector('#tournament [data-tour=question]').textContent, pending: window.__tvr.flow.pending }));
      notes.push(`tournament: the landing page asks ${JSON.stringify(ask)}`);
      if (!ask.shown || !/^You are in the semi-final of the National Masters\. Start the Club Open instead\?$/.test(ask.q) || ask.pending !== null) failures.push(`tournament: the landing confirm ${JSON.stringify(ask)}`);
      if (probs.length) failures.push(`tournament landing: ${probs.join('; ')}`);
      await ctx.close();
    }
  },

  // minutes of fast-forwarded play: no errors, points keep coming, score advances
  // (the long scenarios ask for one set: a new player's default, a tiebreak to 7, is over in a dozen points)
  async soak(browser) {
    for (const url of ['/?nopanel&debug&seed=9&speed=8', '/?nopanel&debug&robot=1&seed=9&speed=8&mode=match&assist=full&matchLength=one']) {
      const { page, problems } = await open(browser, url);
      const p0 = await page.evaluate(() => window.__tvr.game.stats.points);
      await page.waitForTimeout(SOAK * 1000);
      // (closing pass, verification) how much play fits in SOAK s of wall time depends on the machine (the
      // near rows of the crowd made software rendering slower: 66 s simulated where it was 157 s), and the
      // scripted robot, which never misses, has rallies of 30-40 shots on Assisted since its redesign: one
      // rally could fill the whole wait. So the wait goes on, up to 5 x SOAK more, until three points are
      // in; then points must have kept coming: at least one per simulated minute, and three in all.
      for (let k = 0; k < 10; k++) {
        if ((await page.evaluate(() => window.__tvr.game.stats.points)) >= p0 + 3) break;
        await page.waitForTimeout(SOAK * 500);
      }
      const t = await page.evaluate(() => window.__tvr.game.time);
      const name = url.includes('robot') ? 'soak-robot' : 'soak-exhibition';
      const st = await check(name, page, problems, { minPoints: p0 + Math.max(3, Math.floor(t / 60)) });
      notes.push(`${name}: ${t.toFixed(0)} s of match time simulated`);
      if (name === 'soak-exhibition') await shot(page, 'exh-scoreboard-late');
      void st;
      await page.close();
    }
  },
};

const browser = await chromium.launch();
try {
  for (const [name, fn] of Object.entries(SCENARIOS)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    const t0 = Date.now();
    try {
      await fn(browser);
    } catch (err) {
      failures.push(`${name}: ${err.message.split('\n')[0]}`);
    }
    notes.push(`-- ${name} took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
} finally {
  await browser.close();
}
console.log(notes.join('\n'));
if (failures.length) {
  console.log(`\nFAILED (${failures.length}):\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('\nOK');

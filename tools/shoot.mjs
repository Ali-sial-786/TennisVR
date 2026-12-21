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

async function open(browser, url, { width = 1280, height = 720 } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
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
      if (rows.join(',') !== 'mode,drillPattern,drillSpeed,surface,restart,back') failures.push(`drill: the Match page in a drill has ${rows.join(', ')}`);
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
      await waitFor(page, `(t) => t.presenter.callout.current && t.presenter.callout.current.text === 'A / X: another round' && t.presenter.callout.material.opacity > 0.95`, 20000);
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
    const want = ['walk', 'snapRight', 'snapLeft', 'menuOpen', 'aim:page:game', 'click:page:game', 'aim:surface', 'click:surface', 'aim:back', 'click:back', 'aim:page:racket', 'click:page:racket', 'aim:gripRollDeg+', 'click:gripRollDeg', 'menuClose'];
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
    await waitFor(page, `(t) => t.warmup._shown.step === 'done' && !t.warmup.dirty`, FAKE_WAIT);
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
    const { page, problems } = await open(browser, '/?nopanel&debug&robot=1&seed=9&speed=16&mode=match&assist=full');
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
      feed(10, 36);
      const low = t.perf;
      const notice = t.presenter.callout.current ? t.presenter.callout.current.text : '';
      await new Promise((res) => setTimeout(res, 300));
      const world0 = t.world;
      xr.dispatchEvent({ type: 'sessionend' });
      await new Promise((res) => setTimeout(res, 300));
      return { before, steady, mid, tier: low.tier.id, stepped: low.xr.sessionSteps, pendingVenue: low.tier.venue, notice, rebuilt: t.world !== world0, venue: t.perf.venue, stored: JSON.parse(localStorage.getItem('tennisvr.perf') || '{}'), error: t.lastError };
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
    if (r.before.graphics !== 'auto' || r.before.tier !== 'quality' || r.before.venue !== 'high') failures.push(`graphics: first launch ${JSON.stringify(r.before)}`);
    if (r.steady !== 'quality') failures.push(`graphics: steady 90 Hz moved to ${r.steady}`);
    if (r.mid !== 'balanced' || r.tier !== 'performance' || r.stepped !== 2) failures.push(`graphics: steps ${r.steady} -> ${r.mid} -> ${r.tier} (${r.stepped})`);
    if (!/Graphics adjusted/.test(r.notice)) failures.push(`graphics: no notice ("${r.notice}")`);
    if (!r.rebuilt || r.venue !== 'low') failures.push(`graphics: venue after session end ${r.venue} (rebuilt ${r.rebuilt})`);
    if (r.stored.tier !== 'performance' || r.stored.notified !== true) failures.push(`graphics: stored ${JSON.stringify(r.stored)}`);
    if (reload.tier !== 'performance' || reload.venue !== 'low') failures.push(`graphics: after reload ${JSON.stringify(reload)}`);
    if (fixed.tier !== 'quality' || fixed.venue !== 'high' || fixed.auto) failures.push(`graphics: fixed Quality ${JSON.stringify(fixed)}`);
    if (!infos.some((x) => /^perf: balanced \(late frames \d+ %\)$/.test(x)) || !infos.some((x) => /^perf: performance/.test(x))) failures.push(`graphics: console lines ${JSON.stringify(infos)}`);
    notes.push(`graphics: ${r.steady} -> ${r.mid} -> ${r.tier}; notice "${r.notice}"; venue ${r.venue} after the session; stored ${JSON.stringify(r.stored)}; reload ${JSON.stringify(reload)}; fixed ${JSON.stringify(fixed)}; ${infos.join(' | ')}`);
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
      { name: 'flat', url: '/?nopanel&debug&seed=6&speed=4', xr: false },
      { name: 'xr', url: '/?nopanel&debug&fakexr=1&seed=4', xr: true },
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
    const { page, problems } = await open(browser, '/?nopanel&debug&fakexr=1&seed=4&warmup=1&assist=easy');
    const flat = async (name, what) => {
      const url = await page.evaluate((w) => (w === 'menu' ? window.__tvr.menu.canvas : window.__tvr.warmup.canvas).toDataURL('image/png'), what);
      const file = path.join(OUT, `${name}.png`);
      fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      notes.push(`saved ${file}`);
    };
    const s0 = await page.evaluate(() => {
      const t = window.__tvr;
      t.fake.time = 60; // past the scripted prologue (walk, turns, menu clicks): this scenario drives the lesson itself
      const w = t.warmup;
      return { active: w.active, lesson: w.lesson, steps: [...w.steps], step: w.step, mode: t.game.mode, holding: w.holding };
    });
    if (!s0.active || s0.lesson !== 'easy' || s0.step !== 'serve' || s0.mode !== 'serve') failures.push(`report: the Easy lesson did not start ${JSON.stringify(s0)}`);
    const cards = [
      ['serve', 0, 'try'],
      ['serve', 0, 'hold'],
      ['serve', 0, 'tip'],
      ['serve', 0, 'success'],
      ['rally', 1, 'try'],
      ['done', 2, 'try'],
    ];
    for (const [id, i, variant] of cards) {
      await page.evaluate(
        ([i, variant]) => {
          const t = window.__tvr;
          const w = t.warmup;
          t.resume();
          w._go(i);
          if (variant === 'tip') w._tip();
          if (variant === 'success') w._success('84 km/h');
        },
        [i, variant],
      );
      await waitFor(page, `(t) => t.warmup._shown.step === '${id}' && t.warmup._shown.phase === '${variant === 'success' ? 'success' : 'try'}' && !t.warmup.dirty`, FAKE_WAIT);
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
      return { help, items: t.menu.items.map((x) => x.label || x.id), status: t.menu.status, rects: t.menu.rects.map((r) => r.h) };
    });
    await page.waitForTimeout(800);
    await page.evaluate(() => window.__tvr.freeze('report'));
    await page.waitForTimeout(400);
    await shot(page, 'session-report-xr');
    await flat('session-report-flat', 'menu');
    if (rep.help.join() !== 'warmup,coach,resetCoach,page:report,back') failures.push(`report: Help & report rows ${rep.help}`);
    if (!/^Code [0-9A-Z]{4}-[0-9A-Z]{4}/.test(rep.status)) failures.push(`report: status "${rep.status}"`);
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
    if (landing.hidden || !landing.stored || !/SERVE/.test(landing.text)) failures.push(`report: landing copy ${JSON.stringify(landing)}`);
    await check('report-landing', p2.page, p2.problems);
    await p2.page.close();
  },

  // minutes of fast-forwarded play: no errors, points keep coming, score advances
  async soak(browser) {
    for (const url of ['/?nopanel&debug&seed=9&speed=8', '/?nopanel&debug&robot=1&seed=9&speed=8&mode=match&assist=full']) {
      const { page, problems } = await open(browser, url);
      const p0 = await page.evaluate(() => window.__tvr.game.stats.points);
      await page.waitForTimeout(SOAK * 1000);
      const t = await page.evaluate(() => window.__tvr.game.time);
      const name = url.includes('robot') ? 'soak-robot' : 'soak-exhibition';
      // points keep coming: at least one per 25 s of simulated play (rallies
      // average 5-6 shots, and how much time is simulated depends on the machine)
      const st = await check(name, page, problems, { minPoints: p0 + Math.max(3, Math.floor(t / 25)) });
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

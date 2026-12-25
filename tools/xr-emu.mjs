// The game in a genuine, emulated WebXR session: Meta's Immersive Web
// Emulation Runtime (`iwer`, a devDependency) emulates a Meta Quest 3 with
// Touch Plus controllers as navigator.xr, headless Chromium renders both
// eyes, and the game's own scripted player wears the headset.
//
//   NO_SSL=1 npx vite --port 5251 &          (the dev server: the driver imports src/)
//   node tools/xr-emu.mjs [--base http://localhost:5251] [--out shots/xr-emu]
//                         [--only prologue,serve,lefty,viewscale,play] [--minutes 3] [--throttle 4,6] [--quick]
//                         [--query '&time=night'] (appended to every scenario's URL)
//   (XREMU_WAIT_SCALE=4 in the environment: every wait 4x longer, on a slow machine)
//
// What runs for real: the Enter VR button (three's VRButton) ->
// navigator.xr.requestSession -> three's WebXRManager on the WebXR Layers
// path Quest Browser takes (an XRProjectionLayer through Meta's layers
// polyfill, with the tier's framebuffer scale and 4x MSAA) -> stereo
// ArrayCamera rendering of both eyes -> XRInputSource / Gamepad / haptic
// actuators read by XRInput -> HumanShell, Locomotion, RacketRig, ServeToss,
// the pause menu and its laser, the presenter -> the session's visibility
// changes, updateTargetFrameRate, session end (from the menu and from the
// device) and re-entry. The iwer bundle is injected before any page script
// (page.addInitScript); index.html and src/ never reference it.
// tools/xr-emu-driver.js (loaded into the page by this tool only) feeds
// RobotHuman's head and grip poses, sticks and buttons to the emulated
// device every frame, plus src/app/fakeXR.js's scripted prologue.
//
// Scenarios (each on a fresh browser context, so storage starts empty):
//   prologue  walk, turns, B/Y menu, laser clicks, racket setup; then a
//             rally: callout, spawn fade, far ball, a groundstroke contact,
//             the vignette at a sprint; visible-blurred (paused, no menu,
//             "Ready…" after); Exit VR from the
//             menu, the desktop exhibition, Enter VR again
//   serve     the human serves first: at the baseline, the ball in the off
//             hand, the toss, the serve contact
//   lefty     a left-hander: toss from the right hand, racket-contact pulse
//             on the left controller, B (right controller) opens the menu
//   twohand   Backhand: Two-handed, right- and left-handed: the off controller
//             put on the racket handle engages the two-handed grip (the off
//             hand drawn wrapped round the handle above the racket hand), the
//             robot still makes contact while it is on, and it lets go when
//             the off hand leaves
//   easy      round 5: the Easy play style (the default) played by the
//             clumsy NoviceHuman of test/helpers/sloppyHuman.js (30 cm, 150 ms,
//             35 deg, never the stick): a trigger press tosses, the ball
//             floats down and a clumsy swing serves it into the box; Auto-move
//             carries it to the Beginner's balls and its swings hit them back;
//             the "swing now" cue turns the ball green; no shader linked and
//             no texture uploaded while a ball is in play. Round 5b: this
//             novice holds the ball hand's grip all the time (the trigger
//             press must still toss, through the real XRInput) and takes the
//             racket back as soon as it sees the opponent's ball, while being
//             carried (the carry must still arrive: no swing brake from a
//             take-back); the float stays within 35 deg of the horizon
//   measure   Controls & comfort › Body & movement › Measure me by laser,
//             standing tall with the racket arm up and the racket trigger:
//             eye height and reach stored, the result line shown
//   viewscale polish pass 2: the governor's first answer to late frames in a
//             first session (Auto, Balanced): the viewports of both eyes go to
//             0.9 and 0.8 of the same eye buffer (same size, inside the eye's
//             half, no new layer, no program), only then the tier steps; back
//             to 1 when the governor asks; the picture inside the viewport is
//             the same view. The emulated runtime applies the scale the way
//             Chromium does (INIT_SCRIPT); without that ('play') the game must
//             find out that the request does nothing and step tiers
//   play      a small canvas (software GL is slow) for minutes of play: points,
//             rallies, the score, the match summary; GL counters; the
//             per-frame CPU cost at 1x and under CPU throttling; texture
//             uploads during play; the 'auto' graphics governor stepping
//             through the real updateTargetFrameRate. Round 6: in a live
//             rally or a toss the only uploads allowed are the speed
//             display's (and three's 12 x 12 bone texture); the scoreboard
//             goes up in bands between points; no program linked by the game
//             from Enter VR on (the layers polyfill's own blit program is
//             counted apart); with the menu closed the runtime is asked for
//             one viewer pose (three's, shared with XRInput) and the two grip
//             poses a frame
//
// It fails (exit 1) on any console error or warning from the app, a page
// error, __tvr.lastError, or a failed assertion. Screenshots of the stereo
// output (left eye | right eye, as three rendered them) go to --out, with
// xr-emu-results.json.
//
// What it cannot tell you: real tracking noise and latency, the real
// compositor's timing and reprojection, GPU cost (software GL here) and
// physical feel. The emulator's per-eye projection is symmetric, its frame
// clock is the browser's requestAnimationFrame (here 3-15 frames a second
// under software GL, so the game, which clamps a long frame to 1/30 s, runs
// in slow motion; the governor would step the tier down, so the tier is
// pinned except where the governor itself is checked).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright'); // as tools/shoot.mjs: not a project dependency

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const QUICK = args.includes('--quick');
const BASE = opt('base', 'http://localhost:5251');
const OUT = opt('out', 'shots/xr-emu');
const ONLY = opt('only', '').split(',').filter(Boolean);
const MINUTES = Number(opt('minutes', QUICK ? '0.5' : '3')); // simulated minutes of play in 'play'
const THROTTLE = opt('throttle', QUICK ? '4' : '4,6').split(',').filter(Boolean).map(Number);
const SEED = Number(opt('seed', '7'));
const QUERY = opt('query', ''); // e.g. '&time=night&surface=clay': every page's URL gets it
// XREMU_WAIT_SCALE=4: every wait 4x longer, for a slow software-GL machine (a
// frame of the 1280x700 shot canvas can take 0.35 s; an Easy rally 20-40 s of game time)
const WAIT_SCALE = Number(process.env.XREMU_WAIT_SCALE) || 1;
const SHOT_VIEW = { width: 1280, height: 700 }; // the emulator splits the canvas: one eye per half
const PLAY_VIEW = { width: 640, height: 340 };
fs.mkdirSync(OUT, { recursive: true });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IWER_BUNDLE = fs.readFileSync(path.join(ROOT, 'node_modules/iwer/build/iwer.js'), 'utf8');
const FOVY = (96 * Math.PI) / 180; // Quest 3: about 96° vertical per eye (iwer's projection is symmetric)

// Runs before any page script: iwer as navigator.xr with a Quest 3, stereo,
// and a hook that lets the driver set the device state before each XR frame.
const INIT_SCRIPT = `${IWER_BUNDLE}
;(() => {
  // before every animation-frame batch (iwer runs its XR frame from one), the driver goes first
  const raf = window.requestAnimationFrame.bind(window);
  let batch = -1;
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (t !== batch) {
      batch = t;
      const f = window.__xremuPreFrame;
      if (f) { try { f(t); } catch (e) { console.error('[xr-emu driver] ' + ((e && e.stack) || e)); } }
    }
    cb(t);
  });
  const device = new IWER.XRDevice(IWER.metaQuest3, { stereoEnabled: true, fovy: ${FOVY}, ipd: 0.063 });
  device.installRuntime({ polyfillLayers: true, forceInstall: true });
  // three takes the WebXR Layers path (an XRProjectionLayer) whenever
  // XRWebGLBinding.prototype.createProjectionLayer exists, as on Quest
  // Browser; iwer sets its own (depth-only) XRWebGLBinding after installing
  // the layers polyfill, so put the polyfill's binding back.
  const prev = device[IWER.P_DEVICE].previousGlobals.get('XRWebGLBinding');
  if (prev && prev.value && 'createProjectionLayer' in prev.value.prototype) window.XRWebGLBinding = prev.value;
  window.__xrDevice = device;
  // round 6: the emulated runtime's own pose calls (under whatever the app
  // wraps on top: src/app/viewerPoseShare.js), and every shader link with
  // who made it: one made by the layers polyfill's ProjectionRenderer is its
  // own blit program (Meta's polyfill compiles it at the session's second
  // frame; Quest Browser has native layers, no polyfill)
  window.__xremuXR = { getPose: 0, getViewerPose: 0 };
  for (const k of ['getPose', 'getViewerPose']) {
    const o = IWER.XRFrame.prototype[k];
    IWER.XRFrame.prototype[k] = function (a, b) { window.__xremuXR[k]++; return o.call(this, a, b); };
  }
  // round 8: three's MSAA resolve blits (blitFramebuffer outside the layers polyfill), per frame (the MSAA path)
  window.__xremuBlits = { three: 0, emulator: 0 };
  if (window.WebGL2RenderingContext) {
    const ob = window.WebGL2RenderingContext.prototype.blitFramebuffer;
    window.WebGL2RenderingContext.prototype.blitFramebuffer = function (...a) {
      if (String(new Error().stack).includes('ProjectionRenderer')) window.__xremuBlits.emulator++;
      else window.__xremuBlits.three++;
      return ob.apply(this, a);
    };
  }
  // polish pass 2: iwer has XRView.requestViewportScale but it does nothing (the spec allows it: the game must
  // notice and step tiers instead, as every scenario but 'viewscale' checks). With __xremuViewScale on, it works
  // as Chromium's XRWebGLBinding::getViewSubImage does: the scale asked for before the frame's first sub-image
  // of a view is that view's viewport from then on, floor(full x scale), at the full one's corner.
  window.__xremuViewScale = false;
  {
    const asked = { left: 1, right: 1 };
    const now = { left: 1, right: 1 };
    window.__xremuViews = { asked, now, requests: 0 };
    const o = IWER.XRView.prototype.requestViewportScale;
    IWER.XRView.prototype.requestViewportScale = function (s) {
      if (!window.__xremuViewScale) return o.call(this, s);
      window.__xremuViews.requests++;
      if (s > 0) asked[this.eye] = Math.min(1, s);
    };
    const B = window.XRWebGLBinding.prototype;
    const g = B.getViewSubImage;
    B.getViewSubImage = function (layer, view) {
      const si = g.call(this, layer, view);
      if (!window.__xremuViewScale) return si;
      now[view.eye] = asked[view.eye];
      const k = now[view.eye];
      const v = (si.__full = si.__full || { ...si.viewport });
      si.viewport = { x: v.x, y: v.y, width: Math.floor(v.width * k), height: Math.floor(v.height * k) };
      return si;
    };
  }
  window.__xremuLinks = [];
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue;
    const o = C.prototype.linkProgram;
    C.prototype.linkProgram = function (prog) {
      const st = String(new Error().stack);
      const t = window.__tvr;
      window.__xremuLinks.push({ emulator: st.includes('ProjectionRenderer'), xr: !!(t && t.renderer && t.renderer.xr.isPresenting), state: t && t.game ? t.game.state : '' });
      return o.call(this, prog);
    };
  }
})();`;

// Not the app: software GL chatter, Vite's client, and the emulator's own logs.
const IGNORE = [/GL Driver Message/i, /GPU stall/i, /\[vite\]/i, /WebGL: INVALID_ENUM/i, /Automatic fallback to software WebGL/i];
const EMULATOR = [/^IWER/i, /Injected Layers Polyfill/, /Nominal frame rate/, /Requested frame rate is the same/];

const failures = [];
const notes = [];
const shots = [];
const emulatorLog = new Set();
const results = {};
const fail = (msg) => {
  failures.push(msg);
  console.log(`  FAIL ${msg}`);
};
const note = (msg) => {
  notes.push(msg);
  console.log(`  ${msg}`);
};
const assert = (ok, msg) => {
  if (!ok) fail(msg);
  return ok;
};
const pct = (a, p) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const summ = (a) => ({ n: a.length, p50: pct(a, 50), p90: pct(a, 90), p99: pct(a, 99), max: a.length ? Math.max(...a) : NaN });
const fmt = (s) => `p50 ${s.p50.toFixed(2)} / p90 ${s.p90.toFixed(2)} / p99 ${s.p99.toFixed(2)} / max ${s.max.toFixed(2)} ms (n ${s.n})`;
const v3 = (a) => a.map((x) => x.toFixed(2)).join(', ');

// --------------------------------------------------------------- a page --
async function openPage(browser, name, url, { viewport = SHOT_VIEW, howtoSeen = false } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => {
    const t = m.type();
    const text = m.text();
    if (IGNORE.some((r) => r.test(text))) return;
    if (EMULATOR.some((r) => r.test(text))) {
      emulatorLog.add(`${t}: ${text}`);
      return;
    }
    if (t === 'error' || t === 'warning') problems.push(`${t}: ${text}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript({ content: INIT_SCRIPT });
  if (howtoSeen) await page.addInitScript(() => localStorage.setItem('tennisvr.howto', '1'));
  // the robot plays matches: the first-session warm-up lessons (src/ui/tutorial.js) have their own tests.
  // Both lessons' versions are marked seen (round 5b: 'done' alone is the old classic lesson, so the Easy one would start)
  await page.addInitScript(() => localStorage.setItem('tennisvr.warmup', 'classic-1,easy-1'));
  await page.goto(`${BASE}${url}${QUERY}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__tvr && window.__tvr.game && window.__tvr.stats.calls > 0, null, { timeout: 30000 });

  const ev = (fn, arg) => page.evaluate(fn, arg);
  const P = {
    name,
    page,
    context,
    problems,
    ev,
    sleep: (ms) => page.waitForTimeout(ms),
    waitFor: (src, timeout = 300000) =>
      page.waitForFunction(new Function(`return (${src})(window.__tvr, window.__xremu, window.__xrDevice);`), null, { timeout: timeout * WAIT_SCALE, polling: 50 }).catch((e) => {
        throw new Error(`${e.message.split('\n')[0]} waiting for ${src}`);
      }),
    async shot(file, what) {
      const p = path.join(OUT, `${file}.png`);
      await page.screenshot({ path: p });
      shots.push({ file: p, what, scenario: name });
      note(`shot ${p}: ${what}`);
    },
    // freeze the game when src (tvr, drv) => bool holds (checked before each frame)
    async freezeWhen(src, timeout = 600000) {
      await ev((s) => {
        window.__xremu.freezeWhen = new Function('t', 'd', `return (${s})(t, d);`);
      }, src);
      await P.waitFor(`(t) => !!t.pausedOn`, timeout);
      await P.sleep(400); // a few held frames rendered
    },
    // freeze on the first game event matching src (e, game) => bool
    async freezeOn(src, timeout = 600000) {
      await ev((s) => {
        window.__tvr.pauseWhen = new Function('e', 'game', `return (${s})(e, game);`);
      }, src);
      await P.waitFor(`(t) => !!t.pausedOn`, timeout);
      await P.sleep(400);
    },
    // the pointing trigger let go for a frame (on a slow software-GL machine a
    // 300 ms sleep is under one frame: a second click(3) would only extend the
    // first pull; and an armed row reverts after 4 s of wall time)
    async released() {
      await P.waitFor(`(t, d) => d.pulls === 0`, 30000);
      const f0 = await ev(() => window.__xremu.frames);
      await P.waitFor(`(t, d) => d.frames > ${f0}`, 30000);
    },
    async resume() {
      await ev(() => {
        const d = window.__xremu;
        d.headPitch = 0;
        d.headYaw = 0;
        d.frozeOn = null;
        window.__tvr.resume();
      });
    },
    async look(pitch, yaw = 0) {
      await ev(([p, y]) => Object.assign(window.__xremu, { headPitch: p, headYaw: y }), [pitch, yaw]);
      await P.sleep(700); // the held frames re-render from the new head pose
    },
    async enterVR() {
      // the landing panel is hidden (?nopanel): open it as a person would, then press Enter VR
      if (await ev(() => document.body.classList.contains('panel-hidden'))) await page.click('#toggle');
      await page.waitForSelector('#vr-slot > button:not([disabled])', { state: 'visible', timeout: 15000 });
      await P.sleep(400); // the panel's slide-in
      const label = await page.textContent('#vr-slot > button');
      await page.click('#vr-slot > button');
      await P.waitFor(`(t) => t.renderer.xr.isPresenting && t.game && t.game.nearIsHuman`, 30000);
      return label;
    },
    facts: () =>
      ev(() => {
        const t = window.__tvr;
        const xr = t.renderer.xr;
        const s = xr.getSession();
        const cam = xr.getCamera();
        const base = xr.getBaseLayer();
        const rt = t.renderer.getRenderTarget();
        return {
          presenting: xr.isPresenting,
          views: cam.cameras.length,
          viewports: cam.cameras.map((c) => c.viewport.toArray()),
          visibilityState: s && s.visibilityState,
          sources: s ? Array.from(s.inputSources).map((src) => ({ handedness: src.handedness, profile: src.profiles[0], gamepad: !!src.gamepad, grip: !!src.gripSpace, mapping: src.gamepad && src.gamepad.mapping, buttons: src.gamepad && src.gamepad.buttons.length, haptics: src.gamepad && src.gamepad.hapticActuators.length })) : [],
          layer: base && base.constructor.name,
          renderTarget: rt && { width: rt.width, height: rt.height, samples: rt.samples, depthTexture: !!rt.depthTexture },
          frameRate: s && s.frameRate,
          supportedFrameRates: s && s.supportedFrameRates ? Array.from(s.supportedFrameRates) : null,
          near: t.camera.near,
          tier: t.perf.tier,
          human: t.game.nearIsHuman,
          // (round 8) the MSAA path (perfGovernor.js msaaPlan) and the report's GRAPHICS line
          msaa: t.perf.msaa && { path: t.perf.msaa.path, plan: t.perf.msaa.plan, label: t.perf.msaa.label },
          resolveDepth: !!(rt && rt.resolveDepthBuffer),
          rtt: t.renderer.extensions.has('WEBGL_multisampled_render_to_texture'),
          gfx: t.graphicsLine ? t.graphicsLine() : '',
          blits: { ...window.__xremuBlits },
          emuFrames: window.__xremu && window.__xremu.stats ? window.__xremu.stats.frames : 0,
        };
      }),
    async check() {
      const st = await ev(() => ({ lastError: window.__tvr.lastError, drv: window.__xremu.stats }));
      const d = st.drv;
      if (d && d.frames) note(`${name}: ${d.frames} emulated frames, mean interval ${(d.intervalSum / d.frames).toFixed(0)} ms (max ${d.intervalMax.toFixed(0)}); RobotHuman (outside the game's frame) mean ${(d.robotSum / d.frames).toFixed(2)} ms, max ${d.robotMax.toFixed(1)} ms`);
      if (problems.length) fail(`${name}: console/page problems from the app:\n  ${problems.slice(0, 12).join('\n  ')}`);
      if (st.lastError) fail(`${name}: __tvr.lastError = ${st.lastError}`);
    },
  };
  await ev(() => import('/tools/xr-emu-driver.js').then((m) => void m.installDriver({ seed: 104 })));
  return P;
}

function checkSession(tag, f) {
  note(`${tag}: ${f.views} views ${JSON.stringify(f.viewports)}; layer ${f.layer}; render target ${JSON.stringify(f.renderTarget)}; frame rate ${f.frameRate} of ${JSON.stringify(f.supportedFrameRates)}; near ${f.near}; tier ${f.tier.id} (x${f.tier.fbScale})`);
  // (round 8) the polyfill's layer reports ignoreDepthValues false, and headless Chromium has no
  // WEBGL_multisampled_render_to_texture: three blits colour + depth every frame, and (round 8 integration)
  // ?msaa=auto leaves it so there (a desktop-class browser: the blit is affordable, MSAA kept); with the
  // extension (Quest) auto forces the tile on a layer without depth, so no depth is resolved
  note(`${tag}: MSAA ${JSON.stringify(f.msaa)}, the target resolves depth: ${f.resolveDepth}, render-to-texture extension: ${f.rtt}; three's resolve blits so far ${f.blits.three} in ${f.emuFrames} emulated frames (the polyfill's own ${f.blits.emulator}); ${f.gfx}`);
  if (f.msaa && !/[?&]msaa=/.test(QUERY)) {
    // (round 8 integration: without the extension the plan is three's own blit, MSAA kept; it was 'off-forced')
    const want = f.msaa.path === 'tile' ? 'tile' : f.rtt ? 'tile-forced' : f.msaa.path;
    const depthOk = want === 'blit-depth' ? f.resolveDepth : !f.resolveDepth;
    assert(f.msaa.plan === want && depthOk, `${tag}: MSAA plan ${JSON.stringify(f.msaa)} (wanted ${want}, ${want === 'blit-depth' ? 'three resolving depth as it does' : 'no depth resolve'}; resolves depth: ${f.resolveDepth})`);
    if (want === 'blit' || want === 'blit-depth') assert(f.renderTarget && f.renderTarget.samples > 0, `${tag}: the blit plan keeps MSAA (render target ${JSON.stringify(f.renderTarget)})`);
  }
  assert(f.presenting, `${tag}: three is not presenting`);
  assert(f.views === 2, `${tag}: ${f.views} views (wanted 2)`);
  assert(f.visibilityState === 'visible', `${tag}: visibility ${f.visibilityState}`);
  assert(f.sources.length === 2 && f.sources.every((s) => s.gamepad && s.grip && s.mapping === 'xr-standard' && s.haptics >= 1), `${tag}: expected two xr-standard controllers with grip spaces and haptics (${JSON.stringify(f.sources)})`);
  assert(f.layer === 'XRProjectionLayer', `${tag}: three used ${f.layer} (wanted the projection-layer path Quest Browser takes)`);
  assert(Math.abs(f.near - 0.03) < 1e-9, `${tag}: near plane ${f.near} (wanted 0.03 in XR)`);
}

// =========================================================== scenarios ==
const SCENARIOS = {
  // walk, turns, the pause menu and racket setup, then rally moments,
  // the system menu, Exit VR, the desktop, and Enter VR again
  async prologue(browser) {
    const P = await openPage(browser, 'prologue', `/?nopanel&debug&seed=${SEED}&server=far&graphics=quality`);
    const desk0 = await P.ev(() => ({ human: window.__tvr.game.nearIsHuman, xr: navigator.xr && navigator.xr.constructor.name, ua: navigator.userAgent }));
    assert(!desk0.human, 'desktop: the exhibition should be AI vs AI before entering VR');
    note(`desktop: navigator.xr is iwer's ${desk0.xr}; UA "${desk0.ua}"`);

    const label = await P.enterVR();
    const f1 = await P.facts();
    results.session1 = f1;
    note(`session 1: pressed "${label}"; input sources ${JSON.stringify(f1.sources)}`);
    checkSession('session 1', f1);

    // ---- the prologue (fakeXR.js's script)
    await P.freezeWhen(`(t) => t.menu.isOpen && t.pause.page === 'game' && t.menu.hoveredId === 'surface'`);
    await P.shot('05-pause-menu-laser', 'pause menu (Game page), the laser from the racket hand on Surface');
    await P.resume();
    await P.freezeWhen(`(t) => t.menu.isOpen && t.pause.page === 'racket' && t.menu.hoveredId === 'gripRollDeg' && t.menu.hoverPart === 1`);
    await P.shot('06-racket-setup', 'racket setup page, the laser from the off hand on Grip roll +, the racket live below');
    await P.resume();
    await P.waitFor(`(t, d) => d.prologueDone() && !t.menu.isOpen`);
    const pro = await P.ev(() => {
      const d = window.__xremu;
      const t = window.__tvr;
      return { log: d.log, snaps: d.snaps, surface: t.settings.surface, roll: t.settings.gripRollDeg, rigRoll: t.game.racket.trims.rollDeg, saved: JSON.parse(localStorage.getItem('tennisvr.settings') || '{}').gripRollDeg, haptics: d.haptics.length };
    });
    results.prologue = pro;
    const did = pro.log.map((x) => x.what);
    for (const w of ['walk', 'snapRight', 'snapLeft', 'menuOpen', 'aim:page:game', 'click:page:game', 'aim:surface', 'click:surface', 'aim:back', 'click:back', 'aim:page:racket', 'click:page:racket', 'aim:gripRollDeg+', 'click:gripRollDeg', 'menuClose']) assert(did.includes(w), `prologue: step ${w} did not run`);
    const snap = (re) => pro.snaps.find((s) => re.test(s.tag));
    const w0 = snap(/ -> walk$/);
    const w1 = snap(/^walk -> /);
    if (assert(w0 && w1, 'prologue: no walk snapshots')) {
      const dz = w0.head[2] - w1.head[2];
      note(`prologue: the off-hand stick walked the head ${dz.toFixed(2)} m toward the net (z ${w0.head[2].toFixed(2)} -> ${w1.head[2].toFixed(2)}, x ${w0.head[0].toFixed(2)} -> ${w1.head[0].toFixed(2)})`);
      assert(dz > 1, `prologue: the off-hand stick moved the head only ${dz.toFixed(2)} m forward`);
    }
    const r0 = snap(/ -> snapRight$/);
    const r1 = snap(/^snapRight -> /);
    const l1 = snap(/^snapLeft -> /);
    if (assert(r0 && r1 && l1, 'prologue: no snap-turn snapshots')) {
      const turn = ((r1.rigYaw - r0.rigYaw) * 180) / Math.PI;
      const drift = Math.hypot(r1.head[0] - r0.head[0], r1.head[2] - r0.head[2]);
      const rigMoved = Math.hypot(r1.rig[0] - r0.rig[0], r1.rig[1] - r0.rig[1]);
      note(`prologue: the racket stick tilted right for 0.2 s turned the rig ${turn.toFixed(1)}°: the head (standing 0.43 m off the reference-space origin) moved ${(drift * 1000).toFixed(1)} mm while the rig origin swung ${(rigMoved * 100).toFixed(0)} cm round it; tilted left, it came back to ${((l1.rigYaw * 180) / Math.PI).toFixed(1)}°`);
      // (smooth turning, the default: up to 120 deg/s, eased in and out)
      assert(turn < -2 && turn > -40, `prologue: tilted right it turned ${turn.toFixed(1)}° (wanted a few degrees to the right, no jump)`);
      assert(drift < 0.01, `prologue: the turn moved the head ${(drift * 1000).toFixed(0)} mm (it must turn about the head)`);
      assert(rigMoved > 0.4 * Math.abs((turn * Math.PI) / 180), `prologue: the rig origin moved only ${rigMoved.toFixed(2)} m in the turn (the head offset should make it swing)`);
      assert(l1.rigYaw > r1.rigYaw + 0.02, 'prologue: tilted left, it did not turn back');
    }
    const mo = snap(/^menuOpen -> /);
    assert(mo && mo.menuOpen, 'prologue: Y did not open the pause menu');
    assert(pro.surface === 'clay', `prologue: the laser click did not change the surface (${pro.surface})`);
    assert(pro.roll === 5 && pro.rigRoll === 5 && pro.saved === 5, `prologue: Grip roll + gave settings ${pro.roll}, racket rig ${pro.rigRoll}, saved ${pro.saved} (wanted 5)`);
    note(`prologue: ${did.join(', ')}; surface hard -> ${pro.surface}; roll 0 -> ${pro.roll} (rig ${pro.rigRoll}, saved ${pro.saved}); haptic pulses so far ${pro.haptics} (menu hover ticks)`);

    // ---- the eyes: separation and height
    const eyes = await P.ev(() => {
      const cam = window.__tvr.renderer.xr.getCamera();
      const [l, r] = cam.cameras.map((c) => [c.matrixWorld.elements[12], c.matrixWorld.elements[13], c.matrixWorld.elements[14]]);
      return { l, r, ipd: Math.hypot(r[0] - l[0], r[1] - l[1], r[2] - l[2]), headY: window.__xremu.robot.xr.head.position.y };
    });
    note(`eyes: left (${v3(eyes.l)}), right (${v3(eyes.r)}); IPD ${(eyes.ipd * 1000).toFixed(1)} mm; eye height ${eyes.l[1].toFixed(3)} m for an emulated head at ${eyes.headY.toFixed(3)} m above the floor`);
    assert(Math.abs(eyes.ipd - 0.063) < 0.001, `eyes: IPD ${eyes.ipd}`);
    assert(Math.abs(eyes.l[1] - eyes.headY) < 0.02, `eyes: eye height ${eyes.l[1]} vs emulated head ${eyes.headY}`);

    // (round 8) the first-run flow: the ready step was answered by the driver's racket trigger at the start,
    // and a pre-match card that holds the game (the opponent serving first) by the same trigger
    // (tools/xr-emu-driver.js answerCards, every scenario: main.js, the trigger is the OK)
    await P.waitFor(`(t) => !(t.flow && t.flow.hold) && !(t.warmup && t.warmup.active)`, 120000);
    const rd = await P.ev(() => ({ hand: window.__tvr.settings.hand, chosen: window.__tvr.settings.handChosen, warm: window.__tvr.warmup.active, hold: window.__tvr.flow.hold, cards: window.__xremu.cardsAnswered }));
    note(`first run: the ready step chose the ${rd.hand} hand (chosen ${rd.chosen}); held cards answered by the racket trigger: ${rd.cards} (hold now ${rd.hold})`);
    assert(rd.chosen && rd.hand === 'right' && !rd.warm && !rd.hold, `first run: ${JSON.stringify(rd)}`);

    // ---- a rally: groundstroke contact, far ball, callout, spawn fade, vignette
    await P.freezeOn(`(e) => e.type === 'hit' && e.human && !e.serve`);
    const g1 = await P.ev(() => {
      const t = window.__tvr;
      const e = t.presenter.racket.matrix.elements;
      const h = t.renderer.xr.getCamera().matrixWorld.elements;
      const hit = t.game.ball.state;
      return { racket: t.presenter.racket.visible, grip: t.presenter.gripHand.visible, off: t.presenter.offHand.visible, racketPos: [e[12], e[13], e[14]], head: [h[12], h[13], h[14]], ball: hit.position.toArray(), kmh: hit.velocity.length() * 3.6 };
    });
    const dx = g1.ball[0] - g1.head[0];
    const dy = g1.ball[1] - g1.head[1];
    const dz = g1.ball[2] - g1.head[2];
    await P.look(Math.max(-1.1, Math.atan2(dy, Math.hypot(dx, dz))), Math.max(-0.9, Math.min(0.9, Math.atan2(-dx, -dz) * 0.7)));
    await P.shot('03-mid-swing', `a groundstroke at contact: the hand on the handle, the ball just off the strings at (${v3(g1.ball)}), ${g1.kmh.toFixed(0)} km/h; head (${v3(g1.head)})`);
    assert(g1.racket && g1.grip, `mid-swing: racket ${g1.racket}, racket hand ${g1.grip}`);
    await P.resume();

    await P.freezeWhen(`(t) => t.game.state === 'live' && t.game.lastHitBy === 'far' && t.game.ball.state.position.z < -3 && t.game.ball.state.position.z > -9 && t.game.ball.state.velocity.z > 0`);
    const far = await P.ev(() => ({ scale: window.__tvr.presenter.ballScale, p: window.__tvr.game.ball.state.position.toArray() }));
    await P.shot('04-far-ball', `the far player's ball in flight at (${v3(far.p)}), ball mesh x${far.scale.toFixed(2)}`);
    assert(far.scale > 1.25, `far ball: VR ball scale ${far.scale} at z ${far.p[2]}`);
    await P.resume();

    await P.freezeWhen(`(t) => t.presenter.callout.current && !t.presenter.callout.current.card && t.presenter.callout.age > 0.45 && t.presenter.callout.age < 1.0 && !t.menu.isOpen && t.game.stats.points >= 1`);
    const co = await P.ev(() => ({ text: window.__tvr.presenter.callout.current.text, sub: window.__tvr.presenter.callout.current.sub, pos: window.__tvr.presenter.callout.object3D.getWorldPosition(new window.__tvr.camera.position.constructor()).toArray() }));
    await P.shot('07-callout', `callout "${co.text}${co.sub ? ' / ' + co.sub : ''}" at (${v3(co.pos)})`);
    await P.resume();

    await P.freezeWhen(`(t) => { const f = t.scene.getObjectByName('comfort-fade'); return t.xrShell.spawnPhase === 'out' && f.visible && f.material.uniforms.uOpacity.value > 0.4 && f.material.uniforms.uOpacity.value < 0.85; }`);
    const fadeOp = await P.ev(() => window.__tvr.scene.getObjectByName('comfort-fade').material.uniforms.uOpacity.value);
    await P.shot('09-spawn-fade', `the fade to black during a spawn, opacity ${fadeOp.toFixed(2)}`);
    await P.resume();

    // the vignette: hold the stick at full tilt along the baseline between points
    await P.waitFor(`(t) => (t.game.state === 'pointOver' || t.game.state === 'ready') && t.xrShell.spawnPhase === 'idle' && !t.menu.isOpen`);
    await P.ev(() => {
      const x = window.__tvr.xrShell.headWorld().x;
      window.__xremu.stick = { x: x > 0 ? -1 : 1, y: 0 };
    });
    await P.freezeWhen(`(t) => { const v = t.scene.getObjectByName('comfort-vignette'); return v.visible && v.material.uniforms.uOpacity.value > 0.7 && t.xrShell.loco.speed > 4.5; }`, 120000);
    const vig = await P.ev(() => ({ speed: window.__tvr.xrShell.loco.speed, op: window.__tvr.scene.getObjectByName('comfort-vignette').material.uniforms.uOpacity.value }));
    await P.shot('08-vignette-sprint', `the comfort vignette at a sprint, ${vig.speed.toFixed(1)} m/s (opacity ${vig.op.toFixed(2)})`);
    await P.ev(() => (window.__xremu.stick = null));
    await P.resume();

    // ---- the system menu over the session: the game pauses by itself (no
    // menu: only a deliberate press opens it), and when it goes "Ready…"
    // shows for a second (READY_S) before the ball moves again
    await P.ev(() => window.__xrDevice.updateVisibilityState('visible-blurred'));
    await P.waitFor(`(t) => t.game.paused && t.vis.hidden`, 30000);
    const blurred = await P.ev(() => ({ vis: window.__tvr.renderer.xr.getSession().visibilityState, menu: window.__tvr.menu.isOpen, paused: window.__tvr.game.paused }));
    await P.sleep(500);
    await P.shot('11-visible-blurred', 'session visible-blurred (the system menu up): the game paused, no pause menu');
    await P.ev(() => window.__xrDevice.updateVisibilityState('visible'));
    await P.waitFor(`() => window.__tvr.renderer.xr.getSession().visibilityState === 'visible'`, 30000);
    const ready = await P.ev(() => ({ menu: window.__tvr.menu.isOpen, paused: window.__tvr.game.paused, readyLeft: window.__tvr.vis.readyLeft, caption: window.__tvr.presenter.callout.current && window.__tvr.presenter.callout.current.text }));
    await P.shot('11b-ready', 'back from the overlay: "Ready…" for a second before play goes on');
    await P.waitFor(`(t) => !t.game.paused && !t.menu.isOpen`, 60000);
    assert(!blurred.menu && blurred.paused && blurred.vis === 'visible-blurred', `visibility: blurred -> ${JSON.stringify(blurred)}`);
    assert(!ready.menu && ready.caption === 'Ready…', `visibility: after 'visible' "Ready…" and no menu (${JSON.stringify(ready)})`);
    note(`visibility: visible-blurred -> paused ${blurred.paused}, menu ${blurred.menu}; visible -> "${ready.caption}" (${ready.readyLeft.toFixed(2)} s left), then play resumed by itself`);

    // ---- Exit VR from the menu
    const s1 = await P.ev(() => ({ points: window.__tvr.game.stats.points, humanHits: window.__tvr.game.stats.humanHits, score: window.__tvr.game.score.snapshot(), haptics: window.__xremu.haptics, gov: window.__tvr.perf.xr }));
    note(`session 1: ${s1.points} points, ${s1.humanHits} racket hits through XRInput, score ${JSON.stringify(s1.score.sets)} ${s1.score.text}; ${s1.haptics.length} haptic pulses (${[...new Set(s1.haptics.map((h) => `${h.hand} ${h.intensity.toFixed(2)}/${h.ms}ms`))].slice(0, 8).join(', ')}); governor fed ${s1.gov.frames} XR frames (recent mean ${s1.gov.recent.meanMs.toFixed(0)} ms)`);
    assert(s1.humanHits >= 1, `session 1: only ${s1.humanHits} racket hits`);
    assert(s1.haptics.some((h) => h.hand === 'right' && h.intensity > 0.2), 'session 1: no racket-contact pulse reached the right actuator');
    // the match summary card, legible at this resolution (a whole set takes too long here: this session's real stats, as tools/shoot.mjs does)
    await P.ev(() => {
      const t = window.__tvr;
      t.freeze('summary');
      t.presenter.callout.clear();
      const s = t.game.score.snapshot();
      t.presenter._matchCard(t.game, { winner: 'near', sets: s.sets && s.sets.length ? s.sets : [[6, 3]] });
      t.presenter.callout.update(0.7, t.camera);
    });
    await P.sleep(700);
    await P.shot('14-match-summary-card', "the match summary card at 768 × 840 per eye (this session's real stats, shown on demand)");
    await P.ev(() => window.__tvr.presenter.callout.clear());
    await P.resume();

    await P.ev(() => window.__xremu.pressMenu());
    await P.waitFor(`(t) => t.menu.isOpen && t.pause.page === 'main'`, 30000);
    await P.ev(() => (window.__xremu.aim = { id: 'exit', part: 0 }));
    await P.waitFor(`(t) => t.menu.hoveredId === 'exit'`, 30000);
    // Exit VR asks for a second pull ("Exit VR? Pull again to confirm")
    await P.ev(() => window.__xremu.click(3));
    await P.waitFor(`(t) => t.pause.armed === 'exit'`, 30000);
    await P.released();
    // (the confirmation lasts CONFIRM_S real seconds: about seven frames pass between the pulls, more than that on a
    // busy machine that draws one a second; the second pull then only armed it again. Give it the frames' own time.)
    await P.ev(() => { const p = window.__tvr.pause; if (p.armed !== 'exit') window.__xremu.click(3); p.armedUntil += 60 * (p.armed === 'exit' ? 1 : 0); });
    if (!(await P.ev(() => window.__tvr.pause.armed === 'exit'))) {
      await P.waitFor(`(t) => { if (t.pause.armed !== 'exit') return false; t.pause.armedUntil += 60; return true; }`, 30000);
      await P.released();
    }
    await P.ev(() => window.__xremu.click(3));
    await P.waitFor(`(t) => !t.renderer.xr.isPresenting`, 30000);
    await P.ev(() => (window.__xremu.aim = null));
    await P.sleep(1500);
    const desk1 = await P.ev(() => {
      const t = window.__tvr;
      const gl = t.renderer.getContext();
      return { human: t.game.nearIsHuman, canvasIn: t.renderer.domElement.parentElement && t.renderer.domElement.parentElement.id, near: t.camera.near, fov: t.camera.fov, aspect: t.camera.aspect, button: document.querySelector('#vr-slot > button').textContent, vignette: t.scene.getObjectByName('comfort-vignette').visible, fade: t.scene.getObjectByName('comfort-fade').visible, size: [t.renderer.domElement.width, t.renderer.domElement.height], viewport: Array.from(gl.getParameter(gl.VIEWPORT)), window: [innerWidth, innerHeight] };
    });
    await P.waitFor(`(t) => t.game.stats.serves >= 1`, 120000);
    await P.shot('12-desktop-after-exit', 'back on the desktop exhibition after Exit VR');
    assert(!desk1.human, 'session end: the desktop exhibition did not come back');
    assert(desk1.canvasIn === 'app', `session end: the canvas is in #${desk1.canvasIn}, not back in #app`);
    // (the broadcast camera owns the fov again: 30-58°, never the headset's ~96°)
    assert(Math.abs(desk1.near - 0.05) < 1e-9 && desk1.fov < 60 && Math.abs(desk1.aspect - desk1.window[0] / desk1.window[1]) < 0.01, `session end: camera near ${desk1.near} fov ${desk1.fov} aspect ${desk1.aspect}`);
    assert(desk1.viewport[0] === 0 && desk1.viewport[1] === 0 && desk1.viewport[2] === desk1.size[0] && desk1.viewport[3] === desk1.size[1], `session end: the GL viewport is ${JSON.stringify(desk1.viewport)} on a ${desk1.size.join('x')} canvas (the desktop must draw the whole canvas)`);
    assert(!desk1.vignette && !desk1.fade, 'session end: an overlay stayed on the monitor view');
    assert(desk1.button === 'ENTER VR', `session end: the button says "${desk1.button}"`);
    note(`session end (Exit VR): exhibition back, ${JSON.stringify(desk1)}`);

    // ---- and in again
    await P.enterVR();
    const f2 = await P.facts();
    checkSession('session 2', f2);
    await P.waitFor(`(t, d) => d.time > 4 && t.xrShell.spawns >= 1`, 300000);
    const s2 = await P.ev(() => ({ human: window.__tvr.game.nearIsHuman, spawns: window.__tvr.xrShell.spawns, menu: window.__tvr.menu.isOpen, phase: window.__tvr.xrShell.spawnPhase }));
    assert(s2.human && s2.spawns >= 1 && !s2.menu, `session 2: ${JSON.stringify(s2)}`);
    await P.ev(() => window.__xrDevice.activeSession.end()); // ended from the device side this time
    await P.waitFor(`(t) => !t.renderer.xr.isPresenting && !t.game.nearIsHuman`, 30000);
    await P.sleep(1000);
    await P.check();
    await P.context.close();
  },

  // the human serves first: at the baseline, the ball in the off hand, the toss and the hit
  async serve(browser) {
    const P = await openPage(browser, 'serve', `/?nopanel&debug&seed=${SEED + 1}&server=near&graphics=quality`, { howtoSeen: true });
    await P.ev(() => (window.__xremu.script = false));
    await P.enterVR();
    checkSession('serve session', await P.facts());
    await P.freezeWhen(`(t, d) => t.game.state === 'ready' && t.game.server === 'near' && t.game.spawned && t.xrShell.spawnPhase === 'idle' && t.game.toss.holding && d.robot.serve && t.game.time > d.robot.serve.start - 0.5`);
    const pre = await P.ev(() => {
      const t = window.__tvr;
      const h = t.xrShell.headWorld();
      return { head: [h.x, h.y, h.z], side: t.game.serveSide, ball: t.game.toss.ballPosition(new window.__tvr.camera.position.constructor()).toArray() };
    });
    await P.shot('01-baseline-before-serve', `at the baseline before the first serve (${pre.side} court), head (${v3(pre.head)}), with the first-serves hint`);
    await P.look(-0.78, 0.15);
    await P.shot('02-ball-in-off-hand', `looking down: the ball at (${v3(pre.ball)}) cupped in the off hand, the racket in the right fist`);
    await P.resume();
    await P.freezeOn(`(e) => e.type === 'toss' && e.by === 'near'`);
    const toss = await P.ev(() => ({ ball: window.__tvr.game.ball.state.position.toArray(), v: window.__tvr.game.ball.state.velocity.toArray(), haptics: window.__xremu.haptics.slice(-1)[0] }));
    // (round 6 review) every bank a rally needs exists before the first serve: none left to idle time
    const banks = await P.ev(() => ({ ready: window.__tvr.audio.essentialsReady, missing: window.__tvr.audio.missingEssentials(), ctx: !!window.__tvr.audio.ctx }));
    assert(banks.ready && (!banks.ctx || banks.missing.length === 0), `serve: sounds a rally needs missing at the first toss: ${JSON.stringify(banks)}`);
    await P.resume();
    await P.freezeOn(`(e) => e.type === 'hit' && e.human && e.serve`, 120000);
    const sv = await P.ev(() => {
      const t = window.__tvr;
      const e = t.presenter.racket.matrix.elements;
      const la = t.game.lastAssist;
      return { ball: t.game.ball.state.position.toArray(), kmh: t.game.ball.state.velocity.length() * 3.6, racket: [e[12], e[13], e[14]], assist: t.game.assist, eyes: t.xrShell.headWorld().y, snap: la && la.serve ? la.snap : 0 };
    });
    await P.look(0.9, 0);
    await P.shot('10-serve-contact', `the serve at contact overhead: ball at (${v3(sv.ball)}), ${sv.kmh.toFixed(0)} km/h off the strings`);
    await P.resume();
    note(`serve: the off hand let go at (${v3(toss.ball)}) going up at ${toss.v[1].toFixed(2)} m/s (toss tick ${JSON.stringify(toss.haptics)}); the racket hit it at (${v3(sv.ball)}), ${sv.kmh.toFixed(0)} km/h`);
    assert(toss.v[1] > 2, `serve: the toss left the hand at ${toss.v[1]} m/s upward`);
    // (round 7) Easy's float hangs ASSIST.easy.hang.aboveEyes (0.2 m) over your eyes, in view: the robot's
    // overhead meets it there with the strings on it (round 6 passed "> 2 m" only because the take-back's
    // first twitch served the float from ~1.2 m below, at its apex: snap 1.18 m). Other styles: as before.
    if (sv.assist === 'easy') assert(sv.ball[1] > sv.eyes + 0.05 && sv.snap < 0.25, `serve (Easy): contact at height ${sv.ball[1]} (eyes ${sv.eyes}), the strings ${sv.snap} m from the ball`);
    else assert(sv.ball[1] > 2, `serve: contact at height ${sv.ball[1]}`);
    const after = await P.waitFor(`(t) => t.game.stats.points >= 1`, 600000).then(() => P.ev(() => ({ points: window.__tvr.game.stats.points, serves: window.__tvr.game.stats.serves, score: window.__tvr.game.score.snapshot().text })));
    note(`serve: the point finished (${JSON.stringify(after)})`);
    // no rally sound was asked for before it existed (silence)
    const heard = await P.ev(() => ({ state: window.__tvr.audio.ctx ? window.__tvr.audio.ctx.state : 'none', missing: window.__tvr.audio.stats.missing, missingEssential: window.__tvr.audio.stats.missingEssential, last: window.__tvr.audio.stats.missingLast }));
    note(`serve: sounds asked for before they existed: ${heard.missing} (a rally's: ${heard.missingEssential}${heard.last ? `, last ${heard.last}` : ''}; context ${heard.state})`);
    assert(heard.missingEssential === 0, `serve: a rally sound was missing during play (${JSON.stringify(heard)})`);
    await P.ev(() => window.__xrDevice.activeSession.end());
    await P.waitFor(`(t) => !t.renderer.xr.isPresenting`, 30000);
    await P.check();
    await P.context.close();
  },

  // a left-hander: the racket in the left hand, the toss from the right, B on the right controller for the menu
  async lefty(browser) {
    const P = await openPage(browser, 'lefty', `/?nopanel&debug&seed=${SEED + 3}&server=near&hand=left&graphics=quality`, { viewport: PLAY_VIEW, howtoSeen: true });
    await P.ev(() => (window.__xremu.script = false));
    await P.enterVR();
    checkSession('lefty session', await P.facts());
    await P.freezeOn(`(e) => e.type === 'toss' && e.by === 'near'`);
    const toss = await P.ev(() => window.__xremu.haptics.slice(-1)[0]);
    await P.resume();
    await P.freezeOn(`(e) => e.type === 'hit' && e.human && e.serve`, 300000);
    await P.resume();
    await P.sleep(1500);
    const hit = await P.ev(() => ({ last: window.__xremu.haptics.filter((h) => h.intensity > 0.2).slice(-1)[0], hand: window.__tvr.game.hand, racketVisible: window.__tvr.presenter.racket.visible }));
    await P.ev(() => window.__xremu.pressMenu());
    await P.waitFor(`(t) => t.menu.isOpen`, 60000);
    const menuBy = await P.ev(() => ({ open: window.__tvr.menu.isOpen, pointerHand: window.__tvr.settings.hand }));
    await P.ev(() => window.__xremu.pressMenu());
    await P.waitFor(`(t) => !t.menu.isOpen`, 60000).catch(async (err) => {
      const st = await P.ev(() => ({ page: window.__tvr.pause.page, open: window.__tvr.menu.isOpen, presses: JSON.stringify(window.__xremu.presses), state: window.__tvr.game.state, opens: window.__tvr.counts }));
      throw new Error(`${err.message}; ${JSON.stringify(st)}`);
    });
    note(`lefty: toss tick on the ${toss && toss.hand} controller, serve contact pulse on the ${hit.last && hit.last.hand} (${hit.last && hit.last.intensity.toFixed(2)}), B on the right controller opened and closed the menu`);
    assert(toss && toss.hand === 'right', `lefty: the toss tick went to ${toss && toss.hand} (wanted right)`);
    assert(hit.last && hit.last.hand === 'left', `lefty: the contact pulse went to ${hit.last && hit.last.hand} (wanted left)`);
    assert(menuBy.open, 'lefty: B did not open the menu');
    await P.ev(() => window.__xrDevice.activeSession.end());
    await P.waitFor(`(t) => !t.renderer.xr.isPresenting`, 30000);
    await P.check();
    await P.context.close();
  },

  // Easy, played by a clumsy first-timer (see the header)
  async easy(browser) {
    const P = await openPage(browser, 'easy', `/?nopanel&debug&seed=${SEED + 9}&server=near&assist=easy&difficulty=rookie&graphics=quality`, { viewport: PLAY_VIEW, howtoSeen: true });
    await P.ev(() => import('/test/helpers/sloppyHuman.js').then((m) => {
      const d = window.__xremu;
      d.script = false;
      // (round 5b: the grip held throughout, the trigger tosses; the racket taken back early, while carried)
      d.makePlayer = (o) => new m.NoviceHuman({ ...o, sloppy: { ...m.NOVICE_VARIANTS.gripHolder.sloppy, ...m.NOVICE_VARIANTS.earlyPrep.sloppy } });
      // (freeze on its first toss, as it rises: it comes within a second of the session, before the checks
      // below are done; a state, not an event: an event from before the session's start-up could be stale)
      d.freezeWhen = (t) => !!t.game && t.game.nearIsHuman && t.game.state === 'toss' && t.game.server === 'near' && t.game._hang.phase === 'rise';
    }));
    await P.enterVR();
    checkSession('easy session', await P.facts());
    const style = await P.ev(() => ({ assist: window.__tvr.game.assist, setting: window.__tvr.settings.assist, novice: !!window.__xremu.robot.novice }));
    assert(style.assist === 'easy' && style.novice, `easy: the session plays ${JSON.stringify(style)}`);
    // the serve: a trigger press, the toss floats
    await P.waitFor(`(t) => !!t.pausedOn`, Number(process.env.XREMU_TOSS_WAIT) || 600000).catch(async (err) => {
      // what the game was waiting for (the serve never came)
      const st = await P.ev(() => {
        const t = window.__tvr;
        const g = t.game;
        const off = t.input.hands[t.settings.hand === 'left' ? 'right' : 'left'];
        const r = window.__xremu.robot;
        return { state: g.state, server: g.server, spawned: g.spawned, armed: g.toss.armed, holding: g.toss.holding, paused: g.paused, menu: t.menu.isOpen, spawnPhase: t.xrShell.spawnPhase, off: off && { trigger: off.trigger, squeeze: off.squeeze, raw: [off.rawTrigger, off.rawSqueeze], rest: off.rest }, serve: r && r.serve, time: g.time, calls: t.calls.slice(-5), diag: t.diag.snapshot().counts };
      });
      throw new Error(`${err.message}; the game: ${JSON.stringify(st)}`);
    });
    const toss = await P.ev(() => {
      const t = window.__tvr;
      const off = t.input.hands[t.settings.hand === 'left' ? 'right' : 'left'];
      return { hang: t.game._hang.phase, v: t.game.ball.state.velocity.toArray(), gripHeld: !!(off && off.buttons.squeeze), by: t.game.toss.lastButton };
    });
    await P.resume();
    // (as it starts to float, at its apex: the highest it gets in view; a clumsy swing may serve it soon after)
    await P.freezeWhen(`(t) => t.game._hang.phase === 'float'`);
    const fl = await P.ev(() => {
      const t = window.__tvr;
      const b = t.game.ball.state.position;
      const h = t.xrShell.headWorld();
      return { y: b.y, vy: t.game.ball.state.velocity.y, cue: t.presenter.cueNow, elevationDeg: (Math.atan2(b.y - h.y, Math.hypot(b.x - h.x, b.z - h.z)) * 180) / Math.PI };
    });
    await P.look(0.75, 0.2);
    await P.shot('30-easy-floating-toss', `Easy: the toss floats down at ${(-fl.vy).toFixed(2)} m/s, ${fl.y.toFixed(2)} m up, green ("swing now": ${fl.cue.toFixed(2)})`);
    await P.resume();
    assert(toss.hang === 'rise' && Math.abs(fl.vy) < 1 && fl.cue > 0.5, `easy: the toss ${JSON.stringify(toss)} floated ${JSON.stringify(fl)}`);
    assert(toss.gripHeld && toss.by === 'trigger', `easy: the trigger tossed with the grip held (${JSON.stringify(toss)})`);
    assert(fl.elevationDeg <= 35, `easy: the float ${fl.elevationDeg.toFixed(0)} deg above the horizon`);
    await P.freezeOn(`(e) => e.type === 'hit' && e.human && e.serve`, 600000);
    const sv = await P.ev(() => ({ kmh: window.__tvr.game.ball.state.velocity.length() * 3.6, shot: window.__tvr.game.lastAssist && window.__tvr.game.lastAssist.shot }));
    await P.resume();
    // rallies: the Beginner's balls, Auto-move, the novice's swings
    const prof0 = await P.ev(() => ({ links: window.__tvr.prof.links, n: window.__tvr.prof.n }));
    await P.freezeWhen(`(t) => t.game.state === 'live' && t.game.lastHitBy === 'far' && t.presenter.cueNow > 0.9`, 900000);
    const cue = await P.ev(() => {
      const t = window.__tvr;
      const b = t.game.ball.state.position;
      const h = t.xrShell.headWorld();
      return { ball: b.toArray(), head: [h.x, h.y, h.z], auto: t.xrShell.autoMoving, comfort: t.game.comfort.ready };
    });
    const dx = cue.ball[0] - cue.head[0];
    const dy = cue.ball[1] - cue.head[1];
    const dz = cue.ball[2] - cue.head[2];
    await P.look(Math.max(-1.0, Math.atan2(dy, Math.hypot(dx, dz))), Math.max(-0.9, Math.min(0.9, Math.atan2(-dx, -dz) * 0.7)));
    await P.shot('31-easy-swing-now', `Easy: the Beginner's ball turned green ("swing now") at (${v3(cue.ball)}), the player carried to (${v3(cue.head)}) by Auto-move`);
    await P.resume();
    await P.waitFor(`(t) => t.game.stats.humanHits - t.game.stats.serves >= 4 && t.game.stats.points >= 3`, 1800000);
    const end = await P.ev(() => {
      const t = window.__tvr;
      const P = t.prof;
      // shader links and texture uploads while a ball was live (the scoreboard has its own scheduled repaint)
      let liveUploads = 0;
      const sizes = {};
      for (const e of P.events) {
        if (e.fn === 'linkProgram' || e.state !== 'live' || !(e.frame > 0) || e.bytes < 16384) continue;
        liveUploads++;
        const k = `${e.w}x${e.h}`;
        sizes[k] = (sizes[k] || 0) + 1;
      }
      const liveLinks = P.events.filter((e) => e.fn === 'linkProgram' && (e.state === 'live' || e.state === 'toss')).length;
      const d = t.diag;
      return { points: t.game.stats.points, hits: t.game.stats.humanHits, serves: t.game.stats.serves, faults: t.game.stats.faults, score: t.game.score.snapshot().text, easy: t.game.easy.counts, links: P.links, liveLinks, liveUploads, sizes, carried: t.xrShell.autoMoving, preps: window.__xremu.robot && window.__xremu.robot.novice ? window.__xremu.robot.novice.preps : 0, auto: { carries: d.get('automove.carries'), arrived: d.get('automove.arrived'), late: d.get('automove.late'), brakes: d.get('automove.brakes'), stickCancel: d.get('automove.stickCancel') }, misses: Object.fromEntries(Object.entries(d.snapshot().counts).filter(([k, n]) => k.startsWith('miss.') && n > 0)) };
    });
    results.easy = { toss, float: fl, serve: sv, cue, end };
    note(`easy (grip held, early take-back): toss ${JSON.stringify(toss)}; it floated (${JSON.stringify(fl)}); Auto-move ${JSON.stringify(end.auto)}, missed balls ${JSON.stringify(end.misses)}; served ${sv.kmh.toFixed(0)} km/h (${sv.shot}); the cue at ${JSON.stringify(cue)}; after ${end.points} points: ${end.hits} racket hits (${end.serves} serves, ${end.faults} faults), Easy contacts ${JSON.stringify(end.easy)}, score ${end.score}; shader links in play ${end.liveLinks}, large uploads in play ${end.liveUploads} ${JSON.stringify(end.sizes)} (the speed display is 256x96 and may update mid-rally)`);
    assert(end.hits - end.serves >= 4, `easy: only ${end.hits - end.serves} rally hits`);
    assert(end.preps > 0 && end.auto.carries > 0 && end.auto.arrived > 0 && end.auto.stickCancel === 0, `easy: the early take-back while carried (${end.preps} of them): ${JSON.stringify(end.auto)}`);
    assert(end.faults === 0, `easy: ${end.faults} faults on Easy`);
    assert(end.liveLinks === 0, `easy: ${end.liveLinks} shader programs linked during play`);
    void prof0;
    await P.ev(() => window.__xrDevice.activeSession.end());
    await P.waitFor(`(t) => !t.renderer.xr.isPresenting`, 30000);
    await P.check();
    await P.context.close();
  },

  // Two-handed backhand: the off controller on the handle, both hands
  async twohand(browser) {
    for (const hand of ['right', 'left']) {
      const name = `twohand-${hand}`;
      const P = await openPage(browser, name, `/?nopanel&debug&seed=${SEED + 5}&server=far&hand=${hand}&backhand=two&graphics=quality`, { viewport: PLAY_VIEW, howtoSeen: true });
      await P.ev(() => (window.__xremu.script = false));
      await P.enterVR();
      checkSession(`${name} session`, await P.facts());
      await P.waitFor(`(t) => t.game.state === 'live'`, 300000);
      const h0 = await P.ev(() => {
        window.__xremu.offOnHandle = true;
        return window.__tvr.game.stats.humanHits;
      });
      await P.waitFor(`(t) => t.xrShell.twoHand.w === 1 && t.presenter.offGripHand.visible && !t.presenter.offHand.visible`, 120000);
      await P.waitFor(`(t) => t.game.stats.humanHits > ${h0}`, 900000);
      const on = await P.ev(() => {
        const t = window.__tvr;
        const a = new t.camera.position.constructor().setFromMatrixPosition(t.presenter.offGripHand.matrix);
        const b = new t.camera.position.constructor().setFromMatrixPosition(t.presenter.gripHand.matrix);
        return { w: t.xrShell.twoHand.w, engagements: t.xrShell.twoHand.engagements, apart: a.distanceTo(b), hits: t.game.stats.humanHits, onGrip: t.presenter.offGripHand.visible };
      });
      if (hand === 'right') {
        await P.freezeWhen(`(t) => t.xrShell.twoHand.w === 1 && t.game.state === 'live'`);
        await P.look(-0.75, 0.25);
        await P.shot('20-two-handed-grip', 'Backhand: Two-handed: the off hand wrapped round the handle above the racket hand');
        await P.resume();
      }
      await P.ev(() => (window.__xremu.offOnHandle = false));
      await P.waitFor(`(t) => t.xrShell.twoHand.w === 0 && !t.presenter.offGripHand.visible`, 120000);
      note(`${name}: engaged ${on.engagements}x, off hand drawn ${on.apart.toFixed(3)} m up the handle from the racket hand, ${on.hits} contacts (one or more while two-handed), let go when the hand left`);
      assert(on.onGrip && Math.abs(on.apart - 0.1) < 0.01, `${name}: the off hand on the grip ${JSON.stringify(on)}`);
      await P.ev(() => window.__xrDevice.activeSession.end());
      await P.waitFor(`(t) => !t.renderer.xr.isPresenting`, 30000);
      await P.check();
      await P.context.close();
    }
  },

  // Measure me: by laser through Controls & comfort › Body & movement, then the racket trigger with the arm up
  async measure(browser) {
    const P = await openPage(browser, 'measure', `/?nopanel&debug&seed=${SEED + 6}&server=far&graphics=quality`, { viewport: SHOT_VIEW, howtoSeen: true });
    await P.ev(() => (window.__xremu.script = false));
    await P.enterVR();
    await P.waitFor(`(t) => t.game.spawned && t.xrShell.spawnPhase === 'idle' && t.game.state !== 'live'`, 300000);
    await P.ev(() => window.__xremu.pressMenu());
    await P.waitFor(`(t) => t.menu.isOpen && t.pause.page === 'main'`, 60000);
    // (round 8: the main page's Settings holds Controls; Controls › Movement & comfort holds Measure me)
    for (const [id, page] of [['page:settings', 'settings'], ['page:comfort', 'comfort'], ['page:body', 'body'], ['measure', 'measure']]) {
      await P.ev((i) => (window.__xremu.aim = { id: i, part: 0 }), id);
      await P.waitFor(`(t) => t.menu.hoveredId === ${JSON.stringify(id)}`, 60000);
      await P.ev(() => window.__xremu.click(3));
      await P.waitFor(`(t) => t.pause.page === ${JSON.stringify(page)}`, 60000);
      await P.released();
    }
    await P.ev(() => {
      window.__xremu.aim = null;
      window.__xremu.armUp = true;
    });
    await P.sleep(500);
    await P.ev(() => (window.__xremu.racketTrigger = 3));
    await P.waitFor(`(t) => t.settings.eyeHeight > 0 && t.pause.page === 'body'`, 60000);
    const r = await P.ev(() => ({ eye: window.__tvr.settings.eyeHeight, reach: window.__tvr.settings.reach, note: window.__tvr.pause.note, row: window.__tvr.menu.items[0].value, head: window.__tvr.input.head.position.y, gameReach: window.__tvr.game.reach }));
    await P.ev(() => (window.__xremu.armUp = false));
    await P.sleep(600);
    await P.shot('21-measured', `Body & movement after Measure me: ${r.note}`);
    note(`measure: eyes ${r.eye} m (headset at ${r.head.toFixed(2)}), reach ${r.reach} m; the row reads "${r.row}"; "${r.note}"`);
    assert(Math.abs(r.eye - r.head) < 0.02 && Math.abs(r.reach - 0.55) < 0.03 && r.gameReach === r.reach, `measure: ${JSON.stringify(r)}`);
    assert(/^Measured/.test(r.note), `measure: the note reads ${r.note}`);
    await P.ev(() => window.__xremu.pressMenu());
    await P.ev(() => window.__xrDevice.activeSession.end());
    await P.waitFor(`(t) => !t.renderer.xr.isPresenting`, 30000);
    await P.check();
    await P.context.close();
  },

  async viewscale(browser) {
    const P = await openPage(browser, 'viewscale', `/?nopanel&debug&seed=${SEED}&server=far`, { viewport: PLAY_VIEW, howtoSeen: true });
    await P.ev(() => {
      window.__xremuViewScale = true;
      window.__xremu.script = false;
    });
    await P.enterVR();
    const f0 = await P.facts();
    const read = () =>
      P.ev(() => {
        const t = window.__tvr;
        return { views: t.renderer.xr.getCamera().cameras.map((c) => c.viewport.toArray()), rt: [t.renderer.getRenderTarget().width, t.renderer.getRenderTarget().height], scale: t.perf.view.actual, target: t.perf.view.target, available: t.perf.view.available, gov: t.perf.xr.scale, tier: t.perf.tier.id, links: window.__xremuLinks.filter((l) => !l.emulator && l.xr).length, asked: { ...window.__xremuViews.asked }, gfx: t.graphicsLine(), state: t.game.state };
      });
    // the eyes as drawn: each eye's viewport of the layer's texture, stretched to one size
    const eyes = async (file, what) => {
      const url = await P.ev(
        () =>
          new Promise((ok) => {
            const t = window.__tvr;
            const render = t.renderer.render;
            t.renderer.render = function (...a) {
              render.apply(this, a);
              if (!this.xr.isPresenting) return;
              t.renderer.render = render;
              const gl = this.getContext();
              const rt = this.getRenderTarget();
              const cams = this.xr.getCamera().cameras;
              // (after three's own resolve: a copy of the target through a second framebuffer)
              const w = rt.width;
              const h = rt.height;
              const px = new Uint8Array(w * h * 4);
              const fb = gl.createFramebuffer();
              const was = gl.getParameter(gl.FRAMEBUFFER_BINDING);
              gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
              gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.properties.get(rt.texture).__webglTexture, 0);
              gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
              gl.bindFramebuffer(gl.FRAMEBUFFER, was);
              gl.deleteFramebuffer(fb);
              const full = document.createElement('canvas');
              full.width = w;
              full.height = h;
              const g = full.getContext('2d');
              const img = g.createImageData(w, h);
              for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
              for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
              g.putImageData(img, 0, 0);
              const out = document.createElement('canvas');
              out.width = 1608;
              out.height = 840;
              const o = out.getContext('2d');
              cams.forEach((c, i) => o.drawImage(full, c.viewport.x, h - c.viewport.y - c.viewport.w, c.viewport.z, c.viewport.w, i * 808, 0, 800, 840));
              ok(out.toDataURL('image/png'));
            };
          }),
      );
      const p = path.join(OUT, `${file}.png`);
      fs.writeFileSync(p, Buffer.from(url.split(',')[1], 'base64'));
      shots.push({ file: p, what, scenario: 'viewscale' });
      note(`shot ${p}: ${what}`);
    };
    const checkViews = (tag, r, k) => {
      const W = r.rt[0] / 2;
      const [L, R] = r.views;
      assert(L[2] === R[2] && L[3] === R[3] && L[1] === R[1], `viewscale ${tag}: the eyes differ (${JSON.stringify(r.views)})`);
      assert(Math.abs(L[2] - Math.floor(W * k)) <= 1 && Math.abs(L[3] - Math.floor(r.rt[1] * k)) <= 1, `viewscale ${tag}: ${JSON.stringify(r.views)} is not ${k} of ${W} x ${r.rt[1]}`);
      assert(L[0] >= 0 && L[0] + L[2] <= W && R[0] >= W && R[0] + R[2] <= 2 * W, `viewscale ${tag}: a viewport leaves its eye's half (${JSON.stringify(r.views)})`);
      assert(r.rt[0] === f0.renderTarget.width && r.rt[1] === f0.renderTarget.height, `viewscale ${tag}: the eye buffer changed size`);
    };
    let r = await read();
    checkViews('at the start', r, 1);
    assert(r.tier === 'balanced', `viewscale: a first session starts at ${r.tier}`);
    note(`viewscale: ${JSON.stringify(r)}`);
    const seen = [];
    for (const k of [0.9, 0.8]) {
      await P.waitFor(`(t) => t.perf.view.actual <= ${k + 0.02}`, 180000);
      r = await read();
      checkViews(`at ${k}`, r, k);
      assert(r.tier === 'balanced' && r.available === true, `viewscale: at ${k} the tier is ${r.tier} (wanted balanced: the picture first)`);
      seen.push(r);
      if (k === 0.8) await eyes('30-viewscale-0.8', 'both eyes at 0.8 of the eye buffer (each viewport stretched to 800 x 840)');
    }
    note(`viewscale: down to ${seen.map((x) => `${x.scale} (${x.views[0][2]} x ${x.views[0][3]})`).join(', then ')}`);
    // back up (the governor's own minutes of clean play are unit-tested: here its wish is set), between points
    await P.ev(() => {
      const g = window.__tvr.perfGov.xr;
      g.auto = false;
      g.scaleIndex = 0;
    });
    await P.waitFor(`(t) => t.perf.view.actual === 1`, 240000);
    r = await read();
    checkViews('back at 1', r, 1);
    await eyes('31-viewscale-1', 'both eyes at the full eye buffer again');
    assert(r.links === 0, `viewscale: ${r.links} shader programs linked in the session`);
    note(`viewscale: ${r.gfx}`);
    results.viewscale = { seen, back: r };
    await P.ev(() => window.__xrDevice.activeSession.end());
    await P.waitFor(`(t) => !t.renderer.xr.isPresenting`, 30000);
    await P.check();
    await P.context.close();
  },

  // minutes of play on a small canvas; GL counters; CPU budget; uploads; governor
  async play(browser) {
    // Assisted, not the default Easy: a perfect scripted player never misses on Easy, so its
    // points run to 30+ shots and too few finish in the time given. Easy has its own scenario.
    const P = await openPage(browser, 'play', `/?nopanel&debug&seed=${SEED + 2}&server=far&assist=full&matchLength=one&graphics=quality`, { viewport: PLAY_VIEW, howtoSeen: true });
    await P.ev(() => (window.__xremu.script = false));
    await P.enterVR();
    checkSession('play session', await P.facts());
    // (round 8) a pre-match card that waits for you (src/app/tourFlow.js flow.hold) is answered by the
    // driver's racket trigger, as a player would (tools/xr-emu-driver.js answerCards)
    await P.waitFor(`(t) => !(t.flow && t.flow.hold) && !(t.warmup && t.warmup.active) && t.game.time >= 0.5`, 120000);
    // three r187 writes the user camera back as the LEFT eye at render time
    // (cameraXR is views[0]); main.js puts this frame's centre head pose on
    // it before the presenter runs (docs/dev/reports/vr.md A1). Between two
    // frames, the camera must therefore sit half an IPD left of the head.
    await P.waitFor(`(t, d) => d.time > 2`, 120000);
    const cam = await P.ev(() => {
      const t = window.__tvr;
      const c = t.camera.position;
      const h = t.input.head.position;
      const right = new c.constructor(1, 0, 0).applyQuaternion(t.input.head.quaternion);
      const d = c.clone().sub(h);
      return { offset: d.length(), alongRight: d.dot(right) };
    });
    note(`camera: after a render the user camera sits ${(cam.offset * 1000).toFixed(1)} mm from the head (${(cam.alongRight * 1000).toFixed(1)} mm along the head's right): three leaves the left eye on it, so xrFrame's head-pose copy is needed`);
    assert(Math.abs(cam.alongRight + 0.0315) < 0.003, `camera: expected the left eye (-31.5 mm) on the user camera after render, got ${(cam.alongRight * 1000).toFixed(1)} mm`);
    await P.ev(() => window.__tvr.prof.reset());
    const p0 = await P.ev(() => ({ points: window.__tvr.game.stats.points, t: window.__tvr.game.time, wall: performance.now() }));
    const target = p0.t + MINUTES * 60;
    let summaryShot = false;
    for (;;) {
      const st = await P.ev(() => ({ t: window.__tvr.game.time, state: window.__tvr.game.state }));
      if (!summaryShot && st.state === 'matchOver') {
        await P.freezeWhen(`(t) => t.game.state === 'matchOver' && t.presenter.callout.current && t.presenter.callout.current.card && t.presenter.callout.age > 0.6`, 60000);
        await P.shot('13-match-summary', 'the match summary card at match point (small canvas)');
        summaryShot = true;
        await P.resume();
      }
      if (st.t >= target) break;
      await P.sleep(2000);
    }
    const play = await P.ev(() => {
      const t = window.__tvr;
      const g = t.game;
      const P_ = t.prof;
      const N = Math.min(P_.n, P_.size);
      return { points: g.stats.points, humanHits: g.stats.humanHits, serves: g.stats.serves, score: g.score.snapshot(), state: g.state, longest: t.presenter.match.longestRally, card: t.presenter.lastCard, gameTime: g.time, wall: performance.now(), haptics: window.__xremu.haptics.length, frames: N };
    });
    results.play = { ...play, from: p0 };
    const simMin = (play.gameTime - p0.t) / 60;
    note(`play: ${simMin.toFixed(1)} simulated minutes in ${((play.wall - p0.wall) / 60000).toFixed(1)} real minutes (${play.frames} frames): points ${p0.points} -> ${play.points}, score ${JSON.stringify(play.score.sets)} ${play.score.text}, longest rally ${play.longest}, ${play.humanHits} racket hits, ${play.serves} serves, ${play.haptics} haptic pulses`);
    assert(play.points >= p0.points + Math.max(3, Math.floor(MINUTES * 60 / 25)), `play: only ${play.points - p0.points} points in ${simMin.toFixed(1)} simulated minutes`);
    assert(play.longest >= 3, `play: the longest rally was ${play.longest} shots`);
    if (!summaryShot) {
      // no match point in the time given: the card from this session's real stats, as tools/shoot.mjs does.
      // Wait for a gap between points: in a real match the card is only painted after match point, never mid-rally.
      // The check and the freeze are one evaluation: frames run between two
      // of them, and a serve that started in between put this card's upload
      // in a live rally (a false "large upload while a ball was in play").
      const t0 = Date.now();
      for (;;) {
        const frozen = await P.ev(() => {
          const t = window.__tvr;
          if (t.game.state === 'live' || t.game.state === 'toss') return false;
          t.freeze('summary');
          t.presenter.callout.clear();
          const s = t.game.score.snapshot();
          t.presenter._matchCard(t.game, { winner: 'near', sets: s.sets && s.sets.length ? s.sets : [[6, 3]] });
          t.presenter.callout.update(0.7, t.camera);
          return true;
        });
        if (frozen) break;
        // (closing pass, verification) this wait follows the machine like every other (WAIT_SCALE): at 13.8 real
        // minutes for 3 simulated, 120 s of wall time is 26 s of play, and the scripted player's rallies on
        // Assisted run to 30-40 shots (about 40 s) since its redesign
        if (Date.now() - t0 > 120000 * WAIT_SCALE) throw new Error('no gap between points to show the summary card in');
        await P.sleep(100);
      }
      await P.sleep(600);
      await P.shot('13-match-summary', "the match summary card (from this session's real stats; the set had not finished)");
      await P.resume();
    }

    // ---- objects whose matrices are recomposed every frame but never move
    await P.ev(() => {
      const snap = new Map();
      window.__tvr.scene.traverse((o) => {
        if (o.matrixAutoUpdate) snap.set(o, [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray()].join(','));
      });
      window.__xremuMatrixSnap = snap;
    });
    await P.sleep(8000);
    const still = await P.ev(() => {
      const snap = window.__xremuMatrixSnap;
      const names = {};
      let moved = 0;
      let staticN = 0;
      for (const [o, key] of snap) {
        const now = [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray()].join(',');
        if (now !== key) moved++;
        else {
          staticN++;
          let top = o;
          while (top.parent && top.parent.parent) top = top.parent; // the scene child it belongs to
          const k = `${top.name || top.type} > ${o.type}`;
          names[k] = (names[k] || 0) + 1;
        }
      }
      return { auto: snap.size, moved, static: staticN, byOwner: Object.entries(names).sort((a, b) => b[1] - a[1]).slice(0, 12) };
    });
    results.matrices = still;
    note(`matrices: ${still.auto} objects recompose their matrix every frame; over 8 s of play ${still.moved} moved and ${still.static} never did (${still.byOwner.map(([k, n]) => `${k}: ${n}`).join('; ')})`);

    // ---- GL counters in the stereo session
    const gl = await P.ev(() => {
      const t = window.__tvr;
      const r = t.renderer;
      const seen = new Set();
      let bytes = 0;
      const list = [];
      const addTex = (tex, owner) => {
        if (!tex || !tex.isTexture || seen.has(tex)) return;
        seen.add(tex);
        const img = tex.image;
        const w = (img && (img.width || img.videoWidth)) || 0;
        const h = (img && (img.height || img.videoHeight)) || 0;
        const mips = tex.generateMipmaps && tex.minFilter !== 1003 && tex.minFilter !== 1006 ? 4 / 3 : 1;
        const b = w * h * 4 * mips;
        bytes += b;
        list.push({ owner, w, h, mips: mips > 1, mb: +(b / 1048576).toFixed(2) });
      };
      t.scene.traverse((o) => {
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) {
          for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) addTex(m[k], `${o.name || o.type}.${k}`);
          if (m.uniforms) for (const k of Object.keys(m.uniforms)) if (m.uniforms[k] && m.uniforms[k].value && m.uniforms[k].value.isTexture) addTex(m.uniforms[k].value, `${o.name || o.type}.${k}`);
          if (m.userData && m.userData.textures) for (const tx of m.userData.textures) addTex(tx, `${o.name || o.type}.userData`);
        }
        if (o.userData && o.userData.uniforms) for (const k of Object.keys(o.userData.uniforms)) if (o.userData.uniforms[k].value && o.userData.uniforms[k].value.isTexture) addTex(o.userData.uniforms[k].value, `${o.name}.${k}`);
      });
      let objects = 0;
      let auto = 0;
      let autoStatic = 0;
      t.scene.traverse((o) => {
        objects++;
        if (o.matrixAutoUpdate) auto++;
      });
      const N = 300;
      const a = performance.now();
      for (let i = 0; i < N; i++) t.scene.updateMatrixWorld();
      const umw = (performance.now() - a) / N;
      const rt = r.getRenderTarget();
      const P_ = t.prof;
      const n = Math.min(P_.n, P_.size);
      const calls = [];
      const tris = [];
      const liveCalls = []; // (closing fixes: in a rally, live or toss)
      for (let i = 0; i < n; i++) if (P_.xr[i]) calls.push(P_.calls[i]), tris.push(P_.tris[i]);
      for (let i = 0; i < n; i++) if (P_.xr[i] && (P_.state[i] === 1 || P_.state[i] === 2)) liveCalls.push(P_.calls[i]);
      const sorted = [...calls].sort((x, y) => x - y);
      const liveSorted = [...liveCalls].sort((x, y) => x - y);
      return {
        callsMedian: sorted[sorted.length >> 1],
        callsLive: liveSorted.length ? [liveSorted[0], liveSorted[liveSorted.length >> 1], liveSorted[liveSorted.length - 1]] : [],
        maxDraw: P_.maxDraw,
        maxDrawLive: P_.maxDrawLive,
        calls: r.info.render.calls,
        triangles: r.info.render.triangles,
        callsRange: [Math.min(...calls), Math.max(...calls)],
        trisRange: [Math.min(...tris), Math.max(...tris)],
        textures: r.info.memory.textures,
        geometries: r.info.memory.geometries,
        programs: r.info.programs ? r.info.programs.length : 0,
        programNames: r.info.programs ? r.info.programs.map((p) => p.name) : [],
        textureMB: +(bytes / 1048576).toFixed(1),
        textureList: list.sort((x, y) => y.mb - x.mb),
        renderTarget: rt && { width: rt.width, height: rt.height, samples: rt.samples },
        objects,
        auto,
        autoStatic,
        updateMatrixWorldMs: +umw.toFixed(4),
      };
    });
    results.gl = gl;
    // (closing fixes) the budget: typical (median) and in a rally (min / median / max), and what drew at the maxima
    note(`draw calls (stereo): median ${gl.callsMedian}; in a rally (live / toss) min ${gl.callsLive[0]} median ${gl.callsLive[1]} max ${gl.callsLive[2]}`);
    if (gl.maxDraw) note(`the frame with the most draws (${gl.maxDraw.calls} renderBufferDirect calls, ${gl.maxDraw.state}): ${JSON.stringify(gl.maxDraw.by)}`);
    if (gl.maxDrawLive) note(`... in a rally (${gl.maxDrawLive.calls}, ${gl.maxDrawLive.state}): ${JSON.stringify(gl.maxDrawLive.by)}`);
    note(`gl (stereo, both eyes per frame): ${gl.calls} draw calls now (range ${gl.callsRange.join('-')}), ${gl.triangles} triangles (range ${gl.trisRange.join('-')}); ${gl.textures} textures, ${gl.textureMB} MB counted from the scene's materials; ${gl.geometries} geometries; ${gl.programs} shader programs; ${gl.objects} objects (${gl.auto} with matrixAutoUpdate), scene.updateMatrixWorld ${gl.updateMatrixWorldMs} ms`);

    // ---- uploads during the long play
    const up = await P.ev(() => window.__tvr.prof.events.filter((e) => e.xr));
    results.uploadsPlay = up;
    const live = up.filter((e) => e.fn !== 'linkProgram' && (e.state === 'live' || e.state === 'toss'));
    note(`uploads in the session's play: ${up.length} listed (${[...new Set(up.map((e) => `${e.fn} ${e.w}x${e.h} in ${e.state}`))].join('; ')}); during live/toss: ${live.length}${live.length ? ' -> ' + JSON.stringify(live.filter((e) => e.bytes >= 16384).slice(0, 6)) : ''}`);
    // nothing goes up while a ball is in play (the scoreboard waits for the point to end: presenter._boardSafe,
    // and goes up in 64-row bands between points); three's 12 x 12 bone texture for the far player's skinned
    // body goes up every frame (576 B: harmless). The one exception is the courtside speed display (256 x 96,
    // ~100 KB), which may update mid-rally, but only while your shot is on the far half going away
    // (speedBoardSafe): never near your own contact. Round 6: anything else in a live rally or a toss fails,
    // whatever its size.
    // (polish pass 2: in 12-row bands of 12 KB, one a frame, so nothing of 16 KB or more goes up in a rally)
    const speedUp = (e) => e.w === 256 && (e.h === 96 || e.h === 12);
    const boneUp = (e) => e.w <= 16 && e.h <= 16;
    const boardBands = up.filter((e) => e.w === 1024 && e.h < 512);
    note(`scoreboard band uploads in the session's play: ${boardBands.length} (${[...new Set(boardBands.map((e) => e.state))].join(', ') || 'none'}); whole 1024x512 uploads: ${up.filter((e) => e.w === 1024 && e.h === 512).length}`);
    const speedLive = live.filter(speedUp);
    const speedBad = speedLive.filter((e) => e.h > 12 && !(e.state === 'live' && e.ballZ < -1 && e.ballVz < 0));
    note(`speed display uploads while a ball was in play: ${speedLive.length}, all with the ball on the far half going away: ${speedBad.length === 0}`);
    assert(speedBad.length === 0, `uploads: the speed display went up near your contact: ${JSON.stringify(speedBad.slice(0, 4))}`);
    const hitch = live.filter((e) => !speedUp(e) && !boneUp(e));
    assert(hitch.length === 0, `uploads: ${hitch.length} texture uploads other than the speed display while a ball was in play: ${JSON.stringify(hitch.slice(0, 4))}`);
    const big = live.filter((e) => e.bytes >= 16384);
    note(`uploads of 16 KB or more while a ball was in play: ${big.length}${big.length ? ` ${JSON.stringify(big.slice(0, 4))}` : ''}`);
    assert(big.length === 0, `uploads: ${big.length} of 16 KB or more while a ball was in play`);
    const links = up.filter((e) => e.fn === 'linkProgram');
    note(`shader programs linked during the session's play: ${links.length}${links.length ? ' ' + JSON.stringify(links.slice(0, 4)) : ''}`);
    assert(links.length === 0, `shaders: ${links.length} programs were compiled in the middle of play`);

    // ---- hitches (polish pass 2): headset frames whose own logic (input + step + presenter) took over twice
    // the median and over 2 ms, by what the game was doing, and what they uploaded
    const slow = await P.ev(() => {
      const p = window.__tvr.prof;
      const n = Math.min(p.n, p.size);
      const names = ['other', 'live', 'toss', 'ready', 'pointOver', 'gameOver', 'matchOver'];
      const ms = [];
      for (let i = 0; i < n; i++) if (p.xr[i] && p.step[i] >= 0) ms.push([p.input[i] + p.step[i] + p.present[i], i]);
      const med = ms.map((x) => x[0]).sort((a, b) => a - b)[ms.length >> 1];
      const bad = ms.filter((x) => x[0] > 2 * med && x[0] > 2);
      const by = {};
      for (const [, i] of bad) {
        const k = `${names[p.state[i]]}${i > 0 && p.state[i - 1] !== p.state[i] ? ' (its first frame)' : ''}`;
        by[k] = (by[k] || 0) + 1;
      }
      return { frames: ms.length, median: med, slow: bad.length, by, worst: bad.sort((a, b) => b[0] - a[0]).slice(0, 12).map(([t, i]) => ({ ms: +t.toFixed(1), input: +p.input[i].toFixed(1), step: +p.step[i].toFixed(1), present: +p.present[i].toFixed(1), state: names[p.state[i]], before: i > 0 ? names[p.state[i - 1]] : '', uploads: p.uploadBytes[i], buffers: p.bufferBytes[i] })) };
    });
    results.slowFrames = slow;
    note(`logic hitches: ${slow.slow} of ${slow.frames} frames over 2x the median (${slow.median.toFixed(2)} ms) and 2 ms: ${JSON.stringify(slow.by)}; the worst: ${slow.worst.slice(0, 6).map((x) => `${x.ms} ms (step ${x.step}, presenter ${x.present}; ${x.before}>${x.state})`).join(', ')}`);

    // ---- CPU budget at 1x and throttled
    results.cpu = [];
    for (const rate of [1, ...THROTTLE]) {
      const cdp = await P.context.newCDPSession(P.page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      // at match point nobody restarts a headset match but the player: press A, as a player would
      const restartIfOver = () =>
        P.ev(() => {
          const t = window.__tvr;
          if (t.game.state !== 'matchOver' || window.__xremu.presses.length) return false;
          window.__xremu.press(t.settings.hand, 'lower', 3);
          return true;
        });
      if (await restartIfOver()) await P.waitFor(`(t) => t.game.state !== 'matchOver'`, 60000);
      await P.ev(() => window.__tvr.prof.reset());
      const g0 = await P.ev(() => window.__tvr.game.time);
      const t0 = Date.now();
      for (;;) {
        await P.sleep(3000);
        await restartIfOver();
        const n = await P.ev(() => {
          const T = window.__tvr.prof;
          let k = 0;
          for (let i = 0; i < Math.min(T.n, T.size); i++) if (T.xr[i] && T.state[i] === 1 && T.input[i] >= 0) k++;
          return k;
        });
        if (n >= (QUICK ? 150 : 700) || Date.now() - t0 > (QUICK ? 60000 : 300000)) break;
      }
      const r = await P.ev(() => {
        const T = window.__tvr.prof;
        const N = Math.min(T.n, T.size);
        const pick = (f, live) => {
          const out = [];
          for (let i = 0; i < N; i++) if (T.xr[i] && T.input[i] >= 0 && (!live || T.state[i] === 1)) out.push(f(i));
          return out;
        };
        const logic = (i) => T.input[i] + T.step[i] + T.present[i];
        return {
          frames: N,
          live: { logic: pick(logic, true), input: pick((i) => T.input[i], true), step: pick((i) => T.step[i], true), present: pick((i) => T.present[i], true), render: pick((i) => T.render[i], true), frame: pick((i) => T.frame[i], true) },
          logicAll: pick(logic, false),
          raw: { logic: pick(logic, true), step: pick((i) => T.step[i], true), present: pick((i) => T.present[i], true), render: pick((i) => T.render[i], true), uploads: pick((i) => T.uploads[i], true), uploadBytes: pick((i) => T.uploadBytes[i], true) },
          uploadFrames: pick((i) => T.uploads[i], false).filter((u) => u > 0).length,
          events: T.events.filter((e) => e.xr),
          gameTime: window.__tvr.game.time,
        };
      });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await cdp.detach();
      const row = { rate, frames: r.frames, simSeconds: +(r.gameTime - g0).toFixed(1), logic: summ(r.live.logic), input: summ(r.live.input), step: summ(r.live.step), present: summ(r.live.present), render: summ(r.live.render), frame: summ(r.live.frame), logicAll: summ(r.logicAll), uploadFrames: r.uploadFrames, uploads: r.events, raw: r.raw };
      assert(row.logic.n >= (QUICK ? 50 : 300), `cpu ${rate}x: only ${row.logic.n} live-rally frames measured`);
      results.cpu.push(row);
      note(`cpu ${rate}x (${row.frames} frames, ${row.simSeconds} s of play): live-rally logic ${fmt(row.logic)} | input ${fmt(row.input)} | game.step ${fmt(row.step)} | presenter ${fmt(row.present)} | render() ${fmt(row.render)} | all frames' logic ${fmt(row.logicAll)} | frames with a texture upload ${row.uploadFrames}`);
      const liveUp = row.uploads.filter((e) => e.state === 'live');
      if (liveUp.length) note(`cpu ${rate}x: uploads during a live rally: ${JSON.stringify(liveUp.slice(0, 5))}`);
    }

    // ---- round 6: the XR runtime's pose calls per frame with the menu closed: three's one viewer pose
    // (shared with XRInput, src/app/viewerPoseShare.js) and the two grips (the aims are read only
    // when the menu, the 'hand' movement direction or the report's sample wants them)
    const xc0 = await P.ev(() => ({ ...window.__xremuXR, n: window.__tvr.prof.n, menu: window.__tvr.menu.isOpen }));
    await P.sleep(4000 * WAIT_SCALE);
    const xc1 = await P.ev(() => ({ ...window.__xremuXR, n: window.__tvr.prof.n, menu: window.__tvr.menu.isOpen, share: window.__tvr.viewerPoseStats() }));
    const xf = xc1.n - xc0.n;
    const vpf = (xc1.getViewerPose - xc0.getViewerPose) / xf;
    // (iwer's getViewerPose calls getPose three times itself: the viewer and both eyes)
    const gpf = (xc1.getPose - xc0.getPose) / xf - 3 * vpf;
    results.xrCalls = { frames: xf, viewerPose: vpf, getPose: gpf, share: xc1.share };
    note(`XR runtime calls per frame (menu ${xc1.menu ? 'open' : 'closed'}, ${xf} frames): getViewerPose ${vpf.toFixed(2)}, getPose ${gpf.toFixed(2)} (shared viewer pose: ${xc1.share.hits} of ${xc1.share.calls} calls)`);
    assert(xf > 10 && vpf <= 1.01, `XR calls: ${vpf.toFixed(2)} viewer poses a frame (three's own is the only one)`);
    // (2.1, not 2.01: the session report samples the racket hand's aim on some frames between points,
    // which is a larger share of the frames on a slow machine; an aim read every frame would give 3 or 4)
    assert(xc1.menu || gpf <= 2.1, `XR calls: ${gpf.toFixed(2)} getPose a frame with the menu closed (the two grips)`);
    const lk = await P.ev(() => window.__xremuLinks.filter((l) => l.xr));
    note(`shader links since Enter VR: ${lk.filter((l) => !l.emulator).length} by the game, ${lk.filter((l) => l.emulator).length} by the emulator's layers polyfill (its own blit program, not on a headset)`);
    assert(lk.filter((l) => !l.emulator).length === 0, `shaders: the game linked ${lk.filter((l) => !l.emulator).length} programs in the session: ${JSON.stringify(lk.filter((l) => !l.emulator).slice(0, 4))}`);

    // ---- a controller drops out and comes back (batteries, a hand-off): XRInput re-reads the source list every frame
    await P.ev(() => (window.__xrDevice.controllers.right.connected = false));
    await P.waitFor(`(t) => t.input.hands.right === null && !t.presenter.racket.visible`, 60000);
    const lost = await P.ev(() => ({ sources: window.__tvr.renderer.xr.getSession().inputSources.length, racket: window.__tvr.presenter.racket.visible, state: window.__tvr.game.state, t: window.__tvr.game.time }));
    await P.sleep(3000);
    await P.ev(() => (window.__xrDevice.controllers.right.connected = true));
    await P.waitFor(`(t) => t.input.hands.right && t.input.hands.right.tracked && t.presenter.racket.visible`, 60000);
    const back = await P.ev(() => ({ sources: window.__tvr.renderer.xr.getSession().inputSources.length, t: window.__tvr.game.time, err: window.__tvr.lastError }));
    note(`controller: the right controller disconnected -> ${lost.sources} input source, racket hidden (game ${lost.state}); reconnected -> ${back.sources} sources, racket back, ${(back.t - lost.t).toFixed(1)} s of play later`);
    assert(lost.sources === 1 && back.sources === 2 && !back.err, `controller: disconnect/reconnect ${JSON.stringify({ lost, back })}`);
    // a missing controller now pauses on the menu; the player resumes when it is back
    if (await P.ev(() => window.__tvr.menu.isOpen)) {
      await P.ev(() => window.__xremu.pressMenu());
      await P.waitFor(`(t) => !t.menu.isOpen && !t.game.paused`, 30000);
    }

    // ---- the system recenter (Quest: hold the Meta button) fires 'reset' on the reference space:
    // the game re-centres you at your spot facing the net, like A / X (between points)
    await P.ev(() => (window.__xremu.headYaw = 0.35)); // looking 20° left of the net: inside the spawn tolerance, so spawns leave it
    await P.waitFor(`(t) => t.game.state === 'live'`, 300000);
    const rc0 = await P.ev(() => ({ spawns: window.__tvr.xrShell.spawns, yaw: window.__tvr.xrShell.loco.headYawWorld() }));
    await P.ev(() => window.__xrDevice.recenter());
    await P.waitFor(`(t) => t.xrShell.spawns > ${rc0.spawns} && t.xrShell.spawnPhase === 'idle' && t.game.state === 'ready'`, 300000);
    // the next point's own spawn may come first; the re-centre is the one that faces the net
    await P.waitFor(`(t) => Math.abs(t.xrShell.loco.headYawWorld()) < 0.02 && t.xrShell.spawnPhase === 'idle'`, 300000);
    const rc1 = await P.ev(() => ({ spawns: window.__tvr.xrShell.spawns, yaw: window.__tvr.xrShell.loco.headYawWorld(), turn: window.__tvr.xrShell.lastSpawnTurn, state: window.__tvr.game.state }));
    await P.ev(() => (window.__xremu.headYaw = 0));
    note(`recenter: looking ${((rc0.yaw * 180) / Math.PI).toFixed(0)}° off the net mid-rally, device.recenter() -> 'reset' -> at the next point the game re-centred you facing the net (turned ${((rc1.turn * 180) / Math.PI).toFixed(0)}°, now ${((rc1.yaw * 180) / Math.PI).toFixed(1)}°, spawns ${rc0.spawns} -> ${rc1.spawns})`);
    assert(Math.abs(rc0.yaw) > 0.25 && Math.abs(rc1.yaw) < 0.02 && Math.abs(rc1.turn) > 0.25, `recenter: ${JSON.stringify({ rc0, rc1 })}`);

    // ---- the 'auto' governor in the real session: it steps on these slow frames and asks the session for 72 Hz
    await P.ev(() => window.__tvr.applySetting('graphics', 'auto'));
    const g0 = await P.ev(() => ({ tier: window.__tvr.perf.tier.id, rate: window.__tvr.renderer.xr.getSession().frameRate, requested: window.__tvr.perf.requestedHz }));
    await P.waitFor(`(t) => t.perf.xr.sessionSteps >= 1`, 120000);
    await P.sleep(1500);
    const g1 = await P.ev(() => ({ perf: window.__tvr.perf, rate: window.__tvr.renderer.xr.getSession().frameRate }));
    results.governor = { before: g0, after: g1 };
    note(`governor ('auto' in the session): ${g0.tier} at ${g0.rate} Hz -> ${g1.perf.tier.id}, session frame rate ${g1.rate} Hz (requested ${g1.perf.requestedHz}), foveation ${g1.perf.foveation}; ${g1.perf.xr.frames} XR timestamps fed, recent mean interval ${g1.perf.xr.recent.meanMs.toFixed(0)} ms, last window ${(g1.perf.xr.lastWindow * 100).toFixed(0)} % late`);
    assert(g1.perf.xr.frames > 100, `governor: only ${g1.perf.xr.frames} XR frames fed`);
    // (round 8: 'auto' with nothing stored starts at balanced, so the step is to performance; a step's lower rate waits for the point's end)
    const stepTo = g0.tier === 'quality' ? 'balanced' : 'performance';
    assert(g1.perf.tier.id === stepTo && g1.rate === 72, `governor: expected a step from ${g0.tier} to ${stepTo} and the session at 72 Hz (tier ${g1.perf.tier.id}, ${g1.rate} Hz)`);
    await P.ev(() => window.__tvr.applySetting('graphics', 'quality'));
    await P.ev(() => window.__xrDevice.activeSession.end());
    await P.waitFor(`(t) => !t.renderer.xr.isPresenting`, 30000);
    await P.check();
    await P.context.close();
  },
};

// ================================================================= run ==
const browser = await chromium.launch();
try {
  for (const [name, fn] of Object.entries(SCENARIOS)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    console.log(`-- ${name}`);
    const t0 = Date.now();
    try {
      await fn(browser);
    } catch (err) {
      fail(`${name}: ${(err && err.message ? err.message : String(err)).split('\n')[0]}`);
    }
    note(`-- ${name} took ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  }
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'xr-emu-results.json'), JSON.stringify({ results, shots, notes, failures, emulatorLog: [...emulatorLog] }, null, 1));
}
console.log(`\nemulator log (not the app): ${[...emulatorLog].slice(0, 10).join(' | ')}`);
if (failures.length) {
  console.log(`\nFAILED (${failures.length}):\n${failures.join('\n')}`);
  process.exit(1);
}
console.log('\nOK');

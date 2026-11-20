// End-to-end tests on the built page (dist/index.html) in headless Chromium.
//   node test/e2e.mjs smoke            load, start a session, check for errors
//   node test/e2e.mjs flow             real-time bot plays with pointer events (no WebGL draw)
//   node test/e2e.mjs visual [mobile|desktop] [outdir]   lockstep screenshots of key moments
//   node test/e2e.mjs seam [mobile|desktop] [outdir]     the venue seam: a fake second venue with a recording
//                                      director (setVenue, world.setView, every hook); GPU=1 adds 3 screenshots
// Env: DSF (device scale factor for visual), TIER (high|mid|low), QUICK=1 (stop after next-problem intro),
//      DIST (another built index.html), QS (query string), SHOTS (stop after n shots), VERBOSE=1,
//      GPU=1 (real GPU through ANGLE/Metal: 60 fps, use it for `visual`; default SwiftShader, 2-3 fps
//      with bloom, fine for the no-draw modes and for CI), CHROME_PATH (optional: test/lib/browser.mjs
//      falls back to the pinned Playwright build, then to any cached chrome-headless-shell)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, launch, serveFile, VIEWS, watchErrors } from './lib/browser.mjs';

const RUN = process.argv[2] || 'smoke';
const VIEW = process.argv[3] || 'mobile';
const OUT = path.resolve(process.argv[4] || path.join(ROOT, 'test', 'shots'));
const DIST = process.env.DIST ? path.resolve(process.env.DIST) : path.join(ROOT, 'dist', 'index.html');
if (!fs.existsSync(DIST)) { console.error('dist/index.html missing: run `npm run build` first'); process.exit(1); }

const server = await serveFile(DIST);
// QS=lang=en&embed=1 loads the page with a query string (English UI / embedded mode)
const URL = server.url + (process.env.QS ? `?${process.env.QS}` : '');

// In-page bot: schedules presses against the game's own clock and dispatches real pointer events.
const BOT = String.raw`(() => {
  const B = window.__bot = { on: false, sigma: 0.015, bias: 0, busy: false, pend: null, taps: 0, rests: 0, miss: false, rest: true };
  const main = document.getElementById('btnMain'), restBtn = document.getElementById('btnRest');
  const fireOn = (el) => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true }));
  B.fire = () => fireOn(main);
  B.fireOn = fireOn;
  const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  B.schedule = (at) => { B.busy = true; B.pend = { at }; };
  // mash the rest button (~8 taps/s) until the target energy, then let the main loop go on
  B.mash = (target) => { B.busy = true; B.pend = { mash: true, at: 0, target }; };
  B.stop = () => { B.pend = null; B.busy = false; B.on = false; };
  // bubbles: tap each one (by its DOM element, like a finger) ~0.35 s after it shows up
  B.bub = true; B.bubTaps = {}; const bubSeen = new Map();
  function bubbles(D) {
    const A = D.attempt; if (!B.bub || !A || A.done) return;
    for (const k in A.bubbles) {
      const b = A.bubbles[k];
      if (!bubSeen.has(b)) bubSeen.set(b, D.simT + 0.35);
      if (D.simT >= bubSeen.get(b)) {
        const el = document.querySelector('.bubble.' + k + ':not(.pop)');
        if (el) { fireOn(el); B.bubTaps[k] = (B.bubTaps[k] || 0) + 1; bubSeen.set(b, Infinity); }
      }
    }
  }
  function step() {
    requestAnimationFrame(step);
    const D = window.__DP; if (!D || D.paused) return;
    bubbles(D);
    if (B.pend && B.pend.mash) {
      const A = D.attempt, p = B.pend;
      if (!A || A.done || !A.canRest || A.energy >= p.target) { B.pend = null; B.busy = false; return; }
      if (D.simT >= p.at) { fireOn(restBtn); B.shakes = (B.shakes || 0) + 1; p.at = D.simT + 0.12; }
      return;
    }
    if (B.pend) {
      if (D.simT >= B.pend.at - 1 / 120) { B.fire(); B.pend = null; B.busy = false; B.taps++; }
      return;
    }
    if (!B.on || B.busy) return;
    const A = D.attempt; if (D.mode !== 'climb' || !A || A.done || D.busy) return;
    const S = D.session;
    if (A.state === 'ready') return B.schedule(D.simT + 0.3);
    if (A.state === 'hang') {
      if (B.rest && A.energy < 55 && A.canRest) { B.rests++; return B.mash(Math.min(A.maxEnergy - 2, 88)); }
      return B.schedule(D.simT + 0.25);
    }
    const ev = A.state === 'flight' ? A.flight : A.state === 'feet' ? A.feet : A.state === 'match' ? A.match : null;
    if (ev) {
      const err = B.miss ? -0.26 : B.bias + gauss() * B.sigma;
      return B.schedule(ev.dp + S.latency + err);
    }
  }
  requestAnimationFrame(step);
})();`;

const JUMP_TO_LAST = `(() => {
  const A = __DP.attempt, P = A.P, k = P.moves.length - 1;
  for (let i = 0; i < k; i++) { const m = P.moves[i]; if (m.hand === 'L') A.L = m.to; else A.R = m.to; }
  A.moveIdx = k; A.stanceIdx = k; A.state = 'hang';
})()`;

// In-page fake second venue for the `seam` run: its own scene and wall (a slab of "rock", a pale sky),
// the board's holds (so a board problem can be climbed on it), a director that records every hook
// and hands each one over to the test (`take.<hook>`), a post pass, and counters on a few sounds.
const FAKE = String.raw`(() => {
  const D = window.__DP, W = D.world, B = D.venue;
  const Scene = W.scene.constructor, Group = W.wall.constructor, Mesh = W.pads[0].constructor;
  const scene = new Scene(), wall = new Group();
  scene.background = new (W.scene.background.constructor)('#7fb2dd');
  scene.add(new (W.scene.children.find((o) => o.isHemisphereLight).constructor)('#ffffff', '#8a7a66', 1.6));
  scene.add(wall);
  const slab = new Mesh(W.pads[0].geometry, new (W.pads[0].material.constructor)({ color: '#c9b08a', roughness: 1 }));
  slab.scale.set(2.2, 0.4, 1.8); slab.rotation.x = Math.PI / 2; slab.position.set(0, 1.9, -0.08);
  wall.add(slab);
  const calls = {}, last = {}, seen = {}, modes = {}, cmodes = {}, take = {}, snd = { tick: [], launch: 0, grunt: 0, catchHold: 0 };
  const hit = (k, args) => { calls[k] = (calls[k] || 0) + 1; last[k] = args; };
  // a pass that draws nothing and does not swap: the chain goes on unchanged (CI has no draw anyway)
  const duck = () => ({ enabled: true, needsSwap: false, clear: false, renderToScreen: false, setSize(w, h) { this.size = [w, h]; }, render() { this.renders = (this.renders || 0) + 1; }, dispose() {} });
  // with a composer: a real ShaderPass (a heavy vignette, so a screenshot shows the post slot working)
  const SP = W.composer && W.composer.copyPass.constructor;
  const post = SP ? new SP({ uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { vec4 c = texture2D(tDiffuse, vUv); float v = smoothstep(0.75, 0.25, distance(vUv, vec2(0.5))); gl_FragColor = vec4(c.rgb * mix(0.25, 1.0, v), c.a); }' }) : duck();
  let angle = 12;
  const director = {
    timing(A) { hit('timing', [A]); return take.timing ? take.timing(A) : undefined; },
    choreo(A, CT, climber, simT) { hit('choreo', [A, CT, climber, simT]); cmodes[climber.mode] = 1; },
    onEvent(e, fx) { hit('onEvent', [e, fx]); seen[e.type] = (seen[e.type] || 0) + 1; return take.onEvent ? take.onEvent(e, fx) : undefined; },
    onFall(e, fx) { hit('onFall', [e, fx]); return take.onFall ? take.onFall(e, fx) : false; },
    onTop(e, fx) { hit('onTop', [e, fx]); return take.onTop ? take.onTop(e, fx) : false; },
    camera(mode, ctx, focus, desired) { hit('camera', [mode, ctx, focus, desired]); modes[mode] = 1; return take.camera ? take.camera(mode, ctx, focus, desired) : false; },
    hud(A, force, fx) { hit('hud', [A, force, fx]); return take.hud ? take.hud(A, force, fx) : undefined; },
    update(dt, simT, fx) { hit('update', [dt, simT, fx]); },
    onPress(t, fx) { hit('onPress', [t, fx]); return take.onPress ? take.onPress(t, fx) : false; },
    over(session, fx) { hit('over', [session, fx]); return take.over ? take.over(session, fx) : false; },
  };
  const fake = {
    id: 'fake', scene, wall,
    get angle() { return angle; },
    setAngle(d) { angle = d; wall.rotation.x = (d * Math.PI) / 180; wall.updateMatrixWorld(true); },
    origin: 0.5, dims: { top: B.dims.top, floor: 0.1, width: B.dims.width },
    hold: B.hold, gripPos: B.gripPos, footPos: B.footPos,
    showProblem(p, instant) { hit('showProblem', [p, instant]); }, scheduleSweep(t0) { hit('scheduleSweep', [t0]); },
    revealAll(t) { hit('revealAll', [t]); }, updateMarks(now, nextId, cb) { hit('updateMarks', [now, nextId, cb]); },
    puff(pos, n, power) { hit('puff', [pos, n, power]); }, update(dt, simT) { hit('vupdate', [dt, simT]); },
    onLand(simT) { hit('onLand', [simT]); },
    enter(climber) { hit('enter', [climber]); }, leave() { hit('leave', []); }, setQuality(tier) { hit('setQuality', [tier]); },
    view: { exposure: 1.1, bloom: { strength: 0.2, radius: 0.5, threshold: 0.9 }, near: 0.2, far: 400, fov: { portrait: 64, landscape: 44 }, post },
    director,
  };
  wall.position.set(0, fake.origin, 0); fake.setAngle(angle);
  for (const k of ['launch', 'grunt', 'catchHold']) { const f = D.sfx[k].bind(D.sfx); D.sfx[k] = (...a) => { snd[k]++; return f(...a); }; }
  const tick = D.sfx.tick.bind(D.sfx); D.sfx.tick = (accent, delay) => { snd.tick.push(!!accent); return tick(accent, delay); };
  // did she ever drop off the wall while the game was in 'topped' (the board's celebration)?
  const watch = { drop: false };
  (function w() { requestAnimationFrame(w); if (D.mode === 'topped' && D.climber.mode !== 'climb') watch.drop = true; })();
  window.__seam = { fake, board: B, calls, last, seen, modes, cmodes, take, snd, post, duck, watch };
})()`;
// what the seam run compares before, on and after the fake venue
const SEAM_STATE = String.raw`(() => {
  const D = __DP, W = D.world, c = D.climber, p = W.composer ? W.composer.passes : [];
  return {
    venue: D.venue.id, inWall: c.root.parent === D.venue.wall, kick: c.KICK_TOP, mat: c.MAT_TOP, climber: c.mode,
    scene: W.view.scene === D.venue.scene, tier: W.view.scene.userData.tier, exposure: W.renderer.toneMappingExposure,
    near: W.camera.near, far: W.camera.far, passes: p.length, drawn: p.length ? p[0].scene === D.venue.scene : null,
    bloom: p.length ? [p[1].strength, p[1].radius, p[1].threshold] : null, attempt: !!D.attempt, mode: D.mode,
  };
})()`;

const report = { run: RUN, view: VIEW };
const errors = [];
// GPU=0 and GPU= mean software, like leaving it unset
const GPU = !!process.env.GPU && process.env.GPU !== '0';
const browser = await launch({ gpu: GPU });
try {
  const mobile = VIEW === 'mobile';
  const dsf = RUN === 'visual' ? Number(process.env.DSF || 1) : 1;
  const ctx = await browser.newContext(mobile ? { ...VIEWS.mobile, deviceScaleFactor: dsf } : VIEWS.desktop);
  let init = 'window.__DP_TEST = true;';
  if (RUN === 'visual') init += `window.__DP_LOCKSTEP = true; window.__DP_Q = { tier: '${process.env.TIER || 'mid'}', dpr: ${process.env.DPR || dsf} };`;
  else if (RUN === 'seam') init += `window.__DP_Q = { tier: 'mid', noRender: ${!GPU}, dpr: ${GPU ? 1 : 0.5} };`; // mid: a composer to chain passes into
  else init += "window.__DP_Q = { tier: 'low', noRender: true, dpr: 0.5 };";
  await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.setDefaultTimeout(600000);
  watchErrors(page, errors);
  const T0 = Date.now();
  const vlog = (m) => { if (process.env.VERBOSE) console.error(`[e2e ${((Date.now() - T0) / 1000).toFixed(1)}s]`, m); };
  await page.goto(URL, { waitUntil: 'domcontentloaded' }); vlog('dom loaded');
  await page.waitForFunction(() => window.__DP && window.__DP.simT > 0.5, null, { timeout: 120000 }); vlog('game running');
  report.ui = await page.evaluate(() => `${document.documentElement.lang} | ${document.getElementById('btnStart').textContent}`);
  // which GPU drew the screenshots (ANGLE Metal with GPU=1, SwiftShader otherwise)
  if (RUN === 'visual' || (RUN === 'seam' && GPU)) report.gl = await page.evaluate(() => { const gl = window.__DP.world.renderer.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); });
  await page.evaluate(BOT); vlog('bot injected');
  const ev = (js) => page.evaluate(js);
  const frames = (n) => page.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  const wait = (js, opts = {}) => page.waitForFunction(js, null, { polling: 'raf', ...opts });
  fs.mkdirSync(OUT, { recursive: true });
  let shotCount = 0;
  const MAX_SHOTS = Number(process.env.SHOTS || 99);
  const shot = async (name) => {
    await page.screenshot({ path: path.join(OUT, `${VIEW}_${name}.png`) });
    if (++shotCount >= MAX_SHOTS) throw new Error('SHOTS_DONE');
  };
  const freeze = (on) => ev(`window.__DP_FREEZE = ${on}`);

  const log = (m) => { if (process.env.VERBOSE) console.error('[e2e]', m); };
  if (RUN === 'smoke') {
    await page.click('#btnStart'); log('clicked start');
    await wait('__DP.mode === "intro"', { timeout: 20000 }); log('intro');
    await ev('__bot.fire()');
    await wait('__DP.mode === "climb" && !__DP.busy', { timeout: 20000 }); log('climb ready');
    await ev('__bot.on = true; __bot.sigma = 0.01');
    for (let i = 0; i < 60 && !(await ev('__DP.session.log.length >= 1 || __DP.mode === "over"')); i++) {
      log(JSON.stringify(await ev('({ m: __DP.mode, s: __DP.attempt && __DP.attempt.state, mi: __DP.attempt && __DP.attempt.moveIdx, busy: __DP.busy, cm: __DP.climber.mode, t: __DP.simT.toFixed(1), taps: __bot.taps })')));
      await page.waitForTimeout(1000);
    }
    report.after = await ev('({ mode: __DP.mode, log: __DP.session.log.length, climber: __DP.climber.mode, q: __DP.quality })');
  } else if (RUN === 'flow') {
    await page.click('#btnStart');
    await ev('__bot.on = true; __bot.sigma = 0.02');
    report.raf_per_s = await ev('new Promise(r => { let n = 0; const t0 = performance.now(); function f() { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else r(n / 2); } requestAnimationFrame(f); })');
    const t0 = Date.now();
    const states = new Set();
    while (Date.now() - t0 < 150000) {
      const st = await ev('({ mode: __DP.mode, g: __DP.session.g, s: __DP.attempt && __DP.attempt.state, c: __DP.climber.mode })');
      states.add(`${st.mode}/${st.s}/${st.c}`);
      if (st.g >= 7 || st.mode === 'over') break;
      await page.waitForTimeout(100);
    }
    report.states_seen = [...states].sort();
    report.reached_g = await ev('__DP.session.g');
    report.log = await ev('__DP.session.log.map(l => [l.g, l.attempts])');
    report.taps = await ev('__bot.taps');
    report.rests = await ev('__bot.rests');
    report.shakes = await ev('__bot.shakes || 0');
    report.bubble_taps = await ev('__bot.bubTaps');
    // the body is the timing cue: the pelvis must stop rising on the deadpoint (±15 ms)
    const apexLog = await ev('__DP.apexLog.slice()');
    const sorted = apexLog.slice().sort((x, y) => x - y);
    report.apex = { n: apexLog.length, median_ms: sorted.length ? Math.round(sorted[sorted.length >> 1] * 1000) : null, min_ms: Math.round(sorted[0] * 1000), max_ms: Math.round(sorted[sorted.length - 1] * 1000) };
    if (!apexLog.length || Math.abs(sorted[sorted.length >> 1]) > 0.015) errors.push(`pelvis apex off the deadpoint: ${JSON.stringify(report.apex)}`);
    await ev('__bot.miss = true');
    await page.waitForFunction('__DP.mode === "over"', null, { timeout: 90000 });
    report.over_text = await ev('document.getElementById("overGrade").textContent + " | " + document.getElementById("overSub").textContent');
    await page.click('#btnAgain');
    await page.waitForFunction('__DP.mode === "intro"');
    report.restart = true;
    await page.waitForFunction('__DP.mode === "climb"', null, { timeout: 15000 });
    await page.click('#btnPause');
    report.paused = await ev('__DP.paused');
    await page.click('#btnQuit');
    report.after_quit = await ev('__DP.mode');
    // daily problem: same day = same problem and bubbles; results saved per day, streak on the title
    await ev('__bot.on = false; __bot.miss = false');
    await page.click('#btnDaily');
    await wait('__DP.mode === "intro"');
    const d1 = await ev('JSON.stringify({ k: __DP.session.daily.key, g: __DP.session.g, n: __DP.session.problem.name, j: __DP.session.startAttempt().jump && __DP.session.startAttempt().jump.i })');
    await ev('__DP.startDaily()');
    await wait('__DP.mode === "intro"');
    const d2 = await ev('JSON.stringify({ k: __DP.session.daily.key, g: __DP.session.g, n: __DP.session.problem.name, j: __DP.session.startAttempt().jump && __DP.session.startAttempt().jump.i })');
    if (d1 !== d2) errors.push(`daily not reproducible: ${d1} vs ${d2}`);
    report.daily = JSON.parse(d1);
    if (report.daily.g < 4 || report.daily.g > 8) errors.push('daily grade outside 6b+..7b');
    await ev('__bot.fire()');
    await wait('__DP.mode === "climb"');
    await ev('__bot.miss = true; __bot.on = true');
    await page.waitForFunction('__DP.mode === "over"', null, { timeout: 90000 });
    report.daily_saved = await ev(`localStorage.getItem('deadpoint:daily:' + __DP.session.daily.key)`);
    if (!report.daily_saved) errors.push('daily result not saved');
    report.daily_over = await ev('document.getElementById("overEyebrow").textContent + " | " + document.getElementById("overSub").textContent');
    await page.click('#btnMenu');
    report.daily_line = await ev('document.getElementById("dailyLine").textContent');
  } else if (RUN === 'seam') {
    const eq = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) errors.push(`seam, ${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };
    const ok = (name, cond, info = '') => { if (!cond) errors.push(`seam, ${name} ${info}`); };
    const BOARD_STATE = { venue: 'board', inWall: true, kick: 0.78, mat: 0.32, climber: 'climb', scene: true, tier: 'mid', exposure: 0.92, near: 0.05, far: 60, passes: 3, drawn: true, bloom: [0.5, 0.3, 0.95], attempt: true, mode: 'title' };
    const FAKE_STATE = { venue: 'fake', inWall: true, kick: 0.5, mat: 0.1, climber: 'hidden', scene: true, tier: 'mid', exposure: 1.1, near: 0.2, far: 400, passes: 4, drawn: true, bloom: [0.2, 0.5, 0.9], attempt: false, mode: 'title' };
    await ev(FAKE);
    eq('the board at start', await ev(SEAM_STATE), BOARD_STATE);
    if (GPU) { await frames(20); await shot('seam_01_board'); }

    // --- setVenue: scene, look, passes, climber frame; she is hidden and there is no attempt
    await ev('__DP.setVenue(__seam.fake)');
    eq('on the fake venue', await ev(SEAM_STATE), FAKE_STATE);
    eq('enter / setQuality / leave', await ev('[__seam.calls.enter, __seam.last.enter[0] === __DP.climber, __seam.last.setQuality[0], __seam.calls.leave || 0]'), [1, true, 'mid', 0]);
    ok('post pass sits between bloom and output', await ev('__DP.world.composer.passes[2] === __seam.post'));
    // --- the view survives a composer rebuild (tier change); both scenes carry the tier
    await ev('__DP.world.setQuality("high")');
    eq('after setQuality(high)', await ev(SEAM_STATE), { ...FAKE_STATE, tier: 'high' });
    ok('pass and tier after the rebuild', await ev('__DP.world.composer.passes[2] === __seam.post && __DP.world.scene.userData.tier === "high"'));
    eq('output and final slots', await ev(`(() => {
      const W = __DP.world, d1 = __seam.duck(), d2 = __seam.duck();
      W.setView({ output: d1, final: d2 });
      const p = W.composer.passes, r = [p.length, p[2] === __seam.post, p[3] === d1, p[4] === d2, d1.size.join() === d2.size.join()];
      W.setView({ output: null, final: null });
      const q = W.composer.passes;
      return r.concat([q.length, q[3] !== d1 && !!q[3].material]);
    })()`), [5, true, true, true, true, 4, true]);
    await ev('__DP.world.setQuality("mid")');
    eq('back on mid', await ev(SEAM_STATE), FAKE_STATE);
    // --- the camera hook frames a mode: world coords, cut, own FOV; its ctx and the fx facade
    await ev(`__seam.take.camera = (mode, ctx, focus, desired) => { if (mode !== 'title') return false; focus.set(1, 2, 3); desired.set(4, 5, 6); ctx.snap = true; ctx.fov = 33; return true; }`);
    await frames(4);
    eq('camera hook', await ev('(() => { const c = __DP.world.camera; return [c.position.x, c.position.y, c.position.z, c.fov, __seam.last.camera[0]]; })()'), [4, 5, 6, 33, 'title']);
    eq('camera ctx keys', await ev('Object.keys(__seam.last.camera[1]).sort().join()'), 'angle,aspect,attempt,camera,climber,dt,fov,kFocus,kPos,learning,now,portrait,simT,snap,timing');
    eq('fx keys', await ev('Object.keys(__DP.fx).sort().join()'), 'after,attempt,burst,busy,costFloat,endAttempt,evTime,fadeCut,flash,hitstop,mode,noteTiming,paused,place,popup,puff,punch,session,sfx,shake,simT,tip,toast,venue,vibrate,warmPulse');
    await ev('__seam.take.camera = null');

    // --- a board session starts on the board; it moves to the fake venue during the intro
    await ev('__DP.start(0)');
    eq('startSession switches to the board', await ev('[__DP.venue.id, __seam.calls.leave]'), ['board', 1]);
    await wait('__DP.mode === "intro"');
    await ev('__DP.setVenue(__seam.fake)');
    await ev('__bot.fire()');
    await wait('__DP.mode === "climb" && !__DP.busy', { timeout: 20000 });
    ok('she climbs in the fake wall', await ev('__DP.climber.mode === "climb" && __DP.climber.root.parent === __seam.fake.wall'));
    if (GPU) { await frames(40); await shot('seam_02_fake'); }
    // the juice the hooks get does not throw off the board, and place() puts her back on the wall
    eq('fx calls', await ev(`(() => {
      const fx = __DP.fx, p = __DP.climber.S.clone();
      fx.popup(p, 'SEAM', 'fx', '#ffffff', 1); fx.burst(p, '#ffffff', true); fx.puff(p, 3, 1); fx.toast('SEAM', 'fx', '#ffffff', 0.4);
      fx.flash(0.05); fx.shake(0.01); fx.vibrate(5); fx.costFloat(-3); fx.warmPulse(); fx.punch(1); fx.hitstop(0.02); fx.noteTiming(0, 'ok');
      fx.fadeCut(() => fx.place());
      return [typeof fx.evTime(performance.now()), fx.mode, typeof fx.simT, fx.paused, fx.attempt === __DP.attempt, fx.session === __DP.session, fx.venue === __seam.fake, fx.sfx === __DP.sfx];
    })()`), ['number', 'climb', 'number', false, true, true, true, true]);
    await wait('!__DP.busy', { timeout: 20000 });
    ok('place() after the fade cut', await ev('__DP.climber.mode === "climb" && __DP.mode === "climb"'));

    // --- problem 1 with a director that only watches: the board game, unchanged, on another venue
    await ev('__bot.on = true; __bot.sigma = 0.01');
    await wait('__DP.session.log.length >= 1', { timeout: 120000 });
    await wait('__DP.mode === "intro"', { timeout: 30000 });
    const c1 = await ev('JSON.parse(JSON.stringify(__seam.calls))');
    for (const k of ['timing', 'choreo', 'onEvent', 'onTop', 'camera', 'hud', 'update', 'onPress', 'vupdate', 'updateMarks', 'puff', 'revealAll', 'onLand', 'showProblem', 'scheduleSweep']) ok(`${k} is called`, c1[k] > 0, JSON.stringify(c1));
    ok('over is not called while the session goes on', !c1.over, JSON.stringify(c1));
    const seen = await ev('__seam.seen');
    for (const k of ['launch', 'catch', 'top']) ok(`onEvent saw ${k}`, seen[k] > 0, JSON.stringify(seen));
    eq('hook arguments', await ev(`(() => {
      const L = __seam.last, D = __DP;
      return [L.choreo[1] === D.climber.input, L.choreo[2] === D.climber, typeof L.choreo[3], L.onEvent[1] === D.fx, L.onTop[1] === D.fx, typeof L.onTop[0].q,
        typeof L.update[0], typeof L.update[1], L.update[2] === D.fx, typeof L.onPress[0], L.onPress[1] === D.fx, typeof L.hud[1], L.hud[2] === D.fx,
        L.camera[1].climber === D.climber, L.camera[2].isVector3 && L.camera[3].isVector3, ['title', 'intro', 'climb', 'topped'].every((m) => __seam.modes[m]),
        ['climb', 'fall', 'stand'].every((m) => __seam.cmodes[m])]; // choreo runs on the holds and off them (the drop, the cheer)
    })()`), [true, true, 'number', true, true, 'string', 'number', 'number', true, 'number', true, 'boolean', true, true, true, true, true]);
    report.seam = { calls: c1, events: seen };

    // --- problem 2: the hooks take over, one by one
    await ev('__bot.stop()');
    // onPress: a consumed tap does not start the problem, the next one does (one evaluate: the intro ends by itself)
    eq('onPress consumes the tap', await ev(`(() => {
      const m0 = __DP.mode; __seam.take.onPress = () => true; __bot.fire();
      const m1 = __DP.mode; __seam.take.onPress = null; __bot.fire();
      return [m0, m1, __DP.mode];
    })()`), ['intro', 'intro', 'climb']);
    await wait('__DP.mode === "climb" && !__DP.busy', { timeout: 20000 });
    // hud: its return replaces the hint line and the next-hold chip, and gives them back
    await ev(`__seam.take.hud = () => ({ hint: 'SEAM HINT', next: '<b>SEAM</b>' })`);
    await frames(3);
    eq('hud override', await ev('[document.getElementById("hintText").textContent, document.getElementById("nextChip").innerHTML]'), ['SEAM HINT', '<b>SEAM</b>']);
    await ev('__seam.take.hud = null');
    await frames(3);
    ok('hud hands the lines back', await ev('document.getElementById("hintText").textContent !== "SEAM HINT" && document.getElementById("nextChip").innerHTML !== "<b>SEAM</b>"'));
    // timing: a director's own timed action gets tic, tic, TAC, no launch whoosh and no exhale
    await ev(`(() => {
      const S = __seam, t0 = __DP.simT, src = { kind: 'clip', key: 777, t0, dp: t0 + 0.6, w: { perfect: 0.04, good: 0.085, ok: 0.14 }, hand: 'R', pos: __DP.climber.S.clone(), label: 'CLIP' };
      S.snd.tick.length = 0; S.snd.launch = 0; S.snd.grunt = 0;
      S.take.timing = (A) => (A.state === 'ready' ? src : undefined);
      S.clipEnd = t0 + 0.9;
    })()`);
    await wait('__DP.simT > __seam.clipEnd', { timeout: 30000 });
    eq('director timing: beats, no whoosh, no exhale', await ev('[__seam.snd.tick.join(), __seam.snd.launch, __seam.snd.grunt]'), ['false,false,true', 0, 0]);
    await ev('__seam.take.timing = null');
    // onEvent: a consumed catch never reaches the board (no catch sound), the rules go on
    await ev(`__seam.snd.catchHold = 0; __seam.take.onEvent = (e) => e.type === 'catch'; __bot.on = true`);
    await wait('__DP.attempt.moveIdx >= 1 || __DP.attempt.done', { timeout: 30000 });
    eq('onEvent consumes the catch', await ev('[__seam.snd.catchHold, __DP.attempt.moveIdx >= 1]'), [0, true]);
    await ev('__seam.take.onEvent = null');
    // onFall: the director stages the fall (no board fall), then ends the go itself
    await ev(`__seam.take.onFall = (e, fx) => { __seam.fallState = [fx.mode, __DP.climber.mode]; fx.after(0.5, () => fx.endAttempt()); return true; }; __bot.miss = true`);
    await wait('__DP.mode === "fallen"', { timeout: 30000 });
    await ev('__bot.miss = false');
    eq('onFall takes the fall', await ev('[__DP.climber.mode, __seam.fallState.join()]'), ['climb', 'climb,climb']);
    await wait('__DP.session.attemptNo === 2 && __DP.mode === "climb"', { timeout: 20000 });
    await ev('__seam.take.onFall = null');
    // onTop: no toast, no drop, no celebration; the director ends the go
    await ev(`__seam.watch.drop = false; __seam.take.onTop = (e, fx) => { fx.after(0.6, () => { __seam.topState = [fx.mode, __DP.climber.mode, document.getElementById('toast').hidden]; fx.endAttempt(); }); return true; }`);
    await wait('__DP.session.log.length >= 2 || __DP.mode === "over"', { timeout: 120000 });
    eq('onTop takes the top', await ev('[__DP.session.log.length, (__seam.topState || []).join(), __seam.watch.drop]'), [2, 'topped,climb,true', false]);
    await ev('__seam.take.onTop = null');
    // over: the director's result flow instead of the board's screen
    await wait('__DP.mode === "intro"', { timeout: 20000 });
    await ev('__bot.stop(); __bot.fire()');
    await wait('__DP.mode === "climb" && !__DP.busy', { timeout: 20000 });
    await ev('__seam.take.over = () => true; __DP.session.attemptNo = 3; __bot.miss = true; __bot.on = true');
    await wait('__DP.mode === "over"', { timeout: 60000 });
    eq('over takes the result', await ev('[__seam.calls.over, __seam.calls.onFall >= 2, document.getElementById("over").hidden, document.getElementById("hud").hidden, document.getElementById("controls").hidden]'), [1, true, true, true, true]);

    // --- back to the board: everything as it was, and no hook fires any more
    await ev('__bot.stop(); __bot.miss = false; __seam.take.over = null; __DP.setVenue(__seam.board)');
    eq('the board again', await ev(SEAM_STATE), { ...BOARD_STATE, climber: 'hidden', attempt: false, mode: 'over' });
    eq('leave', await ev('__seam.calls.leave'), 2);
    const c2 = await ev('JSON.stringify(__seam.calls)');
    await ev('__DP.start(0)');
    await wait('__DP.mode === "intro"');
    await ev('__bot.fire()');
    await wait('__DP.mode === "climb" && !__DP.busy', { timeout: 20000 });
    await ev('__bot.on = true');
    if (GPU) { await frames(40); await shot('seam_03_board_again'); }
    await wait('__DP.session.log.length >= 1', { timeout: 120000 });
    eq('no hook fires on the board', await ev('JSON.stringify(__seam.calls)'), c2);
    eq('a board send after the round trip', await ev('[__DP.venue.id, __DP.climber.root.parent === __DP.world.wall, __DP.world.view.scene === __DP.world.scene]'), ['board', true, true]);
    report.seam.result = errors.length ? 'failed' : 'ok';
  } else if (RUN === 'visual') {
    await frames(3);
    await shot('01_title');
    await page.click('#sg6');
    await page.click('#btnStart');
    await frames(50);
    await shot('02_intro');
    await ev('__bot.fire()');
    await wait('__DP.mode === "climb" && !__DP.busy');
    await frames(30);
    await shot('03_ready');
    await ev('__bot.schedule(__DP.simT)');
    await wait('__DP.attempt.state === "flight" && (__DP.simT - __DP.attempt.flight.t0) / __DP.attempt.flight.T > 0.6');
    await freeze(true); await shot('04_flight'); await freeze(false);
    await wait('__DP.attempt.state === "flight" && (__DP.simT - __DP.attempt.flight.t0) / __DP.attempt.flight.T > 0.985');
    await freeze(true); await shot('04b_deadpoint'); await freeze(false);
    await ev('__bot.sigma = 0.004; __bot.on = true; __bot.rest = false');
    await wait('__DP.attempt.moveIdx >= 1');
    await frames(8);
    await freeze(true); await shot('05_catch'); await freeze(false);
    await ev('__bot.stop()');
    await wait('__DP.attempt.state === "hang" || __DP.attempt.done');
    if (await ev('__DP.attempt.state === "hang" && __DP.attempt.canRest')) {
      await ev('__DP.attempt.energy = 48; __bot.mash(95)');
      await wait('__DP.attempt.state === "rest"');
      await frames(20);
      await freeze(true); await shot('06_rest'); await freeze(false);
      await wait('!__bot.busy');
    }
    await ev(JUMP_TO_LAST);
    await frames(40);
    await shot('07_last_move');
    await ev('__bot.on = true');
    await wait('__DP.mode === "topped"');
    await frames(30);
    await freeze(true); await shot('08_top'); await freeze(false);
    await frames(110);
    await shot('09_drop_cheer');
    await wait('__DP.mode === "intro" || __DP.mode === "climb"');
    await frames(40);
    await shot('10_next_intro');
    if (process.env.QUICK) { report.visual = 'quick-ok'; }
    else {
      await ev('__bot.fire()');
      await wait('__DP.mode === "climb" && !__DP.busy');
      await ev('__DP.session.attemptNo = 3; __bot.miss = true; __bot.on = true');
      await wait('__DP.mode === "fallen"');
      await frames(14);
      await freeze(true); await shot('11_fall'); await freeze(false);
      await frames(40);
      await shot('12_landed');
      await wait('__DP.mode === "over"');
      await frames(30);
      await shot('13_over');
      report.visual = 'ok';
    }
  }
  if (RUN === 'outdoor') {
    // Wave-2 gate (TECH §5): hub -> CRAG -> topo -> rack -> the route with a bot (every clip, one
    // forced rope fall held and resumed, the anchor), the result card, the save, and back to the board.
    const ok = (name, cond, info = '') => { if (!cond) errors.push(`outdoor, ${name} ${info}`); };
    const ROUTE = process.env.ROUTE || 'prima-luce';
    await ev('__bot.stop()');
    ok('hub is up on BOARD', await ev('__DP.OD && __DP.OD.hub.visible && __DP.OD.hub.tab === "board" && !document.getElementById("title").hidden'));
    await page.click('.hub-tab--crag');
    await wait('__DP.venue.id === "crag"', { timeout: 30000 });
    ok('CRAG tab: topo over the vista', await ev('__DP.OD.hub.screen === "crag" && __DP.mode === "title" && document.getElementById("title").hidden && __DP.climber.mode === "hidden"'));
    await frames(5);
    await page.click(`[data-act="route"][data-id="${ROUTE}"]`);
    ok('rack opens', await ev('__DP.OD.hub.screen === "rack"'));
    await page.click('.hub-rack [data-act="climb"]');
    await wait('__DP.mode === "intro"', { timeout: 30000 });
    ok('a route session on the crag', await ev(`__DP.session.kind === "route" && __DP.session.route.id === "${ROUTE}" && __DP.venue.id === "crag" && !__DP.OD.hub.visible`));
    report.card = await ev('document.getElementById("card").innerText.replace(/\\s+/g, " ")');
    await ev('__bot.fire()');
    await wait('__DP.mode === "climb" && !__DP.busy', { timeout: 30000 });
    ok('geared up', await ev('__DP.climber.mode === "climb" && __DP.climber.root.parent === __DP.venue.wall'));
    await ev(`(() => {
      const B = window.__rb = { pend: null, fell: false, seen: {}, maxClips: 0 };
      const main = document.getElementById('btnMain'), clip = document.querySelector('.rhud-clip');
      const fire = (el) => el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true }));
      (function step() {
        requestAnimationFrame(step);
        const D = __DP, A = D.attempt; if (!A || !A.clipped || D.paused) return;
        B.seen[A.state + '/' + D.climber.mode] = 1;
        B.maxClips = Math.max(B.maxClips, A.clipped.filter(Boolean).length);
        if (D.mode !== 'climb' || D.busy) return;
        if (B.pend) { if (D.simT >= B.pend.at - 1 / 120) { fire(B.pend.el); B.pend = null; } return; }
        if (A.done) return;
        const lat = D.session.latency;
        if (A.state === 'hung') { B.pend = { at: A.rope.t0 + A.rope.T + 0.5, el: main }; return; }
        if (A.state === 'clip') { if (!A.clip.auto) B.pend = { at: A.clip.dp + lat, el: main }; return; }
        if (A.state === 'flight') {
          if (A.flight.mv.auto) return;
          const miss = !B.fell && A.lastClip >= 1;   // once, above the second bolt: the rope holds it
          if (miss) B.fell = true;
          B.pend = { at: A.flight.dp + lat + (miss ? 0.6 : 0), el: main }; return;
        }
        if (A.state === 'feet') { B.pend = { at: A.feet.dp + lat, el: main }; return; }
        if (A.state === 'match') { B.pend = { at: A.match.dp + lat, el: main }; return; }
        if (A.cruising) return;
        if (A.state === 'ready' || A.state === 'hang' || A.state === 'rest') B.pend = { at: D.simT + 0.3, el: A.clippable() ? clip : main };
      })();
    })()`);
    await wait('__DP.OD.hub.screen === "result"', { timeout: 420000 });
    const R = await ev(`(() => { const D = __DP, r = D.session.result, rec = D.OD.save.routes["${ROUTE}"]; return { result: r, rec, seen: Object.keys(__rb.seen), maxClips: __rb.maxClips, bolts: D.session.route.bolts.length, mode: D.mode, climber: D.climber.mode, stamp: (document.querySelector('.hub-bigstamp') || {}).innerText || '', news: document.querySelectorAll('.hub-news li').length }; })()`);
    report.outdoor = { style: R.result.style, goes: R.result.goes, falls: R.result.falls, clips: R.maxClips + '/' + R.bolts, score: R.result.score, stamp: R.stamp.trim(), news: R.news, rec: R.rec };
    ok('the rope held a fall', R.result.falls >= 1 && R.seen.includes('hung/hang'), JSON.stringify(R.seen));
    ok('she got back on and clipped every bolt', R.maxClips === R.bolts, `${R.maxClips}/${R.bolts}`);
    ok('topped', R.result.topped === true && R.result.style !== 'none', R.result.style);
    ok('save updated', !!R.rec && R.rec.tops >= 1 && R.rec.goes === R.result.goes, JSON.stringify(R.rec));
    ok('result card', R.mode === 'over' && R.climber === 'hidden' && R.stamp.length > 0 && R.news > 0);
    ok('save survives a reload', await ev(`(() => { try { return JSON.parse(localStorage.getItem('deadpoint:save')).routes["${ROUTE}"].tops >= 1; } catch (e) { return false; } })()`));
    await page.click('.hub-result [data-act="topo"]');
    ok('back on the topo', await ev('__DP.OD.hub.screen === "crag" && __DP.venue.id === "crag"'));
    await page.click('.hub-tab--board');
    await wait('__DP.venue.id === "board"', { timeout: 30000 });
    ok('BOARD tab: the title and the demo climber', await ev('__DP.mode === "title" && !document.getElementById("title").hidden && __DP.climber.mode === "climb" && !!__DP.attempt'));
    // a board session still starts and plays after a visit to the rock
    await page.click('#btnStart');
    await wait('__DP.mode === "intro"', { timeout: 20000 });
    ok('board session after the crag', await ev('__DP.venue.id === "board" && !__DP.session.kind && !__DP.OD.hub.visible'));
    await ev('__bot.fire()');
    await wait('__DP.mode === "climb" && !__DP.busy', { timeout: 20000 });
    await ev('__bot.on = true; __bot.sigma = 0.01');
    await wait('__DP.session.log.length >= 1 || __DP.mode === "over"', { timeout: 120000 });
    ok('a board problem topped after the crag', await ev('__DP.session.log.length >= 1'));
  }
} catch (e) {
  if (String(e && e.message).startsWith('SHOTS_DONE')) report.visual = 'partial-ok';
  else report.exception = String(e && e.message || e).split('\n')[0];
} finally {
  report.errors = errors.slice(0, 20);
  await browser.close();
  server.close();
}
console.log(JSON.stringify(report, null, 1));
if (report.exception || report.errors.length) process.exitCode = 1;

// Browser check of the board's tap extras on the built page: the capped SHAKE, the feet-cut prompt
// and the trick bubbles (heel hook, toe hook, knee bar, drop knee). Asserts the rules through the
// test hooks and writes screenshots to test/shots/tricks-*.png (GPU=1 for a real render).
//   npm run build && GPU=1 node test/tricks_check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, launch, serveFile, VIEWS, watchErrors } from './lib/browser.mjs';

const OUT = path.join(ROOT, 'test', 'shots');
fs.mkdirSync(OUT, { recursive: true });
const GPU = !!process.env.GPU && process.env.GPU !== '0';
const server = await serveFile(path.join(ROOT, 'dist', 'index.html'));
const browser = await launch({ gpu: GPU });
const errors = [], bad = [];
const ok = (name, cond, got) => { if (!cond) bad.push(`${name}: ${JSON.stringify(got)}`); console.log(cond ? 'ok  ' : 'FAIL', name, got ?? ''); };
try {
  const ctx = await browser.newContext({ ...VIEWS.mobile, deviceScaleFactor: 1 });
  await ctx.addInitScript(`window.__DP_TEST = true; window.__DP_Q = { tier: 'mid', noRender: ${!GPU}, dpr: 1 };`);
  const page = await ctx.newPage();
  watchErrors(page, errors);
  await page.goto(server.url + '?lang=en', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__DP && window.__DP.simT > 0.5, null, { timeout: 120000 });
  const ev = (s) => page.evaluate(s);
  const shot = (n) => page.screenshot({ path: path.join(OUT, `tricks-${n}.png`) });
  const tap = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true }))`);
  const wait = (ms) => page.waitForTimeout(ms);

  await ev('__DP.tutorialLeft = 0; __DP.start(6); __DP.skip()'); // 7a at 45 deg: feet can cut
  await page.waitForFunction(() => __DP.mode === 'climb' && __DP.attempt && __DP.attempt.state === 'ready' && !__DP.busy);
  ok('big button says GO before the first move', (await ev("document.getElementById('mainLabel').textContent")) === 'GO');

  // first move, caught on the deadpoint
  await tap('#btnMain');
  await wait(120);
  ok('big button says CATCH in flight', (await ev("document.getElementById('mainLabel').textContent")) === 'CATCH');
  await page.waitForFunction(() => { const A = __DP.attempt, f = A.flight; if (f && __DP.simT >= f.dp + __DP.session.latency) { A.press(__DP.simT); return true; } return !f; });
  await page.waitForFunction(() => ['hang', 'feet'].includes(__DP.attempt.state));
  await ev("(() => { const A = __DP.attempt; if (A.state === 'feet') { A.feet = null; A.state = 'hang'; } for (const k in A.bubbles) delete A.bubbles[k]; A.energy = 60; })()");

  // --- SHAKE: 4 per jug, then the button goes dark until the next catch
  await ev("(() => { const A = __DP.attempt; __DP.session.boardById[A.L].type = 'jug'; A.shakesLeft = __DP.TUNE.shakeMax; })()");
  await wait(150);
  ok('rest button lit with the count', (await ev("document.querySelector('#btnRest span').textContent")) === 'SHAKE ×4');
  const e0 = await ev('__DP.attempt.energy');
  for (let i = 0; i < 6; i++) { await tap('#btnRest'); await wait(90); }
  const after = await ev('({ e: __DP.attempt.energy, left: __DP.attempt.shakesLeft, can: __DP.attempt.canRest })');
  ok('six taps give only four shakes', after.left === 0 && after.can === false, after);
  ok('four shakes are worth about 4 x jugShake', after.e - e0 > 24 && after.e - e0 < 33, +(after.e - e0).toFixed(1));
  await wait(700);
  ok('rest button dark again', (await ev("document.getElementById('btnRest').classList.contains('lit')")) === false);
  await shot('1-shake-spent');

  // --- trick bubbles: tap -> the foot locks in, the hang drains less, the next move is cheaper
  for (const kind of ['heel', 'toe', 'knee', 'drop']) {
    await ev(`(() => { const A = __DP.attempt; A.trick = null; A.state = 'hang'; A.energy = 70; A.spawnBubble('trick', 6, { trick: '${kind}', side: 'R' }); })()`);
    await page.waitForSelector('.bubble.trick');
    if (kind === 'heel') await shot('2-bubble');
    const rate0 = await ev('__DP.attempt.energyRate()');
    const cost0 = await ev('__DP.attempt.moveCost(__DP.attempt.nextMove(), "good")');
    await tap('.bubble.trick');
    const st = await ev('({ t: __DP.attempt.trick, rate: __DP.attempt.energyRate(), cost: __DP.attempt.moveCost(__DP.attempt.nextMove(), "good"), n: __DP.attempt.stats.trick })');
    ok(`${kind}: tapped bubble locks the trick`, st.t && st.t.kind === kind, st.t);
    ok(`${kind}: hang drains less and the move costs less`, st.rate > rate0 * 0.75 && st.cost < cost0 * 0.85, { rate: [rate0, st.rate], cost: [cost0, st.cost] });
    if (kind === 'heel') for (let i = 0; i < 5; i++) { await wait(110); await shot(`seq-${i}`); } // the move in motion
    await wait(900);
    await shot(`3-${kind}`);
  }
  ok('a trick bubble only counts while hanging', await ev("(() => { const A = __DP.attempt; A.trick = null; A.spawnBubble('trick', 6, { trick: 'heel', side: 'L' }); A.state = 'match'; A.match = { t0: __DP.simT, dp: __DP.simT + 9, w: { ok: 1 } }; const r = A.tapBubble('trick', __DP.simT); A.state = 'hang'; A.match = null; delete A.bubbles.trick; return r === false; })()"));

  // --- feet cut: the prompt and the button say what to do
  await ev("(() => { const A = __DP.attempt, t = __DP.simT; A.trick = null; A.energy = 80; A.state = 'feet'; A.feet = { t0: t, dp: t + 1.4, w: A.windows('edge', 1.1) }; A.emit('feetCut', { T: 1.4 }); })()");
  await wait(450);
  ok('big button says FEET! with feet off', (await ev("document.getElementById('mainLabel').textContent")) === 'FEET!');
  ok('hint line explains the tap', /big button/.test(await ev("document.getElementById('hintText').textContent")));
  await shot('4-feet-out');
  await page.waitForFunction(() => { const A = __DP.attempt; return !A.feet || Math.abs(__DP.simT - (A.feet.dp + __DP.session.latency)) < 0.03; });
  await shot('5-feet-tap');
  await tap('#btnMain');
  await wait(120);
  const fs2 = await ev('({ s: __DP.attempt.state, miss: __DP.attempt.stats.feetMiss })');
  ok('tapping in the window puts the feet back', fs2.s === 'hang' && fs2.miss === 0, fs2);
} finally {
  await browser.close(); server.close();
}
if (errors.length) { console.log('page errors:', errors); bad.push('page errors'); }
console.log(bad.length ? `\n${bad.length} FAILED` : '\nall good');
process.exit(bad.length ? 1 : 0);

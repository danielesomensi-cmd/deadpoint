// Screenshots and checks of the rope module through the dev harness (dev/rope.html), real GPU.
//   GPU=1 node test/rope_shots.mjs [set] [--only=<substr>] [--route=miele] [--scale=2]
// sets: round (the review list, default), quick (four shots), matrix (the fall matrix only, no pictures).
// Output: test/shots/rope/<name>.png + _sheet.png; every fall is checked (never near the ground, rope
// length within 2 %, settled in time, no NaN) and the board look of a gear-less RopeClimber is compared.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, launch, startVite, VIEWS, watchErrors } from './lib/browser.mjs';

const args = process.argv.slice(2), opt = (k, d) => { const a = args.find((s) => s.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const set = args.find((a) => !a.startsWith('--')) || 'round';
const only = opt('only', ''), scale = +opt('scale', 2), routeId = opt('route', 'miele');
const OUT = path.join(ROOT, 'test', 'shots', 'rope');
fs.mkdirSync(OUT, { recursive: true });
const G = 'allround,workhorse,8';

// [name, viewport, route, state, opts, [seconds to run before each picture...]] (several times = name_1, name_2, ...)
const SHOTS = [
  ['gear_back', 'mobile', routeId, 'climb', { stance: 12, gear: G, cam: 'back' }, [0.3]],
  ['gear_side', 'mobile', routeId, 'climb', { stance: 12, gear: 'talons,feather,10,kneepad', cam: 'gear', yaw: 62 }, [0.3]],
  ['gear_game', 'mobile', routeId, 'climb', { stance: 16, gear: 'flats,workhorse,8,brush', cam: 'game' }, [0.3]],
  ['gear_none', 'mobile', routeId, 'climb', { stance: 12, gear: '0', cam: 'close' }, [0.3]],
  ['rope_draws', 'mobile', routeId, 'climb', { stance: 16, gear: G, cam: 'wide', span: 11, dy: -1 }, [0.5]],
  ['rope_draws_d', 'desktop', routeId, 'climb', { stance: 16, gear: G, cam: 'game', dist: 7 }, [0.5]],
  ['clip', 'mobile', routeId, 'clip', { stance: 15, clipped: 3, gear: G, cam: 'close', runClip: true, T: 0.9 }, [0.12, 0.2, 0.26, 0.2, 0.11, 0.25]],
  ['clip_hung', 'mobile', routeId, 'clip', { stance: 15, clipped: 3, hung: 1, gear: G, cam: 'close', p: 0.62 }, [0.2]],
  ['clip_game', 'mobile', routeId, 'clip', { stance: 15, clipped: 3, gear: G, cam: 'game', p: 0.86 }, [0.2]],
  ['fall_short', 'mobile', routeId, 'fall', { stance: 17, clipped: 4, gear: G, cam: 'side', span: 5.5 }, [0.25, 0.3, 0.3, 0.8, 2.2]],
  ['fall_whip', 'mobile', routeId, 'fall', { stance: 22, clipped: 4, gear: G, cam: 'side', span: 10.5 }, [0.5, 0.5, 0.35, 0.4, 0.9, 2.2]],
  ['fall_clipping', 'mobile', routeId, 'fall', { stance: 23, clipped: 4, clipping: true, gear: G, cam: 'side', span: 9 }, [0.1, 0.6, 0.5, 0.6, 2.6]],
  ['fall_steep', 'mobile', 'canne-d-organo', 'fall', { stance: 0.55, gear: 'talons,feather,10,kneepad', cam: 'side', span: 6.5 }, [0.5, 0.5, 0.8, 2.6]],
  ['hang', 'mobile', routeId, 'hang', { stance: 17, clipped: 4, gear: G, cam: 'close', len: 1.7 }, [0.6, 3.6]],
  ['hang_steep', 'mobile', 'canne-d-organo', 'hang', { stance: 0.55, gear: 'talons,feather,10,kneepad', cam: 'side', span: 5, len: 2.4 }, [0.6]],
  ['lower', 'mobile', routeId, 'lower', { gear: G, cam: 'game', len: 1.2, v: 1.3 }, [0.05, 2.5, 5]],
  ['lower_ground', 'mobile', 'prima-luce', 'lower', { gear: G, cam: 'wide', span: 6, len: 9, v: 1.4 }, [1.2, 2.2]],
  ['belayer', 'mobile', routeId, 'climb', { stance: 9, gear: G, cam: 'belayer' }, [0.5]],
  ['belayer_catch', 'mobile', routeId, 'fall', { stance: 17, clipped: 4, gear: G, cam: 'belayer' }, [0.85, 0.5]],
  ['belayer_cheer', 'mobile', routeId, 'cheer', { stance: 9, gear: G, cam: 'belayer' }, [0.95]],
  ['wide_d', 'desktop', routeId, 'fall', { stance: 22, clipped: 4, gear: 'allround,feather,8', cam: 'side', span: 10 }, [1.25]],
];
// the fall matrix: route x stance x bolts clipped below her (0 = the one at her waist, 1 = one skipped, ...) x clipping
const MATRIX = [];
for (const r of ['prima-luce', 'miele', 'risacca', 'tramontana']) for (const f of [0.35, 0.6, 0.85]) for (const skip of [0, 1]) for (const clipping of [false, true]) MATRIX.push([r, f, skip, clipping]);

const vite = await startVite(5182, 'rope');
const browser = await launch({ gpu: true, args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const errors = [], made = [];
let fail = 0;
const pages = new Map();
async function pageFor(vp, route) {
  const key = vp + ':' + route;
  if (pages.has(key)) return pages.get(key);
  const ctx = await browser.newContext({ ...VIEWS[vp], deviceScaleFactor: vp === 'mobile' ? scale : 1 });
  const page = await ctx.newPage();
  watchErrors(page, errors);
  await page.goto(`${vite.url}/dev/rope.html?lock=1&hud=0&route=${route}`);
  await page.waitForFunction(() => window.__ROPE && window.__ROPE.ready, null, { timeout: 30000 });
  pages.set(key, page);
  return page;
}
const bad = (msg) => { console.log('  FAIL ' + msg); fail++; };
try {
  if (set !== 'matrix') {
    const list = (set === 'quick' ? SHOTS.filter((s) => ['gear_back', 'clip', 'fall_whip', 'belayer'].includes(s[0])) : SHOTS).filter((s) => !only || s[0].includes(only));
    for (const [name, vp, route, state, o, times] of list) {
      const page = await pageFor(vp, route);
      await page.evaluate(([st, oo]) => window.__ROPE.set(st, oo), [state, o]);
      let i = 0, info;
      for (const t of times) {
        info = await page.evaluate((s) => window.__ROPE.run(s), t);
        const file = name + (times.length > 1 ? '_' + ++i : '');
        await page.waitForTimeout(60);
        await page.screenshot({ path: path.join(OUT, file + '.png') });
        made.push(file);
      }
      console.log(`${name.padEnd(16)} ${info.mode.padEnd(6)} h ${String(info.height).padStart(6)} minH ${String(info.minHeight).padStart(6)} ropeErr ${(info.maxRopeErr * 100).toFixed(1)}% calls ${info.calls} tris ${(info.triangles / 1000).toFixed(1)}k${info.catchT ? ' catch ' + info.catchT + ' s' : ''}${info.settleT ? ' settle ' + info.settleT + ' s' : ''}`);
      if (info.nan) bad(name + ': NaN');
    }
    // contact sheet
    if (made.length > 1) {
      const img = (n) => `<figure><img height="420" src="data:image/png;base64,${fs.readFileSync(path.join(OUT, n + '.png')).toString('base64')}"><figcaption>${n}</figcaption></figure>`;
      const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      await page.setContent(`<style>body{margin:0;background:#111;color:#ccc;font:10px monospace;display:flex;flex-wrap:wrap;gap:4px;padding:4px}figure{margin:0}</style>${made.map(img).join('')}`);
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(OUT, '_sheet.png'), fullPage: true });
      await ctx.close();
    }
  }
  if (set !== 'quick' && !only) {
    console.log('fall matrix (route, stance, bolts clipped, clipping -> the fall of the rules against the one played):');
    for (const [r, f, skip, clipping] of MATRIX) {
      const page = await pageFor('mobile', r);
      const res = await page.evaluate(async ([ff, sk, cl]) => {
        const R = window.__ROPE, rt = R.route, st = Math.round(ff * (rt.stances.length - 1));
        // bolts below her waist, minus the skipped ones
        await R.set('climb', { stance: st, gear: 'allround,workhorse,8' });
        const below = R.S.clipped.filter(Boolean).length, n = Math.max(1, below - sk);
        await R.set('fall', { stance: st, clipped: n, clipping: cl, gear: 'allround,workhorse,8', cam: 'side', span: 8 });
        const h0 = R.info().height;
        const i = await R.run(5);
        return { st, n, h0, drop: h0 - i.height, ...i };
      }, [f, skip, clipping]);
      const tag = `${r.padEnd(14)} st ${String(res.st).padStart(2)} clipped ${res.n} ${clipping ? 'clip' : '    '}`;
      const sp = res.spec || {};
      if (sp.ground) { console.log(`  ${tag} ground fall by the rules (${sp.dist.toFixed(1)} m): not a rope fall`); continue; }
      console.log(`  ${tag} over ${(sp.over ?? 0).toFixed(2).padStart(5)} rules ${(sp.dist ?? 0).toFixed(2).padStart(5)} m  played ${res.drop.toFixed(2).padStart(5)} m  minH ${res.minHeight.toFixed(2)}  catch ${res.catchT ?? '-'} settle ${res.settleT ?? '-'}  ropeErr ${(res.maxRopeErr * 100).toFixed(1)}%  ${res.mode}`);
      if (res.state === 'ground') continue; // nothing clipped: the board fall, not ours
      if (res.nan) bad(tag + ': NaN');
      if (res.minHeight < 0.4) bad(tag + ': within 0.4 m of the ground');
      // drawn rope against the rope there is: a few frames of lag while slack runs in or out, none at rest
      if (res.maxRopeErr > 0.05) bad(tag + ': drawn rope off by more than 5 % during the fall');
      if (res.ropeErr > 0.01) bad(tag + ': drawn rope off by more than 1 % at rest');
      if (!res.settled) bad(tag + ': not settled after 5 s');
      if (res.catchT && res.settleT && res.settleT - res.catchT > 2.7) bad(tag + ': settled too late');
      if (sp.dist != null && Math.abs(res.drop - sp.dist) > Math.max(0.35, 0.1 * sp.dist)) bad(tag + ': does not end where the rules say');
    }
    // the board: a RopeClimber without gear must pose exactly like a Climber
    {
      const page = await pageFor('mobile', routeId);
      const d = await page.evaluate(() => window.__ROPE.boardCheck());
      console.log(`board check: max joint difference ${d.maxDiff.toExponential(2)} m over ${d.frames} frames (climb, fall, stand), extra meshes visible ${d.visibleGear}, shoe colours equal ${d.colors}`);
      if (d.maxDiff > 1e-6 || d.visibleGear || !d.colors) bad('RopeClimber without gear differs from Climber');
    }
    // garbage: JS heap per simulated frame while climbing, hanging and lowering (expect ~0 after warm-up)
    const page = await pageFor('mobile', routeId);
    const heap = await page.evaluate(async () => {
      const R = window.__ROPE, out = {};
      for (const [k, st, o] of [['climb', 'climb', { stance: 16 }], ['hang', 'hang', { stance: 17, clipped: 4 }], ['fall', 'fall', { stance: 22, clipped: 4 }]]) {
        await R.set(st, { ...o, gear: 'allround,workhorse,8' });
        R.heap(120); if (window.gc) window.gc();
        out[k] = Math.round(R.heap(600));
      }
      return out;
    });
    console.log('heap bytes per frame (600 frames): ' + JSON.stringify(heap));
  }
} finally { await browser.close(); await vite.close(); }
const errs = [...new Set(errors)];
if (errs.length) console.log('ERRORS:\n' + errs.slice(0, 12).join('\n'));
console.log(fail || errs.length ? `FAILED (${fail} checks, ${errs.length} errors)` : 'OK');
process.exit(fail || errs.length ? 1 : 0);

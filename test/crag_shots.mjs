// Screenshots and measures of the crag venue through the dev harness (dev/crag.html), real GPU.
//   GPU=1 node test/crag_shots.mjs [set] [--scale=1|2] [--crag=lumera|sirena] [--tier=mid] [--only=<substr>] [--measure]
// sets: quick (one game shot per crag), round (the full review list), tiers (budgets of the three tiers).
// Output: test/shots/crag/<name>.png; budgets and measures are printed.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, launch, startVite, VIEWS, watchErrors } from './lib/browser.mjs';

const args = process.argv.slice(2), opt = (k, d) => { const a = args.find((s) => s.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const set = args.find((a) => !a.startsWith('--')) || 'quick';
const scale = +opt('scale', 1), only = opt('only', ''), tier = opt('tier', 'mid'), crags = opt('crag', 'lumera,sirena').split(',');
const OUT = path.join(ROOT, 'test', 'shots', 'crag');
fs.mkdirSync(OUT, { recursive: true });
const ROUTE = { lumera: opt('route', 'miele'), sirena: opt('route', 'risacca') };
const EXTREMES = ['prima-luce', 'dorico', 'canne-d-organo', 'tramontana'];

function shotList() {
  const L = [];
  for (const c of crags) {
    const r = ROUTE[c], q = `crag=${c}&route=${r}&tier=${tier}&hud=0`;
    if (set === 'routes') { for (const id of EXTREMES) if ((c === 'lumera') === (id === 'prima-luce' || id === 'dorico')) L.push([`${c}_${id}_m`, 'mobile', `crag=${c}&route=${id}&tier=${tier}&hud=0&cam=game&stance=0.7`]); continue; }
    if (set === 'quick') { L.push([`${c}_game_mid_m`, 'mobile', `${q}&cam=game&stance=0.5`]); continue; }
    if (set === 'tiers') { for (const t of ['high', 'mid', 'low']) L.push([`${c}_tier_${t}`, 'mobile', `crag=${c}&route=${r}&tier=${t}&hud=0&cam=game&stance=0.5`, true]); continue; }
    L.push([`${c}_vista_m`, 'mobile', `${q}&cam=vista&climber=0`], [`${c}_vista_d`, 'desktop', `${q}&cam=vista&climber=0`]);
    for (const k of [0, 0.5, 1]) L.push([`${c}_fly${k * 100}_m`, 'mobile', `${q}&cam=fly&k=${k}&climber=0`]);
    L.push([`${c}_fly50_d`, 'desktop', `${q}&cam=fly&k=0.5&climber=0`]);
    for (const [n, s] of [['low', 0.12], ['mid', 0.5], ['high', 0.9]]) L.push([`${c}_game_${n}_m`, 'mobile', `${q}&cam=game&stance=${s}`]);
    L.push([`${c}_game_mid_d`, 'desktop', `${q}&cam=game&stance=0.5`], [`${c}_game_high_d`, 'desktop', `${q}&cam=game&stance=0.9`]);
    L.push([`${c}_close_m`, 'mobile', `${q}&cam=close&stance=0.4&beta=1`], [`${c}_close_d`, 'desktop', `${q}&cam=close&stance=0.4&beta=1`]);
    L.push([`${c}_anchor_m`, 'mobile', `${q}&cam=anchor&stance=1`], [`${c}_anchor_d`, 'desktop', `${q}&cam=anchor&stance=1`]);
  }
  return L.filter((s) => !only || s[0].includes(only));
}

const vite = await startVite(5181, 'crag');
const browser = await launch({ gpu: true });
const errors = [];
let fail = 0;
try {
  for (const [name, vp, query, measure] of shotList()) {
    const ctx = await browser.newContext({ ...VIEWS[vp], deviceScaleFactor: scale });
    const page = await ctx.newPage();
    const errs = watchErrors(page, []);
    await page.goto(`${vite.url}/dev/crag.html?${query}`);
    try { await page.waitForFunction(() => window.__CRAG && window.__CRAG.ready, null, { timeout: 30000 }); }
    catch (e) { console.log(`FAIL ${name}: not ready`, errs.slice(0, 4)); fail++; await ctx.close(); continue; }
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(OUT, name + '.png') });
    const i = await page.evaluate(() => window.__CRAG.info);
    let extra = '';
    if (measure || args.includes('--measure')) {
      const m = await page.evaluate(async () => { const C = window.__CRAG, ch = C.measureChalk(), r = ch.map((c) => c.ratio).sort((a, b) => a - b); return { flat: C.measureFlat(), minRatio: r[0], med: r[r.length >> 1], worst: ch.slice().sort((a, b) => a.ratio - b.ratio).slice(0, 3), n: ch.length, fps: await C.measureFps(), ex: await C.exercise() }; });
      extra = ` | flat ${(m.flat * 100).toFixed(2)} cm | chalk/rock min ${m.minRatio} median ${m.med} over ${m.n} (worst ${m.worst.map((w) => w.look + ':' + w.ratio + ' ' + w.chalk + '/' + w.rock).join(', ')}) | ${m.fps.toFixed(0)} fps\n   api: ${JSON.stringify(m.ex)}`;
    }
    console.log(`${name.padEnd(22)} calls ${String(i.calls).padStart(3)} tris ${(i.triangles / 1000).toFixed(1).padStart(6)}k | build ${i.buildMs.toFixed(0)} ms (crag ${i.times.crag.toFixed(0)}, face ${i.times.face.toFixed(0)}) | tex ${i.textures}${extra}`);
    if (errs.length) { errors.push(...errs.map((e) => name + ': ' + e)); }
    await ctx.close();
  }
  // contact sheets: one picture per crag with every shot of the set (cheap to review)
  if (set === 'round' || args.includes('--sheet')) for (const c of crags) {
    const names = shotList().map((s) => s[0]).filter((n) => n.startsWith(c + '_')), mob = names.filter((n) => n.endsWith('_m')), desk = names.filter((n) => !n.endsWith('_m'));
    const img = (n, h) => `<figure><img height="${h}" src="data:image/png;base64,${fs.readFileSync(path.join(OUT, n + '.png')).toString('base64')}"><figcaption>${n}</figcaption></figure>`;
    const html = `<style>body{margin:0;background:#111;color:#ccc;font:10px monospace}div{display:flex;gap:4px;padding:4px}figure{margin:0}figcaption{padding:1px 0}</style><div>${mob.map((n) => img(n, 400)).join('')}</div><div>${desk.map((n) => img(n, 240)).join('')}</div>`;
    const ctx = await browser.newContext({ viewport: { width: Math.max(mob.length * 189 + 8, desk.length * 388 + 8, 400), height: (mob.length ? 422 : 0) + (desk.length ? 262 : 0) + 4 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage(); await page.setContent(html); await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(OUT, `_sheet_${c}.png`) }); await ctx.close();
  }
} finally { await browser.close(); await vite.close(); }
if (errors.length) { console.log('ERRORS:\n' + [...new Set(errors)].slice(0, 12).join('\n')); }
process.exit(fail || errors.length ? 1 : 0);

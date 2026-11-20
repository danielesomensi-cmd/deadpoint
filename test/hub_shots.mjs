// Screenshots + layout audit of the hub (dock, topo, rack, result) and the route HUD through the dev
// harness (dev/hub.html: the real src/hub.js, src/meta.js, src/gear.js over a painted vista).
//   GPU=1 node test/hub_shots.mjs [set] [--scale=1|2] [--view=mobile,desktop] [--lang=en,it] [--fx=new,mid,all]
//                                 [--bg=sky,cliff] [--only=<substr>] [--sheet[=cols]] [--no-shots]
// sets: quick  one of each screen (mid career, bright sky)                      -> a look while iterating
//       full   every screen x fixture x vista (default)                         -> the review matrix
//       edge   notch + home indicator (?safe=1), ?embed=1, a short phone (360x640), reduced motion
// Every state is audited in the page (window.__HUB.audit(): touch targets >= 44 px, nothing outside the
// safe viewport or covered, no clipped / ellipsized text, no placeholder text); a failed audit or a
// console error fails the run. Output: test/shots/hub/<view>_<lang>_<fixture>_<vista>_<state>.png and,
// with --sheet, contact sheets test/shots/hub/_sheet_<view>_<lang>_<n>.png (cheap to look through).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, launch, startVite, VIEWS, watchErrors } from './lib/browser.mjs';

const args = process.argv.slice(2), opt = (k, d) => { const a = args.find((s) => s === '--' + k || s.startsWith('--' + k + '=')); return a ? (a.includes('=') ? a.split('=')[1] : true) : d; };
const list = (k, d) => String(opt(k, d)).split(',').filter(Boolean);
const set = args.find((a) => !a.startsWith('--')) || 'full';
const scale = +opt('scale', 1), only = opt('only', ''), sheet = opt('sheet', false), noShots = !!opt('no-shots', false);
const views = list('view', 'mobile,desktop'), langs = list('lang', 'en,it'), fxs = list('fx', 'new,mid,all'), bgs = list('bg', 'sky,cliff');
const OUT = path.join(ROOT, 'test', 'shots', 'hub');
fs.mkdirSync(OUT, { recursive: true });
const PORT = 5183;
const SMALL = { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

// ---------- the states: [name, go() options, taps (selectors clicked in order inside the hub)] ----------
const G = (id, slot) => `.hub-rack [data-act="gear"][data-id="${id}"]${slot ? `[data-slot="${slot}"]` : ''}`;
const DRAW = (d) => `.hub-rack [data-act="draws"][data-d="${d}"]`;
const times = (sel, n) => Array.from({ length: n }, () => sel);
const INS = (what) => `.hub-rack [data-act="inspect"][data-what="${what}"]`;
const HUDS = ['ready', 'reach', 'clipping', 'runout', 'ground', 'hung', 'rest', 'top'];
function statesFor(fx) {
  const S = [
    ['board', { screen: 'board' }],
    ['topo_lumera', { screen: 'crag', crag: 'lumera' }],
    ['topo_sirena', { screen: 'crag', crag: 'sirena' }],                 // locked (with its condition) on a new save
  ];
  if (fx === 'new') {
    S.push(['rack_prima', { screen: 'rack', route: 'prima-luce' }],
      ['rack_prima_locked', { screen: 'rack', route: 'prima-luce' }, [G('feather')]],          // how a locked item is earned
      ['rack_prima_fewdraws', { screen: 'rack', route: 'prima-luce' }, times(DRAW(-1), 6)],
      ['result_ground', { screen: 'result', result: 'ground' }],
      ['result_onsight', { screen: 'result', result: 'onsight' }]);
  } else if (fx === 'mid') {
    S.push(['rack_dorico', { screen: 'rack', route: 'dorico' }],
      ['rack_dorico_rec', { screen: 'rack', route: 'dorico' }, ['.hub-rack [data-act="recommend"]']],
      ['rack_risacca_nopad', { screen: 'rack', route: 'risacca' }, [G('brush')]],             // kneebar warning, rests 1 short
      ['rack_miele_warm', { screen: 'rack', route: 'miele' }, [INS('warm')]],
      ['rack_miele_power', { screen: 'rack', route: 'miele' }, [INS('power')]],
      ['result_redpoint', { screen: 'result', result: 'redpoint' }],
      ['result_worked', { screen: 'result', result: 'worked' }],
      ['result_none', { screen: 'result', result: 'none' }]);
  } else {
    S.push(['rack_tramontana', { screen: 'rack', route: 'tramontana' }],
      ['rack_tramontana_rope', { screen: 'rack', route: 'tramontana' }, [G('workhorse')]],    // the rope gate: CLIMB is blocked
      ['rack_tramontana_worst', { screen: 'rack', route: 'tramontana' }, [G('workhorse'), ...times(DRAW(-1), 6), G('none', 'extra'), '.hub-rack [data-act="climb"]']],
      ['rack_canne', { screen: 'rack', route: 'canne-d-organo' }, [...times(DRAW(1), 4), INS('draws')]],
      ['result_none2', { screen: 'result', result: 'none2' }],
      ['result_onsight', { screen: 'result', result: 'onsight' }]);
  }
  return S;
}
function shotList() {
  const L = []; // [name, viewKey, lang, query extras, go options, taps]
  for (const v of views) for (const lang of langs) {
    const add = (name, o, taps, q = '') => L.push([`${v[0]}_${lang}_${name}`, v, lang, q, o, taps || []]);
    if (set === 'quick') {
      add('mid_gym_board', { fx: 'mid', screen: 'board', bg: null, reset: true });
      add('mid_sky_topo_lumera', { fx: 'mid', screen: 'crag', crag: 'lumera', bg: 'sky', reset: true });
      add('mid_sky_rack_dorico', { fx: 'mid', screen: 'rack', route: 'dorico', bg: 'sky', reset: true });
      add('mid_sky_result_worked', { fx: 'mid', screen: 'result', result: 'worked', bg: 'sky', reset: true });
      add('mid_sky_hud_reach', { fx: 'mid', screen: 'hud', hud: 'reach', route: 'miele', bg: 'sky' });
      add('mid_cliff_hud_runout', { fx: 'mid', screen: 'hud', hud: 'runout', route: 'miele', bg: 'cliff' });
      continue;
    }
    if (set === 'edge') {
      const some = [['board', { fx: 'all', screen: 'board' }], ['topo', { fx: 'mid', screen: 'crag', crag: 'lumera' }], ['rack', { fx: 'all', screen: 'rack', route: 'tramontana' }],
        ['result', { fx: 'all', screen: 'result', result: 'none2' }], ['hud_hung', { fx: 'mid', screen: 'hud', hud: 'hung', route: 'tramontana' }], ['hud_reach', { fx: 'mid', screen: 'hud', hud: 'reach', route: 'miele' }]];
      if (v !== 'mobile') continue;
      for (const [n, o] of some) {
        add('safe_' + n, { ...o, bg: 'sky', reset: true, safe: true });
        add('embed_' + n, { ...o, bg: 'cliff', reset: true, safe: true }, [], 'embed=1');   // the host owns the safe areas: the fake notch must change nothing
        add('small_' + n, { ...o, bg: 'sky', reset: true, safe: false }, [], 'small=1');
        add('calm_' + n, { ...o, bg: 'cliff', reset: true, safe: false }, [], 'calm=1');
      }
      continue;
    }
    for (const fx of fxs) {
      for (const [name, o, taps] of statesFor(fx)) {
        if (o.screen === 'board') { add(`${fx}_gym_${name}`, { ...o, fx, bg: null, reset: true }); continue; }
        for (const bg of bgs) add(`${fx}_${bg}_${name}`, { ...o, fx, bg, reset: true }, taps);
      }
    }
    // the route HUD does not read the save: one fixture, a short and a long route
    for (const bg of bgs) for (const h of HUDS) add(`mid_${bg}_hud_${h}`, { fx: 'mid', screen: 'hud', hud: h, route: h === 'runout' || h === 'top' ? 'tramontana' : 'miele', bg });
  }
  return L.filter((s) => !only || s[0].includes(only));
}

// ---------- contact sheets: N shots per row, labelled, at a size that is cheap to look at ----------
async function sheets(browser, names, key, cols) {
  const per = cols * (key.startsWith('m') ? 2 : 3), out = [];
  for (let i = 0, n = 0; i < names.length; i += per, n++) {
    const part = names.slice(i, i + per), html = path.join(OUT, `_sheet_${key}_${n}.html`), png = path.join(OUT, `_sheet_${key}_${n}.png`);
    const w = key.startsWith('m') ? 260 : 520;
    fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#222;display:grid;grid-template-columns:repeat(${cols},${w}px);gap:6px;padding:6px;font:11px/1.3 ui-monospace,monospace;color:#ddd">`
      + part.map((p) => `<figure style="margin:0"><img src="${p}.png" style="width:${w}px;display:block"><figcaption>${p}</figcaption></figure>`).join('') + '</body>');
    const page = await browser.newPage({ viewport: { width: cols * (w + 6) + 6, height: 600 }, deviceScaleFactor: 1 });
    await page.goto('file://' + html);
    await page.waitForFunction(() => [...document.images].every((im) => im.complete));
    await page.screenshot({ path: png, fullPage: true });
    await page.close(); fs.unlinkSync(html); out.push(path.relative(ROOT, png));
  }
  return out;
}

// ---------- strings (static, before any browser): en / it parity and the words the game never says ----------
// Both tables must have the same keys, the same shapes (string | function of the same arity | table
// with the same keys); nothing is bought in this game (TECH 0.6), so no price / shop / currency wording.
async function checkStrings() {
  const { EN, IT } = await import('../src/i18n-outdoor.js');
  const bad = [], shape = (v) => (typeof v === 'function' ? 'fn/' + v.length : v && typeof v === 'object' ? 'table' : typeof v);
  const walk = (a, b, at) => {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a) || !(k in b)) { bad.push(`${at}${k}: missing in ${k in a ? 'it' : 'en'}`); continue; }
      if (shape(a[k]) !== shape(b[k])) bad.push(`${at}${k}: ${shape(a[k])} (en) vs ${shape(b[k])} (it)`);
      else if (shape(a[k]) === 'table') walk(a[k], b[k], at + k + '.');
    }
  };
  walk(EN, IT, '');
  const SHOP = /\b(buy|bought|purchase|price|shop|store|coins?|credits?|gems?|cash|money|pay|paid|unlock for|compra\w*|acquist\w*|prezz\w*|negozi\w*|monet\w*|soldi|paga\w*|costa \d)\b|[€$£]/i;
  const text = (v, key, lang) => {
    if (typeof v === 'string') { const m = v.match(SHOP); if (m) bad.push(`${lang} ${key}: shop wording "${m[0]}" in "${v}"`); }
    else if (typeof v === 'function') { try { text(v(...Array.from({ length: Math.max(1, v.length) }, () => 2)), key, lang); } catch (e) { bad.push(`${lang} ${key}: threw with numbers (${e.message})`); } }
    else if (v && typeof v === 'object') for (const k in v) text(v[k], key + '.' + k, lang);
  };
  for (const k in EN) text(EN[k], k, 'en');
  for (const k in IT) text(IT[k], k, 'it');
  return { bad, keys: Object.keys(EN).length };
}
const strings = await checkStrings();
console.log(`strings: ${strings.keys} keys, en/it parity + wording ${strings.bad.length ? 'FAILED\n   ' + strings.bad.join('\n   ') : 'ok'}`);

const L = shotList();
const vite = await startVite(PORT, 'hub');
const browser = await launch({ gpu: true });
const errors = [], audits = [];
let done = 0, reloads = 0;
try {
  // one page per (view, lang, query): the language and ?embed are read at load, the rest is driven live
  const groups = new Map();
  for (const s of L) { const k = `${s[1]}|${s[2]}|${s[3]}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
  for (const [k, items] of groups) {
    const [v, lang, q] = k.split('|');
    const base = q === 'small=1' ? SMALL : VIEWS[v];
    const ctx = await browser.newContext({ ...base, deviceScaleFactor: scale, reducedMotion: q === 'calm=1' ? 'reduce' : 'no-preference' });
    const page = await ctx.newPage();
    const errs = watchErrors(page, []);
    await page.goto(`${vite.url}/dev/hub.html?shots=1&fx=mid&lang=${lang}${q && q.startsWith('embed') ? '&' + q : ''}`);
    try { await page.waitForFunction(() => window.__HUB, null, { timeout: 30000 }); await page.evaluate(() => window.__HUB.ready); }
    catch (e) { console.log(`FAIL ${k}: harness not ready`, errs.slice(0, 4)); errors.push(k + ': not ready'); await ctx.close(); continue; }
    const real = await page.evaluate(() => window.__HUB.state().real);
    if (!real.meta || !real.gear) errors.push(`${k}: the harness is not on the real rules (meta ${real.meta}, gear ${real.gear})`);
    // Several agents edit src/ while this runs, and Vite answers a changed module with a full reload
    // of the page: the harness then sits on its default screen. `__shot` marks the document a state
    // was set up in; if it is gone when the shot is due, the state is set up again (three tries).
    const ready = async () => { await page.waitForFunction(() => window.__HUB, null, { timeout: 30000 }); await page.evaluate(() => window.__HUB.ready); };
    for (const [name, , , , o, taps] of items) {
      let a = [], miss = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          a = []; miss = [];
          await ready();
          await page.evaluate((opts) => { window.__shot = true; return window.__HUB.go({ safe: false, ...opts }); }, o);
          for (const sel of taps) {
            // a real tap would be eaten by nothing here, but click() scrolls the rack: dispatch instead
            const ok = await page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, sel);
            if (!ok) miss.push(`nothing to tap at ${sel}`);
          }
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          // let the entrance animations end (the stamp lands at .46 s, LOWER arrives armed at .72 s)
          await page.waitForTimeout(q === 'calm=1' ? 60 : o.hud === 'hung' ? 800 : o.screen === 'result' ? 520 : 220);
          a = await page.evaluate(() => window.__HUB.audit());
          // still there after the wait (a stray timer of the harness, or a tap that started something, would show here)
          const st = await page.evaluate(() => window.__HUB.state());
          const want = o.screen === 'hud' ? 'hud' : o.screen === 'board' ? null : o.screen, got = st.scene === 'hud' ? 'hud' : st.screen;
          if (want !== got) a.push(`asked for ${want}, the hub shows ${got} (log: ${st.log.slice(0, 3).join(' | ')})`);
          if (!noShots) await page.screenshot({ path: path.join(OUT, name + '.png') });
          if (await page.evaluate(() => window.__shot === true)) break;
        } catch (e) { a = ['the page went away mid-state: ' + String(e.message).split('\n')[0]]; }
        reloads++;
      }
      a.push(...miss);
      for (const line of a) audits.push(`${name}: ${line}`);
      done++;
      if (a.length) console.log(`AUDIT ${name}\n   ` + a.join('\n   '));
    }
    if (errs.length) errors.push(...errs.map((e) => k + ': ' + e));
    await ctx.close();
    if (sheet && !noShots) {
      const made = await sheets(browser, items.map((s) => s[0]), `${v[0]}_${lang}${q ? '_' + q.split('=')[0] : ''}`, sheet === true ? (v === 'mobile' ? 6 : 3) : +sheet);
      console.log('sheets: ' + made.join(' '));
    }
  }
} finally { await browser.close(); await vite.close(); }
console.log(`${done}/${L.length} states (${set}) -> ${path.relative(ROOT, OUT)} | audit failures ${audits.length} | console errors ${errors.length}${reloads ? ` | ${reloads} states redone after a dev-server reload` : ''}`);
if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].slice(0, 12).join('\n'));
process.exit(audits.length || errors.length || strings.bad.length ? 1 : 0);

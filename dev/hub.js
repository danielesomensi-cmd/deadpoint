// DEV ONLY (never imported by src/): harness for src/hub.js — the hub screens and the route HUD over a
// painted placeholder vista (a bright sky, a bright sea, a dark cliff), driven by fixture saves.
// The api it hands to mountHub() is a fake built from the fixtures; src/meta.js (derive), src/gear.js
// (readouts, recommend) and src/route.js (generateRoute) replace their fakes as soon as they can be
// imported (`?real=0` keeps the fakes). test/hub_shots.mjs drives it through window.__HUB.
import '../src/style.css';
import { applyDom, t, LANG, fmtLocale } from '../src/i18n.js';
import { gradeLabel } from '../src/logic.js';
import { mountHub, createRouteHud } from '../src/hub.js';
import { ROUTE_TABLE, routeRow, CRAGS, DEFAULT_LOADOUT, GEAR_SLOTS, ropeNeed, DRAWS_MIN, DRAWS_MAX } from '../src/shapes.js';
import { fakeRoute } from './fake_route.js';

applyDom();
const $ = (id) => document.getElementById(id);
const P = new URLSearchParams(location.search);
const SHOTS = P.get('shots') === '1';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const DAY = '2026-11-13'; // the harness's "today" (the warm-up is per day)

// ======================================================================================
//  Fixtures: three careers. `save` is a real Save v1 (TECH §2.6); `derived` is what the fake
//  derive() answers (the real one recomputes it from the save).
// ======================================================================================
const rec = (o) => ({ goes: 0, tops: 0, best: 'none', high: 0, falls: 0, score: 0, cruxFalls: [], beta: {}, replicaSends: {}, ...o });
const FX = {
  // first launch: Prima Luce is open, the starter kit, nothing else
  new: {
    save: { v: 1, ladder: 2, fit: { boardGrades: [], boardSends: 0, meters: 0, warmDay: null, warmSends: 0 }, routes: {},
      loadout: { ...DEFAULT_LOADOUT }, seen: { ground: false }, lastVenue: 'board', lastCrag: 'lumera' },
    derived: { power: 0, endurance: 0, warm: false, gear: ['allround', 'workhorse', 'block'], routes: ['prima-luce'], crags: ['lumera'], projects: [] },
  },
  // mid-career: three Lumera tops in three styles, a project on Dorico, Sirena just opened, the long rope still to earn
  mid: {
    save: { v: 1, ladder: 2, fit: { boardGrades: [3, 4, 5, 6], boardSends: 14, meters: 52, warmDay: DAY, warmSends: 2 },
      routes: {
        'prima-luce': rec({ goes: 2, tops: 2, best: 'onsight', high: 12, score: 2140 }),
        'fico-secco': rec({ goes: 3, tops: 1, best: 'redpoint', high: 16, falls: 2, score: 2890, cruxFalls: [2], beta: { 2: 1 }, replicaSends: { 2: 1 } }),
        miele: rec({ goes: 4, tops: 1, best: 'worked', high: 20, falls: 5, score: 1720, cruxFalls: [2], beta: { 2: 2 }, replicaSends: { 2: 2 } }),
        dorico: rec({ goes: 2, high: 15, falls: 3, cruxFalls: [4] }),
        risacca: rec({ goes: 1, high: 9, falls: 2, cruxFalls: [2] }),
      },
      loadout: { shoes: 'flats', rope: 'workhorse', draws: 7, chalk: 'liquid', extra: 'stickclip' },
      seen: { ground: true }, lastVenue: 'crag', lastCrag: 'lumera' },
    derived: { power: 4, endurance: 2, warm: true,
      gear: ['allround', 'flats', 'talons', 'workhorse', 'block', 'liquid', 'fine', 'stickclip', 'kneepad', 'brush'],
      routes: ['prima-luce', 'fico-secco', 'miele', 'dorico', 'risacca'], crags: ['lumera', 'sirena'],
      projects: [{ routeId: 'fico-secco', sec: 2, pips: 1, grade: 4 }, { routeId: 'miele', sec: 2, pips: 2, grade: 5 },
        { routeId: 'dorico', sec: 4, pips: 0, grade: 7 }, { routeId: 'risacca', sec: 2, pips: 0, grade: 6 }] },
  },
  // everything unlocked: every route topped, the whole rack, the longest Projects row the game can make
  all: {
    save: { v: 1, ladder: 2, fit: { boardGrades: [3, 4, 5, 6, 7, 8, 9, 10, 11], boardSends: 163, meters: 438, warmDay: DAY, warmSends: 5 },
      routes: {
        'prima-luce': rec({ goes: 5, tops: 5, best: 'onsight', high: 12, score: 2310 }),
        'fico-secco': rec({ goes: 4, tops: 3, best: 'onsight', high: 16, falls: 1, score: 3350 }),
        miele: rec({ goes: 7, tops: 3, best: 'redpoint', high: 20, falls: 6, score: 4120, cruxFalls: [2], beta: { 2: 3 }, replicaSends: { 2: 4 } }),
        dorico: rec({ goes: 9, tops: 2, best: 'redpoint', high: 24, falls: 11, score: 5480, cruxFalls: [2, 4], beta: { 2: 3, 4: 2 }, replicaSends: { 2: 3, 4: 2 } }),
        risacca: rec({ goes: 6, tops: 2, best: 'redpoint', high: 18, falls: 7, score: 4870, cruxFalls: [2], beta: { 2: 3 }, replicaSends: { 2: 3 } }),
        'canne-d-organo': rec({ goes: 8, tops: 1, best: 'worked', high: 24, falls: 14, score: 2260, cruxFalls: [2, 4], beta: { 2: 1 }, replicaSends: { 2: 1 } }),
        tramontana: rec({ goes: 11, tops: 1, best: 'redpoint', high: 31, falls: 19, score: 7940, cruxFalls: [2, 6], beta: { 2: 3, 6: 3 }, replicaSends: { 2: 5, 6: 3 } }),
      },
      loadout: { shoes: 'talons', rope: 'feather', draws: 10, chalk: 'fine', extra: 'kneepad' },
      seen: { ground: true }, lastVenue: 'crag', lastCrag: 'sirena' },
    derived: { power: 9, endurance: 10, warm: true,
      gear: ['allround', 'flats', 'talons', 'workhorse', 'feather', 'block', 'liquid', 'fine', 'stickclip', 'kneepad', 'brush'],
      routes: ROUTE_TABLE.map((r) => r.id), crags: CRAGS.map((c) => c.id),
      projects: [{ routeId: 'prima-luce', sec: 0, pips: 0, grade: 2 }, { routeId: 'fico-secco', sec: 2, pips: 0, grade: 4 }, { routeId: 'miele', sec: 2, pips: 3, grade: 5 },
        { routeId: 'dorico', sec: 2, pips: 3, grade: 7 }, { routeId: 'dorico', sec: 4, pips: 2, grade: 7 }, { routeId: 'risacca', sec: 2, pips: 3, grade: 6 },
        { routeId: 'canne-d-organo', sec: 2, pips: 1, grade: 8 }, { routeId: 'tramontana', sec: 2, pips: 3, grade: 10 }, { routeId: 'tramontana', sec: 6, pips: 3, grade: 10 }] },
  },
};
// what show('result', ...) gets, one per style (TECH §2.4 RouteResult, §2.6 news)
const RESULTS = {
  onsight: { result: { routeId: 'prima-luce', style: 'onsight', topped: true, clean: true, highPoint: 12, goes: 1, falls: 0, groundFalls: 0, clips: 4, skipped: 0, meters: 12, score: 2140, biggestFall: 0, cruxFalls: [], firstEver: true },
    news: [{ kind: 'tick', id: 'prima-luce', style: 'onsight' }, { kind: 'route', id: 'fico-secco' }, { kind: 'gear', id: 'flats' }, { kind: 'gear', id: 'stickclip' }, { kind: 'gear', id: 'fine' }, { kind: 'project', id: 'prima-luce', sec: 0 }], canTrain: [] },
  redpoint: { result: { routeId: 'miele', style: 'redpoint', topped: true, clean: true, highPoint: 20, goes: 2, falls: 1, groundFalls: 0, clips: 6, skipped: 1, meters: 34, score: 3420, biggestFall: 2.4, cruxFalls: [2], firstEver: false },
    news: [{ kind: 'tick', id: 'miele', style: 'redpoint' }, { kind: 'route', id: 'dorico' }, { kind: 'gear', id: 'talons' }], canTrain: [] },
  worked: { result: { routeId: 'dorico', style: 'worked', topped: true, clean: false, highPoint: 24, goes: 3, falls: 4, groundFalls: 0, clips: 9, skipped: 0, meters: 61, score: 1380, biggestFall: 6.8, cruxFalls: [4], firstEver: false },
    news: [{ kind: 'crag', id: 'sirena' }, { kind: 'gear', id: 'kneepad' }, { kind: 'gear', id: 'feather' }, { kind: 'project', id: 'dorico:4' }], canTrain: [4] },
  none: { result: { routeId: 'risacca', style: 'none', topped: false, clean: false, highPoint: 11, goes: 3, falls: 5, groundFalls: 1, clips: 3, skipped: 0, meters: 29, score: 640, biggestFall: 4.2, cruxFalls: [2], firstEver: false },
    news: [], canTrain: [2] },
  // the longest card the game can make: two cruxes to train and news
  none2: { result: { routeId: 'tramontana', style: 'none', topped: false, clean: false, highPoint: 23.4, goes: 3, falls: 9, groundFalls: 0, clips: 7, skipped: 2, meters: 64, score: 1910, biggestFall: 9.5, cruxFalls: [2, 6], firstEver: false },
    news: [{ kind: 'pip', id: 'tramontana', sec: 2, pips: 2 }, { kind: 'gear', id: 'brush' }], canTrain: [2, 6] },
  // first go ever that ends on the ground before bolt 1: nothing to train, the stick clip is earned
  ground: { result: { routeId: 'prima-luce', style: 'none', topped: false, clean: false, highPoint: 2.6, goes: 3, falls: 0, groundFalls: 3, clips: 0, skipped: 0, meters: 6, score: 80, biggestFall: 0, cruxFalls: [], firstEver: true },
    news: [{ kind: 'gear', id: 'flats' }, { kind: 'gear', id: 'stickclip' }], canTrain: [] },
};

// ======================================================================================
//  The api: fakes first, the real rules when they are there
// ======================================================================================
const REAL = { meta: null, gear: null, route: null };
async function tryImport(name) {
  if (P.get('real') === '0') return null;
  const url = '/src/' + name + '.js';
  try {
    const r = await fetch(url);
    if (!r.ok || !/javascript/.test(r.headers.get('content-type') || '')) return null;
    return await import(/* @vite-ignore */ url);
  } catch (e) { console.warn('[hub harness] src/' + name + '.js not usable yet, keeping the fake: ' + e.message); return null; }
}

let fxId = FX[P.get('fx')] ? P.get('fx') : 'mid';
let save = structuredClone(FX[fxId].save);
const log = [];
const say = (...a) => { log.unshift(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); log.length = Math.min(log.length, 12); if ($('devLog')) $('devLog').textContent = log.join('\n'); };

function fakeDerive() {
  const d = FX[fxId].derived;
  return { ...d, gear: new Set(d.gear), routes: new Set(d.routes), crags: new Set(d.crags), projects: d.projects.map((p) => ({ ...p })) };
}
function derive(s) {
  if (REAL.meta && typeof REAL.meta.derive === 'function') {
    try { const d = REAL.meta.derive(s, DAY, REAL.route ? routeOf : undefined); if (d && d.routes) return d; } catch (e) { console.warn('[hub harness] meta.derive threw, using the fixture: ' + e.message); }
  }
  return fakeDerive();
}
// same ideas as gear.js readouts(), in small: enough to make every state of the rack screen show up
const ROPE = { workhorse: { len: 60, kgm: 0.066, stretch: 0.06, drag: 1 / 300 }, feather: { len: 70, kgm: 0.052, stretch: 0.10, drag: 1 / 900 } };
function fakeReadouts(lo, row, ctx) {
  const rope = ROPE[lo.rope] || ROPE.workhorse;
  const k = clamp((row.angle - 10) / 10, 0, 1), shoe = lo.shoes === 'flats' ? 0.88 + 0.20 * k : lo.shoes === 'talons' ? 1.10 - 0.22 * k : 1;
  const kg = 0.52 + 0.12 + lo.draws * 0.1 + (lo.extra === 'kneepad' ? 0.16 : lo.extra === 'brush' ? 0.03 : 0) + rope.kgm * row.length;
  const cost = (1 - 0.01 * ctx.power) * (1 + 0.005 * (lo.draws - Math.min(lo.draws, row.bolts) / 2));
  const drain = shoe * (1 - 0.012 * ctx.endurance) * (ctx.warm ? 0.96 : 1) * (1 + rope.drag * row.length / 2);
  const y0 = Math.min(2.8, row.length * 0.4), y1 = Math.max(y0, row.length - 1.6), n = Math.min(lo.draws, row.bolts);
  const yLast = row.bolts === 1 ? y0 : y0 + ((y1 - y0) * (n - 1)) / (row.bolts - 1), top = row.length - 1;
  const worst = Math.max(2 * 1.5 + 0.6 + 1.2 + rope.stretch * row.length * 0.6, Math.min(top, 2 * (top - yLast) + 0.6 + rope.stretch * top));
  const restsTotal = Math.max(row.kneebars, clamp(Math.round(row.timed / 6.5), 2, 5) - 1);
  const warnings = [];
  if (rope.len < ropeNeed(row.length)) warnings.push('ropeShort');
  if (lo.draws < row.bolts) warnings.push('fewDraws');
  if (row.kneebars > 0 && lo.extra !== 'kneepad') warnings.push('noKneepad');
  return { weightKg: Math.round(kg * 10) / 10, effortPct: Math.round(100 * (0.55 * cost + 0.45 * drain - 1)), worstFall: Math.round(worst * 10) / 10,
    restsUsable: restsTotal - (lo.extra === 'kneepad' ? 0 : row.kneebars), restsTotal, warnings,
    groundZone: lo.extra === 'stickclip' ? 0 : Math.round(y0 * 10) / 10, bareBolts: Math.max(0, row.bolts - lo.draws) };
}
const ctxOf = (routeId) => { const d = derive(save), r = save.routes[routeId]; return { power: d.power, endurance: d.endurance, warm: d.warm, beta: (r && r.beta) || {} }; };
function routeOf(routeId) {
  if (REAL.route && typeof REAL.route.generateRoute === 'function') {
    try { const r = REAL.route.generateRoute(routeId); if (r && Array.isArray(r.bolts)) return r; } catch (e) { console.warn('[hub harness] generateRoute threw, using fake_route: ' + e.message); }
  }
  return fakeRoute(routeId);
}
function gearMods(lo, routeId) {
  const row = routeRow(routeId), ctx = ctxOf(routeId);
  if (REAL.gear && typeof REAL.gear.readouts === 'function') {
    try { const r = REAL.gear.readouts(lo, row, ctx, REAL.route ? routeOf(routeId) : null); if (r && Array.isArray(r.warnings)) return r; } catch (e) { console.warn('[hub harness] gear.readouts threw, using the fake: ' + e.message); }
  }
  return fakeReadouts(lo, row, ctx);
}

// ======================================================================================
//  Placeholder vista (canvas 2D): the three lights the type has to survive
// ======================================================================================
const rnd = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let x = a; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
const lin = (g, x0, y0, x1, y1, stops) => { const gr = g.createLinearGradient(x0, y0, x1, y1); for (const [o, c] of stops) gr.addColorStop(o, c); return gr; };
function ridge(g, W, H, y, amp, color, seed, step = 14) {
  const r = rnd(seed), a = r() * 6, b = r() * 6;
  g.fillStyle = color; g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x <= W + step; x += step) g.lineTo(x, y + Math.sin(x * 0.006 + a) * amp + Math.sin(x * 0.019 + b) * amp * 0.45 + (r() - 0.5) * amp * 0.25);
  g.lineTo(W, H); g.closePath(); g.fill();
}
function rockFace(g, W, H, side, base, shade, streak, seed) {
  // a big wall leaning in from one side, with strata and water streaks
  const r = rnd(seed), x0 = side === 'right' ? W * 0.56 : W * 0.46, dir = side === 'right' ? 1 : -1;
  g.fillStyle = base; g.beginPath();
  g.moveTo(side === 'right' ? W : 0, 0); g.lineTo(x0 + dir * W * 0.06, 0);
  for (let y = 0; y <= H; y += 26) g.lineTo(x0 - dir * (Math.sin(y * 0.011 + 1) * W * 0.07 + r() * W * 0.03) + dir * (y / H) * W * 0.02, y);
  g.lineTo(side === 'right' ? W : 0, H); g.closePath(); g.fill();
  g.save(); g.clip();
  g.fillStyle = shade;
  for (let i = 0; i < 9; i++) { const y = r() * H, h = 18 + r() * 60; g.globalAlpha = 0.18 + r() * 0.22; g.fillRect(0, y, W, h); }
  g.strokeStyle = streak; g.lineWidth = 3;
  for (let i = 0; i < 16; i++) { const x = (side === 'right' ? W * 0.5 : 0) + r() * W * 0.5, y = r() * H * 0.7; g.globalAlpha = 0.16 + r() * 0.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 14, y + 60 + r() * 220); g.stroke(); }
  g.globalAlpha = 1; g.restore();
}
const PAINT = {
  // Val Lumera at noon-bright: the worst case for pale type
  sky(g, W, H) {
    const hz = H * 0.6;
    g.fillStyle = lin(g, 0, 0, 0, hz, [[0, '#62aeea'], [0.55, '#b9def7'], [1, '#fff3d3']]); g.fillRect(0, 0, W, hz + 2);
    const sun = g.createRadialGradient(W * 0.3, H * 0.13, 0, W * 0.3, H * 0.13, Math.max(W, H) * 0.5);
    sun.addColorStop(0, 'rgba(255,255,255,1)'); sun.addColorStop(0.06, 'rgba(255,250,225,.95)'); sun.addColorStop(0.3, 'rgba(255,238,190,.4)'); sun.addColorStop(1, 'rgba(255,238,190,0)');
    g.fillStyle = sun; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,.85)';
    for (const [cx, cy, rx, ry] of [[0.18, 0.3, 0.2, 0.03], [0.62, 0.2, 0.26, 0.035], [0.4, 0.42, 0.3, 0.028]]) { g.beginPath(); g.ellipse(W * cx, H * cy, W * rx, H * ry, 0, 0, 7); g.fill(); }
    ridge(g, W, H, hz - H * 0.07, H * 0.03, '#c5d9ea', 11); ridge(g, W, H, hz - H * 0.03, H * 0.035, '#a9c4d6', 12);
    ridge(g, W, H, hz + H * 0.02, H * 0.03, '#94b0a2', 13); ridge(g, W, H, hz + H * 0.08, H * 0.03, '#a7b274', 14);
    g.fillStyle = lin(g, 0, hz + H * 0.1, 0, H, [[0, '#b9bd72'], [1, '#70853f']]); g.fillRect(0, hz + H * 0.12, W, H);
    g.strokeStyle = '#fff7df'; g.lineWidth = Math.max(4, W * 0.012); g.beginPath(); g.moveTo(W * 0.02, H * 0.82);
    g.bezierCurveTo(W * 0.3, H * 0.76, W * 0.2, H * 0.9, W * 0.55, H * 0.93); g.stroke();
    rockFace(g, W, H, 'right', '#f1e5cd', '#c7b697', '#a9997e', 21);
    g.fillStyle = '#35512f'; const r = rnd(5);
    for (let i = 0; i < 9; i++) { const x = W * (0.04 + r() * 0.5), y = H * (0.78 + r() * 0.2), s = 10 + r() * 16; g.beginPath(); g.ellipse(x, y, s * 0.3, s, 0, 0, 7); g.fill(); }
  },
  // Punta Sirena: sea glitter and orange tufa
  sea(g, W, H) {
    const hz = H * 0.46;
    g.fillStyle = lin(g, 0, 0, 0, hz, [[0, '#6bb5ee'], [0.6, '#cfe8f8'], [1, '#ffe7c0']]); g.fillRect(0, 0, W, hz + 2);
    const sun = g.createRadialGradient(W * 0.72, hz * 0.62, 0, W * 0.72, hz * 0.62, Math.max(W, H) * 0.45);
    sun.addColorStop(0, 'rgba(255,255,255,1)'); sun.addColorStop(0.07, 'rgba(255,244,214,.95)'); sun.addColorStop(0.35, 'rgba(255,214,150,.4)'); sun.addColorStop(1, 'rgba(255,214,150,0)');
    g.fillStyle = sun; g.fillRect(0, 0, W, H);
    ridge(g, W, H, hz - H * 0.022, H * 0.012, '#9fbdd6', 31, 22);
    g.fillStyle = lin(g, 0, hz, 0, H, [[0, '#2f8fb8'], [0.4, '#22a9c0'], [1, '#63d9cf']]); g.fillRect(0, hz, W, H - hz);
    const r = rnd(9);
    g.fillStyle = '#fffbe9';
    for (let i = 0; i < 240; i++) { const y = hz + r() * r() * (H - hz), k = (y - hz) / (H - hz), x = W * 0.72 + (r() - 0.5) * W * (0.08 + k * 0.5); g.globalAlpha = 0.25 + r() * 0.6; g.fillRect(x, y, 3 + k * 16 * r(), 1.5 + k * 2); }
    g.globalAlpha = 1;
    rockFace(g, W, H, 'left', '#e3a063', '#a9653c', '#8d8d99', 41);
    g.fillStyle = 'rgba(255,255,255,.8)'; for (let i = 0; i < 26; i++) { g.beginPath(); g.ellipse(W * (0.3 + r() * 0.2), H * (0.93 + r() * 0.06), 8 + r() * 18, 3 + r() * 4, 0, 0, 7); g.fill(); }
  },
  // close under a shaded overhang: the worst case for dark panels
  cliff(g, W, H) {
    g.fillStyle = lin(g, 0, 0, W, H, [[0, '#1a1b27'], [0.5, '#12131a'], [1, '#0d0e13']]); g.fillRect(0, 0, W, H);
    const r = rnd(77);
    for (let i = 0; i < 26; i++) {
      const x = r() * W, y = r() * H, w = 60 + r() * W * 0.5, h = 30 + r() * 180;
      g.fillStyle = ['#1f1f2c', '#252330', '#171821', '#2b2733'][i % 4]; g.globalAlpha = 0.5 + r() * 0.4;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y + (r() - 0.5) * 40); g.lineTo(x + w * (0.7 + r() * 0.4), y + h); g.lineTo(x - w * 0.2 * r(), y + h * (0.6 + r() * 0.5)); g.closePath(); g.fill();
    }
    g.globalAlpha = 1; g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 2;
    for (let i = 0; i < 12; i++) { const x = r() * W, y = r() * H; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 30, y + 80 + r() * 240); g.stroke(); }
    // a sliver of dusk sky in the top corner, so both extremes are in one frame
    g.fillStyle = lin(g, W * 0.7, 0, W, H * 0.2, [[0, 'rgba(70,92,140,0)'], [1, 'rgba(120,150,205,.9)']]);
    g.beginPath(); g.moveTo(W * 0.74, 0); g.lineTo(W, 0); g.lineTo(W, H * 0.2); g.closePath(); g.fill();
  },
  // the gym behind the title screen (BOARD tab): dark hall, a lit plywood board
  gym(g, W, H) {
    g.fillStyle = lin(g, 0, 0, 0, H, [[0, '#1c1d24'], [1, '#0d0e13']]); g.fillRect(0, 0, W, H);
    const bw = Math.min(W * 1.1, H * 0.95), x0 = W * 0.5 - bw * 0.36, y0 = H * 0.06;
    g.save(); g.translate(x0, y0); g.transform(1, 0.12, -0.18, 1, 0, 0);
    g.fillStyle = lin(g, 0, 0, 0, bw, [[0, '#c9a77a'], [1, '#8d7250']]); g.fillRect(0, 0, bw, bw);
    const r = rnd(3);
    for (let i = 0; i < 17; i++) for (let j = 0; j < 17; j++) {
      const x = (i + 0.5) * bw / 17 + (r() - 0.5) * 6, y = (j + 0.5) * bw / 17 + (r() - 0.5) * 6;
      g.fillStyle = '#34343c'; g.beginPath(); g.ellipse(x, y, 5 + r() * 8, 4 + r() * 6, r() * 3, 0, 7); g.fill();
    }
    for (const [i, j, c] of [[9, 2, '#ff3fb0'], [8, 5, '#2ad4e0'], [10, 7, '#2ad4e0'], [8, 9, '#2ad4e0'], [9, 12, '#36e27a'], [7, 12, '#36e27a']]) {
      const x = (i + 0.5) * bw / 17, y = (j + 0.5) * bw / 17, gl = g.createRadialGradient(x, y, 0, x, y, 30);
      gl.addColorStop(0, c); gl.addColorStop(1, 'rgba(0,0,0,0)'); g.globalAlpha = 0.8; g.fillStyle = gl; g.fillRect(x - 30, y - 30, 60, 60); g.globalAlpha = 1;
    }
    g.restore();
  },
};
let bg = 'sky';
function paint(kind) {
  if (kind) bg = kind;
  const c = $('vista'), dpr = Math.min(window.devicePixelRatio || 1, 2), W = window.innerWidth, H = window.innerHeight;
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  (PAINT[bg] || PAINT.sky)(g, W, H);
}
window.addEventListener('resize', () => paint());

// ======================================================================================
//  A stand-in for the game around the hub
// ======================================================================================
let scene = 'hub';           // 'hub' | 'hud'
let bgLock = P.get('bg');    // a forced vista (else it follows the tab and the crag)
const cragBg = (id) => (id === 'sirena' ? 'sea' : 'sky');
function vistaFor(tab, cragId) { paint(bgLock && tab !== 'board' ? bgLock : tab === 'board' ? 'gym' : cragBg(cragId)); }

const api = {
  getSave: () => save,
  derive,
  gearMods,
  recommend: (routeId) => (REAL.gear && typeof REAL.gear.recommend === 'function' ? REAL.gear.recommend(routeRow(routeId), derive(save).gear) : null),
  setLoadout: (lo) => { save.loadout = { ...lo }; say('setLoadout', lo); },
  onTab: (tab) => { say('onTab', tab); $('title').hidden = tab !== 'board'; vistaFor(tab, curCrag); save.lastVenue = tab; },
  onCrag: (id) => { say('onCrag', id); curCrag = id; vistaFor('crag', id); },
  onScreen: (s, d) => { say('onScreen', s, d || ''); if (d && d.crag) curCrag = d.crag; },
  onStartRoute: (routeId, lo) => { say('onStartRoute', routeId, lo); setTimeout(() => showHud({ route: routeId, hud: 'play', lo }), 250); },
  onReplica: (routeId, sec) => { say('onReplica', routeId, sec); setTimeout(() => showHub({ screen: 'board' }), 250); },
  onStartProject: (routeId, sec) => { say('onStartProject', routeId, sec); setTimeout(() => hub.setTab('board'), 400); },
  sfx: { ui: () => say('sfx.ui'), gear: (id) => say('sfx.gear', id) },
};
let curCrag = 'lumera';
const hub = mountHub($('hubRoot'), api);
const rhud = createRouteHud($('hubRoot'));
rhud.onClip((ts) => { say('onClip', Math.round(ts)); if (sim) sim.clip(); });
rhud.onLower((ts) => { say('onLower', Math.round(ts)); showHub({ screen: 'result', result: 'none' }); });
rhud.onBrush((ts) => { say('onBrush', Math.round(ts)); if (sim) sim.brushed = true; });

function gameChrome(on) { for (const id of ['hud', 'hint', 'controls']) $(id).hidden = !on; }
function showHub(o = {}) {
  scene = 'hub'; stopSim(); rhud.show(false); gameChrome(false);
  if (o.fx && FX[o.fx] && o.fx !== fxId) { fxId = o.fx; save = structuredClone(FX[fxId].save); }
  else if (o.reset) save = structuredClone(FX[fxId].save);
  if (o.bg !== undefined) bgLock = o.bg || null;
  const screen = o.screen || 'board';
  $('title').hidden = screen !== 'board';
  if (screen === 'board') { hub.setTab('board'); vistaFor('board'); return; }
  const d = derive(save);
  if (screen === 'crag') { curCrag = o.crag || (d.crags.has(save.lastCrag) ? save.lastCrag : 'lumera'); hub.show('crag', { crag: curCrag }); }
  else if (screen === 'rack') { const row = routeRow(o.route) || ROUTE_TABLE[0]; curCrag = row.crag; hub.show('rack', { routeId: row.id }); }
  else if (screen === 'result') { const R = RESULTS[o.result] || RESULTS.redpoint, row = routeRow(R.result.routeId); curCrag = row.crag; hub.show('result', { ...structuredClone(R), route: row }); }
  vistaFor('crag', curCrag);
}

// ---------- route HUD: static presets for the shots, and a loop to watch it move ----------
// fields exactly as createRouteHud().update() takes them (+ `brush`, see apiChanges)
const HUD_PRESETS = {
  ready:    (R) => ({ height: 0.9, clipped: [], skipped: [], hung: [], fall: { dist: 0.9, ground: true }, clippable: null, state: 'ready', go: 1, drawsLeft: 7 }),
  reach:    (R) => ({ height: 2.1, clipped: [], skipped: [], hung: [], fall: { dist: 2.1, ground: true }, clippable: R.bolts[0], state: 'hang', go: 1, drawsLeft: 7 }),
  clipping: (R) => ({ height: R.bolts[2].y - 0.5, clipped: [1, 1], skipped: [], hung: [1, 1], fall: { dist: 3.9, ground: false }, clippable: R.bolts[2], state: 'clip', go: 1, drawsLeft: 5 }),
  runout:   (R) => ({ height: R.bolts[4].y + 0.9, clipped: [1, 1, 1], skipped: [0, 0, 0, 1, 1], hung: [1, 1, 1], fall: { dist: 2 * (R.bolts[4].y + 0.9 - R.bolts[2].y) + 1.4, ground: false }, clippable: null, state: 'flight', go: 1, drawsLeft: 4 }),
  ground:   (R) => ({ height: R.bolts[1].y - 0.2, clipped: [], skipped: [1], hung: [], fall: { dist: R.bolts[1].y - 0.2, ground: true }, clippable: R.bolts[1], state: 'hang', go: 1, drawsLeft: 0 }),
  hung:     (R) => ({ height: R.bolts[3].y - 1.6, clipped: [1, 1, 1, 1], skipped: [], hung: [1, 1, 1, 1], fall: { dist: 0, ground: false }, clippable: null, state: 'hung', go: 2, drawsLeft: 3 }),
  rest:     (R) => ({ height: R.bolts[3].y + 0.6, clipped: [1, 1, 1, 1], skipped: [], hung: [1, 1, 1, 1, 1, 1], fall: { dist: 2.6, ground: false }, clippable: null, state: 'rest', go: 2, drawsLeft: 1, brush: true }),
  top:      (R) => ({ height: R.length - 0.9, clipped: R.bolts.map(() => 1), skipped: [], hung: R.bolts.map(() => 1), fall: { dist: 2.2, ground: false }, clippable: null, state: 'top', go: 3, drawsLeft: 1 }),
};
const HUD_HINT = { ready: 'hintStart', reach: 'odHintClip', clipping: 'odHintClipping', runout: null, ground: 'odHintClip', hung: 'odHintHung', rest: 'odHintLedge', top: null };
let sim = null, simRaf = 0;
function stopSim() { cancelAnimationFrame(simRaf); sim = null; }
function fillChrome(row, s, hintKey) {
  $('hudGrade').textContent = gradeLabel(row.grade); $('hudAngle').textContent = t('hubMeters', row.length);
  [...$('tries').children].forEach((d, i) => { d.className = i + 1 < s.go ? 'used' : i + 1 === s.go ? 'now' : ''; });
  $('hudScore').textContent = Math.round(s.height * 86).toLocaleString(fmtLocale); $('hudCombo').textContent = '';
  const e = s.state === 'hung' ? 66 : s.state === 'runout' ? 38 : clamp(96 - s.height * 3.1, 18, 100);
  $('eFill').style.transform = `scaleX(${e / 100})`; $('eGhost').style.transform = `scaleX(${e / 100})`; $('hudEnergyNum').textContent = Math.round(e);
  $('eFill').className = e < 25 ? 'crit' : e < 45 ? 'warn' : ''; $('eCap').style.width = s.state === 'hung' ? '9%' : '0%';
  $('hudName').innerHTML = t('odHudName', row.name, Math.round(s.height), row.length);
  $('hintText').textContent = hintKey ? (hintKey === 'odHintRunout' ? t(hintKey, Math.round(s.fall.dist / 2)) : t(hintKey)) : '';
  $('nextChip').innerHTML = s.state === 'top' || s.state === 'hung' ? '' : `${t('nextHold')}: <b>${t('holds').crimp.toUpperCase()}</b>`;
  $('nextChip').style.visibility = $('nextChip').innerHTML ? 'visible' : 'hidden';
  $('btnRest').classList.toggle('lit', s.state === 'rest');
}
function showHud(o = {}) {
  scene = 'hud'; stopSim();
  hub.show(null); $('title').hidden = true; gameChrome(true);
  if (o.bg !== undefined) bgLock = o.bg || null;
  const row = routeRow(o.route) || routeRow('miele'), R = routeOf(row.id);
  curCrag = row.crag; paint(bgLock || cragBg(row.crag));
  rhud.setRoute(R); rhud.show(true);
  const mode = o.hud || 'reach';
  if (mode !== 'play' && HUD_PRESETS[mode]) { const s = HUD_PRESETS[mode](R); s.goes = 3; rhud.update(s); fillChrome(row, s, HUD_HINT[mode]); return; }
  // play: she climbs, clips when CLIP is tapped (or misses the bolt and runs it out), whips once, tops
  const N = R.bolts.length, st = { height: 1, clipped: R.bolts.map(() => false), skipped: R.bolts.map(() => false), hung: R.bolts.map(() => false), fall: { dist: 1, ground: true }, clippable: null, state: 'hang', go: 1, goes: 3, drawsLeft: (o.lo && o.lo.draws) || N, brush: false };
  let clipT = 0, hungT = 0, whipped = false, last = performance.now();
  sim = { brushed: false, clip() { if (st.clippable && st.state !== 'clip' && st.state !== 'hung') { st.state = 'clip'; clipT = 0.8; } else if (st.state === 'clip' && clipT < 0.25) clipT = 0; } };
  const lastClip = () => { let y = null; for (let i = 0; i < N; i++) if (st.clipped[i]) y = R.bolts[i].y; return y; };
  const tick = (now) => {
    simRaf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (st.state === 'hung') { hungT -= dt; if (hungT <= 0) st.state = 'hang'; }
    else if (st.state === 'clip') { clipT -= dt; if (clipT <= 0) { const b = st.clippable; st.clipped[b.i] = true; if (!st.hung[b.i]) { st.hung[b.i] = true; st.drawsLeft--; } st.state = 'hang'; } }
    else if (st.state !== 'top') st.height = Math.min(R.length - 0.9, st.height + dt * 0.75);
    let next = null;
    for (let i = 0; i < N; i++) {
      if (st.clipped[i] || st.skipped[i]) continue;
      if (st.height > R.bolts[i].y + 0.5) { st.skipped[i] = true; continue; }
      if (st.height > R.bolts[i].y - 1.6 && (st.drawsLeft > 0 || st.hung[i])) next = R.bolts[i];
      break;
    }
    if (st.state !== 'clip') st.clippable = next;
    const y = lastClip();
    st.fall = y == null ? { dist: st.height, ground: true } : { dist: 2 * Math.max(0, st.height - y) + 0.6 + 0.06 * st.height, ground: false };
    if (!whipped && st.height > R.length * 0.62 && y != null) { whipped = true; st.height = Math.max(1, st.height - st.fall.dist); st.state = 'hung'; hungT = 3.5; }
    if (st.height >= R.length - 0.95 && st.state !== 'top') { st.state = 'top'; setTimeout(() => { if (sim) showHub({ screen: 'result', result: whipped ? 'worked' : 'redpoint' }); }, 1600); }
    st.brush = !sim.brushed && st.height > R.length * 0.4 && st.height < R.length * 0.5;
    rhud.update(st);
    fillChrome(row, st, st.state === 'clip' ? 'odHintClipping' : st.state === 'hung' ? 'odHintHung' : st.clippable ? 'odHintClip' : null);
  };
  simRaf = requestAnimationFrame(tick);
}

// ======================================================================================
//  Layout audit (run by test/hub_shots.mjs after every state): what a look at the shot can miss
// ======================================================================================
function audit() {
  const out = [], W = window.innerWidth, H = window.innerHeight, cs = getComputedStyle(document.querySelector('.hub'));
  // the insets the hub itself honours (zero under ?embed=1, whatever the device says)
  const px = (v) => { const p = document.createElement('i'); p.style.cssText = 'position:fixed;height:' + v; document.querySelector('.hub').appendChild(p); const h = p.getBoundingClientRect().height; p.remove(); return h; };
  const wasHidden = document.querySelector('.hub').hidden; document.querySelector('.hub').hidden = false;
  const safeT = px('var(--hub-st)'), safeB = px('var(--hub-sb)');
  document.querySelector('.hub').hidden = wasHidden;
  const shown = (e) => { if (e.closest('[hidden]')) return false; const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (e) => `<${e.tagName.toLowerCase()}.${String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className).split(' ').join('.')}> "${(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 36)}"`;
  if (document.documentElement.scrollWidth > W + 0.5) out.push(`page is wider than the viewport (${document.documentElement.scrollWidth} > ${W})`);
  const scrollers = '.hub-projects-row, .hub-routes, .hub-scroll, .hub-result .hub-col';
  for (const b of document.querySelectorAll('.hub button, .rhud button')) {
    if (!shown(b)) continue;
    const r = b.getBoundingClientRect();
    if (!(b.getAttribute('aria-label') || b.textContent || '').trim()) out.push('no accessible name: ' + label(b));
    if (r.width < 43.5 || r.height < 43.5) out.push(`touch target ${r.width.toFixed(0)}x${r.height.toFixed(0)} < 44: ${label(b)}`);
    const sc = b.closest(scrollers);
    if (sc) {
      // inside a scroller: it is enough that the scroller itself is on screen (and scrolls)
      const q = sc.getBoundingClientRect();
      if (q.left < -0.5 || q.right > W + 0.5 || q.top < safeT - 0.5 || q.bottom > H - safeB + 0.5) out.push('scroller outside the safe viewport: ' + label(sc));
    } else {
      if (r.left < -0.5 || r.right > W + 0.5 || r.top < safeT - 0.5 || r.bottom > H - safeB + 0.5) out.push(`outside the safe viewport (${r.left.toFixed(0)},${r.top.toFixed(0)} ${r.right.toFixed(0)},${r.bottom.toFixed(0)}): ${label(b)}`);
      // nothing else on top of it
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit && hit !== b && !b.contains(hit)) out.push(`covered by ${label(hit)}: ${label(b)}`);
    }
    if (b.scrollWidth > b.clientWidth + 1 && !b.classList.contains('rhud-clip')) out.push(`content wider than its button (${b.scrollWidth} > ${b.clientWidth}): ${label(b)}`);
  }
  for (const e of document.querySelectorAll('.hub *, .rhud *')) {
    if (!shown(e) || e.children.length > 3) continue;
    const s = getComputedStyle(e);
    if (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) out.push('text cut with an ellipsis: ' + label(e));
  }
  for (const e of document.querySelectorAll('.hub .stat, .hub-crag, .hub-inspect, .hub-news li, .hub-bigstamp, .hub-res-high .v, .hub-title, .hub-head')) {
    if (!shown(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.right > W + 0.5 || r.left < -0.5) out.push('wider than the viewport: ' + label(e));
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible') out.push(`content wider than its box (${e.scrollWidth} > ${e.clientWidth}): ${label(e)}`);
  }
  const text = [...document.querySelectorAll('.hub, .rhud')].map((e) => e.innerText + ' ' + [...e.querySelectorAll('[aria-label]')].map((x) => x.getAttribute('aria-label')).join(' ')).join(' ');
  const bad = text.match(/undefined|NaN|\[object|null\b/);
  if (bad) out.push('placeholder text on screen: "' + bad[0] + '" in …' + text.slice(Math.max(0, bad.index - 30), bad.index + 30).replace(/\s+/g, ' ') + '…');
  // the dock never sits on the topo, and on BOARD the title's own buttons stay free and its logo stays on screen
  const dock = document.querySelector('.hub-tabs'), col = document.querySelector('.hub-topo:not([hidden]) .hub-col');
  if (dock && shown(dock) && col && col.getBoundingClientRect().bottom > dock.getBoundingClientRect().top + 0.5) out.push('the topo runs under the dock');
  if (!$('title').hidden) {
    for (const id of ['btnStart', 'btnDaily', 'sg0']) {
      const b = $(id), r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit !== b && !b.contains(hit)) out.push(`#${id} of the title is covered by ${hit ? label(hit) : 'nothing?'}`);
    }
    const top = document.querySelector('#title .logo').getBoundingClientRect().top;
    if (top < -0.5) out.push(`the title logo is cut off at the top (${top.toFixed(0)} px), fit=${document.documentElement.dataset.hubFit || '0'}`);
    const pr = document.querySelector('.hub-projects:not([hidden])') || dock, rl = $('recordLine').getBoundingClientRect();
    if (pr && rl.bottom > pr.getBoundingClientRect().top + 0.5) out.push('the title runs under the dock');
  }
  return out;
}

// ======================================================================================
//  Driving it: URL, dev panel, window.__HUB
// ======================================================================================
function go(o = {}) {
  if (o.safe !== undefined) {
    const s = document.documentElement.style;
    if (o.safe) { s.setProperty('--hub-safe-top', '59px'); s.setProperty('--hub-safe-bottom', '34px'); } else { s.removeProperty('--hub-safe-top'); s.removeProperty('--hub-safe-bottom'); }
    // the game's own controls read env() (style.css --ctl-bottom): fake that too, except embedded, where an iframe has no insets
    if (o.safe && P.get('embed') !== '1') s.setProperty('--ctl-bottom', 'calc(34px + 18px)'); else s.removeProperty('--ctl-bottom');
  }
  if (o.screen === 'hud') showHud(o); else showHub(o);
  return new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => res(state()))));
}
const state = () => ({ fx: fxId, scene, screen: hub.screen, tab: hub.tab, visible: hub.visible, bg, crag: curCrag, real: { meta: !!REAL.meta, gear: !!REAL.gear, route: !!REAL.route }, fit: document.documentElement.dataset.hubFit || '', log: log.slice() });

function devPanel() {
  const body = $('devBody'); $('dev').hidden = false;
  const groups = [
    ['fixture', ['new', 'mid', 'all'].map((v) => [v, { fx: v, screen: hub.visible ? (hub.screen || 'board') : 'crag', reset: true }])],
    ['screen', [['board', { screen: 'board' }], ['crag', { screen: 'crag' }], ['sirena', { screen: 'crag', crag: 'sirena' }], ...ROUTE_TABLE.map((r) => ['rack ' + r.id.slice(0, 5), { screen: 'rack', route: r.id }])]],
    ['result', Object.keys(RESULTS).map((v) => [v, { screen: 'result', result: v }])],
    ['route HUD', [...Object.keys(HUD_PRESETS), 'play'].map((v) => [v, { screen: 'hud', hud: v }])],
    ['vista', [['auto', { bg: null }], ['sky', { bg: 'sky' }], ['sea', { bg: 'sea' }], ['cliff', { bg: 'cliff' }]].map(([k, v]) => [k, { ...v, keep: true }])],
    ['device', [['notch on', { safe: true, keep: true }], ['notch off', { safe: false, keep: true }]]],
  ];
  let last = { screen: 'board' };
  body.innerHTML = '';
  for (const [name, items] of groups) {
    const d = document.createElement('div'); d.innerHTML = `<span>${name}</span>`;
    for (const [label, o] of items) {
      const b = document.createElement('button'); b.textContent = label;
      b.onclick = () => { const { keep, ...rest } = o; last = keep ? { ...last, ...rest } : { ...rest, bg: bgLock }; go(last); };
      d.appendChild(b);
    }
    body.appendChild(d);
  }
  const links = document.createElement('div');
  const url = (k, v) => { const u = new URL(location.href); if (v == null) u.searchParams.delete(k); else u.searchParams.set(k, v); return u.href; };
  links.innerHTML = `<span>reload as</span><a href="${url('lang', LANG === 'it' ? null : 'it')}" style="color:#9ef">${LANG === 'it' ? 'English' : 'Italiano'}</a>&nbsp;<a href="${url('embed', P.get('embed') === '1' ? null : '1')}" style="color:#9ef">${P.get('embed') === '1' ? 'not embedded' : 'embed=1'}</a>`;
  body.appendChild(links);
}

const ready = (async () => {
  [REAL.meta, REAL.gear, REAL.route] = await Promise.all([tryImport('meta'), tryImport('gear'), tryImport('route')]);
  try { await Promise.all([document.fonts.load('900 40px "Big Shoulders Display"'), document.fonts.load('600 15px "Barlow Semi Condensed"')]); await document.fonts.ready; } catch (e) { /* offline: the fallback stack is what we want to see */ }
  await go({ fx: fxId, screen: P.get('screen') || 'board', crag: P.get('crag') || undefined, route: P.get('route') || undefined, result: P.get('result') || undefined, hud: P.get('hud') || undefined,
    bg: P.get('bg') || null, safe: P.get('safe') === '1' });
  if (!SHOTS) devPanel();
  return state();
})();
window.__HUB = { ready, go, state, audit, hub, rhud, FX, RESULTS, HUD_PRESETS: Object.keys(HUD_PRESETS), routes: ROUTE_TABLE.map((r) => r.id), slots: GEAR_SLOTS, draws: [DRAWS_MIN, DRAWS_MAX] };

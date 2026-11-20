// Node check for the meta layer of Open Air: the rack (src/gear.js), the save and what it unlocks
// (src/meta.js) and the crux replica (src/replica.js). Contract: docs/OUTDOOR_TECH.md §2.2, §2.5, §2.6;
// rules: docs/OUTDOOR_GDD.md §3, §4, §5.
//
// Usage: node test/meta_check.mjs [--real] [--verbose]
//   Exits 1 when a check fails. Routes come from dev/fake_route.js (always) and from the real
//   src/route.js when it can be imported; --real makes a missing / broken src/route.js a failure.
//   Every argument handed to the modules is deep-frozen first: a function that writes to its input
//   throws here (modules are strict), so "nothing mutates its inputs" is checked by every single call.
import { isDeepStrictEqual } from 'node:util';
import { makeBoard, generateProblem, gradeParams, Attempt, mulberry32, GRADES, MAX_G, LADDER } from '../src/logic.js';
import { SAVE_V, STYLES, CRAGS, ROUTE_TABLE, routeRow, ropeNeed, GEAR_SLOTS, DRAWS_MIN, DRAWS_MAX, DEFAULT_LOADOUT, NEUTRAL_MODS } from '../src/shapes.js';
import { GEAR, FIT, SHOE_LO, SHOE_HI, shoeAt, sanitizeLoadout, ropeReaches, canStart, loadoutMods, recommend, readouts } from '../src/gear.js';
import { SAVE_KEY, SAVE_BAK, RULES, emptySave, migrate, loadSave, storeSave, derive, applyBoardSession, applyRouteVisit, applyReplicaSend, routeCtx, firstEver, setLoadout, setLast } from '../src/meta.js';
import { REPLICA, signature, sigDistance, replicaSearch, cruxReplica } from '../src/replica.js';
import { fakeRoute } from '../dev/fake_route.js';

const REAL = process.argv.includes('--real'), VERBOSE = process.argv.includes('--verbose');

// ---------- tiny harness ----------
const fails = [];
let group = '', count = 0;
const counts = {};
function section(name) { group = name; counts[name] = 0; }
function ok(cond, msg, detail) {
  count++; counts[group]++;
  if (!cond) fails.push(`[${group}] ${msg}${detail === undefined ? '' : '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))}`);
  return !!cond;
}
const eq = (a, b, msg) => ok(isDeepStrictEqual(a, b), msg, { got: a, want: b });
const near = (a, b, msg, tol = 1e-9) => ok(Math.abs(a - b) <= tol, msg, { got: a, want: b });
const noThrow = (fn, msg) => { try { return fn(); } catch (e) { ok(false, msg + ' threw', String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); return undefined; } };
function fz(o) { // deep freeze (Sets and Maps keep working, their content is compared by hand where it matters)
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const k of Object.keys(o)) fz(o[k]); }
  return o;
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const ids = (set) => [...set].sort();
const superset = (a, b) => [...b].every((x) => a.has(x));
const rank = (s) => STYLES.indexOf(s);

const BOARD = fz(makeBoard());
const FAKE = Object.fromEntries(ROUTE_TABLE.map((r) => [r.id, fz(fakeRoute(r.id))]));
const fakeOf = (id) => FAKE[id];
// the Route the rack readouts are checked on: the real one when src/route.js is there (see the loader below)
const REALS = {};
const readOf = (id) => { if (!generateRoute) return FAKE[id]; if (!REALS[id]) { try { REALS[id] = fz(generateRoute(id)); } catch (e) { REALS[id] = FAKE[id]; } } return REALS[id]; };
const ROW = Object.fromEntries(ROUTE_TABLE.map((r) => [r.id, fz({ ...r })]));
const ALL_GEAR = Object.values(GEAR_SLOTS).flat().filter((id) => id !== null);
const STARTERS = ['allround', 'workhorse', 'block'];
const allLoadouts = () => {
  const out = [];
  for (const shoes of GEAR_SLOTS.shoes) for (const rope of GEAR_SLOTS.rope) for (const chalk of GEAR_SLOTS.chalk) for (const extra of GEAR_SLOTS.extra) for (let draws = DRAWS_MIN; draws <= DRAWS_MAX; draws++) out.push({ shoes, rope, draws, chalk, extra });
  return out;
};

// the real generator, when the route agent's file is there and loads
let generateRoute = null, RouteSession = null, RT = null, realNote = '';
try {
  const m = await import('../src/route.js');
  generateRoute = typeof m.generateRoute === 'function' ? m.generateRoute : null;
  RouteSession = typeof m.RouteSession === 'function' ? m.RouteSession : null;
  RT = m; // the helpers the cross-checks of section 4 read (ROUTE_TUNE, waistAt, fallFrom, worstFall, routeInfo ...)
  if (!generateRoute) realNote = 'src/route.js has no generateRoute export yet';
} catch (e) { realNote = 'src/route.js cannot be imported yet (' + String(e && e.message || e).split('\n')[0] + ')'; }

// =====================================================================================
// 1. gear.js
// =====================================================================================
section('gear: items');
{
  for (const slot of Object.keys(GEAR_SLOTS)) for (const id of GEAR_SLOTS[slot]) {
    if (id === null) continue;
    ok(GEAR[id] && GEAR[id].slot === slot, `GEAR.${id} exists in slot ${slot}`);
    ok(GEAR[id] && GEAR[id].kg > 0 && GEAR[id].kg < 6, `GEAR.${id} has a weight in kg`, GEAR[id] && GEAR[id].kg);
  }
  ok(GEAR.draw && GEAR.draw.kg > 0 && GEAR.draw.cost === 0.005, 'a quickdraw weighs something and costs +0.5% move cost');
  eq(ALL_GEAR.filter((id) => GEAR[id].start).sort(), [...STARTERS].sort(), 'the starter kit is the default loadout');
  for (const id of STARTERS) ok(Object.values(DEFAULT_LOADOUT).includes(id), `${id} is in DEFAULT_LOADOUT`);
  // the numbers of GDD §3
  eq(shoeAt('flats', 5), { drain: 0.88, feet: 1, ledge: 1.2 }, 'Flats at <= 10°: drain -12%, ledge rests x1.2');
  eq(shoeAt('flats', 30), { drain: 1.08, feet: 0.9, ledge: 1 }, 'Flats at >= 20°: drain +8%, feet-cut window x0.9');
  eq(shoeAt('talons', 30), { drain: 0.88, feet: 1.2, ledge: 1 }, 'Talons at >= 20°: drain -12%, feet-cut window x1.2');
  eq(shoeAt('talons', 5), { drain: 1.10, feet: 1, ledge: 0.8 }, 'Talons at <= 10°: drain +10%, ledge rests x0.8');
  for (const a of [-10, 0, 10, 15, 20, 45]) eq(shoeAt('allround', a), { drain: 1, feet: 1, ledge: 1 }, `All-round is neutral at ${a}°`);
  const W = GEAR.workhorse, F = GEAR.feather;
  ok(W.len === 60 && W.stretch === 0.06 && W.maxFalls === 4 && W.dragPerM === 1 / 300 && W.clipT === 0.10 && W.catchK === 1, 'Workhorse: 60 m, 6% stretch, 4 falls, +1% drain per 3 m, clips +0.10 s, hard catch');
  ok(F.len === 70 && F.stretch === 0.10 && F.maxFalls === 3 && Math.abs(F.dragPerM - W.dragPerM / 3) < 1e-12 && F.catchK === 0.5 && F.clipT < W.clipT, 'Feather: 70 m, 10% stretch, 3 falls, a third of the drag, half the catch loss');
  ok(GEAR.block.win === 1.15 && GEAR.block.catches === 0 && GEAR.liquid.win === 1.10 && GEAR.liquid.catches === 1 && GEAR.fine.win === 1.20 && GEAR.fine.catches === -1, 'chalk: block 1.15 / liquid 1.10 +1 catch / fine 1.20 -1 catch');
  ok(GEAR.brush.catches === 4 && GEAR.brush.win === 1.15 && GEAR.brush.budget === 10, 'brush: 4 catches x1.15 for 10 of the rest budget');
  ok(FIT.powerCost === 0.01 && FIT.enduranceDrain === 0.012 && FIT.warmDrain === 0.96 && FIT.betaWin === 1.05 && FIT.betaMax === 3 && FIT.max === 10, 'fitness numbers of GDD §4');
}

section('gear: mods shape');
{
  const KEYS = Object.keys(NEUTRAL_MODS);
  const ctxs = [undefined, {}, { power: 3, endurance: 2.5, warm: true, beta: { 2: 1, 4: 3 } }, { power: 99, endurance: -4, warm: 'yes', beta: null }, null];
  let n = 0, bad = 0, firstBad = null;
  for (const lo of allLoadouts()) for (const row of ROUTE_TABLE) {
    const ctx = ctxs[n++ % ctxs.length];
    const m = loadoutMods(fz(lo), ROW[row.id], ctx === undefined ? undefined : fz(clone(ctx)));
    let good = isDeepStrictEqual(Object.keys(m), KEYS);
    for (const k of KEYS) {
      const want = Array.isArray(NEUTRAL_MODS[k]) ? 'array' : typeof NEUTRAL_MODS[k], got = Array.isArray(m[k]) ? 'array' : typeof m[k];
      if (want !== got || (got === 'number' && !Number.isFinite(m[k]))) good = false;
    }
    if (!(m.drainK > 0.7 && m.drainK < 1.2 && m.costK >= 0.9 && m.costK <= 1 && m.feetWin >= 0.9 && m.feetWin <= 1.2 && m.ledgeK >= 0.8 && m.ledgeK <= 1.2 && m.weightKg > 1 && m.weightKg < 6)) good = false;
    if (!m.warnings.every((w) => ['ropeShort', 'fewDraws', 'noKneepad'].includes(w))) good = false;
    if (!good) { bad++; firstBad = firstBad || { lo, route: row.id, m }; }
  }
  ok(bad === 0, `${n} loadout x route combinations: Mods has exactly the NEUTRAL_MODS keys (same order), same types, sane ranges`, firstBad);
  // junk in, Mods out
  for (const junk of [undefined, null, 42, 'rack', [], { shoes: 'crocs', rope: 7, draws: 'many', chalk: null, extra: 'drone' }]) {
    const m = noThrow(() => loadoutMods(junk, ROW.dorico, {}), 'loadoutMods(junk loadout)');
    if (m) eq({ ...m, weightKg: 0 }, { ...loadoutMods(DEFAULT_LOADOUT, ROW.dorico, {}), weightKg: 0 }, `a junk loadout (${JSON.stringify(junk)}) acts as the default one`);
  }
  for (const junkRow of [undefined, null, {}, 'miele']) {
    const m = noThrow(() => loadoutMods(DEFAULT_LOADOUT, junkRow), 'loadoutMods(junk row)');
    if (m) ok(isDeepStrictEqual(Object.keys(m), KEYS) && m.warnings.length === 0, 'a missing route row still gives Mods and no warnings', m);
  }
}

section('gear: neutral');
{
  // "NEUTRAL = default rack, enough draws, no fitness": on a mid-angle route with no kneebars the
  // default rack with every draw is NEUTRAL_MODS but for the weight it reports
  const full = loadoutMods(fz({ ...DEFAULT_LOADOUT, draws: NEUTRAL_MODS.draws }), ROW.dorico, fz({}));
  ok(full.weightKg > 0, 'weightKg is reported');
  eq({ ...full, weightKg: NEUTRAL_MODS.weightKg }, NEUTRAL_MODS, 'default rack + 14 draws on Dorico (14°) = NEUTRAL_MODS (weight aside)');
  // the default loadout as it is: neutral in every multiplier on every route (all-round shoes), only
  // the draws it carries, its weight and the route's warnings differ
  const BY_NATURE = ['draws', 'weightKg', 'warnings'];
  for (const row of ROUTE_TABLE) {
    const m = loadoutMods(DEFAULT_LOADOUT, ROW[row.id]);
    const diff = Object.keys(NEUTRAL_MODS).filter((k) => !isDeepStrictEqual(m[k], NEUTRAL_MODS[k]));
    ok(diff.every((k) => BY_NATURE.includes(k)), `default loadout on ${row.id} is neutral where it should be`, diff);
    eq(m.draws, DEFAULT_LOADOUT.draws, `default loadout on ${row.id} carries its ${DEFAULT_LOADOUT.draws} draws`);
  }
  // fitness and beta
  const base = loadoutMods(DEFAULT_LOADOUT, ROW.dorico, {});
  for (let p = 0; p <= 10; p++) near(loadoutMods(DEFAULT_LOADOUT, ROW.dorico, { power: p }).costK, 1 - 0.01 * p, `Power ${p}: move cost x${(1 - 0.01 * p).toFixed(2)}`);
  for (let e = 0; e <= 10; e++) near(loadoutMods(DEFAULT_LOADOUT, ROW.dorico, { endurance: e }).drainK, 1 - 0.012 * e, `Endurance ${e}: hang drain x${(1 - 0.012 * e).toFixed(3)}`);
  near(loadoutMods(DEFAULT_LOADOUT, ROW.dorico, { warm: true }).drainK, 0.96, 'warmed up: hang drain x0.96');
  near(loadoutMods({ ...DEFAULT_LOADOUT, shoes: 'talons' }, ROW.tramontana, { endurance: 10, warm: true }).drainK, 0.88 * 0.88 * 0.96, 'shoes x endurance x warm-up multiply into drainK');
  eq(loadoutMods(DEFAULT_LOADOUT, ROW.dorico, { power: 99, endurance: -3 }).power, 10, 'Power is capped at 10');
  eq(loadoutMods(DEFAULT_LOADOUT, ROW.dorico, { power: 99, endurance: -3 }).endurance, 0, 'Endurance is floored at 0');
  eq(loadoutMods(DEFAULT_LOADOUT, ROW.dorico, { warm: 1 }).warm, false, 'warm must be exactly true');
  const beta = loadoutMods(DEFAULT_LOADOUT, ROW.dorico, fz({ beta: { 2: 1, 4: 3, 6: 9, 8: 0, x: 2, '-1': 2 } })).betaWin;
  eq(Object.keys(beta), ['2', '4', '6'], 'beta pips -> betaWin only for real sections with pips');
  near(beta[2], 1.05, 'one pip: windows x1.05'); near(beta[4], 1.05 ** 3, 'three pips: x1.05 each'); near(beta[6], 1.05 ** 3, 'pips are capped at 3');
  eq(base.betaWin, {}, 'no beta, empty betaWin');
  ok(loadoutMods(DEFAULT_LOADOUT, ROW.dorico, {}).betaWin !== loadoutMods(DEFAULT_LOADOUT, ROW.dorico, {}).betaWin && base.warnings !== loadoutMods(DEFAULT_LOADOUT, ROW.dorico, {}).warnings, 'every call returns fresh objects');
  // rope, chalk, extra map straight through
  const f = loadoutMods({ ...DEFAULT_LOADOUT, rope: 'feather', chalk: 'liquid', extra: 'kneepad' }, ROW.miele);
  ok(f.stretch === 0.10 && f.maxFalls === 3 && f.catchK === 0.5 && Math.abs(f.dragPerM - 1 / 900) < 1e-12 && f.ropeLen === 70 && f.clipT < 0.10, 'Feather rope in Mods', f);
  ok(f.chalkWin === 1.10 && f.chalkCatchesAdd === 1 && f.kneebar === true && f.preclip === false && f.brush === false, 'liquid chalk + kneepad in Mods', f);
  const g = loadoutMods({ ...DEFAULT_LOADOUT, chalk: 'fine', extra: 'stickclip' }, ROW.miele);
  ok(g.chalkWin === 1.20 && g.chalkCatchesAdd === -1 && g.preclip === true && g.kneebar === false, 'fine chalk + stick clip in Mods', g);
  ok(loadoutMods({ ...DEFAULT_LOADOUT, extra: 'brush' }, ROW.miele).brush === true, 'brush in Mods');
}

section('gear: shoe blend');
{
  // continuous everywhere, flat outside 10..20°, linear inside
  const STEP = 0.01;
  for (const id of GEAR_SLOTS.shoes) {
    let worst = 0, mono = true;
    const dir = { drain: 0, feet: 0, ledge: 0 };
    for (let a = -15; a < 60; a += STEP) {
      const p = shoeAt(id, a), q = shoeAt(id, a + STEP);
      for (const k of ['drain', 'feet', 'ledge']) {
        const d = q[k] - p[k];
        worst = Math.max(worst, Math.abs(d));
        if (Math.abs(d) > 1e-12) { const s = Math.sign(d); if (dir[k] && dir[k] !== s) mono = false; dir[k] = s; }
      }
    }
    ok(worst <= 0.025 * STEP + 1e-12, `${id}: no step in the blend (largest change per ${STEP}° = ${worst.toExponential(2)})`);
    ok(mono, `${id}: each effect moves one way across the blend`);
    eq(shoeAt(id, SHOE_LO), shoeAt(id, -20), `${id}: flat at and below ${SHOE_LO}°`);
    eq(shoeAt(id, SHOE_HI), shoeAt(id, 70), `${id}: flat at and above ${SHOE_HI}°`);
    const lo = shoeAt(id, SHOE_LO), hi = shoeAt(id, SHOE_HI), mid = shoeAt(id, (SHOE_LO + SHOE_HI) / 2), q = shoeAt(id, SHOE_LO + 2.5);
    for (const k of ['drain', 'feet', 'ledge']) { near(mid[k], (lo[k] + hi[k]) / 2, `${id}.${k}: halfway at 15°`, 1e-12); near(q[k], lo[k] + (hi[k] - lo[k]) / 4, `${id}.${k}: a quarter at 12.5°`, 1e-12); }
  }
  // and through loadoutMods, on the real route angles: Miele (10°) is still full slab, Dorico (14°) is 40% in
  near(loadoutMods({ ...DEFAULT_LOADOUT, shoes: 'flats' }, ROW.miele).drainK, 0.88, 'Flats on Miele (10°): the full -12%');
  near(loadoutMods({ ...DEFAULT_LOADOUT, shoes: 'flats' }, ROW.dorico).drainK, 0.88 + 0.4 * 0.20, 'Flats on Dorico (14°): 40% of the way to +8%', 1e-12);
  near(loadoutMods({ ...DEFAULT_LOADOUT, shoes: 'talons' }, ROW.dorico).ledgeK, 0.8 + 0.4 * 0.2, 'Talons on Dorico: ledge rests blend too', 1e-12);
  near(loadoutMods({ ...DEFAULT_LOADOUT, shoes: 'talons' }, ROW.risacca).feetWin, 1.2, 'Talons on Risacca (22°): feet-cut window x1.2');
  let jump = 0;
  for (let a = 0; a < 40; a += 0.05) jump = Math.max(jump, Math.abs(loadoutMods({ ...DEFAULT_LOADOUT, shoes: 'talons' }, { ...ROW.miele, angle: a + 0.05 }).drainK - loadoutMods({ ...DEFAULT_LOADOUT, shoes: 'talons' }, { ...ROW.miele, angle: a }).drainK));
  ok(jump < 0.0012, 'drainK is continuous in the route angle', jump);
}

section('gear: rope gate and warnings');
{
  for (const row of ROUTE_TABLE) {
    const needs70 = ropeNeed(row.length) > 60;
    eq(needs70, row.id === 'tramontana', `${row.id}: needs ${ropeNeed(row.length)} m of rope${needs70 ? ' (only the 70 m reaches)' : ''}`);
    ok(ropeNeed(row.length) <= 70, `${row.id}: some rope reaches`);
    eq(loadoutMods(DEFAULT_LOADOUT, ROW[row.id]).warnings.includes('ropeShort'), needs70, `${row.id}: ropeShort with the 60 m rope = ${needs70}`);
    eq(loadoutMods({ ...DEFAULT_LOADOUT, rope: 'feather' }, ROW[row.id]).warnings.includes('ropeShort'), false, `${row.id}: never ropeShort with the 70 m rope`);
    eq(canStart(DEFAULT_LOADOUT, ROW[row.id]), !needs70, `${row.id}: canStart with the 60 m rope = ${!needs70}`);
    eq(canStart({ ...DEFAULT_LOADOUT, rope: 'feather' }, ROW[row.id]), true, `${row.id}: canStart with the 70 m rope`);
    eq(ropeReaches('workhorse', ROW[row.id]), !needs70, `${row.id}: ropeReaches(workhorse)`);
    // draws and kneebars
    for (let d = DRAWS_MIN; d <= DRAWS_MAX; d++) eq(loadoutMods({ ...DEFAULT_LOADOUT, draws: d }, ROW[row.id]).warnings.includes('fewDraws'), d < row.bolts, `${row.id}: fewDraws with ${d} draws for ${row.bolts} bolts`);
    for (const extra of GEAR_SLOTS.extra) eq(loadoutMods({ ...DEFAULT_LOADOUT, extra }, ROW[row.id]).warnings.includes('noKneepad'), row.kneebars > 0 && extra !== 'kneepad', `${row.id}: noKneepad with extra ${extra}`);
  }
  eq(loadoutMods(DEFAULT_LOADOUT, ROW.tramontana).warnings, ['ropeShort', 'fewDraws', 'noKneepad'], 'Tramontana with the default rack: all three warnings, in a fixed order');
  eq(readouts(DEFAULT_LOADOUT, ROW.tramontana).warnings, ['ropeShort', 'fewDraws', 'noKneepad'], 'readouts carry the same warnings');
}

section('gear: sanitize and recommend');
{
  eq(sanitizeLoadout(undefined), DEFAULT_LOADOUT, 'nothing -> the default loadout');
  ok(sanitizeLoadout(DEFAULT_LOADOUT) !== DEFAULT_LOADOUT, 'always a new object');
  eq(sanitizeLoadout(fz({ shoes: 'crocs', rope: 'string', draws: 9, chalk: 'flour', extra: 'drone', junk: 1 })), { ...DEFAULT_LOADOUT, draws: 9 }, 'unknown ids fall back to the starter kit, unknown keys go');
  eq(Object.keys(sanitizeLoadout({ extra: 'brush', draws: 5 })), Object.keys(DEFAULT_LOADOUT), 'keys and their order are those of DEFAULT_LOADOUT');
  for (const [inp, want] of [[3, 4], [0, 4], [-7, 4], [4, 4], [7.4, 7], [7.6, 8], [14, 14], [15, 14], [1e9, 14], ['11', 11], ['x', 8], [NaN, 8], [null, 8], [undefined, 8], [true, 8], [[], 8], [Infinity, 8]]) eq(sanitizeLoadout({ draws: inp }).draws, want, `draws ${JSON.stringify(inp) ?? String(inp)} -> ${want}`);
  const full = { shoes: 'talons', rope: 'feather', draws: 10, chalk: 'fine', extra: 'kneepad' };
  eq(sanitizeLoadout(fz(full)), full, 'without an owned set nothing known is dropped');
  eq(sanitizeLoadout(fz(full), fz(new Set(ALL_GEAR))), full, 'everything owned: kept');
  eq(sanitizeLoadout(fz(full), new Set()), { ...DEFAULT_LOADOUT, draws: 10 }, 'nothing owned: back to the starter kit (which is always there)');
  eq(sanitizeLoadout(full, new Set(['talons', 'kneepad'])), { ...DEFAULT_LOADOUT, shoes: 'talons', draws: 10, extra: 'kneepad' }, 'locked ids are dropped one by one');
  eq(sanitizeLoadout(full, ['feather', 'fine']), { ...DEFAULT_LOADOUT, rope: 'feather', draws: 10, chalk: 'fine' }, 'an array works as the owned set');
  for (const lo of allLoadouts().filter((_, i) => i % 37 === 0)) eq(sanitizeLoadout(sanitizeLoadout(lo)), sanitizeLoadout(lo), 'sanitize is idempotent');
  const owned = new Set(ALL_GEAR), before = ids(owned);
  for (const row of ROUTE_TABLE) {
    const r = recommend(ROW[row.id], fz(owned));
    eq(sanitizeLoadout(r, owned), r, `recommend(${row.id}) is a valid, owned loadout`);
    eq(loadoutMods(r, ROW[row.id]).warnings, [], `recommend(${row.id}) with everything owned raises no warning`);
    eq(r.draws, row.bolts, `recommend(${row.id}): a draw per bolt`);
    eq(r.shoes, row.angle < 15 ? 'flats' : 'talons', `recommend(${row.id}): the shoes for ${row.angle}°`);
    eq(r.extra, row.kneebars ? 'kneepad' : 'stickclip', `recommend(${row.id}): kneepad where there are kneebars, else the stick clip`);
    eq(r.rope, row.id === 'tramontana' ? 'feather' : 'workhorse', `recommend(${row.id}): the thin rope only where the thick one is short`);
    const bare = recommend(ROW[row.id], new Set());
    eq(bare, { ...DEFAULT_LOADOUT, draws: row.bolts }, `recommend(${row.id}) with nothing unlocked: the starter kit, a draw per bolt`);
    eq(sanitizeLoadout(bare, new Set()), bare, `recommend(${row.id}) never proposes a locked item`);
    for (const o of [undefined, null]) ok(noThrow(() => recommend(ROW[row.id], o), 'recommend(row, no owned set)'), 'recommend works without an owned set');
  }
  eq(ids(owned), before, 'the owned set is not touched');
  eq(recommend(ROW.miele, new Set(['brush'])).extra, 'brush', 'recommend falls back to the brush when it is the only extra');
}

section('gear: readouts');
{
  const KEYS = ['weightKg', 'effortPct', 'worstFall', 'restsUsable', 'restsTotal', 'warnings', 'groundZone', 'bareBolts', 'worstGround'];
  for (const row of ROUTE_TABLE) for (const route of [null, readOf(row.id)]) {
    const tag = `${row.id}${route ? ' (route)' : ' (row)'}`;
    const R = (lo, ctx = {}) => readouts(fz({ ...lo }), ROW[row.id], fz(ctx), route);
    const base = R(DEFAULT_LOADOUT), full = R({ ...DEFAULT_LOADOUT, draws: DRAWS_MAX });
    eq(Object.keys(base), KEYS, `${tag}: readout keys`);
    ok(KEYS.every((k) => (k === 'warnings' ? Array.isArray(base[k]) : k === 'worstGround' ? typeof base[k] === 'boolean' : Number.isFinite(base[k]))), `${tag}: readout values are numbers`, base);
    ok(Number.isInteger(base.effortPct) && Number.isInteger(base.restsUsable) && Number.isInteger(base.restsTotal) && Number.isInteger(base.bareBolts), `${tag}: whole numbers where the UI wants them`, base);
    near(base.weightKg * 10, Math.round(base.weightKg * 10), `${tag}: weight to 0.1 kg`, 1e-9); near(base.worstFall * 10, Math.round(base.worstFall * 10), `${tag}: fall to 0.1 m`, 1e-9);
    eq(base.warnings, loadoutMods(DEFAULT_LOADOUT, ROW[row.id]).warnings, `${tag}: same warnings as Mods`);
    // weight and effort: every draw is felt, fitness and the right shoes take effort away
    let prevW = 0, prevE = -Infinity, prevF = Infinity;
    for (let d = DRAWS_MIN; d <= DRAWS_MAX; d++) {
      const r = R({ ...DEFAULT_LOADOUT, draws: d });
      ok(r.weightKg > prevW, `${tag}: ${d} draws weigh more than ${d - 1}`); ok(r.effortPct >= prevE, `${tag}: ${d} draws never cost less effort`);
      ok(r.worstFall <= prevF + 1e-9, `${tag}: one more draw never lengthens the worst fall (${d}: ${r.worstFall} m)`);
      if (d >= row.bolts) near(r.worstFall, full.worstFall, `${tag}: draws beyond the bolts change nothing in the fall`);
      eq(r.bareBolts, Math.max(0, row.bolts - d), `${tag}: bare bolts with ${d} draws`);
      prevW = r.weightKg; prevE = r.effortPct; prevF = r.worstFall;
    }
    ok(R({ ...DEFAULT_LOADOUT, draws: DRAWS_MAX }).effortPct > R({ ...DEFAULT_LOADOUT, draws: DRAWS_MIN }).effortPct, `${tag}: a full harness is felt`);
    ok(base.effortPct > 0 && base.effortPct <= 12, `${tag}: the default rack costs a few % over a bare climber`, base.effortPct);
    ok(R(DEFAULT_LOADOUT, { power: 10, endurance: 10, warm: true }).effortPct < base.effortPct - 5, `${tag}: full fitness takes effort away`);
    ok(R(DEFAULT_LOADOUT, { power: 10, endurance: 10, warm: true }).effortPct >= -20, `${tag}: but not a free ride`);
    const good = row.angle <= 12 ? 'flats' : row.angle >= 18 ? 'talons' : null, wrong = good === 'flats' ? 'talons' : 'flats';
    if (good) ok(R({ ...DEFAULT_LOADOUT, shoes: good }).effortPct < R({ ...DEFAULT_LOADOUT, shoes: wrong }).effortPct, `${tag}: the right shoes cost less effort than the wrong ones`);
    ok(R({ ...DEFAULT_LOADOUT, rope: 'feather' }).effortPct <= base.effortPct, `${tag}: the thin rope never costs more effort`);
    // falls: a longer, stretchier rope falls further; a bare bolt is a whipper
    const fullF = R({ ...DEFAULT_LOADOUT, draws: DRAWS_MAX, rope: 'feather' });
    // (a fall that reaches the ground counts for its height, whatever the rope)
    ok(full.worstGround || fullF.worstGround ? fullF.worstFall >= full.worstFall : fullF.worstFall > full.worstFall, `${tag}: 10% stretch falls further than 6% (${fullF.worstFall} vs ${full.worstFall} m)`);
    ok(full.worstFall >= 2 && full.worstFall <= 9.5 && full.worstFall <= 0.65 * row.length, `${tag}: worst fall with every bolt clipped is a real fall, far from the length of the route`, full.worstFall);
    ok(full.worstFall <= row.length && R({ ...DEFAULT_LOADOUT, draws: DRAWS_MIN }).worstFall <= row.length, `${tag}: nobody falls further than the route is long`);
    if (row.bolts > DRAWS_MIN) {
      const short = R({ ...DEFAULT_LOADOUT, draws: row.bolts - 1 });
      ok(short.worstFall >= full.worstFall + 0.7, `${tag}: one bare bolt makes the worst fall clearly longer (${full.worstFall} -> ${short.worstFall} m)`);
      ok(short.worstFall >= 6, `${tag}: one bare bolt is a whipper`, short.worstFall);
      const two = R({ ...DEFAULT_LOADOUT, draws: Math.max(DRAWS_MIN, row.bolts - 2) });
      if (row.bolts - 2 >= DRAWS_MIN) ok(two.worstFall >= short.worstFall + 2.5, `${tag}: a second bare bolt is far worse (${short.worstFall} -> ${two.worstFall} m)`);
    }
    // the ground-fall zone and the stick clip
    ok(base.groundZone >= 2 && base.groundZone <= 3.6, `${tag}: first hanger at 2-3.6 m`, base.groundZone);
    eq(R({ ...DEFAULT_LOADOUT, extra: 'stickclip' }).groundZone, 0, `${tag}: the stick clip removes the ground-fall zone`);
    ok(R({ ...DEFAULT_LOADOUT, extra: 'stickclip', draws: DRAWS_MAX }).worstFall <= full.worstFall, `${tag}: the stick clip never makes the worst fall longer`);
    // rests
    ok(base.restsTotal >= 1 && base.restsTotal <= 5, `${tag}: a route has 1-5 rests`, base.restsTotal);
    const pad = R({ ...DEFAULT_LOADOUT, extra: 'kneepad' });
    eq(pad.restsUsable, pad.restsTotal, `${tag}: with the kneepad every rest is usable`);
    ok(base.restsUsable <= base.restsTotal && base.restsUsable >= 0, `${tag}: usable <= total`);
    if (row.kneebars) ok(base.restsUsable < base.restsTotal, `${tag}: kneebars need the kneepad`, base); else eq(base.restsUsable, base.restsTotal, `${tag}: no kneebars, nothing to lose`);
  }
  // the estimate from the row and the reading from a route agree on what kind of fall it is
  for (const row of ROUTE_TABLE) {
    const a = readouts({ ...DEFAULT_LOADOUT, draws: DRAWS_MAX }, ROW[row.id]).worstFall, b = readouts({ ...DEFAULT_LOADOUT, draws: DRAWS_MAX }, ROW[row.id], {}, readOf(row.id)).worstFall;
    ok(Math.abs(a - b) <= 2, `${row.id}: row estimate (${a} m) and route reading (${b} m) of the worst fall are within 2 m`);
  }
  for (const junk of [undefined, null, {}, { bolts: 'x' }, []]) ok(noThrow(() => readouts(DEFAULT_LOADOUT, ROW.miele, {}, junk), 'readouts(junk route)'), 'a junk Route falls back to the row estimate');
  ok(noThrow(() => readouts(), 'readouts()'), 'readouts() with nothing still answers');
  if (VERBOSE) for (const row of ROUTE_TABLE) console.log('   ', row.id.padEnd(15), 'default', JSON.stringify(readouts(DEFAULT_LOADOUT, row, {}, readOf(row.id))), '\n   ', ''.padEnd(15), 'recommended', JSON.stringify(readouts(recommend(row, new Set(ALL_GEAR)), row, {}, readOf(row.id))));
}

// =====================================================================================
// 2. meta.js
// =====================================================================================
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SAVE_KEYS = ['v', 'ladder', 'fit', 'routes', 'loadout', 'seen', 'lastVenue', 'lastCrag'];
const isInt = (n, lo = 0, hi = 1e9) => Number.isInteger(n) && n >= lo && n <= hi;
// an independent reading of TECH §2.6: everything a canonical Save must be
function saveProblems(s) {
  const p = [], bad = (m) => p.push(m);
  if (!s || typeof s !== 'object') return ['not an object'];
  const ro = s.v > SAVE_V;
  if (!isDeepStrictEqual(Object.keys(s), ro ? [...SAVE_KEYS, 'readOnly'] : SAVE_KEYS)) bad('top-level keys ' + Object.keys(s));
  if (!isInt(s.v, SAVE_V)) bad('v'); if (s.ladder !== LADDER) bad('ladder'); if (ro && s.readOnly !== true) bad('readOnly flag');
  const f = s.fit || {};
  if (!isDeepStrictEqual(Object.keys(f), ['boardGrades', 'boardSends', 'meters', 'warmDay', 'warmSends'])) bad('fit keys');
  if (!Array.isArray(f.boardGrades) || !f.boardGrades.every((g, i) => isInt(g, 0, MAX_G) && (i === 0 || g > f.boardGrades[i - 1]))) bad('boardGrades');
  if (!isInt(f.boardSends)) bad('boardSends'); if (!(Number.isFinite(f.meters) && f.meters >= 0)) bad('meters');
  if (!(f.warmDay === null || (typeof f.warmDay === 'string' && DAY.test(f.warmDay)))) bad('warmDay'); if (!isInt(f.warmSends) || (f.warmDay === null && f.warmSends !== 0)) bad('warmSends');
  const order = ROUTE_TABLE.map((r) => r.id).filter((id) => s.routes && id in s.routes);
  if (!s.routes || !isDeepStrictEqual(Object.keys(s.routes), order)) bad('route ids / order ' + Object.keys(s.routes || {}));
  for (const id of order) {
    const r = s.routes[id], row = routeRow(id);
    if (!isDeepStrictEqual(Object.keys(r), ['goes', 'tops', 'best', 'high', 'falls', 'score', 'cruxFalls', 'beta', 'replicaSends'])) bad(id + ' keys');
    if (!isInt(r.goes) || !isInt(r.tops) || !isInt(r.falls) || !isInt(r.score)) bad(id + ' counters');
    if (!STYLES.includes(r.best) || (r.best !== 'none') !== (r.tops > 0) || r.goes < r.tops) bad(id + ' best/tops/goes');
    if (!(Number.isFinite(r.high) && r.high >= 0 && r.high <= row.length) || (r.tops > 0 && r.high !== row.length)) bad(id + ' high');
    if (!Array.isArray(r.cruxFalls) || !r.cruxFalls.every((k, i) => isInt(k, 0, 63) && (i === 0 || k > r.cruxFalls[i - 1]))) bad(id + ' cruxFalls');
    for (const [k, v] of Object.entries(r.beta || {})) if (!/^\d+$/.test(k) || !isInt(v, 1, 3)) bad(id + ' beta');
    for (const [k, v] of Object.entries(r.replicaSends || {})) if (!/^\d+$/.test(k) || !isInt(v, 1)) bad(id + ' replicaSends');
  }
  const d = derive(s, '2026-01-01'), lo = s.loadout || {};
  if (!isDeepStrictEqual(Object.keys(lo), Object.keys(DEFAULT_LOADOUT))) bad('loadout keys');
  for (const slot of Object.keys(GEAR_SLOTS)) if (!GEAR_SLOTS[slot].includes(lo[slot]) || (lo[slot] !== null && !d.gear.has(lo[slot]))) bad('loadout.' + slot + ' ' + lo[slot]);
  if (!isInt(lo.draws, DRAWS_MIN, DRAWS_MAX)) bad('loadout.draws');
  if (!isDeepStrictEqual(Object.keys(s.seen || {}), ['ground']) || typeof s.seen.ground !== 'boolean') bad('seen');
  if (s.lastVenue !== 'board' && s.lastVenue !== 'crag') bad('lastVenue'); if (!d.crags.has(s.lastCrag)) bad('lastCrag');
  if (!isDeepStrictEqual(clone(s), s)) bad('not plain JSON');
  return p;
}
const validSave = (s, msg) => { const p = saveProblems(s); return ok(p.length === 0, msg + ': a canonical Save', p.join('; ')); };
const idem = (s, msg, legacy) => eq(migrate(fz(clone(s)), legacy), s, msg + ': migrate is idempotent');
// a storage like localStorage, with switches to fail
function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return { m, sets: 0, failGet: false, failSet: null,
    getItem(k) { if (this.failGet) throw new Error('SecurityError'); return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { if (this.failSet && (this.failSet === true || this.failSet === k)) throw new Error('QuotaExceededError'); this.sets++; m.set(k, String(v)); } };
}
// a visit result as route.js reports it
const visit = (routeId, o = {}) => fz({ routeId, style: 'none', topped: false, clean: false, highPoint: 0, goes: 1, falls: 0, groundFalls: 0, clips: 0, skipped: 0, meters: 0, score: 0, biggestFall: 0, cruxFalls: [], firstEver: false, ...o });
const top = (routeId, style = 'worked', o = {}) => visit(routeId, { style, topped: true, clean: style !== 'worked', highPoint: routeRow(routeId).length, meters: routeRow(routeId).length, score: 1000, ...o });
const TODAY = '2026-11-13', TOMORROW = '2026-11-14';
const kinds = (news, kind) => news.filter((n) => n.kind === kind).map((n) => n.id);

section('meta: saves');
{
  // empty
  const e = emptySave();
  validSave(e, 'emptySave()');
  eq(e, { v: 1, ladder: 2, fit: { boardGrades: [], boardSends: 0, meters: 0, warmDay: null, warmSends: 0 }, routes: {}, loadout: { ...DEFAULT_LOADOUT }, seen: { ground: false }, lastVenue: 'board', lastCrag: 'lumera' }, 'emptySave() is the shape of TECH §2.6');
  ok(emptySave() !== emptySave() && emptySave().fit !== emptySave().fit && emptySave().loadout !== DEFAULT_LOADOUT, 'emptySave() shares nothing');
  for (const raw of [undefined, null, '', 'null', 0, 42, true, [], [1, 2], 'not json {', () => 1, NaN]) eq(noThrow(() => migrate(raw), `migrate(${String(raw)})`), e, `migrate(${typeof raw === 'string' ? JSON.stringify(raw) : String(raw)}) is an empty save`);
  eq(migrate(JSON.stringify(e)), e, 'migrate also takes the JSON text');
  idem(e, 'empty');
  const d0 = derive(e, TODAY);
  eq([d0.power, d0.endurance, d0.warm, ids(d0.gear), ids(d0.routes), ids(d0.crags), d0.projects], [0, 0, false, [...STARTERS].sort(), ['prima-luce'], ['lumera'], []], 'a new player: starter kit, Prima Luce, Val Lumera, nothing else');

  // legacy only: the board best seeds the grades (and everything they unlock), nothing is written back
  for (let best = -1; best <= MAX_G; best++) {
    const legacy = fz({ bestG: best, bestScore: 123456, startG: 3 });
    const s = emptySave(legacy), want = Array.from({ length: best + 1 }, (_, i) => i);
    eq(s.fit.boardGrades, want, `legacy bestG ${best}: boardGrades 0..${best}`);
    eq(migrate(undefined, legacy), s, `legacy bestG ${best}: migrate(nothing, legacy) = emptySave(legacy)`);
    validSave(s, `legacy bestG ${best}`); idem(s, `legacy bestG ${best}`, legacy);
    const d = derive(s, TODAY);
    eq(d.power, Math.min(10, Math.max(0, best - 2)), `legacy bestG ${best} (${best >= 0 ? GRADES[best].f : 'none'}): Power = grades from 6a+ up`);
    eq(d.crags.has('sirena'), best >= 5, `legacy bestG ${best}: Punta Sirena open from a board best of 6c+`);
    eq(d.gear.has('talons'), best >= 5, `legacy bestG ${best}: Talons from a board best of 6c+`);
    eq(d.gear.has('kneepad'), best >= 5, `legacy bestG ${best}: kneepad with Punta Sirena`);
    eq(d.gear.has('liquid'), false, `legacy bestG ${best}: liquid chalk still needs 3 sends`);
  }
  for (const legacy of [undefined, null, {}, { bestG: 'x' }, { bestG: null }, { bestG: NaN }, { bestG: -5 }, 7, 'six', { get bestG() { throw new Error('boom'); } }]) eq(noThrow(() => emptySave(legacy), 'emptySave(junk legacy)'), e, 'a junk legacy object seeds nothing');
  eq(emptySave({ bestG: 99 }).fit.boardGrades.length, MAX_G + 1, 'a legacy best past the ladder is clamped to it');
  eq(emptySave({ bestG: 6.9 }).fit.boardGrades, [0, 1, 2, 3, 4, 5, 6], 'a fractional legacy best is floored');
  // the legacy best stays authoritative: a save written before a better board session still gets the new grades
  const stale = migrate(fz({ v: 1, fit: { boardGrades: [0, 1, 2] } }), fz({ bestG: 6 }));
  eq(stale.fit.boardGrades, [0, 1, 2, 3, 4, 5, 6], 'migrate adds what the legacy best proves to an existing save');
  eq(migrate(fz({ v: 1, fit: { boardGrades: [8, 9] } }), fz({ bestG: 3 })).fit.boardGrades, [0, 1, 2, 3, 8, 9], 'and keeps what the save already had');

  // corrupt JSON in storage
  for (const junk of ['{"v":1,"fit":{', 'undefined', '', '[]', '"a string"', '12', 'null', '{"v":1}{"v":1}', '\u0000\u0001']) {
    const st = fakeStorage({ [SAVE_KEY]: junk });
    const s = noThrow(() => loadSave(st, fz({ bestG: 4 })), `loadSave(corrupt ${JSON.stringify(junk)})`);
    if (s) { eq(s, emptySave({ bestG: 4 }), `corrupt save ${JSON.stringify(junk)}: an empty save seeded from the legacy best`); eq(st.sets, 0, 'loading never writes'); }
  }

  // partial: every missing piece gets its default, what is there is kept
  const partial = migrate(fz({ v: 1, fit: { meters: 71.26 }, routes: { miele: { goes: 4, high: 13.33 } }, loadout: { draws: 11 } }));
  validSave(partial, 'partial'); idem(partial, 'partial');
  eq(partial.fit, { boardGrades: [], boardSends: 0, meters: 71.3, warmDay: null, warmSends: 0 }, 'partial fit: defaults + metres kept (0.1 m)');
  eq(partial.routes, { miele: { goes: 4, tops: 0, best: 'none', high: 13.3, falls: 0, score: 0, cruxFalls: [], beta: {}, replicaSends: {} } }, 'partial route record: defaults + what was there');
  eq(partial.loadout, { ...DEFAULT_LOADOUT, draws: 11 }, 'partial loadout');
  for (const key of SAVE_KEYS) { const cut = clone(partial); delete cut[key]; const m = migrate(fz(cut)); validSave(m, `save without "${key}"`); idem(m, `save without "${key}"`); }
  for (const key of SAVE_KEYS) for (const junk of [null, 7, 'x', [], [1], true, { a: { b: 1 } }]) { const m = noThrow(() => migrate(fz({ ...clone(partial), [key]: junk })), `migrate(${key}: junk)`); if (m) validSave(m, `save with ${key} = ${JSON.stringify(junk)}`); }

  // values clamped / repaired
  const wild = migrate(fz({ v: 1, ladder: 2,
    fit: { boardGrades: [5, 3, 3, 99, -1, 2.5, '4', null, 7], boardSends: -4, meters: -12, warmDay: 'yesterday', warmSends: 9 },
    routes: {
      'prima-luce': { goes: -3, tops: 2.9, best: 'onsight', high: 999, falls: 1e12, score: -5, cruxFalls: [4, 2, 2, -1, 'x', 2.5, 70, '6'], beta: { 2: 9, 3: 0, 4: -1, x: 2, 5: 2.7 }, replicaSends: { 2: 0, 4: 3, 99: 2, 5: 1e12 } },
      'fico-secco': { goes: 5, tops: 0, best: 'flashed', high: 'high' },
      dorico: { goes: 0, tops: 0, best: 'redpoint' },
      risacca: 'nope', miele: null, tramontana: [],
    },
    loadout: { shoes: 'talons', rope: 'feather', draws: 99, chalk: 'fine', extra: 'brush' },
    seen: { ground: 'yes' }, lastVenue: 'moon', lastCrag: 'sirena' }));
  validSave(wild, 'wild'); idem(wild, 'wild');
  eq(wild.fit, { boardGrades: [3, 5, 7], boardSends: 0, meters: 0, warmDay: null, warmSends: 0 }, 'grades: sorted, unique, whole, on the ladder; counters floored at 0; a bad warm day resets the warm-up');
  eq(wild.routes['prima-luce'], { goes: 2, tops: 2, best: 'onsight', high: 12, falls: 1e6, score: 0, cruxFalls: [2, 4, 6], beta: { 2: 3, 5: 2 }, replicaSends: { 4: 3, 5: 1e6 } }, 'route record: clamped, goes >= tops, high = the anchor once topped, section lists cleaned');
  eq(wild.routes['fico-secco'], { goes: 5, tops: 0, best: 'none', high: 0, falls: 0, score: 0, cruxFalls: [], beta: {}, replicaSends: {} }, 'an unknown style is no style');
  eq([wild.routes.dorico.best, wild.routes.dorico.tops, wild.routes.dorico.goes, wild.routes.dorico.high], ['redpoint', 1, 1, 24], 'a style stamp without a top: the top is restored');
  eq(Object.keys(wild.routes), ['prima-luce', 'fico-secco', 'dorico'], 'records that are not objects are dropped, the rest in route-table order');
  eq(wild.loadout, { shoes: 'talons', rope: 'workhorse', draws: 14, chalk: 'fine', extra: 'stickclip' === 'x' ? null : wild.loadout.extra }, 'loadout: locked rope dropped, draws clamped');
  eq([wild.loadout.extra, derive(wild, TODAY).gear.has('brush')], ['brush', true], 'an extra that the record has earned (replica sends) is kept');
  eq(migrate({ ...clone(wild), routes: {}, loadout: { ...wild.loadout, extra: 'brush' } }).loadout.extra, null, 'a locked extra is dropped');
  eq([wild.seen, wild.lastVenue, wild.lastCrag], [{ ground: false }, 'board', 'sirena'], 'seen / lastVenue repaired; lastCrag kept because the board best opened it');
  eq(migrate(fz({ v: 1, lastCrag: 'sirena' })).lastCrag, 'lumera', 'a locked lastCrag falls back to Val Lumera');
  eq(migrate(fz({ v: 1, lastCrag: 'atlantis', lastVenue: 'crag' })).lastVenue, 'crag', 'lastVenue crag is kept');

  // unknown ids
  const unk = migrate(fz({ v: 1, routes: { 'monte-bianco': { goes: 3, tops: 1, best: 'onsight' }, constructor: { goes: 1 }, __proto__: { goes: 1 }, miele: { goes: 1 } }, loadout: { shoes: 'crampons', rope: 'hawser', draws: 6, chalk: 'talc', extra: 'jetpack' }, extraKey: { x: 1 }, fit: { boardGrades: [1], secret: 1 } }));
  validSave(unk, 'unknown ids'); idem(unk, 'unknown ids');
  eq(Object.keys(unk.routes), ['miele'], 'unknown route ids are dropped');
  eq(unk.loadout, { ...DEFAULT_LOADOUT, draws: 6 }, 'unknown gear ids are dropped');
  ok(!('extraKey' in unk) && !('secret' in unk.fit), 'unknown keys are dropped');

  // an older ladder: 7b did not exist, so grades from the old 7b+ (index 8) up move one step
  eq(migrate(fz({ v: 1, ladder: 1, fit: { boardGrades: [6, 7, 8, 9] } })).fit.boardGrades, [6, 7, 9, 10], 'ladder 1 grades are migrated (logic.js migrateGrade)');
  eq(migrate(fz({ v: 1, ladder: 1, fit: { boardGrades: [14] } })).fit.boardGrades, [14], 'and stay on the ladder');
  eq(migrate(migrate(fz({ v: 1, ladder: 1, fit: { boardGrades: [8] } }))).fit.boardGrades, [9], 'migrated once, not twice');

  // a future version: read as far as we understand it, flagged read-only, never stored
  const future = migrate(fz({ v: 3, ladder: 2, fit: { boardGrades: [3, 4], boardSends: 9, meters: 80, pulleyDamage: 2 }, routes: { miele: { goes: 2, tops: 1, best: 'redpoint', wires: [1, 2] }, 'passo-granda': { goes: 1 } }, loadout: { shoes: 'flats', rope: 'feather', draws: 7, chalk: 'block', extra: 'cams' }, weather: 'rain' }), fz({ bestG: 2 }));
  validSave(future, 'future v'); idem(future, 'future v', { bestG: 2 });
  eq([future.v, future.readOnly], [3, true], 'a future version keeps its number and is read-only');
  eq([future.fit.boardGrades, future.fit.meters, future.routes.miele.best, Object.keys(future.routes), future.loadout], [[0, 1, 2, 3, 4], 80, 'redpoint', ['miele'], { shoes: 'flats', rope: 'feather', draws: 7, chalk: 'block', extra: null }], 'what this build understands of a future save is read');
  ok(!('readOnly' in migrate(fz({ v: 1, readOnly: true }))), 'readOnly is only ever derived from the version');
  for (const v of [0, -3, 'x', null, 1.9, undefined]) eq(migrate(fz({ v, fit: { boardSends: 2 } })).v, 1, `v ${String(v)} is treated as this version`);
  eq(migrate(fz({ v: '2' })).readOnly, true, 'v "2" is a future version too');
}

section('meta: migrate fuzz');
{
  // random JSON-ish garbage at every level: never throws, always canonical, always idempotent
  const rnd = mulberry32(20261113);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const WORDS = ['v', 'ladder', 'fit', 'routes', 'loadout', 'seen', 'lastVenue', 'lastCrag', 'boardGrades', 'boardSends', 'meters', 'warmDay', 'warmSends', 'goes', 'tops', 'best', 'high', 'falls', 'score', 'cruxFalls', 'beta', 'replicaSends', 'shoes', 'rope', 'draws', 'chalk', 'extra', 'ground', 'readOnly',
    ...ROUTE_TABLE.map((r) => r.id), ...ALL_GEAR, ...STYLES, 'board', 'crag', 'lumera', 'sirena', '2026-11-13', '0', '1', '2', '3', '70', '__proto__', 'toString'];
  const leaf = () => pick([0, 1, 2, 3, 5, 14, 15, -1, 2.5, 1e12, -1e12, NaN, Infinity, null, true, false, '', pick(WORDS), pick(WORDS), [], {}]);
  const gen = (depth) => {
    const r = rnd();
    if (depth <= 0 || r < 0.3) return leaf();
    if (r < 0.45) return Array.from({ length: Math.floor(rnd() * 5) }, () => gen(depth - 1));
    const o = {};
    for (let i = Math.floor(rnd() * 7); i > 0; i--) Object.defineProperty(o, pick(WORDS), { value: gen(depth - 1), enumerable: true, configurable: true, writable: true });
    return o;
  };
  // a valid save with a few fields wrecked reaches deeper than pure noise
  const wreck = (o, n) => { const c = clone(o); for (let i = 0; i < n; i++) { let at = c; for (let d = 0; d < 3; d++) { const ks = at && typeof at === 'object' ? Object.keys(at) : []; if (!ks.length) break; const k = pick(ks); if (d === 2 || rnd() < 0.4 || !at[k] || typeof at[k] !== 'object') { at[k] = gen(2); break; } at = at[k]; } } return c; };
  const rich = clone(applyReplicaSend(applyRouteVisit(applyRouteVisit(applyBoardSession(emptySave({ bestG: 6 }), { sends: [3, 4, 5], dayKey: TODAY }).save, top('prima-luce', 'onsight', { firstEver: true }), TODAY).save, visit('miele', { goes: 3, falls: 4, cruxFalls: [2], highPoint: 11, meters: 30 }), TODAY).save, 'miele', 2).save);
  let threw = 0, invalid = 0, notIdem = 0, first = null;
  const N = 3000;
  for (let i = 0; i < N; i++) {
    const raw = i % 3 === 0 ? gen(4) : i % 3 === 1 ? wreck(rich, 1 + Math.floor(rnd() * 4)) : { v: pick([1, 1, 1, 2, 0, '1']), fit: gen(2), routes: { [pick(ROUTE_TABLE).id]: gen(2), [pick(ROUTE_TABLE).id]: gen(3) }, loadout: gen(1), seen: gen(1), lastVenue: leaf(), lastCrag: leaf() };
    const legacy = rnd() < 0.5 ? undefined : { bestG: leaf() };
    let s;
    try { s = migrate(fz(raw), legacy); } catch (e) { threw++; first = first || { raw, err: String(e) }; continue; }
    const p = saveProblems(s);
    if (p.length) { invalid++; first = first || { raw, problems: p }; }
    if (!isDeepStrictEqual(migrate(clone(s), legacy), s) || !isDeepStrictEqual(migrate(JSON.stringify(s), legacy), s)) { notIdem++; first = first || { raw, s }; }
  }
  ok(threw === 0, `migrate never throws (${N} random inputs)`, first);
  ok(invalid === 0, `migrate always returns a canonical Save (${N} random inputs)`, first);
  ok(notIdem === 0, `migrate is idempotent, also through JSON (${N} random inputs)`, first);
}

section('meta: storage');
{
  const st = fakeStorage();
  const s0 = loadSave(st, fz({ bestG: 3 }));
  eq(s0, emptySave({ bestG: 3 }), 'first launch: an empty save seeded from the legacy best');
  eq(st.sets, 0, 'loadSave writes nothing');
  eq(storeSave(st, fz(s0)), true, 'storeSave reports success');
  eq([...st.m.keys()], [SAVE_KEY], 'the first store writes only deadpoint:save (nothing to back up yet)');
  eq(SAVE_KEY, 'deadpoint:save', 'the key'); eq(SAVE_BAK, 'deadpoint:save.bak', 'the backup key');
  eq(JSON.parse(st.m.get(SAVE_KEY)), s0, 'what is stored is the save');
  eq(loadSave(st), s0, 'round trip');
  const n0 = st.sets;
  eq([storeSave(st, s0), st.sets], [true, n0], 'storing the same save again writes nothing');
  const s1 = applyBoardSession(s0, { sends: [3, 4], dayKey: TODAY }).save;
  const prevText = st.m.get(SAVE_KEY);
  eq(storeSave(st, fz(s1)), true, 'second store');
  eq(st.m.get(SAVE_BAK), prevText, 'the previous value was copied to deadpoint:save.bak first');
  eq(loadSave(st), s1, 'the new value is the save');
  const s2 = applyBoardSession(s1, { sends: [5], dayKey: TODAY }).save;
  storeSave(st, s2);
  eq([JSON.parse(st.m.get(SAVE_BAK)), JSON.parse(st.m.get(SAVE_KEY))], [s1, s2], 'the backup always trails by one store');
  ok([...st.m.keys()].every((k) => k.startsWith('deadpoint:')) && st.m.size === 2, 'only the two deadpoint: keys are ever written', [...st.m.keys()]);
  // the main value gets corrupted: the backup is used, and a later store does not trade it for the junk
  st.m.set(SAVE_KEY, '{"v":1,"fit":');
  eq(loadSave(st), s1, 'corrupt main value: the backup is loaded');
  storeSave(st, s2);
  eq([JSON.parse(st.m.get(SAVE_BAK)), JSON.parse(st.m.get(SAVE_KEY))], [s1, s2], 'a corrupt previous value is not copied over a good backup');
  st.m.delete(SAVE_KEY);
  eq(loadSave(st), s1, 'missing main value: the backup is loaded');
  st.m.set(SAVE_KEY, 'junk'); st.m.set(SAVE_BAK, 'more junk');
  eq(loadSave(st, { bestG: 1 }), emptySave({ bestG: 1 }), 'both corrupt: an empty save');
  // storage that throws (private mode, quota): nothing propagates
  const dead = fakeStorage(); dead.failGet = true; dead.failSet = true;
  eq(noThrow(() => loadSave(dead, { bestG: 2 }), 'loadSave(throwing storage)'), emptySave({ bestG: 2 }), 'a storage that throws on read gives an empty save');
  eq(noThrow(() => storeSave(dead, s1), 'storeSave(throwing storage)'), false, 'a storage that throws reports false');
  for (const junkStore of [undefined, null, {}, 42]) { eq(noThrow(() => loadSave(junkStore), 'loadSave(no storage)'), emptySave(), 'no storage at all: an empty save'); eq(noThrow(() => storeSave(junkStore, s1), 'storeSave(no storage)'), false, 'no storage at all: false'); }
  const full = fakeStorage({ [SAVE_KEY]: JSON.stringify(s1) }); full.failSet = SAVE_BAK;
  eq([storeSave(full, s2), JSON.parse(full.m.get(SAVE_KEY))], [true, s2], 'no room for the backup: the save itself is still written');
  const full2 = fakeStorage({ [SAVE_KEY]: JSON.stringify(s1) }); full2.failSet = SAVE_KEY;
  eq([storeSave(full2, s2), JSON.parse(full2.m.get(SAVE_KEY))], [false, s1], 'the write fails: false, the old save is intact');
  // junk never reaches the disk
  for (const junk of [undefined, null, 'save', 7, []]) { const j = fakeStorage(); eq([noThrow(() => storeSave(j, junk), 'storeSave(junk)'), j.sets], [false, 0], `storeSave(${JSON.stringify(junk)}) writes nothing`); }
  const messy = fakeStorage(); storeSave(messy, fz({ ...clone(s2), junk: 1, loadout: { shoes: 'crocs' } }));
  validSave(JSON.parse(messy.m.get(SAVE_KEY)), 'what storeSave writes');
  // a future-version save: loaded read-only, progress stays in memory, the disk is never touched
  const futureText = JSON.stringify({ v: 2, ladder: 2, fit: { boardGrades: [3], boardSends: 5, meters: 10 }, routes: {}, newThing: [1, 2, 3] });
  const fut = fakeStorage({ [SAVE_KEY]: futureText });
  const fs = loadSave(fut);
  eq([fs.v, fs.readOnly], [2, true], 'a save from a newer build loads read-only');
  const fs2 = applyRouteVisit(applyBoardSession(fs, { sends: [4], dayKey: TODAY }).save, top('prima-luce'), TODAY).save;
  eq([fs2.readOnly, fs2.v, fs2.fit.boardGrades, fs2.routes['prima-luce'].tops], [true, 2, [3, 4], 1], 'progress on a read-only save still works in memory and stays read-only');
  eq(applyReplicaSend(fs2, 'prima-luce', 2).save.readOnly, true, 'through every apply function');
  eq([storeSave(fut, fs2), fut.sets, fut.m.get(SAVE_KEY)], [false, 0, futureText], 'a read-only save is never stored');
  eq([storeSave(fut, s2), fut.sets, fut.m.get(SAVE_KEY)], [false, 0, futureText], 'and nothing older ever overwrites a newer save on disk');
}

section('meta: unlock rules');
{
  const D = (s, routeOf) => derive(fz(s), TODAY, routeOf);
  const play = (s, ...results) => results.reduce((acc, r) => applyRouteVisit(acc, r, TODAY, fakeOf).save, s);
  const board = (s, sends, day = TODAY) => applyBoardSession(s, fz({ sends, flashes: 0, dayKey: day })).save;
  const E = emptySave();
  // --- gear, one rule at a time (GDD §3) ---
  eq(ids(D(E).gear), [...STARTERS].sort(), 'start: all-round shoes, the workhorse rope, the chalk block');
  // Flats: the first route go
  eq(D(play(E, visit('prima-luce', { highPoint: 3, meters: 3, falls: 1 }))).gear.has('flats'), true, 'Flats: the first go on a route (even a failed one)');
  eq(D(board(E, [0, 1, 2, 3])).gear.has('flats'), false, 'Flats: board sends do not count');
  // Talons: board best >= 6c+ or Miele topped
  eq([D(board(E, [4])).gear.has('talons'), D(board(E, [5])).gear.has('talons'), D(board(E, [9])).gear.has('talons')], [false, true, true], 'Talons: a board send of 6c+ or harder');
  eq([D(play(E, visit('miele', { highPoint: 19 }))).gear.has('talons'), D(play(E, top('miele'))).gear.has('talons'), D(play(E, top('dorico', 'onsight'))).gear.has('talons')], [false, true, false], 'Talons: Miele topped (any style), not another route');
  // Feather: 60 m on rock
  eq([D(play(E, visit('prima-luce', { meters: 59.9 }))).gear.has('feather'), D(play(E, visit('prima-luce', { meters: 30, goes: 3 }), visit('prima-luce', { meters: 30, goes: 3 }))).gear.has('feather')], [false, true], 'Feather rope: 60 m climbed on rock, summed over visits');
  // Liquid chalk: 3 board sends
  eq([D(board(E, [0, 0])).gear.has('liquid'), D(board(E, [0, 0, 0])).gear.has('liquid'), D(board(board(E, [1]), [1, 1], TOMORROW)).gear.has('liquid')], [false, true, true], 'Liquid chalk: 3 board sends, over any number of sessions');
  // Fine chalk: the first tick on rock
  eq([D(play(E, top('prima-luce', 'worked'))).gear.has('fine'), D(play(E, top('prima-luce', 'redpoint'))).gear.has('fine'), D(play(E, top('fico-secco', 'onsight', { firstEver: true }))).gear.has('fine')], [false, true, true], 'Fine chalk: the first tick (redpoint or onsight), a worked top is not one');
  // Stick clip: Prima Luce topped, or the first ground fall
  eq([D(play(E, top('prima-luce', 'worked'))).gear.has('stickclip'), D(play(E, top('fico-secco'))).gear.has('stickclip'), D(play(E, visit('fico-secco', { groundFalls: 1 }))).gear.has('stickclip'), D(play(E, visit('fico-secco', { falls: 3 }))).gear.has('stickclip')], [true, false, true, false], 'Stick clip: Prima Luce topped, or a ground fall anywhere (a rope fall is not one)');
  eq(play(E, visit('miele', { groundFalls: 2 })).seen.ground, true, 'a ground fall is remembered in seen.ground');
  // Kneepad: Punta Sirena unlocked (either way)
  eq([D(E).gear.has('kneepad'), D(board(E, [5])).gear.has('kneepad'), D(play(E, top('prima-luce'), top('fico-secco'))).gear.has('kneepad')], [false, true, true], 'Kneepad: with Punta Sirena, whichever way it opened');
  // Brush: 2 replica sends
  const fell = play(E, visit('miele', { cruxFalls: [2], falls: 2 }));
  const r1 = applyReplicaSend(fell, 'miele', 2), r2 = applyReplicaSend(r1.save, 'miele', 2);
  eq([D(r1.save).gear.has('brush'), D(r2.save).gear.has('brush')], [false, true], 'Brush: 2 replica sends');
  eq(D(applyReplicaSend(applyReplicaSend(fell, 'miele', 2).save, 'prima-luce', 0).save).gear.has('brush'), true, 'Brush: the 2 sends may be of different cruxes');
  // --- crags and routes (GDD §5) ---
  eq([ids(D(E).crags), ids(D(E).routes)], [['lumera'], ['prima-luce']], 'Prima Luce is open from the first launch');
  eq(D(play(E, top('prima-luce'), top('prima-luce', 'redpoint'))).crags.has('sirena'), false, 'Punta Sirena: the same route twice is not two tops');
  eq(D(play(E, top('prima-luce'), top('fico-secco'))).crags.has('sirena'), true, 'Punta Sirena: two Val Lumera routes topped (any style)');
  eq([D(board(E, [4])).crags.has('sirena'), D(board(E, [5])).crags.has('sirena')], [false, true], 'Punta Sirena: or a board best of 6c+');
  eq(D(board(E, [5])).routes.has('risacca'), true, 'an open crag opens its first route');
  eq(D(play(E, top('prima-luce'), top('fico-secco'))).routes.has('risacca'), true, 'either way');
  for (const c of CRAGS) {
    let s = c.id === 'sirena' ? board(E, [5]) : E;
    for (let i = 0; i < c.routes.length; i++) {
      eq(ids(D(s).routes).filter((id) => c.routes.includes(id)), c.routes.slice(0, i + 1).sort(), `${c.name}: ${i} topped -> routes 1..${i + 1} open`);
      // falling off, or topping the wrong route, opens nothing
      eq(D(play(s, visit(c.routes[i], { highPoint: 5, falls: 4, goes: 3 }))).routes.has(c.routes[i + 1] || 'x'), false, `${c.routes[i]}: a visit without the anchor opens nothing`);
      s = play(s, top(c.routes[i], i % 2 ? 'worked' : 'redpoint'));
    }
    eq(c.routes.every((id) => D(s).routes.has(id)), true, `${c.name}: every route reachable by topping in order`);
  }
  eq(D(play(E, top('dorico', 'onsight', { firstEver: true }))).routes.has('miele'), false, 'a route only opens the NEXT one of its crag');
  eq(D(play(E, top('risacca'))).routes.has('canne-d-organo'), false, 'routes of a locked crag stay locked whatever the save says');
  // Tramontana: unlocked by topping Canne d'Organo, but the go needs the 70 m rope (the rack says so)
  const steep = play(board(E, [5]), top('risacca'), top('canne-d-organo'));
  const ds = D(steep);
  eq(ds.routes.has('tramontana'), true, "Tramontana opens after Canne d'Organo");
  eq([steep.fit.meters, ds.gear.has('feather')], [42, false], 'straight to Punta Sirena via the board: 42 m climbed, no 70 m rope yet');
  const rec = recommend(ROW.tramontana, ds.gear);
  eq([rec.rope, canStart(rec, ROW.tramontana), loadoutMods(rec, ROW.tramontana).warnings.includes('ropeShort')], ['workhorse', false, true], 'the rope gate: Tramontana cannot start on the 60 m rope');
  const steep2 = play(steep, visit('canne-d-organo', { meters: 18, highPoint: 18 })), d2 = D(steep2), rec2 = recommend(ROW.tramontana, d2.gear);
  eq([d2.gear.has('feather'), rec2.rope, canStart(rec2, ROW.tramontana), loadoutMods(rec2, ROW.tramontana).warnings], [true, 'feather', true, []], '18 m more on rock: the Feather rope, and Tramontana can start');
  // --- fitness (GDD §4) ---
  for (let n = 0; n <= MAX_G + 1; n++) { const g = Array.from({ length: n }, (_, i) => i); eq(D(board(E, g)).power, Math.min(10, Math.max(0, n - 3)), `Power with board grades 0..${n - 1}`); }
  eq(D(board(board(E, [6, 6, 6]), [6], TOMORROW)).power, 1, 'Power counts distinct grades, not sends');
  eq(D(board(E, [0, 1, 2])).power, 0, 'grades under 6a+ give no Power');
  for (const [m, sends, want] of [[0, 0, 0], [39.9, 0, 0], [40, 0, 1], [0, 14, 0], [0, 15, 1], [20, 8, 1], [24, 6, 1], [400, 0, 10], [1e5, 1e4, 10], [200, 75, 10], [120, 30, 5]]) {
    const s = migrate({ v: 1, fit: { meters: m, boardSends: sends } });
    eq(D(s).endurance, want, `Endurance with ${m} m and ${sends} sends = ${want}`);
  }
  const w1 = board(E, [1]), w2 = board(w1, [1]), w3 = board(E, [1, 2]);
  eq([derive(w1, TODAY).warm, derive(w2, TODAY).warm, derive(w3, TODAY).warm], [false, true, true], 'warm-up: two board sends today, in one session or two');
  eq([derive(w2, TOMORROW).warm, derive(w2, undefined).warm, derive(w2, null).warm], [false, false, false], 'warm-up is gone tomorrow (and without a day)');
  eq(derive(board(w2, [1], TOMORROW), TOMORROW).warm, false, 'yesterday\'s sends do not carry over');
  eq([board(w2, [1], TOMORROW).fit.warmDay, board(w2, [1], TOMORROW).fit.warmSends, board(w2, [1], TOMORROW).fit.boardSends], [TOMORROW, 1, 3], 'a new day restarts the count, the total keeps growing');
  eq(board(w2, [], TOMORROW).fit, w2.fit, 'a session without sends changes nothing');
  eq(derive(board(E, [1, 1], 'today'), 'today').warm, false, 'a junk day key never warms up');
  // route ctx for gear.js
  const ctxSave = applyReplicaSend(play(w2, visit('miele', { cruxFalls: [2] })), 'miele', 2).save;
  eq(routeCtx(fz(ctxSave), 'miele', TODAY), { power: 1, endurance: 0, warm: true, beta: { 2: 1 } }, 'routeCtx: fitness of today (the replica send, 6c+, is a point of Power) + the beta of that route');
  eq(routeCtx(ctxSave, 'dorico', TOMORROW), { power: 1, endurance: 0, warm: false, beta: {} }, 'routeCtx: another route, another day');
  near(loadoutMods(DEFAULT_LOADOUT, ROW.miele, routeCtx(ctxSave, 'miele', TODAY)).betaWin[2], 1.05, 'routeCtx feeds loadoutMods');
  eq([firstEver(E, 'miele'), firstEver(ctxSave, 'miele'), firstEver(ctxSave, 'dorico'), firstEver(null, 'x')], [true, false, true, true], 'firstEver: until a go on that route is saved');
}

section('meta: route visits');
{
  const E = emptySave();
  const V = (s, r, routeOf = fakeOf) => applyRouteVisit(fz(s), r, TODAY, routeOf);
  // a first visit, not topped
  const a = V(E, visit('miele', { goes: 3, falls: 4, groundFalls: 1, highPoint: 11.26, meters: 31.3, score: 2100, cruxFalls: [2, 2], firstEver: true }));
  validSave(a.save, 'after a visit'); idem(a.save, 'after a visit');
  eq(a.save.routes.miele, { goes: 3, tops: 0, best: 'none', high: 11.3, falls: 5, score: 2100, cruxFalls: [2], beta: {}, replicaSends: {} }, 'visit: goes, high point (0.1 m), falls (rope + ground), score, crux falls');
  eq([a.save.fit.meters, a.save.seen.ground, a.save.lastVenue, a.save.lastCrag], [31.3, true, 'crag', 'lumera'], 'visit: metres, the ground fall, last venue / crag');
  eq(a.news, [{ kind: 'gear', id: 'flats' }, { kind: 'gear', id: 'stickclip' }, { kind: 'project', id: 'miele', sec: 2 }], 'news: Flats (first go), stick clip (ground fall), the crux she fell in becomes a project');
  ok(a.save !== E && a.save.routes !== E.routes && a.save.fit !== E.fit, 'a new save object');
  // a worse visit changes no best
  const b = V(a.save, visit('miele', { goes: 1, falls: 1, highPoint: 6, meters: 6, score: 300, cruxFalls: [] }));
  eq([b.save.routes.miele.high, b.save.routes.miele.score, b.save.routes.miele.goes, b.save.routes.miele.falls, b.save.routes.miele.cruxFalls, b.save.fit.meters], [11.3, 2100, 4, 6, [2], 37.3], 'high point and score only improve; goes, falls and metres add up');
  eq(b.news, [], 'nothing new, no news');
  // styles: none < worked < redpoint < onsight, never downgraded
  const w = V(b.save, top('miele', 'worked', { falls: 2, cruxFalls: [2] }));
  eq([w.save.routes.miele.best, w.save.routes.miele.tops, w.save.routes.miele.high], ['worked', 1, 20], 'a top with falls is WORKED, and the high point is the anchor');
  eq([kinds(w.news, 'tick'), kinds(w.news, 'route'), kinds(w.news, 'gear')], [[], ['dorico'], ['talons']], 'worked: no tick, but the next route opens (and Miele gives the Talons)');
  const rp = V(w.save, top('miele', 'redpoint'));
  eq([rp.save.routes.miele.best, rp.save.routes.miele.tops], ['redpoint', 2], 'a later clean go is a REDPOINT');
  eq([rp.save.fit.meters >= RULES.featherM, w.save.fit.meters < RULES.featherM], [true, true], 'that go also takes her past 60 m on rock');
  eq(rp.news, [{ kind: 'tick', id: 'miele', style: 'redpoint' }, { kind: 'gear', id: 'feather' }, { kind: 'gear', id: 'fine' }], 'redpoint: a tick, then gear in rack order (the thin rope at 60 m, the fine chalk for the first tick)');
  const again = V(rp.save, top('miele', 'redpoint'));
  eq([again.save.routes.miele.best, again.news], ['redpoint', []], 'the same style again is no news');
  const down = V(rp.save, top('miele', 'worked', { falls: 3 }));
  eq([down.save.routes.miele.best, down.save.routes.miele.tops, down.news], ['redpoint', 3, []], 'the best style never goes down');
  const cheat = V(rp.save, top('miele', 'onsight', { firstEver: true }));
  eq([cheat.save.routes.miele.best, kinds(cheat.news, 'tick')], ['redpoint', []], 'an onsight is only believed on the first visit ever');
  // onsight: first visit, once per route
  const os = V(E, top('fico-secco', 'onsight', { firstEver: true }));
  eq([os.save.routes['fico-secco'].best, os.news[0]], ['onsight', { kind: 'tick', id: 'fico-secco', style: 'onsight' }], 'ONSIGHT on the first visit');
  eq(V(os.save, top('fico-secco', 'redpoint')).save.routes['fico-secco'].best, 'onsight', 'and it stays an onsight forever');
  eq(V(E, top('fico-secco', 'onsight', { firstEver: false })).save.routes['fico-secco'].best, 'redpoint', 'firstEver: false turns an onsight into a redpoint');
  // a first visit that tops on its third go after falls, then news of everything at once
  const big = V(applyBoardSession(E, { sends: [3], dayKey: TODAY }).save, top('prima-luce', 'worked', { goes: 3, falls: 2, meters: 26 }));
  eq(big.news, [{ kind: 'route', id: 'fico-secco' }, { kind: 'gear', id: 'flats' }, { kind: 'gear', id: 'stickclip' }, { kind: 'project', id: 'prima-luce', sec: FAKE['prima-luce'].secs.findIndex((s) => s.crux) }], 'news order: crag, routes, gear, projects (a top leaves its crux on the board)');
  // the crag: two tops open it, its first route is implied by the crag
  const crag = V(big.save, top('fico-secco', 'worked'));
  eq([kinds(crag.news, 'crag'), kinds(crag.news, 'route'), kinds(crag.news, 'gear')], [['sirena'], ['miele'], ['kneepad']], 'the second Val Lumera top: Punta Sirena, Miele, the kneepad (Risacca comes with the crag)');
  // topped / style disagreeing, missing fields, junk
  eq(V(E, visit('miele', { topped: true, style: 'none' })).save.routes.miele.best, 'worked', 'topped without a style is worked');
  eq(V(E, visit('miele', { topped: false, style: 'redpoint' })).save.routes.miele.tops, 1, 'a style means a top');
  eq(V(E, fz({ routeId: 'miele' })).save.routes.miele, { goes: 1, tops: 0, best: 'none', high: 0, falls: 0, score: 0, cruxFalls: [], beta: {}, replicaSends: {} }, 'a bare result counts as one go');
  eq(V(E, visit('miele', { highPoint: 999, meters: 1e9, falls: -3, score: 1e15, goes: 1e9 })).save.routes.miele.high, 20, 'the high point cannot pass the anchor');
  ok(V(E, visit('miele', { highPoint: 999, meters: 1e9, goes: 1e9 })).save.fit.meters <= 20 * 99 * 3, 'metres per visit are bounded');
  eq(V(E, visit('miele', { highPoint: 12 , meters: undefined })).save.fit.meters, 12, 'metres default to the high point');
  for (const junk of [undefined, null, 7, 'top', [], {}, { routeId: 'monte-bianco', topped: true }, { routeId: null }]) {
    const r = noThrow(() => applyRouteVisit(E, junk, TODAY, fakeOf), `applyRouteVisit(${JSON.stringify(junk)})`);
    if (r) eq([r.save, r.news, r.save !== E], [E, [], true], `applyRouteVisit(${JSON.stringify(junk)}): the save unchanged (a copy), no news`);
  }
  // routes in the save keep the table order whatever order they were climbed in
  eq(Object.keys(V(V(V(E, visit('dorico')).save, visit('prima-luce')).save, visit('miele')).save.routes), ['prima-luce', 'miele', 'dorico'], 'route records are kept in route-table order');
  // projects: with the Route a top lists every crux, without it only what she fell in or trained
  const topOnly = applyRouteVisit(fz(E), top('dorico', 'onsight', { firstEver: true }), TODAY); // no Route source
  eq([derive(topOnly.save, TODAY).projects, kinds(topOnly.news, 'project')], [[], []], 'without a Route source a clean top lists no project');
  const cruxes = FAKE.dorico.secs.map((s, i) => (s.crux ? i : -1)).filter((i) => i >= 0);
  eq(derive(topOnly.save, TODAY, fakeOf).projects, cruxes.map((sec) => ({ routeId: 'dorico', sec, pips: 0, grade: Math.min(MAX_G, FAKE.dorico.secs[sec].g + 1) })), 'with the Route: every crux of a topped route, one grade step up');
  eq(derive(a.save, TODAY).projects, [{ routeId: 'miele', sec: 2, pips: 0, grade: ROW.miele.grade + 1 }], 'without the Route: the crux she fell in, at the route grade + 1');
  eq(derive(a.save, TODAY, () => { throw new Error('route.js is broken'); }).projects, derive(a.save, TODAY).projects, 'a Route source that throws is ignored');
  eq(derive(V(E, visit('miele', { cruxFalls: [40] })).save, TODAY, fakeOf).projects, [], 'a section the route does not have is not a project');
  eq(derive(V(E, visit('tramontana', { cruxFalls: [4] })).save, TODAY).projects[0].grade, 10, 'project grade: one step above 7b+');
}

section('meta: replica sends');
{
  const E = emptySave();
  const fell = applyRouteVisit(E, visit('dorico', { cruxFalls: [4], falls: 1 }), TODAY, fakeOf).save;
  let s = fell;
  const pips = [], sends = [], news = [];
  for (let i = 0; i < 5; i++) { const r = applyReplicaSend(fz(s), 'dorico', 4, undefined, fakeOf); s = r.save; pips.push(s.routes.dorico.beta[4]); sends.push(s.routes.dorico.replicaSends[4]); news.push(r.news); validSave(s, `replica send ${i + 1}`); }
  eq(pips, [1, 2, 3, 3, 3], 'beta pips: one per send, 3 at most');
  eq(sends, [1, 2, 3, 4, 5], 'replica sends keep counting');
  eq(news, [[{ kind: 'pip', id: 'dorico', sec: 4, pips: 1 }, { kind: 'crag', id: 'sirena' }, { kind: 'gear', id: 'talons' }, { kind: 'gear', id: 'kneepad' }], [{ kind: 'pip', id: 'dorico', sec: 4, pips: 2 }, { kind: 'gear', id: 'brush' }], [{ kind: 'pip', id: 'dorico', sec: 4, pips: 3 }], [], []], 'news: a pip per send up to 3; the replica (7a+) is a board send of that grade (a board best of 6c+: Punta Sirena, Talons, kneepad); the brush at 2 sends');
  eq(derive(s, TODAY, fakeOf).projects, [{ routeId: 'dorico', sec: 4, pips: 3, grade: 7 }], 'the project shows its pips');
  eq([s.fit.boardGrades, s.fit.boardSends, s.fit.warmSends, derive(s, TODAY).power], [[7], 0, 0, 1], 'a replica send counts for Power; boardSends / warm-up are left to applyBoardSession (no double count)');
  eq(applyReplicaSend(fell, 'dorico', 4, 9).save.fit.boardGrades, [9], 'the grade of the problem actually sent can be passed in');
  eq(applyReplicaSend(fell, 'dorico', '4').save.routes.dorico.beta, { 4: 1 }, 'a section index may come as a string (a dataset attribute)');
  const both = applyBoardSession(applyReplicaSend(fell, 'dorico', 4, 7).save, { sends: [7], dayKey: TODAY }).save;
  eq([both.fit.boardGrades, both.fit.boardSends, both.fit.warmSends], [[7], 1, 1], 'replica send + board session of the same problem: counted once');
  // a replica of a route without a record yet (should not happen, must not break)
  const cold = applyReplicaSend(E, 'miele', 2);
  validSave(cold.save, 'replica send on an untouched route'); eq(cold.save.routes.miele.beta, { 2: 1 }, 'a record is made');
  eq(kinds(cold.news, 'project'), ['miele'], 'and it is a project from now on');
  for (const [rid, sec] of [['monte-bianco', 2], ['miele', -1], ['miele', 2.5], ['miele', 'x'], ['miele', 64], ['miele', null], [null, 0], [undefined, undefined]]) {
    const r = noThrow(() => applyReplicaSend(fell, rid, sec), `applyReplicaSend(${rid}, ${sec})`);
    if (r) eq([r.save, r.news], [fell, []], `applyReplicaSend(${rid}, ${sec}): nothing happens`);
  }
  // board sessions
  const bs = applyBoardSession(fz(E), fz({ sends: [3, 4, 4, 5, 99, -1, 2.5, '6', null], flashes: 2, dayKey: TODAY }));
  eq([bs.save.fit.boardGrades, bs.save.fit.boardSends, bs.save.fit.warmSends, bs.save.lastVenue], [[3, 4, 5], 4, 4, 'board'], 'board session: distinct grades, every valid send counted, junk ignored');
  eq(bs.news, [{ kind: 'crag', id: 'sirena' }, { kind: 'gear', id: 'talons' }, { kind: 'gear', id: 'liquid' }, { kind: 'gear', id: 'kneepad' }], 'board session news: the crag, then gear in rack order');
  for (const junk of [undefined, null, 7, 'x', [], {}, { sends: 'many' }, { sends: null, dayKey: 5 }]) { const r = noThrow(() => applyBoardSession(E, junk), `applyBoardSession(${JSON.stringify(junk)})`); if (r) eq([r.save, r.news], [E, []], `applyBoardSession(${JSON.stringify(junk)}): nothing happens`); }
  eq(applyBoardSession(applyRouteVisit(E, visit('miele'), TODAY).save, { sends: [], dayKey: TODAY }).save.lastVenue, 'board', 'the last venue follows what was played');
  // helpers
  const owned = applyRouteVisit(E, visit('miele'), TODAY).save; // flats unlocked
  eq(setLoadout(fz(owned), fz({ shoes: 'flats', rope: 'feather', draws: 5, chalk: 'fine', extra: 'brush' })).loadout, { ...DEFAULT_LOADOUT, shoes: 'flats', draws: 5 }, 'setLoadout keeps what is unlocked and drops the rest');
  ok(setLoadout(owned, DEFAULT_LOADOUT) !== owned, 'setLoadout returns a new save');
  eq([setLast(fz(E), 'crag', 'sirena').lastVenue, setLast(E, 'crag', 'sirena').lastCrag, setLast(bs.save, 'crag', 'sirena').lastCrag, setLast(bs.save, 'moon', 'x').lastVenue], ['crag', 'lumera', 'sirena', 'board'], 'setLast: the venue, and the crag only when it is open');
}

section('meta: careers');
{
  // random careers: whatever happens, in whatever order, nothing ever locks again, every save is
  // canonical, and the news list is exactly what changed
  const NEWS_KINDS = ['gear', 'route', 'crag', 'tick', 'project', 'pip'];
  let events = 0, complete = 0;
  const problems = [];
  const note = (m, x) => { if (problems.length < 5) problems.push(m + (x === undefined ? '' : ' ' + JSON.stringify(x))); };
  for (let c = 0; c < 40; c++) {
    const rnd = mulberry32(977 + c * 7919), pick = (a) => a[Math.floor(rnd() * a.length)];
    const legacy = c % 4 === 0 ? { bestG: Math.floor(rnd() * 9) - 1 } : undefined;
    let s = emptySave(legacy), day = 0, d = derive(s, 'x', fakeOf);
    const skill = 0.25 + rnd() * 0.7; // how often a go tops
    const dayKey = () => `2026-11-${String(1 + (day % 28)).padStart(2, '0')}`;
    for (let step = 0; step < 260; step++) {
      const r = rnd();
      let res;
      if (r < 0.06) day++;
      if (r < 0.3) {
        const n = Math.floor(rnd() * 5), g0 = Math.floor(rnd() * 7);
        res = applyBoardSession(fz(s), fz({ sends: Array.from({ length: n }, (_, i) => Math.min(MAX_G, g0 + i)), flashes: Math.floor(rnd() * n), dayKey: dayKey() }));
      } else if (r < 0.42 && d.projects.length) {
        const p = pick(d.projects);
        res = applyReplicaSend(fz(s), p.routeId, p.sec, rnd() < 0.5 ? p.grade : undefined, fakeOf);
      } else {
        // mostly an open route, sometimes any route (the save must hold whatever it is fed)
        const id = rnd() < 0.9 ? pick([...d.routes]) : pick(ROUTE_TABLE).id, row = routeRow(id), route = FAKE[id];
        const first = !s.routes[id] || s.routes[id].goes === 0, goes = 1 + Math.floor(rnd() * 3), topped = rnd() < skill;
        const clean = topped && rnd() < 0.5, style = !topped ? 'none' : !clean ? 'worked' : first && goes === 1 ? 'onsight' : rnd() < 0.1 ? 'onsight' : 'redpoint';
        const falls = clean ? 0 : Math.floor(rnd() * 5), high = topped ? row.length : Math.round(rnd() * row.length * 10) / 10;
        const cruxes = route.secs.map((x, i) => (x.crux ? i : -1)).filter((i) => i >= 0);
        res = applyRouteVisit(fz(s), visit(id, { style, topped, clean, highPoint: high, goes, falls, groundFalls: rnd() < 0.08 ? 1 : 0, meters: Math.round((high + rnd() * row.length * (goes - 1)) * 10) / 10, score: Math.floor(rnd() * 9000), cruxFalls: falls ? cruxes.filter(() => rnd() < 0.6) : [], firstEver: first }), dayKey(), fakeOf);
      }
      events++;
      const s2 = res.save, d2 = derive(s2, dayKey(), fakeOf);
      const p = saveProblems(s2);
      if (p.length) note('not canonical: ' + p.join('; '));
      if (!isDeepStrictEqual(migrate(clone(s2), legacy), s2)) note('migrate changed a save the module produced', s2);
      // monotonic: unlocks, fitness, and every "best" of every route
      if (!superset(d2.gear, d.gear) || !superset(d2.routes, d.routes) || !superset(d2.crags, d.crags)) note('something locked again', { before: [ids(d.gear), ids(d.routes), ids(d.crags)], after: [ids(d2.gear), ids(d2.routes), ids(d2.crags)] });
      if (d2.power < d.power || d2.endurance < d.endurance) note('fitness went down');
      if (!d.projects.every((a) => d2.projects.some((b) => b.routeId === a.routeId && b.sec === a.sec && b.pips >= a.pips))) note('a project disappeared or lost pips');
      for (const id of Object.keys(s.routes)) {
        const a = s.routes[id], b = s2.routes[id];
        if (!b || rank(b.best) < rank(a.best) || b.high < a.high || b.tops < a.tops || b.goes < a.goes || b.falls < a.falls || b.score < a.score || !a.cruxFalls.every((k) => b.cruxFalls.includes(k))) note('a route record went backwards', { id, a, b });
      }
      if (s2.fit.meters < s.fit.meters || s2.fit.boardSends < s.fit.boardSends || !s.fit.boardGrades.every((g) => s2.fit.boardGrades.includes(g))) note('fit went backwards');
      // the news is exactly the difference
      const diff = (a, b) => ids(new Set([...b].filter((x) => !a.has(x))));
      const newCrags = diff(d.crags, d2.crags), implied = newCrags.map((id) => CRAGS.find((x) => x.id === id).routes[0]);
      if (!isDeepStrictEqual(kinds(res.news, 'gear').sort(), diff(d.gear, d2.gear))) note('gear news != new gear', res.news);
      if (!isDeepStrictEqual(kinds(res.news, 'crag').sort(), newCrags)) note('crag news != new crags', res.news);
      if (!isDeepStrictEqual(kinds(res.news, 'route').sort(), diff(d.routes, d2.routes).filter((id) => !implied.includes(id)))) note('route news != new routes', res.news);
      const key = (x) => x.routeId + ':' + x.sec, had = new Set(d.projects.map(key));
      if (!isDeepStrictEqual(res.news.filter((n) => n.kind === 'project').map((n) => n.id + ':' + n.sec).sort(), d2.projects.map(key).filter((k) => !had.has(k)).sort())) note('project news != new projects', res.news);
      for (const n of res.news) {
        if (!NEWS_KINDS.includes(n.kind) || typeof n.id !== 'string') note('odd news item', n);
        if (n.kind === 'tick' && !(['redpoint', 'onsight'].includes(n.style) && s2.routes[n.id].best === n.style && rank(n.style) > rank((s.routes[n.id] || { best: 'none' }).best))) note('a tick that is not a better tick', n);
        if (n.kind === 'pip' && !(s2.routes[n.id].beta[n.sec] === n.pips && n.pips === ((s.routes[n.id] || { beta: {} }).beta[n.sec] || 0) + 1)) note('a pip that is not one more pip', n);
      }
      for (const id of Object.keys(s2.routes)) if (rank(s2.routes[id].best) > rank((s.routes[id] || { best: 'none' }).best) && rank(s2.routes[id].best) >= 2 && !res.news.some((n) => n.kind === 'tick' && n.id === id)) note('a better tick without news', id);
      s = s2; d = d2;
    }
    if (ALL_GEAR.every((id) => d.gear.has(id)) && ROUTE_TABLE.every((r) => d.routes.has(r.id)) && CRAGS.every((x) => d.crags.has(x.id))) complete++;
  }
  ok(problems.length === 0, `${events} random career events: canonical saves, monotonic unlocks and bests, news = what changed`, problems);
  ok(complete >= 20, `most of 40 random careers end with everything unlocked (${complete})`);

  // one scripted career, a new player with no board history, with the unlock moments spelled out
  const steps = [];
  let s = emptySave();
  const log = (what, r) => { steps.push({ what, news: r.news.map((n) => n.kind + ':' + n.id + (n.style ? ':' + n.style : '') + (n.sec !== undefined ? ':' + n.sec : '')) }); s = r.save; };
  const crux = (id) => FAKE[id].secs.findIndex((x) => x.crux);
  log('prima-luce: a go, a fall low down', applyRouteVisit(s, visit('prima-luce', { highPoint: 4, meters: 4, falls: 1, firstEver: true }), TODAY, fakeOf));
  log('prima-luce: worked', applyRouteVisit(s, top('prima-luce', 'worked', { falls: 1, cruxFalls: [crux('prima-luce')] }), TODAY, fakeOf));
  log('board: three sends', applyBoardSession(s, { sends: [0, 1, 2], dayKey: TODAY }));
  log('prima-luce: redpoint', applyRouteVisit(s, top('prima-luce', 'redpoint'), TODAY, fakeOf));
  log('fico-secco: onsight', applyRouteVisit(s, top('fico-secco', 'onsight', { firstEver: true }), TOMORROW, fakeOf));
  log('miele: three goes, falls in the crux', applyRouteVisit(s, visit('miele', { goes: 3, falls: 5, highPoint: 14, meters: 34, cruxFalls: [crux('miele')], firstEver: true }), TOMORROW, fakeOf));
  log('replica: miele crux, first send', applyReplicaSend(s, 'miele', crux('miele'), undefined, fakeOf));
  log('replica: miele crux, second send', applyReplicaSend(s, 'miele', crux('miele'), undefined, fakeOf));
  log('miele: redpoint', applyRouteVisit(s, top('miele', 'redpoint'), TOMORROW, fakeOf));
  log('dorico: worked', applyRouteVisit(s, top('dorico', 'worked', { falls: 3 }), TOMORROW, fakeOf));
  log('risacca: worked', applyRouteVisit(s, top('risacca', 'worked', { falls: 2 }), TOMORROW, fakeOf));
  log("canne-d-organo: worked", applyRouteVisit(s, top('canne-d-organo', 'worked', { falls: 4 }), TOMORROW, fakeOf));
  log('tramontana: worked', applyRouteVisit(s, top('tramontana', 'worked', { falls: 4 }), TOMORROW, fakeOf));
  const c = crux, want = [
    ['gear:flats'],
    ['route:fico-secco', 'gear:stickclip', `project:prima-luce:${c('prima-luce')}`],
    ['gear:liquid'],
    ['tick:prima-luce:redpoint', 'gear:fine'],
    ['tick:fico-secco:onsight', 'crag:sirena', 'route:miele', 'gear:kneepad', `project:fico-secco:${c('fico-secco')}`],
    ['gear:feather', `project:miele:${c('miele')}`],
    ['pip:miele:' + c('miele'), 'gear:talons'],
    ['pip:miele:' + c('miele'), 'gear:brush'],
    ['tick:miele:redpoint', 'route:dorico'],
    [`project:dorico:${c('dorico')}`],
    ['route:canne-d-organo', `project:risacca:${c('risacca')}`],
    ['route:tramontana', `project:canne-d-organo:${c('canne-d-organo')}`],
    [`project:tramontana:${c('tramontana')}`],
  ];
  steps.forEach((st, i) => eq(st.news, want[i], `career step ${i + 1} (${st.what})`));
  const end = derive(s, TOMORROW, fakeOf);
  eq([ids(end.gear), ids(end.routes), ids(end.crags)], [[...ALL_GEAR].sort(), ROUTE_TABLE.map((r) => r.id).sort(), CRAGS.map((x) => x.id).sort()], 'the career ends with every item, route and crag unlocked');
  eq(end.projects.length, ROUTE_TABLE.length, 'and a project on the board for every route topped');
  eq(end.projects.find((p) => p.routeId === 'miele').pips, 2, 'with the pips she earned');
  validSave(s, 'the career save'); idem(s, 'the career save');
  if (VERBOSE) for (const st of steps) console.log('   ', st.what.padEnd(44), st.news.join(', '));
}

// =====================================================================================
// 3. replica.js
// =====================================================================================
const REF_KEYS = Object.keys(generateProblem(BOARD, 4, 1));
const boardById = Object.fromEntries(BOARD.map((h) => [h.id, h]));
// a bot with perfect timing: can the problem be topped at all?
function topsIt(p) {
  const S = { boardById, latency: 0, attemptNo: 1, combo: 0, calibrate() {} };
  const A = new Attempt(S, p);
  let t = 0;
  A.update(t);
  for (let guard = 0; guard < 400 && !A.done; guard++) {
    if (A.state === 'flight') t = A.flight.dp; else if (A.state === 'feet') t = A.feet.dp; else if (A.state === 'match') t = Math.max(t, A.match.dp); else t += 0.2;
    A.press(t);
  }
  return A.state === 'top';
}
// the generator's own rules, re-checked on the result
function problemProblems(p) {
  const out = [], H = (id) => boardById[id];
  if (!H(p.start.L) || !H(p.start.R)) return ['start holds'];
  let L = H(p.start.L), R = H(p.start.R);
  if (p.stances.length !== p.moves.length + 1) out.push('stances');
  p.moves.forEach((m, i) => {
    const from = m.hand === 'L' ? L : R, other = m.hand === 'L' ? R : L, to = H(m.to);
    if (!to || to.type === 'chip' || to.kick) return out.push('hand on a foot hold');
    if (m.from !== from.id) out.push('move ' + i + ' leaves from the wrong hold');
    const d = Math.hypot(to.x - from.x, to.y - from.y);
    if (Math.abs(d - m.d) > 1e-9 || d > 1.05 + 1e-9) out.push('reach of move ' + i);
    if (Math.hypot(to.x - other.x, to.y - other.y) > 1.2 + 1e-9) out.push('span of move ' + i);
    if (m.hand === 'L' ? to.x > other.x + 0.1 + 1e-9 : to.x < other.x - 0.1 - 1e-9) out.push('crossed hands at move ' + i);
    if (m.finish !== (i === p.moves.length - 1)) out.push('finish flag of move ' + i);
    if (m.hand === 'L') L = to; else R = to;
  });
  if (p.roles[p.start.L] !== 'start' || p.roles[p.moves[p.moves.length - 1].to] !== 'finish') out.push('roles');
  return out;
}
const agree = (A, B, f) => { const n = Math.min(A.length, B.length); let k = 0; for (let i = 0; i < n; i++) if (f(A[i]) === f(B[i])) k++; return n ? k / n : 0; };

function replicaChecks(label, routeOf, strict) {
  const rows = [];
  let worstMs = 0;
  for (const row of ROUTE_TABLE) {
    let route;
    try { route = fz(routeOf(row.id)); } catch (e) { ok(!strict, `${label} ${row.id}: the route source threw`, String(e)); continue; }
    const secs = route.secs.map((s, i) => (s.crux ? i : -1)).filter((i) => i >= 0);
    ok(secs.length >= 1 && secs.length <= 2, `${label} ${row.id}: 1-2 crux sections`, secs);
    for (const sec of secs) {
      const tag = `${label} ${row.id} sec ${sec}`, S = route.secs[sec];
      const t0 = performance.now();
      const p = noThrow(() => cruxReplica(BOARD, route, sec), `${tag}: cruxReplica`);
      const cold = performance.now() - t0;
      if (!p) continue;
      // shape: generateProblem() output + replica + its own name
      eq(Object.keys(p), [...REF_KEYS, 'replica'], `${tag}: the keys of generateProblem() + replica`);
      eq(p.replica, { routeId: row.id, sec }, `${tag}: replica says where it comes from`);
      eq(p.grade, Math.min(MAX_G, S.g + 1), `${tag}: one grade step above the crux (${GRADES[S.g].f} -> ${GRADES[Math.min(MAX_G, S.g + 1)].f})`);
      eq(p.angle, gradeParams(p.grade).angle, `${tag}: at the board angle of its grade`);
      ok(typeof p.name === 'string' && p.name.startsWith(route.name + ' · crux') && p.nameIdx === null, `${tag}: named after the route ("${p.name}"), no generated-name index`);
      eq(p.name, route.name + ' · crux' + (secs.length > 1 ? ' ' + (secs.indexOf(sec) + 1) : ''), `${tag}: the name`);
      // valid: it IS a generator problem, obeys the generator's rules, and can be topped
      const ref = generateProblem(BOARD, p.grade, p.seed);
      eq({ ...p, name: ref.name, nameIdx: ref.nameIdx, replica: undefined }, { ...ref, replica: undefined }, `${tag}: exactly generateProblem(board, grade, seed)`);
      eq(problemProblems(p), [], `${tag}: obeys the generator's rules`);
      ok(topsIt(p), `${tag}: a perfect bot tops it`);
      // deterministic: again (memo), and from scratch on an equal but distinct route object
      eq(cruxReplica(BOARD, route, sec), p, `${tag}: same answer the second time`);
      ok(cruxReplica(BOARD, route, sec) !== p && cruxReplica(BOARD, route, sec).moves !== p.moves, `${tag}: a fresh object every call`);
      const times = [];
      for (let k = 0; k < 3; k++) {
        const copy = fz(clone(route)), t1 = performance.now(), q = cruxReplica(BOARD, copy, sec);
        times.push(performance.now() - t1);
        if (k === 0) eq(q, p, `${tag}: same answer from scratch on a copy of the route`);
      }
      eq(cruxReplica(fz(makeBoard()), fz(clone(route)), sec), p, `${tag}: same answer on another copy of the board`);
      times.sort((a, b) => a - b);
      worstMs = Math.max(worstMs, times[1]);
      ok(times[1] < 50, `${tag}: the search takes under 50 ms (median of 3: ${times[1].toFixed(1)} ms, first call ${cold.toFixed(1)} ms)`);
      // close: the winner of the search against a control sample of other seeds at the same grade
      const info = replicaSearch(BOARD, route, sec);
      const target = signature(route.holds, route.moves.slice(S.i0, S.i1 + 1).filter((m) => !m.auto)), got = signature(BOARD, p.moves);
      near(sigDistance(target, got), info.dist, `${tag}: replicaSearch reports the distance of the winner`, 1e-12);
      // (info.seed is the seed to ASK generateProblem for; the problem's own `seed` is the one the generator settled on)
      eq([info.grade, info.sec, info.tried], [p.grade, sec, REPLICA.seeds], `${tag}: replicaSearch agrees with the replica`);
      eq(generateProblem(BOARD, info.grade, info.seed), ref, `${tag}: generateProblem(board, grade, seed) of replicaSearch is the replica`);
      const ctl = [];
      for (let k = 0; k < 240; k++) ctl.push(sigDistance(target, signature(BOARD, generateProblem(BOARD, p.grade, 1000003 + k * 7907).moves)));
      ctl.sort((a, b) => a - b);
      const p10 = ctl[24], med = ctl[120];
      ok(info.dist <= p10, `${tag}: closer to the crux than 90% of random problems of that grade (${info.dist.toFixed(2)} vs p10 ${p10.toFixed(2)})`);
      ok(info.dist <= 0.82 * med, `${tag}: clearly closer than the median problem (${info.dist.toFixed(2)} vs ${med.toFixed(2)})`);
      ok(Math.abs(got.length - target.length) <= 2, `${tag}: about as many moves as the crux (${got.length} vs ${target.length})`);
      rows.push({ id: row.id, sec, from: GRADES[S.g].f, to: GRADES[p.grade].f, angle: p.angle, n: target.length, m: got.length, dist: info.dist, p10, med, hand: agree(target, got, (x) => x.hand), type: agree(target, got, (x) => x.type), dyno: agree(target, got, (x) => x.dyno), ms: times[1], seed: p.seed });
    }
    // a section that is not there, or a link: still a replica (of the crux), never a crash
    for (const odd of [undefined, -1, 999, 2.5, 'x', route.secs.findIndex((s) => s.link)]) {
      const q = noThrow(() => cruxReplica(BOARD, route, odd), `${label} ${row.id}: cruxReplica(sec ${odd})`);
      if (q) ok(route.secs[q.replica.sec] && !route.secs[q.replica.sec].link && problemProblems(q).length === 0, `${label} ${row.id}: asked for section ${odd}, got a replica of a timed section`, q.replica);
    }
  }
  if (rows.length) {
    const mean = (k) => rows.reduce((a, r) => a + r[k], 0) / rows.length;
    ok(mean('hand') >= 0.6, `${label}: the replicas follow the hand order of the cruxes (${(100 * mean('hand')).toFixed(0)}% of moves on average)`);
    ok(mean('dyno') >= 0.6, `${label}: and their dynos (${(100 * mean('dyno')).toFixed(0)}%)`);
    ok(mean('dist') <= 0.8 * mean('med'), `${label}: mean distance ${mean('dist').toFixed(2)} vs ${mean('med').toFixed(2)} for the median random problem`);
  }
  return { rows, worstMs };
}

section('replica: fake routes');
const repFake = replicaChecks('fake', fakeRoute, true);
{
  // the distance itself
  const rA = FAKE.miele, sA = rA.secs.find((s) => s.crux), sigA = signature(rA.holds, rA.moves.slice(sA.i0, sA.i1 + 1));
  eq(sigDistance(sigA, sigA), 0, 'a signature is at distance 0 from itself');
  ok(sigA.length === sA.i1 - sA.i0 + 1 && sigA.every((m) => (m.hand === 'L' || m.hand === 'R') && Number.isFinite(m.dx) && Number.isFinite(m.dy) && typeof m.type === 'string' && typeof m.dyno === 'boolean' && typeof m.cut === 'boolean'), 'signature: hand, dx, dy, hold type, dyno, feet cut per move');
  const sigB = signature(BOARD, generateProblem(BOARD, 5, 99).moves);
  near(sigDistance(sigA, sigB), sigDistance(sigB, sigA), 'the distance is symmetric', 1e-12);
  ok(sigDistance(sigA, sigB) > 0, 'different climbing is at a distance');
  const flip = sigA.map((m) => ({ ...m, hand: m.hand === 'L' ? 'R' : 'L' })), harder = sigA.map((m) => ({ ...m, type: m.type === 'jug' ? 'sloper' : 'jug' })), dyn = sigA.map((m, i) => ({ ...m, dyno: i === 2 ? !m.dyno : m.dyno }));
  near(sigDistance(sigA, flip), REPLICA.wHand, 'the other hand on every move costs wHand per move', 1e-12);
  ok(sigDistance(sigA, harder) > sigDistance(sigA, dyn) && sigDistance(sigA, dyn) > 0, 'other hold types and a dyno out of place both count');
  near(sigDistance(sigA, sigA.slice(1)), REPLICA.wSkip / sigA.length, 'a missing move costs wSkip, spread over the longer run', 1e-12);
  eq(sigDistance([], []), 0, 'two empty runs are the same');
}

// =====================================================================================
// 4. with the real routes (src/route.js), when they are there
// =====================================================================================
let repReal = null, realRan = false;
section('real routes');
if (!generateRoute) {
  ok(!REAL, 'src/route.js is required with --real', realNote);
} else {
  let usable = true;
  const R = {};
  for (const row of ROUTE_TABLE) {
    try { R[row.id] = fz(generateRoute(row.id)); } catch (e) { usable = false; realNote = `generateRoute('${row.id}') threw: ${String(e && e.message || e).split('\n')[0]}`; break; }
    const r = R[row.id];
    if (!(r && Array.isArray(r.secs) && Array.isArray(r.moves) && Array.isArray(r.holds) && Array.isArray(r.bolts) && r.start)) { usable = false; realNote = `generateRoute('${row.id}') is not a Route yet`; break; }
  }
  if (!usable) ok(!REAL, 'the real routes are required with --real', realNote);
  else {
    realRan = true;
    const realOf = (id) => R[id];
    repReal = replicaChecks('real', realOf, REAL);
    for (const row of ROUTE_TABLE) {
      const r = R[row.id], tag = `real ${row.id}`;
      // the rack readouts from the real bolts and rests
      const full = readouts({ ...DEFAULT_LOADOUT, draws: DRAWS_MAX }, ROW[row.id], {}, r), est = readouts({ ...DEFAULT_LOADOUT, draws: DRAWS_MAX }, ROW[row.id]);
      ok(full.worstFall >= 2 && full.worstFall <= 9, `${tag}: worst fall with every bolt clipped (${full.worstFall} m)`);
      ok(Math.abs(full.worstFall - est.worstFall) <= 2.5, `${tag}: the row estimate (${est.worstFall} m) is near the real reading (${full.worstFall} m)`);
      ok(full.groundZone >= 2 && full.groundZone <= 3.6, `${tag}: first hanger at ${full.groundZone} m`);
      // the same reading through the rules' own helpers (route.js waistAt / fallFrom / worstFall): the
      // waist model, the fall formula, the first-clip model and the clip stances gear.js assumes
      if (RT && typeof RT.fallFrom === 'function' && typeof RT.waistAt === 'function' && typeof RT.worstFall === 'function' && RT.ROUTE_TUNE) {
        const n = r.moves.length, r1 = (v) => Math.round(v * 10) / 10;
        const pass = (m, k) => { // a go that hangs k draws, lowest bolts first, each at its last stance, rope in hand
          let worst = { dist: 0, ground: false }, last = m.preclip ? 0 : -1, used = m.preclip ? 1 : 0, next = last + 1;
          const see = (f) => { if (f.dist > worst.dist) worst = f; };
          for (let st = 0; st <= n; st++) {
            for (; next < r.bolts.length; next++) {
              const b = r.bolts[next];
              if (st < (b.auto ? b.resume : b.clipLast)) break;
              if (used >= k) continue;
              if (!b.auto && last >= 0) see(RT.fallFrom(r, st, last, m, true));
              last = next; used++;
            }
            if (last >= 0 && !(RT.isLinkStance ? RT.isLinkStance(r, st) : r.moves[st] && r.moves[st].auto)) see(RT.fallFrom(r, st, last, m, false));
          }
          return worst;
        };
        for (const lo of [{ ...DEFAULT_LOADOUT, draws: DRAWS_MAX }, { ...DEFAULT_LOADOUT, draws: DRAWS_MAX, rope: 'feather' }, { ...DEFAULT_LOADOUT, draws: Math.max(DRAWS_MIN, row.bolts - 1) }, { ...DEFAULT_LOADOUT, draws: DRAWS_MIN, rope: 'feather' }, { ...DEFAULT_LOADOUT, draws: DRAWS_MAX, extra: 'stickclip' }]) {
          const m = loadoutMods(lo, ROW[row.id]), got = readouts(lo, ROW[row.id], {}, r), what = `${lo.rope}, ${lo.draws} draws${lo.extra ? ', ' + lo.extra : ''}`;
          let ref = null;
          for (let k = Math.min(lo.draws, r.bolts.length); k >= 1; k--) { const f = pass(m, k); if (!ref || f.dist < ref.dist) ref = f; }
          eq([got.worstFall, got.worstGround], [r1(ref.dist), ref.ground], `${tag}: worst fall = the longest route.js fallFrom() of a go that clips late (${what})`);
          // route.js worstFall() is the same go without the rope in her hand (and it also counts link stances)
          const w = RT.worstFall(r, m);
          ok(Math.abs(got.worstFall - w.dist) <= RT.ROUTE_TUNE.clipSlack + 0.6, `${tag}: within the clip slack of route.js worstFall() (${got.worstFall} vs ${w.dist.toFixed(1)} m; ${what})`);
        }
        // first clip: until bolt 1 is clipped every fall is a ground fall (groundZone = its hanger);
        // with the stick clip none of those stances can reach the ground
        eq(full.groundZone, r1(r.bolts[0].y), `${tag}: the ground-fall zone ends at the first hanger`);
        const low = []; for (let st = 0; st <= r.bolts[0].clipLast; st++) low.push(st);
        ok(low.every((st) => RT.fallFrom(r, st, -1, NEUTRAL_MODS).ground), `${tag}: before the first clip every fall ends on the ground`);
        ok(low.every((st) => !RT.fallFrom(r, st, 0, NEUTRAL_MODS).ground && !RT.fallFrom(r, st, 0, { ...NEUTRAL_MODS, stretch: GEAR.feather.stretch }).ground), `${tag}: with bolt 1 pre-clipped none of them does`);
        ok(RT.waistAt(r, 0) < r.bolts[0].y && RT.waistAt(r, r.bolts[0].clipLast) <= r.bolts[0].y + 0.61, `${tag}: she clips bolt 1 with the hanger at or above her waist`);
      }
      // the crux a replica is built from: a timed section (no auto move), 4-7 moves, not the first metres
      for (const S of r.secs.filter((x) => x.crux)) {
        const mv = r.moves.slice(S.i0, S.i1 + 1);
        ok(!S.link && mv.every((m) => !m.auto && r.secs[m.sec] === S) && mv.length >= 4 && mv.length <= 7 && S.g <= row.grade && S.g >= row.grade - 1, `${tag}: crux section shape (timed, ${mv.length} moves, grade ${GRADES[S.g].f})`, S);
      }
      let prev = Infinity;
      for (let d = DRAWS_MIN; d <= DRAWS_MAX; d++) { const w = readouts({ ...DEFAULT_LOADOUT, draws: d }, ROW[row.id], {}, r).worstFall; ok(w <= prev + 1e-9, `${tag}: worst fall never grows with more draws (${d}: ${w} m)`); prev = w; }
      const kb = r.secs.filter((s) => s.rest && s.rest.kind === 'kneebar').length;
      eq(kb, row.kneebars, `${tag}: as many kneebar rests as the table says (the noKneepad warning is read from the table)`);
      eq([full.restsTotal, full.restsUsable], [r.secs.filter((s) => s.rest).length, r.secs.filter((s) => s.rest).length - kb], `${tag}: rests from the real sections`);
      eq(r.bolts.length, row.bolts, `${tag}: as many bolts as the table says (fewDraws is read from the table)`);
      // a top leaves every crux as a project at its exact grade
      const s = applyRouteVisit(emptySave(), top(row.id, 'worked'), TODAY, realOf).save;
      const cruxes = r.secs.map((x, i) => (x.crux ? i : -1)).filter((i) => i >= 0);
      eq(derive(s, TODAY, realOf).projects, cruxes.map((sec) => ({ routeId: row.id, sec, pips: 0, grade: Math.min(MAX_G, r.secs[sec].g + 1) })), `${tag}: a top leaves its crux${cruxes.length > 1 ? 'es' : ''} on the board`);
      for (const sec of cruxes) eq(cruxReplica(BOARD, r, sec).grade, derive(s, TODAY, realOf).projects.find((p) => p.sec === sec).grade, `${tag} sec ${sec}: the project grade is the replica grade`);
    }
    // the rules accept what the rack hands them, and what they report feeds the save
    if (RouteSession) {
      for (const row of ROUTE_TABLE) {
        const tag = `real ${row.id}`;
        const mods = fz(loadoutMods(recommend(ROW[row.id], new Set(ALL_GEAR)), ROW[row.id], { power: 4, endurance: 3, warm: true, beta: { 2: 2 } }));
        const res = noThrow(() => {
          const S = new RouteSession({ route: generateRoute(row.id), mods, firstEver: true });
          const A = S.startAttempt();
          A.update(0); A.press(0);
          for (let t = 0.05; t < 3 && !A.done; t += 0.05) A.update(t);
          return S.result;
        }, `${tag}: RouteSession with gear Mods`);
        if (res) {
          ok(res.routeId === row.id, `${tag}: RouteSession.result names the route`, res);
          const out = noThrow(() => applyRouteVisit(emptySave(), fz(clone(res)), TODAY, realOf), `${tag}: applyRouteVisit(RouteSession.result)`);
          if (out) validSave(out.save, `${tag}: a save fed with RouteSession.result`);
        }
      }
    }
  }
}

// =====================================================================================
// 5. inputs are never written to
// =====================================================================================
section('frozen inputs');
{
  // every call above already ran on frozen arguments; this spells the list out once, with one frozen
  // set of inputs reused across all the exports, and checks that those inputs are still what they were
  const save = fz(applyReplicaSend(applyRouteVisit(applyBoardSession(emptySave({ bestG: 5 }), { sends: [3, 6], dayKey: TODAY }).save, visit('miele', { falls: 2, cruxFalls: [2], meters: 14, highPoint: 14 }), TODAY, fakeOf).save, 'miele', 2).save);
  const snapshot = clone(save), legacy = fz({ bestG: 5 }), lo = fz({ shoes: 'talons', rope: 'feather', draws: 9, chalk: 'liquid', extra: 'kneepad' });
  const ctx = fz({ power: 3, endurance: 2, warm: true, beta: { 2: 2 } }), owned = new Set(ALL_GEAR), ownedBefore = ids(owned), result = top('miele', 'redpoint', { cruxFalls: [2] });
  const route = FAKE.miele, routeText = JSON.stringify(route), boardText = JSON.stringify(BOARD), rowText = JSON.stringify(ROW.miele);
  const st = fakeStorage({ [SAVE_KEY]: JSON.stringify(save) });
  const calls = {
    shoeAt: () => shoeAt('flats', 14), sanitizeLoadout: () => sanitizeLoadout(lo, owned), ropeReaches: () => ropeReaches('feather', ROW.miele), canStart: () => canStart(lo, ROW.miele),
    loadoutMods: () => loadoutMods(lo, ROW.miele, ctx), recommend: () => recommend(ROW.miele, owned), readouts: () => readouts(lo, ROW.miele, ctx, route),
    emptySave: () => emptySave(legacy), migrate: () => migrate(save, legacy), loadSave: () => loadSave(st, legacy), storeSave: () => storeSave(st, save),
    derive: () => derive(save, TODAY, fakeOf), applyBoardSession: () => applyBoardSession(save, fz({ sends: [4, 7], flashes: 1, dayKey: TODAY })), applyRouteVisit: () => applyRouteVisit(save, result, TODAY, fakeOf),
    applyReplicaSend: () => applyReplicaSend(save, 'miele', 2, 5, fakeOf), routeCtx: () => routeCtx(save, 'miele', TODAY), firstEver: () => firstEver(save, 'miele'), setLoadout: () => setLoadout(save, lo), setLast: () => setLast(save, 'crag', 'sirena'),
    signature: () => signature(route.holds, route.moves), sigDistance: () => sigDistance(fz(signature(route.holds, route.moves)), fz(signature(BOARD, generateProblem(BOARD, 5, 7).moves))),
    replicaSearch: () => replicaSearch(BOARD, route, 2), cruxReplica: () => cruxReplica(BOARD, route, 2),
  };
  for (const [name, fn] of Object.entries(calls)) { let threw = null; try { fn(); } catch (e) { threw = e; } ok(!threw, `${name}() leaves its (frozen) inputs alone`, threw && String(threw)); }
  eq(save, snapshot, 'the save is what it was'); eq(ids(owned), ownedBefore, 'the owned set is what it was');
  ok(JSON.stringify(route) === routeText && JSON.stringify(BOARD) === boardText && JSON.stringify(ROW.miele) === rowText, 'route, board and row are what they were');
  eq([NEUTRAL_MODS.warnings, NEUTRAL_MODS.betaWin, DEFAULT_LOADOUT], [[], {}, { shoes: 'allround', rope: 'workhorse', draws: 8, chalk: 'block', extra: null }], 'the shared defaults of shapes.js are untouched');
  // results never alias the inputs or each other
  const m1 = loadoutMods(lo, ROW.miele, ctx), m2 = loadoutMods(lo, ROW.miele, ctx);
  m1.warnings.push('x'); m1.betaWin[9] = 2;
  eq([m2.warnings, Object.keys(m2.betaWin), ctx.beta], [[], ['2'], { 2: 2 }], 'Mods objects are independent of each other and of ctx');
  const a = applyBoardSession(save, { sends: [1], dayKey: TODAY }).save;
  a.fit.boardGrades.push(99); a.routes.miele.cruxFalls.push(99); a.loadout.draws = 0;
  eq(save, snapshot, 'writing to a result does not reach the save it came from');
  const e1 = emptySave(); e1.loadout.shoes = 'x'; e1.fit.boardGrades.push(1);
  eq(emptySave(), migrate(null), 'writing to an empty save does not poison the next one');
}

// ---------- report ----------
const line = (r) => `    ${r.id.padEnd(15)} sec ${String(r.sec).padStart(2)}  ${r.from.padEnd(4)}-> ${r.to.padEnd(4)} ${String(r.angle).padStart(2)}°  moves ${r.n}/${r.m}  dist ${r.dist.toFixed(2)} (random: p10 ${r.p10.toFixed(2)}, median ${r.med.toFixed(2)})  hands ${(100 * r.hand).toFixed(0).padStart(3)}%  types ${(100 * r.type).toFixed(0).padStart(3)}%  dynos ${(100 * r.dyno).toFixed(0).padStart(3)}%  ${r.ms.toFixed(1).padStart(5)} ms  seed ${r.seed}`;
console.log(`meta_check: ${count} checks in ${Object.keys(counts).length} groups`);
for (const [name, n] of Object.entries(counts)) console.log(`  ${fails.some((f) => f.startsWith('[' + name + ']')) ? 'FAIL' : 'ok  '} ${name.padEnd(34)} ${String(n).padStart(5)}`);
console.log(`  crux replicas, fake routes (${REPLICA.seeds} seeds each, slowest search ${repFake.worstMs.toFixed(1)} ms):`);
for (const r of repFake.rows) console.log(line(r));
if (repReal) { console.log(`  crux replicas, real routes (slowest search ${repReal.worstMs.toFixed(1)} ms):`); for (const r of repReal.rows) console.log(line(r)); }
if (!realRan) console.log(`  real routes: SKIPPED — ${realNote || 'not available'}${REAL ? '' : ' (pass --real to make this a failure)'}`);
if (fails.length) {
  console.log(`\n${fails.length} FAILED:`);
  for (const f of fails.slice(0, 60)) console.log('  ' + (f.length > 1400 ? f.slice(0, 1400) + ' …' : f));
  if (fails.length > 60) console.log(`  … and ${fails.length - 60} more`);
  process.exit(1);
}
console.log('\nall green');

// Balance simulator of the outdoor routes: simulated players of different skill (test/profiles.mjs)
// play whole visits (up to 3 goes) with the exact rules of src/route.js.
// Usage: node test/sim_route.mjs [visits=300] [routes=all|id,id] [profiles=all|a,b] [ROUTE_TUNE k=v,k=v] [--check]
//   --check: exit 1 when a rate leaves its band or an invariant breaks (bands and invariants below)
//   Reports per route and profile: top rate (the anchor in any style within the visit), tick rate (a
//   clean go within the visit), onsight rate, goes per visit, rope falls and ground falls per go, the
//   share of falls that were pump, the mean biggest fall of a visit, the median duration and shake
//   time of a clean go, and the median energy left at the anchor.
//   A third argument other than `all` limits the table; --check then only judges what was simulated.
// What a simulated player does: taps flights / feet / the match / clips with its own timing error;
// clips every bolt from the second stance of its range (at once from a rest); shakes at every rest
// the route gives (and on jugs when low, as on the board); after a fall held by the rope goes back
// on until the anchor or until the rope says stop; taps chalk and allez bubbles as on the board.
import { ROUTE_TUNE, RouteSession, generateRoute, restAt } from '../src/route.js';
import { TUNE, GRADES, mulberry32 } from '../src/logic.js';
import { ROUTE_TABLE, NEUTRAL_MODS, routeRow } from '../src/shapes.js';
import { PROFILES, gaussFactory } from './profiles.mjs';

const DT = 1 / 30;          // the rules integrate exactly between events: a coarse clock only delays pump falls by < DT
const TRUE_LAT = TUNE.latency;
const PAUSE = 6;            // s between two goes (lowered, pull the rope) — not part of a go's duration
// The rack a route is balanced on: NEUTRAL_MODS (default rack, a draw per bolt, no fitness), plus the
// kneepad where the route has kneebars. Reason: the kneepad is handed over when Punta Sirena opens,
// the rack screen recommends it there and warns without it ('noKneepad'), so on tufa it is the rack
// nearly everybody climbs with; leaving it at home is the hard mode, not the baseline.
export const baseMods = (row) => ({ ...NEUTRAL_MODS, kneebar: row.kneebars > 0 });

// what the next sequence costs a decent climber (up to the next link or the anchor), for the smart rest
function estNext(A) {
  let c = 0;
  const ms = A.P.moves, hang = A.drainBase() * 0.6;
  for (let i = A.moveIdx; i < ms.length && !ms[i].auto; i++) c += A.moveCost(ms[i], 'good') + hang + (ms[i].feetCut ? 5 : 0);
  return c;
}
// energy to shake up to here, or null. A designated rest (the end of a link) is used by everybody:
// the game points at it. Anywhere else a jug is used as on the board.
function restPlan(A, prof) {
  if (!prof.rest || !A.canRest) return null;
  const des = restAt(A.P, A.stanceIdx);
  if (prof.rest.smart) {
    if (des) return A.energy < A.maxEnergy - 3 ? A.maxEnergy - 1 : null;
    const need = estNext(A);
    return A.energy < Math.min(A.maxEnergy - 4, need * 1.15) ? Math.min(A.maxEnergy - 1, need * 1.3 + 6) : null;
  }
  if (des) return A.energy < prof.rest.until - 5 ? Math.min(A.maxEnergy - 1, prof.rest.until) : null;
  return A.energy < prof.rest.below ? Math.min(A.maxEnergy - 1, prof.rest.until) : null;
}
const autoBusy = (A) => A.cruising || (A.state === 'flight' && A.flight.mv.auto) || (A.state === 'clip' && A.clip.auto);
const phase = (A) => (A.state === 'flight' ? A.flight : A.state === 'clip' ? A.clip : A.state === 'feet' ? A.feet : A.state === 'match' ? A.match : A.state);

// One go of a visit. opts: { skipAll: never clip by hand, noBubbles }. Returns the attempt and its times.
export function runGo(S, prof, seed, t0 = 0, opts = {}) {
  const A = S.startAttempt(), route = S.route;
  const gauss = gaussFactory(mulberry32((seed ^ 0x5bd1e995) >>> 0)), rnd = mulberry32((seed ^ 0x2545f491) >>> 0);
  let t = t0, restTime = 0;
  const seen = new Set(), taps = [];
  const step = (tt) => {
    A.update(tt);
    for (const k in A.bubbles) {
      const b = A.bubbles[k];
      if (seen.has(b)) continue;
      seen.add(b);
      if (!opts.noBubbles && prof.bub && rnd() < prof.bub.p) taps.push({ k, at: b.t0 + Math.max(0.2, prof.bub.react[0] + gauss() * prof.bub.react[1]) });
    }
    for (let i = taps.length - 1; i >= 0; i--) if (taps[i].at <= tt) { A.tapBubble(taps[i].k, tt); taps.splice(i, 1); }
  };
  // run the clock to `at` while nothing changes under her; true = still the same moment of the go
  const waitTo = (at) => {
    const ph = phase(A);
    while (t + DT < at && !A.done && phase(A) === ph) { t += DT; step(t); }
    if (A.done || phase(A) !== ph) return false;
    if (at > t) { t = at; step(t); }
    return !A.done && phase(A) === ph;
  };
  const think = (k = 1) => Math.max(0.15, prof.think[0] + gauss() * prof.think[1]) * k;
  // the brush goes on the rest before the crux (the first rest when the crux is the first sequence)
  const cruxSec = route.secs.findIndex((s) => s.crux);
  const brushAt = (route.secs[cruxSec - 1] && route.secs[cruxSec - 1].rest ? route.secs[cruxSec - 1] : route.secs.find((s) => s.rest)).i1 + 1;
  step(t);
  for (let guard = 0; !A.done && guard < 20000; guard++) {
    const st = A.state;
    if (autoBusy(A)) { t += DT; step(t); continue; }
    if (st === 'flight' || st === 'feet' || st === 'match' || st === 'clip') {
      const x = A[st];
      const at = x.dp + TRUE_LAT + prof.bias + gauss() * prof.sigma * (st === 'feet' ? 1.1 : 1);
      if (waitTo(Math.max(at, x.t0 + TUNE.grace + 0.01))) A.press(t);
      continue;
    }
    if (st === 'hung') {
      // hangdog: let the swing die, breathe, pull back on
      if (waitTo(A.rope.t0 + A.rope.T + 1 + think())) A.press(t);
      continue;
    }
    // ready / hang / rest
    if (t < A.lockUntil && !waitTo(A.lockUntil + 0.01)) continue;
    const b = A.clippable();
    if (b && !opts.skipAll && (A.stanceIdx >= Math.min(b.clipFirst + 1, b.clipLast) || A.canRest)) {
      if (waitTo(t + think(0.7))) A.clipPress(t);
      continue;
    }
    if (A.M.brush && !A.brushUsed && A.stanceIdx === brushAt && A.canRest) { if (waitTo(t + 0.3)) A.brush(t); continue; }
    const target = restPlan(A, prof);
    if (target != null) {
      if (!waitTo(t + 0.15)) continue;
      const r0 = t;
      for (let n = 0; n < 120 && !A.done && A.canRest && A.energy < target && A.energy < A.maxEnergy - 0.5; n++) {
        A.shake(t);
        const next = t + Math.max(0.05, (1 + 0.15 * gauss()) / prof.rest.tps);
        while (t + DT < next && !A.done) { t += DT; step(t); }
        if (A.done) break;
        t = next; step(t);
      }
      restTime += t - r0;
      if (A.done || (A.state !== 'hang' && A.state !== 'rest')) continue;
      // shaken out (or the rest is spent): chalk up, look up, go
      if (waitTo(t + think(0.6))) A.press(t);
      continue;
    }
    if (waitTo(t + think())) A.press(t);
  }
  return { A, t0, t, time: t - t0, restTime };
}

// A visit: goes until the session says it is over. opts: { mods, goes, firstEver, skipAll, noBubbles }
export function runVisit(route, prof, seed, opts = {}) {
  const S = new RouteSession({ route, mods: opts.mods || baseMods(routeRow(route.id)), goes: opts.goes, firstEver: opts.firstEver !== false });
  const goes = [];
  let t = 0;
  for (let k = 0; k < 9 && !S.over; k++) {
    const g = runGo(S, prof, (seed + k * 7717) >>> 0, t, opts);
    goes.push(g);
    t = g.t + PAUSE;
    S.finishAttempt();
  }
  return { S, goes, result: S.result, time: t };
}

const quant = (arr, q) => { if (!arr.length) return NaN; const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : NaN);

// n visits of one profile on one route -> the numbers of a table row
export function measure(routeId, prof, n, opts = {}) {
  const route = generateRoute(routeId);
  let top = 0, tick = 0, onsight = 0, nGoes = 0, ropeFalls = 0, ground = 0, pump = 0, falls = 0;
  const big = [], cleanT = [], eTop = [], fallD = [], heldD = [], restT = [];
  for (let i = 0; i < n; i++) {
    const v = runVisit(route, prof, 1000 + i * 7, opts), r = v.result;
    if (r.topped) top++;
    if (r.clean) tick++;
    if (r.style === 'onsight') onsight++;
    if (r.falls > 0) big.push(r.biggestFall);
    for (const g of v.goes) {
      const A = g.A;
      nGoes++;
      ropeFalls += A.falls;
      if (A.groundFall) ground++;
      for (const e of A.events) {
        if (e.type === 'ropeFall' || e.type === 'fall') { fallD.push(e.dist); falls++; if (e.reason === 'pump') pump++; }
        if (e.type === 'ropeFall') heldD.push(e.dist);
      }
      if (A.result === 'top') { eTop.push(A.energy); if (A.clean) { cleanT.push(g.time); restT.push(g.restTime); } }
    }
  }
  return { n, top: (100 * top) / n, tick: (100 * tick) / n, onsight: (100 * onsight) / n, goes: nGoes / n, fallsPerGo: ropeFalls / nGoes, groundPerGo: ground / nGoes,
    pumpShare: falls ? pump / falls : 0, big: mean(big), fallD: mean(fallD), heldD: mean(heldD), nHeld: heldD.length, nFalls: falls, cleanT: quant(cleanT, 0.5), restT: quant(restT, 0.5), eTop: quant(eTop, 0.5) };
}

// ---------- bands (GDD §5 difficulty ladder; change one only with a written reason) ----------
// [route][profile] = { top: [lo, hi], tick: [lo, hi] } in % of visits. top = the anchor in any style
// within the visit; tick = a clean go (onsight or redpoint) within the visit.
export const BANDS = {
  'prima-luce':     { novice: { top: [70, 100] }, casual: { tick: [60, 100] } },
  'fico-secco':     { novice: { top: [35, 85] }, casual: { top: [75, 100] } },
  miele:            { casual: { top: [40, 90] }, good: { tick: [45, 90] } },
  dorico:           { good: { top: [50, 95], tick: [15, 60] }, expert: { tick: [50, 100] } },
  risacca:          { casual: { top: [25, 80] }, good: { tick: [35, 85] } },
  'canne-d-organo': { good: { top: [30, 85] }, expert: { tick: [35, 85] } },
  tramontana:       { expert: { top: [35, 90] }, pro: { tick: [60, 100] }, good: { tick: [0, 25] } },
};
// the profile whose clean go is "the" go of a route: rests, rack, beta and duration are judged on it
export const REF = { 'prima-luce': 'casual', 'fico-secco': 'casual', miele: 'good', dorico: 'expert', risacca: 'good', 'canne-d-organo': 'expert', tramontana: 'pro' };
// the ladder of players, weakest first: "one rung down" from a route's reference is the previous name
export const LADDER = ['novice', 'casual', 'good', 'expert', 'pro'];
// Invariants of --check, with the reason for every one that is not the brief's own number:
// - CLEAN_GO: the median clean go of the reference player lasts 30-170 s. (The brief said 50-170. The
//   three short pitches — 12, 16 and 18 m, 12-18 timed moves — are 34-47 s of pure climbing at the
//   GDD's link speed (0.38 s a move) and clip time (0.8 s); the walk-in, the anchor and the lowering are
//   not in this number. Padding the rules to reach 50 s would only make them wait.)
// - resting helps from 6b+ up: without the rest button the reference player ticks >= 5 points less.
// - RACK: the best rack with full fitness lifts the reference player's tick by at most RACK_MAX points
//   AND never makes the player one rung down tick more often than the reference does on the base rack.
//   (The brief said 15 points. Energy on a pitch is a threshold: a clean go of 18-28 moves varies by
//   about +-6% of its budget, so the tick goes from 10% to 90% within a 15-20% change of the economy,
//   and the GDD's own gear numbers add up to more than that: Power 10 is -10% move cost, shoes x
//   Endurance x warm-up -26% hang drain, a draw per bolt instead of 14, the thin rope's drag. 15 points
//   only holds where the tick is already saturated. What the game needs is that gear never replaces
//   a rung of skill: that is what is checked, plus a ceiling on the lift itself.)
// - three beta pips on every crux move the reference player's tick by at most 15 points.
// - never clipping by hand at least doubles the mean fall held by the rope. (Ground falls are left
//   out of the mean: they end the go low down by construction, which hides the run-outs above;
//   they are printed next to it and must not become rarer. On Tramontana the factor is 1.4, not 2:
//   its bolts are 3 m apart and 30 m of rope stretch 2 m, so a fall with every bolt clipped is
//   already 4 m, and four of its ten bolts sit in the links, where the cruise clips them for
//   whoever climbs: the run-outs she can choose are shorter, measured against that.)
export const CLEAN_GO = [30, 170], RACK_MAX = 35, BETA_MAX = 15, REST_MIN = 5;
export const SKIP_X = { tramontana: 1.4 }, SKIP_DEFAULT = 2;
// the profile that falls enough on a route to measure its falls
export const FALLER = { 'prima-luce': 'novice', 'fico-secco': 'novice', miele: 'casual', dorico: 'good', risacca: 'casual', 'canne-d-organo': 'good', tramontana: 'expert' };

// The best rack and fitness the game can give on a route (GDD §3, §4), as Mods. From src/gear.js when
// it loads; otherwise the same numbers by hand.
async function bestMods(row) {
  const steep = Math.min(1, Math.max(0, (row.angle - 10) / 10)); // 0 at <= 10 deg (flats), 1 at >= 20 deg (talons)
  const hand = { ...NEUTRAL_MODS, drainK: 0.88 * (1 - 0.012 * 10) * 0.96, costK: 1 - 0.01 * 10, dragPerM: 1 / 900, clipT: 0, stretch: 0.1, catchK: 0.5, maxFalls: 3,
    feetWin: steep >= 1 ? 1.2 : 1, ledgeK: steep <= 0 ? 1.2 : 1, kneebar: row.kneebars > 0, brush: row.kneebars === 0, draws: row.bolts, ropeLen: 70, warm: true, power: 10, endurance: 10 };
  try {
    const { loadoutMods, GEAR } = await import('../src/gear.js');
    const shoes = row.angle <= 15 ? 'flats' : 'talons';
    const lo = { shoes, rope: 'feather', draws: row.bolts, chalk: 'block', extra: row.kneebars > 0 ? 'kneepad' : 'brush' };
    const m = loadoutMods(lo, row, { power: 10, endurance: 10, warm: true });
    return GEAR && m && Number.isFinite(m.drainK) ? { mods: m, from: 'gear.js' } : { mods: hand, from: 'hand' };
  } catch (e) { return { mods: hand, from: 'hand' }; }
}

// ---------- CLI ----------
if (import.meta.url === `file://${process.argv[1]}`) {
  const ARGS = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const CHECK = process.argv.includes('--check');
  const N = +(ARGS[0] || 300);
  const ONLY_R = ARGS[1] && ARGS[1] !== 'all' ? ARGS[1].split(',') : null;
  const ONLY_P = ARGS[2] && ARGS[2] !== 'all' ? ARGS[2].split(',') : null;
  if (ARGS[3]) for (const kv of ARGS[3].split(',')) { const [k, v] = kv.split('='); ROUTE_TUNE[k] = +v; }
  const NAMES = ['novice', 'casual', 'good', 'expert', 'pro'];
  const pc = (v) => (Number.isFinite(v) ? v.toFixed(0) + '%' : '-').padStart(5);
  const f1 = (v, w = 5) => (Number.isFinite(v) ? v.toFixed(1) : '-').padStart(w);
  const bad = [], t0 = Date.now();
  const inBand = (v, b) => v >= b[0] - 1e-9 && v <= b[1] + 1e-9;
  for (const row of ROUTE_TABLE) {
    if (ONLY_R && !ONLY_R.includes(row.id)) continue;
    const route = generateRoute(row.id);
    console.log(`\n=== ${row.name}  ${GRADES[row.grade].f}  ${row.length} m  ${row.angle}°  ${route.bolts.length} bolts (${route.bolts.filter((b) => !b.auto).length} by hand)  sections ${route.secs.filter((s) => !s.link).map((s) => GRADES[s.g].f + (s.crux ? '*' : '')).join(' · ')}   n=${N}`);
    console.log('profile    top   tick  onsight  goes  falls/go  ground/go  pump  bigFall  cleanGo  rest  eTop   bands');
    const M = {};
    for (const name of NAMES) {
      if (ONLY_P && !ONLY_P.includes(name)) continue;
      const m = M[name] = measure(row.id, PROFILES[name], N);
      const band = (BANDS[row.id] || {})[name], notes = [];
      if (band) for (const k of ['top', 'tick']) if (band[k]) {
        const okB = inBand(m[k], band[k]);
        notes.push(`${k} ${band[k][0]}-${band[k][1]} ${okB ? 'ok' : 'OUT'}`);
        if (!okB) bad.push(`${row.id} ${name}: ${k} ${m[k].toFixed(0)}% outside ${band[k][0]}-${band[k][1]}%`);
      }
      console.log(`${name.padEnd(8)} ${pc(m.top)}  ${pc(m.tick)}   ${pc(m.onsight)}  ${f1(m.goes, 4)}  ${m.fallsPerGo.toFixed(2).padStart(8)}  ${m.groundPerGo.toFixed(2).padStart(9)}  ${pc(100 * m.pumpShare)}  ${f1(m.big, 6)}m  ${f1(m.cleanT, 6)}s ${f1(m.restT, 4)}s ${f1(m.eTop, 4)}   ${notes.join(', ')}`);
    }
    if (!CHECK) continue;
    // ---- invariants, on the reference player of the route
    const ref = REF[row.id], P = PROFILES[ref], base = M[ref] || measure(row.id, P, N);
    const line = [];
    // the clean go lasts as long as a pitch should on a phone
    if (!(base.cleanT >= CLEAN_GO[0] && base.cleanT <= CLEAN_GO[1])) bad.push(`${row.id}: the median clean go of ${ref} lasts ${base.cleanT.toFixed(0)} s (${CLEAN_GO[0]}-${CLEAN_GO[1]})`);
    line.push(`clean go ${base.cleanT.toFixed(0)} s`);
    // resting helps from 6b+ up
    if (row.grade >= 4) {
      const nr = measure(row.id, { ...P, rest: null }, N);
      line.push(`no rest: tick ${base.tick.toFixed(0)} -> ${nr.tick.toFixed(0)}%, top ${base.top.toFixed(0)} -> ${nr.top.toFixed(0)}%`);
      if (!(nr.tick <= base.tick - REST_MIN)) bad.push(`${row.id}: resting does not help ${ref} (tick ${base.tick.toFixed(0)}% with, ${nr.tick.toFixed(0)}% without)`);
    }
    // the best rack + full fitness: a bounded lift, and never worth a rung of the ladder
    const bm = await bestMods(row), best = measure(row.id, P, N, { mods: bm.mods });
    line.push(`best rack (${bm.from}): tick ${best.tick.toFixed(0)}%`);
    if (Math.abs(best.tick - base.tick) > RACK_MAX) bad.push(`${row.id}: the best rack moves the tick of ${ref} by ${(best.tick - base.tick).toFixed(0)} points (max ${RACK_MAX})`);
    const down = LADDER[LADDER.indexOf(ref) - 1];
    if (down) {
      const lift = measure(row.id, PROFILES[down], N, { mods: bm.mods });
      line.push(`${down} with it: tick ${lift.tick.toFixed(0)}%`);
      if (lift.tick > base.tick) bad.push(`${row.id}: the best rack makes ${down} tick more often (${lift.tick.toFixed(0)}%) than ${ref} on the base rack (${base.tick.toFixed(0)}%)`);
    }
    // three beta pips on every crux: at most 15 points
    const betaWin = {};
    route.secs.forEach((s, i) => { if (s.crux) betaWin[i] = 1.05 ** 3; });
    const beta = measure(row.id, P, N, { mods: { ...baseMods(row), betaWin } });
    line.push(`3 beta pips: tick ${beta.tick.toFixed(0)}%`);
    if (Math.abs(beta.tick - base.tick) > BETA_MAX) bad.push(`${row.id}: three beta pips move the tick of ${ref} by ${(beta.tick - base.tick).toFixed(0)} points (max ${BETA_MAX})`);
    // skipping every clip she could make at least doubles the mean fall
    const fp = PROFILES[FALLER[row.id]], f0 = M[FALLER[row.id]] || measure(row.id, fp, N), f1s = measure(row.id, fp, N, { skipAll: true });
    line.push(`mean held fall of ${FALLER[row.id]}: ${f0.heldD.toFixed(1)} m (ground ${f0.groundPerGo.toFixed(2)}/go), never clipping ${f1s.heldD.toFixed(1)} m (ground ${f1s.groundPerGo.toFixed(2)}/go)`);
    const sx = SKIP_X[row.id] || SKIP_DEFAULT;
    if (!(f1s.heldD >= sx * f0.heldD)) bad.push(`${row.id}: never clipping does not make the mean held fall x${sx} (${f0.heldD.toFixed(1)} -> ${f1s.heldD.toFixed(1)} m)`);
    if (!(f1s.groundPerGo >= f0.groundPerGo)) bad.push(`${row.id}: never clipping makes ground falls rarer (${f0.groundPerGo.toFixed(2)} -> ${f1s.groundPerGo.toFixed(2)} per go)`);
    console.log('  ' + ref + ': ' + line.join(' | '));
  }
  console.log(`\n(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  if (CHECK) {
    console.log(bad.length ? `\nROUTE BALANCE CHECK FAILED\n- ${bad.join('\n- ')}` : '\nroute balance check: ok');
    if (bad.length) process.exitCode = 1;
  }
}

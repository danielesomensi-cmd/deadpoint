// DEADPOINT: Open Air — checks of the outdoor rules (src/route.js). Pure Node, no browser.
//   node test/route_check.mjs [fuzzSeeds=40] [-v]
// 1. the Route invariants of docs/OUTDOOR_TECH.md §2.3 for the seven routes
// 2. a perfect-input playthrough of every route to the anchor
// 3. rule tests: the clip, the fall, the rope, rests, gear mods, the visit, the score, every event
// 4. a fuzz: random input at random times on every route. Never throws, never NaN, never stuck.
// Exits 1 when a check fails. Geometry is read from the generated routes, never hard-coded, so a
// recipe or generator change moves the tests with it.
import { ROUTE_TUNE as RT, ROUTES, generateRoute, resetRoutes, RouteSession, RouteAttempt, sectionOf, restAt, handsAt, waistAt,
  fallFrom, ropeFall, worstFall, routeInfo, isLinkStance } from '../src/route.js';
import { Attempt, TUNE, HOLD_TYPES, gradeParams, mulberry32 } from '../src/logic.js';
import { ROUTE_TABLE, NEUTRAL_MODS, STYLES, CRAGS } from '../src/shapes.js';

const ARGS = process.argv.slice(2);
const VERBOSE = ARGS.includes('-v');
const FUZZ = +(ARGS.find((a) => /^\d+$/.test(a)) || 40);

// ---------- tiny harness ----------
let cur = '', pass = 0;
const fails = [], perSec = new Map();
const section = (name) => { cur = name; if (!perSec.has(name)) perSec.set(name, { pass: 0, fail: 0 }); };
function ok(cond, msg, detail) {
  const s = perSec.get(cur);
  if (cond) { pass++; s.pass++; if (VERBOSE) console.log(`  ok   [${cur}] ${msg}`); return true; }
  s.fail++;
  fails.push(`[${cur}] ${msg}${detail === undefined ? '' : '  -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))}`);
  return false;
}
const eq = (got, want, msg) => ok(JSON.stringify(got) === JSON.stringify(want), msg, { got, want });
const near = (got, want, eps, msg) => ok(Number.isFinite(got) && Math.abs(got - want) <= eps, msg, { got, want, eps });
// run a block; a throw is a failed check, and the other blocks still run
function block(name, fn) {
  section(name);
  try { fn(); } catch (e) { ok(false, 'threw', String((e && e.stack) || e).split('\n').slice(0, 4).join(' | ')); }
}
const fin = Number.isFinite;

// ---------- a scripted climber ----------
const DT = 1 / 120;
// the stance a sensible climber clips from: the second of the range (not the high clip), or the only one
const sensible = (b, A) => A.stanceIdx >= Math.min(b.clipFirst + 1, b.clipLast);
const manualTimed = (A) => (A.state === 'flight' && !A.flight.mv.auto) || A.state === 'feet' || A.state === 'match' || (A.state === 'clip' && !A.clip.auto);
class Bot {
  constructor(A, t = 0) { this.A = A; this.t = t; A.update(t); }
  get lat() { return this.A.S.latency; }
  // the clock, in small steps (the rules clamp one update to 0.25 s, like the game loop)
  to(t) {
    const A = this.A;
    while (this.t + DT < t) { this.t += DT; A.update(this.t); }
    if (t > this.t) { this.t = t; A.update(t); }
    return this;
  }
  wait(s) { return this.to(this.t + s); }
  until(pred, max = 60) {
    const end = this.t + max;
    while (!pred() && this.t < end) { this.t += DT; this.A.update(this.t); }
    return !!pred();
  }
  // wait until the next input can do something: the cruise is over, the lock after it has passed
  settle() {
    const A = this.A;
    return this.until(() => A.done || A.state === 'hung' || manualTimed(A) || ((A.state === 'ready' || A.state === 'hang' || A.state === 'rest') && !A.cruising && this.t >= A.lockUntil));
  }
  // the second tap of a timed state (flight / feet / match / clip), `off` seconds from the exact moment
  hit(off = 0) {
    const A = this.A, x = A[A.state];
    this.to(x.dp + this.lat + off);
    if (manualTimed(A) && A[A.state] === x) A.press(this.t);
    return this;
  }
  // one whole move from a stance: launch, catch, feet back on
  move(off = 0) {
    const A = this.A;
    this.settle();
    if (A.done || A.state === 'hung') return this;
    if (!manualTimed(A)) A.press(this.t);
    if (A.state !== 'flight') return this;
    this.hit(off);
    if (A.state === 'feet') this.hit(0);
    return this;
  }
  // launch the next move and miss it: 'late' (never tap) or 'early' (tap right after the grace)
  miss(kind = 'late') {
    const A = this.A;
    this.settle();
    A.press(this.t);
    const f = A.flight;
    if (kind === 'early') { this.to(f.t0 + TUNE.grace + 0.01); A.press(this.t); } else this.to(f.dp + this.lat + f.w.ok + 0.02);
    return this;
  }
  clip(off = 0) {
    const A = this.A;
    this.settle();
    if (!A.clipPress(this.t)) return false;
    this.hit(off);
    return true;
  }
  backOn() { const A = this.A; this.to(A.rope.t0 + A.rope.T + 0.01); A.press(this.t); return this; }
  // perfect taps up to a stance (default: the anchor). opts.clip(bolt, A) says when to clip a bolt in
  // reach (default `sensible`, null = never); opts.rest shakes wherever the rest button is lit;
  // opts.hangdog goes back on after every fall.
  climb(toStance = Infinity, opts = {}) {
    const A = this.A, want = opts.clip === undefined ? sensible : opts.clip;
    for (let guard = 0; guard < 4000 && !A.done; guard++) {
      this.settle();
      if (A.done) break;
      if (A.state === 'hung') { if (!opts.hangdog) break; this.backOn(); continue; }
      if (manualTimed(A)) { this.hit(0); continue; }
      if (A.stanceIdx >= toStance) break;
      const b = A.clippable();
      if (b && want && want(b, A) && this.clip(0)) continue;
      if (opts.rest && A.canRest && A.energy < A.maxEnergy - 0.5 && A.shake(this.t) > 0) { this.wait(TUNE.shakeGap); continue; }
      this.move(0);
    }
    return this;
  }
}
// a fresh visit and its first go. The tap latency is frozen so offsets mean what the test says.
function start(routeId, mods = {}, opts = {}) {
  const route = generateRoute(routeId);
  const S = new RouteSession({ route, mods: { ...NEUTRAL_MODS, ...mods }, ...opts });
  S.freezeCalib = true;
  const A = S.startAttempt();
  return { route, S, A, bot: new Bot(A) };
}
const nextGo = (S, t = 0) => { const A = S.startAttempt(); return { A, bot: new Bot(A, t) }; };
const evs = (A, type) => A.events.filter((e) => e.type === type);
const lastEv = (A, type) => { const l = evs(A, type); return l[l.length - 1]; };
// first timed stance at or after s
const timedFrom = (route, s) => { while (s < route.moves.length && route.moves[s].auto) s++; return s; };

// ---------- events: every type with its documented payload (TECH §2.4 + the board's own) ----------
const EV = {
  launch: ['mv', 'T', 'w'], catch: ['q', 'off', 'cost', 'pts', 'mv', 'combo'], miss: ['reason', 'off', 'mv'], feetCut: ['T'],
  feetCatch: ['q', 'off', 'pts', 'combo'], feetMiss: ['off', 'cost'], matchArm: ['t0', 'T'], matchMiss: ['off', 'cost'],
  top: ['q', 'off', 'pts', 'bonus', 'style', 'clean', 'energy', 'skipped'], fall: ['reason', 'ground', 'dist'],
  bubble: ['b'], bubbleTap: ['kind', 'b'], bubbleGone: ['kind'], restStart: ['hand', 'kind'], restEnd: [], shake: ['gain'],
  clipReady: ['bolt'], clipStart: ['bolt', 'T', 'high', 'hand'], clip: ['bolt', 'q', 'off', 'cost', 'pts', 'auto'],
  clipMiss: ['bolt', 'off', 'cost'], clipSkip: ['bolt'], ropeFall: ['dist', 'T', 'bolt', 'whip', 'reason', 'clipping'],
  backOn: ['stance', 'bolt'], lowered: ['reason'], cruise: ['on', 'sec'], restBudget: ['hold', 'left'], brush: [],
};
const Q = ['perfect', 'good', 'ok'], REASONS = ['early', 'late', 'pump'];
const seenTypes = new Set();
// problems of an event list ('' = fine)
function eventProblems(A, from = 0) {
  const P = A.P, out = [];
  let tPrev = from > 0 ? A.events[from - 1].t : -Infinity;
  for (let i = from; i < A.events.length; i++) {
    const e = A.events[i], keys = EV[e.type];
    if (!keys) { out.push(`unknown event ${e.type}`); continue; }
    seenTypes.add(e.type);
    if (!fin(e.t) || e.t < tPrev - 1e-9) out.push(`${e.type}: time ${e.t} after ${tPrev}`);
    tPrev = e.t;
    for (const k of keys) if (e[k] === undefined) out.push(`${e.type}: no ${k}`);
    for (const k in e) if (typeof e[k] === 'number' && !fin(e[k])) out.push(`${e.type}.${k} = ${e[k]}`);
    if ('bolt' in e && !(Number.isInteger(e.bolt) && e.bolt >= 0 && e.bolt < P.bolts.length)) out.push(`${e.type}: bolt ${e.bolt}`);
    if ('q' in e && !Q.includes(e.q)) out.push(`${e.type}: q ${e.q}`);
    if ('reason' in e && e.type !== 'lowered' && !REASONS.includes(e.reason)) out.push(`${e.type}: reason ${e.reason}`);
    if (e.type === 'lowered' && e.reason !== 'player' && e.reason !== 'falls') out.push(`lowered: reason ${e.reason}`);
    if (e.type === 'fall' && e.ground !== true) out.push('fall without ground: true');
    if (e.type === 'ropeFall' && (e.whip !== (e.dist >= RT.whip) || !(e.dist > 0) || !(e.T > 0) || typeof e.clipping !== 'boolean')) out.push(`ropeFall: ${JSON.stringify(e)}`);
    if (e.type === 'clipStart' && (!(e.T > 0) || typeof e.high !== 'boolean' || (e.hand !== 'L' && e.hand !== 'R'))) out.push(`clipStart: ${JSON.stringify(e)}`);
    if (e.type === 'clip' && (typeof e.auto !== 'boolean' || e.cost < 0 || (e.auto && (e.q !== 'good' || e.cost !== 0 || e.pts !== 0)))) out.push(`clip: ${JSON.stringify(e)}`);
    if (e.type === 'catch' && e.mv.auto && (e.auto !== true || e.q !== 'good' || e.cost > RT.linkCost + 1e-9 || e.pts !== 0)) out.push('auto catch payload');
    if (e.type === 'catch' && !e.mv.auto && e.auto) out.push('timed catch flagged auto');
    if (e.type === 'cruise' && (typeof e.on !== 'boolean' || !P.secs[e.sec] || !P.secs[e.sec].link)) out.push(`cruise: ${JSON.stringify(e)}`);
    if (e.type === 'backOn' && !(Number.isInteger(e.stance) && e.stance >= 0 && e.stance < P.moves.length)) out.push(`backOn: stance ${e.stance}`);
    if (e.type === 'restBudget' && (!P.holds[e.hold] || e.left < -1e-9)) out.push(`restBudget: ${JSON.stringify(e)}`);
    if (e.type === 'top' && (!STYLES.includes(e.style) || e.style === 'none' || typeof e.clean !== 'boolean' || !Number.isInteger(e.skipped))) out.push(`top: ${JSON.stringify(e)}`);
    if (e.type === 'bubble' && e.b.kind === 'jump') out.push('a JUMP bubble on rock');
  }
  return out;
}

// ---------- what game.js and the directors read from an attempt, valid at any moment ----------
const STATES = ['ready', 'flight', 'hang', 'rest', 'feet', 'match', 'clip', 'hung', 'top', 'fall', 'lowered'];
function attemptProblems(A) {
  const P = A.P, out = [], bad = (m) => out.push(m);
  const num = (k, v, lo = -Infinity, hi = Infinity) => { if (!fin(v) || v < lo - 1e-9 || v > hi + 1e-9) bad(`${k} = ${v}`); };
  if (!STATES.includes(A.state)) bad(`state ${A.state}`);
  num('energy', A.energy, 0, 100); num('maxEnergy', A.maxEnergy, TUNE.minMax, 100);
  if (A.energy > A.maxEnergy + 1e-9) bad(`energy ${A.energy} > max ${A.maxEnergy}`);
  num('score', A.score, 0); num('combo', A.combo, 0); num('t', A.t);
  num('moveIdx', A.moveIdx, 0, P.moves.length); num('stanceIdx', A.stanceIdx, 0, P.moves.length);
  if (!P.stances[A.stanceIdx]) bad(`no stance ${A.stanceIdx}`);
  if (!P.holds[A.L] || !P.holds[A.R]) bad(`hands ${A.L} / ${A.R}`);
  else { const h = handsAt(P, A.stanceIdx); if (h.L !== A.L || h.R !== A.R) bad(`hands ${A.L}/${A.R} are not those of stance ${A.stanceIdx}`); }
  const tl = (k, x, extra = []) => { if (!x) return bad(`state ${A.state} without A.${k}`); for (const f of ['t0', 'dp', ...extra]) num(`${k}.${f}`, x[f]); for (const f of ['perfect', 'good', 'ok']) num(`${k}.w.${f}`, x.w && x.w[f], 0.001, 1); };
  if (A.state === 'flight') { tl('flight', A.flight, ['T']); if (A.flight && !A.flight.mv) bad('flight without mv'); }
  if (A.state === 'feet') tl('feet', A.feet);
  if (A.state === 'match') tl('match', A.match, ['T']);
  if (A.state === 'clip') { tl('clip', A.clip, ['T']); if (A.clip && !P.bolts[A.clip.bolt]) bad('clip without a bolt'); }
  if (A.state === 'hung') { if (!A.rope) bad('hung without A.rope'); else for (const f of ['dist', 'T', 't0']) num(`rope.${f}`, A.rope[f], 0); if (A.lastClip < 0) bad('hung without a clipped bolt'); }
  if (A.state === 'rest' && A.restHand !== 'L' && A.restHand !== 'R') bad(`rest with restHand ${A.restHand}`);
  if (A.done !== (A.state === 'top' || A.state === 'fall' || A.state === 'lowered')) bad('done disagrees with state');
  if (A.done ? A.result !== A.state : A.result !== null) bad(`result ${A.result} in state ${A.state}`);
  const nm = A.nextMove();
  // (null at the anchor: while matching, and on the rope after pumping out on the chains)
  if (!A.done && A.moveIdx < P.moves.length && !nm) bad(`no next move in ${A.state}`);
  if (nm && !P.holds[nm.to]) bad('next move to nowhere');
  if (typeof A.canRest !== 'boolean') bad('canRest is not a boolean');
  if (A.canRest && A.state !== 'hang' && A.state !== 'rest') bad(`canRest in ${A.state}`);
  if (!A.bubbles || typeof A.bubbles !== 'object') bad('no bubbles');
  for (const k in A.bubbles) { if (k === 'jump') bad('a JUMP bubble'); num(`bubble ${k}`, A.bubbles[k].t0 + A.bubbles[k].life + A.bubbles[k].u + A.bubbles[k].v + A.bubbles[k].a); }
  for (const k in A.stats) num(`stats.${k}`, A.stats[k], 0);
  num('drawsLeft', A.drawsLeft, 0, 14); if (!Number.isInteger(A.drawsLeft)) bad(`drawsLeft ${A.drawsLeft}`);
  num('falls', A.falls, 0, A.M.maxFalls + 1); num('lastClip', A.lastClip, -1, P.bolts.length - 1);
  num('height', A.height, 0, P.length); num('runout', A.runout, 0, P.length); num('high', A.high, 0, P.length); num('biggestFall', A.biggestFall, 0, P.length + 4);
  num('secIdx', A.secIdx, 0, P.secs.length - 1);
  for (const k in A.restLeft) num(`restLeft.${k}`, A.restLeft[k], 0, 100);
  for (let i = 0; i < P.bolts.length; i++) {
    if (A.clipped[i] && A.skipped[i]) bad(`bolt ${i} clipped and skipped`);
    if (A.clipped[i] && !A.hung[i]) bad(`bolt ${i} clipped without a draw`);
    if (A.clipped[i] && i > A.lastClip) bad(`bolt ${i} clipped above lastClip ${A.lastClip}`);
  }
  if (A.lastClip >= 0 && !A.clipped[A.lastClip]) bad('lastClip is not clipped');
  const f = A.fallIfNow();
  if (!f || !fin(f.dist) || f.dist < 0 || typeof f.ground !== 'boolean') bad(`fallIfNow ${JSON.stringify(f)}`);
  if (A.lastClip < 0 && !f.ground) bad('no bolt clipped but the rope would hold');
  const c = A.clippable();
  if (c && (A.clipped[c.i] || A.stanceIdx < c.clipFirst || A.stanceIdx > c.clipLast)) bad(`clippable() gives bolt ${c.i} out of reach`);
  if (A.cruising && !(P.moves[A.moveIdx] && P.moves[A.moveIdx].auto) && A.state !== 'flight') bad('cruising outside a link');
  return out;
}
const sane = (A, msg) => { const p = attemptProblems(A).concat(eventProblems(A)); return ok(p.length === 0, msg, p.slice(0, 5).join('; ')); };

// =====================================================================================
// 1. Route invariants (TECH §2.3)
// =====================================================================================
const TYPES = ['jug', 'edge', 'pinch', 'crimp', 'sloper', 'chip'], LOOKS = ['bucket', 'flake', 'edge', 'pocket', 'crimp', 'tufa', 'sloper', 'smear'];
const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// the body solver geometry of test/gen_check.mjs, at the angle of the route: feet no leg can reach, arms overstretched
function bodyReach(route) {
  const byId = route.holds, th = (route.angle * Math.PI) / 180;
  const v = (x, y, z) => ({ x, y, z }), add = (a, b, k = 1) => v(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k);
  const sub = (a, b) => v(a.x - b.x, a.y - b.y, a.z - b.z), len = (a) => Math.hypot(a.x, a.y, a.z);
  const norm = (a) => { const l = len(a) || 1; return v(a.x / l, a.y / l, a.z / l); };
  const grip = (id) => { const h = byId[id]; return v(h.x, h.y + 0.012, 0.06); };
  const foot = (f) => v(f.x, f.y + 0.03, (f.z ?? 0.04) + 0.075);
  const gL = v(0, -Math.cos(th), Math.sin(th)), n = v(0, 0, 1);
  let unreach = 0, armOver = 0;
  for (let i = 0; i < route.stances.length; i++) {
    const hh = handsAt(route, i), HL = grip(hh.L), HR = grip(hh.R), H = v((HL.x + HR.x) / 2, (HL.y + HR.y) / 2, (HL.z + HR.z) / 2);
    let S = add(add(H, gL, 0.3), n, 0.1);
    let ax = norm(v(HR.x - HL.x, HR.y - HL.y, 0)); if (ax.x < 0.35) ax = norm(v(0.35, ax.y, 0)); ax = norm(v(ax.x * 0.65 + 0.35, ax.y * 0.65, 0));
    for (let it = 0; it < 4; it++) for (const [side, Hh] of [[-1, HL], [1, HR]]) {
      const sh = add(S, ax, side * 0.18), d = len(sub(Hh, sh)), max = 0.61 * 0.985;
      if (d > max) S = add(S, sub(Hh, sh), (d - max) / d);
    }
    const shL = add(S, ax, -0.18), shR = add(S, ax, 0.18);
    if (len(sub(HL, shL)) > 0.61 * 1.01 || len(sub(HR, shR)) > 0.61 * 1.01) armOver++;
    const FL = foot(route.stances[i].FL), FR = foot(route.stances[i].FR), Fm = v((FL.x + FR.x) / 2, (FL.y + FR.y) / 2, (FL.z + FR.z) / 2);
    const dir = norm(add(add(v(0, 0, 0), norm(sub(Fm, S)), 0.8), gL, 0.2));
    const Pp = add(add(S, dir, 0.5), n, 0.03 + 0.1 * Math.sin(th));
    for (const [side, F] of [[-1, FL], [1, FR]]) { const hip = v(Pp.x + side * 0.1, Pp.y, Pp.z); if (len(sub(F, hip)) > 0.88) unreach++; }
  }
  return { unreach, armOver };
}

block('routes: table', () => {
  eq(Object.keys(ROUTES).sort(), ROUTE_TABLE.map((r) => r.id).sort(), 'a recipe for every ROUTE_TABLE id and no other');
  eq(CRAGS.flatMap((c) => c.routes).sort(), ROUTE_TABLE.map((r) => r.id).sort(), 'every route belongs to a crag');
  let threw = null;
  try { generateRoute('nope'); } catch (e) { threw = e; }
  ok(threw, 'generateRoute of an unknown id throws');
});

for (const row of ROUTE_TABLE) block(`route ${row.id}`, () => {
  const R = generateRoute(row.id), H = R.holds, M = R.moves, B = R.bolts, n = M.length;
  // deterministic and cached
  ok(generateRoute(row.id) === R, 'cached: the same object every time');
  const text = JSON.stringify(R);
  resetRoutes();
  const R2 = generateRoute(row.id);
  ok(R2 !== R && JSON.stringify(R2) === text, 'deterministic: regenerated identical after resetRoutes()');
  // header
  eq([R.kind, R.id, R.crag, R.name, R.grade, R.angle, R.length], ['route', row.id, row.crag, row.name, row.grade, row.angle, row.length], 'header from ROUTE_TABLE');
  ok(R.pump > 0.5 && R.pump < 2.5 && R.win >= 0.75 && R.win <= 1.25, `the fit of the route: pump ${R.pump}, win ${R.win}`);
  ok(Number.isInteger(R.seed) && R.seed >= 0, 'seed is a uint');
  // holds
  ok(H.every((h, i) => h.id === i), 'hold ids are 0..n-1 (= index)');
  ok(H.every((h) => TYPES.includes(h.type) && LOOKS.includes(h.look)), 'hold types and looks are known');
  ok(H.every((h) => fin(h.x) && fin(h.y) && fin(h.rot) && fin(h.size) && h.size > 0.5 && h.size < 1.6), 'hold numbers are finite');
  ok(H.every((h) => Math.abs(h.x) <= 1.2 && h.y >= 0 && h.y <= R.length), 'holds inside the corridor (|x| <= 1.2, 0..length)', H.filter((h) => Math.abs(h.x) > 1.2 || h.y < 0 || h.y > R.length).map((h) => [h.id, h.x, h.y]));
  ok(H.every((h) => h.rest === undefined || h.rest === 'ledge' || h.rest === 'kneebar'), 'hold.rest is ledge | kneebar');
  let minGap = 9;
  for (let i = 0; i < H.length; i++) for (let j = i + 1; j < H.length; j++) minGap = Math.min(minGap, d2(H[i], H[j]));
  ok(minGap >= 0.07, `no two holds on top of each other (closest ${minGap.toFixed(3)} m)`);
  // moves
  ok(M.every((m) => (m.hand === 'L' || m.hand === 'R') && H[m.from] && H[m.to] && ['dyno', 'feetCut', 'finish', 'auto'].every((k) => typeof m[k] === 'boolean') && R.secs[m.sec]), 'move fields');
  ok(M.every((m, i) => m.finish === (i === n - 1)), 'exactly the last move is the finish');
  const fh = H[M[n - 1].to];
  ok(fh.type === 'jug' && Math.abs(fh.y - (R.length - 0.25)) < 0.02, `the anchor jug sits 0.25 m under the chains (${fh.y})`);
  eq([R.anchor.x, R.anchor.y], [fh.x, R.length], 'anchor above the last hold, y === length');
  ok(!M[n - 1].auto && !M[0].auto, 'first and last move are timed');
  let maxReach = 0, maxSpan = 0, crossed = 0, fromBad = 0, handBad = 0, climbsDown = 0;
  for (let i = 0; i < n; i++) {
    const a = handsAt(R, i), b = handsAt(R, i + 1), m = M[i];
    if (m.from !== a[m.hand]) fromBad++;
    if (H[a.L].y === H[a.R].y ? false : (m.hand === 'L') !== (H[a.L].y < H[a.R].y)) handBad++;
    const reach = d2(H[m.from], H[m.to]);
    if (Math.abs(reach - m.d) > 2e-3) fromBad++;
    maxReach = Math.max(maxReach, reach);
    maxSpan = Math.max(maxSpan, d2(H[b.L], H[b.R]));
    if (H[b.L].x >= H[b.R].x) crossed++;
    if (H[m.to].y <= Math.max(H[a.L].y, H[a.R].y)) climbsDown++;
  }
  ok(fromBad === 0, 'move.from is the hand that moves and move.d is its reach');
  ok(handBad === 0, 'the lower hand moves');
  ok(maxReach <= 1.05, `reach <= 1.05 m (${maxReach.toFixed(3)})`);
  ok(maxSpan <= 1.2, `span <= 1.2 m (${maxSpan.toFixed(3)})`);
  ok(crossed === 0 && H[R.start.L].x < H[R.start.R].x, 'no crossed hands');
  ok(climbsDown === 0, 'every move goes above the upper hand');
  near(R.maxD, Math.max(...M.map((m) => m.d)), 1e-9, 'maxD');
  ok(M.every((m) => !(m.auto && (m.dyno || m.feetCut))), 'no dyno / feet cut inside a link');
  ok(H[R.start.L].y >= 1.2 && H[R.start.L].y <= 1.9 && H[R.start.R].y >= 1.2 && H[R.start.R].y <= 1.9, 'start holds in reach from the ground');
  // sections
  const S = R.secs;
  ok(S[0].i0 === 0 && S[S.length - 1].i1 === n - 1 && S.every((s, i) => i === 0 || s.i0 === S[i - 1].i1 + 1), 'sections tile the moves');
  ok(S.every((s, si) => { for (let i = s.i0; i <= s.i1; i++) if (M[i].sec !== si || M[i].auto !== s.link) return false; return true; }), 'move.sec / move.auto agree with the sections');
  ok(S.every((s, i) => s.link === (i % 2 === 1)) && !S[S.length - 1].link, 'sequences and links alternate, a sequence first and last');
  const cruxes = S.filter((s) => s.crux);
  ok(cruxes.length >= 1 && cruxes.length <= 2 && cruxes.every((s) => !s.link), `1-2 crux sequences (${cruxes.length})`);
  ok(Math.max(...S.filter((s) => !s.link).map((s) => s.g)) === Math.max(...cruxes.map((s) => s.g)), 'the crux is the hardest sequence');
  ok(S.every((s) => Number.isInteger(s.g) && s.g >= 0 && s.g <= R.grade + 1), 'section grades');
  ok(S.filter((s) => !s.link).every((s) => s.i1 - s.i0 + 1 >= 4 && s.i1 - s.i0 + 1 <= 8), 'sequences of 4-8 timed moves');
  ok(S.filter((s) => s.link).every((s) => s.i1 - s.i0 + 1 >= 4 && s.i1 - s.i0 + 1 <= 9), 'links of 4-9 auto moves', S.filter((s) => s.link).map((s) => s.i1 - s.i0 + 1));
  ok(S.every((s) => (s.link ? !!s.rest : s.rest === null)), 'a rest at the end of every link and nowhere else');
  for (const s of S.filter((x) => x.rest)) {
    const r = s.rest, hh = handsAt(R, s.i1 + 1), h = H[r.hold];
    ok(['jug', 'ledge', 'kneebar'].includes(r.kind) && r.budget > 0 && r.budget <= RT.restBudget[r.kind], `rest ${r.kind}: budget ${r.budget}`);
    ok(h && h.type === 'jug' && (hh.L === r.hold || hh.R === r.hold) && M[s.i1].to === r.hold, `rest ${r.kind}: a jug in her hand at stance ${s.i1 + 1}`);
    ok((h.rest || 'jug') === r.kind, `rest ${r.kind}: the hold carries it`);
    ok(restAt(R, s.i1 + 1) === r && restAt(R, s.i1) === null, 'restAt() finds it at its stance only');
    const o = H[hh.L === r.hold ? hh.R : hh.L];
    ok(o.type !== 'jug', 'the other hand is not on a jug: only the rest hold rests');
  }
  eq(S.filter((s) => s.rest && s.rest.kind === 'kneebar').length, row.kneebars, 'kneebars as in ROUTE_TABLE');
  ok(row.crag !== 'lumera' || H.every((h) => h.look !== 'tufa'), 'no tufa on limestone');
  const timed = M.filter((m) => !m.auto).length;
  ok(Math.abs(timed - row.timed) <= 2, `timed moves ${timed} (table ${row.timed} +-2)`);
  ok(sectionOf(R, 0) === S[0] && sectionOf(R, n - 1) === S[S.length - 1] && sectionOf(R, 999) === S[S.length - 1], 'sectionOf()');
  ok(M.every((m, i) => isLinkStance(R, i) === m.auto) && !isLinkStance(R, n), 'isLinkStance()');
  // stances and roles
  eq(R.stances.length, n + 1, 'a stance per move + the anchor');
  ok(R.stances.every((s) => [s.FL, s.FR].every((f) => fin(f.x) && fin(f.y) && fin(f.z) && (f.id === null || !!H[f.id]))), 'feet are numbers, ids exist');
  ok(R.stances.every((s, i) => { const hh = handsAt(R, i), lo = Math.min(H[hh.L].y, H[hh.R].y); return s.FL.y < lo && s.FR.y < lo && s.FL.y >= 0 && s.FR.y >= 0 && s.FL.x < s.FR.x; }), 'feet under the hands, left of right, above the ground');
  ok(R.stances.every((s) => [s.FL, s.FR].every((f) => f.id === null || (Math.abs(H[f.id].x - f.x) < 1e-6 && Math.abs(H[f.id].y - f.y) < 1e-6))), 'a foot with an id stands on that hold');
  const br = bodyReach(R);
  eq([br.unreach, br.armOver], [0, 0], 'body reach (gen_check geometry): every foot reachable, no arm overstretched');
  const handIds = new Set([R.start.L, R.start.R, ...M.map((m) => m.to)]);
  ok(Object.values(R.roles).every((r) => ['start', 'hand', 'finish', 'foot'].includes(r)), 'roles are known');
  ok([...handIds].every((id) => R.roles[id] && R.roles[id] !== 'foot') && R.roles[R.start.L] === 'start' && R.roles[R.start.R] === 'start' && R.roles[M[n - 1].to] === 'finish', 'hand holds have hand roles');
  ok(H.every((h) => h.type !== 'chip' || (R.roles[h.id] === 'foot' && !handIds.has(h.id))), 'chips are feet only');
  // bolts
  // the line of holds: through the midpoints of the hands, stance by stance
  const mids = R.stances.map((_, i) => { const hh = handsAt(R, i); return { x: (H[hh.L].x + H[hh.R].x) / 2, y: (H[hh.L].y + H[hh.R].y) / 2 }; });
  const lineAt = (y) => {
    if (y <= mids[0].y) return mids[0].x;
    for (let i = 1; i < mids.length; i++) if (y <= mids[i].y) { const a = mids[i - 1], c = mids[i]; return a.x + (c.x - a.x) * (c.y > a.y ? (y - a.y) / (c.y - a.y) : 0); }
    return mids[mids.length - 1].x;
  };
  eq(B.length, row.bolts, 'bolts as in ROUTE_TABLE');
  ok(B.every((b, i) => b.i === i && fin(b.x) && fin(b.y) && typeof b.auto === 'boolean'), 'bolt fields');
  ok(B[0].y >= 2.4 && B[0].y <= 3.2, `first bolt at 2.4-3.2 m (${B[0].y})`);
  const gaps = B.slice(1).map((b, i) => +(b.y - B[i].y).toFixed(2));
  ok(gaps.every((g) => g >= 1.6 && g <= 3.6), 'bolt spacing 1.6-3.6 m', gaps);
  ok(R.length - B[B.length - 1].y >= 1.5 && R.length - B[B.length - 1].y <= 3.6, `last bolt 1.5-3.6 m under the chains (${(R.length - B[B.length - 1].y).toFixed(2)})`);
  ok(!B[0].auto, 'the first bolt is clipped by the player');
  ok(B.filter((b) => !b.auto).length >= Math.ceil(B.length / 2), `at least half the bolts are clipped by the player (${B.filter((b) => !b.auto).length} of ${B.length})`);
  for (const b of B) {
    ok(Number.isInteger(b.clipFirst) && b.clipFirst >= 0 && b.clipLast >= b.clipFirst && b.clipLast < n, `bolt ${b.i}: a clip range (${b.clipFirst}..${b.clipLast})`);
    ok(b.resume >= b.clipFirst && b.resume <= b.clipLast, `bolt ${b.i}: resume inside the range`);
    const hr = handsAt(R, b.resume);
    ok(Math.max(H[hr.L].y, H[hr.R].y) < b.y + 0.6, `bolt ${b.i}: resume stance has both hands below bolt + 0.6`);
    let links = 0;
    for (let s = b.clipFirst; s <= b.clipLast; s++) if (M[s].auto) links++;
    ok(b.auto ? links === b.clipLast - b.clipFirst + 1 : links === 0, `bolt ${b.i}: ${b.auto ? 'auto = every stance of the range in a link' : 'no link stance in a player range'}`);
    // in reach from the whole range: the upper hand within 0.55 below the bolt .. the lower hand within 0.45 above it
    let reachOK = true;
    for (let s = b.clipFirst; s <= b.clipLast; s++) { const hh = handsAt(R, s); if (Math.max(H[hh.L].y, H[hh.R].y) < b.y - 0.56 || Math.min(H[hh.L].y, H[hh.R].y) > b.y + 0.46) reachOK = false; }
    ok(reachOK, `bolt ${b.i}: in reach from every stance of its range`);
    ok(b.i === 0 || b.clipFirst > B[b.i - 1].clipLast, `bolt ${b.i}: its range starts after the previous one ends`);
    const off = Math.abs(b.x - lineAt(b.y));
    ok(Math.abs(b.x) <= 1.2 && off >= 0.25 - 1e-3 && off <= 0.45 + 1e-3, `bolt ${b.i}: hanger 0.25-0.45 m beside the line of holds (${off.toFixed(2)})`);
    ok(H.every((h) => d2(h, b) >= 0.15), `bolt ${b.i}: hanger clear of every hold`, Math.min(...H.map((h) => d2(h, b))).toFixed(3));
  }
  // the rope protects a go that clips everything: after bolt 2 no fall from a stance reaches the ground
  for (const policy of ['first', 'sensible', 'last']) {
    const at = (b) => (b.auto ? b.resume : policy === 'first' ? b.clipFirst : policy === 'last' ? b.clipLast : Math.min(b.clipFirst + 1, b.clipLast));
    let last = -1; const decks = [], clipDecks = [];
    for (let s = 0; s < n; s++) {
      for (let k = last + 1; k < B.length && at(B[k]) === s; k++) {
        if (last >= 1 && !B[k].auto && fallFrom(R, s, last, NEUTRAL_MODS, true).ground) clipDecks.push(s);
        last = k;
      }
      if (last >= 1 && !M[s].auto && fallFrom(R, s, last).ground) decks.push(s);
    }
    ok(decks.length === 0, `clipping every bolt (${policy} stance): no ground fall above bolt 2`, decks);
    ok(clipDecks.length === 0, `clipping every bolt (${policy} stance): no ground fall with the rope in her hand above bolt 2`, clipDecks);
  }
  const wf = worstFall(R);
  ok(!wf.ground && wf.dist >= 2 && wf.dist <= 8, `worstFall() with a full rack: ${wf.dist.toFixed(1)} m`);
  ok(worstFall(R, { ...NEUTRAL_MODS, draws: 2 }).dist > wf.dist + 1, 'worstFall() grows when the rack is short of draws');
  const info = routeInfo(R);
  eq([info.timed, info.auto, info.bolts, info.manualBolts, info.rests.length, info.crux.length], [timed, n - timed, B.length, B.filter((b) => !b.auto).length, S.filter((s) => s.rest).length, cruxes.length], 'routeInfo()');
  eq(waistAt(R, 0), (H[R.start.L].y + H[R.start.R].y) / 2 - RT.waist, 'waistAt()');
});

// =====================================================================================
// 2. A perfect go on every route
// =====================================================================================
for (const row of ROUTE_TABLE) block(`perfect go ${row.id}`, () => {
  // on the rack the route is balanced on (test/sim_route.mjs baseMods): neutral, + the kneepad on tufa
  const { route, S, A, bot } = start(row.id, { kneebar: row.kneebars > 0 });
  ok(A instanceof Attempt && A instanceof RouteAttempt, 'RouteAttempt extends Attempt');
  sane(A, 'a fresh attempt is sane');
  let bad = null;
  // every frame of the go: what the game reads stays valid
  const upd = A.update.bind(A);
  let frames = 0;
  A.update = (t) => { upd(t); if (!bad && ++frames % 7 === 0) { const p = attemptProblems(A); if (p.length) bad = `${A.state} @${t.toFixed(2)}: ${p[0]}`; } };
  bot.climb(Infinity, { rest: true });
  ok(!bad, 'sane on every frame of the go', bad);
  eq([A.state, A.result, A.done, A.clean, A.falls, A.style], ['top', 'top', true, true, 0, 'onsight'], 'topped clean: onsight');
  ok(A.clipped.every(Boolean) && A.skipped.every((s) => !s), 'every bolt clipped', A.clipped);
  eq(A.drawsLeft, NEUTRAL_MODS.draws - route.bolts.length, 'a draw per bolt left the harness');
  eq([A.stats.clips, A.stats.autoClips], [route.bolts.filter((b) => !b.auto).length, route.bolts.filter((b) => b.auto).length], 'manual and auto clips counted');
  eq([A.stats.miss, A.stats.clipMiss, A.stats.feetMiss, A.stats.good, A.stats.ok], [0, 0, 0, 0, 0], 'only perfect judgements');
  eq(A.stats.perfect, route.moves.filter((m) => !m.auto).length + route.moves.filter((m) => m.feetCut).length + A.stats.clips + 1, 'a perfect per timed move, feet cut, clip and the match');
  ok(A.energy > 5 && A.energy <= A.maxEnergy, `energy at the anchor ${A.energy.toFixed(0)} / ${A.maxEnergy.toFixed(0)}`);
  eq([A.high, A.stanceIdx], [route.length, route.moves.length], 'high point = the chains');
  eq(evs(A, 'catch').length, route.moves.length, 'a catch event per move');
  eq(evs(A, 'cruise').map((e) => e.on), route.secs.filter((s) => s.link).flatMap(() => [true, false]), 'cruise on / off around every link');
  eq(evs(A, 'clipReady').map((e) => e.bolt), route.bolts.filter((b) => !b.auto).map((b) => b.i), 'clipReady once per player bolt');
  sane(A, 'events and fields sane at the top');
  ok(bot.t > 20 && bot.t < 200, `a perfect go takes ${bot.t.toFixed(0)} s`);
  eq(S.finishAttempt(), 'over', 'a clean top ends the visit');
  const r = S.result;
  eq(Object.keys(r).sort(), ['biggestFall', 'clean', 'clips', 'cruxFalls', 'falls', 'firstEver', 'goes', 'groundFalls', 'highPoint', 'meters', 'routeId', 'score', 'skipped', 'style', 'topped'], 'RouteResult keys');
  eq([r.routeId, r.style, r.topped, r.clean, r.highPoint, r.goes, r.falls, r.groundFalls, r.clips, r.skipped, r.meters, r.biggestFall, r.cruxFalls, r.firstEver],
    [row.id, 'onsight', true, true, row.length, 1, 0, 0, route.bolts.length, 0, row.length, 0, [], true], 'RouteResult of an onsight');
  eq(r.score, A.score, 'visit score = the go');
  // no rests, no clips at all: still legal, still to the top with perfect taps on the easy routes
  if (row.grade <= 3) {
    const g = start(row.id);
    g.bot.climb(Infinity, { clip: null, rest: true });
    eq([g.A.state, g.A.clipped.filter((c) => !c).length, g.A.stats.clips], ['top', route.bolts.filter((b) => !b.auto).length, 0], 'a solo of the player bolts tops too (skipping is legal)');
  }
});

// =====================================================================================
// 3. Rules
// =====================================================================================
block('tune: the numbers the GDD fixes', () => {
  eq([RT.clipT, RT.clipHigh, RT.clipHung, RT.clipCost, RT.clipMiss, RT.clipSlack], [0.8, 0.15, 0.15, { perfect: 1, good: 2, ok: 3.5 }, 6, 1.2], 'the clip (GDD 2.2)');
  eq([RT.slack, RT.groundClear, RT.whip, RT.hungEnergy, RT.catchBase, RT.catchPerM], [0.6, 1, 6, 0.7, 3, 0.5], 'the fall (GDD 2.3)');
  eq([RT.restBudget, RT.noHandsK, RT.brushCatches, RT.brushWin, RT.brushCost], [{ jug: 25, kneebar: 45, ledge: 60 }, 1.6, 4, 1.15, 10], 'rests and the brush (GDD 2.1, 3)');
  eq([RT.styleMult, RT.boldPts, RT.energyPts, RT.goes, RT.linkT], [{ onsight: 3, redpoint: 1.5, worked: 0.5 }, 150, 4, 3, 0.38], 'styles and score (GDD 2.4)');
  eq([NEUTRAL_MODS.maxFalls, NEUTRAL_MODS.stretch, NEUTRAL_MODS.clipT], [4, 0.06, 0.1], 'the workhorse rope');
});

block('rope: the fall formula', () => {
  near(ropeFall(10, 10, 0.06).dist, 0.6 + 0.06 * 11.5, 1e-9, 'bolt at the waist: slack + stretch');
  near(ropeFall(10, 8, 0.06).dist, 4 + 0.6 + 0.06 * 11.5, 1e-9, '2 m above the bolt: 2 x 2 + slack + stretch');
  near(ropeFall(10, 8, 0.06, true).dist - ropeFall(10, 8, 0.06).dist, 1.2, 1e-9, 'clipping adds 1.2 m');
  near(ropeFall(10, 8, 0.10).dist - ropeFall(10, 8, 0.06).dist, 0.04 * 11.5, 1e-9, 'a stretchier rope falls further');
  ok(ropeFall(12, 9, 0.06).dist >= 6 && ropeFall(12, 9, 0.06).dist <= 8, 'one skipped bolt (3 m out): a 6-8 m whipper');
  ok(ropeFall(10, 10, 0.06).dist < 1.6, 'bolt at the waist: about 1.5 m');
  eq(ropeFall(4.4, 2.9, 0.06), { dist: 4.4, ground: true }, 'ending within 1 m of the ground: the ground, from the waist height');
  ok(!ropeFall(3.6, 2.9, 0.06).ground && 3.6 - ropeFall(3.6, 2.9, 0.06).dist >= 1, 'ending above 1 m: held');
  const below = ropeFall(2.2, 2.9, 0.06);
  ok(!below.ground && below.dist <= 1.2 + 1e-9 && below.dist > 0, 'bolt above the waist: the rope always holds, never lower than standing height', below);
  ok(!ropeFall(1.5, 2.9, 0.1, true).ground, 'even with the rope in her hand');
  eq(ropeFall(0.75, 2.9, 0.06), { dist: RT.minFall, ground: false }, 'held from above right off the ground: she sags onto the rope (minFall), never a 0 m fall');
  const R = generateRoute('miele');
  eq(fallFrom(R, 5, -1), { dist: waistAt(R, 5), ground: true }, 'fallFrom() with no bolt clipped: the ground');
  eq(fallFrom(R, 9, 1), ropeFall(waistAt(R, 9), R.bolts[1].y, NEUTRAL_MODS.stretch), 'fallFrom() = the formula at that stance');
});

block('clip: timing, judgement, cost', () => {
  // a player bolt with a real choice of stances (a high clip exists), with the bolt below already clipped
  const { route, A, bot } = start('fico-secco');
  const b = route.bolts.find((x) => !x.auto && x.clipLast > x.clipFirst);
  ok(!!b, 'a bolt with a high clip exists');
  eq([A.clippable(), A.clipPress(0)], [null, false], 'nothing to clip at the start');
  bot.climb(b.clipFirst, { clip: (x) => x.i < b.i });
  eq([A.stanceIdx, A.clippable() && A.clippable().i], [b.clipFirst, b.i], 'in reach from clipFirst');
  eq(lastEv(A, 'clipReady').bolt, b.i, 'clipReady when it comes into reach');
  bot.settle();
  const draws = A.drawsLeft, t0 = bot.t;
  ok(A.clipPress(t0) === true && A.state === 'clip', 'CLIP starts the clip');
  const cs = lastEv(A, 'clipStart');
  eq([cs.bolt, cs.high, cs.hand === 'L' || cs.hand === 'R'], [b.i, true, true], 'clipStart payload');
  near(cs.T, 0.8 + 0.15 + 0.1, 1e-9, 'a high clip: 0.80 + 0.15 + rope weight 0.10');
  near(A.clip.dp - t0, cs.T, 1e-9, 'the click comes T after the tap');
  eq([A.clip.bolt, A.clip.hand, A.clip.high, A.clip.t0], [b.i, cs.hand, true, t0], 'A.clip while clipping');
  // one arm: the hand that does not clip holds her, at the one-arm rate
  const other = cs.hand === 'L' ? A.R : A.L;
  near(A.energyRate(), -A.drainBase() * HOLD_TYPES[route.holds[other].type].drain * TUNE.restDrain, 1e-9, 'drain while clipping = the other hand x restDrain');
  const dL = HOLD_TYPES[route.holds[A.L].type].drain, dR = HOLD_TYPES[route.holds[A.R].type].drain;
  ok(dL === dR || (cs.hand === 'L') === (dL > dR), 'she hangs on the better hold');
  eq(A.fallIfNow(), fallFrom(route, A.stanceIdx, A.lastClip, A.M, true), 'fallIfNow() counts the rope in her hand');
  A.press(t0 + 0.05);
  eq(A.state, 'clip', 'a double tap right after CLIP is ignored');
  ok(A.shake(t0 + 0.06) === 0 && A.state === 'clip', 'no shaking while clipping');
  bot.to(A.clip.dp + bot.lat);
  const e0 = A.energy, sc0 = A.score, combo0 = A.combo;
  A.press(bot.t);
  const ce = lastEv(A, 'clip');
  eq([A.state, A.clipped[b.i], A.lastClip, A.drawsLeft, A.hung[b.i]], ['hang', true, b.i, draws - 1, true], 'clipped: the draw left the harness');
  eq([ce.bolt, ce.q, ce.cost, ce.auto, ce.pts], [b.i, 'perfect', 1, false, A.score - sc0], 'clip payload (perfect: 1 energy)');
  near(e0 - A.energy, 1, 1e-9, 'a perfect clip costs 1');
  near(Math.abs(ce.off), 0, 1e-9, 'off = 0 on the click');
  eq(A.combo, combo0 + 1, 'a perfect clip feeds the combo');
  eq(A.clippable(), null, 'nothing more in reach');
  near(A.runout, 0, 1e-9, 'run-out 0 with the bolt above the waist');
  // good / ok on the next player bolts, from the second stance (not high), with the CLIP button as second tap
  const cost = {};
  for (const [q, f] of [['good', (w) => (w.perfect + w.good) / 2], ['ok', (w) => -(w.good + w.ok) / 2]]) {
    const nb = route.bolts.find((x) => !x.auto && !A.clipped[x.i] && x.i > A.lastClip);
    bot.climb(Math.min(nb.clipFirst + 1, nb.clipLast), { clip: (x) => x.i < nb.i });
    bot.settle();
    A.clipPress(bot.t);
    const s = lastEv(A, 'clipStart'), high = nb.clipLast > nb.clipFirst && A.stanceIdx === nb.clipFirst;
    near(s.T, 0.8 + (high ? 0.15 : 0) + 0.1, 1e-9, `clip time from stance ${A.stanceIdx}: ${high ? 'high' : 'not high'}`);
    const off = f(A.clip.w);
    bot.to(A.clip.dp + bot.lat + off);
    const e1 = A.energy, c1 = A.combo;
    ok(A.clipPress(bot.t) === true, 'CLIP is also the second tap');
    const e = lastEv(A, 'clip');
    cost[q] = e1 - A.energy;
    eq([e.q, e.cost, A.clipped[nb.i]], [q, RT.clipCost[q], true], `a ${q} clip`);
    near(e.off, off, 1e-9, `${q}: off`);
    eq(A.combo, q === 'ok' ? 0 : c1, `${q}: combo ${q === 'ok' ? 'reset' : 'kept'}`);
  }
  near(cost.good, 2, 1e-9, 'good costs 2'); near(cost.ok, 3.5, 1e-9, 'ok costs 3.5');
  eq(A.stats.clips, 3, 'stats.clips');
  sane(A, 'sane after the clips');
  // rope weight and floor
  const light = start('fico-secco', { clipT: 0 });
  light.bot.climb(route.bolts[0].clipLast, { clip: null }); light.bot.settle(); light.A.clipPress(light.bot.t);
  near(lastEv(light.A, 'clipStart').T, 0.8 + (route.bolts[0].clipLast === route.bolts[0].clipFirst ? 0 : 0), 1e-9, 'no rope weight, last stance: 0.80 s');
  const floor = start('fico-secco', { clipT: -2 });
  floor.bot.climb(route.bolts[0].clipLast, { clip: null }); floor.bot.settle(); floor.A.clipPress(floor.bot.t);
  near(lastEv(floor.A, 'clipStart').T, RT.clipMin, 1e-9, 'never faster than clipMin');
});

block('clip: fumble', () => {
  const { route, A, bot } = start('fico-secco');
  const b = route.bolts[0];
  bot.climb(b.clipLast, { clip: null });
  bot.settle();
  // late: never tap
  A.clipPress(bot.t);
  const c = A.clip, e0t = bot.t;
  bot.to(c.dp + bot.lat + c.w.ok - 0.004);
  eq(A.state, 'clip', 'still clipping inside the window');
  const e0 = A.energy;
  bot.to(c.dp + bot.lat + c.w.ok + 0.02);
  const m = lastEv(A, 'clipMiss');
  eq([A.state, A.clip, A.clipped[b.i], A.stats.clipMiss, A.combo], ['hang', null, false, 1, 0], 'a fumble: back to the hang, the bolt unclipped');
  eq([m.bolt, m.cost, m.off > 0], [b.i, 6, true], 'clipMiss payload (late)');
  ok(e0 - A.energy >= 6 && e0 - A.energy < 6.3, 'a fumble costs 6');
  eq(A.clippable() && A.clippable().i, b.i, 'CLIP stays lit');
  ok(bot.t - e0t > 0.9, 'the fumble took the whole clip time');
  // early: tap long before the click
  A.clipPress(bot.t);
  A.press(bot.t + TUNE.grace + 0.02);
  const m2 = lastEv(A, 'clipMiss');
  eq([A.state, A.stats.clipMiss, m2.off < 0, A.clipped[b.i]], ['hang', 2, true, false], 'tapping before the gate is in reach is a fumble too');
  // third time lucky
  bot.t += TUNE.grace + 0.02;
  ok(bot.clip(0) && A.clipped[b.i], 'try again: clipped');
  eq(evs(A, 'clipSkip').length, 0, 'no skip was announced');
  // pumping out on a fumble is a fall with the rope in her hand
  const nb = route.bolts.find((x) => !x.auto && x.i > 0);
  bot.climb(nb.clipLast, { clip: (x) => x.i < nb.i });
  bot.settle();
  const want = fallFrom(route, A.stanceIdx, A.lastClip, A.M, true), plain = fallFrom(route, A.stanceIdx, A.lastClip, A.M, false);
  A.clipPress(bot.t);
  A.energy = 4;
  bot.to(A.clip.dp + bot.lat + A.clip.w.ok + 0.02);
  if (want.ground) eq([A.state, lastEv(A, 'fall').ground], ['fall', true], 'pumped out while clipping, too close to the ground');
  else {
    const rf = lastEv(A, 'ropeFall');
    eq([A.state, rf.clipping, rf.reason, rf.bolt], ['hung', true, 'pump', nb.i - 1], 'pumped out while clipping: a rope fall, clipping: true');
    near(rf.dist, want.dist, 1e-9, 'with 1.2 m more rope out');
    near(rf.dist - plain.dist, 1.2, 1e-9, 'exactly the slack in her hand');
  }
  eq(A.clipped[nb.i], false, 'the bolt she was clipping is not clipped');
  sane(A, 'sane after the fumbles');
});

block('clip: skip and boldness', () => {
  const { route, S, A, bot } = start('prima-luce');
  const b = route.bolts.find((x) => !x.auto && x.i > 0);
  bot.climb(b.clipLast, { clip: (x) => x.i < b.i });
  eq([A.clippable().i, evs(A, 'clipSkip').length], [b.i, 0], 'at the last clip stance the bolt is still in reach');
  const before = A.fallIfNow().dist;
  bot.move(0);
  eq([lastEv(A, 'clipSkip').bolt, A.skipped[b.i], A.clipped[b.i], A.stats.skips], [b.i, true, false, 1], 'launching past it: clipSkip');
  ok(A.clippable() === null || A.clippable().i > b.i, 'a skipped bolt is behind her');
  ok(A.fallIfNow().dist > before || A.fallIfNow().ground, 'the fall got longer');
  eq(A.lastClip, b.i - 1, 'the rope is still through the bolt below');
  bot.climb(Infinity);
  const top = lastEv(A, 'top'), g = route.grade;
  eq([A.state, top.skipped, top.style, top.clean, top.flash], ['top', 1, 'onsight', true, true], 'skipping is legal: still an onsight');
  eq(top.bonus, Math.round((400 + 150 * g) * 3 + top.energy * 4 + 1 * 150 * (1 + 0.15 * g)), 'bonus = style x3 + energy x4 + boldness per bolt');
  S.finishAttempt();
  eq([S.result.skipped, S.result.clips], [1, route.bolts.length - 1], 'RouteResult counts the skip');
  // the same go with every bolt clipped pays no boldness
  const full = start('prima-luce');
  full.bot.climb(Infinity);
  const t2 = lastEv(full.A, 'top');
  eq(t2.bonus, Math.round((400 + 150 * g) * 3 + t2.energy * 4), 'no skipped bolt, no boldness');
  // boldness is paid only at the anchor
  const low = start('prima-luce');
  low.bot.climb(route.bolts[1].clipLast + 1, { clip: (x) => x.i === 0 });
  const sc = low.A.score;
  low.bot.miss();
  eq(low.A.score, sc, 'a fall pays nothing for the bolts skipped');
  sane(A, 'sane after a skip'); sane(low.A, 'sane after a run-out fall');
});

block('fall: the ground before bolt 1', () => {
  const { route, S, A, bot } = start('prima-luce');
  eq(A.fallIfNow(), { dist: waistAt(route, 0), ground: true }, 'fallIfNow() on the ground side of bolt 1');
  bot.move(0);
  bot.miss('late');
  const f = lastEv(A, 'fall');
  eq([A.state, A.done, A.result, A.fallReason, A.groundFall, A.clean, A.falls], ['fall', true, 'fall', 'late', true, false, 0], 'a miss before the first clip: the go ends on the ground');
  eq([f.reason, f.ground, evs(A, 'ropeFall').length, lastEv(A, 'miss').reason], ['late', true, 0, 'late'], 'fall {reason, ground: true}, no ropeFall');
  near(f.dist, waistAt(route, 1), 1e-9, 'from the height of her waist');
  const n = A.events.length;
  A.press(bot.t + 1); A.clipPress(bot.t + 1.1); A.shake(bot.t + 1.2); A.lower(bot.t + 1.3); A.brush(bot.t + 1.4);
  eq([A.state, A.events.length], ['fall', n], 'nothing answers after the go is done');
  eq(S.finishAttempt(), 'retry', 'two goes left');
  eq([S.result.groundFalls, S.result.falls, S.result.goes, S.result.topped, S.result.style], [1, 0, 1, false, 'none'], 'RouteResult: a ground fall is not a rope fall');
  // early
  const e = start('prima-luce');
  e.bot.miss('early');
  eq([e.A.state, e.A.fallReason, lastEv(e.A, 'miss').reason], ['fall', 'early', 'early'], 'an early tap is a miss too');
  // too close to the ground for the rope: skip bolt 2 above a clipped bolt 1 and come off high
  let found = null;
  for (const row of ROUTE_TABLE) {
    const R = generateRoute(row.id);
    for (let s = R.bolts[0].clipLast + 1; s < R.moves.length && !found; s++) if (!R.moves[s].auto && fallFrom(R, s, 0).ground) found = { id: row.id, s };
    if (found) break;
  }
  if (ok(!!found, 'some route has a stance where only bolt 1 clipped means the ground')) {
    const g = start(found.id, { draws: 1 }); // one draw: the cruise cannot clip bolt 2 either
    g.bot.climb(found.s);
    eq([g.A.lastClip, g.A.fallIfNow().ground], [0, true], `${found.id} stance ${found.s}: fallIfNow() says ground`);
    g.bot.miss();
    eq([g.A.state, lastEv(g.A, 'fall').ground, g.A.falls], ['fall', true, 0], 'the rope is too long for that fall: the ground');
  }
  sane(A, 'sane on the ground');
});

block('fall: the rope, hung, back on, lowered', () => {
  const { route, S, A, bot } = start('miele');
  const b = route.bolts[0];
  const s = timedFrom(route, b.clipLast + 1);
  bot.climb(s);
  bot.settle();
  const want = fallFrom(route, s, A.lastClip, A.M);
  ok(!want.ground && A.lastClip >= 0, 'a held fall is expected here');
  eq(A.fallIfNow(), want, 'fallIfNow() = fallFrom() at the stance');
  A.energy = 30;
  const max0 = A.maxEnergy, tFall0 = bot.t;
  bot.miss('late');
  const rf = lastEv(A, 'ropeFall');
  eq([A.state, A.done, A.result, A.falls, A.clean, A.fallReason], ['hung', false, null, 1, false, 'late'], 'the rope holds: hung, the go goes on, no longer clean');
  eq([rf.bolt, rf.reason, rf.clipping, rf.whip], [A.lastClip, 'late', false, want.dist >= 6], 'ropeFall payload');
  near(rf.dist, want.dist, 1e-9, 'dist = 2 x above the bolt + slack + stretch');
  near(rf.T, RT.hangT[0] + RT.hangT[1] * Math.sqrt(want.dist), 1e-9, 'T: the fall and the swing');
  eq([A.rope.dist, A.rope.T, A.rope.bolt, A.rope.stance], [rf.dist, rf.T, A.lastClip, s], 'A.rope while hung');
  near(A.maxEnergy, max0 - (3 + 0.5 * want.dist), 1e-9, 'max energy -(3 + 0.5 x dist)');
  near(A.energy, 0.7 * A.maxEnergy, 0.05, 'energy back to 70% of max');
  eq([A.biggestFall, A.flight, A.canRest, A.clippable() === null || true], [want.dist, null, false, true], 'biggestFall, no flight, no rest on the rope');
  // nothing drains on the rope, and BACK ON waits for the swing
  const e1 = A.energy;
  A.press(bot.t + 0.05);
  eq(A.state, 'hung', 'BACK ON does not answer while she swings');
  ok(A.shake(bot.t + 0.06) === 0 && A.clipPress(bot.t + 0.07) === false, 'no shake, no clip on the rope');
  bot.to(A.rope.t0 + A.rope.T - 0.02); A.press(bot.t);
  eq([A.state, A.energy], ['hung', e1], 'still hung just before T, energy unchanged');
  bot.to(A.rope.t0 + A.rope.T + 0.01); A.press(bot.t);
  const bo = lastEv(A, 'backOn'), st = Math.min(route.bolts[A.lastClip].resume, s);
  eq([A.state, bo.stance, bo.bolt, A.stanceIdx, A.moveIdx, A.rope], ['hang', st, A.lastClip, st, st, null], 'BACK ON: from the stance of the last clipped bolt');
  eq([A.L, A.R], [handsAt(route, st).L, handsAt(route, st).R], 'her hands are those of that stance');
  A.press(bot.t + 0.1);
  eq(A.state, 'hang', 'the main button is locked for a moment after BACK ON');
  A.press(bot.t + RT.backLock + 0.01);
  eq(A.state, 'flight', 'then it launches');
  bot.t += RT.backLock + 0.01;
  sane(A, 'sane after BACK ON');
  // a second fall, then LOWER
  bot.hit(0);
  eq(A.lower(bot.t), false, 'LOWER only answers on the rope');
  bot.miss('late');
  eq([A.state, A.falls], ['hung', 2], 'second fall held');
  eq(A.lower(bot.t + 0.1), true, 'LOWER answers at once');
  eq([A.state, A.done, A.result, lastEv(A, 'lowered').reason], ['lowered', true, 'lowered', 'player'], 'lowered {reason: player}');
  eq(S.finishAttempt(), 'retry', 'the visit goes on');
  eq([S.result.falls, S.result.groundFalls, S.result.topped, S.result.goes], [2, 0, false, 1], 'RouteResult after a lowered go');
  near(S.result.biggestFall, Math.round(Math.max(want.dist, A.biggestFall) * 10) / 10, 1e-9, 'biggestFall');
  ok(S.result.highPoint > 3 && S.result.highPoint < route.length && S.result.meters === S.result.highPoint, 'high point and metres of the go');
  // the soft rope: half the loss; the stretchy rope: a longer fall
  const soft = start('miele', { catchK: 0.5, stretch: 0.1 });
  soft.bot.climb(s); soft.bot.settle();
  const w2 = fallFrom(route, s, soft.A.lastClip, soft.A.M), m2 = soft.A.maxEnergy;
  soft.bot.miss();
  near(lastEv(soft.A, 'ropeFall').dist, w2.dist, 1e-9, '10% stretch: the fall of that rope');
  ok(w2.dist > want.dist, 'longer than on the 6% rope');
  near(m2 - soft.A.maxEnergy, (3 + 0.5 * w2.dist) * 0.5, 1e-9, 'a soft catch: half the loss');
  // energy above 70% stays where it is
  const fresh = start('miele');
  fresh.bot.climb(s); fresh.bot.settle();
  fresh.bot.miss();
  ok(fresh.A.energy >= 0.7 * fresh.A.maxEnergy - 1e-9 && fresh.A.energy <= fresh.A.maxEnergy, 'a fall never takes energy away below the new max');
});

block('fall: falls per go', () => {
  for (const maxFalls of [4, 3, 1]) {
    const { route, S, A, bot } = start('miele', { maxFalls });
    const s = timedFrom(route, route.bolts[0].clipLast + 1);
    bot.climb(s);
    for (let k = 1; k <= maxFalls; k++) {
      bot.miss();
      if (!ok(A.state === 'hung' && A.falls === k, `maxFalls ${maxFalls}: fall ${k} is held`, A.state)) return;
      bot.backOn();
      bot.climb(s);
    }
    bot.miss();
    const tail = A.events.slice(-2).map((e) => e.type);
    eq([A.state, A.done, A.result, A.falls, tail, lastEv(A, 'lowered').reason], ['lowered', true, 'lowered', maxFalls + 1, ['ropeFall', 'lowered'], 'falls'], `maxFalls ${maxFalls}: one more and she is lowered`);
    eq(A.lower(bot.t + 1), false, 'already lowered');
    ok(A.maxEnergy >= TUNE.minMax, 'max energy never under the floor');
    S.finishAttempt();
    eq(S.result.falls, maxFalls + 1, 'RouteResult.falls');
    sane(A, 'sane when lowered');
  }
});

block('fall: back on below a skipped bolt, crux falls', () => {
  // skip a player bolt, fall above it: she resumes at the bolt that held, and the skipped bolt is ahead again
  const { route, S, A, bot } = start('miele');
  const b = route.bolts.find((x) => !x.auto && x.i >= 2 && !route.bolts[x.i - 1].auto);
  ok(!!b, 'two player bolts in a row exist');
  const s = timedFrom(route, b.clipLast + 1);
  bot.climb(s, { clip: (x) => x.i < b.i });
  eq([A.skipped[b.i], A.lastClip], [true, b.i - 1], 'bolt skipped');
  const want = fallFrom(route, s, b.i - 1, A.M);
  bot.miss();
  if (want.ground) { eq(A.state, 'fall', 'that run-out reaches the ground'); return; }
  ok(lastEv(A, 'ropeFall').dist > fallFrom(route, s, b.i, A.M).dist + 2, 'the skipped bolt made the fall longer');
  bot.backOn();
  const st = route.bolts[b.i - 1].resume;
  eq([A.stanceIdx, A.skipped[b.i], A.clipped[b.i]], [st, false, false], 'back at the lower bolt: the skipped one is ahead again');
  bot.climb(b.clipFirst);
  eq(A.clippable() && A.clippable().i, b.i, 'and can be clipped this time');
  ok(evs(A, 'clipReady').filter((e) => e.bolt === b.i).length >= 2, 'clipReady again after BACK ON');
  // crux falls are recorded for the replica
  const cs = route.secs.findIndex((x) => x.crux), sec = route.secs[cs];
  const c = start('miele');
  c.bot.climb(sec.i0 + 2);
  eq(c.A.secIdx, cs, 'secIdx in the crux');
  c.bot.miss();
  eq([c.A.state, c.A.cruxFalls], ['hung', [cs]], 'a fall in the crux is noted');
  c.bot.backOn(); c.bot.climb(sec.i0 + 2); c.bot.miss();
  eq(c.A.cruxFalls, [cs], 'once');
  c.A.lower(c.bot.t + 0.1); c.S.finishAttempt();
  eq(c.S.result.cruxFalls, [cs], 'RouteResult.cruxFalls');
  const e = start('miele');
  e.bot.climb(route.bolts[0].clipLast); e.bot.miss();
  eq([e.A.state, e.A.secIdx, e.A.cruxFalls], ['hung', 0, []], 'a fall outside the crux is not');
});

block('gear: stick clip', () => {
  const { route, S, A, bot } = start('prima-luce', { preclip: true });
  eq([A.clipped[0], A.lastClip, A.hung[0], A.drawsLeft, A.clippable()], [true, 0, true, NEUTRAL_MODS.draws - 1, null], 'bolt 1 is clipped before she leaves the ground, with one of her draws');
  ok(!A.fallIfNow().ground, 'no ground-fall zone at the start');
  bot.move(0);
  bot.miss();
  const rf = lastEv(A, 'ropeFall');
  eq([A.state, rf.bolt, A.falls], ['hung', 0, 1], 'a miss low down: the rope holds');
  ok(rf.dist >= RT.minFall && rf.dist < 2, `a short fall onto the rope (${rf.dist.toFixed(2)} m)`);
  bot.backOn();
  eq([A.state, A.stanceIdx], ['hang', 1], 'back on where she came off (below the resume stance of bolt 1)');
  bot.climb(Infinity);
  eq([A.state, A.style, evs(A, 'clipReady').some((e) => e.bolt === 0)], ['top', 'worked', false], 'bolt 1 never asks for a clip; the go is worked');
  eq(A.stats.clips, route.bolts.filter((x) => !x.auto).length - 1, 'one clip fewer to do');
  // every stance up to bolt 2: the rope holds with bolt 1 pre-clipped
  for (const row of ROUTE_TABLE) {
    const R = generateRoute(row.id), b1 = R.bolts[1], lastSt = b1.auto ? b1.resume : Math.min(b1.clipFirst + 1, b1.clipLast);
    const decks = [];
    for (let s = 0; s <= lastSt; s++) if (!R.moves[s].auto && fallFrom(R, s, 0).ground) decks.push(s);
    ok(decks.length === 0, `${row.id}: no ground fall up to the clip of bolt 2 with the stick clip`, decks);
  }
});

block('rests: budgets, ledge, kneebar', () => {
  const tapOut = (bot, A, n = 120) => { let sum = 0, taps = 0; for (let i = 0; i < n; i++) { const g = A.shake(bot.t); if (g <= 0) break; sum += g; taps++; bot.wait(TUNE.shakeGap); } return { sum, taps }; };
  // a jug rest: 25
  {
    const { route, A, bot } = start('prima-luce');
    const sec = route.secs.find((x) => x.rest && x.rest.kind === 'jug'), st = sec.i1 + 1;
    bot.climb(st);
    eq([A.stanceIdx, A.canRest, A.restNow().kind, A.restNow().noHands], [st, true, 'jug', false], 'at the jug rest');
    ok(A.energyRate() < 0, 'a jug still drains');
    A.energy = 10;
    const g1 = A.shake(bot.t);
    near(g1, TUNE.shakeTap, 1e-9, 'a tap on a jug gives shakeTap');
    eq([A.state, A.restHand, lastEv(A, 'restStart').kind, lastEv(A, 'restStart').hand], ['rest', A.restNow().hand, 'jug', A.restHand], 'restStart {hand, kind}');
    near(lastEv(A, 'restBudget').left, sec.rest.budget - g1, 1e-9, 'restBudget {hold, left}');
    eq(lastEv(A, 'restBudget').hold, sec.rest.hold, 'on the rest hold');
    bot.wait(TUNE.shakeGap);
    A.energy = 10;
    const { sum } = tapOut(bot, A);
    near(g1 + sum, sec.rest.budget, 1e-6, `the jug gives back its budget (${sec.rest.budget}) and no more`);
    eq([A.canRest, A.shake(bot.t)], [false, 0], 'then the rest button goes dark');
    const lefts = evs(A, 'restBudget').map((e) => e.left);
    ok(lefts.every((v, i) => i === 0 || v < lefts[i - 1]) && lefts[lefts.length - 1] < 0.05, 'restBudget counts down to 0');
    bot.wait(TUNE.shakeHold + 0.1);
    eq([A.state, lastEv(A, 'restEnd') !== undefined], ['hang', true], 'the shake ends on its own');
    // the cap: a full bar takes nothing from the budget
    const f = start('prima-luce');
    f.bot.climb(st);
    f.A.energy = f.A.maxEnergy;
    eq([f.A.shake(f.bot.t), f.A.restLeft[sec.rest.hold]], [0, sec.rest.budget], 'shaking with a full bar spends no budget');
    sane(A, 'sane after the rest');
  }
  // a poor jug: the recipe budget
  {
    const route = generateRoute('dorico'), poor = route.secs.filter((x) => x.rest).find((x) => x.rest.budget < RT.restBudget[x.rest.kind]);
    if (ok(!!poor, 'dorico has a poor rest')) {
      const { A, bot } = start('dorico');
      bot.climb(poor.i1 + 1, { rest: false });
      if (A.state === 'hung' || A.done) { ok(false, 'perfect taps reach the poor jug without resting', A.state); } else {
        A.energy = 5;
        const { sum } = tapOut(bot, A);
        near(sum, poor.rest.budget, 1e-6, `the last rest of Dorico gives only ${poor.rest.budget}`);
      }
    }
  }
  // a ledge: no hands. No drain, shake x1.6, budget 60
  {
    const { route, A, bot } = start('fico-secco');
    const sec = route.secs.find((x) => x.rest && x.rest.kind === 'ledge'), st = sec.i1 + 1;
    bot.climb(st);
    eq([A.stanceIdx, A.noHands(), A.restNow().kind, A.restNow().noHands, A.energyRate()], [st, true, 'ledge', true, 0], 'standing on the ledge: nothing drains');
    const e0 = A.energy;
    bot.wait(3);
    eq(A.energy, e0, '3 s on the ledge cost nothing');
    A.energy = 5;
    const g1 = A.shake(bot.t);
    near(g1, TUNE.shakeTap * 1.6, 1e-9, 'a tap on a ledge gives x1.6');
    eq([A.state, A.energyRate(), lastEv(A, 'restStart').kind], ['rest', 0, 'ledge'], 'no drain while shaking there');
    bot.wait(TUNE.shakeGap);
    const { sum } = tapOut(bot, A);
    near(g1 + sum, 60, 1e-6, 'a ledge gives back 60');
    // clipping from the ledge is free too
    const nb = A.clippable();
    if (nb) { A.clipPress(bot.t + 1); eq([A.state, A.energyRate()], ['clip', 0], 'clipping from the ledge drains nothing'); }
    // flats: ledge rests x1.2
    const fl = start('fico-secco', { ledgeK: 1.2 });
    fl.bot.climb(st); fl.A.energy = 5;
    near(fl.A.shake(fl.bot.t), TUNE.shakeTap * 1.6 * 1.2, 1e-9, 'mods.ledgeK scales the ledge');
    // leaving the ledge: it drains again
    const lv = start('fico-secco');
    lv.bot.climb(st + 1);
    ok(!lv.A.noHands() && lv.A.energyRate() < 0, 'one move above the ledge she hangs again');
  }
  // a kneebar: a jug without the pad, a ledge with it
  {
    const route = generateRoute('risacca'), sec = route.secs.find((x) => x.rest && x.rest.kind === 'kneebar'), st = sec.i1 + 1;
    const bare = start('risacca');
    bare.bot.climb(st);
    eq([bare.A.noHands(), bare.A.restNow().kind, bare.A.restLeft[sec.rest.hold]], [false, 'jug', 25], 'no kneepad: the kneebar is the jug it is (25)');
    ok(bare.A.energyRate() < 0, 'and it drains');
    bare.A.energy = 5;
    near(bare.A.shake(bare.bot.t), TUNE.shakeTap, 1e-9, 'plain shake gain');
    bare.bot.wait(TUNE.shakeGap);
    near(TUNE.shakeTap + tapOut(bare.bot, bare.A).sum, 25, 1e-6, 'budget 25');
    const pad = start('risacca', { kneebar: true });
    pad.bot.climb(st);
    eq([pad.A.noHands(), pad.A.restNow().kind, pad.A.restLeft[sec.rest.hold], pad.A.energyRate()], [true, 'kneebar', 45, 0], 'with the kneepad: a no-hands rest (45)');
    pad.A.energy = 5;
    near(pad.A.shake(pad.bot.t), TUNE.shakeTap * 1.6, 1e-9, 'shake x1.6');
    pad.bot.wait(TUNE.shakeGap);
    near(TUNE.shakeTap * 1.6 + tapOut(pad.bot, pad.A).sum, 45, 1e-6, 'budget 45');
    eq(lastEv(pad.A, 'restStart').kind, 'kneebar', 'restStart kind kneebar');
  }
  // any jug in a sequence is a 25 rest too, once per go
  {
    const { route, A, bot } = start('prima-luce');
    let st = -1;
    for (let s = 1; s < route.moves.length && st < 0; s++) { const hh = handsAt(route, s); if (!route.moves[s].auto && !restAt(route, s) && (route.holds[hh.L].type === 'jug' || route.holds[hh.R].type === 'jug')) st = s; }
    if (ok(st > 0, 'prima-luce has a jug inside a sequence')) {
      bot.climb(st, { clip: null });
      bot.settle();
      A.energy = 5;
      const { sum } = tapOut(bot, A, 200);
      ok(sum > 20 && sum <= 50 + 1e-6, `plain jugs: ${sum.toFixed(1)} (25 per jug hold)`);
    }
  }
});

block('gear: brush', () => {
  const route = generateRoute('fico-secco'), st = route.secs.find((x) => x.rest).i1 + 1, hold = route.secs.find((x) => x.rest).rest.hold;
  const no = start('fico-secco');
  no.bot.climb(st);
  eq(no.A.brush(no.bot.t), false, 'no brush in the rack: nothing');
  const { A, bot } = start('fico-secco', { brush: true });
  eq(A.brush(0), false, 'not at the start');
  bot.climb(st - 1); bot.settle();
  bot.until(() => !A.cruising && A.stanceIdx === st);
  bot.settle();
  const w0 = A.windows('edge').good, left0 = A.restLeft[hold];
  eq(A.brush(bot.t), true, 'at a rest: brushed');
  eq([A.events.slice(-2).map((e) => e.type), A.brushLeft, A.brushUsed], [['brush', 'restBudget'], 4, true], 'brush {} then restBudget');
  near(A.restLeft[hold], left0 - 10, 1e-9, 'it spends 10 of that rest');
  near(A.windows('edge').good / w0, 1.15, 1e-9, 'windows x1.15');
  eq(A.brush(bot.t + 0.1), false, 'once per go');
  for (let k = 3; k >= 0; k--) { bot.move(0); if (A.state === 'hang') eq(A.brushLeft, Math.max(0, k), `brush catches left ${k}`); }
  bot.settle();
  const A2 = start('fico-secco', { brush: true });
  A2.bot.climb(st);
  A2.A.restLeft[hold] = 4;
  A2.A.brush(A2.bot.t);
  eq(A2.A.restLeft[hold], 0, 'never below an empty rest');
  sane(A, 'sane after the brush');
});

block('gear: draws', () => {
  const route = generateRoute('fico-secco'), B = route.bolts;
  const { S, A, bot } = start('fico-secco', { draws: 2 });
  eq(A.drawsLeft, 2, 'two draws on the harness');
  const third = B[2];
  bot.climb(third.clipFirst);
  eq([A.clipped.slice(0, 3), A.drawsLeft], [[true, true, false], 0], 'the first two bolts took them (the cruise clips too)');
  bot.settle();
  eq([A.clippable(), A.clipPress(bot.t), A.state], [null, false, 'hang'], 'out of draws: CLIP stays dark');
  ok(!evs(A, 'clipReady').some((e) => e.bolt === third.i), 'no clipReady for a bolt she cannot clip');
  bot.climb(Infinity);
  eq([A.state, A.clipped.filter(Boolean).length, lastEv(A, 'top').skipped, evs(A, 'clipSkip').length], ['top', 2, B.length - 2, B.length - 2], 'the rest of the route is one run-out');
  eq(evs(A, 'clipSkip').map((e) => e.bolt), B.slice(2).map((x) => x.i), 'every bare bolt is announced as it falls behind');
  // carried draws weigh: move cost x (1 + 0.5% per draw on the harness)
  const heavy = start('fico-secco', { draws: 14 }), lite = start('fico-secco', { draws: 4 });
  const mv = route.moves[0];
  near(heavy.A.moveCost(mv, 'good') / lite.A.moveCost(mv, 'good'), (1 + 0.005 * 14) / (1 + 0.005 * 4), 1e-9, 'each draw carried: +0.5% move cost');
  heavy.bot.climb(B[0].clipLast + 1);
  ok(heavy.A.drawsLeft < 14, 'draws left the harness');
  heavy.A.combo = 0; // (the flow discount of a combo is not what is measured here)
  near(heavy.A.moveCost(mv, 'good') / lite.A.moveCost(mv, 'good'), (1 + 0.005 * heavy.A.drawsLeft) / (1 + 0.005 * 4), 1e-9, 'lighter after every clip');
  // draws stay in for the next go: faster clips, less to carry, and they do not need a draw
  const v = start('fico-secco', { draws: 3 });
  v.bot.climb(timedFrom(route, B[2].clipLast + 1));
  eq([v.A.clipped.slice(0, 4), v.A.drawsLeft], [[true, true, true, false], 0], 'go 1: three draws hung');
  v.bot.miss(); v.A.lower(v.bot.t + 0.1);
  eq(v.S.finishAttempt(), 'retry', 'go 2');
  eq(v.S.hung.slice(0, 4), [true, true, true, false], 'RouteSession.hung keeps them');
  const g2 = nextGo(v.S);
  eq([g2.A.hung === v.S.hung, g2.A.drawsLeft, g2.A.clipped.some(Boolean), g2.A.lastClip], [true, 0, false, -1], 'go 2 starts with the rope on the ground and nothing on the harness');
  g2.bot.climb(Math.min(B[0].clipFirst + 1, B[0].clipLast), { clip: null }); g2.bot.settle();
  const high = B[0].clipLast > B[0].clipFirst && g2.A.stanceIdx === B[0].clipFirst;
  ok(g2.A.clippable() && g2.A.clipPress(g2.bot.t), 'a hung bolt needs no draw');
  near(lastEv(g2.A, 'clipStart').T, 0.8 + 0.1 - 0.15 + (high ? 0.15 : 0), 1e-9, 'the draw is already hanging: -0.15 s');
  g2.bot.hit(0);
  eq([g2.A.clipped[0], g2.A.drawsLeft], [true, 0], 'clipped without spending a draw');
  g2.bot.climb(B[3].clipFirst); g2.bot.settle();
  eq([g2.A.clipped.slice(0, 4), g2.A.clippable()], [[true, true, true, false], null], 'the bare bolt above still cannot be clipped');
  // a visit can start with draws in place (a later visit never does today, but the option is there)
  const pre = new RouteSession({ route, hung: [true, true] });
  eq([pre.hung.slice(0, 3), pre.startAttempt().drawsLeft], [[true, true, false], NEUTRAL_MODS.draws - 2], 'RouteSession({ hung })');
});

block('links: the cruise', () => {
  const { route, A, bot } = start('miele');
  const li = route.secs.findIndex((x) => x.link), link = route.secs[li], nAuto = link.i1 - link.i0 + 1;
  const autoBolts = route.bolts.filter((b) => b.auto && b.clipFirst >= link.i0 && b.clipLast <= link.i1);
  bot.climb(link.i0);
  // climb() settles: wind back to the moment of the last timed catch through the events
  const on = evs(A, 'cruise')[0], off = evs(A, 'cruise')[1];
  eq([on.on, on.sec, off.on, off.sec], [true, li, false, li], 'cruise {on, sec} at both ends of the link');
  const linkEv = A.events.filter((e) => e.t >= on.t && e.t <= off.t);
  const launches = linkEv.filter((e) => e.type === 'launch' && e.mv.auto), catches = linkEv.filter((e) => e.type === 'catch' && e.auto);
  eq([launches.length, catches.length], [nAuto, nAuto], 'every link move launches and catches on its own');
  ok(launches.every((e) => Math.abs(e.T - 0.38) < 1e-9), 'auto moves fly 0.38 s');
  ok(catches.every((e) => e.q === 'good' && e.auto === true && e.mv.auto && e.pts === 0 && e.cost <= RT.linkCost + 1e-9), 'auto catches: good, no points, the link cost');
  near(launches[0].t - on.t, RT.linkDelay, 1e-9, 'the cruise starts linkDelay after the last timed catch');
  const clipsIn = linkEv.filter((e) => e.type === 'clip');
  eq([clipsIn.map((e) => e.bolt), clipsIn.every((e) => e.auto && e.cost === 0)], [autoBolts.map((b) => b.i), true], 'bolts inside the link are clipped on the way');
  ok(linkEv.filter((e) => e.type === 'clipStart').every((e) => e.auto === true && e.high === false && Math.abs(e.T - RT.linkClipT) < 1e-9), 'auto clipStart {auto: true}');
  near(off.t - on.t, RT.linkDelay + nAuto * RT.linkT + (nAuto - 1) * RT.linkGap + autoBolts.length * (RT.linkClipT + RT.linkGap) - (autoBolts.length ? RT.linkGap : 0) * 0 , 0.2, 'the link takes its moves + its clips');
  eq([A.stanceIdx, A.state, A.cruising, !!restAt(route, A.stanceIdx)], [link.i1 + 1, 'hang', false, true], 'it ends on the rest');
  // inside: no input, no drain
  const g = start('miele');
  g.bot.climb(link.i0 - 1); g.bot.settle();
  g.A.press(g.bot.t); g.bot.hit(0);
  if (g.A.state === 'feet') g.bot.hit(0);
  eq([g.A.cruising, g.A.stanceIdx], [true, link.i0], 'cruising right after the last timed catch');
  const e0 = g.A.energy, sc = g.A.score;
  let presses = 0;
  while (presses < 400) { g.bot.wait(0.05); if (!g.A.cruising) break; g.A.press(g.bot.t); g.A.clipPress(g.bot.t); g.A.shake(g.bot.t); presses++; }
  eq([g.A.stanceIdx, g.A.state, g.A.stats.miss, g.A.score], [link.i1 + 1, 'hang', 0, sc], 'mashing through the link changes nothing');
  near(e0 - g.A.energy, nAuto * RT.linkCost, 0.2, 'the link costs linkCost per move and no hang drain');
  ok(g.A.lockUntil > g.bot.t - 0.06, 'the main button is locked for a moment after the link');
  // a link never pumps her out
  const t = start('miele');
  t.bot.climb(link.i0 - 1); t.bot.settle();
  t.A.press(t.bot.t); t.bot.hit(0); if (t.A.state === 'feet') t.bot.hit(0);
  t.A.energy = 1.2;
  t.bot.until(() => !t.A.cruising);
  ok(t.A.state === 'hang' && t.A.energy >= RT.linkFloor - 0.05 && t.A.falls === 0, `a link never takes the bar below ${RT.linkFloor} (${t.A.energy.toFixed(2)})`);
});

block('difficulty: sections and mods', () => {
  const { route, A } = start('miele');
  const easy = route.secs.find((x) => !x.link && !x.crux), crux = route.secs.find((x) => x.crux), ci = route.secs.indexOf(crux);
  eq(A.secIdx, 0, 'secIdx at the start');
  const w0 = A.windows('edge').good;
  near(w0, TUNE.win.good * gradeParams(easy.g).win * HOLD_TYPES.edge.win * RT.win * route.win, 1e-9, 'windows from the section grade (x the route\'s own factor), not the route grade');
  const mvE = route.moves[easy.i0], mvC = route.moves[crux.i0];
  near(A.flightTime(mvC) / (Math.max(0.42 / gradeParams(crux.g).speed, Math.min(1.1, Math.max(0.62, 0.5 + 0.5 * mvC.d))) * (mvC.dyno ? TUNE.dynoFlight : 1)), gradeParams(crux.g).speed, 1e-9, 'flight speed from the section of the move');
  ok(A.moveCost({ ...mvE, sec: ci }, 'good') > A.moveCost(mvE, 'good'), 'the same move costs more in a harder section');
  near(A.moveCost(mvE, 'perfect') / A.moveCost(mvE, 'good'), TUNE.timingMult.perfect, 1e-9, 'timing still sets the cost');
  // beta pips widen the windows of their section only
  const beta = start('miele', { betaWin: { [ci]: 1.05 ** 3 } });
  near(beta.A.windows('edge').good, w0, 1e-9, 'beta: other sections unchanged');
  beta.bot.climb(crux.i0);
  const plain = start('miele'); plain.bot.climb(crux.i0);
  beta.A.energy = plain.A.energy = 80; beta.A.chalk = plain.A.chalk = 0;
  near(beta.A.windows('crimp').good / plain.A.windows('crimp').good, 1.05 ** 3, 1e-9, 'beta: x1.05 per pip in the crux');
  // the rack: drain, cost, drag, feet window, chalk
  const base = start('risacca'), m = start('risacca', { drainK: 0.88, costK: 0.9, dragPerM: 0, feetWin: 1.2, chalkWin: 1.2, chalkCatchesAdd: -1 });
  base.bot.move(0); m.bot.move(0);
  near(m.A.energyRate() / base.A.energyRate(), 0.88 / (1 + NEUTRAL_MODS.dragPerM * base.A.ropeOut), 1e-9, 'mods.drainK and mods.dragPerM scale the hang drain');
  near(m.A.moveCost(mvE, 'good') / base.A.moveCost(mvE, 'good'), 0.9, 1e-9, 'mods.costK scales the move cost');
  ok(base.A.ropeOut > 1.5 && Math.abs(base.A.ropeOut - (base.A.height + RT.ropeBase)) < 1e-9, 'rope out = her height + the belayer side');
  const r2 = generateRoute('risacca'), cut = r2.moves.findIndex((x) => x.feetCut);
  base.bot.climb(cut); m.bot.climb(cut);
  base.bot.settle(); m.bot.settle();
  base.A.energy = m.A.energy = 80; base.A.chalk = m.A.chalk = 0; base.A.allez = m.A.allez = 0;
  base.A.press(base.bot.t); base.bot.hit(0); m.A.press(m.bot.t); m.bot.hit(0);
  eq([base.A.state, m.A.state, lastEv(base.A, 'feetCut').T], ['feet', 'feet', TUNE.feetT], 'feet cut after the catch');
  near(m.A.feet.w.good / base.A.feet.w.good, 1.2, 0.02, 'mods.feetWin widens the feet window');
  // chalk: the bubble you packed
  for (const [mods, win, add] of [[{}, 1.15, 0], [{ chalkWin: 1.1, chalkCatchesAdd: 1 }, 1.1, 1], [{ chalkWin: 1.2, chalkCatchesAdd: -1 }, 1.2, -1]]) {
    const c = start('miele', mods);
    c.bot.climb(1); c.bot.settle();
    const wa = c.A.windows('edge').good;
    c.A.spawnBubble('chalk', 2);
    eq(c.A.tapBubble('chalk', c.bot.t + 0.1), true, 'chalk bubble tapped');
    eq(c.A.chalk, gradeParams(c.A.secG).chalkCatches + add, `chalk lasts ${3 + add} catches`);
    near(c.A.windows('edge').good / wa, win, 1e-9, `chalk window x${win}`);
  }
  // no JUMP on rock
  const j = start('tramontana');
  eq([j.A.planJump(), j.A.jump, j.A.jumpArmed], [null, null, false], 'no JUMP bubble on rock');
  // the economy: a move costs less and the bar tires less than on the board
  const cost = A.moveCost(mvE, 'good');
  near(cost, (TUNE.costBase + TUNE.costPerM * mvE.d) * TUNE.costAngle(route.angle) * HOLD_TYPES[route.holds[mvE.to].type].cost * (1 + TUNE.gradeCost * easy.g) * RT.costK * route.pump * (1 + 0.005 * A.drawsLeft), 1e-9, 'move cost = the board formula at the section grade x ROUTE_TUNE.costK x route.pump x draws');
  const hot = start('tramontana'), cool = start('prima-luce');
  near(hot.A.windows('edge').good / (TUNE.win.good * gradeParams(hot.route.secs[0].g).win * HOLD_TYPES.edge.win), hot.route.win, 1e-9, 'route.win scales every window of the route');
  near(cool.A.drainBase(), TUNE.drainBase(cool.route.angle) * RT.drainK * cool.route.pump * (1 + NEUTRAL_MODS.dragPerM * cool.A.ropeOut), 1e-9, 'hang drain = the board law x ROUTE_TUNE.drainK x route.pump x rope drag');
  const f = start('miele'); f.bot.settle(); f.A.press(0.5); f.bot.t = 0.5; f.bot.hit(f.A.flight.w.perfect + 0.005);
  const ce = lastEv(f.A, 'catch');
  near(100 - f.A.maxEnergy, ce.cost * RT.fatigue, 1e-9, 'fatigue: max energy loses ROUTE_TUNE.fatigue x the cost');
});

block('visit: styles over three goes', () => {
  const route = generateRoute('prima-luce'), s = timedFrom(route, route.bolts[0].clipLast + 1);
  // go 1 falls and lowers, go 2 tops with a fall (worked), go 3 clean (redpoint)
  const v = start('prima-luce');
  eq([v.S.kind, v.S.route === route, v.S.problem === route, v.S.board === route.holds, v.S.attemptNo, v.S.goes, v.S.over, v.S.score, v.S.firstEver], ['route', true, true, true, 1, 3, false, 0, true], 'a fresh RouteSession');
  ok(route.holds.every((h) => v.S.boardById[h.id] === h), 'boardById');
  v.bot.climb(s); v.bot.miss(); v.A.lower(v.bot.t + 0.1);
  eq([v.S.finishAttempt(), v.S.finishAttempt(), v.S.attemptNo, v.S.over], ['retry', 'retry', 2, false], 'go 1 lowered: retry (finishAttempt is idempotent)');
  eq([v.S.result.style, v.S.result.topped, v.S.result.goes], ['none', false, 1], 'nothing yet');
  const g2 = nextGo(v.S);
  g2.bot.climb(s); g2.bot.miss(); g2.bot.backOn(); g2.bot.climb(Infinity);
  const top2 = lastEv(g2.A, 'top');
  eq([g2.A.state, g2.A.style, top2.style, top2.clean, top2.flash], ['top', 'worked', 'worked', false, false], 'go 2: the anchor with a fall = worked');
  eq(top2.bonus, Math.round((400 + 150 * route.grade) * 0.5 + top2.energy * 4), 'worked: x0.5');
  eq([v.S.finishAttempt(), v.S.over, v.S.completed], ['retry', false, false], 'a worked top with a go left: retry for the redpoint');
  eq([v.S.result.style, v.S.result.topped, v.S.result.clean, v.S.bestG], ['worked', true, false, route.grade], 'worked counts as a top');
  const g3 = nextGo(v.S);
  eq(g3.A.drawsLeft, NEUTRAL_MODS.draws - route.bolts.length, 'go 3: every draw is in the rock');
  g3.bot.climb(Infinity);
  const top3 = lastEv(g3.A, 'top');
  eq([g3.A.style, top3.clean, top3.flash], ['redpoint', true, false], 'go 3 clean: redpoint (the onsight is gone)');
  eq(top3.bonus, Math.round((400 + 150 * route.grade) * 1.5 + top3.energy * 4), 'redpoint: x1.5');
  eq([v.S.finishAttempt(), v.S.over, v.S.completed], ['over', true, true], 'over');
  const r = v.S.result;
  eq([r.style, r.topped, r.clean, r.goes, r.falls, r.groundFalls, r.highPoint, r.firstEver], ['redpoint', true, true, 3, 2, 0, route.length, true], 'RouteResult of the visit: the best style');
  eq(r.score, v.A.score + g2.A.score + g3.A.score, 'score = the three goes');
  near(r.meters, Math.round((v.A.high + 2 * route.length) * 10) / 10, 0.11, 'metres climbed add up');
  eq(v.S.log.length, 2, 'both tops logged');
  // a clean first go that is not the first ever: redpoint
  const again = start('prima-luce', {}, { firstEver: false });
  again.bot.climb(Infinity);
  eq([again.A.style, again.S.finishAttempt(), again.S.result.firstEver], ['redpoint', 'over', false], 'not the first go ever: redpoint');
  // three goes without a top
  const bad = start('prima-luce');
  let res = null, n = 0;
  for (let k = 0; k < 5 && res !== 'over'; k++) { const g = k === 0 ? bad : nextGo(bad.S); g.bot.miss(); res = bad.S.finishAttempt(); n++; }
  eq([n, res, bad.S.over, bad.S.completed, bad.S.result.style, bad.S.result.groundFalls, bad.S.result.goes], [3, 'over', true, false, 'none', 3, 3], 'three goes on the ground: over, nothing');
  // goes option, abandoned go
  const one = start('prima-luce', {}, { goes: 1 });
  one.bot.climb(3);
  eq([one.S.finishAttempt(), one.S.result.goes, one.S.result.topped], ['over', 1, false], 'an abandoned go counts as a go');
  // worked on the last go: over, style worked
  const w = start('prima-luce', {}, { goes: 1 });
  w.bot.climb(s); w.bot.miss(); w.bot.backOn(); w.bot.climb(Infinity);
  eq([w.S.finishAttempt(), w.S.result.style, w.S.completed], ['over', 'worked', true], 'worked on the last go');
  // the tap latency the board calibrated carries over and keeps calibrating
  const lat = new RouteSession({ route, latency: 0.05 });
  eq(lat.latency, 0.05, 'latency option');
  lat.calibrate(0.02, 'good'); near(lat.latency, 0.05 + TUNE.latencyRate * 0.02, 1e-12, 'calibrate() as on the board');
  lat.calibrate(0.02, 'ok'); near(lat.latency, 0.05 + TUNE.latencyRate * 0.02, 1e-12, 'sloppy taps do not calibrate');
  eq(new RouteSession({ route }).latency, TUNE.latency, 'default latency');
  let threw = null; try { new RouteSession({}); } catch (e) { threw = e; }
  ok(threw, 'RouteSession without a route throws');
  // mods are copied: a frozen Mods object from gear.js is fine
  const fm = Object.freeze({ ...NEUTRAL_MODS, betaWin: Object.freeze({}), warnings: Object.freeze([]) });
  const fs = new RouteSession({ route, mods: fm });
  ok(fs.mods !== fm && fs.mods.betaWin !== fm.betaWin, 'the session copies its mods');
  eq(Object.keys(fs.mods).sort(), Object.keys(NEUTRAL_MODS).sort(), 'Mods keep exactly the NEUTRAL_MODS keys');
});

block('score', () => {
  const { route, S, A, bot } = start('fico-secco');
  bot.climb(Infinity, { rest: true });
  const g = route.grade;
  const sum = (type) => evs(A, type).reduce((a, e) => a + (e.pts || 0), 0);
  const top = lastEv(A, 'top');
  eq(A.score, sum('catch') + sum('feetCatch') + sum('clip') + top.pts + top.bonus, 'score = move points + clip points + the top');
  const c0 = evs(A, 'clip').find((e) => !e.auto);
  ok(c0.pts > 0 && c0.pts <= Math.round(100 * 2 * (1 + 0.15 * g) * 0.5), 'a clip pays half a move');
  const k0 = evs(A, 'catch')[0];
  eq(k0.pts, Math.round(100 * (1 + 0.1 * 1) * (1 + 0.15 * g)), 'move points as on the board (route grade, combo)');
  eq(top.bonus, Math.round((400 + 150 * g) * 3 + top.energy * 4), 'onsight bonus x3 + energy x4');
  near(top.energy, A.energy, 1e-9, 'top.energy');
  eq(top.pts, A.points('perfect', 1), 'the match pays a move');
});

block('determinism', () => {
  // the same taps give the same go, bubbles included
  const run = (id, seed) => {
    const { S, A, bot } = start(id, { brush: true });
    S.freezeCalib = false;
    const rnd = mulberry32(seed);
    const A0 = A, taps = [];
    for (let guard = 0; guard < 3000 && !A0.done; guard++) {
      bot.settle();
      if (A0.done) break;
      if (A0.state === 'hung') { bot.backOn(); continue; }
      if (manualTimed(A0)) { const off = (rnd() - 0.5) * 0.12; bot.hit(off); taps.push(off); continue; }
      for (const k in A0.bubbles) if (rnd() < 0.7) A0.tapBubble(k, bot.t);
      const b = A0.clippable();
      if (b && rnd() < 0.8 && bot.clip((rnd() - 0.5) * 0.1)) continue;
      if (A0.canRest && rnd() < 0.5) { A0.shake(bot.t); bot.wait(0.16); if (rnd() < 0.2) A0.brush(bot.t); continue; }
      bot.wait(0.2 + rnd() * 0.4);
      bot.move((rnd() - 0.5) * 0.12);
    }
    return JSON.stringify({ ev: A0.events, e: A0.energy, score: A0.score, state: A0.state, lat: S.latency });
  };
  for (const id of ['miele', 'canne-d-organo']) for (const seed of [1, 2, 3]) ok(run(id, seed) === run(id, seed), `${id} seed ${seed}: identical event streams`);
  ok(run('miele', 1) !== run('miele', 2), 'different taps: a different go');
  // bubbles are seeded by the route and the go number
  const a = start('miele'), b = start('miele');
  b.S.attemptNo = 2;
  const c = new RouteAttempt(b.S, b.route);
  ok(a.A.rng() !== c.rng(), 'the bubble rng depends on the go number');
});

block('events: every type seen with its payload', () => {
  // the blocks above produced every outdoor event at least once
  const want = ['clipReady', 'clipStart', 'clip', 'clipMiss', 'clipSkip', 'ropeFall', 'backOn', 'lowered', 'cruise', 'restBudget', 'brush', 'fall', 'top',
    'launch', 'catch', 'miss', 'restStart', 'restEnd', 'shake', 'matchArm', 'feetCut', 'feetCatch', 'bubble', 'bubbleTap'];
  // a go that shows the rest of them: feet miss, match miss, bubble gone, allez
  const { A, bot } = start('risacca', { preclip: true });
  const cut = A.P.moves.findIndex((m) => m.feetCut);
  bot.climb(cut); bot.settle(); A.press(bot.t); bot.hit(0);
  bot.to(A.feet.dp + bot.lat + A.feet.w.ok + 0.02);
  eq([A.state, lastEv(A, 'feetMiss').cost, A.stats.feetMiss], ['hang', TUNE.feetMissCost, 1], 'feetMiss {off, cost}');
  A.energy = TUNE.allezBelow - 1; bot.wait(0.05);
  eq(!!A.bubbles.allez, true, 'Allez! when the bar is low');
  const e0 = A.energy;
  ok(A.tapBubble('allez', bot.t) && A.energy > e0 && A.allez === TUNE.allezCatches, 'allez tapped: energy and two easier catches');
  A.energy = A.maxEnergy;
  bot.climb(Infinity, { rest: true, hangdog: true });
  if (A.state === 'top') ok(true, 'topped'); else ok(false, 'the scripted go reaches the anchor', A.state);
  const m = start('prima-luce');
  m.bot.climb(m.route.moves.length - 1); m.bot.move(0);
  eq(m.A.state, 'match', 'the anchor jug: match armed');
  m.bot.to(m.A.match.dp + m.bot.lat + m.A.match.w.ok + 0.02);
  eq([m.A.state, lastEv(m.A, 'matchMiss').cost, m.A.stats.matchMiss], ['match', TUNE.matchMissCost, 1], 'matchMiss {off, cost}: the chains again');
  m.bot.climb(Infinity);
  eq([m.A.state, m.A.style], ['top', 'onsight'], 'a fumbled match is not a fall: still clean');
  for (const x of [A, m.A]) sane(x, 'sane');
  for (const t of [...want, 'feetMiss', 'matchMiss', 'bubbleGone']) ok(seenTypes.has(t) || [A, m.A].some((x) => evs(x, t).length), `event ${t} was produced and checked`);
});

// =====================================================================================
// 4. Fuzz: random input, random times, every route
// =====================================================================================
const MODS_POOL = [{}, { preclip: true }, { kneebar: true, brush: true }, { draws: 4 }, { maxFalls: 1, stretch: 0.1, catchK: 0.5 }, { draws: 5, preclip: true, brush: true, chalkCatchesAdd: -1 },
  { drainK: 1.3, costK: 1.2 }, { drainK: 0.7, costK: 0.8, feetWin: 1.2, ledgeK: 1.2, betaWin: { 0: 1.15, 2: 1.15, 4: 1.15, 6: 1.15 } }];
let fuzzCalls = 0, fuzzGoes = 0;
const fuzzEnds = { top: 0, fall: 0, lowered: 0 };
for (const row of ROUTE_TABLE) block(`fuzz ${row.id}`, () => {
  const route = generateRoute(row.id);
  let problems = 0;
  const report = (seed, what, detail) => { if (problems++ < 4) ok(false, `seed ${seed}: ${what}`, detail); };
  for (let seed = 1; seed <= FUZZ; seed++) {
    const rnd = mulberry32(seed * 7919 + row.length);
    const mods = { ...NEUTRAL_MODS, ...MODS_POOL[seed % MODS_POOL.length] };
    const S = new RouteSession({ route, mods, firstEver: rnd() < 0.5 });
    let t = 0, lastTag = '';
    try {
      for (let go = 0; go < 3 && !S.over; go++) {
        const A = S.startAttempt(), bot = new Bot(A, t);
        let evChecked = 0;
        const check = (tag) => {
          lastTag = tag;
          const p = attemptProblems(A).concat(eventProblems(A, evChecked));
          evChecked = A.events.length;
          if (p.length) report(seed, `after ${tag} in ${A.state}`, p.slice(0, 3).join('; '));
        };
        // perfect taps to a random height first, so the noise lands everywhere on the route
        const target = Math.floor(rnd() * rnd() * route.moves.length * 1.1);
        const clipP = rnd();
        bot.climb(target, { clip: (b, a) => rnd() < clipP && sensible(b, a), rest: rnd() < 0.5, hangdog: rnd() < 0.5 });
        check('the approach');
        const n = 30 + Math.floor(rnd() * 90);
        for (let i = 0; i < n && !A.done; i++) {
          // when: mostly a random moment; often near the right one, so the go gets somewhere; sometimes a long pause
          const r0 = rnd();
          if (r0 < 0.4 && manualTimed(A)) bot.to(Math.max(bot.t, A[A.state].dp + bot.lat + (rnd() - 0.5) * 0.16));
          else if (r0 < 0.5 && A.state === 'hung') bot.to(A.rope.t0 + A.rope.T + rnd() * 0.3);
          else if (r0 < 0.92) bot.wait(rnd() * 0.5);
          else if (r0 < 0.97) { bot.t += 0.3 + rnd() * 4; }           // a frame hitch: one big step, no updates in between
          else bot.wait(1 + rnd() * 5);
          const r = rnd(), tt = bot.t;
          let tag;
          if (r < 0.42) { A.press(tt); tag = 'press'; }
          else if (r < 0.6) { A.clipPress(tt); tag = 'clipPress'; }
          else if (r < 0.76) { A.shake(tt); tag = 'shake'; }
          else if (r < 0.84) { A.tapBubble(['chalk', 'allez', 'jump', 'nope'][Math.floor(rnd() * 4)], tt); tag = 'tapBubble'; }
          else if (r < 0.9) { A.brush(tt); tag = 'brush'; }
          else if (r < 0.93) { A.lower(tt); tag = 'lower'; }
          else { A.update(tt); tag = 'update'; }
          fuzzCalls++;
          check(tag);
        }
        // whatever state the noise left her in, a player who plays well from here can end the go
        const t0 = bot.t;
        bot.climb(Infinity, { rest: true, hangdog: true });
        check('the way out');
        if (!A.done) report(seed, `stuck in ${A.state} at stance ${A.stanceIdx} after ${lastTag}`, { t: bot.t - t0, energy: A.energy, cruising: A.cruising, lock: A.lockUntil - bot.t });
        else fuzzEnds[A.result]++;
        fuzzGoes++;
        t = bot.t + 3;
        const res = S.finishAttempt();
        const R = S.result;
        if ((res !== 'retry' && res !== 'over') || (res === 'over') !== S.over) report(seed, 'finishAttempt()', res);
        for (const k in R) if (typeof R[k] === 'number' && (!fin(R[k]) || R[k] < 0)) report(seed, `RouteResult.${k}`, R[k]);
        if (!STYLES.includes(R.style) || R.goes !== go + 1 || (R.style !== 'none') !== R.topped || R.clean !== (R.style === 'onsight' || R.style === 'redpoint')) report(seed, 'RouteResult', R);
        if (R.style === 'onsight' && !(S.firstEver && R.goes === 1 && R.falls === 0)) report(seed, 'an onsight that is not one', R);
      }
    } catch (e) { report(seed, `threw after ${lastTag}`, String((e && e.stack) || e).split('\n').slice(0, 3).join(' | ')); }
  }
  ok(problems === 0, `${FUZZ} visits of noise: never throws, never NaN, never stuck (${problems} problems)`);
});
block('fuzz: coverage', () => {
  ok(fuzzCalls >= 1000 * ROUTE_TABLE.length || FUZZ < 40, `${fuzzCalls} random calls over ${fuzzGoes} goes`);
  ok((fuzzEnds.top > 0 && fuzzEnds.fall > 0 && fuzzEnds.lowered > 0) || FUZZ < 40, `goes ended every way: ${JSON.stringify(fuzzEnds)}`);
});

// ---------- report ----------
console.log('');
for (const [name, s] of perSec) console.log(`  ${s.fail ? 'FAIL' : 'ok  '} ${name.padEnd(46)} ${String(s.pass + s.fail).padStart(5)}`);
if (fails.length) {
  console.log(`\n${fails.length} FAILED:`);
  for (const f of fails) console.log('  ' + (f.length > 600 ? f.slice(0, 600) + '…' : f));
  process.exitCode = 1;
} else console.log(`\nroute check: ok (${pass} checks, ${fuzzCalls} fuzz calls)`);

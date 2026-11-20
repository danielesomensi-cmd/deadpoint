// DEADPOINT: Open Air — the rack. Pure JS (no DOM, no three.js), runs in Node (test/meta_check.mjs).
// What every item weighs and does (GDD §3), and how a loadout becomes the Mods a RouteAttempt reads
// (docs/OUTDOOR_TECH.md §2.2 NEUTRAL_MODS, §2.5). Ownership is not decided here: meta.js derive()
// says what is unlocked, this file only knows what each thing does once it is on the harness.
import { TUNE, gradeParams, clamp, MAX_G } from './logic.js';
import { GEAR_SLOTS, DRAWS_MIN, DRAWS_MAX, DEFAULT_LOADOUT, ropeNeed } from './shapes.js';
import { ROUTE_TUNE, ropeFall } from './route.js'; // the fall formula is the rules' own (only read inside functions)

// ---------- The items ----------
// kg: what it weighs. start: owned from the first launch (everything else is earned, see meta.js).
// Shoes: `slab` applies at <= SHOE_LO degrees, `steep` at >= SHOE_HI, a linear blend in between
//   (drain: x hang drain, feet: x feet-cut window, ledge: x ledge / kneebar shake gain).
// Ropes: stretch (fraction of the rope out added to a fall), maxFalls (held falls per go),
//   dragPerM (hang drain +x per metre of rope out: 1% per 3 m on the thick one, a third of that on
//   the thin one), clipT (s the rope's weight adds to every clip; the GDD gives +0.10 for the thick
//   rope, the thin one gets a third like its drag), catchK (x max-energy loss of a held fall).
// Chalk: win (the chalk bubble's window multiplier), catches (added to gradeParams().chalkCatches).
// Extras: one slot. The stick clip stays on the ground (carried: false), so it weighs nothing up there.
export const SHOE_LO = 10, SHOE_HI = 20;
export const GEAR = {
  allround:  { slot: 'shoes', kg: 0.52, start: true, slab: { drain: 1, feet: 1, ledge: 1 }, steep: { drain: 1, feet: 1, ledge: 1 } },
  flats:     { slot: 'shoes', kg: 0.58, slab: { drain: 0.88, feet: 1, ledge: 1.2 }, steep: { drain: 1.08, feet: 0.9, ledge: 1 } },
  talons:    { slot: 'shoes', kg: 0.46, slab: { drain: 1.10, feet: 1, ledge: 0.8 }, steep: { drain: 0.88, feet: 1.2, ledge: 1 } },
  workhorse: { slot: 'rope', kg: 3.96, start: true, len: 60, dia: 10.2, kgPerM: 0.066, stretch: 0.06, maxFalls: 4, dragPerM: 1 / 300, clipT: 0.10, catchK: 1 },
  feather:   { slot: 'rope', kg: 3.64, len: 70, dia: 9.0, kgPerM: 0.052, stretch: 0.10, maxFalls: 3, dragPerM: 1 / 900, clipT: 0.03, catchK: 0.5 },
  draw:      { slot: 'draws', kg: 0.10, start: true, cost: 0.005 },       // each one still on the harness: move cost +0.5%
  block:     { slot: 'chalk', kg: 0.12, start: true, win: 1.15, catches: 0 },
  liquid:    { slot: 'chalk', kg: 0.20, win: 1.10, catches: 1 },
  fine:      { slot: 'chalk', kg: 0.10, win: 1.20, catches: -1 },
  stickclip: { slot: 'extra', kg: 0.65, carried: false, preclip: true },
  kneepad:   { slot: 'extra', kg: 0.16, carried: true, kneebar: true },
  // the brush's own numbers are rules of the go (route.js): once per go at a rest, the next
  // `catches` catches get windows x `win`, and it spends `budget` of that rest's energy budget
  brush:     { slot: 'extra', kg: 0.03, carried: true, brush: true, catches: 4, win: 1.15, budget: 10 },
};

// ---------- Fitness and beta (GDD §4) ----------
// Power 0-10: move cost x(1 - powerCost x Power). Endurance 0-10: hang drain x(1 - enduranceDrain x
// Endurance). Warmed up (two board sends today): hang drain x warmDrain. A beta pip (a send of the
// crux replica, max betaMax per crux): windows x betaWin in that section, per pip.
export const FIT = { max: 10, powerCost: 0.01, enduranceDrain: 0.012, warmDrain: 0.96, betaWin: 1.05, betaMax: 3 };

// numbers only (or numeric strings): booleans, null, arrays and the like count as missing
const num = (v, d = 0) => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN; return Number.isFinite(n) ? n : d; };
const round = (v, k) => Math.round(v * k) / k;
const mix = (a, b, k) => (k <= 0 ? a : k >= 1 ? b : a + (b - a) * k); // lerp with exact ends
const ownsIn = (owned) => (id) => !owned || (typeof owned.has === 'function' ? owned.has(id) : Array.isArray(owned) && owned.includes(id));
const rowOf = (routeRow) => {
  const r = routeRow && typeof routeRow === 'object' ? routeRow : {};
  return { grade: clamp(Math.round(num(r.grade)), 0, MAX_G), length: Math.max(0, num(r.length)), angle: num(r.angle), bolts: Math.max(0, Math.round(num(r.bolts))), timed: Math.max(0, Math.round(num(r.timed))), kneebars: Math.max(0, Math.round(num(r.kneebars))) };
};

// What a pair of shoes does at this wall angle: { drain, feet, ledge } (continuous in the angle).
export function shoeAt(id, angle) {
  const s = GEAR[id] && GEAR[id].slot === 'shoes' ? GEAR[id] : GEAR.allround;
  const k = clamp((num(angle) - SHOE_LO) / (SHOE_HI - SHOE_LO), 0, 1);
  return { drain: mix(s.slab.drain, s.steep.drain, k), feet: mix(s.slab.feet, s.steep.feet, k), ledge: mix(s.slab.ledge, s.steep.ledge, k) };
}

// A loadout that can always be used: unknown ids (and, when `owned` is given, locked ones) fall
// back to the starter kit, draws are an integer in DRAWS_MIN..DRAWS_MAX. `owned`: Set or array of
// gear ids (meta.js derive(save).gear); without it only unknown ids are dropped.
export function sanitizeLoadout(loadout, owned) {
  const lo = loadout && typeof loadout === 'object' ? loadout : {};
  const has = ownsIn(owned);
  const pick = (slot) => {
    const id = lo[slot] === undefined ? DEFAULT_LOADOUT[slot] : lo[slot];
    return GEAR_SLOTS[slot].includes(id) && (id === null || GEAR[id].start || has(id)) ? id : DEFAULT_LOADOUT[slot];
  };
  return { shoes: pick('shoes'), rope: pick('rope'), draws: clamp(Math.round(num(lo.draws, DEFAULT_LOADOUT.draws)), DRAWS_MIN, DRAWS_MAX), chalk: pick('chalk'), extra: pick('extra') };
}

// The rope gate (GDD §3): a route needs 2 x length + 4 m of rope. The only thing a rack can get
// wrong so badly that the go cannot start; everything else is a trade-off.
export const ropeReaches = (ropeId, routeRow) => (GEAR[ropeId] && GEAR[ropeId].slot === 'rope' ? GEAR[ropeId] : GEAR.workhorse).len >= ropeNeed(rowOf(routeRow).length);
export const canStart = (loadout, routeRow) => ropeReaches(sanitizeLoadout(loadout).rope, routeRow);

// What she leaves the ground with (shoes, chalk, every draw, a carried extra) plus the rope she is
// dragging by the time she reaches the anchor (kg per metre x route length).
function rackKg(lo, row) {
  const ex = lo.extra ? GEAR[lo.extra] : null;
  return GEAR[lo.shoes].kg + GEAR[lo.chalk].kg + lo.draws * GEAR.draw.kg + (ex && ex.carried ? ex.kg : 0) + GEAR[lo.rope].kgPerM * row.length;
}

// Loadout -> Mods (exactly the keys of NEUTRAL_MODS, in the same order).
// routeRow: a ROUTE_TABLE entry. ctx: { power, endurance, warm, beta: { [secIdx]: pips } } (meta.js
// derive() + the route's save record); all optional.
export function loadoutMods(loadout, routeRow, ctx = {}) {
  const lo = sanitizeLoadout(loadout), row = rowOf(routeRow), c = ctx && typeof ctx === 'object' ? ctx : {};
  const shoe = shoeAt(lo.shoes, row.angle), rope = GEAR[lo.rope], chalk = GEAR[lo.chalk];
  const power = clamp(num(c.power), 0, FIT.max), endurance = clamp(num(c.endurance), 0, FIT.max), warm = c.warm === true;
  const betaWin = {};
  if (c.beta && typeof c.beta === 'object') {
    for (const k of Object.keys(c.beta)) {
      const sec = Number(k), pips = clamp(Math.floor(num(c.beta[k])), 0, FIT.betaMax);
      if (Number.isInteger(sec) && sec >= 0 && pips > 0) betaWin[sec] = Math.pow(FIT.betaWin, pips);
    }
  }
  const warnings = [];
  if (rope.len < ropeNeed(row.length)) warnings.push('ropeShort');
  if (lo.draws < row.bolts) warnings.push('fewDraws');
  if (row.kneebars > 0 && lo.extra !== 'kneepad') warnings.push('noKneepad');
  return {
    drainK: shoe.drain * (1 - FIT.enduranceDrain * endurance) * (warm ? FIT.warmDrain : 1),
    dragPerM: rope.dragPerM,
    costK: 1 - FIT.powerCost * power,
    drawCost: GEAR.draw.cost,
    clipT: rope.clipT,
    stretch: rope.stretch,
    catchK: rope.catchK,
    maxFalls: rope.maxFalls,
    feetWin: shoe.feet,
    ledgeK: shoe.ledge,
    chalkWin: chalk.win, chalkCatchesAdd: chalk.catches,
    preclip: lo.extra === 'stickclip', kneebar: lo.extra === 'kneepad', brush: lo.extra === 'brush',
    draws: lo.draws, ropeLen: rope.len,
    betaWin,
    warm, power, endurance, weightKg: round(rackKg(lo, row), 100),
    warnings,
  };
}

// RECOMMENDED: the neutral rack bent only where this route asks for it. Shoes: the owned pair that
// drains least at this angle; rope: the thick one unless it does not reach; a draw per bolt; chalk
// stays the block (the other two are a taste); extra: the kneepad where there are kneebars, else the
// stick clip, else the brush.
export function recommend(routeRow, owned) {
  const row = rowOf(routeRow), has = (id) => GEAR[id].start || ownsIn(owned)(id);
  let shoes = DEFAULT_LOADOUT.shoes, best = shoeAt(shoes, row.angle).drain;
  for (const id of GEAR_SLOTS.shoes) { const d = shoeAt(id, row.angle).drain; if (has(id) && d < best - 1e-9) { best = d; shoes = id; } }
  const rope = !ropeReaches(DEFAULT_LOADOUT.rope, row) && has('feather') ? 'feather' : DEFAULT_LOADOUT.rope;
  const extra = row.kneebars > 0 && has('kneepad') ? 'kneepad' : has('stickclip') ? 'stickclip' : has('brush') ? 'brush' : null;
  return { shoes, rope, draws: clamp(row.bolts, DRAWS_MIN, DRAWS_MAX), chalk: DEFAULT_LOADOUT.chalk, extra };
}

// ---------- Readouts: what this rack does on this route ----------
// The fall itself is the rules' own: route.js ropeFall() (GDD §2.3: 2 x waist above the last clipped
// bolt + slack + stretch x rope out, + clipSlack with the rope in her hand; a fall that would stop
// within groundClear of the ground ends on it) and ROUTE_TUNE (waist under the hands, rope between
// the belayer and the foot of the route), read at call time so a tuned sim reads the same numbers.
// FALL is only for the estimate without a Route: the usual height of the first hanger, the usual
// gap under the chains, how far under a bolt her waist still is at the last stance it can be clipped
// from (on the bolts where that is closest), and her waist under the chains at the anchor.
export const FALL = { firstBolt: 3.0, lastBolt: 2.35, lastClip: 0.1, topDrop: 1.28 };

// a fall as the readout counts it: { dist, ground }; a fall to the ground counts for its height
const NO_FALL = { dist: 0, ground: false };
const longer = (a, b) => (b.dist > a.dist ? b : a);

// The longest fall of a go that hangs `draws` draws on a Route: the lowest bolts first (what the CLIP
// button offers), each at the last stance of its range and with the rope in her hand. Bolts she has
// no draw for stay bare, so from the last draw up it is one run-out. An upper bound of route.js
// fallIfNow() over such a go: no fall there can be longer.
// Links are left out twice: she cannot fall while cruising, and a bolt inside a link (`auto`) is
// clipped by the cruise, at its resume stance, with nothing in her hand.
// Falls before the first clip are not rope falls (see groundZone). null: not a usable Route.
function fallsOnRoute(route, draws, stretch, preclip) {
  const y = {};
  for (const h of route.holds) y[h.id] = h.y;
  const W = [], drop = ROUTE_TUNE.waist;
  let L = route.start.L, R = route.start.R;
  W.push((y[L] + y[R]) / 2 - drop);
  for (const mv of route.moves) { if (mv.hand === 'L') L = mv.to; else R = mv.to; W.push((y[L] + y[R]) / 2 - drop); }
  if (!W.every(Number.isFinite)) return null;
  const B = route.bolts, n = route.moves.length;
  let worst = NO_FALL, last = -1, used = 0, next = 0;
  if (preclip && B.length) { last = 0; used = 1; next = 1; } // the stick clip hangs one of her draws on bolt 1
  for (let s = 0; s <= n; s++) {
    for (; next < B.length; next++) {
      const b = B[next];
      if (s < (b.auto ? b.resume : b.clipLast)) break;
      if (used >= draws) continue;                            // no draw left: the bolt goes by
      if (!b.auto && last >= 0) worst = longer(worst, ropeFall(W[s], num(B[last].y), stretch, true));
      last = next; used++;
    }
    if (last >= 0 && (s === n || !route.moves[s].auto)) worst = longer(worst, ropeFall(W[s], num(B[last].y), stretch, false));
  }
  return worst;
}
// The same reading without a Route: evenly spaced bolts, every one clipped by hand.
function fallsOnRow(row, draws, stretch) {
  const n = row.bolts, y0 = Math.min(FALL.firstBolt, row.length * 0.4), y1 = Math.max(y0, row.length - FALL.lastBolt);
  const at = (i) => (n === 1 ? y0 : y0 + ((y1 - y0) * i) / (n - 1));
  const k = Math.min(draws, n);
  if (k < 1) return NO_FALL;
  let worst = NO_FALL;
  for (let i = 1; i < k; i++) worst = longer(worst, ropeFall(at(i) - FALL.lastClip, at(i - 1), stretch, true));
  return longer(worst, ropeFall(Math.max(0, row.length - FALL.topDrop), at(k - 1), stretch, false));
}
// The worst fall a rack makes her risk: the smallest of the above over every number of draws she can
// hang (skipping is legal: a draw she carries never forces a longer fall than leaving it on the
// harness would), so one more draw never lengthens it and draws beyond the bolts change nothing.
function worstFallOf(falls, draws, bolts) {
  let best = null;
  for (let k = Math.max(1, Math.min(draws, bolts)); k >= 1; k--) {
    const f = falls(k);
    if (f === null) return null;
    if (best === null || f.dist < best.dist) best = f;
  }
  return best;
}

// Rough energy of a clean go split into what the rack scales and what it does not, from the row
// alone: `move` (x move cost: Power, draws on the harness), `hang` (x hang drain: shoes, rope drag,
// Endurance, warm-up) and `fixed` (links and clips cost what they cost). Board formulas x the route
// economy of GDD §2.1, as route.js applies them; the constants below were fitted on goes of a bot
// with good timing on the seven routes (move / hang / fixed within ~15% each).
const ECON = {
  costK: 0.8, drainK: 0.55,     // the route economy (GDD §2.1, ROUTE_TUNE)
  reach: 0.9, type: 1.05,       // a timed move: metres the hand travels, mean hold cost
  moveSecs: 1.5, clipSecs: 1.4, // seconds of full hang drain per timed move (thinking, flying, shaking) and per clip
  byHand: 0.6,                  // share of the bolts she clips herself (the rest are clipped by the links)
  linkCost: 0.5, linkPerM: 1.1, linkLess: 4, // auto moves: energy each, how many per metre of route
  clipCost: 2,
};
function economy(row, preclip) {
  const g = clamp(row.grade - 1, 0, MAX_G);                    // sections average a step under the route grade
  const clips = Math.max(0, row.bolts * ECON.byHand - (preclip ? 1 : 0));
  return {
    move: row.timed * (TUNE.costBase + TUNE.costPerM * ECON.reach) * TUNE.costAngle(row.angle) * ECON.type * (1 + TUNE.gradeCost * g) * ECON.costK,
    hang: (row.timed * ECON.moveSecs + clips * ECON.clipSecs) * Math.max(0, TUNE.drainBase(row.angle)) * gradeParams(g).drain * ECON.drainK,
    fixed: ECON.linkCost * Math.max(0, ECON.linkPerM * row.length - ECON.linkLess) + ECON.clipCost * clips,
  };
}

// The three live readouts of the rack screen (GDD §3, §8) + three extras:
//   weightKg     what she carries (see rackKg), 0.1 kg
//   effortPct    estimated change of the energy a clean go costs, in whole % against a bare climber
//                (no draws, a weightless rope, all-round shoes, no fitness): the rack adds; the right
//                shoes, Power, Endurance and a warm-up take away
//   worstFall    metres (0.1): the longest fall this rack makes her risk once the first bolt is clipped
//                (see fallsOnRoute / worstFallOf); read from the real bolts and stances when the full
//                Route is passed, else estimated from the row
//   restsUsable / restsTotal   rests this rack can use / rests of the route (kneebars need the kneepad)
//   warnings     as in Mods
//   groundZone   extra: metres she climbs before the first clip, where every fall ends on the ground
//                (the height of the first hanger; 0 with the stick clip)
//   bareBolts    extra: bolts she has no draw for
//   worstGround  extra: true when that worst fall reaches the ground (it then counts for its height)
export function readouts(loadout, routeRow, ctx = {}, route = null) {
  const lo = sanitizeLoadout(loadout), row = rowOf(routeRow), m = loadoutMods(lo, row, ctx);
  const E = economy(row, m.preclip), total = E.move + E.hang + E.fixed, usedDraws = Math.min(lo.draws, row.bolts);
  const costMult = m.costK * (1 + m.drawCost * (lo.draws - usedDraws / 2));              // a draw leaves the harness at every bolt
  const drainMult = m.drainK * (1 + m.dragPerM * (row.length / 2 + ROUTE_TUNE.ropeBase));     // rope out averages half the route
  // against the same climber with nothing on her (and, for the stick clip, with bolt 1 still to clip)
  const E0 = m.preclip ? economy(row, false) : E, total0 = E0.move + E0.hang + E0.fixed;
  const effort = total0 > 0 ? (E.move * costMult + E.hang * drainMult + E.fixed) / total0 : 1;
  const real = route && typeof route === 'object' && Array.isArray(route.bolts) && route.bolts.length && Array.isArray(route.moves) && Array.isArray(route.holds) && route.start && typeof route.start === 'object';
  let worst = real ? worstFallOf((k) => fallsOnRoute(route, k, m.stretch, m.preclip), lo.draws, route.bolts.length) : null;
  if (worst === null) worst = worstFallOf((k) => fallsOnRow(row, k, m.stretch), lo.draws, row.bolts) || NO_FALL;
  const first = real && Number.isFinite(Number(route.bolts[0].y)) ? Number(route.bolts[0].y) : row.bolts ? Math.min(FALL.firstBolt, row.length * 0.4) : 0;
  let restsTotal, kneebars;
  if (route && typeof route === 'object' && Array.isArray(route.secs)) {
    const rests = route.secs.filter((s) => s && s.rest).map((s) => s.rest.kind);
    restsTotal = rests.length; kneebars = rests.filter((k) => k === 'kneebar').length;
  } else {
    // a rest closes every link between two timed sequences of 4-6 moves
    kneebars = row.kneebars; restsTotal = Math.max(kneebars, clamp(Math.round(row.timed / 5.5), 3, 5) - 1);
  }
  return {
    weightKg: round(m.weightKg, 10),
    effortPct: Math.round(100 * (effort - 1)),
    worstFall: round(worst.dist, 10),
    restsUsable: restsTotal - (m.kneebar ? 0 : kneebars), restsTotal,
    warnings: m.warnings.slice(),
    groundZone: m.preclip ? 0 : round(first, 10),
    bareBolts: Math.max(0, row.bolts - lo.draws),
    worstGround: worst.ground,
  };
}

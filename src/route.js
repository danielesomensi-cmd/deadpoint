// DEADPOINT: Open Air — outdoor rules. Pure JS (no DOM, no three.js): runs in the page and in Node.
// Route recipes + generator, RouteSession (a visit: up to 3 goes) and RouteAttempt (one go on a rope).
// Contract: docs/OUTDOOR_TECH.md §2.3 / §2.4. Design: docs/OUTDOOR_GDD.md §2, §3, §5.
// src/logic.js is not edited: RouteAttempt extends Attempt and overrides what a rope changes.
// Balance: test/sim_route.mjs (bands + invariants). Invariants and rule tests: test/route_check.mjs.
import { Attempt, TUNE, HOLD_TYPES, gradeParams, mulberry32, clamp, lerp } from './logic.js';
import { routeRow, NEUTRAL_MODS, STYLES } from './shapes.js';

// ---------- Tuning (balanced with test/sim_route.mjs; override like TUNE: ROUTE_TUNE.costK = 0.7) ----------
export const ROUTE_TUNE = {
  // economy of a 12-28 move pitch (GDD §2.1): the board numbers would empty the bar by move 9
  drainK: 0.55,          // x TUNE.drainBase(angle): hang / flight / feet / match / clip drain
  costK: 0.8,            // x move cost
  // The pump clock: max energy sinks with the work done (board: TUNE.fatigue 0.22). It is what makes
  // hangdogging run out: a fall gives back 70% of a bar that keeps shrinking, so a climber a grade
  // short of the route stalls between two bolts instead of being carried to the anchor by the rope.
  fatigue: 0.3,
  win: 1,                // x every timing window on rock
  // links: easy ground she climbs on her own. No input, no drain, a token cost that never pumps her out.
  linkT: 0.38,           // flight time of an auto move
  linkGap: 0.12,         // s on the hold between two auto moves
  linkDelay: 0.3,        // s between the last timed catch of a sequence and the first auto move
  linkCost: 0.5, linkFloor: 1, // energy per auto move; a link never takes the bar below linkFloor
  linkClipT: 0.45,       // an auto clip (a bolt passed while cruising): the cruise waits this long
  linkLock: 0.25,        // s after a link ends before the main button launches again (absorbs mashing)
  // the clip (GDD §2.2): tap CLIP, then tap on the click. Judged like the feet catch.
  clipT: 0.8, clipHigh: 0.15, clipHung: 0.15, clipMin: 0.45, // s; + mods.clipT (rope weight)
  clipWin: 1.1,          // window multiplier (on an 'edge' window at the section grade)
  clipCost: { perfect: 1, good: 2, ok: 3.5 },
  clipMiss: 6,           // a fumble: the bolt stays unclipped, try again
  clipPts: 0.5,          // x points()
  clipSlack: 1.2,        // m of rope in her hand: a fall while clipping is this much longer
  // the fall (GDD §2.3)
  waist: 0.8,            // tie-in point below the midpoint of the hands (m)
  slack: 0.6,            // m of slack in the system
  ropeBase: 1.5,         // m of rope between the belayer and the foot of the route
  groundClear: 1,        // a fall that ends with the waist below this height (m) ends on the ground
  minFall: 0.3,          // a fall held from above (stick clip, a bolt overhead) is never shorter: she sags onto the rope
  whip: 6,               // a rope fall this long is a whipper
  hungEnergy: 0.7,       // on the rope: energy back to this share of max
  catchBase: 3, catchPerM: 0.5, // max-energy loss of a held fall: (base + perM x dist) x mods.catchK
  hangT: [1.1, 0.45],    // s before BACK ON answers: [settle, x sqrt(dist)] (the fall itself + the swing)
  backLock: 0.3,         // s after BACK ON before the main button launches
  // rests (GDD §2.1): energy a rest hold can give back in one go, so nobody camps
  restBudget: { jug: 25, kneebar: 45, ledge: 60 },
  noHandsK: 1.6,         // shake gain on a ledge / padded kneebar (x mods.ledgeK); no drain there
  brushCatches: 4, brushWin: 1.15, brushCost: 10,
  // score (GDD §2.4)
  styleMult: { onsight: 3, redpoint: 1.5, worked: 0.5 },
  boldPts: 150,          // x (1 + 0.15 g) per bolt left unclipped, paid at the anchor only
  energyPts: 4,
  goes: 3,
};
const RT = ROUTE_TUNE;

// ---------- Route recipes (one per ROUTE_TABLE id) ----------
// seqs: the timed sequences from the ground up. { moves, g, crux?, rest?, budget?, dyno?, cut? }
//   g: grade index (logic.js GRADES) that sets windows / flight speed / move cost in the sequence;
//   rest: what the link AFTER this sequence ends on ('jug' | 'ledge' | 'kneebar'); the last one has none;
//   budget: override of ROUTE_TUNE.restBudget for that rest (a poor jug); dyno / cut: how many of the
//   moves are dynos / cut feet. mix / cruxMix: hold-type weights of normal / crux sequences.
//   pump: how much this pitch takes out of her for its grade and angle (x move cost and x hang drain).
//   The board laws of angle and grade were fitted on 6-10 move problems; a 12 m slab and a 31 m roof
//   need their own scale, and this is the number per route the simulator fits to its bands.
//   win: x every timing window on this route (default 1). Where the fit needs the two players around
//   the grade further apart (precise rock: < 1) or closer (pumpy, forgiving rock: > 1).
// Links (auto moves) are not listed: the generator fits them between the sequences so that the last
// timed move lands on the anchor jug, 0.25 m under the chains.
export const ROUTES = {
  // Val Lumera — limestone: buckets, flakes, edges, pockets, crimps
  'prima-luce': {
    seed: 12011, pump: 1.3, wander: 0.3,
    mix: { jug: 0.6, edge: 0.4 }, cruxMix: { jug: 0.35, edge: 0.55, pinch: 0.1 },
    seqs: [{ moves: 4, g: 0, rest: 'ledge' }, { moves: 4, g: 1, crux: true, rest: 'jug' }, { moves: 4, g: 0 }],
  },
  'fico-secco': {
    seed: 16023, pump: 2.0, wander: 0.4,
    mix: { jug: 0.25, edge: 0.6, crimp: 0.1, pinch: 0.05 }, cruxMix: { edge: 0.55, crimp: 0.3, sloper: 0.1, jug: 0.05 },
    seqs: [{ moves: 5, g: 1, rest: 'ledge' }, { moves: 6, g: 3, crux: true, rest: 'jug' }, { moves: 5, g: 2 }],
  },
  miele: {
    seed: 20031, pump: 2.12, wander: 0.45,
    mix: { jug: 0.14, edge: 0.44, crimp: 0.3, pinch: 0.06, sloper: 0.06 }, cruxMix: { crimp: 0.55, edge: 0.3, sloper: 0.15 },
    seqs: [{ moves: 5, g: 2, rest: 'jug' }, { moves: 5, g: 4, crux: true, rest: 'ledge' }, { moves: 5, g: 3, rest: 'jug' }, { moves: 5, g: 2 }],
  },
  dorico: {
    seed: 24047, pump: 1.13, wander: 0.5,
    mix: { jug: 0.08, edge: 0.42, crimp: 0.3, sloper: 0.12, pinch: 0.08 }, cruxMix: { crimp: 0.5, sloper: 0.2, edge: 0.3 },
    seqs: [{ moves: 6, g: 4, rest: 'ledge' }, { moves: 6, g: 5, rest: 'jug' }, { moves: 6, g: 5, rest: 'jug', budget: 14 }, { moves: 6, g: 6, crux: true, dyno: 1 }],
  },
  // Punta Sirena — tufa: pinches down the columns, kneebars, feet that cut
  risacca: {
    seed: 18059, pump: 1.4, win: 1.1, wander: 0.4,
    mix: { pinch: 0.45, jug: 0.2, edge: 0.2, sloper: 0.1, crimp: 0.05 }, cruxMix: { pinch: 0.5, sloper: 0.25, crimp: 0.15, edge: 0.1 },
    seqs: [{ moves: 6, g: 3, rest: 'kneebar' }, { moves: 6, g: 5, crux: true, rest: 'jug', dyno: 1, cut: 1 }, { moves: 6, g: 4, cut: 1 }],
  },
  'canne-d-organo': {
    seed: 24061, pump: 1.22, win: 1.2, wander: 0.45,
    mix: { pinch: 0.45, edge: 0.2, sloper: 0.15, jug: 0.1, crimp: 0.1 }, cruxMix: { pinch: 0.45, sloper: 0.3, crimp: 0.25 },
    seqs: [{ moves: 6, g: 5, rest: 'kneebar', cut: 1 }, { moves: 6, g: 6, rest: 'jug', cut: 1 }, { moves: 6, g: 7, crux: true, rest: 'kneebar', dyno: 1, cut: 2 }, { moves: 6, g: 6, cut: 1 }],
  },
  tramontana: {
    seed: 31073, pump: 0.82, win: 0.8, wander: 0.5,
    mix: { pinch: 0.4, edge: 0.2, sloper: 0.18, crimp: 0.14, jug: 0.08 }, cruxMix: { pinch: 0.4, sloper: 0.3, crimp: 0.3 },
    seqs: [{ moves: 6, g: 7, rest: 'jug', cut: 1 }, { moves: 6, g: 8, rest: 'kneebar', cut: 1 }, { moves: 6, g: 8, rest: 'jug', dyno: 1, cut: 2 },
      { moves: 5, g: 9, crux: true, rest: 'jug', dyno: 2, cut: 2 }, { moves: 5, g: 8, cut: 1 }],
  },
};

// what each rules type looks like on the rock of a crag (visual only: [look, weight])
const LOOKS = {
  lumera: { jug: [['bucket', 0.6], ['flake', 0.4]], edge: [['edge', 0.5], ['pocket', 0.3], ['flake', 0.2]],
    crimp: [['crimp', 0.55], ['pocket', 0.45]], pinch: [['flake', 0.6], ['pocket', 0.4]], sloper: [['sloper', 1]], chip: [['smear', 1]] },
  sirena: { jug: [['tufa', 0.55], ['bucket', 0.45]], edge: [['edge', 0.5], ['flake', 0.25], ['tufa', 0.25]],
    crimp: [['crimp', 0.7], ['pocket', 0.3]], pinch: [['tufa', 1]], sloper: [['sloper', 0.6], ['tufa', 0.4]], chip: [['smear', 1]] },
};

// ---------- Generator ----------
// Geometry limits. Reach and span are the board's (logic.js tryGenerate); the rest is the rope's.
const GEN = {
  reach: 1.03, span: 1.18,       // generator targets (the checked limits are 1.05 / 1.2)
  sep: 0.14,                     // the left hand stays at least this far left of the right one (no crosses)
  xMax: 0.98,                    // hand holds stay within |x| <= 1.0 (the corridor is flat to 1.2)
  gain: [0.4, 0.5],              // m a timed move gains above the upper hand
  linkGain: 0.5,                 // an auto move gains at most this much
  linkH: [2.0, 4.3],             // sane height of a link (m)
  anchorDrop: 0.25,              // the anchor jug sits this far under the chains
  clipUp: 0.55, clipDown: 0.45,  // clip range: upper hand within clipUp below the bolt .. lower hand within clipDown above it
  resumeUp: 0.6,                 // back on from a stance with both hands below bolt.y + resumeUp
  bolt1: [2.4, 3.2], spacing: [1.6, 3.6], lastBolt: [1.5, 3.4], // first bolt, bolt to bolt, last bolt below the chains
  hangerOff: [0.42, 0.38, 0.45, 0.34, 0.3, 0.26], hangerClear: 0.17, // hanger beside the line, clear of every hold
  stretchMax: 0.1,               // the stretchiest rope of the rack: bolts are placed so that it too keeps her off the ground
};
const r4 = (v) => Math.round(v * 1e4) / 1e4; // coordinates are stored rounded: the same route on every JS engine

// The fall the rope holds (GDD §2.3), from a waist at height h with the last clipped bolt at boltY:
//   dist = 2 x (waist above the bolt) + slack + stretch x rope out (+ clipSlack with the rope in her hand).
// It ends on the ground when it would leave the waist within groundClear of it. With the bolt above
// the waist the rope comes from above and always holds (that is the stick clip's promise): the
// belayer takes in, and she never ends lower than standing height.
export function ropeFall(h, boltY, stretch, clipping = false) {
  const over = h - boltY;
  let d = 2 * Math.max(0, over) + RT.slack + stretch * (Math.max(0, h) + RT.ropeBase) + (clipping ? RT.clipSlack : 0);
  if (over <= 0) return { dist: Math.max(RT.minFall, Math.min(d, h - RT.groundClear)), ground: false };
  return h - d < RT.groundClear ? { dist: Math.max(0, h), ground: true } : { dist: d, ground: false };
}
const dist = (a, b) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

function pickW(rnd, pairs) {
  let sum = 0;
  for (const p of pairs) sum += p[1];
  let r = rnd() * sum;
  for (const p of pairs) { r -= p[1]; if (r <= 0) return p[0]; }
  return pairs[pairs.length - 1][0];
}
// n types matching the weights (largest remainder), shuffled: every sequence really has its mix
function typeBag(rnd, mix, n) {
  const keys = Object.keys(mix), out = [];
  let tot = 0;
  for (const k of keys) tot += mix[k];
  const base = keys.map((k) => Math.floor((mix[k] / tot) * n));
  const left = n - base.reduce((a, b) => a + b, 0);
  const rem = keys.map((k, i) => ({ i, r: (mix[k] / tot) * n - base[i] + rnd() * 0.4 })).sort((a, b) => b.r - a.r);
  for (let k = 0; k < left; k++) base[rem[k % keys.length].i]++;
  keys.forEach((k, i) => { for (let j = 0; j < base[i]; j++) out.push(k); });
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
// k distinct indices in lo..hi (inclusive), never two in a row
function pickIdx(rnd, lo, hi, k) {
  const out = new Set();
  for (let guard = 0; out.size < k && guard < 60; guard++) {
    const i = lo + Math.floor(rnd() * (hi - lo + 1));
    if (i < lo || i > hi || out.has(i) || out.has(i - 1) || out.has(i + 1)) continue;
    out.add(i);
  }
  return out;
}

const cache = new Map();
// A Route (TECH §2.3) for a ROUTE_TABLE id. Deterministic and cached: every caller gets the same object.
export function generateRoute(routeId) {
  if (cache.has(routeId)) return cache.get(routeId);
  const row = routeRow(routeId), rec = ROUTES[routeId];
  if (!row || !rec) throw new Error(`generateRoute: unknown route "${routeId}"`);
  let route = null;
  for (let k = 0; k < 120 && !route; k++) route = tryRoute(row, rec, (rec.seed + k * 7919) >>> 0);
  if (!route) throw new Error(`generateRoute failed: ${routeId}`);
  cache.set(routeId, route);
  return route;
}
// forget the cached routes (the simulator calls it after overriding a recipe)
export function resetRoutes() { cache.clear(); handsCache = new WeakMap(); }

function tryRoute(row, rec, seed) {
  const rnd = mulberry32(seed);
  const looks = LOOKS[row.crag] || LOOKS.lumera;
  const seqs = rec.seqs, nSeq = seqs.length;
  const finY = row.length - GEN.anchorDrop;
  // the line wanders: two sines, slow enough that a hand never has to cross the other
  const amp = rec.wander ?? 0.4;
  const a1 = amp * (0.7 + 0.3 * rnd()), k1 = 0.26 + 0.12 * rnd(), p1 = rnd() * 6.2832;
  const a2 = amp * 0.3, k2 = 0.7 + 0.3 * rnd(), p2 = rnd() * 6.2832;
  const lineX = (y) => r4(a1 * Math.sin(k1 * y + p1) + a2 * Math.sin(k2 * y + p2));

  // ---- heights first: timed gains per sequence, then the links share what is left to the anchor
  const startLow = 1.4 + 0.08 * rnd(), startGap = 0.22 + 0.08 * rnd();
  const plan = seqs.map((sq, si) => {
    const n = sq.moves, last = si === nSeq - 1;
    const dyn = pickIdx(rnd, 1, n - 2, sq.dyno | 0); // never the first move, never the last (a link or the anchor follows)
    const g = [];
    for (let i = 0; i < n; i++) {
      const prev = i > 0 ? g[i - 1] : 0.48;
      // a dyno is a full-reach move; the move after it is short, so every reach stays legal
      if (dyn.has(i)) g.push(clamp(0.985 - prev + 0.02 * rnd(), 0.5, 0.58));
      else g.push(Math.min(lerp(GEN.gain[0], GEN.gain[1], rnd()), 0.98 - prev));
    }
    return { g, dyn };
  });
  let timedH = 0;
  for (const p of plan) for (const v of p.g) timedH += v;
  const linkH = finY - (startLow + startGap) - timedH;
  const nLink = nSeq - 1;
  if (nLink < 1 || linkH / nLink < GEN.linkH[0] || linkH / nLink > GEN.linkH[1]) return null;
  const wts = [];
  for (let k = 0; k < nLink; k++) wts.push(1 + (rnd() - 0.5) * 0.16);
  const wSum = wts.reduce((a, b) => a + b, 0);
  const links = wts.map((w) => {
    const h = (linkH * w) / wSum, m = Math.max(4, Math.ceil(h / GEN.linkGain - 1e-9));
    const g = [], base = h / m, jit = Math.min(0.025, GEN.linkGain - base);
    for (let i = 0; i < m; i++) g.push(base);
    for (let i = 0; i + 1 < m; i += 2) { const d = (rnd() - 0.5) * 2 * jit; g[i] += d; g[i + 1] -= d; } // the sum stays exact
    return g;
  });

  // ---- holds and moves
  const holds = [];
  const add = (h) => { h.id = holds.length; holds.push(h); return h; };
  const rotOf = (type) => {
    if (type === 'pinch') return r4((rnd() - 0.5) * 0.5);                      // tufas and flakes run down the wall
    const r = rnd();
    return r4(r < 0.72 ? (rnd() - 0.5) * 0.7 : (rnd() < 0.5 ? -1 : 1) * (0.9 + rnd() * 0.5)); // up, or a sidepull
  };
  const mk = (x, y, type, extra = {}) => add({
    x: r4(x), y: r4(y), type, rot: rotOf(type), size: r4((type === 'jug' ? 1 : 0.9) + rnd() * 0.2),
    look: pickW(rnd, looks[type]), ...extra,
  });
  const lowLeft = rnd() < 0.5; // which hand starts lower
  const sT = rec.start || (row.grade <= 3 ? ['jug', 'jug'] : ['jug', 'edge']);
  let L = mk(lineX(startLow) - 0.2, lowLeft ? startLow : startLow + startGap, sT[lowLeft ? 0 : 1]);
  let R = mk(lineX(startLow) + 0.2, lowLeft ? startLow + startGap : startLow, sT[lowLeft ? 1 : 0]);
  const start = { L: L.id, R: R.id };
  const moves = [], hands = [{ L, R }], secs = [];
  let ok = true;
  // one hand move: the lower hand goes `gain` above the upper one, on its own side of the line
  const step = (gain, type, off, extra, flags) => {
    const hand = L.y < R.y ? 'L' : R.y < L.y ? 'R' : rnd() < 0.5 ? 'L' : 'R';
    const from = hand === 'L' ? L : R, other = hand === 'L' ? R : L, side = hand === 'L' ? -1 : 1;
    const y = r4(Math.max(L.y, R.y) + gain);
    const sep = flags.finish ? GEN.sep / 2 : GEN.sep; // the anchor jug sits on the line: both hands end on it
    let x = flags.finish ? lineX(y) : lineX(y) + side * (off[0] + rnd() * off[1]);
    x = side < 0 ? Math.min(x, other.x - sep) : Math.max(x, other.x + sep);
    // legal reach: pull the hold toward the hand that leaves for it
    const dy = y - from.y, room = Math.sqrt(Math.max(0, GEN.reach * GEN.reach - dy * dy));
    if (Math.abs(x - from.x) > room) x = from.x + Math.sign(x - from.x) * room;
    x = clamp(x, -GEN.xMax, GEN.xMax);
    const h = mk(x, y, type, extra);
    const d = r4(dist(from, h));
    const crossed = side < 0 ? h.x > other.x - sep + 1e-6 : h.x < other.x + sep - 1e-6;
    if (d > GEN.reach + 0.005 || dist(other, h) > GEN.span || crossed || d < 0.25) ok = false;
    moves.push({ hand, from: from.id, to: h.id, d, dyno: !!flags.dyno, feetCut: false, finish: !!flags.finish, auto: !!flags.auto, sec: secs.length });
    if (hand === 'L') L = h; else R = h;
    hands.push({ L, R });
    return h;
  };
  for (let si = 0; si < nSeq; si++) {
    const sq = seqs[si], P = plan[si], last = si === nSeq - 1, n = sq.moves;
    const bag = typeBag(rnd, sq.mix || (sq.crux ? rec.cruxMix : rec.mix), last ? n - 1 : n);
    // a dyno wants something to latch: trade a crimp / sloper target for a better hold of the same bag
    for (const i of P.dyn) {
      if (bag[i] !== 'crimp' && bag[i] !== 'sloper') continue;
      const j = bag.findIndex((t, k) => !P.dyn.has(k) && t !== 'crimp' && t !== 'sloper');
      if (j >= 0) [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    const i0 = moves.length;
    for (let i = 0; i < n; i++) {
      const fin = last && i === n - 1;
      if (fin) step(finY - Math.max(L.y, R.y), 'jug', [0, 0], { look: 'bucket', size: 1.15, rot: 0 }, { finish: true });
      else step(P.g[i], bag[i], [0.11, 0.16], {}, { dyno: P.dyn.has(i) });
    }
    // feet cut on the dynos first, then on the longest moves of the sequence
    const cand = moves.slice(Math.max(1, i0), last ? moves.length - 1 : moves.length).sort((a, b) => (b.dyno - a.dyno) || (b.d - a.d));
    for (let k = 0; k < Math.min(sq.cut | 0, cand.length); k++) cand[k].feetCut = true;
    secs.push({ i0, i1: moves.length - 1, g: sq.g, crux: !!sq.crux, link: false, rest: null });
    if (last) break;
    // the link: easy ground up to the rest hold
    const j0 = moves.length, lg = links[si], kind = sq.rest || 'jug';
    let restHold = null;
    for (let i = 0; i < lg.length; i++) {
      const end = i === lg.length - 1;
      // jugs all the way, except the one under the rest hold: at the rest only the rest hold gives energy back
      const type = !end && i === lg.length - 2 ? 'edge' : 'jug';
      const extra = !end ? {} : kind === 'ledge' ? { rest: 'ledge', look: 'bucket', size: 1.3, rot: 0 }
        : kind === 'kneebar' ? { rest: 'kneebar', look: 'tufa', size: 1.25, rot: 0 } : { size: 1.15, rot: 0 };
      const h = step(lg[i], type, [0.1, 0.1], extra, { auto: true });
      if (end) restHold = h;
    }
    secs.push({
      i0: j0, i1: moves.length - 1, g: Math.max(0, Math.min(...seqs.map((s) => s.g)) - 1), crux: false, link: true,
      rest: { kind, hold: restHold.id, budget: sq.budget ?? RT.restBudget[kind] },
    });
  }
  if (!ok || Math.abs(Math.max(L.y, R.y) - finY) > 1e-3) return null;

  const stances = placeFeet(holds, hands, moves, rnd, add);
  if (!stances) return null;
  const bolts = placeBolts(row, moves, hands, holds, rnd);
  if (!bolts) return null;

  const handIds = new Set([start.L, start.R, ...moves.map((m) => m.to)]);
  const roles = {};
  for (const s of stances) for (const f of [s.FL, s.FR]) if (f.id != null && !handIds.has(f.id)) roles[f.id] = 'foot';
  for (const m of moves) roles[m.to] = m.finish ? 'finish' : 'hand';
  roles[start.L] = 'start'; roles[start.R] = 'start';
  const fin = holds[moves[moves.length - 1].to];
  return {
    kind: 'route', id: row.id, crag: row.crag, name: row.name, grade: row.grade, angle: row.angle, length: row.length, seed,
    pump: rec.pump ?? 1, win: rec.win ?? 1,
    holds, start, moves, stances, roles, bolts, anchor: { x: fin.x, y: row.length }, secs,
    maxD: Math.max(...moves.map((m) => m.d)),
  };
}

// Feet for every stance, as on the board: about a metre under the lower hand, one each side of the
// body. A foot stays where it is while the body can still use it; old hand holds make good feet;
// otherwise the rock gets a smear there (a 'chip': feet only).
function placeFeet(holds, hands, moves, rnd, add) {
  const prev = { L: null, R: null };
  const out = [];
  for (let si = 0; si < hands.length; si++) {
    const l = hands[si].L, r = hands[si].R;
    const mover = si > 0 ? moves[si - 1].hand : null; // the foot under the hand that moved follows it sooner
    const yT = Math.max(0.14, Math.min(l.y, r.y) - 1.0), xm = (l.x + r.x) / 2;
    const st = {};
    for (const side of ['L', 'R']) {
      const tx = xm + (side === 'L' ? -0.22 : 0.22);
      const sideOK = (x) => (side === 'L' ? x <= xm + 0.02 : x >= xm - 0.02) && (side === 'L' || !st.FL || x - st.FL.x >= 0.14);
      const pf = prev[side];
      const lo = side === mover ? 0.16 : 0.26, hi = side === mover ? 0.12 : 0.2;
      if (pf && sideOK(pf.x) && Math.abs(pf.x - tx) < 0.3 && pf.y - yT > -lo && pf.y - yT < hi) { st['F' + side] = pf; continue; }
      let best = null, bd = 0.2;
      for (const h of holds) {
        if (h === l || h === r || Math.abs(h.y - yT) > 0.16 || Math.abs(h.x - tx) > 0.2 || !sideOK(h.x)) continue;
        const dd = Math.sqrt((h.x - tx) * (h.x - tx) + (h.y - yT) * (h.y - yT)) - (h.type === 'chip' ? 0.03 : 0);
        if (dd < bd) { bd = dd; best = h; }
      }
      if (!best) {
        let x = tx + (rnd() - 0.5) * 0.1;
        if (side === 'R' && st.FL && x - st.FL.x < 0.16) x = st.FL.x + 0.16;
        best = add({ x: r4(x), y: r4(yT + (rnd() - 0.5) * 0.08), type: 'chip', rot: r4((rnd() - 0.5) * 1.2), size: r4(0.9 + rnd() * 0.2), look: 'smear' });
      }
      st['F' + side] = prev[side] = { x: best.x, y: best.y, z: best.type === 'chip' ? 0.02 : 0.04, id: best.id };
    }
    out.push({ FL: st.FL, FR: st.FR });
  }
  return out;
}

// Bolts: exactly row.bolts of them, chosen together (a small dynamic program over hanger heights) so
// that spacing is legal and even, the first two are close (the ground is near), every bolt can be
// clipped, and as many as possible are clipped by the player from a real choice of stances.
// A clip stance where the next move is an auto move belongs to a link: nobody can press there, so a
// bolt whose stances are all like that is `auto`, and any other bolt keeps only its timed stances.
function placeBolts(row, moves, hands, holds, rnd) {
  const n = row.bolts, len = row.length, nSt = moves.length; // clip stances are 0..nSt-1 (the last stance is the anchor)
  const top = hands.map((h) => Math.max(h.L.y, h.R.y)), low = hands.map((h) => Math.min(h.L.y, h.R.y));
  const waist = hands.map((h) => (h.L.y + h.R.y) / 2 - RT.waist);
  const lineAt = midline(hands);
  const STEP = 0.05, C = [];
  for (let i = 0; ; i++) {
    const y = r4(GEN.bolt1[0] + i * STEP);
    if (y > len - GEN.lastBolt[0] + 1e-9) break;
    let c = null, f = -1, l = -1;
    for (let s = 0; s < nSt; s++) if (top[s] >= y - GEN.clipUp && low[s] <= y + GEN.clipDown) { if (f < 0) f = s; l = s; }
    if (f >= 0) {
      const timed = [];
      for (let s = f; s <= l; s++) if (!moves[s].auto) timed.push(s);
      const auto = timed.length === 0;
      if (!auto) { f = timed[0]; l = timed[timed.length - 1]; }
      let resume = -1;
      for (let s = l; s >= f; s--) if (top[s] <= y + GEN.resumeUp - 0.01) { resume = s; break; }
      if (resume >= 0 && (auto || l - f + 1 === timed.length)) {
        // hanger beside the line of holds, on the side and at the offset that clears every hold best
        let bx = 0, clear = -1;
        const x0 = lineAt(y);
        for (const off of GEN.hangerOff) for (const sd of [1, -1]) {
          const x = r4(x0 + sd * off);
          if (Math.abs(x) > 1.15) continue;
          let m = 9;
          for (const h of holds) { const d = Math.sqrt((h.x - x) * (h.x - x) + (h.y - y) * (h.y - y)); if (d < m) m = d; }
          m = Math.min(m, GEN.hangerClear + 0.08) - GEN.hangerOff.indexOf(off) * 0.002; // clear enough is enough: then prefer the list order
          if (m > clear) { clear = m; bx = x; }
        }
        // the stance a sensible climber clips from: the second of the range (not the high clip), or the only one
        const at = auto ? resume : timed.length > 1 ? timed[1] : timed[0];
        c = { y, f, l, auto, resume, at, x: bx, own: (auto ? 0.45 : timed.length > 1 ? 0 : 0.6) + (clear < GEN.hangerClear ? 3 : 0) + rnd() * 0.06 };
      }
    }
    C.push(c);
  }
  const N = C.length, INF = 1e9;
  const ideal = (len - 2.3 - 2.9) / Math.max(1, n - 1);
  // would a fall from any stance between the two clips reach the ground, with only the lower bolt clipped?
  // (on the stretchiest rope, and also with the rope in her hand from any stance she may clip b from;
  // nobody falls inside a link, so its stances do not count)
  const decks = (a, b) => {
    for (let s = a.at + 1; s <= b.at; s++) if (!moves[s].auto && ropeFall(waist[s] - 0.05, a.y, GEN.stretchMax).ground) return true;
    if (!b.auto) for (let s = b.f; s <= b.l; s++) if (ropeFall(waist[s] - 0.05, a.y, GEN.stretchMax, true).ground) return true;
    return false;
  };
  const cost = [], back = [];
  for (let k = 0; k < n; k++) { cost.push(new Float64Array(N).fill(INF)); back.push(new Int32Array(N).fill(-1)); }
  for (let j = 0; j < N; j++) if (C[j] && C[j].y <= GEN.bolt1[1] + 1e-9) cost[0][j] = C[j].own + 0.3 * Math.abs(C[j].y - 2.95);
  const lo = Math.round(GEN.spacing[0] / STEP), hi = Math.round(GEN.spacing[1] / STEP);
  for (let k = 1; k < n; k++) for (let j = lo; j < N; j++) {
    const b = C[j];
    if (!b) continue;
    for (let i = Math.max(0, j - hi); i <= j - lo; i++) {
      const a = C[i];
      if (!a || cost[k - 1][i] >= INF || a.l >= b.f) continue;
      const s = b.y - a.y;
      const c = cost[k - 1][i] + b.own + 0.25 * ((s - ideal) / 0.7) * ((s - ideal) / 0.7) + (decks(a, b) ? 4 : 0);
      if (c < cost[k][j]) { cost[k][j] = c; back[k][j] = i; }
    }
  }
  let bj = -1, bc = INF;
  for (let j = 0; j < N; j++) {
    if (!C[j] || cost[n - 1][j] >= INF) continue;
    const gap = len - C[j].y;
    if (gap < GEN.lastBolt[0] - 1e-9 || gap > GEN.lastBolt[1] + 1e-9) continue;
    const c = cost[n - 1][j] + 0.2 * Math.abs(gap - 2.3);
    if (c < bc) { bc = c; bj = j; }
  }
  if (bj < 0) return null;
  const pick = [];
  for (let k = n - 1, j = bj; k >= 0; k--) { pick.unshift(C[j]); j = back[k][j]; }
  return pick.map((c, i) => ({ i, x: c.x, y: c.y, clipFirst: c.f, clipLast: c.l, resume: c.resume, auto: c.auto }));
}
// x of the line of holds at height y: through the midpoints of the hands, stance by stance
function midline(hands) {
  const pts = hands.map((h) => ({ x: (h.L.x + h.R.x) / 2, y: (h.L.y + h.R.y) / 2 }));
  return (y) => {
    if (y <= pts[0].y) return pts[0].x;
    for (let i = 1; i < pts.length; i++) {
      if (y <= pts[i].y) { const a = pts[i - 1], b = pts[i], k = b.y > a.y ? (y - a.y) / (b.y - a.y) : 0; return a.x + (b.x - a.x) * k; }
    }
    return pts[pts.length - 1].x;
  };
}

// ---------- Helpers for the UI, the director and the tests ----------
let handsCache = new WeakMap();
function handTable(route) {
  let T = handsCache.get(route);
  if (!T) {
    let L = route.start.L, R = route.start.R;
    T = [{ L, R }];
    for (const m of route.moves) { if (m.hand === 'L') L = m.to; else R = m.to; T.push({ L, R }); }
    handsCache.set(route, T);
  }
  return T;
}
// hold ids of the two hands at a stance (stance i = before move i)
export function handsAt(route, stanceIdx) {
  const T = handTable(route);
  return T[clamp(stanceIdx | 0, 0, T.length - 1)];
}
// wall-local y of the tie-in point at a stance (the height the HUD rail and the fall formula use)
export function waistAt(route, stanceIdx) {
  const h = handsAt(route, stanceIdx);
  return (route.holds[h.L].y + route.holds[h.R].y) / 2 - RT.waist;
}
// the section a move belongs to (moveIdx past the end = the last one)
export function sectionOf(route, moveIdx) {
  const m = route.moves[clamp(moveIdx | 0, 0, route.moves.length - 1)];
  return route.secs[m.sec];
}
// true when nobody can press at this stance: the next move is an auto move of a link
export function isLinkStance(route, stanceIdx) {
  const m = route.moves[stanceIdx];
  return !!(m && m.auto);
}
// the designated rest (sec.rest) available at this stance, or null
export function restAt(route, stanceIdx) {
  for (const s of route.secs) if (s.rest && s.i1 + 1 === stanceIdx) return s.rest;
  return null;
}
// the fall a rope would hold from a stance with `lastClip` as the last clipped bolt (-1: none)
export function fallFrom(route, stanceIdx, lastClip, mods = NEUTRAL_MODS, clipping = false) {
  const h = waistAt(route, stanceIdx);
  if (lastClip < 0) return { dist: Math.max(0, h), ground: true };
  return ropeFall(h, route.bolts[lastClip].y, mods.stretch ?? NEUTRAL_MODS.stretch, clipping);
}
// The longest fall a rack allows on a route, for the rack readout: every bolt she has a draw for is
// clipped from its last stance (the lowest bolts first), the others are run out. Measured at the
// stances (a hand on each hold), before the clip of that stance, without the rope in her hand.
export function worstFall(route, mods = NEUTRAL_MODS) {
  const B = route.bolts, draws = mods.draws ?? NEUTRAL_MODS.draws;
  let worst = { dist: 0, ground: false, stance: 0 }, last = mods.preclip ? 0 : -1, used = mods.preclip ? 1 : 0;
  for (let s = 0; s < route.moves.length; s++) {
    // nobody falls inside a link, and the cruise clips its bolts at their resume stance
    const f = fallFrom(route, s, last, mods);
    if (last >= 0 && !route.moves[s].auto && f.dist > worst.dist) worst = { ...f, stance: s };
    for (let b = last + 1; b < B.length; b++) {
      if ((B[b].auto ? B[b].resume : B[b].clipLast) !== s) continue;
      if (used < draws) { last = b; used++; }
    }
  }
  return worst;
}
// numbers a topo card or a readout may want
export function routeInfo(route) {
  const timed = route.moves.filter((m) => !m.auto).length;
  return {
    timed, auto: route.moves.length - timed, bolts: route.bolts.length, manualBolts: route.bolts.filter((b) => !b.auto).length,
    rests: route.secs.filter((s) => s.rest).map((s) => ({ ...s.rest, y: route.holds[s.rest.hold].y })),
    crux: route.secs.map((s, i) => (s.crux ? i : -1)).filter((i) => i >= 0),
    dynos: route.moves.filter((m) => m.dyno).length, feetCuts: route.moves.filter((m) => m.feetCut).length,
  };
}

// ---------- A visit: up to `goes` goes on one route ----------
// A duck type of what Attempt reads from Session (boardById, latency, calibrate, freezeCalib, attemptNo,
// combo), not a subclass: Session's constructor generates a board problem.
export class RouteSession {
  constructor({ route, mods = NEUTRAL_MODS, latency, goes = RT.goes, firstEver = true, hung = null } = {}) {
    if (!route || route.kind !== 'route') throw new Error('RouteSession: a Route is required');
    this.kind = 'route';
    this.route = route;
    this.problem = route;                  // what game.js calls session.problem
    this.board = route.holds;
    this.boardById = {};
    for (const h of route.holds) this.boardById[h.id] = h;
    this.mods = { ...NEUTRAL_MODS, ...mods, betaWin: { ...(mods && mods.betaWin) }, warnings: [...((mods && mods.warnings) || [])] };
    this.goes = Math.max(1, goes | 0);
    this.firstEver = !!firstEver;
    // draws left in the rock by earlier goes of this visit (the live array: attempts write to it)
    this.hung = route.bolts.map((b, i) => !!(hung && hung[i]));
    this.attemptNo = 1;
    this.combo = 0;
    this.score = 0;
    this.over = false;
    this.completed = false;                // topped in any style (Session uses it for "board cleared")
    this.latency = latency ?? TUNE.latency;
    this.freezeCalib = false;
    this.attempt = null;
    // harmless stand-ins for the Session fields the HUD code reads
    this.g = route.grade; this.daily = null; this.log = [];
    this.tally = { style: 'none', topped: false, clean: false, highPoint: 0, goes: 0, falls: 0, groundFalls: 0,
      clips: 0, skipped: 0, meters: 0, biggestFall: 0, cruxFalls: [] };
  }
  get bestG() { return this.tally.topped ? this.route.grade : -1; }
  calibrate(off, q) {
    if (this.freezeCalib) return;
    if (q !== 'perfect' && q !== 'good') return;
    this.latency = clamp(this.latency + TUNE.latencyRate * off, TUNE.latencyMin, TUNE.latencyMax);
  }
  startAttempt() {
    this.attempt = new RouteAttempt(this, this.route);
    return this.attempt;
  }
  // After the go is done (top / lowered / ground) — or abandoned: it then counts as a go without a top.
  // 'over' after a clean top (nothing better is left to win) or when the goes are used up. A worked top
  // with goes left returns 'retry': the draws are in, the redpoint go is the natural next thing.
  finishAttempt() {
    const a = this.attempt, T = this.tally;
    if (!a || a.closed) return this.over ? 'over' : 'retry';
    a.closed = true;
    this.score += a.score;
    T.goes++;
    T.falls += a.falls;
    if (a.groundFall) T.groundFalls++;
    T.clips += a.stats.clips + a.stats.autoClips;
    T.skipped += a.skipped.filter(Boolean).length;
    T.meters = Math.round((T.meters + a.high) * 10) / 10;
    T.highPoint = Math.max(T.highPoint, Math.round(a.high * 10) / 10);
    T.biggestFall = Math.max(T.biggestFall, Math.round(a.biggestFall * 10) / 10);
    for (const s of a.cruxFalls) if (!T.cruxFalls.includes(s)) T.cruxFalls.push(s);
    const topped = a.result === 'top';
    if (topped) {
      T.topped = true;
      if (a.clean) T.clean = true;
      if (STYLES.indexOf(a.style) > STYLES.indexOf(T.style)) T.style = a.style;
      this.log.push({ g: this.route.grade, attempts: this.attemptNo, name: this.route.name, style: a.style });
    }
    this.combo = 0;
    this.attemptNo++;
    if ((topped && a.clean) || this.attemptNo > this.goes) { this.over = true; this.completed = T.topped; return 'over'; }
    return 'retry';
  }
  // RouteResult (TECH §2.4) of the goes finished so far
  get result() {
    const T = this.tally;
    return { routeId: this.route.id, style: T.style, topped: T.topped, clean: T.clean, highPoint: T.highPoint, goes: T.goes,
      falls: T.falls, groundFalls: T.groundFalls, clips: T.clips, skipped: T.skipped, meters: T.meters, score: this.score,
      biggestFall: T.biggestFall, cruxFalls: [...T.cruxFalls].sort((a, b) => a - b), firstEver: this.firstEver };
  }
}

// ---------- One go ----------
// States: ready | flight | hang | rest | feet | match | clip | hung | top | fall | lowered.
//   clip: a quickdraw in one hand, the rope in the teeth: tap on the click. hung: held by the rope,
//   waiting for BACK ON or LOWER. fall: on the ground (as on the board). done: top, fall or lowered.
// Everything the board code reads from an Attempt keeps its meaning (state, flight, feet, match,
// nextMove(), stanceIdx, canRest, bubbles, stats, events, L / R, energy, combo, score).
export class RouteAttempt extends Attempt {
  constructor(session, route) {
    super(session, route);                 // this.g = route grade (points, bonus); sections set the difficulty
    const B = route.bolts;
    this.M = session.mods;
    this.clipped = B.map(() => false);
    this.skipped = B.map(() => false);     // bolts left unclipped below her
    this.hung = session.hung;              // a draw hangs on the bolt (from an earlier go, or clipped in this one)
    this.lastClip = -1;                    // highest clipped bolt
    this.falls = 0;                        // falls held by the rope in this go
    this.clean = true;
    this.drawsLeft = Math.max(0, (this.M.draws | 0) - this.hung.filter(Boolean).length); // on the harness
    this.clip = null;                      // { t0, dp, w, T, bolt, hand, high, auto } while state === 'clip'
    this.rope = null;                      // { dist, T, t0, bolt, stance } from a rope fall on (kept while lowered)
    this.restLeft = {};                    // { [holdId]: energy the rest can still give in this go }
    this.cruising = false;                 // inside a link: no input
    this.autoT = Infinity;                 // when the next auto move launches
    this.lockUntil = -Infinity;            // the main button does not launch before this (after a link, after BACK ON)
    this.brushLeft = 0; this.brushUsed = false;
    this.readyBolt = -1;                   // bolt already announced with clipReady
    this.high = Math.max(this.hold(this.L).y, this.hold(this.R).y); // highest hold held (m)
    this.biggestFall = 0;
    this.groundFall = false;
    this.cruxFalls = [];                   // crux sections she fell in
    this.style = null;                     // 'onsight' | 'redpoint' | 'worked' once topped
    Object.assign(this.stats, { clips: 0, autoClips: 0, clipMiss: 0, skips: 0 });
    // rests by stance: sec.rest is available at the stance after the link's last move. Its hold starts
    // with the budget of the rest it is for this rack (a kneebar without the pad is just a jug).
    this.restAtStance = {};
    for (const s of route.secs) {
      if (!s.rest) continue;
      this.restAtStance[s.i1 + 1] = s.rest;
      this.restLeft[s.rest.hold] = s.rest.kind === 'kneebar' && !this.M.kneebar ? RT.restBudget.jug : s.rest.budget;
    }
    if (this.M.preclip && B.length) this.setClipped(0); // stick clip: the rope is through bolt 1 before she leaves the ground
  }
  planJump() { return null; }              // no JUMP bubble on rock
  get done() { return this.state === 'top' || this.state === 'fall' || this.state === 'lowered'; }

  // ---- where she is
  get secIdx() {
    const ms = this.P.moves;
    return (this.state === 'flight' && this.flight ? this.flight.mv : ms[Math.min(this.moveIdx, ms.length - 1)]).sec;
  }
  get secG() { return this.P.secs[this.secIdx].g; }
  get height() { return (this.hold(this.L).y + this.hold(this.R).y) / 2 - RT.waist; } // waist y (m)
  get runout() { return this.lastClip < 0 ? 0 : Math.max(0, this.height - this.P.bolts[this.lastClip].y); }
  get ropeOut() { return Math.max(0, this.height) + RT.ropeBase; }
  // What a fall would be right now: the rope formula of GDD §2.3, or the ground.
  fallIfNow() {
    const h = this.height;
    if (this.lastClip < 0) return { dist: Math.max(0, h), ground: true };
    // while clipping, the bight she pulled up is still in her hand
    return ropeFall(h, this.P.bolts[this.lastClip].y, this.M.stretch, this.state === 'clip' && !this.clip.auto);
  }

  // ---- difficulty comes from the section, the economy from ROUTE_TUNE and the rack (mods)
  windows(typeKey, mult = 1) {
    const gp = gradeParams(this.secG);
    const pump = this.energy >= 40 ? 1 : 0.72 + 0.28 * (this.energy / 40);
    if (this.chalk > 0) mult *= this.M.chalkWin;
    if (this.allez > 0) mult *= TUNE.allezWin;
    if (this.brushLeft > 0) mult *= RT.brushWin;
    mult *= this.M.betaWin[this.secIdx] || 1; // beta pips of this section
    const k = gp.win * HOLD_TYPES[typeKey].win * pump * mult * RT.win * (this.P.win || 1);
    return { perfect: TUNE.win.perfect * k, good: TUNE.win.good * k, ok: TUNE.win.ok * k };
  }
  flightTime(mv) {
    if (mv.auto) return RT.linkT;
    let T = clamp(0.5 + 0.5 * mv.d, 0.62, 1.1) * gradeParams(this.P.secs[mv.sec].g).speed;
    if (mv.dyno) T *= TUNE.dynoFlight;
    return Math.max(0.42, T);
  }
  // The board's gradeParams().cost discount is left out: it offsets the board getting steeper with
  // the grade, and a route has one angle. Draws still on the harness weigh (mods.drawCost).
  moveCost(mv, q) {
    if (mv.auto) return RT.linkCost;
    let c = (TUNE.costBase + TUNE.costPerM * mv.d) * TUNE.costAngle(this.angle) * this.type(mv.to).cost * TUNE.timingMult[q];
    if (mv.dyno) c *= TUNE.dynoCost;
    if (this.combo >= TUNE.flowCombo) c *= TUNE.flowCost;
    return c * (1 + TUNE.gradeCost * this.P.secs[mv.sec].g) * RT.costK * (this.P.pump || 1) * this.M.costK * (1 + this.M.drawCost * this.drawsLeft);
  }
  drainBase() {
    return TUNE.drainBase(this.angle) * gradeParams(this.secG).drain * RT.drainK * (this.P.pump || 1) * this.M.drainK * (1 + this.M.dragPerM * this.ropeOut);
  }
  energyRate() {
    const st = this.state;
    if (this.cruising || st === 'hung' || st === 'ready' || this.done) return 0;
    const noHands = this.noHands();
    if (noHands && (st === 'hang' || st === 'rest' || st === 'clip')) return 0; // standing on the ledge / locked in the kneebar
    const base = this.drainBase();
    const dL = this.type(this.L).drain, dR = this.type(this.R).drain;
    switch (st) {
      case 'hang': return -base * (dL + dR) / 2 * (this.chalk > 0 ? TUNE.chalkDrain : 1);
      case 'flight': return -base * (this.flight.mv.hand === 'L' ? dR : dL) * TUNE.flightDrain;
      case 'feet': return -base * (dL + dR) / 2 * TUNE.feetDrain;
      case 'match': return -base * (dL + dR) / 2;
      case 'rest': return -base * this.type(this.restHand === 'L' ? this.L : this.R).drain * TUNE.restDrain;
      case 'clip': return -base * (this.clip.hand === 'L' ? dR : dL) * TUNE.restDrain; // one arm: the other holds the rope
      default: return 0;
    }
  }

  // ---- rests: jugs as on the board, ledges and (padded) kneebars are no-hands; every hold has a budget
  // the designated rest of this stance when it is a no-hands one
  noHandsRest() {
    const r = this.restAtStance[this.stanceIdx];
    return r && (r.kind === 'ledge' || (r.kind === 'kneebar' && this.M.kneebar)) ? r : null;
  }
  noHands() { return !!this.noHandsRest(); }
  // the rest she can use now: { kind, hold, hand (the one that stays on), noHands } with budget left, or null
  restNow() {
    if ((this.state !== 'hang' && this.state !== 'rest') || this.cruising) return null;
    const nh = this.noHandsRest();
    if (nh) {
      if (this.restLeft[nh.hold] <= 0.05) return null;
      return { kind: nh.kind, hold: nh.hold, hand: this.L === nh.hold ? 'L' : 'R', noHands: true };
    }
    // a hand on a jug (a kneebar without the pad is just the hold it is); the fuller jug when there are two
    let best = null;
    for (const hand of this.L === this.R ? ['R'] : ['R', 'L']) {
      const id = hand === 'L' ? this.L : this.R;
      if (this.hold(id).type !== 'jug') continue;
      if (this.restLeft[id] == null) this.restLeft[id] = RT.restBudget.jug;
      const left = this.restLeft[id];
      if (left > 0.05 && (!best || left > best.left)) best = { kind: 'jug', hold: id, hand, noHands: false, left };
    }
    return best;
  }
  restHandFor() { const r = this.restNow(); return r ? r.hand : null; }
  shake(t) {
    this.update(t);
    if (this.done) return 0;
    const r = this.restNow();
    if (!r) return 0;
    if (this.state !== 'rest') { this.state = 'rest'; this.restHand = r.hand; this.lastShake = -1; this.emit('restStart', { hand: r.hand, kind: r.kind }); }
    else this.restHand = r.hand;
    const gap = this.lastShake < 0 ? TUNE.shakeGap : Math.max(t - this.lastShake, 0.01);
    const k = gap <= TUNE.shakeGap ? gap / TUNE.shakeGap : TUNE.shakeGap / gap;
    this.lastShake = t;
    const q = r.noHands ? RT.noHandsK * this.M.ledgeK : 1;
    const gain = Math.max(0, Math.min(TUNE.shakeTap * k * q, this.maxEnergy - this.energy, this.restLeft[r.hold]));
    this.energy += gain;
    this.restLeft[r.hold] -= gain;
    this.emit('shake', { gain });
    if (gain > 0) this.emit('restBudget', { hold: r.hold, left: this.restLeft[r.hold] });
    return gain;
  }
  // the brush (extra slot): once per go, at a rest. The next catches are easier; it eats rest budget.
  brush(t) {
    this.update(t);
    if (this.done || !this.M.brush || this.brushUsed) return false;
    const r = this.restNow();
    if (!r) return false;
    this.brushUsed = true;
    this.brushLeft = RT.brushCatches;
    this.restLeft[r.hold] = Math.max(0, this.restLeft[r.hold] - RT.brushCost);
    this.emit('brush', {});
    this.emit('restBudget', { hold: r.hold, left: this.restLeft[r.hold] });
    return true;
  }
  useBonus() { super.useBonus(); if (this.brushLeft > 0) this.brushLeft--; }
  tapBubble(kind, t) {
    const hit = super.tapBubble(kind, t);
    if (hit && kind === 'chalk') this.chalk = Math.max(1, gradeParams(this.secG).chalkCatches + (this.M.chalkCatchesAdd | 0));
    return hit;
  }

  // ---- the clock: auto moves and auto clips happen on their own time, in order, before anything else
  autoAt() {
    const st = this.state;
    if (st === 'flight') return this.flight.mv.auto ? this.flight.dp : Infinity;
    if (st === 'clip') return this.clip.auto ? this.clip.dp : Infinity;
    return this.cruising && (st === 'hang' || st === 'ready') ? this.autoT : Infinity;
  }
  update(t) {
    if (this.t === null) { super.update(t); this.arrive(t); return; }
    for (let n = 0; n < 256 && !this.done; n++) {
      const at = this.autoAt();
      if (!(at <= t)) break;
      if (at > this.t) { super.update(at); if (this.done || this.autoAt() !== at) continue; }
      if (this.state === 'flight') this.land(at, 'good', 0, true);
      else if (this.state === 'clip') this.finishClip(at, 'good', 0, true);
      else { this.autoT = Infinity; this.launch(at); }
    }
    super.update(t);
    if (this.done) return;
    const c = this.clip;
    if (this.state === 'clip' && !c.auto && t > c.dp + this.S.latency + c.w.ok) this.missClip(t - c.dp - this.S.latency);
  }
  // she has settled on a stance (hang or ready): start / go on / end the cruise, announce a bolt in reach
  arrive(t) {
    const mv = this.P.moves[this.moveIdx];
    if (mv && mv.auto) {
      if (!this.cruising) { this.cruising = true; this.autoT = t + RT.linkDelay; this.emit('cruise', { on: true, sec: mv.sec }); }
      else this.autoT = t + RT.linkGap;
      // a bolt passed while cruising is clipped on the way, once it is at chest height
      const b = this.clippable();
      if (b && this.stanceIdx >= b.resume) this.startClip(t, b, true);
      return;
    }
    if (this.cruising) {
      this.cruising = false; this.autoT = Infinity; this.lockUntil = t + RT.linkLock;
      this.emit('cruise', { on: false, sec: this.P.moves[Math.max(0, this.moveIdx - 1)].sec });
    }
    const b = this.clippable();
    if (b && b.i !== this.readyBolt) { this.readyBolt = b.i; this.emit('clipReady', { bolt: b.i }); } // once per bolt (again after BACK ON)
  }

  // ---- input
  // main button: launch / catch / feet / match as on the board; the click of a clip; BACK ON when hung
  press(t) {
    this.update(t);
    if (this.done) return;
    switch (this.state) {
      case 'ready': case 'hang': case 'rest':
        if (!this.cruising && t >= this.lockUntil) this.launch(t);
        break;
      case 'flight': this.tryCatch(t); break;
      case 'feet': this.tryFeet(t); break;
      case 'match': this.tryMatch(t); break;
      case 'clip': this.tryClip(t); break;
      case 'hung': this.backOn(t); break;
    }
  }
  // CLIP button: take a draw and pull up rope when a bolt is in reach; in 'clip' it is the second tap
  clipPress(t) {
    this.update(t);
    if (this.done) return false;
    if (this.state === 'clip') { this.tryClip(t); return true; }
    if ((this.state !== 'ready' && this.state !== 'hang' && this.state !== 'rest') || this.cruising) return false;
    const b = this.clippable();
    if (!b) return false;
    this.startClip(t, b, false);
    return true;
  }

  // ---- moves
  launch(t) {
    const mv = this.nextMove();
    if (!mv) return;
    // skipping is legal: a bolt whose last clip stance she leaves unclipped falls behind
    for (const b of this.P.bolts) {
      if (b.clipLast > this.stanceIdx) break;
      if (!this.clipped[b.i] && !this.skipped[b.i]) { this.skipped[b.i] = true; this.stats.skips++; this.emit('clipSkip', { bolt: b.i }); }
    }
    super.launch(t);
  }
  tryCatch(t) {
    const f = this.flight;
    if (f.mv.auto || t - f.t0 < TUNE.grace) return; // links catch themselves
    const { q, off } = this.judge(t, f.dp, f.w);
    if (!q) { this.missFlight(off < 0 ? 'early' : 'late', off); return; }
    this.land(t, q, off, false);
  }
  // the catch (mirrors Attempt.tryCatch with the route economy; auto = a link move, not judged)
  land(t, q, off, auto) {
    const mv = this.flight.mv;
    const cost = auto ? Math.max(0, Math.min(this.moveCost(mv, q), this.energy - RT.linkFloor)) : this.moveCost(mv, q);
    this.energy -= cost;
    let pts = 0;
    if (!auto) {
      this.maxEnergy = Math.max(TUNE.minMax, this.maxEnergy - cost * RT.fatigue);
      this.stats[q]++;
      if (q === 'perfect') this.combo++;
      else if (q === 'ok') this.combo = 0;
      pts = this.points(q, mv.dyno ? 1.5 : 1);
      this.score += pts;
      this.S.calibrate(off, q);
      this.last = { q, off };
    }
    if (mv.hand === 'L') this.L = mv.to; else this.R = mv.to;
    this.moveIdx += 1;
    this.stanceIdx = this.moveIdx;
    this.high = Math.max(this.high, this.hold(mv.to).y);
    this.flight = null;
    if (auto) this.emit('catch', { q, off, cost, pts, mv, combo: this.combo, auto: true });
    else {
      this.useBonus();
      this.emit('catch', { q, off, cost, pts, mv, combo: this.combo });
      if (!mv.finish && --this.chalkIn <= 0) {
        this.chalkIn = 2 + (this.rng() < 0.5 ? 0 : 1);
        this.spawnBubble('chalk', TUNE.chalkLife);
      }
    }
    if (this.energy <= 0) { this.energy = 0; this.fall('pump'); return; }
    if (mv.finish) { this.state = 'match'; this.armMatch(t); }
    else if (mv.feetCut && !auto) {
      this.state = 'feet';
      this.feet = { t0: t, dp: t + TUNE.feetT, w: this.windows('edge', TUNE.feetWin * this.M.feetWin) };
      this.emit('feetCut', { T: TUNE.feetT });
    } else { this.state = 'hang'; this.arrive(t); }
  }
  tryFeet(t) {
    const n = this.stats.feetMiss;
    super.tryFeet(t);
    if (this.state === 'hang' && this.stats.feetMiss === n) this.arrive(t); // a miss has already arrived through missFeet()
  }
  missFeet(off) { super.missFeet(off); if (this.state === 'hang') this.arrive(this.t); }

  // ---- the clip
  // the lowest unclipped bolt that is not behind her, whose range holds this stance, when she has a draw for it
  clippable() {
    const st = this.stanceIdx;
    for (const b of this.P.bolts) {
      if (this.clipped[b.i] || this.skipped[b.i] || st > b.clipLast) continue;
      return st >= b.clipFirst && (this.drawsLeft > 0 || this.hung[b.i]) ? b : null;
    }
    return null;
  }
  setClipped(i) {
    this.clipped[i] = true;
    if (!this.hung[i]) { this.hung[i] = true; this.drawsLeft = Math.max(0, this.drawsLeft - 1); }
    if (i > this.lastClip) this.lastClip = i;
  }
  startClip(t, bolt, auto) {
    if (this.state === 'rest') this.emit('restEnd');
    const high = !auto && bolt.clipLast > bolt.clipFirst && this.stanceIdx === bolt.clipFirst; // above the shoulders
    // she hangs on the better hold and clips with the other hand; same holds: the hand on the bolt's side
    const dL = this.type(this.L).drain, dR = this.type(this.R).drain;
    const beside = bolt.x >= (this.hold(this.L).x + this.hold(this.R).x) / 2 ? 'R' : 'L';
    const hand = this.L === this.R || dL === dR || this.noHands() ? beside : dL < dR ? 'R' : 'L';
    const T = auto ? RT.linkClipT
      : Math.max(RT.clipMin, RT.clipT + (high ? RT.clipHigh : 0) - (this.hung[bolt.i] ? RT.clipHung : 0) + this.M.clipT);
    this.clip = { t0: t, dp: t + T, w: this.windows('edge', RT.clipWin), T, bolt: bolt.i, hand, high, auto };
    this.state = 'clip';
    this.emit('clipStart', auto ? { bolt: bolt.i, T, high, hand, auto: true } : { bolt: bolt.i, T, high, hand });
  }
  tryClip(t) {
    const c = this.clip;
    if (c.auto || t - c.t0 < TUNE.grace) return;
    const { q, off } = this.judge(t, c.dp, c.w);
    if (!q) { this.missClip(off); return; }
    this.finishClip(t, q, off, false);
  }
  finishClip(t, q, off, auto) {
    const b = this.clip.bolt;
    const cost = auto ? 0 : RT.clipCost[q];
    let pts = 0;
    this.energy -= cost;
    if (auto) this.stats.autoClips++;
    else {
      this.stats.clips++;
      this.stats[q]++;
      if (q === 'perfect') this.combo++;
      else if (q === 'ok') this.combo = 0;
      pts = this.points(q, RT.clipPts);
      this.score += pts;
      this.S.calibrate(off, q);
      this.last = { q, off };
      this.useBonus();
    }
    this.setClipped(b);
    this.clip = null;
    this.state = 'hang';
    this.emit('clip', { bolt: b, q, off, cost, pts, auto });
    if (this.energy <= 0) { this.energy = 0; this.fall('pump'); return; }
    if (this.cruising) this.autoT = t + RT.linkGap;
  }
  // a fumble: energy gone, the bolt still unclipped, CLIP stays lit. Pumping out here is a fall with
  // the rope in her hand (state is still 'clip' when fall() measures it).
  missClip(off) {
    const b = this.clip.bolt;
    this.energy -= RT.clipMiss;
    this.stats.clipMiss++;
    this.combo = 0;
    this.last = { q: 'miss', off };
    this.emit('clipMiss', { bolt: b, off, cost: RT.clipMiss });
    if (this.energy <= 0) { this.energy = 0; this.fall('pump'); return; }
    this.clip = null;
    this.state = 'hang';
  }

  // ---- the fall: the rope or the ground
  fall(reason) {
    if (this.done || this.state === 'hung') return;
    const clipping = this.state === 'clip' && !this.clip.auto;
    const f = this.fallIfNow();            // measured before the state changes (clipping slack)
    if (this.state === 'rest') this.emit('restEnd');
    if (this.cruising) { this.cruising = false; this.emit('cruise', { on: false, sec: this.secIdx }); }
    const sec = this.secIdx, stance = this.stanceIdx;
    this.autoT = Infinity;
    this.fallReason = reason;
    this.combo = 0;
    this.flight = null; this.feet = null; this.match = null; this.clip = null;
    if (f.ground) {
      // before the first clip, or too close to the ground for the rope: the go ends on the deck (softly)
      this.groundFall = true;
      this.clean = false;
      this.state = 'fall';
      this.result = 'fall';
      this.emit('fall', { reason, ground: true, dist: f.dist });
      return;
    }
    this.falls++;
    this.clean = false;
    this.biggestFall = Math.max(this.biggestFall, f.dist);
    if (this.P.secs[sec].crux && !this.cruxFalls.includes(sec)) this.cruxFalls.push(sec);
    this.maxEnergy = Math.max(TUNE.minMax, this.maxEnergy - (RT.catchBase + RT.catchPerM * f.dist) * this.M.catchK);
    this.energy = Math.min(this.maxEnergy, Math.max(this.energy, RT.hungEnergy * this.maxEnergy));
    const T = RT.hangT[0] + RT.hangT[1] * Math.sqrt(f.dist);
    this.rope = { dist: f.dist, T, t0: this.t, bolt: this.lastClip, stance };
    this.emit('ropeFall', { dist: f.dist, T, bolt: this.lastClip, whip: f.dist >= RT.whip, reason, clipping });
    if (this.falls > this.M.maxFalls) {    // one fall too many for this rope: the belayer lowers her
      this.state = 'lowered';
      this.result = 'lowered';
      this.emit('lowered', { reason: 'falls' });
      return;
    }
    this.state = 'hung';
  }
  // BACK ON: from the stance of the last clipped bolt (never higher than where she came off)
  backOn(t) {
    const r = this.rope;
    if (this.state !== 'hung' || t < r.t0 + r.T) return false; // still falling / swinging
    const bolt = this.P.bolts[r.bolt];
    const st = Math.min(bolt.resume, r.stance);
    const h = handsAt(this.P, st);
    this.L = h.L; this.R = h.R;
    this.moveIdx = this.stanceIdx = st;
    for (const b of this.P.bolts) if (!this.clipped[b.i]) this.skipped[b.i] = b.clipLast < st; // bolts above her are ahead again
    this.state = 'hang';
    this.rope = null;
    this.result = null;
    this.readyBolt = -1;
    this.lockUntil = t + RT.backLock;
    this.emit('backOn', { stance: st, bolt: bolt.i });
    this.arrive(t);
    return true;
  }
  // LOWER: from the rope, end the go
  lower(t) {
    this.update(t);
    if (this.state !== 'hung') return false;
    this.state = 'lowered';
    this.result = 'lowered';
    this.emit('lowered', { reason: 'player' });
    return true;
  }

  // ---- the anchor: the final match clips the chains
  tryMatch(t) {
    const m = this.match;
    if (t < m.t0 + 0.08) return;
    const { q, off } = this.judge(t, m.dp, m.w);
    if (!q) { this.missMatch(off); return; }
    if (q === 'perfect') this.combo++;
    const pts = this.points(q, 1);
    this.stats[q]++;
    this.S.calibrate(off, q);
    // onsight: the first go ever on the route (so the first of this visit), without a fall
    const style = !this.clean ? 'worked' : this.S.firstEver && this.S.attemptNo === 1 ? 'onsight' : 'redpoint';
    const skipped = this.clipped.filter((c) => !c).length;
    const bonus = Math.round((400 + 150 * this.g) * RT.styleMult[style] + this.energy * RT.energyPts
      + skipped * RT.boldPts * (1 + 0.15 * this.g)); // boldness is paid only here
    this.score += pts + bonus;
    this.last = { q, off };
    this.useBonus();
    this.match = null;
    this.style = style;
    this.high = this.P.length;
    this.state = 'top';
    this.result = 'top';
    this.emit('top', { q, off, pts, bonus, style, clean: this.clean, energy: this.energy, skipped, flash: style === 'onsight' });
  }
}

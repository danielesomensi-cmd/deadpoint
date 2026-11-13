// DEADPOINT: Open Air — the crux replica (GDD §4.1). Pure JS (no DOM, no three.js), runs in Node.
// "Train it on the board": a real board problem that climbs like the crux section of a route. The
// generator is not touched and nothing special is built: we look through generateProblem() seeds,
// one grade step above the crux, and keep the problem whose signature (which hand moves, how far
// and where to, onto what kind of hold, dynos, feet cuts, how many moves) is the closest to the
// crux's. So a replica is always a valid board problem, and the same crux always gives the same one.
import { generateProblem, HOLD_TYPES, MAX_G, clamp } from './logic.js';

// seeds: problems tried per replica (about 0.12-0.2 ms each on a laptop, so ~20 ms; the winning
// seed is remembered per route object, a second call costs one generateProblem).
// The w* weights say what makes two moves feel alike; a move with no partner costs wSkip.
// dx / dy differences saturate at `reach` metres. A different hold type costs typeBase + the rest
// in proportion to how far apart the two timing windows are (jug <-> sloper = 1, crimp <-> sloper ~0.4).
export const REPLICA = { seeds: 120, wHand: 1.0, wDx: 0.6, wDy: 0.8, wType: 1.0, wDyno: 0.8, wCut: 0.4, wSkip: 1.5, reach: 0.4, typeBase: 0.3 };

const WINS = Object.values(HOLD_TYPES).filter((t) => !t.footOnly).map((t) => t.win);
const WIN_SPAN = Math.max(...WINS) - Math.min(...WINS);
const typeDist = (a, b) => (a === b ? 0 : REPLICA.typeBase + (1 - REPLICA.typeBase) * Math.abs((HOLD_TYPES[a] || HOLD_TYPES.edge).win - (HOLD_TYPES[b] || HOLD_TYPES.edge).win) / WIN_SPAN);

// FNV-1a, 32 bit: the seeds of a replica come from the route id and the section, nothing else
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

// id -> hold, cached per holds array (the board has ~500 holds, a route ~150)
const BY_ID = new WeakMap();
function byId(holds) {
  let m = BY_ID.get(holds);
  if (!m) { m = new Map(); for (const h of holds) m.set(h.id, h); BY_ID.set(holds, m); }
  return m;
}

// The signature of a run of moves: per move the hand, the displacement of that hand and what it lands on.
export function signature(holds, moves) {
  const H = byId(holds), out = [];
  for (const mv of moves) {
    const a = H.get(mv.from), b = H.get(mv.to);
    if (!a || !b) continue;
    out.push({ hand: mv.hand, dx: b.x - a.x, dy: b.y - a.y, type: b.type, dyno: !!mv.dyno, cut: !!mv.feetCut });
  }
  return out;
}

function moveDist(a, b) {
  const R = REPLICA;
  return (a.hand === b.hand ? 0 : R.wHand)
    + R.wDx * Math.min(1, Math.abs(a.dx - b.dx) / R.reach) + R.wDy * Math.min(1, Math.abs(a.dy - b.dy) / R.reach)
    + R.wType * typeDist(a.type, b.type) + (a.dyno === b.dyno ? 0 : R.wDyno) + (a.cut === b.cut ? 0 : R.wCut);
}

// Distance between two signatures: 0 = the same climbing. The shorter run slides along the longer
// one and the best overlap counts; moves left without a partner cost wSkip each. Per move of the
// longer run, so problems of different lengths compare fairly. `bound`: give up above it.
export function sigDistance(A, B, bound = Infinity) {
  const long = A.length >= B.length ? A : B, short = long === A ? B : A, n = long.length, m = short.length;
  if (!n) return 0;
  const skip = REPLICA.wSkip * (n - m), cap = bound * n;
  let best = Infinity;
  for (let o = 0; o + m <= n; o++) {
    let d = skip;
    for (let k = 0; k < m && d < best && d <= cap; k++) d += moveDist(long[o + k], short[k]);
    if (d < best) best = d;
  }
  return best / n;
}

// The section a replica is built from: the one asked for, or (asked for something the route does not
// have) its first crux, or its hardest timed section.
function pickSec(route, secIdx) {
  const secs = Array.isArray(route.secs) ? route.secs : [];
  if (Number.isInteger(secIdx) && secs[secIdx] && !secs[secIdx].link) return secIdx;
  let best = -1;
  secs.forEach((s, i) => { if (!s || s.link) return; if (best < 0 || (s.crux && !secs[best].crux) || (!!s.crux === !!secs[best].crux && s.g > secs[best].g)) best = i; });
  return best;
}

const MEMO = new WeakMap(); // board -> WeakMap(route -> Map(sec -> search result))

// The search itself: -> { sec, grade, seed, dist, tried }: generateProblem(board, grade, seed) is the
// winner, dist its sigDistance to the crux.
export function replicaSearch(board, route, secIdx) {
  const sec = pickSec(route, secIdx);
  let perBoard = MEMO.get(board);
  if (!perBoard) MEMO.set(board, (perBoard = new WeakMap()));
  let perRoute = perBoard.get(route);
  if (!perRoute) perBoard.set(route, (perRoute = new Map()));
  if (perRoute.has(sec)) return perRoute.get(sec);
  const S = sec >= 0 ? route.secs[sec] : null;
  const moves = (S ? route.moves.slice(S.i0, S.i1 + 1) : route.moves).filter((mv) => !mv.auto);
  const target = signature(route.holds, moves);
  const grade = clamp((S ? S.g : route.grade) + 1, 0, MAX_G); // one step above the crux, inside the ladder
  const base = hash(route.id + ':' + sec);
  const out = { sec, grade, seed: base & 0x7fffffff, dist: Infinity, tried: 0 };
  for (let k = 0; k < REPLICA.seeds; k++) {
    const seed = (base + Math.imul(k, 0x9e3779b1)) & 0x7fffffff;
    let p;
    try { p = generateProblem(board, grade, seed); } catch (e) { continue; }
    out.tried++;
    const d = sigDistance(target, signature(board, p.moves), out.dist);
    if (d < out.dist) { out.dist = d; out.seed = seed; } // the seed asked for (the generator may settle on a later one: p.seed)
  }
  perRoute.set(sec, out);
  return out;
}

// -> a problem shaped exactly like generateProblem() output, plus `replica: { routeId, sec }` and
// its own `name` ("Miele · crux"; nameIdx is null so i18n problemName() shows that name as it is).
// board: makeBoard() holds; route: a Route (route.js generateRoute); secIdx: index into route.secs.
export function cruxReplica(board, route, secIdx) {
  const r = replicaSearch(board, route, secIdx);
  const p = generateProblem(board, r.grade, r.seed);
  const cruxes = (route.secs || []).map((s, i) => (s && s.crux ? i : -1)).filter((i) => i >= 0);
  const nth = cruxes.indexOf(r.sec);
  const name = `${route.name} · crux${cruxes.length > 1 && nth >= 0 ? ' ' + (nth + 1) : ''}`;
  return { ...p, name, nameIdx: null, replica: { routeId: route.id, sec: r.sec } };
}

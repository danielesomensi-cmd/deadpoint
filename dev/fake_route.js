// DEV ONLY (never imported by src/): a simple deterministic stand-in for src/route.js generateRoute(),
// so the dev harness pages (crag, rope, audio, hub) can run before the real generator exists.
// Output has exactly the Route shape of docs/OUTDOOR_TECH.md §2.3. The climbing is naive
// (a zig-zag ladder); do not balance anything against it.
import { ROUTE_TABLE } from '../src/shapes.js';

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const LOOK = { jug: ['bucket', 'flake'], edge: ['edge', 'flake'], crimp: ['crimp', 'pocket'], pinch: ['tufa', 'tufa'], sloper: ['sloper', 'sloper'] };

export function fakeRoute(routeId) {
  const row = ROUTE_TABLE.find((r) => r.id === routeId) || ROUTE_TABLE[0];
  const rnd = rng(row.id.length * 7919 + row.length * 31 + row.grade);
  const tufa = row.crag === 'sirena';
  const lineX = (y) => 0.45 * Math.sin(y * 0.33 + row.grade) + 0.2 * Math.sin(y * 0.9);
  const holds = [], moves = [], secs = [], stanceHands = [];
  const add = (h) => { h.id = holds.length; holds.push(h); return h; };
  const pick = (types) => types[Math.floor(rnd() * types.length)];
  const hand = (y, side, type, extra = {}) => add({ x: lineX(y) + side * (0.17 + rnd() * 0.1), y, type, rot: (rnd() - 0.5) * 0.6, size: 0.95 + rnd() * 0.15, look: LOOK[type][rnd() < 0.5 ? 0 : 1], ...extra });
  // plan: nSeq timed sequences separated by links
  const nSeq = row.length <= 13 ? 2 : row.length <= 21 ? 3 : 4;
  const per = Math.round(row.timed / nSeq);
  const cruxSeq = Math.min(nSeq - 1, Math.floor(nSeq / 2));
  let y = 1.45, L = hand(1.35, -1, 'jug'), R = hand(1.6, 1, 'jug'), turn = 'L';
  y = 1.6;
  const start = { L: L.id, R: R.id };
  stanceHands.push({ L, R });
  const top = row.length - 0.25;
  const timedGain = 0.5;
  // height left for links so the route ends exactly at the anchor (enough auto moves to keep reaches sane)
  const linkH = Math.max(0, top - y - row.timed * timedGain) / Math.max(1, nSeq - 1);
  const linkMoves = Math.max(4, Math.ceil(linkH / 0.55));
  const linkGain = linkH / linkMoves;
  for (let s = 0; s < nSeq; s++) {
    const n = s === nSeq - 1 ? row.timed - per * (nSeq - 1) : per;
    const crux = s === cruxSeq;
    const i0 = moves.length;
    for (let k = 0; k < n; k++) {
      const last = s === nSeq - 1 && k === n - 1;
      y = last ? top : y + timedGain;
      const type = last ? 'jug' : crux ? pick(tufa ? ['pinch', 'crimp', 'sloper'] : ['crimp', 'crimp', 'edge', 'sloper']) : pick(tufa ? ['pinch', 'jug', 'edge'] : ['edge', 'jug', 'edge', 'crimp']);
      const from = turn === 'L' ? L : R;
      const h = last ? add({ x: lineX(y), y, type: 'jug', rot: 0, size: 1.1, look: 'bucket' }) : hand(y, turn === 'L' ? -1 : 1, type);
      const d = Math.hypot(h.x - from.x, h.y - from.y);
      moves.push({ hand: turn, from: from.id, to: h.id, d, dyno: crux && k === Math.floor(n / 2) && row.grade >= 5, feetCut: crux && row.angle >= 20 && k % 3 === 1, finish: last, auto: false, sec: secs.length });
      if (turn === 'L') L = h; else R = h;
      stanceHands.push({ L, R });
      turn = turn === 'L' ? 'R' : 'L';
    }
    secs.push({ i0, i1: moves.length - 1, g: Math.max(0, row.grade - (crux ? 0 : 2)), crux, link: false, rest: null });
    if (s < nSeq - 1) {
      const j0 = moves.length;
      let restHold = null;
      for (let k = 0; k < linkMoves; k++) {
        y += linkGain;
        const lastL = k === linkMoves - 1;
        const kind = lastL ? (tufa && row.kneebars > s ? 'kneebar' : s % 2 === 0 && !tufa ? 'ledge' : 'jug') : null;
        const from = turn === 'L' ? L : R;
        const h = hand(y, turn === 'L' ? -1 : 1, 'jug', kind && kind !== 'jug' ? { rest: kind } : {});
        if (lastL) restHold = { kind, hold: h.id, budget: kind === 'ledge' ? 60 : kind === 'kneebar' ? 45 : 25 };
        moves.push({ hand: turn, from: from.id, to: h.id, d: Math.hypot(h.x - from.x, h.y - from.y), dyno: false, feetCut: false, finish: false, auto: true, sec: secs.length });
        if (turn === 'L') L = h; else R = h;
        stanceHands.push({ L, R });
        turn = turn === 'L' ? 'R' : 'L';
      }
      secs.push({ i0: j0, i1: moves.length - 1, g: Math.max(0, row.grade - 4), crux: false, link: true, rest: restHold });
    }
  }
  // feet: a foothold about 1 m below the lower hand on each side, reused while it stays close
  const prev = { L: null, R: null };
  const stances = stanceHands.map(({ L: l, R: r }) => {
    const yT = Math.max(0.12, Math.min(l.y, r.y) - 1.0), xm = (l.x + r.x) / 2;
    const foot = (side) => {
      const tx = xm + (side === 'L' ? -0.2 : 0.2), p = prev[side];
      if (p && Math.abs(p.y - yT) < 0.22 && Math.abs(p.x - tx) < 0.3) return p;
      const h = add({ x: tx + (rnd() - 0.5) * 0.08, y: yT + (rnd() - 0.5) * 0.08, type: 'chip', rot: (rnd() - 0.5) * 1.2, size: 1, look: 'smear' });
      return (prev[side] = { x: h.x, y: h.y, z: 0.03, id: h.id });
    };
    return { FL: foot('L'), FR: foot('R') };
  });
  const handTop = (i) => Math.max(stanceHands[i].L.y, stanceHands[i].R.y);
  const handLow = (i) => Math.min(stanceHands[i].L.y, stanceHands[i].R.y);
  const autoStance = (i) => { const mv = moves[Math.max(0, i - 1)]; return !!mv && mv.auto && (i >= moves.length || moves[i].auto); };
  const bolts = [];
  const b0 = 2.8, b1 = row.length - 1.6;
  for (let i = 0; i < row.bolts; i++) {
    const by = row.bolts === 1 ? b0 : b0 + ((b1 - b0) * i) / (row.bolts - 1);
    let first = stanceHands.findIndex((_, k) => handTop(k) >= by - 0.55);
    if (first < 0) first = stanceHands.length - 1;
    let last = first;
    while (last + 1 < stanceHands.length - 1 && handLow(last + 1) <= by + 0.45) last++;
    let auto = true;
    for (let k = first; k <= last; k++) if (!autoStance(k)) auto = false;
    bolts.push({ i, x: lineX(by) + (i % 2 ? -0.38 : 0.38), y: by, clipFirst: first, clipLast: last, resume: last, auto });
  }
  const roles = {};
  for (const s of stances) for (const f of [s.FL, s.FR]) if (f.id != null) roles[f.id] = 'foot';
  for (const m of moves) roles[m.to] = m.finish ? 'finish' : 'hand';
  roles[start.L] = 'start'; roles[start.R] = 'start';
  return {
    kind: 'route', id: row.id, crag: row.crag, name: row.name, grade: row.grade, angle: row.angle, length: row.length, seed: 1,
    holds, start, moves, stances, roles, bolts, anchor: { x: lineX(row.length), y: row.length }, secs,
    maxD: Math.max(...moves.map((m) => m.d)),
  };
}

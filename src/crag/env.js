// DEADPOINT: Open Air — crag: everything around the rock of the route. One engine, two crags by data
// (CRAG_LOOK[id].env): a height function, a cliff line, and what grows / flows / flies on them.
//
// Plan of the world (world coords, y up; the route's wall faces +z, its foot is the origin):
//   - the massif: a cliff LINE in plan (a spline, far right -> behind the prow -> receding back-left).
//     Everything behind it is plateau, everything in front is open. A RIBBON of rock stands on the
//     line (far-rock material, displaced by buttresses and beds, a rim folded back over the plateau);
//   - the open side: a ledge at the foot of the cliff (the terrace the belayer stands on), then the
//     slope down to the valley floor with its river (Val Lumera) or into the sea (Punta Sirena);
//   - closed ribbons are sea stacks and islands; five ridge rings close the horizon; the sky dome
//     is in crag.js. From the gameplay camera (right-rear of the climber, looking back-left) the
//     massif wall is hidden behind the prow and reappears far away beside the vanishing valley / sea.
// Meshes: terrain (polar grid: dense at the foot, coarse at 2.6 km), cliffs, ridges, water, trees,
// grass, boulders, light shafts, motes, birds: 12 draw calls. Nothing here runs per frame: wind,
// waves, birds, motes and cloud shadows are animated by `uTime` in the shaders.
import * as THREE from 'three';
import { clamp, lerp, smooth, fbm, ridged, vnoise, hash2, mulberry32, seedOf, deg } from './noise.js';
import { rockMaterial, terrainMaterial, foliageMaterial, waterMaterial, shaftMaterial, moteMaterial, birdMaterial } from './shaders.js';

export const ENV_RES = {
  high: { na: 144, nr: 80, step: 0.04, rows: 16, trees: 1, grass: 800, motes: 150, birds: 14, shore: 256, shafts: 7 },
  mid: { na: 120, nr: 68, step: 0.05, rows: 13, trees: 0.7, grass: 450, motes: 90, birds: 9, shore: 256, shafts: 6 },
  low: { na: 80, nr: 48, step: 0.085, rows: 9, trees: 0.32, grass: 160, motes: 0, birds: 5, shore: 128, shafts: 0 },
};
const R0 = 2.5, R1 = 3200;                 // terrain radii (m)
const PAD = [2, 1.5, 7, 17];               // the flat terrace at the foot of the route: centre x, z, flat radius, blend radius

// ---- splines in plan ----------------------------------------------------------------------------
// Catmull-Rom through control rows [x, z, ...extra]; `stepOf(dist)` = sample spacing at that distance
// from the origin. Returns { n, X, Z, E: extra columns, S: arc length }.
function makeLine(ctrl, stepOf, closed = false) {
  const m = ctrl.length, w = ctrl[0].length, pts = [];
  const at = (i) => ctrl[closed ? ((i % m) + m) % m : clamp(i, 0, m - 1)];
  const segs = closed ? m : m - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), dist = Math.hypot((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2);
    const nsub = Math.max(1, Math.ceil(len / stepOf(dist)));
    for (let k = 0; k < nsub; k++) {
      const t = k / nsub, t2 = t * t, t3 = t2 * t, row = new Array(w);
      for (let c = 0; c < w; c++) row[c] = 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t3);
      pts.push(row);
    }
  }
  pts.push(closed ? pts[0].slice() : ctrl[m - 1].slice());
  const n = pts.length, X = new Float32Array(n), Z = new Float32Array(n), S = new Float32Array(n), E = new Float32Array(n * (w - 2));
  for (let i = 0; i < n; i++) {
    X[i] = pts[i][0]; Z[i] = pts[i][1];
    for (let c = 2; c < w; c++) E[i * (w - 2) + c - 2] = pts[i][c];
    if (i) S[i] = S[i - 1] + Math.hypot(X[i] - X[i - 1], Z[i] - Z[i - 1]);
  }
  return { n, X, Z, E, S, w: w - 2, closed };
}
// nearest point of a line: out.d (unsigned), out.side (+1 = right of the direction of travel... see
// below), out.i / out.t (segment and parameter), out.e0..2 (interpolated extras)
const _nr = { d: 0, side: 1, i: 0, t: 0, e0: 0, e1: 0, e2: 0, s: 0 };
function nearest(L, x, z, out = _nr) {
  let best = 1e30, bi = 0, bt = 0;
  const { X, Z, n } = L;
  for (let i = 0; i < n - 1; i++) {
    const ax = X[i], az = Z[i], dx = X[i + 1] - ax, dz = Z[i + 1] - az, l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + dx * t - x, pz = az + dz * t - z, d2 = px * px + pz * pz;
    if (d2 < best) { best = d2; bi = i; bt = t; }
  }
  const dx = X[bi + 1] - X[bi], dz = Z[bi + 1] - Z[bi];
  // the cliff line runs right -> left seen from the open side: open air is where this cross product is negative
  out.side = dx * (z - Z[bi]) - dz * (x - X[bi]) < 0 ? 1 : -1;
  out.d = Math.sqrt(best); out.i = bi; out.t = bt; out.s = lerp(L.S[bi], L.S[bi + 1], bt);
  const w = L.w, E = L.E;
  out.e0 = w > 0 ? lerp(E[bi * w], E[(bi + 1) * w], bt) : 0;
  out.e1 = w > 1 ? lerp(E[bi * w + 1], E[(bi + 1) * w + 1], bt) : 0;
  out.e2 = w > 2 ? lerp(E[bi * w + 2], E[(bi + 1) * w + 2], bt) : 0;
  return out;
}

// ---- a growable geometry soup -----------------------------------------------------------------
class Soup {
  constructor(attrs) { this.a = attrs; this.d = {}; for (const k in attrs) this.d[k] = []; this.idx = []; this.n = 0; }
  // push one vertex: values in the order of the attribute table; returns its index
  v(...vals) { let o = 0; for (const k in this.a) { const s = this.a[k]; for (let c = 0; c < s; c++) this.d[k].push(vals[o++]); } return this.n++; }
  quadGrid(base, nx, ny, wrap = false) {
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < (wrap ? nx : nx - 1); i++) {
      const a = base + j * nx + i, b = base + j * nx + ((i + 1) % nx), c = a + nx, d = b + nx;
      this.idx.push(a, c, b, b, c, d);
    }
  }
  geometry(normals = true) {
    const g = new THREE.BufferGeometry();
    for (const k in this.a) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(this.d[k]), this.a[k]));
    g.setIndex(new THREE.BufferAttribute(this.n > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    if (normals) g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
  get tris() { return this.idx.length / 3; }
}
const hex = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/**
 * Builds the environment of a crag.
 * @param look  CRAG_LOOK entry    @param tier 'high'|'mid'|'low'    @param U shared uniforms
 * @param sunDir world unit vector toward the sun
 * @returns { group, heightAt(x, z), tris, ms, dispose() }
 */
export function buildEnv(look, tier, U, sunDir) {
  const t0 = performance.now();
  const Q = ENV_RES[tier] || ENV_RES.mid, E = look.env, seed = seedOf('env:' + look.id), rnd = mulberry32(seed);
  const group = new THREE.Group();
  const disposables = [];
  const SEA = E.sea ? E.sea.y : -1e9;
  const P = {}; for (const k in E.pal) P[k] = hex(E.pal[k]);

  // ---- lines
  const cliffFine = makeLine(E.line, (d) => clamp(d * Q.step, 1.5, 60));
  const cliff = makeLine(E.line, (d) => clamp(d * 0.14, 5, 160));          // coarse copy for distance queries
  const river = E.river ? makeLine(E.river.pts, (d) => clamp(d * 0.1, 12, 120)) : null;

  // ---- the height function (world y of the ground at x, z; under the sea it is the sea bed)
  const _q = { d: 0, side: 1, i: 0, t: 0, e0: 0, e1: 0, e2: 0, s: 0 }, _q2 = { ..._q };
  const info = { D: 0, top: 0, foot: 0, dR: 1e9, pad: 0 };                   // side products of the last heightAt()
  function heightAt(x, z) {
    const q = nearest(cliff, x, z, _q), D = q.d * q.side, r = Math.hypot(x, z);
    info.D = D; info.top = q.e0; info.foot = q.e1; info.dR = 1e9;
    const margin = Math.max(2.5, r * 0.14);
    if (D < -margin) {
      // the plateau: it starts a grid cell behind the line (the ribbon's rim folds back over the gap)
      const m = -D - margin, k = smooth(0, margin, m);
      const top = q.e0 - 1 + Math.min(m, 600) * E.plateau[0] + smooth(20, 200, m) * E.plateau[1] * (0.5 + fbm(x / E.plateau[2], z / E.plateau[2], seed + 3, 3));
      info.pad = 0;
      return lerp(q.e1, top, k);
    }
    const Dp = Math.max(D, 0);
    let h = q.e1 - Math.max(0, Dp - q.e2) * E.slope;
    const pad = 1 - smooth(PAD[2], PAD[3], Math.hypot(x - PAD[0], z - PAD[1]));
    info.pad = pad;
    if (river) {
      const qr = nearest(river, x, z, _q2), dR = qr.d; info.dR = dR;
      const V = E.river;
      let hv = V.floor + V.plain * smooth(V.width * 3.5, 140, dR) + V.rise * Math.max(0, dR - 120);
      const cap = V.floor + V.hills[0] + V.hills[1] * fbm(x / V.hills[2] + 5, z / V.hills[2], seed + 9, 3);
      hv = hv < cap ? hv : cap + (hv - cap) * 0.08;
      h = Math.max(h, hv);
    } else h = Math.max(h, SEA - 22);
    h += smooth(30, 120, Dp) * E.rough[0] * fbm(x / E.rough[1], z / E.rough[1], seed + 5, 3) * smooth(0, 60, h - (river ? E.river.floor : SEA) + 4);
    h += (1 - pad) * smooth(0, 8, Dp) * 0.5 * fbm(x * 0.21, z * 0.21, seed + 6, 2);
    return lerp(h, 0, pad);
  }

  // ---- terrain: a polar grid
  const mats = {
    terrain: terrainMaterial(U), rockFar: rockMaterial(U, { near: false }), tree: foliageMaterial(U, 0.018), grass: foliageMaterial(U, 0.11),
  };
  let tris = 0;
  {
    const S = new Soup({ position: 3, color: 3, aBake: 4 });
    const na = Q.na, nr = Q.nr, ratio = Math.pow(R1 / R0, 1 / (nr - 1));
    const col = (x, z, h) => {
      const D = info.D, dR = info.dR, pad = info.pad, n = 0.5 + 0.5 * vnoise(x * 0.013, z * 0.013, seed + 11), n2 = 0.5 + 0.5 * vnoise(x * 0.05, z * 0.05, seed + 12);
      let c, ter = 0;
      if (D < 0) c = mix3(P.plateau, P.plateauB, smooth(0.35, 0.65, n));
      else if (river) {
        const V = E.river, up = h - V.floor;
        c = mix3(P.field, P.fieldB, smooth(0.4, 0.6, hash2(Math.floor(x / 46 + n * 2), Math.floor(z / 38), seed)));   // patchwork on the plain
        c = mix3(c, P.slope, smooth(8, 26, up));
        c = mix3(c, P.forest, smooth(0.45, 0.62, n) * smooth(14, 40, up));
        ter = smooth(10, 24, up) * (1 - smooth(70, 110, up)) * smooth(0.5, 0.62, 0.5 + 0.5 * vnoise(x * 0.006 + 3, z * 0.006, seed + 13)) * (1 - smooth(0.5, 0.62, n)) * (1 - smooth(500, 1000, Math.hypot(x, z)));
        c = mix3(c, P.terrace, ter * 0.7);
        c = mix3(c, P.high, smooth(120, 230, up));
        c = mix3(c, P.bank, 1 - smooth(V.width * 0.9, V.width * 2.2, dR));
        c = mix3(c, P.scree, (1 - smooth(info.foot === undefined ? 0 : 6, 28, D)) * 0.75);
      } else {
        c = mix3(P.shelf, P.shelfB, smooth(0.4, 0.6, n));
        c = mix3(c, P.maquis, smooth(0.55, 0.7, n2) * smooth(SEA + 8, SEA + 16, h));
        c = mix3(c, P.wet, 1 - smooth(SEA + 0.5, SEA + 5, h));
      }
      c = mix3(c, mix3(P.earth, P.meadow, smooth(0.35, 0.7, n2 + 0.25 * smooth(3, 9, Math.hypot(x - PAD[0], z - 1)))), pad);
      return [c, ter];
    };
    const add = (x, z, r) => {
      const h = heightAt(x, z), [c, ter] = col(x, z, h);
      const ao = info.D > 0 ? lerp(0.72, 1, smooth(0, 10, info.D)) : 1;       // the foot of the cliff sits in its occlusion
      S.v(x, h, z, c[0], c[1], c[2], 1, ao, ter, smooth(900, 1900, r));
    };
    add(0, 0, 0);
    for (let k = 0; k < nr; k++) { const r = R0 * Math.pow(ratio, k); for (let a = 0; a < na; a++) { const th = ((a + (k % 2) * 0.5) / na) * Math.PI * 2; add(Math.cos(th) * r, Math.sin(th) * r, r); } }
    for (let a = 0; a < na; a++) S.idx.push(0, 1 + ((a + 1) % na), 1 + a);
    for (let k = 0; k < nr - 1; k++) for (let a = 0; a < na; a++) {
      const A = 1 + k * na + a, B = 1 + k * na + ((a + 1) % na), C2 = A + na, D2 = B + na;
      if (k % 2) S.idx.push(A, B, D2, A, D2, C2); else S.idx.push(A, B, C2, B, D2, C2);   // stagger: equilateral-ish cells
    }
    const g = S.geometry(); tris += S.tris; disposables.push(g);
    const m = new THREE.Mesh(g, mats.terrain); m.receiveShadow = true; m.name = 'terrain'; group.add(m);
  }

  // ---- cliffs: the ribbon on the line, plus closed ribbons (stacks, islands)
  const stackM = (s) => Math.max(tier === 'low' ? 9 : 14, Math.min(40, Math.round((s[2] * 6.3) / Math.max(3, Math.hypot(s[0], s[1]) * Q.step * 1.3))));
  {
    const S = new Soup({ position: 3, aUY: 2, aBake: 4, aTint: 3 });
    const C = E.cliff, rows = Q.rows, cap = hex(E.pal.capTint), wetT = hex(E.pal.footTint);
    const ribbon = (L, o) => {
      const n = L.n, base = S.n, nj = rows + 3;
      for (let j = 0; j < nj; j++) for (let c = 0; c < n; c++) {
        const i = L.closed && c === n - 1 ? 0 : c;                           // a loop ends on its first column: no seam
        const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
        let tx = L.X[i1] - L.X[i0], tz = L.Z[i1] - L.Z[i0];
        if (L.closed && (i === 0 || i === n - 1)) { tx = L.X[1] - L.X[n - 2]; tz = L.Z[1] - L.Z[n - 2]; }
        const tl = Math.hypot(tx, tz) || 1, nx = tz / tl, nz = -tx / tl;      // toward the open air
        const x = L.X[i], z = L.Z[i], dist = Math.hypot(x, z), top = L.E[i * L.w], foot = L.E[i * L.w + 1], Hh = top - foot;
        const u = L.S[i] + o.u0, sp = i < n - 1 ? L.S[i + 1] - L.S[i] : L.S[i] - L.S[i - 1];
        const margin = Math.max(2.5, dist * 0.14) * (o.capK ?? 1);
        let Y, off, ao = 1, tint = [1, 1, 1], wet = 0, mask = 1;
        const lamU = Math.max(C.rib[1], sp * 3.2), ampK = clamp(Hh / 40, 0.6, 7);
        const lamB = Math.max(Hh * 1.1, sp * 4);
        const topN = top + C.rim * Hh * smooth(60, 400, dist) * 2 * fbm(u / Math.max(90, sp * 4), 1.7, seed + o.seed, 3);
        if (j <= rows) {
          const v = j / rows;
          Y = lerp(foot - 5, topN, v);
          const big = fbm(u / (lamU * 3.1) + 9, Y / 70, seed + o.seed + 1, 3), rib = ridged(u / lamU, Y / 120, seed + o.seed + 2, 3) - 0.55;
          const b = Y / C.bed[1] + 0.3 * fbm(u * 0.01, Y * 0.02, seed + 31, 2), bf = b - Math.floor(b);
          const butt = (ridged(u / lamB + 4.4, Y / (Hh * 3 + 60), seed + o.seed + 5, 2) - 0.5) * Hh * C.butt * smooth(0.02, 0.3, v);
          const rel = C.bulge * ampK * big * 2 + C.rib[0] * ampK * rib * 2.2 + C.bed[0] * ampK * (smooth(0, 0.12, bf) - bf) + butt;
          off = 0.9 + C.batter * Hh * Math.pow(1 - v, 1.6) + rel + o.off - (o.taper || 0) * v * v;
          if (o.wob) off += o.wob * (2 * fbm(i * 1.31 + 7, Y / 8, seed + o.seed + 9, 2) + 2 * fbm(3.3, Y / 6, seed + o.seed + 8, 2) - 0.7 * smooth(0.62, 0.7, v));   // ledges, a waist, a shoulder under the top
          ao = clamp(0.78 + rib * 0.9 + big * 0.3 + (butt / (Hh * C.butt + 1e-3)) * 0.5, 0.42, 1.12) * lerp(0.7, 1, smooth(0, 0.18, v));
          wet = smooth(0.1, 0.5, -rib);
          const tn = 0.9 + 0.2 * (0.5 + 0.5 * vnoise(u * 0.02, Y * 0.03, seed + 33));
          tint = mix3([tn, tn, tn], wetT, 1 - smooth(0, o.footBand, Y - Math.max(foot, SEA)));
          tint = mix3(tint, cap, smooth(0.9, 1, v) * 0.5);
        } else {
          const k = j - rows;                                                  // the rim folds back over the plateau
          Y = topN + [0, 0.9, 1.8][k] * (1 + margin * 0.05); off = 0.9 - [0, 0.9, 2.7][k] * margin + o.off - (o.taper || 0);
          tint = cap; ao = 1; mask = 1;
        }
        S.v(x + nx * off, Y, z + nz * off, u, Y, 1, ao, mask, wet, tint[0], tint[1], tint[2]);
      }
      S.quadGrid(base, n, nj);
      if (o.dome != null) {                                                    // islands: close the top with a dome
        let cx = 0, cz = 0; for (let i = 0; i < n - 1; i++) { cx += L.X[i] / (n - 1); cz += L.Z[i] / (n - 1); }
        let ty = -1e9; for (let i = 0; i < n; i++) ty = Math.max(ty, S.d.position[(base + (nj - 1) * n + i) * 3 + 1]);
        const c = S.v(cx, ty + o.dome, cz, 0, ty + o.dome, 1, 1, 1, 0, cap[0], cap[1], cap[2]), last = base + (nj - 1) * n;
        for (let i = 0; i < n - 1; i++) S.idx.push(last + i, c, last + i + 1);
      }
    };
    ribbon(cliffFine, { u0: 0, seed: 100, off: 0, footBand: 6 });
    for (const [k, s] of (E.stacks || []).entries()) {
      const [cx, cz, r, top, foot] = s, m = stackM(s), ctrl = [];
      for (let i = 0; i < m; i++) { const a = (i / m) * Math.PI * 2, rr = r * (0.8 + 0.4 * hash2(i, k, seed + 50)); ctrl.push([cx + Math.cos(a) * rr, cz + Math.sin(a) * rr, top + Math.abs(top - SEA) * 0.12 * (hash2(i, k, seed + 51) - 0.5), foot]); }
      const L = makeLine(ctrl, () => 1e9, true);
      ribbon(L, { u0: 500 + k * 300, seed: 200 + k * 7, off: -0.9, footBand: 5, taper: 0.3 * r, wob: 0.2 * r, dome: Math.min(8, r * 0.12), capK: Math.min(1, (r * 0.25) / Math.max(2.5, Math.hypot(cx, cz) * 0.14)) });
    }
    const g = S.geometry(); tris += S.tris; disposables.push(g);
    const m = new THREE.Mesh(g, mats.rockFar); m.name = 'cliffs'; group.add(m);
  }

  // ---- ridges: five rings of silhouettes; the air does the rest
  {
    const S = new Soup({ position: 3, normal: 3, color: 3, aBake: 4 });
    const R = E.ridges, seg = tier === 'low' ? 96 : 160;
    for (let k = 0; k < R.r.length; k++) {
      const r = R.r[k], base = S.n, c = mix3(P.ridgeNear, P.ridgeFar, k / (R.r.length - 1));
      for (let j = 0; j < 2; j++) for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
        const hOf = (aa) => {
          let w = 1;
          for (const [az, half, lo] of R.gaps) { let d = Math.abs(aa - deg(az)); d = Math.min(d, Math.PI * 2 - d); w = Math.min(w, lerp(lo, 1, smooth(deg(half) * 0.5, deg(half), d))); }
          return R.base + (R.h[k] * (0.3 + 0.7 * ridged(Math.cos(aa) * R.f[k] + k * 7.3, Math.sin(aa) * R.f[k], seed + 300 + k, 4)) + R.lift * r) * w;
        };
        const h = hOf(a), dh = (hOf(a + 0.01) - hOf(a - 0.01)) / (0.02 * r);
        let nx = -Math.cos(a) * 0.6 + Math.sin(a) * dh * 1.6, ny = 0.75, nz = -Math.sin(a) * 0.6 - Math.cos(a) * dh * 1.6; const nl = Math.hypot(nx, ny, nz);
        S.v(x, j ? h : R.base - 120, z, nx / nl, ny / nl, nz / nl, c[0], c[1], c[2], 1, 1, 0, 1);
      }
      S.quadGrid(base, seg + 1, 2);
    }
    const g = S.geometry(false); tris += S.tris; disposables.push(g);
    const m = new THREE.Mesh(g, mats.terrain); m.name = 'ridges'; m.frustumCulled = false; group.add(m);
  }

  // ---- water
  if (E.sea) {
    const S = new Soup({ position: 3 }), na = 56, nr = 22, ratio = Math.pow(8800 / 40, 1 / (nr - 1));
    S.v(0, SEA, 0);
    for (let k = 0; k < nr; k++) { const r = 40 * Math.pow(ratio, k); for (let a = 0; a < na; a++) { const th = (a / na) * Math.PI * 2; S.v(Math.cos(th) * r, SEA, Math.sin(th) * r); } }
    for (let a = 0; a < na; a++) S.idx.push(0, 1 + ((a + 1) % na), 1 + a);
    for (let k = 0; k < nr - 1; k++) for (let a = 0; a < na; a++) { const A = 1 + k * na + a, B = 1 + k * na + ((a + 1) % na); S.idx.push(A, B, A + na, B, B + na, A + na); }
    const g = S.geometry(false); tris += S.tris; disposables.push(g);
    // shore map: how close the land is, around the crag (drives shallows and foam)
    const N = Q.shore, W = E.sea.map, data = new Uint8Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N - 0.5) * W, z = ((j + 0.5) / N - 0.5) * W;
      let l = heightAt(x, z) - SEA;
      if (info.D < 0) l = 4;
      for (const [k, s] of (E.stacks || []).entries()) {                      // the same wobbly outline the ribbon has
        const dx = x - s[0], dz = z - s[1], d = Math.hypot(dx, dz);
        if (d > s[2] * 1.3 + 14) continue;
        const m = stackM(s), f = ((Math.atan2(dz, dx) / (Math.PI * 2) + 1) % 1) * m, i0 = Math.floor(f) % m, i1 = (i0 + 1) % m;
        l = Math.max(l, (s[2] * lerp(0.8 + 0.4 * hash2(i0, k, seed + 50), 0.8 + 0.4 * hash2(i1, k, seed + 50), f - Math.floor(f)) + 1.5 - d) * 1.3);
      }
      data[j * N + i] = Math.round(clamp((l + 12) / 16, 0, 1) * 255);
    }
    const tex = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.UnsignedByteType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true; disposables.push(tex);
    U.uShore.value = tex; U.uShoreP.value.set(1 / W, E.sea.foam, 0, 0);
    mats.water = waterMaterial(U, true);
    const m = new THREE.Mesh(g, mats.water); m.name = 'sea'; m.frustumCulled = false; group.add(m);
  } else if (river) {
    const L = makeLine(E.river.pts, (d) => clamp(d * 0.05, 8, 80)), S = new Soup({ position: 3 }), V = E.river;
    for (let i = 0; i < L.n; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(L.n - 1, i + 1), tx = L.X[i1] - L.X[i0], tz = L.Z[i1] - L.Z[i0], tl = Math.hypot(tx, tz) || 1;
      const w = V.width * (0.75 + 0.5 * (0.5 + 0.5 * vnoise(L.S[i] * 0.006, 1.3, seed + 70))) * (1 + Math.hypot(L.X[i], L.Z[i]) * 0.0006);
      S.v(L.X[i] + (tz / tl) * w, V.floor + 0.45, L.Z[i] - (tx / tl) * w); S.v(L.X[i] - (tz / tl) * w, V.floor + 0.45, L.Z[i] + (tx / tl) * w);
    }
    for (let i = 0; i < L.n - 1; i++) { const a = i * 2; S.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = S.geometry(false); tris += S.tris; disposables.push(g);
    mats.water = waterMaterial(U, false);
    const m = new THREE.Mesh(g, mats.water); m.name = 'river'; m.frustumCulled = false; group.add(m);
  }

  // ---- vegetation: instanced, scattered by rule over the height function
  {
    const cyp = new THREE.CylinderGeometry(0.02, 0.17, 1, 6, 4, false); cyp.translate(0, 0.5, 0);
    { const p = cyp.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = 0.55 + 1.5 * Math.sin(Math.min(1, y * 1.25) * Math.PI) * (1 - y * 0.55); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); } cyp.computeVertexNormals(); }
    const can = new THREE.IcosahedronGeometry(0.5, tier === 'low' ? 0 : 1);
    { const p = can.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + 0.22 * vnoise(x * 3.1 + y * 2.3, z * 3.3, 5); p.setXYZ(i, x * k, (y * 0.72 + 0.5) * k * 0.9 + 0.12, z * k); can.attributes.normal.setXYZ(i, x * 2, y * 2 + 0.25, z * 2); } }
    const types = { cypress: cyp, canopy: can, bush: can };
    const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _qt = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Color(), _e = new THREE.Euler();
    for (const T of E.trees) {
      const count = Math.round(T.n * Q.trees), mesh = new THREE.InstancedMesh(types[T.type], mats.tree, count), cA = hex(T.col[0]), cB = hex(T.col[1]);
      let n = 0;
      for (let tries = 0; tries < count * 14 && n < count; tries++) {
        const r = T.r[0] * Math.pow(T.r[1] / T.r[0], rnd()), a = lerp(deg(T.az[0]), deg(T.az[1]), rnd()), x = Math.sin(a) * -r, z = Math.cos(a) * -r;   // azimuth from -z toward -x
        const h = heightAt(x, z), D = info.D, dR = info.dR, up = river ? h - E.river.floor : h - SEA;
        if (info.pad > 0.55 || Math.abs(D) < 3.5 || up < 1.5 || (river && dR < E.river.width * 1.5)) continue;
        if (T.zone === 'open' && D < 0) continue;
        if (T.zone === 'top' && D > 0) continue;
        if (T.up && (up < T.up[0] || up > T.up[1])) continue;
        const dens = T.forest ? 0.5 + 0.5 * vnoise(x * 0.013, z * 0.013, seed + 11) : 0.5 + 0.5 * vnoise(x * T.clump, z * T.clump, seed + 400);
        if (dens < T.thr && rnd() > 0.06) continue;
        const sc = lerp(T.h[0], T.h[1], rnd()) * (1 + r * 0.0012), w = sc * lerp(T.w[0], T.w[1], rnd());
        _e.set((rnd() - 0.5) * 0.12, rnd() * 6.28, (rnd() - 0.5) * 0.12);
        _m.compose(_p.set(x, h - 0.15, z), _qt.setFromEuler(_e), _s.set(w, sc, w));
        mesh.setMatrixAt(n, _m);
        const c = mix3(cA, cB, rnd()); mesh.setColorAt(n, _c.setRGB(c[0], c[1], c[2]));
        n++;
      }
      mesh.count = n; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false; mesh.name = 'trees:' + T.type; group.add(mesh);
      tris += n * (types[T.type].index ? types[T.type].index.count / 3 : types[T.type].attributes.position.count / 3);
    }
    disposables.push(cyp, can);
    // grass on the terrace: tufts of three blades
    const S = new Soup({ position: 3, normal: 3 });
    for (let b = 0; b < 5; b++) { const a = b * 1.26 + 0.4, cx = Math.cos(a), cz = Math.sin(a), lean = 0.3 + 0.12 * (b % 2); S.v(cx * 0.1 - cz * 0.07, 0, cz * 0.1 + cx * 0.07, cx, 0.6, cz); S.v(cx * 0.1 + cz * 0.07, 0, cz * 0.1 - cx * 0.07, cx, 0.6, cz); S.v(cx * (0.1 + lean), 1, cz * (0.1 + lean), cx, 0.8, cz); S.idx.push(b * 3, b * 3 + 1, b * 3 + 2); }
    const gg = S.geometry(false); disposables.push(gg);
    const grass = new THREE.InstancedMesh(gg, mats.grass, Q.grass), gA = hex(E.pal.grassA), gB = hex(E.pal.grassB);
    mats.grass.side = THREE.DoubleSide;
    let n = 0;
    for (let tries = 0; tries < Q.grass * 10 && n < Q.grass; tries++) {
      const r = 2 + 17 * Math.sqrt(rnd()), a = rnd() * 6.28, x = PAD[0] + Math.cos(a) * r, z = PAD[1] + Math.sin(a) * r;
      const h = heightAt(x, z);
      if (info.D < 1.2 || (Math.abs(x) < 2.2 && z < 3.2 && z > -1) || h < SEA + 2) continue;
      if (0.5 + 0.5 * vnoise(x * 0.5, z * 0.5, seed + 500) < E.grass) continue;
      const sc = lerp(0.22, 0.6, rnd() * rnd() + 0.15);
      _m.compose(_p.set(x, h - 0.02, z), _qt.setFromEuler(_e.set(0, rnd() * 6.28, 0)), _s.set(sc * 1.1, sc, sc * 1.1));
      grass.setMatrixAt(n, _m); const c = mix3(gA, gB, rnd()); grass.setColorAt(n, _c.setRGB(c[0], c[1], c[2])); n++;
    }
    grass.count = n; grass.frustumCulled = false; grass.name = 'grass'; group.add(grass); tris += n * 5;
  }

  // ---- boulders on the terrace and down the slope (terrain material: they take the climber's shadow)
  {
    const S = new Soup({ position: 3, color: 3, aBake: 4 }), ico = new THREE.IcosahedronGeometry(1, 1).toNonIndexed(), ip = ico.attributes.position, cb = hex(E.pal.boulder);
    const N = tier === 'low' ? 8 : 16;
    for (let b = 0, tries = 0; b < N && tries < 400; tries++) {
      const r = b < 5 ? lerp(3.5, 8, rnd()) : lerp(9, 60, rnd() * rnd()), a = rnd() * 6.28, x = PAD[0] + Math.cos(a) * r, z = PAD[1] + Math.sin(a) * r;
      const h = heightAt(x, z);
      if (info.D < 1.5 || (Math.abs(x) < 2.6 && z < 4.5 && z > -1) || h < SEA + 1) continue;
      const sc = lerp(0.3, 1.1, rnd() * rnd()) * (1 + r * 0.03), sy = sc * lerp(0.55, 0.9, rnd()), ph = rnd() * 9, base = S.n, tn = 0.8 + 0.3 * rnd();
      for (let i = 0; i < ip.count; i++) {
        const px = ip.getX(i), py = ip.getY(i), pz = ip.getZ(i), k = 1 + 0.3 * vnoise(px * 1.7 + ph, pz * 1.7 + py * 1.3, seed + b);
        S.v(x + px * k * sc, h + (py * k * 0.9 + 0.35) * sy, z + pz * k * sc, cb[0] * tn, cb[1] * tn, cb[2] * tn, 1, lerp(0.5, 1, smooth(-0.4, 0.5, py)), 0, 0.3);
      }
      for (let i = 0; i < ip.count; i++) S.idx.push(base + i);
      b++;
    }
    ico.dispose();
    const g = S.geometry(); tris += S.tris; disposables.push(g);
    const m = new THREE.Mesh(g, mats.terrain); m.receiveShadow = true; m.name = 'boulders'; group.add(m);
  }

  // ---- light shafts: cards along the rays, in the open air on the sun side of the route
  if (Q.shafts) {
    const S = new Soup({ position: 3, normal: 3, uv: 2, aSeed: 1 }), sd = sunDir;
    const wd = new THREE.Vector3(-0.62, 0, -0.78).cross(sd).normalize(), nn = new THREE.Vector3().crossVectors(sd, wd).normalize();
    for (let i = 0; i < Q.shafts; i++) {
      const bx = lerp(-11, -2.5, rnd()), by = lerp(-1, 24, (i + rnd()) / Q.shafts), bz = lerp(-4, 5, rnd()), len = lerp(24, 46, rnd()), w = lerp(0.9, 3.2, rnd()), base = S.n, se = rnd();
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const ww = w * (1 + 0.5 * v) * (u - 0.5), ll = len * (v - 0.25);
        S.v(bx + wd.x * ww + sd.x * ll, by + wd.y * ww + sd.y * ll, bz + wd.z * ww + sd.z * ll, nn.x, nn.y, nn.z, u, v, se);
      }
      S.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
    const g = S.geometry(false); tris += S.tris; disposables.push(g);
    mats.shaft = shaftMaterial(U);
    const m = new THREE.Mesh(g, mats.shaft); m.name = 'shafts'; m.frustumCulled = false; m.renderOrder = 6; group.add(m);
  }

  // ---- motes
  if (Q.motes) {
    const g = new THREE.BufferGeometry(), a = new Float32Array(Q.motes * 4);
    for (let i = 0; i < a.length; i++) a[i] = rnd();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Q.motes * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(a, 4));
    mats.motes = moteMaterial(U); disposables.push(g);
    const m = new THREE.Points(g, mats.motes); m.name = 'motes'; m.frustumCulled = false; m.renderOrder = 7; group.add(m);
  }

  // ---- birds
  {
    const B = E.birds, N = Q.birds, g = new THREE.BufferGeometry(), pos = new Float32Array(N * 18), path = new Float32Array(N * 24), fly = new Float32Array(N * 24);
    for (let b = 0; b < N; b++) {
      const sp = lerp(B.span[0], B.span[1], rnd()), ln = sp * B.len, ph = rnd() * 6.28, rad = lerp(B.radius[0], B.radius[1], rnd()), hgt = lerp(B.height[0], B.height[1], rnd());
      const w = (lerp(B.speed[0], B.speed[1], rnd()) / rad) * (rnd() < 0.5 ? -1 : 1), flap = lerp(B.flap[0], B.flap[1], rnd()), fp = rnd() * 6.28;
      // two wings: (nose, tail, tip) each
      const V = [[0, 0, ln * 0.5, 0], [0, 0, -ln * 0.5, 0], [-sp * 0.5, 0, -ln * B.sweep, 1], [0, 0, ln * 0.5, 0], [0, 0, -ln * 0.5, 0], [sp * 0.5, 0, -ln * B.sweep, 1]];
      for (let i = 0; i < 6; i++) {
        const o = b * 6 + i;
        pos.set(V[i].slice(0, 3), o * 3); path.set([ph, rad, hgt, w], o * 4); fly.set([flap, fp, V[i][3], i < 3 ? 1 : 0.82], o * 4);
      }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aPath', new THREE.BufferAttribute(path, 4)); g.setAttribute('aFly', new THREE.BufferAttribute(fly, 4));
    mats.birds = birdMaterial(U, B.color, new THREE.Vector3().fromArray(B.centre)); disposables.push(g);
    const m = new THREE.Mesh(g, mats.birds); m.name = 'birds'; m.frustumCulled = false; group.add(m); tris += N * 2;
  }

  return {
    group, heightAt, tris, ms: performance.now() - t0, mats,
    dispose() { for (const d of disposables) d.dispose(); for (const k in mats) mats[k].dispose(); },
  };
}

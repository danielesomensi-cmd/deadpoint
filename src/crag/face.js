// DEADPOINT: Open Air — crag: the rock a route is on. One displaced sheet per route.
//
// Shape (see dev/progress/crag.md, "Decisions"): the route climbs a prow. In plan the sheet is a C:
// left side wall, a rounded arete, the front (the wall plane, z = 0 in wall-local coords), a wide
// right corner, right side wall; both side walls run back into the host cliff of the environment.
// Rows are level in world space and the plan is sheared with height along the lean of the wall, so
// the front IS the tilted wall plane, the side walls are vertical, and the rim is level. Above the
// anchor the lean eases off (a forehead), then a domed cap closes the top: no cut edge anywhere.
//
// The corridor: every hold, foot, bolt and the anchor sits on rock that is flat within 2 cm of
// z = 0 (the rig assumes the plane), with at least `arete.gap` of flat rock to its left and 0.7 m
// to its right. Left of that the arete turns away (open air: the landscape), right of it and above
// the anchor the relief grows to its full size. Every relief layer (beds, ribs, tufa columns,
// roofs) crosses the corridor at centimetre scale and grows outside it, so the features connect.
//
// Light is baked per vertex: sun visibility (a march over the front heightfield, soft with
// distance) and ambient occlusion (height against its blurred self). The shader thresholds them.
import * as THREE from 'three';
import { clamp, lerp, smooth, smoother, fbm, ridged, vnoise, hash2, mulberry32, seedOf, blur1D, sampleLUT, deg } from './noise.js';

export const FACE_RES = {
  high: { dc: 0.085, dy: 0.11, side: 11, coarse: 0.42 },
  mid: { dc: 0.11, dy: 0.15, side: 9, coarse: 0.5 },
  low: { dc: 0.2, dy: 0.26, side: 6, coarse: 0.7 },
};
const Y_BASE = -2.2;      // the sheet starts below the ground
const CAP = [[0.3, 0.4], [0.8, 0.85], [1.7, 1.2], [3.0, 1.42], [4.6, 1.5]]; // cap rows: inset (m), rise (m)

// ---- corridor envelope: where the route's things are, as functions of the height ----------------
function envelope(route) {
  const L = route.length, y0 = Y_BASE - 0.5, dy = 0.25, n = Math.ceil((L + 1.5 - y0) / dy) + 1;
  const items = [];
  for (const h of route.holds) items.push(h.x, h.y);
  for (const s of route.stances) for (const f of [s.FL, s.FR]) if (f) items.push(f.x, f.y);
  for (const b of route.bolts) items.push(b.x, b.y);
  items.push(route.anchor.x - 0.2, route.anchor.y + 0.35, route.anchor.x + 0.2, route.anchor.y + 0.35);
  const eL = new Float32Array(n).fill(NaN), eR = new Float32Array(n).fill(NaN), W = 1.7;
  for (let k = 0; k < n; k++) {
    const y = y0 + k * dy;
    let a = Infinity, b = -Infinity;
    for (let i = 0; i < items.length; i += 2) if (Math.abs(items[i + 1] - y) <= W) { if (items[i] < a) a = items[i]; if (items[i] > b) b = items[i]; }
    if (a <= b) { eL[k] = a; eR[k] = b; }
  }
  // empty stretches (below the start, above the anchor) take the nearest value
  for (const e of [eL, eR]) {
    let last = NaN;
    for (let k = 0; k < n; k++) { if (!Number.isNaN(e[k])) last = e[k]; else if (!Number.isNaN(last)) e[k] = last; }
    for (let k = n - 1; k >= 0; k--) { if (!Number.isNaN(e[k])) last = e[k]; else e[k] = Number.isNaN(last) ? 0 : last; }
  }
  // a blur of windowed extremes never crosses an item: blur support (1.5 m) < window (1.7 m)
  blur1D(eL, 3, 2); blur1D(eR, 3, 2);
  return { eL, eR, y0, dy };
}

// ---- relief ----------------------------------------------------------------------------------
function makeFeatures(route, look, seed, span) {
  const R = look.relief, rnd = mulberry32(seed ^ 0x51ed), L = route.length;
  const tufas = [];
  const T = R.tufas;
  if (T) for (let i = 0; i < T.n; i++) {
    const len = lerp(T.len[0], T.len[1], rnd() * rnd());
    tufas.push({
      u: lerp(span.u0, span.u1, rnd()), y: lerp(-1, span.yTop - 1, rnd()) - len * 0.3, len,
      sig: lerp(T.width[0], T.width[1], rnd()), amp: lerp(T.amp[0], T.amp[1], rnd()), ph: rnd() * 6.28, wob: 0.04 + 0.1 * rnd(),
    });
  }
  // roofs: one above the anchor (routes end under a roof), the others scattered over the free rock
  const roofs = [{ y: L + lerp(1.9, 2.4, rnd()), u0: span.xA - 0.5, u1: span.eR + lerp(2.5, 5, rnd()), d: lerp(R.roofs.depth[0], R.roofs.depth[1], 0.5 + 0.5 * rnd()), fade: lerp(2.5, 5, rnd()), all: true }];
  for (let i = 0; i < R.roofs.n; i++) {
    const u0 = lerp(span.eR + 0.9, span.u1 - 2, rnd());
    roofs.push({ y: lerp(2.5, span.yTop - 3, rnd()), u0, u1: u0 + lerp(2, 6, rnd()), d: lerp(R.roofs.depth[0], R.roofs.depth[1], rnd()), fade: lerp(2, 6, rnd()), all: false });
  }
  return { tufas, roofs };
}
// Displacement along the surface normal at pattern coords (u, y) and world height Y, for relief
// mask m (0 = corridor, 1 = free rock). Returns metres; `out.tufa` gets the tufa share (0..1).
const _rel = { tufa: 0, roof: 0 };
function relief(u, y, Y, m, R, seed, F) {
  let h = 0;
  const C = R.corridor;
  if (m > 0) h += m * R.bulge[0] * 2 * fbm(u / R.bulge[1] + 3.1, Y / R.bulge[2], seed + 1, 3);
  // level beds: each one steps out above its joint and recedes going up (a shadow line per joint)
  const bw = R.beds[2] * fbm(u * 0.07, Y * 0.07, seed + 20, 2);
  const b = (Y + bw) / R.beds[1], bi = Math.floor(b), bf = b - bi;
  h += lerp(C.beds, R.beds[0], m) * (0.55 + 0.9 * hash2(bi, 7, seed)) * (smooth(0, 0.1, bf) - bf);
  // vertical ribs and grooves
  h += lerp(C.ribs, R.ribs[0], m) * (ridged(u * R.ribs[1], Y * R.ribs[2], seed + 40, 3) - 0.62);
  // tufa columns: gaussian ribs with a blunt lower end
  let tf = 0;
  for (let i = 0; i < F.tufas.length; i++) {
    const t = F.tufas[i], dy = y - t.y;
    if (dy < -0.3 || dy > t.len) continue;
    const du = u - t.u - t.wob * Math.sin(y * 1.1 + t.ph);
    if (du > 3.2 * t.sig || du < -3.2 * t.sig) continue;
    const g = Math.exp(-(du * du) / (2 * t.sig * t.sig)) * smooth(-0.3, 0.3, dy) * (1 - smooth(0.5 * t.len, t.len, dy));
    h += lerp(C.tufa, t.amp, m) * g;
    tf += g;
  }
  let rf = 0;
  for (let i = 0; i < F.roofs.length; i++) {
    const r = F.roofs[i], dy = y - r.y;
    if (dy < -0.4 || dy > r.fade) continue;
    const win = smooth(r.u0 - 0.6, r.u0 + 0.4, u) * (1 - smooth(r.u1 - 0.8, r.u1 + 0.8, u));
    if (win <= 0) continue;
    const s = smooth(-0.32, 0, dy) * (1 - smooth(0.25, r.fade, dy)) * win;
    h += lerp(C.roof, r.d, r.all ? Math.max(m, 0) : m) * s;
    rf = Math.max(rf, smooth(-1.6, -0.1, dy) * (1 - smooth(-0.1, 0.05, dy)) * win); // the strip under the lip: where drips start
  }
  h += lerp(C.fine, R.fine[0], m) * fbm(u * R.fine[1], Y * R.fine[1], seed + 60, 2);
  // inside the corridor the sum is soft-clamped to +-2 cm; the limit opens up with the mask
  const lim = 0.019 + 4 * m;
  h = lim * Math.tanh(h / lim);
  _rel.tufa = Math.min(1, tf); _rel.roof = rf;
  return h;
}

// ---- the sheet --------------------------------------------------------------------------------
/**
 * @param route  Route (TECH 2.3); a route without holds gives a bare prow (the vista before a route is chosen)
 * @param look   CRAG_LOOK entry
 * @param tier   'high' | 'mid' | 'low'
 * @param sunW   world unit vector toward the sun
 */
export function buildFace(route, look, tier, sunW) {
  const t0 = performance.now();
  const RES = FACE_RES[tier] || FACE_RES.mid, FL = look.face, R = look.relief;
  const seed = seedOf(route.id + ':' + look.id), rnd = mulberry32(seed);
  const L = route.length, th = deg(route.angle);
  const env = envelope(route);
  const eLat = (y) => sampleLUT(env.eL, env.y0, env.dy, y), eRat = (y) => sampleLUT(env.eR, env.y0, env.dy, y);
  // arete line and radius; flat rock ends at xFlat(y) on the right
  const areteX = (y) => clamp(eLat(y) - FL.arete.gap, -2.3, -0.55) + 0.07 * vnoise(y * 0.45, 3.3, seed + 5);
  const areteR = (y) => FL.arete.rho * (1 + 0.3 * vnoise(y * 0.3, 9.1, seed + 6));
  const flatR = (y) => Math.max(eRat(y) + 0.7, 1.05);
  const phiL = Math.PI / 2 - deg(FL.arete.splay), phiR = Math.PI / 2 - deg(FL.corner.splay), RR = FL.corner.r;
  const cR = FL.width + (rnd() - 0.5) * 1.5;                      // where the right corner starts

  // rows: (local y, world Y, world Z of the front line, lean). Above the anchor the lean eases off.
  const yCrown = L + 1.5, topLean = deg(FL.topLean);
  const Yrim = Math.max(FL.cliffH, L * Math.cos(th) + FL.headroom);
  const rows = [];
  { let y = Y_BASE, Y = Y_BASE * Math.cos(th), Z = Y_BASE * Math.sin(th), d = RES.dy;
    const crownLen = Math.max(4, (Yrim - yCrown * Math.cos(th)) / Math.max(0.5, Math.cos((th + topLean) / 2)));
    for (;;) {
      const a = y <= yCrown ? th : lerp(th, topLean, smooth(0, 1, (y - yCrown) / crownLen));
      rows.push({ y, Y, Z, a });
      if (Y >= Yrim) break;
      if (y > L + 2.5) d = Math.min(RES.coarse, d * 1.1);
      y += d; Y += d * Math.cos(a); Z += d * Math.sin(a);
    }
  }
  const nF = rows.length, ny = nF + CAP.length + 1;
  const yTop = rows[nF - 1].y;

  // columns
  let xAmin = Infinity, xAmean = 0, rhoMax = 0;
  for (let j = 0; j < nF; j++) { const x = areteX(rows[j].y); xAmin = Math.min(xAmin, x); xAmean += x / nF; rhoMax = Math.max(rhoMax, areteR(rows[j].y)); }
  const cA = xAmin - rhoMax * phiL - 0.25;
  let eRmax = -Infinity; for (let k = 0; k < env.eR.length; k++) eRmax = Math.max(eRmax, env.eR[k]);
  const cFine = Math.max(eRmax + 2.3, 2.6);
  const main = [];
  { let c = cA, d = RES.dc;
    while (c < cR) { main.push(c); if (c > cFine) d = Math.min(RES.coarse + 0.05, d * 1.14); c += d; }
    main.push(cR); }
  const nMain = main.length, nSide = RES.side, nArcR = Math.max(4, Math.round((RR * phiR) / (RES.coarse + 0.1)));
  const nx = nSide + nMain + nArcR + nSide, iMain = nSide, iArcR = nSide + nMain, iSideR = iArcR + nArcR;
  const span = { u0: xAmin - 9, u1: cR + RR * phiR + 9, yTop, xA: xAmean, eR: eRmax };
  const F = makeFeatures(route, look, seed, span);

  // ---- nominal surface + displacement
  const nv = nx * ny;
  const P = new Float32Array(nv * 3), UY = new Float32Array(nv * 2), Hh = new Float32Array(nv), Mm = new Float32Array(nv);
  const Wet = new Float32Array(nv), Open = new Uint8Array(nv), Tint = new Float32Array(nv);
  const NX = new Float32Array(nv), NY = new Float32Array(nv), NZ = new Float32Array(nv); // nominal normals (world), for the cap
  const cosL = Math.cos(deg(FL.arete.splay)), cosR = Math.cos(deg(FL.corner.splay));
  const rimD = new Float32Array(nx);
  for (let i = 0; i < nx; i++) rimD[i] = 1.4 * fbm(i * 0.11 + 7, 2.2, seed + 70, 3);
  const sinPL = Math.sin(phiL), cosPL = Math.cos(phiL), sinPR = Math.sin(phiR), cosPR = Math.cos(phiR);
  for (let j = 0; j < nF; j++) {
    const row = rows[j], y = row.y, ca = Math.cos(row.a), sa = Math.sin(row.a);
    const xA = areteX(y), rho = areteR(y), xF = flatR(y);
    const mTop = smoother(L + 0.7, L + 1.9, y);
    const rimS = smooth(Yrim - 3.5, Yrim, row.Y);
    // left side wall reaches world z = zBack at every height; right one too
    const endLx = xA - rho * sinPL, endLz = -rho * (1 - cosPL);
    const tMaxL = Math.max(2, (row.Z + endLz - FL.zBack) / cosL);
    const t0L = Math.max(0, -(cA - xA) - rho * phiL);
    const endRx = cR + RR * sinPR, endRz = -RR * (1 - cosPR);
    const tMaxR = Math.max(2, (row.Z + endRz - FL.zBack) / cosR);
    for (let i = 0; i < nx; i++) {
      const o = j * nx + i;
      let X, Zp, tx, tz, u, m, open = 0;
      if (i < iMain || (i < iArcR && main[i - iMain] - xA < 0)) {
        // left of the arete: the arc, then the side wall
        let t, a;
        if (i < iMain) { const f = 1 - i / nSide; t = t0L + (tMaxL - t0L) * Math.pow(f, 1.7); a = phiL; }
        else { const w = main[i - iMain] - xA; a = Math.min(phiL, -w / rho); t = Math.max(0, -w - rho * phiL); }
        X = xA - rho * Math.sin(a) - t * cosPL;                 // the side wall runs along -T1(phiL) = (-cos phiL, -sin phiL)
        Zp = -rho * (1 - Math.cos(a)) - t * sinPL;
        tx = Math.cos(a); tz = Math.sin(a);
        const k = a / phiL, uSide = xAmean - rho * phiL + (row.Z + Zp) / cosL; // constant along world verticals: drips stay upright
        u = lerp(xA - rho * a, uSide, k * k * (3 - 2 * k));
        m = smooth(0.15, 0.9, k); open = 1;
      } else if (i < iArcR) {
        const c = main[i - iMain];
        X = c; Zp = 0; tx = 1; tz = 0; u = c;
        m = Math.max(smoother(xF, xF + 1.5, c), mTop);
      } else {
        let a, t;
        if (i < iSideR) { a = (phiR * (i - iArcR + 1)) / nArcR; t = 0; }
        else { a = phiR; t = tMaxR * Math.pow((i - iSideR + 1) / nSide, 1.6); }
        X = cR + RR * Math.sin(a) + t * cosPR; Zp = -RR * (1 - Math.cos(a)) - t * sinPR;
        tx = Math.cos(a); tz = -Math.sin(a);
        const k = a / phiR, uSide = cR + RR * phiR - (row.Z + Zp) / cosR;
        u = lerp(cR + RR * a, uSide, k * k * (3 - 2 * k));
        m = 1;
      }
      // nominal normal: plan tangent x shear direction
      let nxw = -tz * ca, nyw = -tx * sa, nzw = tx * ca;
      const nl = Math.hypot(nxw, nyw, nzw); nxw /= nl; nyw /= nl; nzw /= nl;
      const Yv = row.Y + rimD[i] * rimS;
      const h = relief(u, y, Yv, m, R, seed, F);
      P[o * 3] = X + nxw * h; P[o * 3 + 1] = Yv + nyw * h; P[o * 3 + 2] = row.Z + Zp + nzw * h;
      NX[o] = nxw; NY[o] = nyw; NZ[o] = nzw;
      UY[o * 2] = u; UY[o * 2 + 1] = y;
      Hh[o] = h; Mm[o] = m; Open[o] = open;
      Wet[o] = Math.max(_rel.tufa, _rel.roof);
      // tint: the splash zone at the base is darker, the top is weathered, tufa is greyer
      Tint[o] = (1 - 0.22 * smooth(1.3, 0, Yv)) * (1 - 0.18 * smooth(Yrim - 5, Yrim, Yv) * (0.5 + 0.5 * vnoise(u * 0.4, Yv * 0.2, seed + 80)));
    }
  }
  // cap: inset rings rising into a dome, then a closing spine
  const xSpine = (xAmean + cR) / 2 + 1;
  for (let k = 0; k <= CAP.length; k++) {
    const j = nF + k, last = k === CAP.length;
    const [q, rise] = last ? [0, CAP[CAP.length - 1][1] + 0.15] : CAP[k];
    for (let i = 0; i < nx; i++) {
      const o = j * nx + i, r = (nF - 1) * nx + i, g = 0.75 + 0.5 * (0.5 + 0.5 * vnoise(i * 0.23, k * 0.7, seed + 90));
      let hx = NX[r], hz = NZ[r]; const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
      if (last) { const p = (nF + k - 1) * nx + i; P[o * 3] = lerp(P[p * 3], xSpine, 0.85); P[o * 3 + 2] = P[p * 3 + 2] - 0.4; }
      else { P[o * 3] = P[r * 3] - hx * q * g; P[o * 3 + 2] = P[r * 3 + 2] - hz * q * g; }
      P[o * 3 + 1] = P[r * 3 + 1] + rise * g;
      UY[o * 2] = UY[r * 2]; UY[o * 2 + 1] = yTop + (last ? CAP[CAP.length - 1][0] + 1 : q) * 1.1;
      Hh[o] = Hh[r]; Mm[o] = 1; Open[o] = 1; Wet[o] = 0; Tint[o] = 0.84 + 0.1 * vnoise(i * 0.3, k, seed + 91);
    }
  }

  // ---- bake: AO over the whole grid, sun visibility over the front
  const Ao = new Float32Array(nv).fill(1), Vis = new Float32Array(nv).fill(1);
  { // height against its blur at two radii (grid steps): creases and big recesses
    const B1 = boxBlur(Hh, nx, ny, 3), B2 = boxBlur(Hh, nx, ny, 9);
    for (let o = 0; o < nv; o++) {
      const c = (B1[o] - Hh[o]) * 5.5 + (B2[o] - Hh[o]) * 1.6;
      Ao[o] = clamp(1 - Math.max(0, c), 0.35, 1) * (1 + 0.12 * clamp(-c, 0, 1));
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const o = j * nx + i; Ao[o] *= lerp(0.62, 1, smooth(-0.1, 1.2, P[o * 3 + 1])); }
  }
  // the sun in wall-local coords
  const sl = { x: sunW.x, y: sunW.y * Math.cos(th) + sunW.z * Math.sin(th), z: -sunW.y * Math.sin(th) + sunW.z * Math.cos(th) };
  // lookups from (c, y) to fractional main-column / row index
  const cStep = 0.02, cN = Math.ceil((cR - cA) / cStep) + 2, cLut = new Float32Array(cN);
  { let k = 0; for (let n = 0; n < cN; n++) { const c = cA + n * cStep; while (k < nMain - 2 && main[k + 1] < c) k++; cLut[n] = k + clamp((c - main[k]) / (main[k + 1] - main[k]), 0, 1); } }
  const yStep = 0.02, yN = Math.ceil((yTop - Y_BASE) / yStep) + 2, yLut = new Float32Array(yN);
  { let k = 0; for (let n = 0; n < yN; n++) { const y = Y_BASE + n * yStep; while (k < nF - 2 && rows[k + 1].y < y) k++; yLut[n] = k + clamp((y - rows[k].y) / (rows[k + 1].y - rows[k].y), 0, 1); } }
  const colOf = (c) => cLut[clamp(Math.round((c - cA) / cStep), 0, cN - 1)];
  const rowOf = (y) => yLut[clamp(Math.round((y - Y_BASE) / yStep), 0, yN - 1)];
  // bilinear height of the front at (c, y); -1e3 where the sheet has turned the arete (open air)
  const frontH = (c, y) => {
    const fi = colOf(c), fj = rowOf(y), i = Math.min(nMain - 2, Math.floor(fi)), j = Math.min(nF - 2, Math.floor(fj)), a = fi - i, b = fj - j;
    const o = j * nx + iMain + i;
    if (Open[o] || Open[o + nx]) return -1e3;
    return (Hh[o] * (1 - a) + Hh[o + 1] * a) * (1 - b) + (Hh[o + nx] * (1 - a) + Hh[o + nx + 1] * a) * b;
  };
  if (sl.z > 0.03) {
    const STEPS = tier === 'low' ? 18 : 26;
    for (let j = 0; j < nF; j++) for (let i = 0; i < nMain; i++) {
      const o = j * nx + iMain + i;
      if (Open[o]) continue;
      const c0 = main[i], y0 = rows[j].y, h0 = Hh[o];
      let v = 1, d = 0.05, step = 0.05;
      for (let s = 0; s < STEPS; s++) {
        const c = c0 + sl.x * d, y = y0 + sl.y * d;
        if (c <= cA || c >= cR || y >= yTop || y <= Y_BASE) break;
        const hs = frontH(c, y);
        if (hs < -100) break;                                   // the ray left the rock at the arete
        const over = hs - (h0 + sl.z * d);
        if (over > 0) { v = Math.min(v, 1 - over / (0.012 + 0.045 * d)); if (v <= 0) { v = 0; break; } }
        step *= 1.13; d += step;
      }
      Vis[o] = v;
    }
  } else for (let j = 0; j < nF; j++) for (let i = 0; i < nMain; i++) Vis[j * nx + iMain + i] = 0;

  // ---- buffers (wall-local positions: the mesh is a child of the wall group)
  const cs = Math.cos(th), sn = Math.sin(th);
  const pos = new Float32Array(nv * 3), bake = new Float32Array(nv * 4), tint = new Float32Array(nv * 3);
  for (let o = 0; o < nv; o++) {
    const X = P[o * 3], Y = P[o * 3 + 1], Z = P[o * 3 + 2];
    pos[o * 3] = X; pos[o * 3 + 1] = Y * cs + Z * sn; pos[o * 3 + 2] = -Y * sn + Z * cs;
    bake[o * 4] = Vis[o]; bake[o * 4 + 1] = Ao[o]; bake[o * 4 + 2] = Mm[o]; bake[o * 4 + 3] = Wet[o];
    tint[o * 3] = tint[o * 3 + 1] = tint[o * 3 + 2] = Tint[o];
  }
  const idx = new Uint32Array((nx - 1) * (ny - 1) * 6);
  { let n = 0; for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, c = a + nx; idx[n++] = a; idx[n++] = a + 1; idx[n++] = c; idx[n++] = a + 1; idx[n++] = c + 1; idx[n++] = c; } }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aUY', new THREE.BufferAttribute(UY, 2));
  geo.setAttribute('aBake', new THREE.BufferAttribute(bake, 4));
  geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  // ---- queries for everything that sits on the rock (no allocation)
  const bil = (A, x, y) => {
    const fi = colOf(x), fj = rowOf(y), i = Math.min(nMain - 2, Math.floor(fi)), j = Math.min(nF - 2, Math.floor(fj)), a = fi - i, b = fj - j;
    const o = j * nx + iMain + i;
    return (A[o] * (1 - a) + A[o + 1] * a) * (1 - b) + (A[o + nx] * (1 - a) + A[o + nx + 1] * a) * b;
  };
  return {
    geo, tris: idx.length / 3, verts: nv, ms: performance.now() - t0,
    angle: route.angle, length: L, rimY: Yrim, yTop, cA, cR, sunLocal: sl,
    surfZ: (x, y) => bil(Hh, x, y),         // wall-local z of the rock at (x, y) on the front
    visAt: (x, y) => bil(Vis, x, y),        // baked sun visibility there (0 shade .. 1 sun)
    aoAt: (x, y) => bil(Ao, x, y),
    areteX, flatR,
    // world position of the front line at local height y (for cameras): returns [Y, Z]
    front: (y) => { const j = Math.min(nF - 2, Math.floor(rowOf(y))), a = rowOf(y) - j; return [lerp(rows[j].Y, rows[j + 1].Y, a), lerp(rows[j].Z, rows[j + 1].Z, a)]; },
    dispose() { geo.dispose(); },
  };
}

// separable box blur of a (nx x ny) field, radius r cells
function boxBlur(src, nx, ny, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let j = 0; j < ny; j++) {
    let s = 0, c = 0;
    for (let i = 0; i < Math.min(nx, r + 1); i++) { s += src[j * nx + i]; c++; }
    for (let i = 0; i < nx; i++) {
      tmp[j * nx + i] = s / c;
      const add = i + r + 1, rem = i - r;
      if (add < nx) { s += src[j * nx + add]; c++; }
      if (rem >= 0) { s -= src[j * nx + rem]; c--; }
    }
  }
  for (let i = 0; i < nx; i++) {
    let s = 0, c = 0;
    for (let j = 0; j < Math.min(ny, r + 1); j++) { s += tmp[j * nx + i]; c++; }
    for (let j = 0; j < ny; j++) {
      out[j * nx + i] = s / c;
      const add = j + r + 1, rem = j - r;
      if (add < ny) { s += tmp[add * nx + i]; c++; }
      if (rem >= 0) { s -= tmp[rem * nx + i]; c--; }
    }
  }
  return out;
}

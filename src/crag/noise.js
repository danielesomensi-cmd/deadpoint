// DEADPOINT: Open Air — crag: math and noise shared by the terrain engine (pure JS, no three).
// Integer-lattice value noise (deterministic, no tables), its fbm / ridged sums and a tiling variant
// for textures. Everything the crag builds is a function of these and of a seed, so the same crag
// and the same route always come out the same.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const fract = (x) => x - Math.floor(x);
// smoothstep with edges (a may be > b: falling edge)
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const smoother = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
export const deg = (d) => (d * Math.PI) / 180;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// string -> 32 bit seed (route ids, crag ids)
export function seedOf(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

// hash of an integer lattice point -> [0, 1)
export function hash2(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// value noise in [-1, 1]
export function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  let u = x - xi, v = y - yi;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
export function fbm(x, y, s, oct) {
  let a = 0.5, f = 1, sum = 0;
  for (let i = 0; i < oct; i++) { sum += a * vnoise(x * f, y * f, s + i); a *= 0.5; f *= 2.03; }
  return sum;
}
// ridged sum in [0, 1): sharp crests (aretes, tufa ribs, spurs)
export function ridged(x, y, s, oct) {
  let a = 0.5, f = 1, sum = 0;
  for (let i = 0; i < oct; i++) { sum += a * (1 - Math.abs(vnoise(x * f, y * f, s + i))); a *= 0.5; f *= 2.1; }
  return sum;
}
// value noise that tiles with period `p` lattice cells (textures), in [0, 1]
export function tnoise(x, y, s, p) {
  const xi = Math.floor(x), yi = Math.floor(y);
  let u = x - xi, v = y - yi;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  const x0 = ((xi % p) + p) % p, x1 = (x0 + 1) % p, y0 = ((yi % p) + p) % p, y1 = (y0 + 1) % p;
  const a = hash2(x0, y0, s), b = hash2(x1, y0, s), c = hash2(x0, y1, s), d = hash2(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// 1D lookup tables over a uniform parameter (envelopes, profiles): linear interpolation, clamped ends
export function sampleLUT(lut, x0, dx, x) {
  const f = (x - x0) / dx, n = lut.length - 1;
  if (f <= 0) return lut[0];
  if (f >= n) return lut[n];
  const i = Math.floor(f), u = f - i;
  return lut[i] + (lut[i + 1] - lut[i]) * u;
}
// in-place box blur of a Float32Array (radius r samples), `passes` times (3 passes ~ gaussian)
export function blur1D(a, r, passes = 2) {
  const n = a.length, t = new Float32Array(n);
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0;
      for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= n) continue; s += a[j]; c++; }
      t[i] = s / c;
    }
    a.set(t);
  }
  return a;
}

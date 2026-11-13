// DEADPOINT: Open Air — pure DSP for the instrument bank (no Web Audio, no DOM).
// Every pitched one-shot of the crag scores is synthesized ONCE into a Float32Array ("a sampler that
// makes its own samples") and then played by one AudioBufferSourceNode + one GainNode: light on a
// phone, and a plucked string or a struck bar has a body that live oscillators do not.
// Runs in the page (bank build, one note per task) and in Node (test/music_check.mjs).
//
//   pluck   extended Karplus-Strong string (nylon guitar, bass, harmonics)
//   modal   struck bar / tine as decaying partials (kalimba, marimba)
//   drum    cajon, frame drum, shaker
//   metal   carabiner gate, quickdraws, anchor chain
//   chirp   bird calls (FM syllables tuned to the venue's scale, cuckoo, gull, swift)
//   cicada  a loopable bed of gated high noise
//   bankJobs / renderJob / renderBank   the bank as a list of small independent jobs
//   pitchOf / t60Of / checksum          the analysers the checks use (also handy when tuning a recipe)

export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
export function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// standard normal from a uniform generator (Box-Muller, one value per call)
export const gauss = (rnd) => Math.sqrt(-2 * Math.log(1 - rnd() * 0.999999)) * Math.cos(2 * Math.PI * rnd());
// string seed -> uint32 (FNV-1a), so jobs can be seeded by their key
export function hashStr(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }

// RBJ biquad, in place. type: 'lp' | 'hp' | 'bp' (constant 0 dB peak) | 'peak' | 'hs' (high shelf)
export function biquad(x, sr, type, f, Q, gainDb = 0) {
  const w = 2 * Math.PI * Math.min(f, sr * 0.49) / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * Q), A = Math.pow(10, gainDb / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * c; a2 = 1 - al; }
  else if (type === 'hs') {
    const sq = 2 * Math.sqrt(A) * al;
    b0 = A * ((A + 1) + (A - 1) * c + sq); b1 = -2 * A * ((A - 1) + (A + 1) * c); b2 = A * ((A + 1) + (A - 1) * c - sq);
    a0 = (A + 1) - (A - 1) * c + sq; a1 = 2 * ((A - 1) - (A + 1) * c); a2 = (A + 1) - (A - 1) * c - sq;
  } else { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i], y = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = xi; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}
export function peakOf(x) { let m = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > m) m = a; } return m; }
export function rmsOf(x, a = 0, b = x.length) { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); }
// Level a one-shot: `rms` over its first `win` seconds (so a dull note and a bright one sit at the same
// loudness in the pattern), never above `ceil` peak.
export function level(x, sr, rms = 0.16, win = 0.22, ceil = 0.92) {
  const r = rmsOf(x, 0, Math.min(x.length, Math.floor(sr * win))), p = peakOf(x);
  if (!(r > 0) || !(p > 0)) return x;
  const k = Math.min(rms / r, ceil / p);
  for (let i = 0; i < x.length; i++) x[i] *= k;
  return x;
}
// Same, but the level is always reached: what would pass `ceil` (the first milliseconds of a pluck)
// is rounded off by a tanh knee instead of pulling the whole note down. High notes have a tall
// transient; without this the top of the guitar would sit 5 dB under its middle.
export function levelSoft(x, sr, rms = 0.16, win = 0.22, ceil = 0.92) {
  const r = rmsOf(x, 0, Math.min(x.length, Math.floor(sr * win)));
  if (!(r > 0)) return x;
  const k = rms / r, knee = 0.6 * ceil, span = ceil - knee;
  for (let i = 0; i < x.length; i++) {
    const v = x[i] * k, a = Math.abs(v);
    x[i] = a <= knee ? v : Math.sign(v) * (knee + span * Math.tanh((a - knee) / span));
  }
  return x;
}
// raised-cosine release over the tail so a truncated ring never clicks
function release(x, sr, secs) {
  const n = Math.min(x.length, Math.floor(sr * secs));
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / n);
  return x;
}
function attack(x, sr, ms) { const n = Math.min(x.length, Math.floor(sr * ms / 1000)); for (let i = 0; i < n; i++) x[i] *= i / n; return x; }

// ---------------------------------------------------------------------------------------------
// Extended Karplus-Strong (Jaffe & Smith): one period of noise -> pick-direction low-pass ->
// pick-position comb -> delay loop [ two-point damping average + first-order allpass for the
// fractional delay + loop gain from T60 ] -> body.
// A live version is impossible in Web Audio (a DelayNode in a feedback loop is clamped to 128 frames,
// so nothing above 344 Hz); offline it is exact:
//   - the allpass coefficient is solved for the phase delay AT f0 (not the low-frequency
//     approximation), so a 1.7 kHz harmonic at 24 kHz is as in tune as a low D;
//   - the loop gain compensates the damping filter's loss at f0, and the damping is capped where it
//     alone would already decay faster than the wanted T60 (short periods = many passes per second).
// o: { sr, f, t60, secs?, bright 0..1, pick 0.08..0.5 (fraction of the string), body: 'nylon'|'bass'|'harm'|null, seed }
export function pluck(o) {
  const sr = o.sr, f = o.f, rnd = mulberry32(o.seed || 1), bright = o.bright ?? 0.6;
  const t60 = o.t60 ?? 2.2, secs = o.secs ?? Math.min(2, 0.7 * t60 + 0.2), n = Math.floor(sr * secs);
  const out = new Float32Array(n);
  const w = 2 * Math.PI * f / sr, RHO = 0.99995;
  const g = Math.pow(10, -3 / (f * t60));               // wanted gain per period at f0
  let S = 0.5 - 0.42 * bright;                          // loop low-pass blend: H(z) = (1-S) + S z^-1
  // The filter is applied once per period, so the same S damps a high string far more per second
  // than a low one. Two caps on S(1-S): `hf` = the shortest T60 allowed at 2 kHz (a treble that
  // keeps its second and third harmonic long enough to sing), and what the wanted T60 at f0 allows.
  const capS = (K) => { if (K < 0.25) S = Math.min(S, (1 - Math.sqrt(Math.max(0, 1 - 4 * K))) / 2); };
  capS(60 / ((o.hf ?? 0.55) * 8.686 * (1 - Math.cos(2 * Math.PI * 2000 / sr)) * f));
  capS((1 - (g / RHO) * (g / RHO)) / (2 * (1 - Math.cos(w))));      // |H(f0)| >= g/RHO  <=>  S(1-S) <= K
  const mag = Math.sqrt(1 - 2 * S * (1 - S) * (1 - Math.cos(w)));
  const rho = Math.min(RHO, g / mag);
  const pLp = Math.atan2(S * Math.sin(w), 1 - S + S * Math.cos(w)) / w;   // phase delay of H at f0, samples
  const period = sr / f;
  const N = Math.floor(period - pLp - 0.1), d = period - pLp - N;          // allpass delay d in [0.1, 1.1)
  const C = Math.sin((1 - d) * w / 2) / Math.sin((1 + d) * w / 2);
  // Excitation, one period long: the ideal pluck (a pulse as wide as the pick position: harmonics
  // fall as 1/k with nulls at k = 1/pick, the same from note to note) plus a share of noise through
  // the pick-position comb (the nail on the string, different on every round-robin), both through
  // the pick-direction low-pass.
  const line = new Float32Array(N), ex = new Float32Array(N);
  const p = 0.9 - 0.75 * bright, nz = o.noise ?? 0.4;
  const pk = Math.max(1, Math.round((o.pick ?? 0.17) * N));
  let y1 = 0, y2 = 0, mean = 0, eP = 0, eN = 0;
  for (let i = 0; i < N; i++) { const v = rnd() * 2 - 1; y1 = (1 - p) * v + p * y1; ex[i] = y1; }
  for (let i = N - 1; i >= pk; i--) ex[i] -= ex[i - pk];          // comb, back to front: reads the dry burst
  for (let i = 0; i < N; i++) {
    y2 = (1 - p) * (i < pk ? 1 : 0) + p * y2;
    line[i] = y2;
    eP += y2 * y2; eN += ex[i] * ex[i];
  }
  const kN = nz * Math.sqrt(eP / (eN + 1e-20));
  for (let i = 0; i < N; i++) { line[i] = (1 - nz) * line[i] + kN * ex[i]; mean += line[i]; }
  mean /= N;
  for (let i = 0; i < N; i++) line[i] -= mean;
  let ptr = 0, lpPrev = 0, apX = 0, apY = 0;
  for (let i = 0; i < n; i++) {
    const x = line[ptr];
    out[i] = x;
    const lp = (1 - S) * x + S * lpPrev; lpPrev = x;
    const ap = C * lp + apX - C * apY; apX = lp; apY = ap;
    line[ptr] = rho * ap;
    if (++ptr >= N) ptr = 0;
  }
  if (o.body === 'nylon') {
    // body modes (air ~105 Hz, top ~205 Hz, ~410 Hz): the wooden knock under every note; soft top end
    const a = biquad(Float32Array.from(out), sr, 'bp', 105, 4), b = biquad(Float32Array.from(out), sr, 'bp', 205, 5), c = biquad(Float32Array.from(out), sr, 'bp', 410, 4);
    for (let i = 0; i < n; i++) out[i] += 0.3 * a[i] + 0.7 * b[i] + 0.4 * c[i];
    biquad(out, sr, 'lp', 6500, 0.7);
    // a small body radiates little under 150 Hz and a phone nothing at all: the low strings are
    // heard by their harmonics, so their fundamental gives way (and frees headroom)
    biquad(out, sr, 'hp', 170, 0.6);
  } else if (o.body === 'bass') {
    // +5 dB on the second harmonic: a D2 has to be heard at 147 Hz, where a phone still has a speaker
    biquad(out, sr, 'peak', 2 * f, 1.2, 5); biquad(out, sr, 'lp', 1800, 0.7);
    biquad(out, sr, 'hp', f, 0.7);
  } else if (o.body === 'harm') {
    biquad(out, sr, 'lp', Math.min(sr * 0.45, 9000), 0.7);
  }
  biquad(out, sr, 'hp', Math.max(30, f * 0.6), 0.7);
  attack(out, sr, 0.4);
  return release(levelSoft(out, sr, o.rms ?? 0.16), sr, Math.min(0.25, secs * 0.2));
}

// ---------------------------------------------------------------------------------------------
// Modal bar / tine: decaying sine partials plus a filtered noise "thunk" (mallet or thumb).
// o: { sr, f, secs, partials: [[ratio, gain, t60]], thunk: { ms, f, g }, attackMs, seed }
export function modal(o) {
  const sr = o.sr, f = o.f, secs = o.secs ?? 1.4, n = Math.floor(sr * secs), out = new Float32Array(n), rnd = mulberry32(o.seed || 3);
  for (const [ratio, g, t60] of o.partials) {
    if (f * ratio > sr * 0.45) continue;
    const w = 2 * Math.PI * f * ratio / sr, k = Math.pow(10, -3 / (t60 * sr)), ph = rnd() * 0.3;
    let a = g, s0 = Math.sin(ph), s1 = Math.sin(ph + w);          // recursive sine: 2 multiplies a sample
    const c2 = 2 * Math.cos(w);
    for (let i = 0; i < n; i++) { out[i] += a * s0; const s2 = c2 * s1 - s0; s0 = s1; s1 = s2; a *= k; }
  }
  if (o.thunk) {
    const m = Math.min(n, Math.floor(sr * o.thunk.ms / 1000)), t = new Float32Array(m);
    for (let i = 0; i < m; i++) t[i] = (rnd() * 2 - 1) * (1 - i / m) * (1 - i / m);
    biquad(t, sr, 'bp', o.thunk.f, 1.2);
    for (let i = 0; i < m; i++) out[i] += o.thunk.g * t[i];
  }
  attack(out, sr, o.attackMs ?? 1);
  return release(level(out, sr, o.rms ?? 0.16), sr, Math.min(0.2, secs * 0.2));
}
// Recipes (ratios, gains, T60 s). The kalimba tine rings 1.6 s low down to 1.0 s up high; its two
// high partials are the "tick" of the thumbnail. The marimba bar is tuned 1 : 3.98 : 9.9.
export const kalimba = (o) => modal({ secs: 1.4, ...o,
  partials: [[1, 1, o.t60 ?? 1.3], [2, 0.10, 0.5], [5.4, 0.22, 0.09], [6.27, 0.12, 0.06]], thunk: { ms: 9, f: 1500, g: 0.5 } });
export const marimba = (o) => modal({ secs: 1.0, attackMs: 2, ...o,
  partials: [[1, 1, o.t60 ?? 0.75], [3.98, 0.28, 0.16], [9.9, 0.08, 0.05]], thunk: { ms: 5, f: 900, g: 0.35 } });

// ---------------------------------------------------------------------------------------------
// Hand percussion. kind: 'cajonBass' | 'cajonSlap' | 'cajonTip' | 'shaker' | 'frameLo' | 'frameHi'
export function drum(sr, kind, seed = 5) {
  const rnd = mulberry32(seed), secs = { cajonBass: 0.42, cajonSlap: 0.22, cajonTip: 0.09, shaker: 0.11, frameLo: 0.5, frameHi: 0.2 }[kind] || 0.2;
  const n = Math.floor(sr * secs), out = new Float32Array(n), det = 1 + (rnd() - 0.5) * 0.03;
  let ph = 0, ph2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, w = rnd() * 2 - 1;
    if (kind === 'cajonBass') {            // sine 117 -> 62 Hz, its octave, a 6 ms click
      ph += 2 * Math.PI * det * (62 + 55 * Math.exp(-t / 0.03)) / sr;
      out[i] = Math.sin(ph) * Math.exp(-t / 0.11) + 0.5 * Math.sin(2 * ph) * Math.exp(-t / 0.05) + 0.25 * w * Math.exp(-t / 0.006);
    } else if (kind === 'cajonSlap') {     // snare wires: noise at 2.4 kHz over a short wooden tone
      ph += 2 * Math.PI * det * (210 + 60 * Math.exp(-t / 0.01)) / sr;
      out[i] = 0.5 * Math.sin(ph) * Math.exp(-t / 0.035) + w * Math.exp(-t / 0.045);
    } else if (kind === 'cajonTip') {      // ghost note with the fingertips
      out[i] = w * Math.exp(-t / 0.014);
    } else if (kind === 'shaker') {        // 12 ms attack: the beads arrive, they do not click
      out[i] = w * Math.min(1, t / 0.012) * Math.exp(-Math.max(0, t - 0.012) / 0.028);
    } else if (kind === 'frameLo') {       // open stroke: membrane modes 1 : 1.59 : 2.14, the pitch settles from above
      ph += 2 * Math.PI * det * (88 + 26 * Math.exp(-t / 0.025)) / sr;
      out[i] = Math.sin(ph) * Math.exp(-t / 0.16) + 0.45 * Math.sin(1.59 * ph) * Math.exp(-t / 0.09) + 0.25 * Math.sin(2.14 * ph) * Math.exp(-t / 0.06) + 0.2 * w * Math.exp(-t / 0.005);
    } else {                               // 'frameHi': edge stroke ("tak")
      ph += 2 * Math.PI * det * 310 / sr; ph2 += 2 * Math.PI * det * 495 / sr;
      out[i] = 0.5 * Math.sin(ph) * Math.exp(-t / 0.03) + 0.35 * Math.sin(ph2) * Math.exp(-t / 0.022) + 0.8 * w * Math.exp(-t / 0.016);
    }
  }
  if (kind === 'cajonSlap') biquad(out, sr, 'bp', 2400, 0.8);
  if (kind === 'cajonTip') biquad(out, sr, 'bp', 3000, 1.0);
  if (kind === 'shaker') biquad(out, sr, 'hp', 5200, 0.8);
  if (kind === 'frameLo') biquad(out, sr, 'lp', 2200, 0.7);
  if (kind === 'frameHi') biquad(out, sr, 'bp', 1800, 0.6);
  attack(out, sr, 0.3);                   // a hit starts hard, but from zero
  return release(level(out, sr, kind === 'shaker' ? 0.2 : 0.22, 0.1), sr, 0.012);
}

// ---------------------------------------------------------------------------------------------
// Aluminium and steel. kind: 'gate' (the carabiner gate opening on the rope: one dry click),
// 'snap' (the gate closing: brighter, rings a little longer), 'draw' (quickdraws knocking on the
// harness: two or three soft hits), 'chain' (the anchor: heavier links). Partials at 2.1, 3.4 and
// 5.8 kHz with T60 60-90 ms; the engine repitches the buffer so the strongest sits on the chord's fifth.
export const METAL_F0 = 2100;
export function metal(sr, kind, seed = 9) {
  const rnd = mulberry32(seed);
  const secs = kind === 'chain' ? 0.5 : kind === 'draw' ? 0.3 : 0.2, n = Math.floor(sr * secs), out = new Float32Array(n);
  const hit = (t0, gain, t60, base, tilt) => {
    const i0 = Math.floor(t0 * sr);
    for (const [fr, g] of [[base, 1], [base * 1.62, 0.6 * tilt], [base * 2.76, 0.4 * tilt * tilt]]) {
      const f = fr * (1 + (rnd() - 0.5) * 0.02); if (f > sr * 0.45) continue;
      const w = 2 * Math.PI * f / sr, k = Math.pow(10, -3 / (t60 * (0.8 + 0.4 * rnd()) * sr));
      let a = gain * g, s0 = 0, s1 = Math.sin(w); const c2 = 2 * Math.cos(w);
      for (let i = i0; i < n; i++) { out[i] += a * s0; const s2 = c2 * s1 - s0; s0 = s1; s1 = s2; a *= k; }
    }
    const m = Math.floor(sr * 0.0015);    // the contact itself: 1.5 ms of noise
    for (let i = 0; i < m && i0 + i < n; i++) out[i0 + i] += gain * 0.8 * (rnd() * 2 - 1) * (1 - i / m);
  };
  if (kind === 'gate') hit(0, 1, 0.06, METAL_F0, 0.8);
  else if (kind === 'snap') { hit(0, 1, 0.09, METAL_F0 * 1.06, 1.25); hit(0.004 + rnd() * 0.002, 0.35, 0.05, METAL_F0 * 1.5, 1); }
  else if (kind === 'draw') { const k = 2 + Math.floor(rnd() * 2); let t = 0; for (let i = 0; i < k; i++) { hit(t, 0.9 - 0.25 * i, 0.07, METAL_F0 * (0.9 + 0.25 * rnd()), 0.9); t += 0.018 + rnd() * 0.05; } }
  else { let t = 0; for (let i = 0; i < 4; i++) { hit(t, 1 - 0.18 * i, 0.09, 1400 * (0.9 + 0.3 * rnd()), 1.1); t += 0.03 + rnd() * 0.07; } }
  biquad(out, sr, 'hp', 900, 0.7);
  attack(out, sr, 0.2);
  return release(level(out, sr, 0.2, 0.08), sr, 0.02);
}

// ---------------------------------------------------------------------------------------------
// Bird calls: FM syllables whose centre frequencies are taken from `tones` (Hz, the venue's scale
// between 2.3 and 5 kHz), so the crag sings in the key of its score. kind: 'tit' (2-4 clear notes),
// 'trill' (a fast descending rattle), 'warble' (a longer phrase), 'cuckoo' (two flute notes, tones[0]
// then tones[1]: D5 B4 at Val Lumera), 'swift' (a thin screaming trill), 'gull' (a nasal cry, 1-3 times).
export function chirp(sr, kind, tones, seed = 21) {
  const rnd = mulberry32(seed), pick = () => tones[Math.floor(rnd() * tones.length)];
  const syl = [];   // [t0, dur, f0, f1, vibHz, vibDepth, gain, harmonics]
  let t = 0.01;
  if (kind === 'cuckoo') {
    syl.push([t, 0.19, tones[0], tones[0] * 0.992, 0, 0, 1, 0.3]); t += 0.32;
    syl.push([t, 0.34, tones[1], tones[1] * 0.985, 0, 0, 0.9, 0.3]); t += 0.36;
  } else if (kind === 'gull') {
    const k = 1 + Math.floor(rnd() * 3), f = pick();
    for (let i = 0; i < k; i++) { const d = 0.28 + rnd() * 0.22; syl.push([t, d, f * (0.82 + 0.08 * rnd()), f * (1.25 - 0.06 * i), 0, 0, 1 - 0.15 * i, 0.9]); t += d + 0.06 + rnd() * 0.08; }
  } else if (kind === 'swift') {
    const f = pick(), d = 0.45 + rnd() * 0.4;
    syl.push([t, d, f * 1.08, f * 0.9, 38 + rnd() * 10, 0.035, 1, 0.15]); t += d;
  } else if (kind === 'trill') {
    const f = pick(), k = 7 + Math.floor(rnd() * 7), gap = 0.05 + rnd() * 0.02;
    for (let i = 0; i < k; i++) { syl.push([t, gap * 0.62, f * (1.06 - 0.012 * i), f * (0.94 - 0.012 * i), 0, 0, 0.6 + 0.4 * Math.sin(Math.PI * (i + 1) / (k + 1)), 0.1]); t += gap; }
  } else {
    const k = kind === 'warble' ? 5 + Math.floor(rnd() * 4) : 2 + Math.floor(rnd() * 3);
    for (let i = 0; i < k; i++) {
      const f = pick(), d = 0.045 + rnd() * (kind === 'warble' ? 0.11 : 0.06), up = rnd() < 0.5 ? 1 : -1;
      syl.push([t, d, f * (1 - 0.05 * up), f * (1 + 0.05 * up), rnd() < 0.4 ? 28 + rnd() * 24 : 0, 0.02, 0.65 + 0.35 * rnd(), 0.12]);
      t += d + 0.035 + rnd() * 0.07;
    }
  }
  const n = Math.floor(sr * (t + 0.03)), out = new Float32Array(n);
  for (const [t0, dur, f0, f1, vHz, vD, gain, harm] of syl) {
    const i0 = Math.floor(t0 * sr), m = Math.floor(dur * sr);
    let ph = 0;
    for (let i = 0; i < m && i0 + i < n; i++) {
      const u = i / m, f = f0 * Math.pow(f1 / f0, u) * (1 + vD * Math.sin(2 * Math.PI * vHz * i / sr));
      ph += 2 * Math.PI * f / sr;
      const e = Math.pow(Math.sin(Math.PI * Math.min(1, u * (kind === 'cuckoo' ? 1 : 1.15))), kind === 'cuckoo' || kind === 'gull' ? 0.6 : 1);
      let s = Math.sin(ph);
      if (harm > 0.01) s += harm * (2 * f < sr * 0.45 ? 0.5 * Math.sin(2 * ph) : 0) + harm * (3 * f < sr * 0.45 ? 0.3 * Math.sin(3 * ph) : 0);
      out[i0 + i] += gain * e * s;
    }
  }
  if (kind === 'gull') biquad(out, sr, 'peak', 2200, 1.5, 6);
  return release(level(out, sr, 0.12, n / sr, 0.6), sr, 0.02);
}

// Cicadas: 4.5-7 kHz noise gated at 150 Hz under a slow swell; the ends are cross-faded so the
// buffer loops. Two copies at rates 1 and 0.93 never line up.
export function cicada(sr, secs = 6, seed = 31) {
  const rnd = mulberry32(seed), n = Math.floor(sr * secs), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = rnd() * 2 - 1;
  biquad(x, sr, 'hp', 4500, 0.9); biquad(x, sr, 'lp', Math.min(7000, sr * 0.45), 0.9);
  const k1 = 2 + Math.floor(rnd() * 2), k2 = 5 + Math.floor(rnd() * 3), p1 = rnd() * 6.28, p2 = rnd() * 6.28;   // whole cycles: the swell loops too
  for (let i = 0; i < n; i++) {
    const t = i / sr, gate = 0.5 + 0.5 * Math.sin(2 * Math.PI * 150 * t);
    const swell = 0.55 + 0.3 * Math.sin(2 * Math.PI * k1 * t / secs + p1) + 0.15 * Math.sin(2 * Math.PI * k2 * t / secs + p2);
    x[i] *= gate * gate * swell;
  }
  const f = Math.floor(sr * 0.08);        // loop seam: the head fades in over the tail fading out
  for (let i = 0; i < f; i++) { const u = i / f; x[i] = x[i] * u + x[n - f + i] * (1 - u); }
  const out = x.subarray(0, n - f).slice();
  return level(out, sr, 0.1, out.length / sr, 0.8);
}

// ---------------------------------------------------------------------------------------------
// The bank as data. `spec` (src/audio/scores.js BANK) maps an instrument id to
//   { type: 'pluck', sr, lo, hi, step, rr, body, bright: [per rr], pick: [per rr], t60: [atLo, atHi], secs: [atLo, atHi] | s, hf?, noise? }
//   { type: 'kalimba' | 'marimba', sr, lo, hi, step, rr, t60: [atLo, atHi], secs }
//   { type: 'drum' | 'metal', hits: [kind], rr }                      (rendered at the context rate)
//   { type: 'chirp', calls: [[kind, toneIndexes?]], tones: [Hz] }     (context rate)
//   { type: 'cicada', sr, secs }
// bankJobs() expands it into independent jobs { key, inst, note, rr, sr, f?, t60? }, where key is
// `${inst}/${note}/${rr}`: the page renders one job per task, the node check renders them all.
// `sr` is the context rate, used by the instruments that do not carry their own (noise and metal
// need the full band; strings and bars are fine at 24 kHz, which halves the memory).
const lerp = (a, b, u) => a + (b - a) * u;
export function bankJobs(spec, sr, seed = 1, only = null, rrMax = 9) {
  const jobs = [];
  for (const inst of Object.keys(spec)) {
    if (only && !only.includes(inst)) continue;
    const s = spec[inst], rate = s.sr || sr, rr = Math.min(s.rr || 1, rrMax);   // rrMax 1 = the low tier's bank (half the memory)
    const push = (note, r, extra) => { const key = `${inst}/${note}/${r}`; jobs.push({ key, inst, note, rr: r, sr: rate, type: s.type, seed: (hashStr(key) ^ Math.imul(seed, 0x9E3779B1)) >>> 0, ...extra }); };
    if (s.type === 'pluck' || s.type === 'kalimba' || s.type === 'marimba') {
      for (let m = s.lo; m <= s.hi; m += s.step) for (let r = 0; r < rr; r++) {
        const u = s.hi > s.lo ? (m - s.lo) / (s.hi - s.lo) : 0;
        push(m, r, { f: mtof(m), t60: lerp(s.t60[0], s.t60[1], u), secs: Array.isArray(s.secs) ? lerp(s.secs[0], s.secs[1], u) : s.secs,
          body: s.body, bright: s.bright ? s.bright[r % s.bright.length] : undefined, pick: s.pick ? s.pick[r % s.pick.length] : undefined,
          hf: s.hf, noise: s.noise, rms: s.rms });
      }
    } else if (s.type === 'drum' || s.type === 'metal') {
      for (const h of s.hits) for (let r = 0; r < rr; r++) push(h, r, {});
    } else if (s.type === 'chirp') {
      s.calls.forEach(([kind, idx], i) => push(`${kind}${i}`, 0, { kind, tones: idx ? idx.map((k) => s.tones[k]) : s.tones }));
    } else if (s.type === 'cicada') push('loop', 0, { secs: s.secs });
  }
  return jobs;
}
export function renderJob(j) {
  switch (j.type) {
    case 'pluck': return pluck(j);
    case 'kalimba': return kalimba(j);
    case 'marimba': return marimba(j);
    case 'drum': return drum(j.sr, j.note, j.seed);
    case 'metal': return metal(j.sr, j.note, j.seed);
    case 'chirp': return chirp(j.sr, j.kind, j.tones, j.seed);
    case 'cicada': return cicada(j.sr, j.secs, j.seed);
    default: throw new Error('unknown bank job ' + j.type);
  }
}
// Everything at once: { key: { data: Float32Array, sr, job } }.
export function renderBank(spec, sr, seed = 1, only = null, rrMax = 9) {
  const out = {};
  for (const j of bankJobs(spec, sr, seed, only, rrMax)) out[j.key] = { data: renderJob(j), sr: j.sr, job: j };
  return out;
}

// ---------------------------------------------------------------------------------------------
// Analysers.
// Pitch (Hz) by autocorrelation around the expected lag, over several periods so a 13-sample period
// still resolves to a fraction of a cent; parabolic interpolation of the peak.
export function pitchOf(x, sr, fGuess, from = 0.06) {
  const lag0 = sr / fGuess, k = Math.max(1, Math.round(220 / lag0)), L0 = lag0 * k;
  const lo = Math.floor(L0 * 0.97), hi = Math.ceil(L0 * 1.03), off = Math.floor(sr * from);
  const N = Math.min(x.length - off - hi - 2, Math.floor(sr * 0.35));
  if (N < 32) return NaN;
  const r = [];
  let best = -Infinity, bl = lo;
  for (let L = lo - 1; L <= hi + 1; L++) {
    let s = 0, e = 0;
    for (let i = 0; i < N; i++) { s += x[off + i] * x[off + i + L]; e += x[off + i + L] * x[off + i + L]; }
    const v = s / Math.sqrt(e + 1e-20);                 // normalised: the decay does not pull the peak to short lags
    r.push(v);
    if (L >= lo && L <= hi && v > best) { best = v; bl = L; }
  }
  const i = bl - (lo - 1), a = r[i - 1], b = r[i], c = r[i + 1], den = a - 2 * b + c;
  const sh = den ? 0.5 * (a - c) / den : 0;
  return sr * k / (bl + sh);
}
export const cents = (f, f0) => 1200 * Math.log2(f / f0);
// T60 (s) of the partial at `f`: band-pass around it, RMS envelope, least-squares slope between
// -4 and -26 dB below the envelope peak. Without `f` it measures the broadband envelope.
export function t60Of(x, sr, f) {
  const y = Float32Array.from(x);
  if (f) { biquad(y, sr, 'bp', f, 6); biquad(y, sr, 'bp', f, 6); }
  const fr = Math.max(Math.floor(sr * 0.02), f ? Math.ceil(4 * sr / f) : 0), env = [];
  for (let i = 0; i + fr <= y.length; i += fr >> 1) { let s = 0; for (let j = 0; j < fr; j++) s += y[i + j] * y[i + j]; env.push(10 * Math.log10(s / fr + 1e-14)); }
  let pk = -Infinity, ip = 0;
  env.forEach((v, i) => { if (v > pk) { pk = v; ip = i; } });
  let sx = 0, sy = 0, sxx = 0, sxy = 0, m = 0;
  for (let i = ip; i < env.length; i++) {
    const v = env[i] - pk; if (v > -4) continue; if (v < -26) break;
    const t = i * (fr >> 1) / sr; sx += t; sy += v; sxx += t * t; sxy += t * v; m++;
  }
  if (m < 3) return NaN;
  const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx);   // dB per second
  return slope < 0 ? -60 / slope : NaN;
}
// FNV-1a over the samples quantised to 16 bits: stable across runs, blind to last-bit float noise.
export function checksum(x) {
  let h = 0x811c9dc5;
  for (let i = 0; i < x.length; i++) { const q = Math.round(x[i] * 32767) & 0xffff; h ^= q & 0xff; h = Math.imul(h, 0x01000193); h ^= q >>> 8; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

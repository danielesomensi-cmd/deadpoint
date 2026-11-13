// Simulated players, shared by the balance simulators. Copied from test/sim.mjs (importing that file
// would run its report): keep the two in step when a profile changes there.
//   sigma / bias: timing error of a tap (s, normal) and its constant offset
//   think: [mean, sd] s on a hold before the next launch
//   rest: when to mash the rest button and how fast (taps/s); smart = rests when the moves left need it
//   bub: chance of going for a bubble (chalk, allez) at all, and the reaction time to reach it [mean, sd] s
export const PROFILES = {
  novice:     { sigma: 0.085, bias: 0.015, think: [0.8, 0.3],  rest: { below: 35, until: 75, tps: 5 }, bub: { p: 0.5, react: [1.0, 0.3] } },
  casual:     { sigma: 0.062, bias: 0.008, think: [0.6, 0.2],  rest: { below: 45, until: 85, tps: 6 }, bub: { p: 0.7, react: [0.8, 0.25] } },
  good:       { sigma: 0.045, bias: 0.0,   think: [0.45, 0.15], rest: { smart: true, tps: 7 }, bub: { p: 0.85, react: [0.65, 0.2] } },
  goodNoRest: { sigma: 0.045, bias: 0.0,   think: [0.45, 0.15], rest: null, bub: { p: 0.85, react: [0.65, 0.2] } },
  pro:        { sigma: 0.018, bias: 0.0,   think: [0.3, 0.08],  rest: { smart: true, tps: 9 }, bub: { p: 0.95, react: [0.45, 0.12] } },
  expert:     { sigma: 0.030, bias: 0.0,   think: [0.35, 0.1],  rest: { smart: true, tps: 8 }, bub: { p: 0.92, react: [0.55, 0.15] } },
};

// standard normal samples from a uniform rnd (Marsaglia polar, as in test/sim.mjs)
export function gaussFactory(rnd) {
  let spare = null;
  return () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u, v, s;
    do { u = rnd() * 2 - 1; v = rnd() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt((-2 * Math.log(s)) / s);
    spare = v * m;
    return u * m;
  };
}

// DEADPOINT: Open Air — crag: the two crags as data. ONE engine (face.js, env.js, shaders.js),
// everything that makes Val Lumera and Punta Sirena different is in this table.
// Colours are sRGB hex (converted to linear when written into the uniforms); lengths in metres,
// angles in degrees. World frame: the wall faces +z, x runs along it, the camera sits right-rear
// (+x, +z), the open side (arete, landscape) is -x, the sun is front-left.

export const CRAG_LOOK = {
  // ---------------------------------------------------------------------------------------
  // Val Lumera: pale limestone above a valley, early golden light. Level beds, blue-grey water
  // streaks, ochre patina; green terraces, cypress spikes, a river; fresh blue sky.
  lumera: {
    id: 'lumera',
    sun: { dir: [-0.75, 0.66], el: 21, color: '#ffcf9a', rock: 1.5, actor: 2.5, disc: '#fff1d0' },
    ambient: { sky: '#8fa9e6', skyK: 0.52, bounce: '#d9a273', bounceK: 0.42, hemi: 0.85, rim: ['#a9c2ff', 0.5] },
    sky: { zenith: '#2f66c4', mid: '#7fb0ec', hazeWarm: '#ffe3bd', hazeCool: '#c3d9f2', cloudLit: '#fff6e8', cloudShade: '#8f9fc4',
      cloud: [0.56, 0.14, 0.0035, 0.9], cirrus: [0.62, 0.22, 0.002, 0.45], sunSize: [0.99985, 0.99972, 90, 7], sunGlow: [22, 0.5, 0.2] },
    fog: [0.00042, 0.004, -120, 0.94],
    rock: {
      base: '#a89f90', bed: '#beb4a0', streak: '#6f7d92', patina: '#c08a4c', dark: '#3b3a40', polish: '#b6ab98',
      scale: [0.55, 0.55, 3.3], bed_: [0.72, 0.9, 0.55, 0.05], streakP: [0.19, 0.017, 0.83, 0.05],
      thr: [0.60, 0.66, 0.74, 0.035], mix: [0.75, 0.6, 0.7, 0.62], detail: [0.85, 0.5, 0.42, 0.16], light: [1, 1, 0.3],
    },
    chalk: { color: '#f4f2ec', gain: 2.4, glow: 1.3, rubber: '#17171a' },
    face: { cliffH: 30, headroom: 9, zBack: -7, width: 8.5, topLean: -6, arete: { gap: 0.5, rho: 0.4, splay: 12 }, corner: { r: 2.8, splay: 14 } },
    relief: {
      bulge: [0.42, 5.5, 6.5], beds: [0.13, 1.45, 0.5], ribs: [0.2, 0.42, 0.075], fine: [0.035, 1.9],
      tufas: null, roofs: { n: 3, depth: [0.35, 0.8] },
      corridor: { beds: 0.011, ribs: 0.007, tufa: 0, roof: 0.012, fine: 0.004 },
    },
    view: { exposure: 1.0, bloom: { strength: 0.42, radius: 0.5, threshold: 1.25 }, far: 9000, fov: { portrait: 60, landscape: 50 } },
    grade: { warm: [1.06, 1.0, 0.92], cool: [0.93, 0.98, 1.1], split: 0.16, contrast: 0.08, sat: 1.06, vignette: 0.28 },
  },
  // ---------------------------------------------------------------------------------------
  // Punta Sirena: orange and grey tufa above the sea, low warm sun, long shadows. Vertical
  // drapery instead of beds; teal sea, peach horizon.
  sirena: {
    id: 'sirena',
    sun: { dir: [-0.8, 0.6], el: 10.5, color: '#ffb877', rock: 1.75, actor: 2.6, disc: '#ffe2b0' },
    ambient: { sky: '#8a9bd8', skyK: 0.5, bounce: '#e39a62', bounceK: 0.5, hemi: 0.8, rim: ['#9fb6ff', 0.5] },
    sky: { zenith: '#3558a8', mid: '#8fa9dc', hazeWarm: '#ffd0a0', hazeCool: '#c9c6e0', cloudLit: '#ffe6cc', cloudShade: '#8e88b4',
      cloud: [0.54, 0.15, 0.003, 0.9], cirrus: [0.56, 0.24, 0.002, 0.55], sunSize: [0.99982, 0.99965, 70, 6], sunGlow: [26, 0.7, 0.3] },
    fog: [0.00036, 0.006, -10, 0.94],
    rock: {
      base: '#b9794a', bed: '#c98f5c', streak: '#7f7f8c', patina: '#d9a066', dark: '#3a3438', polish: '#bd8a62',
      scale: [1.5, 0.36, 3.1], bed_: [0.33, 1.6, 0.25, 0.03], streakP: [0.42, 0.012, 1.3, 0.035],
      thr: [0.52, 0.62, 0.7, 0.03], mix: [0.85, 0.55, 0.75, 0.5], detail: [0.9, 0.5, 0.4, 0.16], light: [1, 1, 0.3],
    },
    chalk: { color: '#f6f1e8', gain: 2.3, glow: 1.3, rubber: '#17171a' },
    face: { cliffH: 30, headroom: 8, zBack: -7, width: 9, topLean: 2, arete: { gap: 0.5, rho: 0.42, splay: 12 }, corner: { r: 3, splay: 14 } },
    relief: {
      bulge: [0.4, 6, 8], beds: [0.03, 2.6, 0.8], ribs: [0.16, 1.5, 0.05], fine: [0.03, 2.2],
      tufas: { n: 34, len: [2.5, 10], width: [0.08, 0.2], amp: [0.16, 0.5] }, roofs: { n: 4, depth: [0.4, 1.0] },
      corridor: { beds: 0.003, ribs: 0.008, tufa: 0.013, roof: 0.012, fine: 0.004 },
    },
    view: { exposure: 1.0, bloom: { strength: 0.5, radius: 0.55, threshold: 1.25 }, far: 9000, fov: { portrait: 60, landscape: 50 } },
    grade: { warm: [1.08, 1.0, 0.9], cool: [0.92, 0.97, 1.12], split: 0.2, contrast: 0.1, sat: 1.05, vignette: 0.3 },
  },
};

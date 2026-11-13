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
    sun: { dir: [-0.75, 0.66], el: 21, color: '#ffdcb4', rock: 1.25, actor: 2.5, disc: '#fff1d0' },
    ambient: { sky: '#8fa9e6', skyK: 0.52, bounce: '#d9a273', bounceK: 0.42, hemi: 0.85, rim: ['#a9c2ff', 0.5] },
    sky: { zenith: '#2f66c4', mid: '#7fb0ec', hazeWarm: '#ffe3bd', hazeCool: '#c3d9f2', cloudLit: '#fff6e8', cloudShade: '#8f9fc4',
      cloud: [0.5, 0.12, 0.0035, 0.9], cirrus: [0.66, 0.22, 0.002, 0.32], sunSize: [0.99985, 0.99972, 90, 7], sunGlow: [22, 0.5, 0.2] },
    fog: [0.00042, 0.004, -120, 0.94],
    rock: {
      base: '#b1aea6', bed: '#c3beb2', streak: '#73829a', patina: '#bf8a4a', dark: '#38383f', polish: '#a49e92',
      scale: [0.55, 0.55, 3.3], bed_: [0.72, 0.9, 0.55, 0.05], streakP: [0.19, 0.017, 0.83, 0.05],
      thr: [0.56, 0.64, 0.74, 0.035], mix: [0.62, 0.62, 0.7, 0.55], detail: [0.7, 0.4, 0.26, 0.12], light: [1, 1, 0.3],
    },
    chalk: { color: '#f4f2ec', gain: 1.95, glow: 1.2, rubber: '#17171a', shadow: '#2a3048', rust: '#7a4a2c', steel: '#b9bec6' },
    face: { bare: [22, 8], cliffH: 30, headroom: 9, zBack: -7, width: 8.5, topLean: -6, arete: { gap: 0.5, rho: 0.4, splay: 12 }, corner: { r: 2.8, splay: 14 } },
    relief: {
      bulge: [0.42, 5.5, 6.5], beds: [0.13, 1.45, 0.5], ribs: [0.2, 0.42, 0.075], fine: [0.035, 1.9],
      tufas: null, roofs: { n: 3, depth: [0.35, 0.8] },
      corridor: { beds: 0.011, ribs: 0.007, tufa: 0, roof: 0.012, fine: 0.004 },
    },
    // the world around (crag/env.js). line: the cliff in plan, far right -> behind the prow -> receding back-left,
    // rows [x, z, top y, foot y, ledge width]; river: the valley axis; trees: scatter rules (azimuth from -z toward -x)
    env: {
      line: [[2500, -900, 20, 10, 30], [1900, -620, 90, 16, 30], [1100, -330, 100, 15, 30], [480, -120, 72, 8, 22], [190, -34, 52, 3, 16], [70, -10, 42, 0.5, 13], [22, -6.4, 38, 0, 12],
        [-3, -6.2, 37, 0, 12], [-9, -14, 38, 0, 11], [-22, -42, 42, -2, 10], [-62, -100, 50, -8, 9], [-170, -230, 72, -22, 8], [-400, -500, 110, -40, 10],
        [-800, -860, 140, -60, 12], [-1250, -1130, 125, -70, 12], [-1700, -1330, 70, -78, 14], [-2150, -1450, -60, -82, 20]],
      slope: 0.85, plateau: [0.07, 26, 240], rough: [9, 130],
      cliff: { bulge: 0.9, rib: [1.1, 13], bed: [0.5, 7], batter: 0.07, rim: 0.14, butt: 0.2 },
      river: { pts: [[-60, 2400], [-70, 1300], [-95, 620], [-115, 240], [-150, 0], [-330, -260], [-640, -520], [-1100, -800], [-2000, -1200], [-3100, -1470]],
        floor: -115, width: 13, plain: 5, rise: 0.46, hills: [150, 110, 420] },
      sea: null, stacks: [],
      ridges: { r: [3300, 4200, 5200, 6400, 7900], h: [620, 900, 1250, 1650, 2100], f: [2.6, 3.4, 4.3, 5.2, 6.4], lift: 0.012, base: -60, gaps: [[218, 34, 0.22], [92, 26, 0.4]] },
      pal: { plateau: '#8f9a4e', plateauB: '#b3a65c', field: '#9fb252', fieldB: '#d3c070', slope: '#7f9448', forest: '#4a7440', terrace: '#b9b276', high: '#8c9684',
        bank: '#d8cfae', scree: '#b9b3a2', earth: '#b79e78', meadow: '#93a352', boulder: '#a39a8a', grassA: '#9fae4c', grassB: '#d0bf62',
        capTint: '#b0b678', footTint: '#d8d4c8', ridgeNear: '#56784f', ridgeFar: '#6e88a8' },
      terrace: { step: 5.5, warp: 9, wall: 0.2, color: '#d9d0b4' },
      water: { deep: '#7fb0c8', shallow: '#6fb6b0', foam: '#ffffff', ripple: 0.05, path: 0.9965, sparkle: 0.6, glitter: 2.2 },
      trees: [
        { type: 'cypress', n: 560, zone: 'open', r: [22, 620], az: [0, 360], up: [6, 120], h: [6, 12], w: [0.75, 1.1], clump: 0.05, thr: 0.5, col: ['#2f5a36', '#3d6b3a'] },
        { type: 'canopy', n: 1300, zone: 'open', r: [42, 700], az: [0, 360], up: [3, 150], h: [2.8, 5], w: [1.0, 1.5], clump: 0.013, thr: 0.54, forest: true, col: ['#4f7446', '#7c965a'] },
        { type: 'bush', n: 320, zone: 'any', r: [10, 260], az: [0, 360], up: null, h: [0.45, 1.2], w: [1.2, 1.9], clump: 0.05, thr: 0.4, col: ['#5f7f3e', '#8a9a4a'] },
      ],
      grass: 0.38,
      birds: { color: '#2a2d3a', centre: [-9, 13, 3], radius: [5, 24], height: [-7, 12], speed: [9, 15], span: [0.42, 0.5], len: 0.34, sweep: 0.75, flap: [17, 24] },
      shaft: ['#ffd9a0', 0.045], wind: [0.8, 0.6, 1, 1.25],
    },
    vista: { yaw: 34, dist: 30, h: 0.55, dy: 3, thirds: 6.5, drift: 4 },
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
      cloud: [0.52, 0.13, 0.003, 0.85], cirrus: [0.62, 0.24, 0.002, 0.4], sunSize: [0.99982, 0.99965, 70, 6], sunGlow: [26, 0.7, 0.3] },
    fog: [0.00036, 0.006, -10, 0.94],
    rock: {
      base: '#b9794a', bed: '#c98f5c', streak: '#7f7f8c', patina: '#d9a066', dark: '#3a3438', polish: '#b27f58',
      scale: [1.5, 0.36, 3.1], bed_: [0.33, 1.6, 0.25, 0.03], streakP: [0.42, 0.012, 1.3, 0.035],
      thr: [0.52, 0.62, 0.7, 0.03], mix: [0.85, 0.55, 0.75, 0.5], detail: [0.8, 0.45, 0.3, 0.14], light: [1, 1, 0.3],
    },
    chalk: { color: '#f6f1e8', gain: 1.95, glow: 1.2, rubber: '#17171a', shadow: '#33233a', rust: '#6a3a22', steel: '#b9bec6' },
    face: { bare: [24, 24], cliffH: 30, headroom: 8, zBack: -7, width: 9, topLean: 2, arete: { gap: 0.5, rho: 0.42, splay: 12 }, corner: { r: 3, splay: 14 } },
    relief: {
      bulge: [0.4, 6, 8], beds: [0.03, 2.6, 0.8], ribs: [0.16, 1.5, 0.05], fine: [0.03, 2.2],
      tufas: { n: 34, len: [2.5, 10], width: [0.08, 0.2], amp: [0.16, 0.5] }, roofs: { n: 4, depth: [0.4, 1.0] },
      corridor: { beds: 0.003, ribs: 0.008, tufa: 0.013, roof: 0.012, fine: 0.004 },
    },
    env: {
      line: [[2500, -700, -40, -46, 0], [1900, -480, 60, -46, 0], [1100, -260, 70, -46, 0], [480, -100, 58, -46, 0], [190, -30, 48, -34, 3], [70, -10, 42, -6, 10], [24, -6.4, 38, 0, 11],
        [-3, -6.2, 37, 0, 11], [-9, -14, 38, 0, 9], [-22, -42, 42, -8, 5], [-62, -100, 50, -46, 0], [-170, -230, 62, -46, 0], [-400, -500, 80, -46, 0],
        [-800, -860, 105, -46, 0], [-1150, -1250, 62, -46, 0], [-1250, -1700, 30, -46, 0], [-900, -2600, 30, -46, 0]],
      slope: 1.7, plateau: [0.05, 16, 200], rough: [3, 60],
      cliff: { bulge: 1.0, rib: [1.5, 9], bed: [0.15, 9], batter: 0.05, rim: 0.12, butt: 0.16 },
      river: null,
      sea: { y: -24, map: 1280, foam: 0.64 },
      // sea stacks and islands: [x, z, radius, top y, foot y]
      stacks: [[-112, -86, 8, 13, -40], [-138, -62, 4.5, -15, -40], [-64, 38, 5, -17, -40], [-760, -560, 120, 46, -44], [-1750, -900, 280, 120, -44], [-1500, 1150, 210, 60, -44], [-520, 900, 70, 12, -44]],
      ridges: { r: [2600, 4200, 6400], h: [160, 260, 380], f: [2.2, 3.1, 4.2], lift: 0.01, base: -70, gaps: [[143, 190, 0]] },
      pal: { plateau: '#8d8a4a', plateauB: '#b0965a', shelf: '#b98a62', shelfB: '#a8a09a', maquis: '#5d7440', wet: '#5b4c48', earth: '#c29a6c', meadow: '#a08e5c',
        boulder: '#b08a68', grassA: '#a9a258', grassB: '#d6b86a', capTint: '#a6a468', footTint: '#6c5a56', ridgeNear: '#7a7a8c', ridgeFar: '#9a9cc0' },
      terrace: { step: 3.4, warp: 5, wall: 0.16, color: '#d9d0b4' },
      water: { deep: '#0b4a66', shallow: '#2fa39a', foam: '#fff6ea', ripple: 0.075, path: 0.9965, sparkle: 0.62, glitter: 1.7 },
      trees: [
        { type: 'canopy', n: 150, zone: 'top', r: [30, 900], az: [0, 360], up: null, h: [4, 8], w: [1.3, 2.0], clump: 0.01, thr: 0.5, col: ['#3f6a3e', '#5a7c44'] },
        { type: 'bush', n: 460, zone: 'any', r: [9, 500], az: [0, 360], up: [5, 400], h: [0.4, 1.1], w: [1.2, 2.0], clump: 0.04, thr: 0.42, col: ['#56703a', '#7f8a48'] },
      ],
      grass: 0.5,
      birds: { color: '#f2efe8', centre: [-26, 8, 2], radius: [14, 48], height: [-12, 12], speed: [6, 9], span: [1.1, 1.4], len: 0.17, sweep: 0.5, flap: [5.5, 7.5] },
      shaft: ['#ffc98a', 0.05], wind: [0.9, 0.4, 1.2, 1.5],
    },
    vista: { yaw: 40, dist: 30, h: 0.5, dy: 2, thirds: 7, drift: 4 },
    view: { exposure: 1.0, bloom: { strength: 0.5, radius: 0.55, threshold: 1.25 }, far: 9000, fov: { portrait: 60, landscape: 50 } },
    grade: { warm: [1.08, 1.0, 0.9], cool: [0.92, 0.97, 1.12], split: 0.2, contrast: 0.1, sat: 1.05, vignette: 0.3 },
  },
};

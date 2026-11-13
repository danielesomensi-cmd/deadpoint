// DEADPOINT: Open Air — ids, tables and defaults shared by rules, UI, renderers and tests.
// Pure data (no DOM, no three). The contract is docs/OUTDOOR_TECH.md §2: change both together.

export const SAVE_V = 1;
export const STYLES = ['none', 'worked', 'redpoint', 'onsight']; // ascending value

export const CRAGS = [
  { id: 'lumera', name: 'Val Lumera', rock: 'limestone', routes: ['prima-luce', 'fico-secco', 'miele', 'dorico'] },
  { id: 'sirena', name: 'Punta Sirena', rock: 'tufa', routes: ['risacca', 'canne-d-organo', 'tramontana'] },
];

// grade = index into logic.js GRADES (1 = 5, 3 = 6a+, 4 = 6b+, 5 = 6c+, 6 = 7a, 7 = 7a+, 9 = 7b+).
// length in metres (wall-local y of the anchor), angle in degrees (overhang positive),
// timed = hand moves the player times (links are climbed automatically on top of these).
export const ROUTE_TABLE = [
  { id: 'prima-luce',     crag: 'lumera', name: 'Prima Luce',     grade: 1, length: 12, angle: 2,  bolts: 4,  timed: 12, kneebars: 0 },
  { id: 'fico-secco',     crag: 'lumera', name: 'Fico Secco',     grade: 3, length: 16, angle: 6,  bolts: 6,  timed: 16, kneebars: 0 },
  { id: 'miele',          crag: 'lumera', name: 'Miele',          grade: 4, length: 20, angle: 10, bolts: 7,  timed: 20, kneebars: 0 },
  { id: 'dorico',         crag: 'lumera', name: 'Dorico',         grade: 6, length: 24, angle: 14, bolts: 9,  timed: 24, kneebars: 0 },
  { id: 'risacca',        crag: 'sirena', name: 'Risacca',        grade: 5, length: 18, angle: 22, bolts: 6,  timed: 18, kneebars: 1 },
  { id: 'canne-d-organo', crag: 'sirena', name: "Canne d'Organo", grade: 7, length: 24, angle: 28, bolts: 8,  timed: 24, kneebars: 2 },
  { id: 'tramontana',     crag: 'sirena', name: 'Tramontana',     grade: 9, length: 31, angle: 34, bolts: 10, timed: 28, kneebars: 1 },
];
export const routeRow = (id) => ROUTE_TABLE.find((r) => r.id === id) || null;
export const ropeNeed = (length) => 2 * length + 4; // metres of rope a route needs (up, down, knots)

export const GEAR_SLOTS = {
  shoes: ['allround', 'flats', 'talons'],
  rope: ['workhorse', 'feather'],
  chalk: ['block', 'liquid', 'fine'],
  extra: [null, 'stickclip', 'kneepad', 'brush'],
};
export const DRAWS_MIN = 4, DRAWS_MAX = 14;
export const DEFAULT_LOADOUT = { shoes: 'allround', rope: 'workhorse', draws: 8, chalk: 'block', extra: null };

// What RouteAttempt reads; gear.js computes it. NEUTRAL = default rack, enough draws, no fitness.
export const NEUTRAL_MODS = {
  drainK: 1,            // x hang/flight/clip drain (shoes at this angle x endurance x warm-up)
  dragPerM: 1 / 300,    // drain x (1 + dragPerM x metres of rope out)
  costK: 1,             // x move cost (power)
  drawCost: 0.005,      // move cost x (1 + drawCost x draws still on the harness)
  clipT: 0.10,          // s added to every clip (rope weight)
  stretch: 0.06,        // rope stretch (fraction of rope out) added to a fall
  catchK: 1,            // x max-energy loss of a held fall
  maxFalls: 4,          // held falls per go; one more = lowered
  feetWin: 1,           // x feet-cut window
  ledgeK: 1,            // x ledge/kneebar shake gain
  chalkWin: 1.15, chalkCatchesAdd: 0, // chalk bubble: window multiplier, catches added to gradeParams().chalkCatches
  preclip: false, kneebar: false, brush: false,
  draws: 14, ropeLen: 60,
  betaWin: {},          // { [secIdx]: window multiplier } from beta pips
  warm: false, power: 0, endurance: 0, weightKg: 0,
  warnings: [],         // 'ropeShort' | 'fewDraws' | 'noKneepad'
};

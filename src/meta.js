// DEADPOINT: Open Air — save data and progression. Pure JS (no DOM, no three.js), runs in Node
// (test/meta_check.mjs). Contract: docs/OUTDOOR_TECH.md §2.6; rules: GDD §3 (gear), §4 (board <-> rock),
// §5 (unlocks).
// One JSON blob lives under localStorage 'deadpoint:save'. The legacy board keys (bestG, bestScore,
// startG, daily:*, ...) stay authoritative for the board and are never written from here: game.js
// reads them and hands in { bestG }.
// Nothing is owned and nothing is bought: what is unlocked is a pure function of what the player
// has done (derive). Every function returns new objects and leaves its arguments alone.
import { MAX_G, LADDER, migrateGrade, clamp } from './logic.js';
import { SAVE_V, STYLES, CRAGS, ROUTE_TABLE, routeRow, GEAR_SLOTS } from './shapes.js';
import { GEAR, FIT, sanitizeLoadout } from './gear.js';

export const SAVE_KEY = 'deadpoint:save', SAVE_BAK = 'deadpoint:save.bak';

// The numbers of the progression, in one place (grade indices: 3 = 6a+, 5 = 6c+).
export const RULES = {
  powerFrom: 3,                          // Power = distinct board grades sent from 6a+ up (max FIT.max)
  enduranceM: 40, enduranceSends: 15,    // Endurance = metres on rock / 40 + board sends / 15 (whole points, max FIT.max)
  warmSends: 2,                          // board sends today that count as a warm-up
  pipsMax: FIT.betaMax,                  // beta pips per crux
  flatsGoes: 1,                          // Flats: the first go on any route
  talonsBoard: 5, talonsRoute: 'miele',  // Talons: a board best of 6c+, or Miele topped
  featherM: 60,                          // Feather rope: metres climbed on rock
  liquidSends: 3,                        // Liquid chalk: board sends
  stickRoute: 'prima-luce',              // Stick clip: Prima Luce topped, or the first ground fall
  kneepadCrag: 'sirena',                 // Kneepad: Punta Sirena unlocked
  brushSends: 2,                         // Brush: replica sends
  sirenaTops: 2, sirenaBoard: 5,         // Punta Sirena: two Val Lumera routes topped, or a board best of 6c+
};

// ---------- small helpers ----------
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const BIG = 1e6, SEC_MAX = 63;           // caps for counters / section indices (a route has ~10 sections)
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// numbers only (or numeric strings, for a hand-edited save): no booleans, arrays, null
const numOf = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const int = (v, lo, hi, d = lo) => { const n = Math.floor(numOf(v)); return Number.isFinite(n) ? clamp(n, lo, hi) : d; };
const real = (v, lo, hi, d = lo) => { const n = numOf(v); return Number.isFinite(n) ? clamp(n, lo, hi) : d; };
const round1 = (v) => Math.round(v * 10) / 10;
const rank = (style) => Math.max(0, STYLES.indexOf(style));
const isSec = (k) => Number.isInteger(k) && k >= 0 && k <= SEC_MAX;
const secOf = (v) => { const k = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v; return typeof k === 'number' && isSec(k) ? k : null; };
// sorted unique grade indices; `from`: the ladder version the indices were written with
function gradeSet(list, from = LADDER) {
  const out = new Set();
  if (Array.isArray(list)) for (const g of list) if (typeof g === 'number' && Number.isInteger(g) && g >= 0 && g <= MAX_G) out.add(Math.min(MAX_G, migrateGrade(g, from)));
  return [...out].sort((a, b) => a - b);
}
function secList(list) {
  const out = new Set();
  if (Array.isArray(list)) for (const v of list) { const k = secOf(v); if (k !== null) out.add(k); }
  return [...out].sort((a, b) => a - b);
}
// { [secIdx]: count } with whole counts in 1..hi (zero and junk entries are dropped)
function secMap(obj, hi) {
  const out = {};
  if (isObj(obj)) for (const key of Object.keys(obj)) { const k = secOf(key), n = int(obj[key], 0, hi, 0); if (k !== null && n > 0) out[k] = n; }
  return out;
}
// what the board alone has proven: every grade up to the legacy best counts as sent
function legacyGrades(legacy) {
  let best = -1;
  try { best = int(legacy && legacy.bestG, -1, MAX_G, -1); } catch (e) { best = -1; }
  const out = [];
  for (let g = 0; g <= best; g++) out.push(g);
  return out;
}

const emptyRoute = () => ({ goes: 0, tops: 0, best: 'none', high: 0, falls: 0, score: 0, cruxFalls: [], beta: {}, replicaSends: {} });
function cleanRoute(r, row) {
  let best = STYLES.includes(r.best) ? r.best : 'none';
  let tops = int(r.tops, 0, BIG), goes = int(r.goes, 0, BIG);
  if (best !== 'none' && tops < 1) tops = 1;        // a style stamp means a top
  if (tops > 0 && best === 'none') best = 'worked'; // and a top has a style
  if (goes < tops) goes = tops;                     // every top was a go
  return {
    goes, tops, best,
    high: tops > 0 ? row.length : round1(real(r.high, 0, row.length)),
    falls: int(r.falls, 0, BIG), score: int(r.score, 0, 1e9),
    cruxFalls: secList(r.cruxFalls), beta: secMap(r.beta, RULES.pipsMax), replicaSends: secMap(r.replicaSends, BIG),
  };
}

// ---------- unlocks (GDD §3, §5): monotonic, every input only ever grows ----------
function unlocksOf(fit, routes, seen) {
  const topped = (id) => !!routes[id] && routes[id].tops > 0;
  const boardBest = fit.boardGrades.length ? Math.max(...fit.boardGrades) : -1;
  const all = Object.values(routes);
  const goes = all.reduce((n, r) => n + r.goes, 0);
  const ticked = all.some((r) => rank(r.best) >= rank('redpoint'));
  const replicaSends = all.reduce((n, r) => n + Object.values(r.replicaSends).reduce((a, b) => a + b, 0), 0);
  const cragOpen = {
    lumera: true,
    sirena: CRAGS[0].routes.filter(topped).length >= RULES.sirenaTops || boardBest >= RULES.sirenaBoard,
  };
  const crags = new Set(), open = new Set();
  for (const c of CRAGS) {
    if (!cragOpen[c.id]) continue;
    crags.add(c.id);
    // the first route of an open crag is open; topping a route (any style) opens the next one
    c.routes.forEach((id, i) => { if (i === 0 || topped(c.routes[i - 1])) open.add(id); });
  }
  const earned = {
    flats: goes >= RULES.flatsGoes,
    talons: boardBest >= RULES.talonsBoard || topped(RULES.talonsRoute),
    feather: fit.meters >= RULES.featherM,
    liquid: fit.boardSends >= RULES.liquidSends,
    fine: ticked,
    stickclip: topped(RULES.stickRoute) || seen.ground === true,
    kneepad: crags.has(RULES.kneepadCrag),
    brush: replicaSends >= RULES.brushSends,
  };
  const gear = new Set();
  for (const slot of Object.keys(GEAR_SLOTS)) for (const id of GEAR_SLOTS[slot]) if (id !== null && (GEAR[id].start || earned[id])) gear.add(id);
  return { gear, routes: open, crags, boardBest };
}

// ---------- the save ----------
export function emptySave(legacy) {
  return {
    v: SAVE_V, ladder: LADDER,
    fit: { boardGrades: legacyGrades(legacy), boardSends: 0, meters: 0, warmDay: null, warmSends: 0 },
    routes: {},
    loadout: sanitizeLoadout(null),
    seen: { ground: false }, lastVenue: 'board', lastCrag: CRAGS[0].id,
  };
}

function build(raw, legacy) {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = null; } }
  if (!isObj(raw)) return emptySave(legacy);
  const v = int(raw.v, 1, BIG, SAVE_V), from = int(raw.ladder, 1, LADDER, LADDER);
  const f = isObj(raw.fit) ? raw.fit : {};
  const warmDay = typeof f.warmDay === 'string' && DAY.test(f.warmDay) ? f.warmDay : null;
  const fit = {
    // the legacy best is authoritative for the board: whatever it proves is always in
    boardGrades: gradeSet([...gradeSet(f.boardGrades, from), ...legacyGrades(legacy)]),
    boardSends: int(f.boardSends, 0, BIG), meters: round1(real(f.meters, 0, BIG)),
    warmDay, warmSends: warmDay ? int(f.warmSends, 0, BIG) : 0,
  };
  const routes = {}, rr = isObj(raw.routes) ? raw.routes : {};
  for (const row of ROUTE_TABLE) if (own(rr, row.id) && isObj(rr[row.id])) routes[row.id] = cleanRoute(rr[row.id], row);
  const seen = { ground: isObj(raw.seen) && raw.seen.ground === true };
  const U = unlocksOf(fit, routes, seen);
  const save = {
    v, ladder: LADDER, fit, routes,
    loadout: sanitizeLoadout(raw.loadout, U.gear),
    seen, lastVenue: raw.lastVenue === 'crag' ? 'crag' : 'board',
    lastCrag: typeof raw.lastCrag === 'string' && U.crags.has(raw.lastCrag) ? raw.lastCrag : CRAGS[0].id,
  };
  if (v > SAVE_V) save.readOnly = true; // written by a newer build: usable in memory, never stored (see storeSave)
  return save;
}

// Any value -> a canonical Save (a new object; idempotent). Never throws: corrupt or partial data is
// repaired field by field, unknown route / gear ids are dropped, numbers are clamped, the grades the
// legacy board best proves are added. A save from a newer build (v > SAVE_V) is read as far as this
// build understands it and flagged `readOnly`.
export function migrate(raw, legacy) {
  try { return build(raw, legacy); } catch (e) { return emptySave(legacy); }
}

// storage: anything with getItem / setItem (localStorage, or a fake in Node). Never throws.
// A missing or unreadable save falls back to the backup copy, then to an empty save.
export function loadSave(storage, legacy) {
  const read = (key) => { try { const s = storage.getItem(key); return typeof s === 'string' ? JSON.parse(s) : null; } catch (e) { return null; } };
  let raw = read(SAVE_KEY);
  if (!isObj(raw)) raw = read(SAVE_BAK);
  return migrate(raw, legacy);
}

// Writes the canonical form of `save`; the value it replaces is copied to 'deadpoint:save.bak' first
// (unless that value is itself unreadable: a good backup is not traded for a broken one).
// Returns true when the save is on disk. A read-only save (newer build) is never written.
export function storeSave(storage, save) {
  try {
    const s = migrate(save);
    if (!isObj(save) || s.readOnly) return false;
    const next = JSON.stringify(s), prev = storage.getItem(SAVE_KEY);
    if (prev === next) return true;
    if (typeof prev === 'string') {
      let old = null;
      try { old = JSON.parse(prev); } catch (e) { old = null; }
      if (isObj(old)) {
        if (int(old.v, 1, BIG, SAVE_V) > SAVE_V) return false; // a newer build's data is on disk: never clobber it
        try { storage.setItem(SAVE_BAK, prev); } catch (e) { /* no room for the backup: the save itself still matters more */ }
      }
    }
    storage.setItem(SAVE_KEY, next);
    return true;
  } catch (e) { return false; }
}

// ---------- what the save means today ----------
// dayKey: the local day 'YYYY-MM-DD' (logic.js dailyKey). routeOf (optional): routeId -> Route
// (route.js generateRoute); with it a topped route lists every crux of its own in `projects` and the
// project grades are exact (crux section grade + 1), without it only the cruxes she has fallen in
// or trained are listed and the grade is the route grade + 1.
// -> { power, endurance, warm, gear: Set, routes: Set, crags: Set, projects: [{ routeId, sec, pips, grade }] }
export function derive(save, dayKey, routeOf) {
  const s = migrate(save), f = s.fit, U = unlocksOf(f, s.routes, s.seen);
  const projects = [];
  for (const row of ROUTE_TABLE) {
    const r = s.routes[row.id];
    if (!r) continue;
    let route = null;
    if (typeof routeOf === 'function') { try { route = routeOf(row.id); } catch (e) { route = null; } }
    const secsOfRoute = route && Array.isArray(route.secs) ? route.secs : null;
    const secs = new Set([...r.cruxFalls, ...Object.keys(r.beta).map(Number), ...Object.keys(r.replicaSends).map(Number)]);
    if (r.tops > 0 && secsOfRoute) secsOfRoute.forEach((sec, i) => { if (sec && sec.crux) secs.add(i); });
    for (const sec of [...secs].sort((a, b) => a - b)) {
      if (secsOfRoute && !secsOfRoute[sec]) continue; // an index this route does not have
      const g = secsOfRoute ? int(secsOfRoute[sec].g, 0, MAX_G, row.grade) : row.grade;
      projects.push({ routeId: row.id, sec, pips: r.beta[sec] || 0, grade: Math.min(MAX_G, g + 1) });
    }
  }
  return {
    power: Math.min(FIT.max, f.boardGrades.filter((g) => g >= RULES.powerFrom).length),
    endurance: Math.min(FIT.max, Math.floor(f.meters / RULES.enduranceM + f.boardSends / RULES.enduranceSends + 1e-9)),
    warm: typeof dayKey === 'string' && f.warmDay === dayKey && f.warmSends >= RULES.warmSends,
    gear: U.gear, routes: U.routes, crags: U.crags, projects,
  };
}

// what is new between two derive() results, in the order the result card reads them
function newsOf(before, after) {
  const news = [];
  for (const c of CRAGS) if (after.crags.has(c.id) && !before.crags.has(c.id)) news.push({ kind: 'crag', id: c.id });
  for (const row of ROUTE_TABLE) {
    if (!after.routes.has(row.id) || before.routes.has(row.id)) continue;
    const c = CRAGS.find((x) => x.id === row.crag);
    if (c && c.routes[0] === row.id && !before.crags.has(c.id)) continue; // the new crag already says so
    news.push({ kind: 'route', id: row.id });
  }
  for (const slot of Object.keys(GEAR_SLOTS)) for (const id of GEAR_SLOTS[slot]) if (id !== null && after.gear.has(id) && !before.gear.has(id)) news.push({ kind: 'gear', id });
  const had = new Set(before.projects.map((p) => p.routeId + ':' + p.sec));
  for (const p of after.projects) if (!had.has(p.routeId + ':' + p.sec)) news.push({ kind: 'project', id: p.routeId, sec: p.sec });
  return news;
}

// ---------- what the player did ----------
// A finished board session: sends = the grade index of every problem topped, dayKey = today.
// (flashes is accepted for the caller's convenience; no rule reads it yet.)
export function applyBoardSession(save, session) {
  const s = migrate(save), o = isObj(session) ? session : {};
  const before = derive(s, o.dayKey);
  const sends = Array.isArray(o.sends) ? o.sends.filter((g) => typeof g === 'number' && Number.isInteger(g) && g >= 0 && g <= MAX_G) : [];
  s.fit.boardGrades = gradeSet([...s.fit.boardGrades, ...sends]);
  s.fit.boardSends = Math.min(BIG, s.fit.boardSends + sends.length);
  if (sends.length && typeof o.dayKey === 'string' && DAY.test(o.dayKey)) {
    s.fit.warmSends = Math.min(BIG, (s.fit.warmDay === o.dayKey ? s.fit.warmSends : 0) + sends.length);
    s.fit.warmDay = o.dayKey;
  }
  s.lastVenue = 'board';
  return { save: s, news: newsOf(before, derive(s, o.dayKey)) };
}

// A finished visit to a route (route.js RouteSession.result). The best style only improves
// (none < worked < redpoint < onsight) and an onsight is only believed on the first visit ever.
export function applyRouteVisit(save, result, dayKey, routeOf) {
  const s = migrate(save), res = isObj(result) ? result : {}, row = routeRow(res.routeId);
  if (!row) return { save: s, news: [] };
  const before = derive(s, dayKey, routeOf);
  const r = s.routes[row.id] || emptyRoute(), first = r.goes === 0;
  let style = STYLES.includes(res.style) ? res.style : 'none';
  const topped = res.topped === true || style !== 'none';
  if (topped && style === 'none') style = 'worked';
  if (style === 'onsight' && (!first || res.firstEver === false)) style = 'redpoint';
  const goes = Math.max(int(res.goes, 0, 99, 1), topped ? 1 : 0);
  const high = topped ? row.length : round1(real(res.highPoint, 0, row.length));
  const best = rank(style) > rank(r.best) ? style : r.best;
  const news = [];
  if (best !== r.best && rank(best) >= rank('redpoint')) news.push({ kind: 'tick', id: row.id, style: best });
  s.routes[row.id] = {
    goes: Math.min(BIG, r.goes + goes), tops: Math.min(BIG, r.tops + (topped ? 1 : 0)), best,
    high: Math.max(r.high, high),
    falls: Math.min(BIG, r.falls + int(res.falls, 0, BIG) + int(res.groundFalls, 0, BIG)),
    score: Math.max(r.score, int(res.score, 0, 1e9)),
    cruxFalls: secList([...r.cruxFalls, ...(Array.isArray(res.cruxFalls) ? res.cruxFalls : [])]),
    beta: r.beta, replicaSends: r.replicaSends,
  };
  // a go re-climbs what a fall gave back, so metres can pass the route length; just keep junk out
  s.fit.meters = round1(Math.min(BIG, s.fit.meters + real(res.meters, 0, row.length * Math.max(1, goes) * 3, high)));
  if (int(res.groundFalls, 0, BIG) > 0) s.seen.ground = true;
  s.lastVenue = 'crag'; s.lastCrag = row.crag;
  const out = migrate(s); // canonical again: route-table order, lastCrag only if that crag is open
  return { save: out, news: [...news, ...newsOf(before, derive(out, dayKey, routeOf))] };
}

// A send of the crux replica of (routeId, sec) on the board: one more beta pip for that crux (max
// RULES.pipsMax) and the send counts for Power. grade (optional): the grade of the problem sent
// (replica.js gives it); default = the route grade + 1.
// The send is NOT added to boardSends / the warm-up here: when the session it belongs to also goes
// through applyBoardSession nothing is counted twice.
export function applyReplicaSend(save, routeId, sec, grade, routeOf) {
  const s = migrate(save), row = routeRow(routeId), k = secOf(sec);
  if (!row || k === null) return { save: s, news: [] };
  const before = derive(s, undefined, routeOf);
  const r = s.routes[row.id] || emptyRoute(), pips0 = r.beta[k] || 0, pips = Math.min(RULES.pipsMax, pips0 + 1);
  s.routes[row.id] = { ...r, beta: { ...r.beta, [k]: pips }, replicaSends: { ...r.replicaSends, [k]: Math.min(BIG, (r.replicaSends[k] || 0) + 1) } };
  s.fit.boardGrades = gradeSet([...s.fit.boardGrades, int(grade, 0, MAX_G, Math.min(MAX_G, row.grade + 1))]);
  s.lastVenue = 'board';
  const out = migrate(s);
  const news = pips > pips0 ? [{ kind: 'pip', id: row.id, sec: k, pips }] : [];
  return { save: out, news: [...news, ...newsOf(before, derive(out, undefined, routeOf))] };
}

// ---------- conveniences for the callers (game.js / hub.js) ----------
// ctx for gear.js loadoutMods / readouts on this route: fitness of today + the beta pips of its cruxes
export function routeCtx(save, routeId, dayKey) {
  const s = migrate(save), d = derive(s, dayKey), r = s.routes[routeId];
  return { power: d.power, endurance: d.endurance, warm: d.warm, beta: r ? { ...r.beta } : {} };
}
// true until the first go on this route is in the save (RouteSession's `firstEver`)
export const firstEver = (save, routeId) => { const r = migrate(save).routes[routeId]; return !r || r.goes === 0; };
// the save with another rack (sanitised against what is unlocked)
export function setLoadout(save, loadout) {
  const s = migrate(save);
  s.loadout = sanitizeLoadout(loadout, unlocksOf(s.fit, s.routes, s.seen).gear);
  return s;
}
// the save with the hub's last tab / crag
export function setLast(save, venue, cragId) {
  const s = migrate(save);
  if (venue === 'board' || venue === 'crag') s.lastVenue = venue;
  if (typeof cragId === 'string' && unlocksOf(s.fit, s.routes, s.seen).crags.has(cragId)) s.lastCrag = cragId;
  return s;
}

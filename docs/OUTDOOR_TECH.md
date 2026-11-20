# Deadpoint: Open Air — technical spec

Design: `docs/OUTDOOR_GDD.md`. This file is the contract between the agents that build it. If the
code and this file disagree, fix this file (section "Amendments") and tell the orchestrator.

## Amendments
(whoever changes a contract adds a dated line here AND edits the section in place)
- 2026-11-13 · foundation · §2.7 and §3 rewritten to the landed code. `world.setView` also takes `near`, `post`, `output`, `final` (composer passes) and only changes the keys given; `Venue.view` may carry them. `venue.setQuality` never touches the renderer. `setVenue(v)` specified (climber left hidden, attempt dropped). Hooks: `onEvent` gets every event first (true = consumed), not only unknown ones; `timing` is tri-state (source / null / undefined) and a source may carry `pos`, `label`, `sub`; `choreo` also runs off the holds; `hud(A, force, fx)` may return `{ hint, next }`; `update`, `onPress`, `over` get `fx` as last argument; `over` and `onFall` / `onTop` replace the board only when they return true; `fx` grew (`burst`, `punch`, `hitstop`, `warmPulse`, `tip`, `noteTiming`, `place`, `endAttempt`, `evTime`, state getters); camera `ctx` defined. `startRoute` / `startProject` / `goHub` are wave 2.

- 2026-11-20 · integration · wave 2 landed. `src/outdoor.js` = `installOutdoor(host)` (the save, the hub, the lazy crag + rope + belayer, the director); `game.js` gained `beginRoute(venue, session)`, `beginProject(problem)`, `enterVenue(venue)`, `showBoardTitle()` and hands them to it as `host` (§3 "Flows"). `goTitle()` goes back to the hub tab the session came from. §2.9 as landed: `createRope(wall, KIT, opts)` with `attach(climber)` / `attachBelayer(b)` (then no `setEnds`), `gate(i, out)` / `anchorGate(out)`, `setState({ hung, clipped, top })`, `reset()`, `setVisible(b)`; `RopeClimber.clipPose(p, { hand, bolt, gate, hung })`, `ropeSpec(tie, gate, { dist, up, ropeOut, stretch })` builds the third argument of `fall('rope')`, `lowerBy()` returns false on the ground. The audio engine is optional at build time (`import.meta.glob`). Gate: `node test/e2e.mjs outdoor`.

## 0. Rules for everyone

**Hard constraints**
1. One self-contained `dist/index.html` (vite-plugin-singlefile), three.js 0.159 + its addons only.
   No asset files, no network at runtime: procedural geometry/shaders/canvas textures, Web Audio
   synthesis. Bundle target < 1.1 MB (685 KB today).
2. Mobile first: portrait 390×844 in a WebView (iOS WKWebView = WebKit, Android = Chromium), 60 fps
   on a mid-range phone. Quality tiers `high|mid|low` and the perf guard in `game.js frame()` keep
   working. Desktop landscape must look right too. No WebGL features that WebKit lacks; no
   per-frame allocations in hot paths.
3. The board mode keeps working exactly: `node test/sim.mjs 250 all --check`, `npm run check:gen`
   and `node test/e2e.mjs flow` stay green. `src/logic.js` is **not edited** (extend by subclass).
4. Rules are pure JS (no DOM, no three) and run in Node. Every rules module has a node check.
5. UI strings: English default, Italian with `?lang=it`. Grades French only (`gradeLabel`).
   Jargon (flash, send, onsight, redpoint, worked, whipper, beta, kneebar, crux) is not translated.
6. No real brands, no real Kilter data, fictional crags/routes. No price/shop/currency wording.
7. localStorage only, prefix `deadpoint:`; old keys are never rewritten by new code.
8. Timing cues are white; LED colours are never used for timing; outdoors there are no LEDs.

**Environment (this Mac)**
- Playwright 1.56 is installed but its pinned browser is not. Always
  `export CHROME_PATH="$HOME/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell"`.
- Headless Chromium with `--use-angle=metal --ignore-gpu-blocklist --enable-gpu` renders WebGL on
  the real GPU (Apple M4 Pro) at 60 fps: use it for every screenshot (`test/lib/browser.mjs`,
  `GPU=1`). SwiftShader (`--use-angle=swiftshader`) is 2–3 fps: only for no-render flows.
- Look at your screenshots with the Read tool. A visual task is not done until you have looked.
- Design-phase prototypes with measured numbers live in `dev/salvage/` (untracked, reference only):
  `proposal_tech.md`, `proposal_audio.md`, `lookdev/` (a working crag look prototype with the real
  Climber: terrain strip, baked AO, chalked holds, bolts, rope, sky, sea), `rules_audio_proto/`
  (route generator/simulator prototypes `lead.mjs`, `route_proto.mjs`, `route_sim.mjs`,
  `gear_fx.mjs`; audio DSP `dsp.js`, `engine_proto.mjs`, `rt_proto.mjs`), `angle_probe/` (the rig
  climbing at −8°…30°). Mine them; do not import them.

**Working together in one tree**
- Each agent edits only the files it owns (§4). Need a change elsewhere? Write it in your progress
  note under "Requests" and work around it.
- Only the foundation agent runs `npm run build` / `npm test` (they write `dist/`). Everyone else
  uses node checks and an in-process Vite server on their own port (see §4), closed when done.
  Ports: crag 5181, rope 5182, hub 5183, audio 5184, foundation/integration 5185.
- **Resumable work**: keep `dev/progress/<your-key>.md` current (done / in progress / next /
  decisions / requests). On start, if it exists, read it and the state of your files and continue;
  never restart from scratch.
- Do not commit; the orchestrator commits between waves.
- Code, comments and commits in English. Match the style of the file you are in (dense, commented
  where the why is not obvious). No new dependencies.

## 1. Architecture in one page

- **Rules** (pure): `src/logic.js` untouched. `src/route.js` adds `RouteAttempt extends Attempt`
  and `RouteSession` (a duck type of what `Attempt` reads from `Session`: `boardById`, `latency`,
  `calibrate`, `freezeCalib`, `attemptNo`, `combo`). `src/gear.js`, `src/meta.js`,
  `src/replica.js` are pure too. `src/shapes.js` holds the ids and defaults everyone shares.
- **Venue seam**: `game.js` stops talking to `world` directly and talks to the active **venue**
  `V` (`src/venue.js`): the board (an adapter over `createWorld`) or the crag (`src/crag.js`).
  One renderer, one camera, one composer; each venue has its own `THREE.Scene`;
  `world.setView()` swaps the scene and the look (exposure, bloom, far, fog).
- **Director**: everything that only exists outdoors (clip choreography, rope, whip, anchor,
  lowering, outdoor camera, HUD rail) lives in `src/outdoor.js` and plugs into `game.js` through a
  handful of hooks that are no-ops on the board.
- **Climber**: `RopeClimber extends Climber` (`src/rope.js`) adds visible gear, a rope fall and a
  hanging pose. The same instance is used on the board (gear hidden).
- **UI**: `src/hub.js` (hub tabs, topo, rack, result) and the route HUD; DOM + CSS only.
- **Audio**: `src/audio/` (bank, conductor, scores) + `src/audio-outdoor.js` installs venue music,
  ambience and foley on the existing `Sound`.

## 2. Shared shapes (defined once — code against these)

### 2.1 Coordinates and units
Metres, seconds, degrees for `angle`, radians for `rot`. **Wall-local** frame = the venue's `wall`
group: x right, y up along the wall, z out of the rock. `wall.rotation.x = deg(angle)`, overhang
positive (same as the board). Local gravity = `(0, −cos θ, sin θ)`, world up = `(0, cos θ, −sin θ)`
(`Climber.frame`). On the crag the wall origin is on the ground at the foot of the route (world
`(0, 0, 0)`), so `climber.KICK_TOP = 0`, `climber.MAT_TOP = 0`, and route `y` runs from 0 (ground)
to `route.length` (anchor). The climbing corridor is `|x| ≤ 1.2`, flat within 2 cm of `z = 0`.
Hand position on a hold: `venue.gripPos(id, out)`; foot: `venue.footPos(f, out)`.

### 2.2 `src/shapes.js` (pure, exists, read-only)
```js
export const SAVE_V = 1;
export const STYLES = ['none', 'worked', 'redpoint', 'onsight'];           // ascending value
export const CRAGS = [
  { id: 'lumera', name: 'Val Lumera', rock: 'limestone', routes: ['prima-luce', 'fico-secco', 'miele', 'dorico'] },
  { id: 'sirena', name: 'Punta Sirena', rock: 'tufa', routes: ['risacca', 'canne-d-organo', 'tramontana'] },
];
// grade = index into logic.js GRADES (1 = 5, 3 = 6a+, 4 = 6b+, 5 = 6c+, 6 = 7a, 7 = 7a+, 9 = 7b+)
export const ROUTE_TABLE = [
  { id: 'prima-luce',     crag: 'lumera', name: 'Prima Luce',     grade: 1, length: 12, angle: 2,  bolts: 4,  timed: 12, kneebars: 0 },
  { id: 'fico-secco',     crag: 'lumera', name: 'Fico Secco',     grade: 3, length: 16, angle: 6,  bolts: 6,  timed: 16, kneebars: 0 },
  { id: 'miele',          crag: 'lumera', name: 'Miele',          grade: 4, length: 20, angle: 10, bolts: 7,  timed: 20, kneebars: 0 },
  { id: 'dorico',         crag: 'lumera', name: 'Dorico',         grade: 6, length: 24, angle: 14, bolts: 9,  timed: 24, kneebars: 0 },
  { id: 'risacca',        crag: 'sirena', name: 'Risacca',        grade: 5, length: 18, angle: 22, bolts: 6,  timed: 18, kneebars: 1 },
  { id: 'canne-d-organo', crag: 'sirena', name: "Canne d'Organo", grade: 7, length: 24, angle: 28, bolts: 8,  timed: 24, kneebars: 2 },
  { id: 'tramontana',     crag: 'sirena', name: 'Tramontana',     grade: 9, length: 31, angle: 34, bolts: 10, timed: 28, kneebars: 1 },
];
export const ropeNeed = (length) => 2 * length + 4;                          // metres of rope a route needs
export const GEAR_SLOTS = {
  shoes: ['allround', 'flats', 'talons'], rope: ['workhorse', 'feather'],
  chalk: ['block', 'liquid', 'fine'], extra: [null, 'stickclip', 'kneepad', 'brush'],
};
export const DRAWS_MIN = 4, DRAWS_MAX = 14;
export const DEFAULT_LOADOUT = { shoes: 'allround', rope: 'workhorse', draws: 8, chalk: 'block', extra: null };
// what RouteAttempt reads; gear.js computes it. NEUTRAL = default rack, enough draws, no fitness.
export const NEUTRAL_MODS = {
  drainK: 1,            // × hang/flight/clip drain (shoes at this angle × endurance × warm-up)
  dragPerM: 1 / 300,    // drain × (1 + dragPerM × metres of rope out)
  costK: 1,             // × move cost (power)
  drawCost: 0.005,      // move cost × (1 + drawCost × draws still on the harness)
  clipT: 0.10,          // s added to every clip (rope weight)
  stretch: 0.06,        // rope stretch (fraction of rope out) added to a fall
  catchK: 1,            // × max-energy loss of a held fall
  maxFalls: 4,          // held falls per go; one more = lowered
  feetWin: 1,           // × feet-cut window
  ledgeK: 1,            // × ledge/kneebar shake gain
  chalkWin: 1.15, chalkCatchesAdd: 0,   // chalk bubble: window multiplier, catches added to gradeParams().chalkCatches
  preclip: false, kneebar: false, brush: false,
  draws: 14, ropeLen: 60,
  betaWin: {},          // { [secIdx]: window multiplier } from beta pips
  warm: false, power: 0, endurance: 0, weightKg: 0,
  warnings: [],         // 'ropeShort' | 'fewDraws' | 'noKneepad'
};
```

### 2.3 Route (output of `generateRoute(routeId)` in `src/route.js`)
```js
Route = {
  kind: 'route', id, crag, name, grade, angle, length, seed,
  holds: [{ id, x, y, type, rot, size, look, rest? }],
  //   id: 0..n-1; type: 'jug'|'edge'|'pinch'|'crimp'|'sloper'|'chip' (rules; 'chip' = foot only)
  //   look: 'bucket'|'flake'|'edge'|'pocket'|'crimp'|'tufa'|'sloper'|'smear' (visual only)
  //   rest: 'ledge'|'kneebar' on the hold that carries such a rest
  start: { L: id, R: id },
  moves: [{ hand: 'L'|'R', from: id, to: id, d, dyno, feetCut, finish, auto, sec }],
  //   same fields as board moves + auto (true inside a link) + sec (index into secs).
  //   Exactly the last move has finish: true; its `to` is the anchor jug (y ≈ length − 0.25).
  stances: [{ FL: { x, y, z, id }, FR: { x, y, z, id } }],   // length = moves.length + 1; id may be null
  roles: { [holdId]: 'start'|'hand'|'finish'|'foot' },
  bolts: [{ i, x, y, clipFirst, clipLast, resume, auto }],
  //   i: 0-based from the ground; (x, y): hanger, wall-local, z = 0, 0.25–0.45 m beside the line of holds
  //   clipFirst..clipLast: inclusive stance indices (== attempt.stanceIdx) from which it can be clipped;
  //   stance clipFirst is a "high clip" when clipLast > clipFirst
  //   resume: stance index she returns to after a fall held by this bolt (clipFirst ≤ resume ≤ clipLast)
  //   auto: true when every stance of the range is inside a link (clipped without input)
  anchor: { x, y },                                          // y === length
  secs: [{ i0, i1, g, crux, link, rest }],
  //   i0..i1 inclusive move indices; g: grade index used for windows/speed/cost in this section;
  //   link: true = cruise (all its moves auto); crux: at most 2 per route
  //   rest: null | { kind: 'jug'|'ledge'|'kneebar', hold: id, budget } available at the stance after move i1
  maxD,
};
```
Invariants (checked by `test/route_check.mjs`): deterministic per id; reach ≤ 1.05 m and span ≤ 1.2 m
as on the board; no crossed hands; bolt spacing 1.6–3.6 m, first bolt at 2.4–3.2 m; every bolt has a
non-empty clip range; `resume` stance has both hands below `bolt.y + 0.6`; bolts count and timed
move count match `ROUTE_TABLE` (timed ±2); the body-reach test of `test/gen_check.mjs` passes.

### 2.4 RouteAttempt / RouteSession (`src/route.js`)
```js
export const ROUTE_TUNE   // route economy constants (GDD §2), overridable like TUNE for the sim
export function generateRoute(routeId) -> Route          // cached per id
export class RouteSession {
  constructor({ route, mods = NEUTRAL_MODS, latency, goes = 3, firstEver = true, hung = null })
  // fields Attempt needs: board (= route.holds), boardById, problem (= route), attemptNo, combo,
  // latency, calibrate(off, q), freezeCalib; plus kind: 'route', route, mods, goes, score, over,
  // hung: bool[] per bolt (draws left in place by earlier goes of this visit)
  startAttempt() -> RouteAttempt
  finishAttempt() -> 'retry' | 'over'       // after the attempt is done (top / lowered / ground)
  get result() -> RouteResult
}
RouteResult = { routeId, style, topped, clean, highPoint, goes, falls, groundFalls, clips, skipped,
                meters, score, biggestFall, cruxFalls: [secIdx], firstEver }
export class RouteAttempt extends Attempt {
  // state: 'ready'|'flight'|'hang'|'rest'|'feet'|'match'|'clip'|'hung'|'top'|'fall'|'lowered'
  //   'fall' = ground fall (go over, as on the board); 'hung' = held by the rope, waiting for input
  // done: state is 'top', 'fall' or 'lowered'
  press(t)        // main button: launch/catch/feet/match as today; in 'clip' = tryClip; in 'hung' = backOn
  clipPress(t)    // CLIP button: starts a clip when clippable() and state is ready/hang/rest; in 'clip' = tryClip
  shake(t)        // as today + ledge/kneebar rests + rest budgets
  brush(t)        // extra 'brush': once per go while on a rest
  lower(t)        // from 'hung': end the go
  clippable() -> bolt | null     // the lowest unclipped, un-skipped bolt whose range contains stanceIdx (and a draw is available or hung)
  fallIfNow() -> { dist, ground } // what a fall would be right now (HUD bracket, camera, music)
  // fields: clipped: bool[], skipped: bool[], hung: bool[], lastClip (bolt index or −1), falls, clean,
  //   drawsLeft, height (waist y, m), runout (m above the last clipped bolt, 0 if none below... see fallIfNow),
  //   secIdx, clip: { t0, dp, w, T, bolt, hand, high } while state === 'clip',
  //   rope: { dist, T, t0, bolt } while 'hung', restLeft: { [holdId]: energy }, cruising: bool
}
```
Events pushed on `attempt.events` (`{ type, t, ... }`) — existing ones unchanged, plus:
`clipReady {bolt}` · `clipStart {bolt, T, high, hand}` · `clip {bolt, q, off, cost, pts, auto}` ·
`clipMiss {bolt, off, cost}` · `clipSkip {bolt}` · `ropeFall {dist, T, bolt, whip, reason, clipping}`
(whip = dist ≥ 6) · `backOn {stance, bolt}` · `lowered {reason: 'player'|'falls'}` ·
`cruise {on, sec}` · `restBudget {hold, left}` · `brush {}`. `fall {reason, ground: true}` is the
ground fall. `top` carries `{ q, off, pts, bonus, style, clean, energy, skipped }`.
`bolt` in events is the bolt index. Auto moves go through the normal `launch`/`catch` events with
`mv.auto === true` (catch has `q: 'good'`, `auto: true`, cost from ROUTE_TUNE.linkCost).
No jump bubble on routes (`planJump()` returns null). Chalk and allez bubbles stay.

### 2.5 Loadout, Mods, gear (`src/gear.js`)
```js
Loadout = { shoes, rope, draws, chalk, extra }                // ids from GEAR_SLOTS, draws: int
export const GEAR                                              // { [id]: { slot, kg, ...numbers of GDD §3 } }
export function loadoutMods(loadout, routeRow, ctx = {}) -> Mods   // routeRow: ROUTE_TABLE entry; ctx: { power, endurance, warm, beta: { [sec]: pips } }
export function sanitizeLoadout(loadout, owned: Set) -> Loadout   // drops unknown/locked ids, clamps draws
export function recommend(routeRow, owned: Set) -> Loadout
export function readouts(loadout, routeRow, ctx) -> { weightKg, effortPct, worstFall, restsUsable, restsTotal, warnings }
```
`Mods` has exactly the keys of `NEUTRAL_MODS`.

### 2.6 Save and meta (`src/meta.js`)
```js
Save = { v: 1, ladder: 2,
  fit: { boardGrades: [int], boardSends: 0, meters: 0, warmDay: null | 'YYYY-MM-DD', warmSends: 0 },
  routes: { [routeId]: { goes: 0, tops: 0, best: 'none', high: 0, falls: 0, score: 0,
                         cruxFalls: [secIdx], beta: { [secIdx]: 0..3 }, replicaSends: { [secIdx]: n } } },
  loadout: Loadout, seen: { ground: false }, lastVenue: 'board' | 'crag', lastCrag: 'lumera' }
export function emptySave(legacy) ; export function migrate(raw, legacy)       // never throw; legacy = { bestG }
export function loadSave(storage, legacy) ; export function storeSave(storage, save)   // key 'deadpoint:save', copy to 'deadpoint:save.bak' first
export function derive(save, dayKey) -> { power, endurance, warm, gear: Set, routes: Set, crags: Set,
                                          projects: [{ routeId, sec, pips, grade }] }
export function applyBoardSession(save, { sends: [g], flashes, dayKey }) -> { save, news }
export function applyRouteVisit(save, result: RouteResult, dayKey) -> { save, news }
export function applyReplicaSend(save, routeId, sec) -> { save, news }
// news: [{ kind: 'gear'|'route'|'crag'|'tick'|'project'|'pip', id, style? }]  (what the result card announces)
```
`src/replica.js`: `export function cruxReplica(board, route, secIdx) -> problem` — a problem shaped
exactly like `generateProblem()` output plus `replica: { routeId, sec }` and `name`.

### 2.7 Venue (`src/venue.js`)
```js
Venue = {
  id: 'board' | 'crag', scene, wall,            // the climber's root is a child of wall (setVenue re-parents it)
  angle (getter), setAngle(deg),                // crag: no-op (set by setRoute)
  origin,                                       // world y of the wall origin  (board KICK_TOP, crag 0)
  dims: { top, floor, width },                  // top: wall-local y of the top (board BOARD_H, crag route.length); floor: world y of the landing surface (board MAT_TOP, crag 0)
  hold(id), gripPos(id, out), footPos(f, out),
  showProblem(p, instant), scheduleSweep(t0), revealAll(t), updateMarks(now, nextId, onFirstOn),
  puff(posLocal, n, power), update(dt, simT), onLand(simT),
  enter(climber), leave(), setQuality(tier),
  view: { exposure, bloom: { strength, radius, threshold }, far, fov: { portrait, landscape },
          near?, post?, output?, final? },      // optional: camera near plane (0.05) and composer passes, see world.setView
  director: null,                               // set by src/outdoor.js on the crag
};
export function boardVenue(world, holds) -> Venue   // adapter over createWorld(); enter/leave/setQuality are no-ops
```
JSDoc typedefs of `Venue`, `VenueView`, `Director`, `TimingSource`, `CameraCtx` and `DirectorFx` are in
`src/venue.js`. What `game.js` does with each member (it never calls `world` for anything in this list):
- `angle`, `dims.top`, `dims.floor` and `view.fov` are read **live, every frame**. `origin` and
  `dims.floor` are also copied to `climber.KICK_TOP` / `climber.MAT_TOP`, by `setVenue()` only.
- `hold(id)` → the hold record; `game.js` reads `.x` (start holds, to stand her below them) and `.type`
  (a `HOLD_TYPES` key: label, catch sound, chalk hand).
- `showProblem(p, instant)`: `p` is `session.problem` (a board problem or a Route). `beginProblem` calls
  it with `instant = false`, then `scheduleSweep(simT + …)`; `revealAll(simT)` when the intro ends.
- `updateMarks(now, nextId, onFirstOn)`: every unpaused frame. `nextId` = hold id of the next target or
  null. `onFirstOn(mark)` once per mark as it comes on; `mark.order` = its index in the sweep.
- `update(dt, simT)`: every unpaused frame in every mode (title included), right after
  `climber.update()`. `dt` is the scaled sim step (0 during a hitstop, 0.4× in the learning slow motion).
- `puff(posLocal, n, power)`: chalk/dust at a wall-local point. `onLand(simT)`: she hit the floor.
- `setQuality(tier)` adapts the venue's **own scene only**. `game.js` calls `world.setQuality(tier)`
  (pixel ratio, composer, MSAA, the gym) and then `V.setQuality(tier)`; `setVenue()` calls it too.
  A venue never calls `world.setQuality`.

**`world.js`** (one renderer, one camera, one composer; each venue its own `THREE.Scene`):
```js
world.setView({ scene, exposure, bloom, near, far, post, output, final })   // only the keys given change
world.view       // (getter, read-only) { scene, exposure, bloom, near, far, post: [], output, final: [] }
world.composer   // (getter) the EffectComposer, null on the low tier
world.renderer · world.camera · world.quality (tier) · world.scene / world.wall (the gym / the board)
export const BOARD_VIEW   // { exposure 0.92, bloom { 0.5, 0.3, 0.95 }, near 0.05, far 60 }: today's look
```
- Composer chain: `RenderPass(view.scene)` → `UnrealBloomPass(view.bloom)` → `…view.post` →
  `view.output || OutputPass` → `…view.final`. `post` (a pass, an array or null) works in linear HDR
  before tone mapping; `output` replaces three's `OutputPass` (it must tone-map and encode itself);
  `final` runs after the output pass on the display-referred image. `bloom.strength = 0` skips the bloom.
- Passes belong to the venue: `world.js` sizes them when they enter the chain and on resize, keeps them
  across the composer rebuild of `setQuality`, never disposes them.
- `low` has no composer: **no pass runs** and the scene is drawn straight to the canvas, tone-mapped by
  the renderer (custom `ShaderMaterial`s need `<tonemapping_fragment>` + `<colorspace_fragment>` to match).
- `setView` tags the scene it shows with `userData.tier`; `setQuality` tags the gym scene and the one on
  screen (`Climber` reads it in `onBeforeRender` for the outline width and the blob shadow).

**`setVenue(v)`** in `game.js` (tests: `__DP.setVenue(v)`, `__DP.venue`). No-op when `v` is active, else:
1. `V.leave()` on the old venue, `V = v`.
2. `v.wall.add(climber.root)`, `climber.KICK_TOP = v.origin`, `climber.MAT_TOP = v.dims.floor`,
   `climber.hide()`, `climber.frame(v.angle)`.
3. `world.setView({ near: 0.05, post: null, output: null, final: null, ...v.view, scene: v.scene })`.
4. `v.setQuality(tier)`, then `v.enter(climber)`.
5. Drops the attempt, popups, bursts, bubbles and the chalk animation; the camera cuts on the next
   frame (smoothing, learning orbit, shake and FOV punch reset).
It does not touch `mode`, the session, the timers or the DOM: the caller's flow comes next and places
her (she stays hidden until `placeStanding` / `placeClimbing`). `startSession()` calls
`setVenue(BOARD)` first. The title demo is a board problem: off the board `goTitle()` leaves no attempt
and a hidden climber. A hidden climber does not refresh its gravity frame: when `crag.setRoute()`
changes the angle while the crag is already active, call `climber.frame(V.angle)` before placing her.

### 2.8 Crag venue (`src/crag.js`)
```js
export const CRAG_LOOK                           // per crag id: palette, sky, sun, relief, props (data)
export function createCrag(world, { tier }) -> Venue & {
  setCrag(cragId),                               // builds/switches the environment (lazy, cached)
  setRoute(route, { beta = {} } = {}),           // builds the face, holds, chalk, bolt hangers, ticks for beta sections
  setFocus(posLocal),                            // the shadow box / detail follows the climber
  setTime(k)?,                                   // optional
  vista(t, outPos, outLook),                     // hub background camera (world coords, slow drift)
  flyover(k, outPos, outLook),                   // k 0..1: crane from the base to the anchor
  groundPoint(x, zOut, out) -> out,              // wall-local coords of the ground point at world (x, 0, zOut)
  sunDir,                                        // world-space unit vector toward the sun
  stats() -> { calls, triangles },
}
```
The crag draws: rock face + flanks, holds, chalk, rubber, tick marks, **bolt hangers**, the whole
environment. It does not draw quickdraws, rope, belayer or the climber.

### 2.9 Rope, gear on the body, belayer (`src/rope.js`, edits `src/climber.js`)
```js
export class RopeClimber extends Climber {
  setGear(look | null)        // look: { shoes, rope, draws, chalk, extra, helmet: true }; null = gym outfit (no harness gear)
  setDraws(n)                 // quickdraws left on the harness
  get tie()                   // wall-local V3 of the tie-in point
  fall(kind, extraVel, rope)  // kind 'rope': rope = { anchor: V3 (wall-local, last clipped draw), len, stretch };
                              //   pendulum on the rope, feet brace on the wall, then mode 'hang'
  hangOn(anchor, len)         // instant hanging pose (mode 'hang')
  lowerBy(dy)                 // in 'hang': pay out rope (lowering); feet walk down the wall
  get settled()               // true when the swing has died down
  // new mode 'hang' besides 'climb'|'stand'|'fall'|'hidden'; onCatch(dist) callback when the rope comes tight
}
export function createRope(wall, KIT) -> {
  setRoute(route),                                   // quickdraw instances at the bolts (hidden until hung)
  setState({ hung: bool[], clipped: bool[] }),       // draw visible when hung; rope runs through clipped ones
  setEnds(belayLocal: V3, tieLocal: V3),             // every frame
  setSlack(m), pull(k),                              // pull 0..1: the bight she pulls up while clipping (toward handLocal)
  setHand(handLocal | null),
  setLook({ color, color2, radius }),
  update(dt, gLocal),
  lowestPoint() , dispose(),
}
export function createBelayer(wall, KIT) -> { place(posLocal), update(dt, now, angleDeg, lookLocal), brace(), cheer(), hand: V3, setVisible(b) }
```
`climber.js` gets, by the rope agent: `export const KIT = { Tube, tubeRings, ik, RAMP, addRim, makeOutline, baked, merge, limbGeo, latheGeo }`
and a palette option for a second figure. Board behaviour of `Climber` must not change.

### 2.10 Hub and HUD (`src/hub.js`)
```js
export function mountHub(root, api) -> { show(screen, data), setTab(tab), refresh(), get screen() }
// screen: null | 'crag' (topo) | 'rack' | 'result'.  The BOARD tab is the existing #title section.
// api = { getSave(), derive(save), gearMods(loadout, routeId) -> readouts, setLoadout(loadout),
//         onTab(tab), onCrag(cragId), onStartRoute(routeId, loadout), onReplica(routeId, sec),
//         onStartProject(routeId, sec), sfx: { ui(), gear(id) } }
// show('result', { result: RouteResult, news, route: ROUTE_TABLE row, canTrain: [secIdx] })
export function createRouteHud(root) -> {
  show(on), setRoute(route),
  update({ height, clipped, skipped, hung, fall: { dist, ground }, clippable, state, goes, go, drawsLeft }),
  onClip(cb), onLower(cb), onBrush(cb),          // cb(evTimeStamp)
  clipButton, lowerButton,                       // elements (for tips)
}
```
New strings live in `src/i18n-outdoor.js` and are merged into the tables of `i18n.js`
(`Object.assign(STRINGS.en, EN); Object.assign(STRINGS.it, IT)`); `t()` then finds them.

### 2.11 Audio (`src/audio-outdoor.js`, `src/audio/*`)
```js
export function installOutdoor(sfx)      // adds to the Sound instance:
// setVenue(id, seed)        id: 'gym' | 'lumera' | 'sirena' | 'hub'   (cross-fades music + ambience + reverb)
// setRouteMelody(route)     melody notes for the catches of this route
// setExposure({ height01, runout, crux, sec, cruising })   every HUD tick while on a route
// clipStart(T) · clip(q) · clipMiss() · ropeZip() · whip({ dist, T }) · ropeCatch(dist) · hang(on)
// backOn() · anchor(style) · lower(secs) · gear(itemId) · groundFall() · setTier(tier)
```
All existing `Sound` methods keep their signatures. Without `installOutdoor` nothing changes.

## 3. Hooks in game.js (landed by the foundation agent as no-ops; wave 2 uses them)
`V.director` is `null` on the board. A director may define any of the ten hooks below (all optional;
the same text as JSDoc in `src/venue.js`; `test/e2e.mjs seam` exercises every one on a fake venue).
`A` is the current attempt, `fx` the facade described under the table.

| Hook | When `game.js` calls it | Return value |
| --- | --- | --- |
| `timing(A)` | First thing in `activeTiming()`: mode `climb`, attempt not done. Up to 4 times per frame: return a cached object. | A **TimingSource** = this is the timed action now · `null` = nothing is timed now (silences a flight: auto moves) · `undefined` = not mine, the board decides. |
| `choreo(A, CT, climber, simT)` | Every unpaused frame with an attempt, before `climber.update()`. On the holds (`climber.mode === 'climb'`, mode `climb` or `topped`) it is the last thing in `driveClimber()`: the board's targets and expression are already in `CT` (= `climber.input`), override what you need (states `clip`, …). In any other climber mode (`hang` on the rope, `fall`, `stand`) it is called alone and `CT` is untouched (state `hung`, lowering). | — |
| `onEvent(e, fx)` | For **every** attempt event (the board's and any new type), before the board handles it. Not in title mode. | `true` = consumed: the board does nothing for this event. |
| `onFall(e, fx)` | The `fall` event, unless `onEvent` consumed it. | `true` = the director stages it: the game only calls `sfx.stopRest()` and sets mode `fallen`. The go then ends 0.85 s after she lands (`climber.onLand`, kind `fall`) or when the director calls `fx.endAttempt()`. |
| `onTop(e, fx)` | The `top` event, after the tutorial bookkeeping, unless `onEvent` consumed it. | `true` = the director stages it: the game only calls `sfx.stopRest()` and sets mode `topped` (no jingle, toast, drop or celebration). The director ends the go with `fx.endAttempt()`; a tap ≥ 0.8 s after the top also ends it unless `onPress` consumes it. |
| `camera(mode, ctx, focusTarget, camDesired)` | Every frame (also while paused), before the board frames `mode`. | `true` = it wrote the look-at point and the camera position (world coords). Smoothing, shake and the FOV punch still apply. |
| `hud(A, force, fx)` | In `updateHud()`: every frame while a session exists and mode ≠ `title` (also while paused), plus forced refreshes (`force`: new problem or attempt). The board's chips, score and bar are already written; `A` is null during the intro. | Optional `{ hint, next }`: text of the hint line, HTML of the next-hold chip. |
| `update(dt, simT, fx)` | Every unpaused frame in every mode, after `climber.update()` and `V.update()` (her pose is final: rope, belayer, shadow focus). `dt` = scaled sim step. | — |
| `onPress(t, fx)` | The main button (any mode) or a key (Space / Enter / ↑ / J in modes `climb`, `intro`, `topped`), unless paused. `t` is on the simT clock. | `true` = consumed. |
| `over(session, fx)` | In `gameOver()`: mode is already `over`; HUD, hint, controls, card and bubbles are hidden. | `true` = own result flow: no board jingle, no board result screen. |

**TimingSource** = `{ kind, key, t0, dp, w: { perfect, good, ok }, hand?, pos?, label?, sub? }` (`t0`, `dp`
on the simT clock; `key` identifies the action, usually its `t0`). The board's kinds are `flight`,
`feet`, `match`. A director's kind (e.g. `clip`) gets: the learning slow motion and its overlay
("1", "2", TAP NOW above `hand`), tic-tic-TAC at ⅓, ⅔ and 1 of `dp − t0` (no exhale), the learning
camera side from `hand`, and the white glint at `pos` (wall-local V3) with `label` / `sub` under it.
It does not get the launch whoosh or the chalk puff (flight and match only).

**`ctx`** of the camera hook (one object, reused): in `dt` (real seconds), `now` (wall clock, s), `simT`,
`portrait`, `aspect`, `angle` (`V.angle`), `attempt`, `timing` (the active TimingSource or null),
`learning` (the slow motion is on), `climber`, `camera`; out (reset before each call) `fov` (base FOV
in degrees, default `V.view.fov`), `snap` (true = cut, no smoothing this frame), `kFocus` (4.5) and
`kPos` (3): smoothing rates in 1/s of the look-at point and of the position.

**`fx`** (one object for the life of the page, a director may keep it; `__DP.fx` in tests). Positions
are wall-local V3 and are copied; times are simT seconds.
- juice: `popup(pos, text, sub, color, scale)` · `toast(big, small, color, dur)` · `flash(opacity)` ·
  `shake(amp)` · `vibrate(pattern)` · `costFloat(v)` · `warmPulse()` · `puff(pos, n, power)` (= `V.puff`) ·
  `burst(pos, color, big)` (ring) · `punch(deg)` (FOV kick) · `hitstop(sec)` · `tip(key, anchorEl, text)`
  (one-time callout) · `noteTiming(off, q)` (a judged tap: counts toward the end of the learning slow motion) · `sfx`
- flow: `after(sec, fn)` (simT timer, cleared when the attempt ends) · `fadeCut(fn)` (fn runs at full
  black) · `place()` (pose her on the wall at the attempt's hands and stance: the start of a go, back on
  after a rope fall) · `endAttempt()` (→ `session.finishAttempt()`: retry, next or over; never from
  inside an event hook: `after(0, () => fx.endAttempt())`) · `evTime(e)` (an input event or its
  `timeStamp` → simT, for the HUD buttons)
- getters: `mode` (`title|intro|climb|fallen|topped|over`) · `simT` · `paused` · `busy` (a fade cut or
  the pull-on is running: the board ignores taps) · `attempt` · `session` · `venue`

**Flows (wave 2, `src/outdoor.js` ↔ `game.js`).** `installOutdoor(host)` is called once at the end of
`startGame()`; `host = { world, sfx, climber, BOARD_HOLDS, root, fx, tier(), today(), bestG(), latency(),
enterVenue(v), beginRoute(v, session), beginProject(problem), showBoardTitle() }`. It returns
`{ hub, rhud, showHub(tab), startRoute(routeId, loadout), startProject(routeId, sec), boardOver(session),
retryToast(prev, session), cardHtml(session), leaveHub(), save, crag, rope, belayer, visit }` (tests:
`__DP.OD`, `__DP.startRoute(id, loadout)`, `__DP.goHub(tab)`).
- Hub → `onStartRoute` → `startRoute`: mods from the rack (`gear.loadoutMods` + `meta.routeCtx`), the crag
  built for the route, a `RouteSession`, gear on the climber, then `host.beginRoute` (the board's intro →
  attempt flow with the director's hooks). `RouteSession.finishAttempt()` only answers `retry` / `over`;
  `over` → `director.over()` saves the visit (`meta.applyRouteVisit`) and shows the result card.
- A crux replica (`onReplica`, `onStartProject`) is a one-problem board `Session` with `session.replica =
  { routeId, sec }`; `gameOver()` calls `OD.boardOver(session)` for every board session (fitness, warm-up,
  beta pips). The over screen always shows Menu (back to the hub).
- Quit from the pause menu on a route → the hub's CRAG tab; nothing is saved for an abandoned visit.

## 4. Files and owners

| Wave | Key | Owns (only these) |
| --- | --- | --- |
| — | orchestrator (done, read-only for everyone) | `src/shapes.js`, `test/lib/browser.mjs`, `dev/fake_route.js`, `docs/*` |
| 1 | foundation | `src/venue.js`, `src/world.js`, `src/game.js`, `test/e2e.mjs`, `package.json`, `vite.config.js` |
| 1 | route | `src/route.js`, `test/route_check.mjs`, `test/sim_route.mjs`, `test/profiles.mjs` |
| 1 | meta | `src/gear.js`, `src/meta.js`, `src/replica.js`, `test/meta_check.mjs` |
| 1 | crag | `src/crag.js`, `src/crag/*`, `dev/crag.html`, `dev/crag.js`, `dev/_frozen/*`, `test/crag_shots.mjs` |
| 1 | rope | `src/rope.js`, `src/climber.js` (incl. the `KIT` export), `dev/rope.html`, `dev/rope.js`, `test/rope_shots.mjs` |
| 1 | audio | `src/audio/*`, `src/audio-outdoor.js`, `src/audio.js`, `test/music_check.mjs`, `test/audio_check.mjs`, `dev/audio.html`, `dev/audio.js` |
| 1 | hub | `src/hub.js`, `src/hub.css`, `src/i18n-outdoor.js`, `dev/hub.html`, `dev/hub.js`, `test/hub_shots.mjs` |
| 2 | integration | `src/outdoor.js`, `src/game.js`, `index.html`, `src/style.css`, `src/main.js`, `test/e2e.mjs`, small fixes anywhere (noted in the progress file) |

All seven wave-1 agents run **at the same time** in one working tree:
- The foundation agent builds and runs the game (`dist/`) while the others work. So `src/climber.js`
  and `src/audio.js` (the two existing files edited by wave-1 module agents) must stay working after
  **every** save: small atomic edits, `node --check` after each, never leave them half-written.
- The hub is purely additive in wave 1: `hub.js` builds all its DOM inside the `root` it is given and
  imports its own `hub.css`; nobody touches `index.html`, `style.css` or `main.js` before wave 2.
- Harness pages use `dev/fake_route.js` (`fakeRoute(routeId)`: a naive but shape-exact Route) until
  `src/route.js` exists; prefer the real `generateRoute` when it can be imported.
- The crag harness uses a frozen copy of the climber (`dev/_frozen/climber.js`, copied once from
  `src/climber.js`) so the rope agent's edits cannot break it.
- Screenshot scripts use `test/lib/browser.mjs` (`launch({ gpu: true })`, `startVite(port, key)`,
  `VIEWS`, `watchErrors`): an in-process Vite server on your own port, closed at the end.
- A private build for a regression check is allowed:
  `npx vite build --outDir dev/.build-<key> --emptyOutDir && DIST=dev/.build-<key>/index.html node test/e2e.mjs flow`.
  If it fails inside a file you do not own, another agent is mid-edit: retry later, do not fix it.

## 5. Gates
- Foundation: `check:gen`, `sim --check`, build, `e2e smoke` + `e2e flow` green; board screenshots
  unchanged to the eye; `git diff --stat` shows `logic.js` untouched.
- Modules: each module's node check / shots described in its brief.
- Wave 2: `node test/e2e.mjs outdoor` — hub → CRAG → route → rack → climb with the bot: clips,
  one forced rope fall caught and resumed, anchor, result, save updated; board flow still green.
- Wave 3: `sim_route --check` bands; visual shot list reviewed; perf budgets; bundle size; full `npm test`.

## 6. Budgets
Crag: ≤ 180 draw calls and ≤ 300k triangles on mid (board today: 219 / 651k), ≤ 120 / 150k on low;
one 1024 shadow map following the climber (2048 high, none on low: blob shadow); canvas textures ≤
1024 (512 low); build of a crag ≤ 300 ms and of a route face ≤ 150 ms on this Mac. Audio: ≤ 24
one-shot voices (18 mid, 10 low), ≤ 8 live oscillators, bank built one note per task off the climb.

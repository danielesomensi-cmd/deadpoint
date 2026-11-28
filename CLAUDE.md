# Deadpoint: guide for Claude Code

3D climbing game on an adjustable LED board (Kilter-style). Plain JS + three.js, built with Vite into
**one self-contained `dist/index.html`** (JS and CSS inlined). UI is English by default (`?lang=it` for
Italian, strings in `src/i18n.js`); grades are shown in French/Font only (`6a+`, `7a`). Code, comments and
commits are English. The owner (Daniele) prefers short, direct answers and hates scope creep.

## Commands

```bash
npm run dev            # Vite dev server (--host: open it from the phone on the same Wi-Fi)
npm run build          # dist/index.html (single file, base './': works on any path or from disk)
npm run check:gen      # problem generator sanity: reachability, crosses, feet
npm run sim            # balance report: 5 simulated player profiles x 400 sessions
node test/sim.mjs 250 all --check          # same, exits 1 if a profile leaves its band (CI)
node test/sim.mjs 300 all costPerM=8       # try TUNE overrides without editing code
npm run test:e2e       # build first. Real-time bot plays through problems with pointer events (no WebGL draw)
node test/e2e.mjs smoke                    # quicker: one problem, errors only
QUICK=1 DPR=0.75 node test/e2e.mjs visual mobile   # lockstep screenshots into test/shots/
npm run test:audio     # renders every sound offline, prints peak/RMS dBFS
npm test               # check:gen + sim + build + e2e flow
# Open Air (routes on rock): pure rules checks, then the browser gate (build first)
npm run check:route && npm run sim:route -- 200 --check && node test/meta_check.mjs --real && npm run check:music
npm run test:outdoor   # hub -> CRAG -> rack -> a route with a bot (clips, a rope fall, the anchor), result, save
GPU=1 npm run shots:crag | shots:rope | shots:hub      # screenshots of the outdoor modules (dev/ harness pages)
```

Headless Chromium renders WebGL in software (SwiftShader): about 2-3 fps with bloom. The visual test
runs in lockstep (fixed 1/60 s per frame) so screenshots are deterministic but slow (minutes).
Use `QUICK=1`, `DPR=0.75` and `TIER=low` to iterate faster. `flow` and `smoke` skip drawing.

## Architecture (src/)

| File | Role |
| --- | --- |
| `logic.js` | **Pure game rules**, no DOM/three. Board layout (`LAYOUT`: Kilter-like 19x18 bolt-on grid at 8" pitch, checkerboard foot chips, two kickboard rows with `kick: true`), problem generator (hands never on chips/kickboard; feet on chips, old hand holds or the kickboard), grades, `TUNE`, `Attempt` (state machine: ready → flight → hang/rest/feet/match → top/fall), `Session` (pyramid, 3 tries). Shared with the Node simulator. |
| `climber.js` | The character: stylized model from primitives + physics-lite rig. Shoulders (S) and pelvis (P) are springs + position constraints; hands/feet are effectors that tween on arcs; two-bone IK; ponytail verlet chain; face expressions drawn on canvas. Modes: `climb`, `stand`, `fall`, `hidden`. |
| `world.js` | Renderer, gym, board (tilts 20°-70°), birch panel + black steel frame, outline-driven charcoal holds with skirt and bolt (instanced per type x variant, kickboard holds in their own group), Kilter LED colours as a glow hugging the outline plus a tint on the lit hold, chalk particles, bloom, quality tiers (`high`/`mid`/`low`). |
| `game.js` | Flow (title/intro/climb/fallen/topped/over), choreography (`driveClimber`: maps the attempt state to climber targets: hand arcs, deadpoint drive, feet cut, rest shake, match), events → sound/juice, camera, HUD, FX canvas (timing rings, popups), input, perf guard. |
| `audio.js` | Procedural Web Audio: layered lo-fi score that follows the climb, foley (catch, whoosh, land, heartbeat when pumped). No samples. |
| `style.css`, `index.html` | HUD and screens. Keep the `[hidden] { display: none !important }` rule: several overlays set `display` and would otherwise cover the game. |

### Open Air (the second half: sport routes on rock, on a rope)
Design in `docs/OUTDOOR_GDD.md`, contracts in `docs/OUTDOOR_TECH.md` (read its Amendments first). The
board mode is untouched: `logic.js` is not edited, outdoor rules extend it by subclass.

| File | Role |
| --- | --- |
| `shapes.js`, `route.js`, `gear.js`, `meta.js`, `replica.js` | **Pure rules** (Node checks). Route generator + `RouteAttempt`/`RouteSession` (clips, run-outs, rope falls, links, rests), the rack → mods, the save (`deadpoint:save`) and unlocks, crux replicas for the board. |
| `venue.js` | The seam: `game.js` talks to the active venue `V` (the board adapter or the crag) and to its optional `director` hooks. |
| `crag.js`, `crag/*` | The outdoor world: rock face per route, holds/chalk/hangers, both environments, cameras (`vista`, `flyover`). |
| `rope.js` | `RopeClimber` (gear on the body, rope fall, hang, lowering, `clipPose`), `createRope`, `createBelayer`. The game always uses a `RopeClimber` (gear hidden on the board). |
| `hub.js`, `hub.css`, `i18n-outdoor.js` | Hub dock (BOARD \| CRAG), topo, rack, result card, the route HUD (rail, CLIP, LOWER, BRUSH). DOM only. |
| `audio-outdoor.js`, `audio/*` | Buffer-based music engine for the crags and the hub, ambience, rope foley. Optional at build time. |
| `outdoor.js` | **Integration**: `installOutdoor(host)` owns the save, the hub, the lazy crag/rope/belayer and the director (clip choreography, whip, anchor, lowering, cameras, HUD). |

### Conventions
- Climber and holds live in **board-local coordinates** (child of the `wall` group): x right, y up the
  board, z out of the wall. Gravity in local coords is `(0, -cos θ, sin θ)` (`climber.g`).
- The rules clock is `simT` (seconds, pauses with the game). Input timestamps are mapped onto it in
  `evTime`. Timing windows: `TUNE.win` × grade × hold type × pump; latency auto-calibrates.
- Game rules change → run `npm run sim` and keep the bands in `test/sim.mjs` (`BANDS`) green.
  Current medians: novice 6b+, casual 6c+, good 7a+, good-without-resting 7a, expert 7b, pro (near-perfect) 7c+.
- Visual change → take screenshots (`test:shots`) and look at them before committing.
- Test hooks exist only when the page is loaded with `window.__DP_TEST = true` (see `test/e2e.mjs`).

### Taps besides the main button (board only; `RouteAttempt` overrides them on rock)
- **SHAKE** is capped: a jug gives `TUNE.shakeMax` (4) shakes worth `TUNE.jugShake` each, refilled by
  the next catch; the button shows `SHAKE ×n` and goes dark at 0. (Playtest: unlimited mashing turned
  every jug into a tapping break. `shakeTap`/`shakeGap` now belong to the outdoor rests only.)
- **Bubbles**: chalk, allez, **jump** (from the first grade, up to `jumpMax` per problem) and **trick**
  (`TRICKS`: heel hook, toe hook, knee bar, drop knee; every `trickEvery` hand moves while hanging).
  A tapped trick locks a foot until the next catch: hang drain x `trickDrain`, next move x `trickCost`,
  a few points; `driveClimber` moves that foot and shifts the hips. Jump and trick bubbles live long
  and drift slowly on the first grades and shrink / speed up to 8a (`Attempt.bubbleK`). Launching
  removes both, so they must be tapped before moving.
- **Feet cut**: the big button carries a verb (`GO` / `CATCH` / `FEET!` / `MATCH`), the prompt above the
  head says `FEET OUT!` then `TAP!` on every feet cut, and the first three ever play in slow motion
  (`feetTut` in localStorage, off in tests unless `__DP_FEETTUT`).
- `GPU=1 node test/tricks_check.mjs` (build first) asserts all of this in the browser and writes
  `test/shots/tricks-*.png`.

### Timing UI (learned from playtests: the cue is the climber's body, no bar)
- The first playtest's bottom meter pulled the eye off the climber, so it is gone (no meter, no
  shrinking ring). `driveClimber` in `game.js` plays every timed move with one grammar on the
  phase p = (simT - t0) / T: **rock 1** (hips sink and push out, bottom at p = 1/3, *tic*), rebound,
  **rock 2** (deepest, p = 2/3, *tic* plus an exhale), **drive** (hand lets go, chalk puff, whoosh),
  **rise** (a parabola: hips, shoulders and hand come to rest together at p = 1, the deadpoint, *TAC*).
  The tap launches the move and is beat 0, so the count is even: tap, tic, tic, TAC (`scheduleBeats`).
- At the deadpoint: an open hand (fingers splay), a white flash on the hand (`climber.flash`/`CT.flash*`),
  a white 4-point glint with a dark outline on the target (`drawGlint`) and a weightless ponytail.
  The whoosh cuts 40 ms before the TAC. Feet cut: the legs swing out and are back on the wall at the
  deadpoint (foot flash, dust, thud). Match: same grammar, smaller.
- Hips are springs: the curve is sampled `LEAD` s ahead. `test/e2e.mjs flow` checks that the pelvis
  apex (`__DP.apexLog`) lands within 15 ms of the deadpoint (median).
- Result on the body: perfect = grip snap + 60 ms hitstop (excluded from `evTime`); too early = fist
  in the air; late = the body sinks and the hand slides off. Popups stay attached to the board.
- **Learning** (`tutorialLeft`, localStorage `deadpoint:tutorial`, 3 good/perfect catches): slow motion
  0.4x from p = 0.6 to the end of the window, the camera orbits to a 3/4 side view, on-body text
  ("1", "2" at the hips, "Tocca quando si ferma in alto", "TOCCA ORA!" above the hand). The very first
  catch freezes time on the apex until the tap (`TEACH`, off in tests unless `__DP_TEACH`).
  Latency calibration is frozen while slowed (`session.freezeCalib`).
- Never draw LEDs as rings and never use LED colours for timing cues. Timing cues are white.

## Deploy
- Push to `main` → GitHub Actions (`deploy.yml`) runs generator + balance checks, builds, publishes to
  GitHub Pages: https://danielesomensi-cmd.github.io/deadpoint/
- climbritz.app/gioco can proxy that URL through a Vercel rewrite in the climbritz repo.

## Ideas not done yet
- Pull-on animation from standing (now a short fade cut to the start holds).
- Character customization (colours, hair), more expressions visible from behind (shoulder look-back).
- Daily problem with a shared seed; leaderboard needs a backend.
- Real Kilter problems are out of scope (their database and layout are Kilter's).

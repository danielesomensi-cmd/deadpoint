# Deadpoint: Open Air — game design

The board game gets its second half: single-pitch sport routes on rock, on a rope, with a rack you
choose. **The board is training, the rock is performance**, and each feeds the other.

The thumb does the same thing everywhere: tap, tic, tic, TAC. Outdoors adds four things only:
the **clip** (a small deadpoint with a rope in your hand), the **run-out** (how far above your last
bolt you dare to climb), the **fall held by the rope** (you get back on, but the go is no longer
clean) and the **rack** (what you carry changes what the route costs).

Hard constraints: see `OUTDOOR_TECH.md` §0. Everything here is in today's playable build unless it
sits under "Later".

## 1. Core loop

- **Hub** (10 s). Two tabs: BOARD and CRAG. BOARD is today's title screen, unchanged, plus a
  "Projects" row. CRAG is the topo of a crag over a live 3D vista of it.
- **Board** (2–6 min, rules unchanged): pyramid session or the daily problem. New: every send feeds
  Power, and crux replicas of your outdoor projects are playable from the Projects row.
- **Crag** (a visit = up to 3 goes of 1–3 min): pick a route on the topo → rack up (20 s) → flyover
  → the go → result card (style stamp, high point, what unlocked).
- **Between them**: fall in a crux → "Train it on the board" → send the replica → beta pips make
  that crux kinder outside. Board sends make you stronger outside; a board session the same day
  counts as a warm-up. Route tops put their crux on the board for good.

## 2. Outdoor climbing

### 2.1 A route

A route is a long problem: the same data the board `Attempt` already plays (start, moves, stances)
plus bolts, sections and an anchor. One wall angle per route. It alternates:

- **Sequences** of 5–8 timed deadpoint moves (the game), each with its own grade (`sec.g`): the
  crux sequence is the route grade, the others 1–2 steps easier. Timing windows, flight speed and
  move cost come from the section grade, not from the route grade.
- **Links**: 2.5–3.5 m of easy ground she climbs on her own (4–6 auto-caught moves of 0.38 s). No
  input. The camera pulls back, the music breathes: this is where you see where you are. Bolts
  inside a link are clipped automatically.
- A **rest** at the end of each link: a jug (shake, as on the board), a **ledge** (no-hands rest:
  no drain, shake ×1.6) or, on tufa, a **kneebar** (a ledge if you carry the kneepad, otherwise just
  the hold it is). Each rest has a budget of energy it can give back (jug 25, kneebar 45, ledge 60)
  so nobody camps.

Energy over 12–28 moves uses the route economy `ROUTE_TUNE` (hang drain ×0.55, move cost ×0.8,
fatigue 0.07 instead of 0.22), tuned with `test/sim_route.mjs`: a clean go at your grade needs the
rests, and the rests are not enough to climb badly.

### 2.2 The clip

A bolt can be clipped from the stances `clipFirst..clipLast` (computed by the generator: from the
first stance where the upper hand is within 0.55 m below the bolt to the last one before the bolt is
at knee height).

- The **CLIP button** (bottom left, mirror of SHAKE) lights when a bolt is in reach. Tap it: she
  takes a draw from the harness, pulls up rope — tic, tic — tap again (CLIP or the main button) on
  the **click** when the gate snaps. Same grammar as a move: one tap to start, one on the TAC.
- Clip time 0.80 s; +0.15 s when the bolt is above the shoulders (a **high clip**, the first stance
  of the range); −0.15 s when the draw is already hanging; + rope weight (§3).
- While clipping she hangs on one arm: drain = the hold of the other hand × `TUNE.restDrain`. So
  **where you clip from matters**: early from a bad hold is slow and expensive, later from a jug is
  cheap, and waiting means climbing above the last bolt.
- Judged like a catch: perfect 1, good 2, sloppy 3.5 energy. A **fumble** (outside the window)
  costs 6, the bolt stays unclipped, you can try again. Falling while clipping adds 1.2 m of slack.
- **Skipping is legal.** Launch the next move instead and the bolt falls behind (`clipSkip`).
  Each skipped bolt on a go that reaches the anchor pays a boldness bonus; each one makes the next
  fall longer.

### 2.3 The fall

`fallDist = 2 × (waist above the last clipped bolt) + 0.6 slack + stretch × rope out (+1.2 while
clipping)`. Bolt at the waist: ~1.5 m. One skipped bolt: 6–8 m, a **whipper**.

- Before the first bolt is clipped, or when the fall would end within 1 m of the ground, the go
  ends on the ground (a soft landing, as on the pads; nobody gets hurt on screen).
- Otherwise the rope catches: the side camera, the swing, the belayer's jump. State `hung`: energy
  back to 70% of max, max energy −(3 + 0.5 × dist) × rope catch factor, the go is **no longer clean**.
  Main button = **BACK ON** (from the stance of the last clipped bolt); the LOWER pill ends the go.
- Falls per go: 4 on the workhorse rope, 3 on the thin one; one more and you are lowered.

### 2.4 The anchor, styles, score

The last move is the anchor jug; the final match is **clipping the chains**. The camera swings out
to the view, she is lowered.

- **ONSIGHT**: your first go ever on the route, clean. Once per route, forever. Style bonus ×3.
- **REDPOINT**: a later clean go. ×1.5. Onsight and redpoint are **ticks** (logbook).
- **WORKED**: the anchor with falls. ×0.5, no tick — but it counts as a **top**: it unlocks the next
  route and puts the crux on the board.
- Score = move points (as today) + clip points + style bonus `(400 + 150 g) × mult` + energy left
  × 4 + boldness (150 × (1 + 0.15 g) per skipped bolt, only at the anchor).
- A visit is 3 goes (the three dots of the HUD). Then the result card.

### 2.5 What stays, what goes outdoors

Chalk bubble and the belayer's "Allez!" stay (the chalk you packed changes the bubble). The JUMP
bubble does not exist on routes. The learning slow motion (first 3 good catches ever) also works on
rock, so a new player can start on the crag.

## 3. Gear — the rack

Five slots on one screen. Every choice has a felt effect and a price; three live readouts tell you
what the rack does **on this route**: weight/effort, worst fall, rests you can use.

| Slot | Item | Felt effect | Trade-off | Earned |
| --- | --- | --- | --- | --- |
| Shoes | All-round | neutral | — | start |
| | Flats | ≤10°: hang drain −12%, ledge rests ×1.2 | ≥20°: drain +8%, feet-cut window ×0.9 | first route go |
| | Talons (downturned) | ≥20°: drain −12%, feet-cut window ×1.2 | ≤10°: drain +10%, ledge rests ×0.8 | board best ≥ 6c+ or Miele topped |
| Rope | Workhorse 10.2 · 60 m | short falls (6% stretch), 4 falls per go | heavy: drain +1% per 3 m of rope out, clips +0.10 s, hard catch | start |
| | Feather 9.0 · 70 m | a third of the drag, soft catch (half the loss), reaches 31 m routes | 10% stretch (longer falls), 3 falls per go | 60 m climbed on rock |
| Quickdraws | 4–14 (stepper) | fewer = lighter (each draw carried: move cost +0.5%) | fewer than the bolts = run-outs you chose | start |
| Chalk | Block | the chalk bubble as on the board | — | start |
| | Liquid base | bonus lasts one catch more | window bonus 1.10 instead of 1.15 | 3 board sends |
| | Fine | window bonus 1.20 | lasts one catch fewer | first tick on rock |
| Extra (one) | Stick clip | bolt 1 pre-clipped: no ground-fall zone | the only extra slot | top Prima Luce, or first ground fall |
| | Kneepad | kneebars become no-hands rests | useless off tufa | Punta Sirena unlocked |
| | Brush | once per go at a rest: next 4 catches window ×1.15 | spends 10 of that rest's budget | 2 replica sends |

- Between 10° and 20° shoe effects blend linearly.
- **Rope length gates routes**: a route needs `2 × length + 4 m` of rope. Tramontana (31 m) needs the
  70 m rope; the rack screen says so.
- **Draws stay in**: once a go has hung a draw on a bolt, it stays for the rest of the visit: later
  goes clip faster and carry less. A redpoint really is easier than the onsight.
- The helmet is always on outdoors. Gear shows on the climber: harness, draws that leave the
  harness as you clip, rope colour, shoe colour, kneepad.
- No currency, no shop: `unlocked(save)` is a pure function of what you have done. Locked items say
  how they are earned.

## 4. Indoor ↔ outdoor

1. **Crux replica** (the star). Fall in a crux section → the result card offers *Train it on the
   board*. The replica is a real board problem (found among `generateProblem` seeds by matching the
   crux: hand order, reach, hold types, dynos), one grade step above the crux. Each send is a **beta
   pip** for that crux (max 3): windows ×1.05 per pip there, and tick marks appear on its holds.
2. **Power and Endurance**, bounded. Power 0–10 = distinct board grades from 6a+ up that you have
   sent. Endurance 0–10 = metres on rock / 40 + board sends / 15. On rock: move cost ×(1 − 0.01
   Power), hang drain ×(1 − 0.012 Endurance). The simulator caps the two together at one grade step.
3. **Warm-up.** Two board sends today = "Warmed up" on the rack screen: hang drain ×0.96 on rock,
   and the tap latency the board calibrated carries over to the route.
4. **Rock to board.** Every route you top leaves its crux replica in the board's Projects row as a
   named problem ("Miele · crux"), playable any time; sends there count for Power.

## 5. Content

**Val Lumera** — pale limestone above a valley, early golden light. Vertical to gently overhanging.

| Route | Grade | Length | Angle | Bolts | Timed moves | Character |
| --- | --- | --- | --- | --- | --- | --- |
| Prima Luce | 5 | 12 m | 2° | 4 | 12 | jugs and edges; teaches the clip |
| Fico Secco | 6a+ | 16 m | 6° | 6 | 16 | edges, a ledge rest |
| Miele | 6b+ | 20 m | 10° | 7 | 20 | pockets and crimps, crux in the middle |
| Dorico | 7a | 24 m | 14° | 9 | 24 | sustained, crux high, last rest a poor jug |

**Punta Sirena** — orange and grey tufa above the sea, low sun. Steep.

| Route | Grade | Length | Angle | Bolts | Timed moves | Character |
| --- | --- | --- | --- | --- | --- | --- |
| Risacca | 6c+ | 18 m | 22° | 6 | 18 | tufa pinches, one kneebar |
| Canne d'Organo | 7a+ | 24 m | 28° | 8 | 24 | two kneebars, feet cuts |
| Tramontana | 7b+ | 31 m | 34° | 10 | 28 | power endurance, a dyno crux, needs the 70 m rope |

Unlocks: Prima Luce is open from the first launch (no gate in front of the rock). Topping a route
(any style) opens the next one of its crag. Punta Sirena opens after two Val Lumera tops or a board
best of 6c+. Gear as in §3.

**Later**: Passo Granda (alpine granite, cracks), multi-angle routes and roofs, weather and time of
day, a daily route, night with a headlamp, trad placements.

## 6. Art direction — "painted light"

Stylised, not photoreal: procedural photoreal rock looks cheap; big shapes under good light look
deliberate, and they sit with the toon climber.

1. **Value and colour.** The climber and her corridor of rock are the brightest, most saturated
   thing on screen. Sun warm (`#ffcf9a`), shadows cool (blue-violet), bounce warm. Every layer
   further away is lighter, bluer and lower in contrast.
2. **Rock.** One displaced grid per route (the corridor around the line stays flat within 2 cm so the
   rig and the holds read), big masses outside it (buttresses, roofs, tufa columns), toon ramp of 4
   bands, strata, water streaks, patina, black drips, AO and sun visibility baked into vertex
   colours, a crisp terminator. Flanking rock hides the edges of the face.
3. **Holds without LEDs.** Pockets, edges, flakes, tufa ribs, slopers as sculpted rock; hand holds
   carry **chalk** (at least 2× the luminance of the rock around), footholds dark rubber. The next
   hold's chalk breathes. Timing cues stay white (glint, hand flash). Beta pips are tick marks.
4. **Sky and depth.** Gradient sky dome with sun disc and glow, slow cloud layers, 4–5 fogged ridge
   silhouettes. Val Lumera: valley floor with a river that catches the sun, terraces, cypress and
   olive trees. Punta Sirena: sea with a fresnel gradient, a glitter path under the sun, foam at the
   foot of the cliff, islands on the horizon.
5. **Life.** Trees and grass sway, swifts (Lumera) and gulls (Sirena) cross, motes drift in the sun,
   cloud shadows slide over the far wall, the rope swings, chalk hangs in the air.
6. **Light.** Raking sun with one shadow map that follows the climber; long light shafts (additive
   cards) from the sun side; bloom tuned per venue; a final grade (warm highlights, cool shadows,
   gentle vignette) on high and mid tiers.
7. **Camera.** Rear three-quarter view with the climber on a third and the landscape on the other
   two; it pulls back and widens as the run-out grows; a crane flyover before the go; a side shot
   for the whip; a half orbit at the anchor that reveals the whole view; a slow descent on lowering.
8. **The gym** gets a matching lift for little: light shafts and motes in the key light, LED spill
   on the pads, the same final grade.

## 7. Music and sound

A new engine sits beside the existing score: every instrument is synthesized **once into buffers**
(a sampler that makes its own samples), so it is light on a phone and has body on a phone speaker.

- **Gym** keeps its D minor taiko score; cues that were out of key are fixed.
- **Val Lumera — "Dorico"**: D Dorian, 84 BPM, swung. Nylon guitar (Karplus-Strong) in Travis
  picking, cajon, shaker, bass, string harmonics.
- **Punta Sirena — "Risacca"**: G major, 12/8. Kalimba and marimba (modal synthesis) in three
  against two, frame drum, fretless bass.
- **Hub — "Trailhead"**: D major, 72 BPM, one guitar; each crag you have topped at adds its
  instrument.
- **You play the tune.** Each route has its own melody generated from its moves; tic, tic, TAC lead
  into the next note of it and the catch plays it (perfect adds the third on harmonics, sloppy
  chokes it). One catch = one chord: the player sets the harmonic rhythm.
- **Adaptive**: instruments enter with height; the crux brings the full band; a run-out holds a
  suspended chord that resolves on the clip; pump filters and slows; a fall cuts the pulse and lets
  the place fill the silence; the anchor gets the cadence, lowering plays the melody backwards.
- **The place**: wind that rises with height, birds in key, cicadas at the base, the sea below
  Sirena; rope zip, gate click, draws rattling on the harness (fewer as you place them), the whip,
  the rope creak, the belayer's "Allez!" echoing off the far wall.

Full recipes, scores and targets: `dev/salvage/proposal_audio.md` (adopted for the crags and hub).

## 8. UI

Hub (BOARD | CRAG) → Topo → Rack → flyover card → climb → Result → Topo, or the board with the
replica loaded.

- **Topo**: crag switch (Val Lumera / Punta Sirena, locked state with its condition), route cards
  (name, grade, metres, angle, bolts, best style stamp, high point, beta pips).
- **Rack**: the five slots as segmented buttons and a stepper, RECOMMENDED, the three readouts,
  warnings ("rope too short", "2 bolts without a draw", "kneebars need the kneepad"), the Warmed-up
  chip, Power/Endurance.
- **HUD on a route**: the same top row and forearm bar; the grade chip shows metres; the dots count
  goes; a thin **route rail** on the left edge (a tick per bolt: clipped, skipped, pre-hung; her
  height; a bracket for the fall she would take now, red past 3 m). **CLIP** button bottom left.
  After a fall the main button reads BACK ON and a LOWER pill sits beside it.
- **Result**: style stamp, metres, clips, biggest fall, new unlocks, buttons: Go again / Train the
  crux on the board / Topo.
- English by default, Italian with `?lang=it`; onsight, redpoint, whipper, beta, kneebar stay as
  they are. No price or shop wording anywhere.

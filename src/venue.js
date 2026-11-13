// DEADPOINT — venues: the places the game is played in, behind one small interface.
// game.js never talks to a place directly: it talks to the active venue `V` (the LED board in the
// gym, or a crag). world.js keeps the one renderer, camera and composer and shows V.scene with
// V.view through world.setView(); game.js setVenue(v) does the switch.
//   boardVenue(world, holds)   the board: an adapter over createWorld(), no behaviour of its own
//   createCrag(world, opts)    the rock (src/crag.js); src/outdoor.js hangs its director on it
import { BOARD_W, BOARD_H, KICK_TOP, MAT_TOP } from './logic.js';
import { BOARD_VIEW, gripPos, footPos } from './world.js';

/**
 * A place to climb. Everything positional is in the **wall-local** frame of `wall`: x right, y up
 * along the wall, z out of it; `wall.rotation.x = deg(angle)`, overhang positive.
 * game.js reads `angle`, `origin`, `dims` and `view.fov` live, every frame.
 *
 * @typedef {Object} Venue
 * @property {'board'|'crag'} id
 * @property {import('three').Scene} scene   its own scene (lights, fog and background included)
 * @property {import('three').Group} wall    in `scene`; setVenue() makes the climber's root a child of it
 * @property {number} angle                  (getter) wall angle in degrees
 * @property {(deg: number) => void} setAngle   the board tilts; the crag ignores it (set by setRoute)
 * @property {number} origin                 world y of the wall origin (board KICK_TOP, crag 0) → climber.KICK_TOP
 * @property {{ top: number, floor: number, width: number }} dims
 *   top: wall-local y of the top of the wall (board BOARD_H, crag route.length);
 *   floor: world y of the surface she stands and lands on (board MAT_TOP, crag 0) → climber.MAT_TOP;
 *   width: metres of wall (board BOARD_W)
 * @property {(id: number) => Object} hold   hold record by id: { id, x, y, type, rot, size, ... }
 * @property {(id: number, out: import('three').Vector3) => import('three').Vector3} gripPos   where a hand sits on hold `id`
 * @property {(f: {x: number, y: number, z?: number}, out: import('three').Vector3) => import('three').Vector3} footPos   where a shoe sits on stance foot `f`
 * @property {(problem: Object, instant: boolean) => void} showProblem   mark the holds of a problem or route (board: LEDs; instant = already lit)
 * @property {(t0: number) => void} scheduleSweep   reveal the marks one by one from simT t0 (intro)
 * @property {(t: number) => void} revealAll        whatever is still hidden shows now
 * @property {(now: number, nextId: number|null, onFirstOn?: (mark: {order: number}) => void) => void} updateMarks
 *   every unpaused frame: animate the marks, pulse the next hold, report each mark as it comes on
 * @property {(posLocal: import('three').Vector3, n: number, power?: number) => void} puff   chalk or dust
 * @property {(dt: number, simT: number) => void} update   every unpaused frame, right after climber.update (dt is the scaled sim step)
 * @property {(simT: number) => void} onLand        she just hit the floor (board: the pads squash)
 * @property {(climber: Object) => void} enter      called by setVenue() once the scene is on screen and she is in `wall` (hidden)
 * @property {() => void} leave                     called by setVenue() before another venue takes over
 * @property {(tier: 'high'|'mid'|'low') => void} setQuality   adapt this venue's own scene; never touches the renderer
 * @property {VenueView} view
 * @property {Director|null} director               null on the board; set by src/outdoor.js on the crag
 */

/**
 * The look of a venue, applied by world.setView() when it becomes active.
 * @typedef {Object} VenueView
 * @property {number} exposure                       renderer.toneMappingExposure
 * @property {{ strength: number, radius: number, threshold: number }} bloom
 * @property {number} far                            camera far plane (m)
 * @property {{ portrait: number, landscape: number }} fov   base field of view in degrees
 * @property {number} [near]                         camera near plane (default 0.05)
 * @property {Object|Object[]|null} [post]           three.js passes after the bloom (linear HDR), before the output pass
 * @property {Object|null} [output]                  a pass that replaces three's OutputPass (tone-maps and encodes itself)
 * @property {Object|Object[]|null} [final]          passes after the output pass (display-referred image)
 */

/**
 * The timed action in progress, as returned by game.js activeTiming() or by Director.timing().
 * It gets the learning slow motion, tic-tic-TAC on an even count from t0 to dp, the white glint and
 * the coach overlay. `flight` and `match` also get the launch whoosh and the chalk puff.
 * @typedef {Object} TimingSource
 * @property {string} kind      'flight' | 'feet' | 'match' (board) or a director's own ('clip')
 * @property {number} key       identity of this action (usually its t0): beats and cues restart when it changes
 * @property {number} t0        tap time (simT)
 * @property {number} dp        deadpoint (simT)
 * @property {{ perfect: number, good: number, ok: number }} w   timing windows (s)
 * @property {'L'|'R'} [hand]   the hand that acts (learning camera side, "TAP NOW" above it)
 * @property {import('three').Vector3} [pos]   director kinds: wall-local spot of the glint and the label
 * @property {string} [label]   director kinds: text under the glint
 * @property {string} [sub]     director kinds: second line
 */

/**
 * Everything that only exists in one venue (outdoors: clip, rope, whip, anchor, lowering, camera,
 * route HUD) plugs into game.js through these hooks. All are optional; with `director: null` the
 * game is the board game. `fx` is always the same object (see DirectorFx).
 *
 * @typedef {Object} Director
 * @property {(A: Object) => TimingSource|null|undefined} [timing]
 *   Asked first by activeTiming() (mode 'climb', attempt not done; up to 4 times per frame, so
 *   return a cached object). A TimingSource = that is the timed action; null = nothing is timed
 *   now (silences a flight, e.g. an auto move); undefined = not mine, use the board's logic.
 * @property {(A: Object, CT: Object, climber: Object, simT: number) => void} [choreo]
 *   Every unpaused frame while there is an attempt, before climber.update(). When she is on the
 *   holds (climber.mode 'climb', game mode climb or topped) it runs last in driveClimber(): the
 *   board's targets and expression are already in CT (= climber.input), override what you need.
 *   In any other climber mode (on the rope, falling, standing) it runs alone: CT is untouched.
 * @property {(e: Object, fx: DirectorFx) => boolean|void} [onEvent]
 *   Every attempt event (the board's and any new type), before the board handles it. Return true
 *   to take it over: the board then does nothing for it. Not called in title mode.
 * @property {(e: Object, fx: DirectorFx) => boolean|void} [onFall]
 *   The `fall` event (unless onEvent took it). Return true to stage it yourself: the game only
 *   stops the rest loop and sets mode 'fallen'. The go then ends 0.85 s after she lands
 *   (climber.onLand, kind 'fall') or when you call fx.endAttempt().
 * @property {(e: Object, fx: DirectorFx) => boolean|void} [onTop]
 *   The `top` event (unless onEvent took it), after the tutorial bookkeeping. Return true to stage
 *   it yourself: the game only stops the rest loop and sets mode 'topped'; end the go with
 *   fx.endAttempt() (a tap after 0.8 s also ends it, unless onPress takes the tap).
 * @property {(mode: string, ctx: CameraCtx, focusTarget: import('three').Vector3, camDesired: import('three').Vector3) => boolean|void} [camera]
 *   Every frame (also while paused), before the board's framing of `mode`. Write the look-at point
 *   and the camera position (world coords) and return true; anything else = the board frames it.
 * @property {(A: Object|null, force: boolean, fx: DirectorFx) => {hint?: string, next?: string}|void} [hud]
 *   In updateHud(): every frame while a session exists and the mode is not title (also while
 *   paused), and on forced refreshes. The board's chips are already written. May return
 *   replacements for the hint line (text) and the next-hold chip (HTML).
 * @property {(dt: number, simT: number, fx: DirectorFx) => void} [update]
 *   Every unpaused frame, after climber.update() and venue.update(), in every mode.
 *   dt is the scaled sim step (0 in a hitstop, 0.4x in the learning slow motion).
 * @property {(t: number, fx: DirectorFx) => boolean|void} [onPress]
 *   The main button or a key (t on the simT clock), unless paused. Return true when consumed.
 * @property {(session: Object, fx: DirectorFx) => boolean|void} [over]
 *   The session is over (mode is 'over', the climb UI is hidden). Return true to run your own
 *   result flow instead of the board's result screen and jingle.
 */

/**
 * What a director's camera hook reads and may set (one object, reused every frame).
 * @typedef {Object} CameraCtx
 * @property {number} dt          real frame time (s), not scaled
 * @property {number} now         wall clock (s)
 * @property {number} simT        rules clock (s)
 * @property {boolean} portrait   aspect < 0.85
 * @property {number} aspect      width / height
 * @property {number} angle       venue.angle (degrees)
 * @property {Object|null} attempt
 * @property {TimingSource|null} timing
 * @property {boolean} learning   the learning slow motion is on (the board orbits to a 3/4 view)
 * @property {Object} climber
 * @property {import('three').PerspectiveCamera} camera
 * @property {number} fov         OUT base field of view in degrees (default venue.view.fov)
 * @property {boolean} snap       OUT true = cut: no smoothing this frame (default false)
 * @property {number} kFocus      OUT smoothing rate of the look-at point, 1/s (default 4.5)
 * @property {number} kPos        OUT smoothing rate of the camera position, 1/s (default 3)
 */

/**
 * The `fx` argument of the director hooks: the game's juice, clock and flow controls.
 * Positions are wall-local Vector3 (copied), times are simT seconds.
 * @typedef {Object} DirectorFx
 * @property {(posLocal: Object, text: string, sub: string, color: string, scale: number) => void} popup
 * @property {(big: string, small: string, color: string, dur: number) => void} toast
 * @property {(opacity: number) => void} flash          white screen flash
 * @property {(amp: number) => void} shake              camera shake (m)
 * @property {(pattern: number|number[]) => void} vibrate
 * @property {(v: number) => void} costFloat            ±energy number under the forearm bar
 * @property {() => void} warmPulse                     the warm edge glow of "Allez!"
 * @property {(key: string, anchor: Element, text: string) => void} tip   one-time callout (localStorage deadpoint:tips)
 * @property {(off: number, q: string) => void} noteTiming   a judged tap: counts toward the end of the learning slow motion
 * @property {(posLocal: Object, n: number, power?: number) => void} puff   = venue.puff
 * @property {(posLocal: Object, color: string, big?: boolean) => void} burst   expanding ring on the FX canvas
 * @property {(deg: number) => void} punch              FOV kick (a perfect catch is 2.2)
 * @property {(sec: number) => void} hitstop            time sticks (a perfect catch is 0.06)
 * @property {Object} sfx                               the Sound instance
 * @property {(sec: number, fn: () => void) => void} after   timer on simT; cleared when the attempt ends
 * @property {(fn: () => void) => void} fadeCut         fade to black, run fn at full black (0.18 s), fade back
 * @property {(e: Event|number) => number} evTime       an input event (or its timeStamp) on the simT clock
 * @property {() => void} place                         pose her on the wall at the attempt's hands and stance
 * @property {() => void} endAttempt                    the go is over (never from inside an event hook: use after(0, fn))
 * @property {string} mode                              (getter) title | intro | climb | fallen | topped | over
 * @property {number} simT                              (getter)
 * @property {boolean} paused                           (getter)
 * @property {boolean} busy                             (getter) a fade cut or the pull-on is running: input is ignored
 * @property {Object|null} attempt                      (getter)
 * @property {Object|null} session                      (getter)
 * @property {Venue} venue                              (getter) the active venue
 */

/**
 * The LED board in the gym as a venue: a thin adapter over the object returned by createWorld().
 * @param {Object} world   createWorld() result
 * @param {Object[]} holds the board (logic.js makeBoard()), the same array given to createWorld()
 * @returns {Venue}
 */
export function boardVenue(world, holds) {
  const byId = {};
  for (const h of holds) byId[h.id] = h;
  return {
    id: 'board', scene: world.scene, wall: world.wall,
    get angle() { return world.angle; },
    setAngle: (deg) => world.setAngle(deg),
    origin: KICK_TOP,
    dims: { top: BOARD_H, floor: MAT_TOP, width: BOARD_W },
    hold: (id) => byId[id],
    gripPos: (id, out) => gripPos(byId[id], out),
    footPos,
    showProblem: world.lightProblem, scheduleSweep: world.scheduleSweep, revealAll: world.revealAll,
    updateMarks: world.updateLit,
    puff: world.puff,
    update(dt, simT) { world.updateChalk(dt); world.updatePads(simT); },
    onLand: world.padHit,
    enter() {}, leave() {}, // the gym is always built: nothing to wake up or put away
    setQuality() {},        // world.setQuality() already adapts the gym (shadow map, LED gain) with the renderer
    view: {
      exposure: BOARD_VIEW.exposure, bloom: { ...BOARD_VIEW.bloom }, near: BOARD_VIEW.near, far: BOARD_VIEW.far,
      fov: { portrait: 60, landscape: 50 },
    },
    director: null,
  };
}

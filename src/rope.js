// DEADPOINT: Open Air — the rope and everything that hangs on it.
//   RopeClimber    the climber with visible gear (helmet, harness, quickdraws on the gear loops,
//                  shoes per model, kneepad, brush, the knot), a lead fall held by the rope, the
//                  hanging pose, lowering, and the clipping pose helper
//   createRope     quickdraws at the bolts and the rope from the belayer through the clipped draws
//                  to the tie-in: taut spans below, one verlet span that carries the slack, the
//                  bight she pulls up to clip and the whip of a fall
//   createBelayer  a second figure at the base: holds the rope, looks up, hops on a catch, cheers
// Everything lives in wall-local coordinates like the climber (x right, y up the wall, z out of the
// rock); gravity there is climber.g = (0, -cos θ, sin θ). Rules decide how far a fall is
// (src/route.js); this file only plays it.
import * as THREE from 'three';
import { Climber, BODY, KIT } from './climber.js';

const V3 = THREE.Vector3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const G = 9.81;
const ARM_MAX = (BODY.ARM1 + BODY.ARM2) * 0.985;
const LEG_MAX = (BODY.LEG1 + BODY.LEG2) * 0.985;
const SIDES = ['L', 'R'];
const { orthoNormal, quatFromBasis, ik } = KIT;

// ---------- looks ----------
// Gear colours are chosen against warm rock (pale limestone, orange tufa) AND against sky and sea
// (the whip is shot from the side): nothing here is as bright as the chalked hands, which carry the
// timing. Rope and shoes are the player's choice, so each id has its own unmistakable colour pair.
export const GEAR_LOOK = {
  shoes: { // body, rand (toe and heel: it also carries the feet flash), sole, strap; toe = extra downturn (rad)
    allround: { shoe: '#1c1d22', rand: '#d8343c', sole: '#0f1013', strap: '#f4f1ea', toe: 0, heel: 1 },
    flats: { shoe: '#c88f3a', rand: '#2c6456', sole: '#1c1511', strap: '#efe6d2', toe: -0.16, heel: 0.94 },
    talons: { shoe: '#17181c', rand: '#f0cf1c', sole: '#0c0c0e', strap: '#f0cf1c', toe: 0.3, heel: 1.14 },
  },
  rope: { // two-colour weave; radius is the drawn one (a real 10 mm rope would be a hairline on a phone)
    workhorse: { color: '#16b39a', color2: '#f3ecd4', radius: 0.0125 },
    feather: { color: '#ff4f93', color2: '#e9ff5c', radius: 0.0105 },
  },
  helmet: { shell: '#3a9fe6', stripe: '#f3ead6', dark: '#20242c' },
  harness: { web: '#2b2f3a', trim: '#ffb02e', loop: '#ffb02e' },
  draw: { steel: '#cdd2da', sling: '#ffae1a' },
  kneepad: { pad: '#e0ac45', rubber: '#1d1b1a' },
  brush: { handle: '#16b39a', bristle: '#f1e6c8' },
};
const ROPE_DEFAULT = GEAR_LOOK.rope.workhorse;

// ---------- gear geometry (static parts are merged per attachment and coloured per vertex) ----------
const _c = new THREE.Color();
function colored(geo, hex) {
  _c.set(hex);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
const _m4 = new THREE.Matrix4();
// place a geometry with its local axes on (x, y, z) at p
function oriented(geo, x, y, z, p) { geo.applyMatrix4(_m4.makeBasis(x, y, z).setPosition(p)); return geo; }
const gearMat = (kit, rim = 0.26) => kit.addRim(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: kit.RAMP }), rim);

// A quickdraw hanging along -y from its origin (hanger eye or gear loop): bolt-side carabiner,
// dogbone sling, rope-side carabiner turned a quarter. The rope runs through the point (0, -DRAW_LEN, 0).
// Wire and sling are drawn about 1.5x thicker than life so a draw still reads at 5 m on a phone.
export const DRAW_LEN = 0.222;
function quickdrawGeo(kit, L = GEAR_LOOK.draw) {
  const bin = () => { const g = new THREE.TorusGeometry(0.027, 0.0065, 6, 14); g.scale(0.7, 1.15, 1); return g; };
  return kit.merge([
    colored(kit.baked(bin(), { p: [0, -0.034, 0] }), L.steel),
    colored(kit.baked(new THREE.BoxGeometry(0.024, 0.105, 0.009), { p: [0, -0.115, 0] }), L.sling),
    colored(kit.baked(bin(), { p: [0, -0.196, 0], r: [0, Math.PI / 2, 0] }), L.steel),
  ]);
}

// Helmet in head space (+z is the face): dome lower at the nape and higher over the brow, a closed
// underside (the camera is often below her), a rim band, a pale centre ridge and dark vents that
// read from behind, a rear dial and a chin strap.
function helmetGeo(kit, L = GEAR_LOOK.helmet) {
  const R = 0.146, TH = Math.PI * 0.54, rimR = R * Math.sin(TH), rimY = R * Math.cos(TH);
  const parts = [colored(new THREE.SphereGeometry(R, 28, 12, 0, Math.PI * 2, 0, TH), L.shell)];
  const under = new THREE.RingGeometry(0.108, rimR, 28); under.rotateX(Math.PI / 2); under.translate(0, rimY, 0);
  parts.push(colored(under, L.dark));
  const band = new THREE.TorusGeometry(rimR, 0.0085, 6, 28); band.rotateX(Math.PI / 2); band.translate(0, rimY + 0.004, 0);
  parts.push(colored(band, L.dark));
  const stripe = new THREE.TorusGeometry(R + 0.001, 0.006, 5, 18, Math.PI * 0.88);
  stripe.rotateZ(Math.PI * 0.06); stripe.rotateY(-Math.PI / 2); stripe.scale(2.9, 1, 1);
  parts.push(colored(stripe, L.stripe));
  const d = new V3(), t = new V3(), x = new V3();
  for (const sx of [-1, 1]) for (const ph of [0.3, 0.5, 0.7]) {
    const a = Math.PI * ph, off = 0.4 * sx; // along the front-back meridian, then off to the side
    d.set(Math.sin(off), Math.sin(a) * Math.cos(off), Math.cos(a) * Math.cos(off)).normalize();
    t.set(0, Math.cos(a), -Math.sin(a)); orthoNormal(t, t, d); x.crossVectors(d, t);
    const v = new THREE.SphereGeometry(1, 8, 6); v.scale(0.0105, 0.006, 0.027);
    parts.push(colored(oriented(v, x, d, t, d.clone().multiplyScalar(R - 0.0015)), L.dark));
  }
  const dome = kit.merge(parts);
  dome.scale(1, 0.9, 1.1); dome.rotateX(-0.22); dome.translate(0, 0.045, -0.004);
  const dial = colored(kit.baked(new THREE.CylinderGeometry(0.019, 0.019, 0.014, 10), { p: [0, -0.022, -0.146], r: [Math.PI / 2, 0, 0] }), L.dark);
  const chin = new THREE.TorusGeometry(0.1265, 0.0055, 4, 18, Math.PI); chin.rotateZ(Math.PI); chin.scale(1, 1.04, 1); chin.rotateX(-0.3); chin.translate(0, 0.012, 0.012);
  return kit.merge([dome, dial, colored(chin, L.dark)]);
}

// Harness on the pelvis (pelvis space: y up the spine, -z the belly): waist belt with a trim line,
// the belay loop in front, two gear loops per side.
const TIE_UP = 0.1, TIE_FWD = 0.152;   // tie-in point in pelvis space (through the belay loop)
const BELT_R = 0.1425, BELT_Z = 0.8, BELT_Y = 0.171;
function harnessGeo(kit, L = GEAR_LOOK.harness) {
  const parts = [colored(kit.latheGeo([[0.117, 0.141], [0.136, 0.147], [BELT_R - 0.001, BELT_Y], [0.136, 0.195], [0.117, 0.201]], BELT_Z, 32), L.web)];
  const trim = new THREE.TorusGeometry(BELT_R, 0.0045, 4, 32); trim.rotateX(Math.PI / 2); trim.scale(1, 1, BELT_Z); trim.translate(0, BELT_Y, 0);
  parts.push(colored(trim, L.trim));
  const loop = new THREE.TorusGeometry(0.03, 0.0078, 5, 14); loop.rotateY(Math.PI / 2); loop.scale(1, 1.3, 1); loop.translate(0, 0.112, -0.129);
  parts.push(colored(loop, L.loop));
  for (const sx of [-1, 1]) for (const [ang, w] of [[1.05, 0.05], [2.05, 0.046]]) {
    const u = new THREE.TorusGeometry(w, 0.0042, 4, 10, Math.PI); u.rotateZ(Math.PI); // the lower half: a "U"
    const tx = BELT_R * Math.cos(ang) * sx, tz = BELT_R * BELT_Z * Math.sin(ang);       // tangent of the belt ellipse
    parts.push(colored(kit.baked(u, { p: [sx * BELT_R * Math.sin(ang), 0.15, -BELT_R * BELT_Z * Math.cos(ang)], r: [0, Math.atan2(-tz, tx), 0] }), L.trim));
  }
  return kit.merge(parts);
}
// one leg loop around local y (the thigh), buckle at -z
function legLoopGeo(kit, L = GEAR_LOOK.harness) {
  const band = new THREE.TorusGeometry(0.086, 0.0105, 5, 20); band.rotateX(Math.PI / 2); band.scale(1, 1.9, 1);
  const edge = new THREE.TorusGeometry(0.0885, 0.0035, 4, 20); edge.rotateX(Math.PI / 2); edge.translate(0, 0.014, 0);
  const buckle = new THREE.BoxGeometry(0.03, 0.028, 0.01); buckle.translate(0, 0, -0.098);
  return kit.merge([colored(band, L.web), colored(edge, L.trim), colored(buckle, L.trim)]);
}
// the figure-eight at the tie-in: a lump in the rope colour (its material colour follows the rope)
function knotGeo(kit) {
  const a = new THREE.SphereGeometry(0.021, 10, 8); a.scale(0.9, 1.25, 0.9);
  const b = new THREE.TorusGeometry(0.016, 0.0085, 5, 10); b.rotateY(Math.PI / 2); b.translate(0, 0.026, 0.004);
  const tail = kit.limbGeo(0.0085, 0.007, 0.05, 6); tail.rotateZ(2.5); tail.translate(0.006, -0.01, 0);
  return kit.merge([a, b, tail]);
}
// brush in the holder of the chalk bag (bag space: the bag is a cylinder around y)
function brushGeo(kit, L = GEAR_LOOK.brush) {
  return kit.merge([
    colored(kit.baked(new THREE.BoxGeometry(0.014, 0.13, 0.009), { p: [0.062, -0.012, 0.012], r: [0, 0, -0.1] }), L.handle),
    colored(kit.baked(new THREE.BoxGeometry(0.02, 0.036, 0.016), { p: [0.069, 0.066, 0.012], r: [0, 0, -0.1] }), L.bristle),
  ]);
}

// scratch
const _a = new V3(), _b = new V3(), _d = new V3(), _e = new V3(), _f = new V3(), _g = new V3(), _h = new V3();
const _bx = new V3(), _bz = new V3(), _ru = new V3(), _tp = new V3(), _sh = new V3(), _hp = new V3(), _t = new V3(), _acc = new V3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s3 = new V3(1, 1, 1);
const _X = new V3(1, 0, 0), _Y = new V3(0, 1, 0), _nY = new V3(0, -1, 0), _Z = new V3(0, 0, 1);
const finite = (v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

// ---------- tuning of the rope fall ----------
const SOLE_Z = 0.085;   // ankle height off the rock with the sole flat on it
const Z_REACH = 0.86;   // pelvis farther out than this: the feet cannot reach the rock, she hangs free
const Z_MIN = 0.24;     // the pelvis never gets closer to the rock than this
const Z_FREE = 0.3;     // ... and during the free fall the body stays this clear of it
const GROUND_CLEAR = 0.55; // pelvis above the landing surface while on the rope (m)
const T_SOFT = 0.14;    // no catch stops her in less than this (s): braking may start before the rope is straight
const RECOIL = 0.2;     // share of the peak stretch the rope gives back
const T_RECOIL = 0.16;
const LEG_K = 60, LEG_C = 14; // legs on the rock: spring to the stand-off, damping only while moving in
const STAND_H = 0.93;   // lowering: pelvis height at which she stands up

// A limb end that lives in the frame of its root joint (shoulder or hip): it follows the pose target
// with a spring and lags behind the accelerations of the body, so the jolt of the catch throws arms
// and legs for a moment. Sub-stepped: stable through frame spikes.
function limbSpring(L, target, acc, dt, k, c, lag) {
  let n = Math.max(1, Math.ceil(dt * 120));
  const h = dt / n, dk = Math.exp(-c * h);
  for (; n > 0; n--) {
    L.v.x = (L.v.x + ((target.x - L.r.x) * k - acc.x * lag) * h) * dk;
    L.v.y = (L.v.y + ((target.y - L.r.y) * k - acc.y * lag) * h) * dk;
    L.v.z = (L.v.z + ((target.z - L.r.z) * k - acc.z * lag) * h) * dk;
    L.r.x += L.v.x * h; L.r.y += L.v.y * h; L.r.z += L.v.z * h;
  }
}

// =====================================================================
export class RopeClimber extends Climber {
  constructor(parent, opts = {}) {
    super(parent, opts);
    this.kit = opts.kit || KIT;
    this.gearLook = { ...GEAR_LOOK, ...(opts.gearLook || {}) }; // per figure: the belayer wears another helmet
    this.ropeSt = null;          // rope state while falling on / hanging from the rope (see fall, hangOn)
    this.onCatch = null;         // (dist): the rope comes tight; dist = metres fallen so far
    this.onBrace = null;         // (speed, posLocal): the feet meet the rock after the swing
    this.onSettle = null;        // (): the swing has died, mode is now 'hang'
    this.onGround = null;        // (): lowered all the way, mode is now 'stand'
    this._tie = new V3();
    this.ropeDir = new V3(0, 1, 0); // direction the rope leaves the knot (createRope writes it when attached)
    this.gear = null; this.gp = null;
    this.draws = { n: 0, L: 0, R: 0, slots: 4 };
    this.rack = { dir: new V3(0, -1, 0), vel: new V3() };
    const mk = () => ({ r: new V3(), v: new V3() });
    this.limb = { HL: mk(), HR: mk(), FL: mk(), FR: mk() };
    this.foot = { L: { planted: false, plant: new V3(), t: -9 }, R: { planted: false, plant: new V3(), t: -9 } };
    this.rp = { aL: new V3(-0.5, -0.6, 0.5), aR: new V3(0.5, -0.6, 0.5), lL: new V3(-0.3, 0.6, 0.5), lR: new V3(0.3, 0.6, 0.5) };
    this.pvPrev = new V3(); this.pAcc = new V3();
    this.ropeHand = { L: 0, R: 0 };  // 0..1: this hand is closed around the rope
    this.clipSt = { stamp: -1, side: 'R', held: false };
    this.frameDt = 1 / 60;
    this._R = { A: new V3() };
    this._F = { kind: 'rope', rope: true, landed: false, landT: 0, t0: 0, up: new V3(0, 1, 0), right: new V3(1, 0, 0), targetUp: new V3(0, 1, 0), upV: new V3(), yaw: 0, yawV: 0 };
    this._stepCb = (e) => { if (this.onStep) this.onStep(e); };
  }

  // on the rope: falling on it, or hanging from it
  get roped() { return this.ropeSt !== null && (this.mode === 'hang' || (this.mode === 'fall' && !!this.fallSt && this.fallSt.rope === true)); }
  // the tie-in point (wall-local): valid after update(), place*(), fall() and hangOn()
  get tie() { return this._tie; }
  // true once the swing has died down and she sits in the harness
  get settled() { return this.mode === 'hang' && this.ropeSt !== null; }
  // pelvis height above the landing surface (m)
  get height() { return this.worldY(this.P) - this.MAT_TOP; }
  tieOf(out, P, up, back) { return out.copy(P).addScaledVector(up, TIE_UP).addScaledVector(back, -TIE_FWD); }
  syncTie() {
    const up = _a.subVectors(this.S, this.P); if (up.lengthSq() < 1e-8) up.copy(this.wup); up.normalize();
    const right = orthoNormal(_b, this.shAxis, up), back = _d.crossVectors(right, up).normalize();
    this.tieOf(this._tie, this.P, up, back);
  }

  // every other way of posing the body ends the rope state
  placeClimbing(inp) { this.ropeSt = null; super.placeClimbing(inp); this.syncTie(); }
  placeStanding(mid) { this.ropeSt = null; super.placeStanding(mid); this.syncTie(); }
  standFromHere(mid, cheer) { this.ropeSt = null; super.standFromHere(mid, cheer); }
  beginClimb() { this.ropeSt = null; super.beginClimb(); }
  hide() { this.ropeSt = null; super.hide(); }

  // ------------------------------------------------------------ the fall held by the rope
  // fall('rope', extraVel, { anchor, len, stretch })
  //   anchor   wall-local point the rope runs through (the rope-side carabiner of the last clipped
  //            draw: createRope().gate(i))
  //   len      rope between that point and the tie-in when it comes tight (m). Default: the distance
  //            now + 0.6 m of slack, i.e. the free fall of the rules (2 x height above the draw + slack)
  //   stretch  how far the rope gives at the bottom of the catch, as a fraction of `len`: the tie-in
  //            never gets farther than len * (1 + stretch) from the anchor and comes to rest a little
  //            short of that. To play the rules' `stretch x rope out`, pass mods.stretch * ropeOut / len
  //            (see ropeSpec()). A bigger value is a softer, longer catch.
  // Any other kind is the board fall of Climber.
  fall(kind, extraVel, rope) {
    if (kind !== 'rope' || !rope || !rope.anchor) { this.ropeSt = null; return super.fall(kind, extraVel); }
    const F = this.startRopeState();
    this.mode = 'fall';
    this.Pv.multiplyScalar(0.4).addScaledVector(this.n, 0.7);
    if (extraVel) this.Pv.add(extraVel);
    this.Sv.copy(this.Pv);
    const R = this.ropeSt;
    R.A.copy(rope.anchor);
    const right = orthoNormal(_b, F.right, F.up), back = _d.crossVectors(right, F.up).normalize();
    const d = this.tieOf(this._tie, this.P, F.up, back).distanceTo(R.A);
    // the rope cannot be shorter than the distance it spans now
    R.len = Math.max(0.3, d, Number.isFinite(rope.len) ? rope.len : d + 0.6);
    R.stretch = clamp(Number.isFinite(rope.stretch) ? rope.stretch : 0.08, 0, 1.5);
    R.X = R.len * R.stretch;
    for (const s of SIDES) this.E['H' + s].vel.set(0, 0, 0);
    return undefined;
  }
  // common start of fall('rope') and hangOn(): rope state + torso state from the current pose
  startRopeState() {
    const F = this.fallSt = this._F, R = this.ropeSt = this._R;
    this.root.visible = true;
    F.landed = false; F.landT = 0; F.t0 = this.now;
    F.up.subVectors(this.S, this.P); if (F.up.lengthSq() < 1e-8) F.up.copy(this.wup); F.up.normalize();
    orthoNormal(F.right, this.shAxis, F.up);
    F.upV.set(0, 0, 0); F.yaw = Math.atan2(-F.right.z, F.right.x); F.yawV = 0;
    Object.assign(R, {
      len: 1, stretch: 0, X: 0, caught: false, fixed: false, pre: false, quiet: false,
      t: 0, tc: 0, v0: 0, d0: 0, peak: 0, Ts: 0.1, Lm: 0, LmV: 0, Lh: 0, lowerV: 0, lowerT: -9,
      calm: 0, zb: 0.5, y0: this.worldY(this.P), braced: false, willBrace: false, hangT: 0, since: 0, hit: false,
    });
    // limbs start where they are, in the frame of their root joint
    const right = orthoNormal(_b, F.right, F.up);
    for (const s of SIDES) {
      const sg = s === 'L' ? -1 : 1;
      this.limb['H' + s].r.copy(this.E['H' + s].pos).sub(this.S).addScaledVector(right, -sg * BODY.SHW);
      this.limb['F' + s].r.copy(this.E['F' + s].pos).sub(this.P).addScaledVector(right, -sg * BODY.HIPW);
      this.limb['H' + s].v.set(0, 0, 0); this.limb['F' + s].v.set(0, 0, 0);
      this.foot[s].planted = false; this.foot[s].t = -9;
      this.ropeHand[s] = 0;
    }
    this.rp.aL.copy(this.pole.aL); this.rp.aR.copy(this.pole.aR); this.rp.lL.copy(this.pole.lL); this.rp.lR.copy(this.pole.lR);
    this.pvPrev.copy(this.Pv);
    return F;
  }

  // instant hanging pose on `len` metres of rope below `anchor` (mode 'hang'): for a cut to "hung",
  // or the start of the lowering from the chains
  hangOn(anchor, len) {
    const F = this.startRopeState(), R = this.ropeSt;
    this.mode = 'hang';
    R.A.copy(anchor);
    R.len = R.Lh = R.Lm = Math.max(0.35, len); R.caught = true; R.fixed = true; R.pre = true; R.quiet = true;
    // start on the plumb line, facing the rock, then let the same physics find the rest pose
    F.up.copy(this.wup).addScaledVector(this.awayH, 0.3).normalize();
    F.right.set(1, 0, 0); F.yaw = 0;
    this.P.copy(R.A).addScaledVector(this.g, R.Lh).addScaledVector(F.up, -TIE_UP).addScaledVector(this.n, TIE_FWD);
    this.Pv.set(0, 0, 0);
    this.setupBrace();
    for (let i = 0; i < 420; i++) this.stepRope(1 / 120);
    this.Pv.set(0, 0, 0); this.Sv.set(0, 0, 0); this.pvPrev.set(0, 0, 0);
    R.pre = false; R.quiet = false; R.calm = 1; R.hangT = R.t;
    this.snapRopeLimbs();
    this.syncTie();
    this.resetTail();
  }

  // while hanging: pay out `dy` metres of rope (lowering; negative takes in). The feet walk down the
  // rock when it is in reach. Returns false once she stands on the ground (mode 'stand', onGround).
  lowerBy(dy) {
    const R = this.ropeSt;
    if (!R || this.mode !== 'hang' || !Number.isFinite(dy)) return this.mode === 'hang';
    if (!R.fixed) { R.fixed = true; R.Lh = R.Lm; }
    R.Lh = Math.max(0.35, R.Lh + dy);
    R.lowerT = this.now;
    R.lowerV += (dy / Math.max(this.frameDt, 1 / 240) - R.lowerV) * 0.35;
    const hgt = this.height;
    if (dy > 0 && hgt <= STAND_H) {
      this.standFromHere(_a.copy(this.P).addScaledVector(this.wup, -hgt), false);
      if (this.onGround) this.onGround();
      return false;
    }
    return true;
  }

  // where the legs will hold her off the rock, and whether the rock is in reach at all at rest
  setupBrace() {
    const R = this.ropeSt;
    const L = R.fixed ? R.Lh : R.len + R.X * (1 - RECOIL);
    const zPlumb = R.A.z + L * this.g.z + TIE_FWD;      // pelvis z on the plumb line under the anchor
    R.willBrace = zPlumb < Z_REACH;
    R.zb = clamp(Math.min(0.5, R.A.z + 0.42 * L + TIE_FWD), 0.3, 0.5);
  }

  step(h) {
    if (this.roped) this.stepRope(h);
    else super.step(h);
  }

  // One substep on the rope. The pelvis is a point mass under gravity; the tie-in (a fixed offset
  // in front of it) may not get farther from the anchor than the rope allows right now: a
  // position-based pendulum. The allowed length is a schedule, not a spring: from the catch it
  // grows to the peak stretch with a constant deceleration, then gives back a share of it. That
  // is stable at any frame rate and the catch lasts as long as it should.
  stepRope(h) {
    const R = this.ropeSt, F = this.fallSt, P = this.P, v = this.Pv, g = this.g;
    R.t += h;
    if (R.caught) R.since += h;
    // --- torso: a unit vector on a damped spring (the catch kicks it backwards)
    const up = F.up;
    let right = orthoNormal(_bx, F.right, up), back = _bz.crossVectors(right, up).normalize();
    const T = this.tieOf(_tp, P, up, back);
    const ru = _ru.subVectors(R.A, T);
    let d = ru.length(); if (d < 1e-6) { ru.copy(this.wup); d = 1e-6; } else ru.divideScalar(d);
    if (R.caught) {
      // sitting in the harness: leaning back from the rope, more when hanging free
      orthoNormal(_e, this.awayH, ru);
      const lean = R.braced ? 0.34 : 0.44;
      F.targetUp.copy(ru).multiplyScalar(Math.cos(lean)).addScaledVector(_e, Math.sin(lean));
    } else F.targetUp.copy(this.wup).addScaledVector(this.awayH, 0.1).normalize();
    const kU = R.caught ? 60 : 70, cU = 9;
    F.upV.addScaledVector(_e.subVectors(F.targetUp, up), kU * h).addScaledVector(F.upV, -cU * h);
    up.addScaledVector(F.upV, h).normalize();
    F.upV.addScaledVector(up, -F.upV.dot(up));
    // yaw: back to facing the rock; hanging free she keeps turning a little
    const yawT = R.caught && !R.braced && !R.pre ? 0.14 * Math.sin(R.t * 0.55) : 0;
    F.yawV += ((yawT - F.yaw) * 12 - F.yawV * 2.4) * h;
    F.yaw = clamp(F.yaw + F.yawV * h, -0.9, 0.9);
    F.right.set(Math.cos(F.yaw), 0, -Math.sin(F.yaw));
    right = orthoNormal(_bx, F.right, up); back = _bz.crossVectors(right, up).normalize();
    const o = _g.copy(up).multiplyScalar(TIE_UP).addScaledVector(back, -TIE_FWD); // pelvis -> tie-in

    // --- forces
    v.addScaledVector(g, G * h);
    if (R.caught) {
      const braced = R.pre ? P.z < Z_REACH && R.willBrace : this.foot.L.planted || this.foot.R.planted;
      R.braced = braced;
      if (braced) {
        // legs: hold her at the stand-off, soak up the swing-in, never pull
        let a = 0;
        if (P.z < R.zb) a += LEG_K * (R.zb - P.z);
        if (v.z < 0) a -= LEG_C * v.z;
        v.z += Math.min(a, 120) * h;
        v.x *= Math.exp(-3 * h); // the feet do not slide
      }
      // the swing dies: air and the rope over the carabiner first, then she steadies herself
      const c = R.pre ? 6 : this.mode === 'hang' ? 1.6 : 0.45 + 4.2 * smoothstep((R.since - 0.9) / 1.1);
      const vAlong = v.dot(ru), k = Math.exp(-c * h);
      v.multiplyScalar(k).addScaledVector(ru, vAlong * (1 - k)); // only across the rope
      // a slight sway while she hangs (never a dead-still puppet)
      if (this.mode === 'hang' && !R.pre) v.x += (0.12 * Math.sin(R.t * 0.83) + 0.07 * Math.sin(R.t * 1.71 + 1)) * h;
    } else v.multiplyScalar(Math.exp(-0.06 * h));
    P.addScaledVector(v, h);

    // --- the rock
    const zMin = R.caught ? Z_MIN : Z_FREE;
    if (P.z < zMin) { P.z = zMin; if (v.z < 0) v.z = 0; }

    // --- the rope
    T.copy(P).add(o);
    ru.subVectors(T, R.A); // from here on: pointing from the anchor to her
    d = ru.length(); if (d < 1e-6) { ru.copy(g); d = 1e-6; } else ru.divideScalar(d);
    const vr = v.dot(ru);
    if (!R.caught) {
      // braking may start a little before the rope is straight (draws lift, the belayer is pulled):
      // enough distance to spend T_SOFT on it, never more than the fall has rope for
      const B = Math.max(R.X, Math.min(0.45 * R.len, Math.max(vr, 0) * T_SOFT * 0.5));
      if (vr > 0 && d >= R.len + R.X - B) {
        R.caught = true; R.tc = 0; R.v0 = Math.max(vr, 0.6); R.d0 = d;
        R.peak = Math.max(R.len + R.X, d);
        R.Ts = clamp(2 * (R.peak - d) / R.v0, 0.03, 0.5);
        this.setupBrace();
        // the harness stops the hips, the shoulders keep going: the torso whips back, she turns a little
        orthoNormal(_e, this.awayH, up);
        F.upV.addScaledVector(_e, 0.9 + 0.22 * Math.min(R.v0, 10));
        F.yawV += (R.A.x >= P.x ? 1 : -1) * 0.9;
        this.setExpr('effort');
        if (this.onCatch && !R.quiet) this.onCatch(Math.max(0, R.y0 - this.worldY(P)));
      }
    }
    if (R.caught) {
      if (R.fixed) {
        R.Lm = R.Lh;
        if (this.now - R.lowerT > 0.12) R.lowerV = 0;
        R.LmV = R.lowerV;
      } else {
        R.tc += h;
        if (R.tc <= R.Ts) {
          const u = R.tc / R.Ts;
          R.Lm = R.d0 + (R.peak - R.d0) * (2 * u - u * u);
          R.LmV = (2 * (R.peak - R.d0) / R.Ts) * (1 - u);
        } else {
          const s = (R.tc - R.Ts) / T_RECOIL, rest = R.len + R.X * (1 - RECOIL), e = Math.exp(-s);
          R.Lm = rest + (R.peak - rest) * (1 + s) * e;
          R.LmV = -(R.peak - rest) * s * e / T_RECOIL;
          if (s > 9) { R.fixed = true; R.Lh = rest; }
        }
      }
      if (d > R.Lm) {
        P.addScaledVector(ru, R.Lm - d);
        if (vr > R.LmV) v.addScaledVector(ru, R.LmV - vr);
      }
    }

    // --- the ground (rules never let a rope fall end there: this is only a guard)
    const low = this.MAT_TOP + GROUND_CLEAR - this.worldY(P);
    if (low > 0) { P.addScaledVector(this.wup, low); const vd = v.dot(this.wup); if (vd < 0) v.addScaledVector(this.wup, -vd); }

    // --- settled?
    if (R.caught) {
      R.calm = v.lengthSq() < 0.0625 && (R.fixed || R.tc > R.Ts + 0.2) ? R.calm + h : 0;
      if (this.mode === 'fall' && (R.calm > 0.25 || R.since > 2.6)) {
        this.mode = 'hang'; F.landed = true; F.landT = this.now; R.hangT = R.t; R.calm = Math.max(R.calm, 0.25);
        this.setExpr('rest');
        if (this.onSettle && !R.quiet) this.onSettle();
      }
    }
    this.S.copy(P).addScaledVector(up, BODY.TORSO);
    this.Sv.copy(v);
  }

  // ------------------------------------------------------------ pose on the rope
  solvePose(dt) {
    this.frameDt = dt;
    // pelvis acceleration: limbs and the rack lag behind it (clamped: a hard catch is tens of g for an instant)
    if (dt > 1e-5) {
      _acc.subVectors(this.Pv, this.pvPrev).divideScalar(dt);
      const l = _acc.length();
      if (l > 60) _acc.multiplyScalar(60 / l);
      this.pAcc.lerp(_acc, 0.6);
    }
    this.pvPrev.copy(this.Pv);
    const roped = this.roped;
    if (roped) this.poseRope(dt);
    super.solvePose(dt);
    if (roped) this.finishRopePose(dt);
  }
  // where a hand holds the rope above the knot, in the frame of its shoulder
  ropeGrip(s, T, ru, d, back, right, sh, out) {
    const dh = Math.min(Math.max(d - 0.06, 0.08), s === 'L' ? 0.33 : 0.47);
    return out.copy(T).addScaledVector(ru, dh).addScaledVector(back, 0.05).addScaledVector(right, s === 'L' ? -0.012 : 0.012).sub(sh);
  }
  // where a foot wants to stand on the rock: beside and below its hip (further below while she is lowered)
  footIdeal(s, hip, lowering, out) {
    return out.set(hip.x + (s === 'L' ? -0.15 : 0.15), hip.y - (lowering ? 0.36 : 0.16) + (s === 'L' ? 0.03 : -0.03), SOLE_Z);
  }
  // a foot in the air, in the frame of its hip: knees ready in the fall, legs out to meet the rock
  // after the catch, a seated dangle when the rock is out of reach
  footAir(s, R, up, back, right, out) {
    const sg = s === 'L' ? -1 : 1;
    if (!R.caught) return out.copy(up).multiplyScalar(-0.6).addScaledVector(back, -0.2).addScaledVector(right, sg * 0.11);
    if (R.willBrace) return out.copy(up).multiplyScalar(-0.3).addScaledVector(back, -0.66).addScaledVector(right, sg * 0.15);
    const sw = 0.03 * Math.sin(R.t * 1.3 + sg);
    return out.copy(up).multiplyScalar(-0.43 + sw).addScaledVector(back, -0.33 - sw).addScaledVector(right, sg * 0.11);
  }
  // hands and feet for this frame (before the IK of Climber.solvePose)
  poseRope(dt) {
    const R = this.ropeSt, F = this.fallSt, E = this.E, P = this.P, S = this.S, now = this.now, acc = this.pAcc;
    const up = F.up, right = orthoNormal(_bx, F.right, up), back = _bz.crossVectors(right, up).normalize();
    const T = this.tieOf(_tp, P, up, back);
    this._tie.copy(T); // on the rope the tie-in is the one the physics holds (the drawn hips may twist a little)
    const ru = _ru.subVectors(R.A, T); // up the rope
    let d = ru.length(); if (d < 1e-6) { ru.copy(up); d = 1e-6; } else ru.divideScalar(d);
    const canBrace = R.caught && R.willBrace && P.z < Z_REACH;
    const lowering = R.fixed && now - R.lowerT < 0.15 && R.lowerV > 0.05;
    const onRope = R.caught ? smoothstep((R.since - 0.1) / 0.35) : 0;
    // now and then she takes a hand off the rope and shakes it out
    let shakeK = 0, shakeSide = 'R';
    if (this.mode === 'hang' && !lowering) {
      const hf = R.t - R.hangT, cyc = Math.floor(hf / 7), ph = hf - cyc * 7;
      shakeSide = cyc % 2 ? 'L' : 'R';
      shakeK = smoothstep((ph - 3.2) / 0.3) * (1 - smoothstep((ph - 4.7) / 0.3));
    }
    for (const s of SIDES) {
      const sg = s === 'L' ? -1 : 1, e = E['H' + s], L = this.limb['H' + s];
      const sh = _sh.copy(S).addScaledVector(right, sg * BODY.SHW);
      // in the air: thrown up and forward, fluttering
      _t.copy(up).multiplyScalar(0.16 + 0.04 * Math.sin(R.t * 15 + sg)).addScaledVector(back, -0.34).addScaledVector(right, sg * (0.2 + 0.03 * Math.sin(R.t * 12)));
      let hold = onRope;
      if (onRope > 0) _t.lerp(this.ropeGrip(s, T, ru, d, back, right, sh, _a), onRope);
      if (shakeK > 0 && s === shakeSide) {
        _a.copy(up).multiplyScalar(-0.5).addScaledVector(right, sg * 0.25).addScaledVector(back, -0.08);
        _a.addScaledVector(right, Math.sin(R.t * 24) * 0.035).addScaledVector(up, Math.cos(R.t * 31) * 0.03);
        _t.lerp(_a, shakeK); hold *= 1 - shakeK;
      }
      limbSpring(L, _t, acc, dt, lerp(90, 420, onRope), lerp(9, 26, onRope), lerp(0.5, 0.08, onRope));
      // once she has the rope the hand is on it exactly (a spring would wander as she swings)
      if (hold > 0.999) L.r.lerp(_t, damp(30, dt));
      e.pos.copy(sh).add(L.r);
      if (e.pos.z < 0.06) e.pos.z = 0.06;
      e.target.copy(e.pos); e.tweening = false; e.vel.set(0, 0, 0);
      this.ropeHand[s] += ((hold > 0.6 ? 1 : 0) - this.ropeHand[s]) * damp(14, dt);
      this.grip[s] += ((hold > 0.6 ? 1 : 0.15) - this.grip[s]) * damp(16, dt);
    }
    for (const s of SIDES) {
      const e = E['F' + s], f = this.foot[s], L = this.limb['F' + s];
      const hip = _hp.copy(P).addScaledVector(right, s === 'L' ? -BODY.HIPW : BODY.HIPW);
      const ideal = this.footIdeal(s, hip, lowering, _f);
      if (f.planted) {
        const reach = hip.distanceTo(f.plant);
        if (!canBrace || reach > LEG_MAX + 0.05) { f.planted = false; L.r.subVectors(e.pos, hip); L.v.set(0, 0, 0); }
        else {
          // walk: one foot at a time moves to where it wants to be when it has fallen too far behind
          const other = E[s === 'L' ? 'FR' : 'FL'].tweening;
          const dy = Math.abs(f.plant.y - ideal.y), dx = Math.abs(f.plant.x - ideal.x);
          if (!e.tweening && !other && now - f.t > 0.14 && (dy > (lowering ? 0.2 : 0.26) || dx > 0.2 || reach > LEG_MAX * 0.99)) {
            f.plant.copy(ideal); f.t = now; e.speed = lowering ? 0.6 : 0.8; e.lift = 0.07; e.liftDir.set(0, 0, 1);
          }
          e.drive(f.plant, false, now, this._stepCb);
        }
      }
      if (!f.planted) {
        limbSpring(L, this.footAir(s, R, up, back, right, _t), acc, dt, 110, 10, 0.45);
        e.pos.copy(hip).add(L.r);
        if (e.pos.z < SOLE_Z) e.pos.z = SOLE_Z; // never through the rock
        if (canBrace && e.pos.z <= SOLE_Z + 0.012) {
          // the foot meets the rock: it stays there
          f.planted = true; f.plant.set(e.pos.x, e.pos.y, SOLE_Z); f.t = now;
          e.pos.copy(f.plant);
          if (!R.braced && !R.hit) { R.hit = true; if (this.onBrace && !R.quiet) this.onBrace(Math.abs(this.Pv.z), f.plant); }
        }
        e.target.copy(e.pos); e.tweening = false; e.vel.set(0, 0, 0);
      }
    }
  }
  // After the base IK: poles of our own (elbows down on the rope, knees up with the feet on the
  // rock), the four limbs again with them, then hands around the rope and soles flat on the wall.
  finishRopePose(dt) {
    const R = this.ropeSt, J = this.J, E = this.E, up = this.up, right = this.right, back = this.back;
    const k = damp(10, dt);
    const ru = _ru.subVectors(R.A, this._tie).normalize();
    for (const s of SIDES) {
      const sg = s === 'L' ? -1 : 1, h = this.ropeHand[s];
      const pa = this.rp['a' + s], pl = this.rp['l' + s];
      _t.copy(right).multiplyScalar(sg * 0.55).addScaledVector(up, -0.6 - 0.2 * h).addScaledVector(back, 0.5 - 0.3 * h);
      pa.lerp(_t, k); this.pole['a' + s].copy(pa);
      if (this.foot[s].planted) _t.copy(up).multiplyScalar(0.8).addScaledVector(right, sg * 0.5).addScaledVector(back, -0.1);
      else if (R.caught && !R.willBrace) _t.copy(back).multiplyScalar(-0.8).addScaledVector(up, 0.45).addScaledVector(right, sg * 0.3);
      else _t.copy(back).multiplyScalar(-0.85).addScaledVector(right, sg * 0.3).addScaledVector(up, 0.15);
      pl.lerp(_t, k); this.pole['l' + s].copy(pl);
      const hip = J['hip' + s], kn = J['kn' + s], ft = J['ft' + s], hd = J['h' + s], el = J['el' + s];
      ik(J['sh' + s], E['H' + s].pos, BODY.ARM1, BODY.ARM2, pa, el, hd);
      ik(hip, E['F' + s].pos, BODY.LEG1, BODY.LEG2, pl, kn, ft);
      if (kn.z < 0.11) { // a knee that would go into the rock swings out to the side
        _a.copy(right).multiplyScalar(sg).addScaledVector(_Z, 0.6).normalize();
        _b.copy(pl).normalize().lerp(_a, smoothstep((0.11 - kn.z) / 0.1));
        ik(hip, E['F' + s].pos, BODY.LEG1, BODY.LEG2, _b, kn, ft);
      }
      // hand: open along the forearm, or closed around the rope (rope across the palm, thumb up it)
      const fingers = _a.subVectors(hd, el).normalize();
      const palm = orthoNormal(_b, _d.copy(back).negate(), fingers);
      quatFromBasis(this.handQ[s], _d.crossVectors(fingers, palm), fingers, palm);
      if (h > 0.01) {
        const x = _d.copy(ru).multiplyScalar(sg);
        orthoNormal(_e, fingers, x);
        quatFromBasis(_q, x, _e, _f.crossVectors(x, _e));
        this.handQ[s].slerp(_q, h);
      }
      // shoe: sole flat on the rock with the toes up and a little out, or pointing down when it dangles
      const shin = _a.subVectors(kn, ft).normalize();
      if (this.foot[s].planted) {
        const z = _b.copy(shin).lerp(_Z, 0.75).normalize();
        const toe = orthoNormal(_d, _e.set(sg * 0.3, 1, 0), z);
        quatFromBasis(this.footQ[s], _f.crossVectors(toe, z), toe, z);
      } else {
        const toe = orthoNormal(_d, _e.copy(back).multiplyScalar(-0.6).addScaledVector(shin, -0.8), shin);
        quatFromBasis(this.footQ[s], _f.crossVectors(toe, shin), toe, shin);
      }
    }
  }
  // limbs straight into the rest pose of the hang (after hangOn)
  snapRopeLimbs() {
    const R = this.ropeSt, F = this.fallSt, E = this.E, P = this.P, S = this.S;
    const up = F.up, right = orthoNormal(_bx, F.right, up), back = _bz.crossVectors(right, up).normalize();
    const T = this.tieOf(_tp, P, up, back);
    const ru = _ru.subVectors(R.A, T);
    const d = ru.length() || 1e-6; ru.divideScalar(d);
    const brace = R.willBrace && P.z < Z_REACH;
    R.since = 9; R.braced = brace; R.hit = true;
    for (const s of SIDES) {
      const sg = s === 'L' ? -1 : 1;
      const sh = _sh.copy(S).addScaledVector(right, sg * BODY.SHW), hip = _hp.copy(P).addScaledVector(right, sg * BODY.HIPW);
      const lh = this.limb['H' + s], lf = this.limb['F' + s], eh = E['H' + s], ef = E['F' + s], f = this.foot[s];
      this.ropeGrip(s, T, ru, d, back, right, sh, lh.r); lh.v.set(0, 0, 0);
      eh.pos.copy(sh).add(lh.r); eh.target.copy(eh.pos); eh.tweening = false; eh.vel.set(0, 0, 0);
      this.ropeHand[s] = 1; this.grip[s] = 1;
      f.planted = brace; f.t = this.now;
      if (brace) ef.pos.copy(this.footIdeal(s, hip, false, f.plant));
      else ef.pos.copy(hip).add(this.footAir(s, R, up, back, right, lf.r));
      lf.r.subVectors(ef.pos, hip); lf.v.set(0, 0, 0);
      ef.target.copy(ef.pos); ef.tweening = false; ef.vel.set(0, 0, 0);
      // poles where finishRopePose would take them
      this.rp['a' + s].copy(right).multiplyScalar(sg * 0.55).addScaledVector(up, -0.8).addScaledVector(back, 0.2);
      if (brace) this.rp['l' + s].copy(up).multiplyScalar(0.8).addScaledVector(right, sg * 0.5).addScaledVector(back, -0.1);
      else this.rp['l' + s].copy(back).multiplyScalar(-0.8).addScaledVector(up, 0.45).addScaledVector(right, sg * 0.3);
      this.pole['a' + s].copy(this.rp['a' + s]); this.pole['l' + s].copy(this.rp['l' + s]);
    }
    this.shAxis.copy(right); this.hipAxis.copy(right);
    this.pAcc.set(0, 0, 0);
    this.solvePose(1 / 60);
  }
  // head: a glance at the hold she lost, then at where she is going; after the catch up the rope
  // (or at input.look while she hangs, when the director gives one)
  updateHeadFrame(snap, dt = 0.016) {
    if (!this.roped) { super.updateHeadFrame(snap, dt); return; }
    const J = this.J, R = this.ropeSt, up = this.up, back = this.back, I = this.input;
    J.head.copy(J.neck).addScaledVector(up, 0.205).addScaledVector(back, -0.02);
    const fwd = _a;
    if (!R.caught) fwd.copy(back).negate().addScaledVector(up, R.t < 0.22 ? 0.3 : -0.55);
    else if (this.mode === 'hang' && I.look) fwd.subVectors(I.look, J.head);
    else fwd.subVectors(R.A, J.head).normalize().addScaledVector(back, -0.45);
    if (fwd.lengthSq() < 1e-8) fwd.copy(back).negate();
    fwd.normalize();
    const f0 = _b.copy(back).negate(), dot = fwd.dot(f0); // the neck does not turn past the shoulders
    if (dot < 0.25) fwd.lerp(f0, clamp((0.25 - dot) / 1.25, 0, 1)).normalize();
    const hu = orthoNormal(_d, up, fwd), hx = _e.crossVectors(hu, fwd);
    quatFromBasis(_q, hx, hu, fwd);
    if (snap) this.headQ.copy(_q); else this.headQ.slerp(_q, damp(9, dt));
  }

  // ------------------------------------------------------------ gear on the body
  // look: { shoes, rope, draws, chalk, extra, helmet } with the ids of src/shapes.js GEAR_SLOTS
  // (helmet defaults to true: it is always on outdoors). null = the gym outfit of the board.
  setGear(look) {
    this.gear = look || null;
    const on = !!look;
    if (on && !this.gp) this.buildGear();
    const gp = this.gp, helmet = on && look.helmet !== false;
    if (gp) {
      gp.helmet.visible = helmet;
      gp.harness.visible = gp.legLoops.visible = gp.knot.visible = gp.rack.visible = on;
      gp.kneepad.visible = on && look.extra === 'kneepad';
      gp.brush.visible = on && look.extra === 'brush';
      gp.held.visible = false;
      if (on) gp.knotMat.color.set((GEAR_LOOK.rope[look.rope] || ROPE_DEFAULT).color);
    }
    // a helmet wants a low ponytail: out under the rim at the nape, not through the shell
    if (helmet) this.tieAnchor.set(0, -0.034, -0.127); else this.tieAnchor.set(0, 0.07, -0.118);
    this.setShoes(on ? look.shoes || 'allround' : null);
    this.draws.slots = 0;
    this.setDraws(on ? look.draws ?? 0 : 0);
    if (this.mode !== 'hidden') this.resetTail();
  }
  // shoe colours and toe shape per model (null = the palette of the figure)
  setShoes(id) {
    const L = id ? GEAR_LOOK.shoes[id] || GEAR_LOOK.shoes.allround : null, C = this.colors, m = this.mat;
    m.shoe.color.set(L ? L.shoe : C.shoe); m.rand.color.set(L ? L.rand : C.rand);
    m.sole.color.set(L ? L.sole : C.sole); m.strap.color.set(L ? L.strap : C.strap);
    // more or less downturn: the toe box turns about the ball of the foot
    const a = L ? -L.toe : 0, c = Math.cos(a), sn = Math.sin(a), py = 0.07, pz = -0.045;
    for (const s of SIDES) {
      const toe = this.parts['toe' + s];
      toe.rotation.x = a; toe.position.set(0, py - (py * c - pz * sn), pz - (py * sn + pz * c));
      this.parts['heel' + s].scale.setScalar(L ? L.heel : 1);
    }
  }
  // quickdraws left on the harness. Going down by one takes it from `side` ('L' | 'R': the hand that
  // clips) when given; any other change re-racks them evenly on both sides.
  setDraws(n, side) {
    const D = this.draws;
    n = clamp(Math.round(n) || 0, 0, 14);
    if (n === D.n - 1 && D.slots > 0) {
      if (side !== 'L' && side !== 'R') side = D.R >= D.L ? 'R' : 'L';
      if (D[side] === 0) side = side === 'L' ? 'R' : 'L';
      D[side]--;
    } else if (n !== D.n || D.slots === 0) { D.R = Math.ceil(n / 2); D.L = n - D.R; D.slots = Math.max(D.R, 1); }
    D.n = n;
  }
  // gear-loop slot `rank` (0 = rearmost, the last one she takes) on a side, in pelvis space
  slotPos(sg, rank, slots, out) {
    const a = slots > 1 ? lerp(2.3, 0.8, rank / (slots - 1)) : 1.5; // from the belly round to the back
    return out.set(sg * (BELT_R + 0.004) * Math.sin(a), 0.146, -(BELT_R + 0.004) * BELT_Z * Math.cos(a));
  }
  // where a hand takes the next quickdraw of its side (wall-local)
  gearLoop(side, out) {
    const D = this.draws, sg = side === 'L' ? -1 : 1;
    this.slotPos(sg, Math.max(0, D[side] - 1), D.slots || 1, out);
    out.x += sg * 0.03; out.y -= 0.07;
    return out.applyQuaternion(this.parts.pelvis.quaternion).add(this.P);
  }
  buildGear() {
    const kit = this.kit, gm = gearMat(kit), parts = this.parts, gp = this.gp = {};
    const mesh = (geo, mat, parent, outline, shadow) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow;
      parent.add(m);
      if (outline) m.add(new THREE.Mesh(geo, kit.outlineMat));
      return m;
    };
    const dyn = (m) => { m.frustumCulled = false; return m; };
    const GL = this.gearLook;
    gp.helmet = mesh(helmetGeo(kit, GL.helmet), gm, this.head, true, true);
    gp.harness = mesh(harnessGeo(kit, GL.harness), gm, parts.pelvis, false, true);
    gp.legLoops = dyn(new THREE.InstancedMesh(legLoopGeo(kit, GL.harness), gm, 2)); this.root.add(gp.legLoops);
    const dq = quickdrawGeo(kit);
    gp.rack = dyn(new THREE.InstancedMesh(dq, gm, 14)); gp.rack.count = 0; gp.rack.castShadow = true; this.root.add(gp.rack);
    gp.held = dyn(mesh(dq, gm, this.root, false, false));
    gp.knotMat = kit.addRim(new THREE.MeshToonMaterial({ color: ROPE_DEFAULT.color, gradientMap: kit.RAMP }), 0.25);
    gp.knot = dyn(mesh(knotGeo(kit), gp.knotMat, this.root, false, false));
    gp.brush = mesh(brushGeo(kit), gm, parts.bag, false, false);
    // kneepad: a sleeve over the right knee, rebuilt along the leg like the leg itself. Ring 0 of a
    // tube points along its seed (the knee pole), so the sticky rubber sits on the front of the thigh.
    const KP = [[0, 0.06], [0.07, 0.082], [0.5, 0.07], [0.9, 0.062], [1, 0.044]];
    const tube = this.kneeTube = new kit.Tube(kit.tubeRings(KP, 8, 0.22, () => 0, false, false), 12);
    const nR = tube.rings.length, col = new Float32Array(nR * 12 * 3), pad = new THREE.Color(GEAR_LOOK.kneepad.pad), rub = new THREE.Color(GEAR_LOOK.kneepad.rubber);
    for (let i = 0; i < nR; i++) for (let j = 0; j < 12; j++) {
      const t = tube.rings[i].t, c = t < 0.1 || t > 0.9 || (t > 0.2 && t < 0.8 && (j <= 2 || j >= 10)) ? rub : pad;
      col.set([c.r, c.g, c.b], (i * 12 + j) * 3);
    }
    tube.geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    gp.kneepad = dyn(mesh(tube.geo, gm, this.root, false, false));
    this.kneeCurve = (t, out) => this.curves.lR(0.29 + 0.25 * t, out);
  }

  render() {
    super.render();
    const p = this.parts, J = this.J, gp = this.gp, dt = this.frameDt;
    // off the rope the tie-in sits in the belay loop of the hips as drawn
    if (!this.roped) this._tie.set(0, TIE_UP, -TIE_FWD).applyQuaternion(p.pelvis.quaternion).add(this.P);
    if (!gp || !this.gear) return;
    // leg loops: round the thighs a third of the way down, front edge higher (toward the belay loop)
    for (let i = 0; i < 2; i++) {
      const s = SIDES[i], hip = J['hip' + s];
      const y = _a.subVectors(J['kn' + s], hip).normalize();
      const z = orthoNormal(_b, this.back, y);
      quatFromBasis(_q, _d.crossVectors(y, z), y, z).multiply(_q2.setFromAxisAngle(_X, -0.3));
      gp.legLoops.setMatrixAt(i, _m4.compose(_e.copy(hip).addScaledVector(y, 0.15), _q, _s3.setScalar(1)));
    }
    gp.legLoops.instanceMatrix.needsUpdate = true;
    // the rack: quickdraws hang from the gear loops along the apparent gravity, so they float in a
    // free fall and slam down on the catch; fanned out to stay off the thighs
    const rk = this.rack, D = this.draws;
    _g.copy(this.g).multiplyScalar(G).sub(this.pAcc);
    const gl = _g.length();
    if (gl > 1.2) _g.divideScalar(gl); else _g.copy(rk.dir);
    const h = Math.min(dt, 0.05);
    rk.vel.addScaledVector(_a.subVectors(_g, rk.dir), 55 * h).multiplyScalar(Math.exp(-5 * h));
    rk.dir.addScaledVector(rk.vel, h).normalize();
    let n = 0;
    for (let i = 0; i < 2; i++) {
      const s = SIDES[i], sg = i ? 1 : -1;
      for (let r = 0; r < D[s]; r++) {
        this.slotPos(sg, r, D.slots, _a);
        _b.set(_a.x, 0, _a.z).normalize().applyQuaternion(p.pelvis.quaternion); // outward
        _a.applyQuaternion(p.pelvis.quaternion).add(this.P);
        _d.copy(rk.dir).addScaledVector(_b, 0.32).addScaledVector(rk.vel, 0.03 * Math.sin(r * 2.4 + i)).normalize();
        gp.rack.setMatrixAt(n++, _m4.compose(_a, _q.setFromUnitVectors(_nY, _d), _s3.setScalar(0.8)));
      }
    }
    gp.rack.count = n; gp.rack.instanceMatrix.needsUpdate = true;
    gp.knot.position.copy(this._tie);
    gp.knot.quaternion.setFromUnitVectors(_Y, this.ropeDir);
    if (gp.kneepad.visible) this.kneeTube.update(this.kneeCurve, this.pole.lR);
    // the quickdraw in her hand between the harness and the bolt (clipPose sets it, frame by frame)
    const C = this.clipSt;
    gp.held.visible = C.live > 0 && C.held;
    if (C.live > 0) C.live--;
    if (gp.held.visible) {
      gp.held.position.copy(J['h' + C.side]).addScaledVector(rk.dir, 0.03);
      gp.held.quaternion.setFromUnitVectors(_nY, rk.dir);
    }
  }

  // ------------------------------------------------------------ clipping (for driveClimber-style code)
  // Poses the clipping arm for phase p of a clip: 0 = the tap that starts it, 1 = the gate snaps (the
  // TAC), beats at 1/3 and 2/3 like a move. Call it after the hand targets of the stance are set.
  //   ctx.hand  'L' | 'R'   the hand that clips (the other one stays on its hold)
  //   ctx.bolt  V3          the hanger (wall-local)
  //   ctx.gate  V3          where the rope goes: createRope().gate(boltIndex)
  //   ctx.hung  bool        the draw already hangs on the bolt (left by an earlier go, stick-clipped)
  //   ctx.from  V3          optional: the hold the hand leaves (default: its target right now)
  // Draw on the harness:  hold -> gear loop (takes a draw) -> bolt (hangs it: tic) -> the rope below
  //                       the knot (grabs it: tic) -> gate, arriving exactly at p = 1.
  // Draw already hung:    hold -> the rope below the knot (tic) -> a first pull to the chest (tic) -> gate.
  // Past p = 1 the hand sags away from the gate (a late tap is a fumble).
  // Writes input.H*, driven*, grip*, look and a small lean toward the bolt. Returns (one shared object)
  //   took  a draw has left the harness: setDraws(n - 1, hand), once
  //   hung  the draw is on the bolt now: rope.setState({ hung, clipped })
  //   hold  the hand has the rope: rope.setHand(climber.J.hL | hR) and rope.pull(pull); else setHand(null)
  clipPose(p, ctx) {
    const I = this.input, side = ctx.hand === 'L' ? 'L' : 'R', H = I['H' + side], g = this.g, out = this._clip || (this._clip = { took: false, hung: false, hold: false, pull: 0 });
    const from = _cA.copy(ctx.from || H), gate = _cB.copy(ctx.gate).addScaledVector(g, 0.05).addScaledVector(this.n, 0.035);
    const grab = _cC.copy(this._tie).addScaledVector(g, 0.13).addScaledVector(this.n, 0.02);
    const pre = !!ctx.hung;
    let hold = false, took = false, hung = pre, grip = 0.25;
    const D = 2 / 3;
    if (p >= D) { // the drive: fast out of the hand's low point, a hover just short, on the gate at p = 1
      const u = (p - D) * 3, a = pre ? _cD.copy(this.J.head).addScaledVector(this.up, -0.12).addScaledVector(this.back, -0.14) : grab;
      if (u <= 1) arc(H, a, gate, Math.min(1, 1 - Math.pow(1 - u / 0.94, 2)), 0.06);
      else H.copy(gate).addScaledVector(g, (u - 1) * 0.3).addScaledVector(this.n, (u - 1) * 0.1);
      hold = true; grip = 1; took = hung = true;
    } else if (pre) {
      const chest = _cD.copy(this.J.head).addScaledVector(this.up, -0.12).addScaledVector(this.back, -0.14);
      if (p < 0.27) arc(H, from, grab, smoothstep(p / 0.27), 0.12);
      else if (p < 1 / 3) { H.copy(grab); hold = true; grip = 1; }
      else { arc(H, grab, chest, smoothstep((p - 1 / 3) / 0.25), 0.05); hold = true; grip = 1; }
    } else {
      const loop = this.gearLoop(side, _cD), bolt = _cE.copy(ctx.bolt).addScaledVector(g, 0.04).addScaledVector(this.n, 0.07);
      if (p < 0.14) arc(H, from, loop, smoothstep(p / 0.14), 0.12);
      else if (p < 1 / 3) { arc(H, loop, bolt, smoothstep((p - 0.14) / (1 / 3 - 0.14)), 0.14); took = true; grip = 0.9; }
      else { arc(H, bolt, grab, smoothstep((p - 1 / 3) / 0.26), 0.12); took = hung = true; hold = p > 0.58; grip = hold ? 1 : 0.25; }
    }
    if (side === 'L') { I.drivenL = true; I.gripL = grip; } else { I.drivenR = true; I.gripR = grip; }
    // the shoulders hang under the midpoint of the hands: cancel what the travelling hand would do to
    // them (she stays on her feet and on the other arm, sagging a little onto it)
    I.driveS.addScaledVector(_cF.subVectors(from, H), 0.5).addScaledVector(g, 0.025 * Math.min(1, p * 5));
    // a bolt out of reach from the stance (a high clip): she stands up for it once and stays tall
    // until the rope is in, instead of bobbing with every trip of the hand
    const oth = I[side === 'L' ? 'HR' : 'HL'];
    const lift = clamp(gate.y - 0.5 - ((from.y + oth.y) * 0.5 - 0.3), 0, 0.45);
    if (lift > 0) I.driveS.y += lift * smoothstep((p - (pre ? 0.3 : 0.08)) / 0.2) * (p > 1 ? Math.max(0, 1 - (p - 1) * 4) : 1);
    I.look = this._clipLook || (this._clipLook = new V3()); I.look.copy(ctx.gate);
    // lean toward the bolt; a small rise carries the hand through the last third
    const w = smoothstep(p * 4) * (p > 1 ? Math.max(0, 1 - (p - 1) * 4) : 1), rise = p >= D && p <= 1 ? Math.sin(Math.PI * 0.5 * (p - D) * 3) : 0;
    _cE.subVectors(ctx.gate, this.S); _cE.z = 0;
    const l = _cE.length() || 1;
    I.driveS.addScaledVector(_cE, (0.05 * w) / l).addScaledVector(_Y, 0.03 * rise);
    I.driveP.addScaledVector(_cE, (0.02 * w) / l).addScaledVector(_Y, 0.02 * rise);
    const C = this.clipSt;
    C.live = 2; C.side = side; C.held = took && !hung;
    out.took = took; out.hung = hung; out.hold = hold; out.pull = hold ? 1 : 0;
    return out;
  }
}
const _cA = new V3(), _cB = new V3(), _cC = new V3(), _cD = new V3(), _cE = new V3(), _cF = new V3();
// cubic bezier from a to b that arcs away from the wall (the hand arcs of game.js)
function arc(out, a, b, e, lift = 0.12) {
  const u = 1 - e, dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const w0 = u * u * u, w1 = 3 * u * u * e, w2 = 3 * u * e * e, w3 = e * e * e;
  return out.set(
    w0 * a.x + w1 * (a.x + dx * 0.2) + w2 * (b.x - dx * 0.15) + w3 * b.x,
    w0 * a.y + w1 * (a.y + dy * 0.2) + w2 * (b.y - dy * 0.15) + w3 * b.y,
    w0 * a.z + w1 * (a.z + dz * 0.2 + lift) + w2 * (b.z - dz * 0.15 + lift * 0.7) + w3 * b.z);
}
// Rope spec for RopeClimber.fall('rope') from what the rules know: `tie` and `anchor` (wall-local),
// the slack in the system (0.6 m, +1.2 when she falls while clipping), the metres of rope out and
// the stretch of the rope (mods.stretch). The catch then ends where RouteAttempt.fallIfNow() says.
// With `dist` (the rules' fall: ropeFall event `dist`, fallIfNow().dist) and `up` (climber.wup) the
// rope is cut so that she comes to rest `dist` metres below where she is now, whatever the slack.
export function ropeSpec(tie, anchor, { slack = 0.6, ropeOut = 0, stretch = 0.06, dist = null, up = null } = {}, out = {}) {
  const d = tie.distanceTo(anchor);
  let len = Math.max(0.3, d + slack), X = stretch * Math.max(ropeOut, len);
  if (dist !== null && up) {
    // at rest she hangs len + X (1 - RECOIL) under the anchor; now she is `over` above it
    const over = (tie.x - anchor.x) * up.x + (tie.y - anchor.y) * up.y + (tie.z - anchor.z) * up.z;
    X = Math.min(X, 0.45 * Math.max(0.1, dist - over));
    len = Math.max(0.3, d, dist - over - X * (1 - RECOIL));
  }
  out.anchor = anchor; out.len = len; out.stretch = clamp(X / len, 0, 1.5);
  return out;
}

// =====================================================================
// The rope and the quickdraws on the wall.
//   Below the last clipped draw the rope is a chain of nearly taut spans (belayer -> draw -> draw):
//   straight lines with a little sag, drawn analytically. From the last clipped draw (or from the
//   belayer before the first clip) to the tie-in runs the LIVE span: a verlet chain that carries the
//   slack, the bight she pulls up to clip and the whip of a fall.
// opts: { origin, floor } = world height of the wall origin and of the ground (0, 0 on a crag).
const ROPE_K = 6;          // sides of the rope tube
const WEAVE = 0.12;        // metres of rope per repeat of the weave
export function createRope(wall, kit = KIT, opts = {}) {
  const origin = opts.origin ?? 0, floor = opts.floor ?? 0;
  const MAXB = 20, NL = 28, MAXP = 420, VR = ROPE_K + 1;
  const group = new THREE.Group();
  group.name = 'rope';
  wall.add(group);

  // ----- state
  let nB = 0, nT = 0, time = 0;   // bolts; bolts + the anchor (the last "draw": the lower-off)
  const hung = new Array(MAXB).fill(false), clipped = new Array(MAXB).fill(false);
  const boltP = [], gateP = [], dirD = [];
  for (let i = 0; i < MAXB; i++) { boltP.push(new V3()); gateP.push(new V3()); dirD.push(new V3(0, -1, 0)); }
  const belay = new V3(0.6, 1, 1.6), tie = new V3(0, 1.1, 0.25), hand = new V3(), gLoc = new V3(0, -1, 0);
  let hasHand = false, pullTarget = 0, pullK = 0, slack = 0.3, fixedLen = null, tautIn = false, tension = 0, twA = 0, twT = 9;
  let look = { ...ROPE_DEFAULT };
  let climber = null, belayer = null;
  // live span: NL segments, node 0 at its lower end, node NL at the tie-in
  const X = [], XP = [];
  for (let i = 0; i <= NL; i++) { X.push(new V3()); XP.push(new V3()); }
  let liveFrom = -2, liveL = 1, liveGeo = 1;
  const liveA = new V3(), tiePrev = new V3(), low = new V3();
  // output polyline
  const pts = [];
  for (let i = 0; i < MAXP; i++) pts.push(new V3());
  const cum = new Float32Array(MAXP);
  let nPts = 0;
  const stat = { poly: 0, geo: 0, err: 0, live: 0, liveRest: 0, points: 0 };

  // ----- quickdraws at the bolts (one instanced mesh + a thin ink line so they read on any rock)
  const dGeo = quickdrawGeo(kit), dMat = gearMat(kit);
  const draws = new THREE.InstancedMesh(dGeo, dMat, MAXB);
  draws.count = 0; draws.frustumCulled = false; draws.castShadow = true;
  const U = { res: { value: new THREE.Vector2(800, 800) }, radius: { value: look.radius }, minPx: { value: 4 }, linePx: { value: 2 }, ink: { value: new THREE.Color(kit.COLORS.outline) } };
  const drawInk = new THREE.ShaderMaterial({
    uniforms: { resolution: U.res, px: U.linePx, color: U.ink },
    vertexShader: `uniform vec2 resolution;
uniform float px;
void main() {
  vec4 lp = vec4(position, 1.0);
  vec3 ln = normal;
  #ifdef USE_INSTANCING
  lp = instanceMatrix * lp; ln = mat3(instanceMatrix) * ln;
  #endif
  vec4 clip = projectionMatrix * modelViewMatrix * lp;
  vec2 d = (projectionMatrix * vec4(normalize(normalMatrix * ln), 0.0)).xy * resolution;
  float l = length(d);
  if (l > 1e-5) {
    float w = min(px, 0.004 * projectionMatrix[1][1] / max(clip.w, 1e-3) * 0.5 * resolution.y);
    clip.xy += (d / l) * (2.0 * w / resolution) * clip.w;
  }
  gl_Position = clip;
}`,
    fragmentShader: 'uniform vec3 color;\nvoid main() { gl_FragColor = vec4(color, 1.0); }',
    side: THREE.BackSide,
  });
  const drawsInk = new THREE.InstancedMesh(dGeo, drawInk, MAXB);
  drawsInk.count = 0; drawsInk.frustumCulled = false; drawsInk.instanceMatrix = draws.instanceMatrix;
  group.add(draws, drawsInk);

  // ----- the rope: a tube rebuilt along the polyline every frame
  // weave: two-colour diagonal flecks with a darker edge, wrapping round the rope
  const wc = document.createElement('canvas');
  wc.width = 32; wc.height = 64;
  const wtex = new THREE.CanvasTexture(wc);
  wtex.wrapS = wtex.wrapT = THREE.RepeatWrapping; wtex.colorSpace = THREE.SRGBColorSpace; wtex.anisotropy = 4;
  function paintWeave() {
    const g = wc.getContext('2d'), img = g.createImageData(32, 64), D = img.data;
    const a = new THREE.Color(look.color), b = new THREE.Color(look.color2), hexOf = (c) => [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
    // canvas pixels are sRGB: read the hex values back as they are written
    a.convertLinearToSRGB(); b.convertLinearToSRGB();
    const A = hexOf(a), B = hexOf(b), E = A.map((v) => Math.round(v * 0.62));
    for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) {
      const f = (((y / 64) * 2 + x / 32) % 1 + 1) % 1, c = f < 0.3 ? B : f < 0.36 || f > 0.94 ? E : A, o = (y * 32 + x) * 4;
      D[o] = c[0]; D[o + 1] = c[1]; D[o + 2] = c[2]; D[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    wtex.needsUpdate = true;
  }
  paintWeave();
  const pos = new Float32Array(MAXP * VR * 3), nrm = new Float32Array(MAXP * VR * 3), ctr = new Float32Array(MAXP * VR * 3), uv = new Float32Array(MAXP * VR * 2);
  const geo = new THREE.BufferGeometry();
  const dynAttr = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', dynAttr(pos, 3)); geo.setAttribute('normal', dynAttr(nrm, 3));
  geo.setAttribute('center', dynAttr(ctr, 3)); geo.setAttribute('uv', dynAttr(uv, 2));
  { const idx = [];
    for (let i = 0; i < MAXP - 1; i++) for (let j = 0; j < ROPE_K; j++) { const a = i * VR + j, b = a + 1, c = a + VR, d = c + 1; idx.push(a, b, c, b, d, c); }
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1)); }
  geo.setDrawRange(0, 0);
  geo.boundingSphere = new THREE.Sphere(new V3(), 1e4);
  // never thinner than minPx on screen: each ring is blown up about its centre in the vertex shader
  const WIDEN = `{
    vec4 cc = projectionMatrix * modelViewMatrix * vec4(center, 1.0);
    float rPx = uRadius * projectionMatrix[1][1] * 0.5 * uRes.y / max(cc.w, 1e-3);
    transformed = center + (position - center) * (max(rPx, uMinPx * 0.5) + uGrow) / max(rPx, 1e-4);
  }`;
  const ropeMat = kit.addRim(new THREE.MeshToonMaterial({ map: wtex, gradientMap: kit.RAMP }), 0.22);
  const rimCompile = ropeMat.onBeforeCompile;
  ropeMat.onBeforeCompile = (sh) => {
    rimCompile(sh);
    sh.uniforms.uRes = U.res; sh.uniforms.uRadius = U.radius; sh.uniforms.uMinPx = U.minPx; sh.uniforms.uGrow = { value: 0 };
    sh.vertexShader = 'attribute vec3 center;\nuniform vec2 uRes;\nuniform float uRadius;\nuniform float uMinPx;\nuniform float uGrow;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + WIDEN);
  };
  ropeMat.customProgramCacheKey = () => 'ropeTube';
  const ropeInk = new THREE.ShaderMaterial({
    uniforms: { uRes: U.res, uRadius: U.radius, uMinPx: U.minPx, uGrow: U.linePx, color: U.ink },
    vertexShader: `attribute vec3 center;
uniform vec2 uRes;
uniform float uRadius;
uniform float uMinPx;
uniform float uGrow;
void main() {
  vec3 transformed = position;
  ${WIDEN}
  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
}`,
    fragmentShader: 'uniform vec3 color;\nvoid main() { gl_FragColor = vec4(color, 1.0); }',
    side: THREE.BackSide,
  });
  const rope = new THREE.Mesh(geo, ropeMat);
  rope.frustumCulled = false; rope.castShadow = true;
  const ropeLine = new THREE.Mesh(geo, ropeInk);
  ropeLine.frustumCulled = false;
  rope.add(ropeLine);
  group.add(rope);
  const _res = new THREE.Vector2();
  rope.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(_res);
    U.res.value.copy(_res);
    const pr = renderer.getPixelRatio();
    U.minPx.value = Math.max(4, 2.2 * pr); // at least 4 px of the drawing buffer, about 2 CSS px
    U.linePx.value = Math.max(1, 0.9 * pr);
  };

  // ----- helpers
  const _p = new V3(), _u = new V3(), _w = new V3(), _n = new V3(), _bn = new V3(), _tn = new V3(), _x = new V3(), _y = new V3(), _z = new V3(), _mq = new THREE.Quaternion(), _mm = new THREE.Matrix4(), _one = new V3(1, 1, 1);
  const ZR = () => look.radius + 0.014; // rope centre off the rock
  const heightOf = (p) => origin - p.dot(gLoc); // world height of a wall-local point (gLoc is unit)
  function keepOut(p) {
    if (p.z < ZR()) p.z = ZR();
    const h = floor + look.radius + 0.005 - heightOf(p);
    if (h > 0) p.addScaledVector(gLoc, -h);
  }
  function push(p) { if (nPts < MAXP) pts[nPts++].copy(p); }
  // a nearly taut span: sag along gravity, a twang right after the rope comes tight
  function span(a, b, sag, first) {
    const d = a.distanceTo(b), n = clamp(Math.round(d / 0.3), 2, 10);
    _n.subVectors(b, a).cross(gLoc).normalize(); // across the span
    const tw = twA * 0.035 * Math.exp(-twT / 0.22) * Math.sin(twT * 44);
    for (let k = first ? 0 : 1; k < n; k++) {
      const u = k / n, s = 4 * u * (1 - u);
      _p.lerpVectors(a, b, u).addScaledVector(gLoc, sag * s).addScaledVector(_n, tw * s);
      keepOut(_p); push(_p);
    }
  }
  // sagging curve of rope length L between a and b into the live nodes (start of a span, teleports)
  function seedLive(a, b, L) {
    const d = a.distanceTo(b), sag = 0.45 * Math.sqrt(Math.max(0, L * L - d * d));
    for (let i = 0; i <= NL; i++) {
      const u = i / NL;
      X[i].lerpVectors(a, b, u).addScaledVector(gLoc, sag * 4 * u * (1 - u));
      keepOut(X[i]); XP[i].copy(X[i]);
    }
    liveL = L;
  }
  // the live chain re-sampled between its node j0 and the tie-in (after a clip: the rope from the
  // new draw up to her is the part of the bight she was holding)
  const _old = [];
  for (let i = 0; i <= NL; i++) _old.push(new V3());
  function resampleLive(j0, a) {
    for (let i = 0; i <= NL; i++) _old[i].copy(X[i]);
    _old[j0].copy(a);
    let total = 0;
    for (let i = j0; i < NL; i++) total += _old[i].distanceTo(_old[i + 1]);
    let k = j0, acc = 0;
    for (let i = 0; i <= NL; i++) {
      const s = (i / NL) * total;
      while (k < NL - 1 && acc + _old[k].distanceTo(_old[k + 1]) < s) { acc += _old[k].distanceTo(_old[k + 1]); k++; }
      const l = _old[k].distanceTo(_old[k + 1]) || 1e-6;
      X[i].lerpVectors(_old[k], _old[k + 1], clamp((s - acc) / l, 0, 1));
      XP[i].copy(X[i]);
    }
    liveL = total;
  }
  function polyLen(arr, n) { let s = 0; for (let i = 0; i < n - 1; i++) s += arr[i].distanceTo(arr[i + 1]); return s; }

  function stepLive(dt, a, taut) {
    // rope in the span: what the fall has (fixed), nothing spare when it is tight, else the path plus the slack
    const dA = a.distanceTo(tie);
    let path = dA, pin = hasHand && pullK > 0.001;
    if (pin) path = lerp(dA, a.distanceTo(hand) + hand.distanceTo(tie), pullK);
    const want = fixedLen !== null ? fixedLen : taut ? path : path + slack;
    // more rope comes into the span at a finite rate (slack that appears in a fall runs in: a chain
    // that grows by metres in one frame would buckle); less is taken at once
    const L0 = Math.max(want, path * 1.002);
    // (and in a fall the rope she had in her hand runs back through the draw, it does not vanish)
    const L = L0 > liveL ? Math.max(path * 1.002, Math.min(L0, liveL + 7 * dt)) : fixedLen !== null ? Math.max(L0, liveL - 7 * dt) : L0;
    liveL = L; liveGeo = L;
    const seg = L / NL;
    const sub = clamp(Math.ceil(dt * 90), 1, 4), h = dt / sub, keep = taut ? 0.9 : 0.985, gk = G * h * h;
    // where the hand holds it: `sPin` metres of rope from the tie-in (the strand between is nearly straight)
    let j0 = 0, wPin = 0;
    if (pin) {
      const f = clamp((hand.distanceTo(tie) * 1.04 + 0.03) / seg, 0.6, NL - 1.5);
      j0 = NL - 1 - Math.floor(f); wPin = f - Math.floor(f); // point = X[j0 + 1] * (1 - wPin) + X[j0] * wPin
    }
    for (let ss = 0; ss < sub; ss++) {
      for (let i = 1; i < NL; i++) {
        const p = X[i], q = XP[i];
        const vx = (p.x - q.x) * keep, vy = (p.y - q.y) * keep, vz = (p.z - q.z) * keep;
        q.copy(p);
        p.x += vx + gLoc.x * gk; p.y += vy + gLoc.y * gk; p.z += vz + gLoc.z * gk;
      }
      for (let it = 0; it < 12; it++) {
        X[0].copy(a); X[NL].copy(tie);
        for (let k = 0; k < NL; k++) {
          const i = it & 1 ? NL - 1 - k : k, p = X[i], q = X[i + 1];
          _u.subVectors(q, p);
          const l = _u.length() || 1e-6, c = (l - seg) / l;
          const wp = i === 0 ? 0 : 0.5, wq = i + 1 === NL ? 0 : 0.5, ws = wp + wq || 1;
          p.addScaledVector(_u, c * wp / ws); q.addScaledVector(_u, -c * wq / ws);
        }
        if (pin) {
          const p0 = X[j0], p1 = X[j0 + 1], w0 = wPin, w1 = 1 - wPin, den = w0 * w0 + w1 * w1;
          _u.copy(hand).addScaledVector(p0, -w0).addScaledVector(p1, -w1).multiplyScalar(pullK / den);
          if (j0 > 0) p0.addScaledVector(_u, w0);
          if (j0 + 1 < NL) p1.addScaledVector(_u, w1);
        }
        for (let i = 1; i < NL; i++) keepOut(X[i]);
      }
    }
    X[0].copy(a); X[NL].copy(tie);
  }

  function update(dt, gIn) {
    if (gIn) gLoc.copy(gIn).normalize();
    dt = clamp(dt || 0, 0, 0.1);
    time += dt; twT += dt;
    // an attached climber gives the tie-in, the rope she is falling on and whether it is tight
    let taut = tautIn;
    if (climber) {
      tie.copy(climber.tie);
      const R = climber.roped ? climber.ropeSt : null;
      taut = !!R && R.caught;
      fixedLen = R && !R.caught ? R.len : null;
    }
    if (belayer) belay.copy(belayer.hand);
    if (taut && tension < 0.5 && twT > 0.5) { twA = 1; twT = 0; } // it comes tight: the spans twang
    tension += ((taut ? 1 : 0) - tension) * damp(taut ? 30 : 3, dt);
    pullK += (pullTarget - pullK) * damp(hasHand ? 40 : 9, dt);

    // draws: hang along gravity, pulled toward the rope when it is loaded; never into the rock
    let last = -1, nH = 0;
    for (let i = 0; i < nT; i++) if (clipped[i]) last = i;
    for (let i = 0, prev = -1; i < nT; i++) {
      const dir = dirD[i];
      _w.copy(gLoc);
      if (clipped[i] && tension > 0.01) {
        let nx = -1;
        for (let k = i + 1; k < nT; k++) if (clipped[k]) { nx = k; break; }
        _u.subVectors(prev < 0 ? belay : gateP[prev], gateP[i]).normalize();
        _p.subVectors(nx < 0 ? tie : gateP[nx], gateP[i]).normalize();
        _w.addScaledVector(_u.add(_p), 3 * tension);
      }
      if (clipped[i]) prev = i;
      if (_w.lengthSq() < 1e-6) _w.copy(gLoc);
      _w.normalize();
      if (_w.z < 0.07) { _w.z = 0.07; _w.normalize(); }
      dir.lerp(_w, damp(10, dt)).normalize();
      gateP[i].copy(boltP[i]).addScaledVector(dir, DRAW_LEN);
      if (gateP[i].z < 0.032) gateP[i].z = 0.032;
      if (hung[i] || clipped[i]) {
        _y.copy(dir).negate();
        orthoNormal(_x, _X, _y); _z.crossVectors(_x, _y);
        draws.setMatrixAt(nH++, _mm.compose(boltP[i], quatFromBasis(_mq, _x, _y, _z), _one));
      }
    }
    draws.count = drawsInk.count = nH;
    draws.instanceMatrix.needsUpdate = true;

    // the taut part: belayer -> clipped draws, the rope bending over each carabiner
    nPts = 0;
    let geoLen = 0, from = belay, firstSpan = true;
    for (let i = 0; i < nT; i++) {
      if (!clipped[i]) continue;
      const gt = gateP[i], d = from.distanceTo(gt);
      geoLen += d;
      const sag = firstSpan ? (0.08 + 0.4 * clamp(slack, 0, 1)) * (1 - tension) * clamp(d / 2.5, 0.3, 1) : 0.012 + 0.03 * (1 - tension);
      span(from, gt, sag, firstSpan);
      _u.subVectors(from, gt).normalize();
      push(_p.copy(gt).addScaledVector(_u, 0.03)); push(gt);
      from = gt; firstSpan = false;
    }
    // the live span
    const a = from;
    if (liveFrom !== last || tie.distanceTo(tiePrev) > 1.3 || !finite(X[1])) {
      let j = -1;
      if (liveFrom !== -2 && finite(X[1])) { // did she just clip? then the new draw is on the old chain
        let best = 0.3;
        for (let i = 1; i < NL - 2; i++) { const dd = X[i].distanceTo(a); if (dd < best) { best = dd; j = i; } }
      }
      if (j > 0 && last > liveFrom) resampleLive(j, a);
      else seedLive(a, tie, Math.max(fixedLen !== null ? fixedLen : a.distanceTo(tie) + slack, a.distanceTo(tie) * 1.002));
      liveFrom = last;
    }
    tiePrev.copy(tie);
    liveA.copy(a);
    if (dt > 0) stepLive(dt, a, taut);
    else { X[0].copy(a); X[NL].copy(tie); }
    if (!firstSpan) { _u.subVectors(X[1], a).normalize(); push(_p.copy(a).addScaledVector(_u, 0.03)); }
    else push(a);
    // smoothed (Catmull-Rom midpoints) into the polyline; the lowest point on the way
    let lowH = Infinity;
    for (let i = 1; i <= NL; i++) {
      const p0 = X[Math.max(0, i - 2)], p1 = X[i - 1], p2 = X[i], p3 = X[Math.min(NL, i + 1)];
      _p.set(
        -0.0625 * p0.x + 0.5625 * p1.x + 0.5625 * p2.x - 0.0625 * p3.x,
        -0.0625 * p0.y + 0.5625 * p1.y + 0.5625 * p2.y - 0.0625 * p3.y,
        -0.0625 * p0.z + 0.5625 * p1.z + 0.5625 * p2.z - 0.0625 * p3.z);
      keepOut(_p); push(_p); push(p2);
      const hgt = heightOf(p2);
      if (hgt < lowH) { lowH = hgt; low.copy(p2); }
    }
    stat.live = polyLen(X, NL + 1); stat.liveRest = liveL;
    stat.geo = geoLen + liveGeo;
    buildTube();
    stat.poly = cum[Math.max(0, nPts - 1)]; stat.points = nPts;
    stat.err = stat.geo > 1e-6 ? Math.abs(stat.poly - stat.geo) / stat.geo : 0;
    if (climber && nPts > 1) climber.ropeDir.subVectors(pts[nPts - 2], pts[nPts - 1]).normalize();
    if (belayer && nPts > 1) belayer.aim.copy(pts[1]); // a point of the drawn rope about 0.3 m up: her guide hand goes there
  }

  // rings of ROPE_K + 1 vertices (the seam is doubled for the weave) on parallel-transported frames;
  // v runs in metres of rope from the tie-in, so the weave travels with her
  function buildTube() {
    const n = nPts, r = look.radius;
    if (n < 2) { geo.setDrawRange(0, 0); return; }
    cum[0] = 0;
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + pts[i].distanceTo(pts[i - 1]);
    const total = cum[n - 1];
    _n.set(0, 0, 1);
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      _tn.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]);
      if (_tn.lengthSq() < 1e-12) _tn.set(0, 1, 0);
      _tn.normalize();
      orthoNormal(_n, _n, _tn); _bn.crossVectors(_tn, _n);
      const v = (total - cum[i]) / WEAVE;
      for (let j = 0; j < VR; j++) {
        const an = (j / ROPE_K) * Math.PI * 2, cs = Math.cos(an), sn = Math.sin(an), o = (i * VR + j) * 3, o2 = (i * VR + j) * 2;
        const rx = _n.x * cs + _bn.x * sn, ry = _n.y * cs + _bn.y * sn, rz = _n.z * cs + _bn.z * sn;
        pos[o] = p.x + rx * r; pos[o + 1] = p.y + ry * r; pos[o + 2] = p.z + rz * r;
        nrm[o] = rx; nrm[o + 1] = ry; nrm[o + 2] = rz;
        ctr[o] = p.x; ctr[o + 1] = p.y; ctr[o + 2] = p.z;
        uv[o2] = j / ROPE_K; uv[o2 + 1] = v;
      }
    }
    geo.attributes.position.needsUpdate = geo.attributes.normal.needsUpdate = geo.attributes.center.needsUpdate = geo.attributes.uv.needsUpdate = true;
    geo.setDrawRange(0, (n - 1) * ROPE_K * 6);
  }

  return {
    group,
    // quickdraws at route.bolts (hidden until hung); nothing clipped
    setRoute(route) {
      const B = (route && route.bolts) || [];
      nB = Math.min(MAXB - 1, B.length);
      nT = nB + (route && route.anchor ? 1 : 0);
      for (let i = 0; i < nT; i++) {
        const b = i < nB ? B[i] : route.anchor;
        boltP[i].set(b.x, b.y - 0.012, 0.016);
        dirD[i].copy(gLoc); if (dirD[i].z < 0.07) { dirD[i].z = 0.07; dirD[i].normalize(); }
        gateP[i].copy(boltP[i]).addScaledVector(dirD[i], DRAW_LEN);
        hung[i] = clipped[i] = false;
      }
      liveFrom = -2;
    },
    // a draw shows when hung; the rope runs through the clipped ones (a clipped draw is hung).
    // top: true = the rope is through the anchor too (the chains are clipped: lowering)
    setState(s) {
      for (let i = 0; i < nB; i++) {
        clipped[i] = !!(s && s.clipped && s.clipped[i]);
        hung[i] = clipped[i] || !!(s && s.hung && s.hung[i]);
      }
      if (nT > nB) clipped[nB] = hung[nB] = !!(s && s.top);
    },
    // rope ends, every frame (wall-local). With attach()/attachBelayer() they are read by update().
    setEnds(belayLocal, tieLocal) { if (belayLocal) belay.copy(belayLocal); if (tieLocal) tie.copy(tieLocal); },
    setSlack(m) { slack = clamp(Number.isFinite(m) ? m : 0.3, 0, 4); },
    // the bight: with a hand set, pull(k) pins the rope to it (k 0..1); setHand(null) lets it drop
    setHand(handLocal) { hasHand = !!handLocal; if (handLocal) hand.copy(handLocal); else pullTarget = 0; },
    pull(k) { pullTarget = clamp(k || 0, 0, 1); },
    setLook(l) {
      look = { ...look, ...(l || {}) };
      U.radius.value = look.radius;
      paintWeave();
    },
    // without an attached climber: the rope is tight (hanging), or holds exactly `len` metres in the live span (a fall)
    setTaut(b) { tautIn = !!b; },
    setLen(len) { fixedLen = Number.isFinite(len) ? len : null; },
    // read the tie-in, the fall and the tension straight from a RopeClimber / the belay end from a belayer
    attach(c) { climber = c || null; },
    attachBelayer(b) { if (belayer) belayer.aimed = false; belayer = b || null; if (belayer) belayer.aimed = true; },
    update,
    // where the rope runs through the draw of bolt i (wall-local): the anchor of a fall held by it
    gate(i, out = new V3()) { return out.copy(gateP[clamp(i | 0, 0, MAXB - 1)]); },
    // ... and through the lower-off at the anchor (= gate(route.bolts.length)): hangOn() from it to lower her
    anchorGate(out = new V3()) { return out.copy(gateP[nB]); },
    lowestPoint() { return low; },
    // polyline length against the length the rope should have (straight spans + the rope in the live span)
    stats() { return stat; },
    get look() { return look; },
    get points() { return pts; },
    get count() { return nPts; },
    get mesh() { return rope; },
    reset() { liveFrom = -2; },
    setVisible(b) { group.visible = !!b; },
    dispose() {
      wall.remove(group);
      geo.dispose(); dGeo.dispose(); ropeMat.dispose(); ropeInk.dispose(); dMat.dispose(); drawInk.dispose(); wtex.dispose();
    },
  };
}

// =====================================================================
// The belayer: a second figure (another build, outfit and helmet) standing at the base. The rope
// runs from the belay device on her harness (`hand`: give it to rope.setEnds, or rope.attachBelayer)
// up to the first draw; the guide hand rides on the rope above the device, the brake hand holds the
// tail that drops into the rope pile at her feet. She watches the climber, gets pulled a step in
// when she catches a fall (brace) and throws an arm up on a send (cheer).
// opts: { kickTop, matTop } as for Climber (0, 0 on a crag), palette, outfit, gearLook.
const BELAYER_PALETTE = {
  skin: '#b97a56', skinDark: '#8a5236', hair: '#191413', hairHi: '#3a2c26', hairStrand: 'rgba(70,52,44,0.5)',
  shirt: '#efe4c8', shirtDark: '#c9b78f', trim: '#2c6456', pants: '#5d6a45', cuff: '#444f33',
  shoe: '#c88f3a', rand: '#2c6456', sole: '#1c1511', strap: '#efe6d2', bag: '#8a3b2e', bagRim: '#efe6d2',
  lip: '#9a5a4a', lipFill: '#b36f5c', iris: '#3d2a1c',
};
const BELAYER_OUTFIT = { top: 'tee', legs: 'long', build: 'm', bust: false, tail: false, locks: false, lashes: false };
const BELAYER_GEAR = { helmet: { shell: '#f2792b', stripe: '#f6ecd6', dark: '#2a2420' } };

class BelayFigure extends RopeClimber {
  constructor(parent, opts) {
    super(parent, opts);
    this.aim = new V3();        // a point of the rope a little above the device (createRope writes it)
    this.hasAim = false;
    this.device = new V3();     // where the rope leaves her harness
    this.braceT = -99; this.stepIn = 0; this.base = new V3();
  }
  driveEffectorsStand(now, dt) {
    const st = this.stand, E = this.E, cheer = st.action === 'celebrate';
    st.nextChalk = now + 9;     // both hands are busy: she never chalks up
    // hands are ours: keep the springs of the base class out of them (except the arm that cheers)
    const keep = cheer ? ['HR'] : ['HL', 'HR'];
    for (const k of keep) { _bA[k].copy(E[k].pos); _bV[k].copy(E[k].vel); }
    // the catch pulls her a step toward the rock; she walks back when the rope is quiet again
    const tb = now - this.braceT, want = tb < 2.4 ? 1 : 0;
    if (want !== this.stepIn) { this.stepIn = want; E.FL.delay = want ? 0 : 0.16; E.FR.delay = want ? 0.12 : 0; }
    st.mid.copy(this.base).addScaledVector(this.toWall, 0.24 * this.stepIn);
    super.driveEffectorsStand(now, dt);
    for (const k of keep) { E[k].pos.copy(_bA[k]); E[k].vel.copy(_bV[k]); }
    // ... and sits her down into the harness for a moment, then lifts her on her toes
    if (!cheer) st.hop = tb < 1.2 ? -0.15 * smoothstep(tb / 0.1) * (1 - smoothstep((tb - 0.22) / 0.4)) + 0.045 * smoothstep((tb - 0.3) / 0.2) * (1 - smoothstep((tb - 0.6) / 0.5)) : 0;
    const D = this.device.copy(this.tie), lock = tb < 1.2 ? 1 - smoothstep((tb - 0.7) / 0.5) : 0;
    if (!cheer) { // guide hand: on the rope above the device
      if (this.hasAim) _t.copy(this.aim); else _t.copy(D).addScaledVector(this.wup, 0.3).addScaledVector(this.sFwd, 0.12);
      _a.subVectors(_t, D); const l = _a.length() || 1e-6; _t.copy(D).addScaledVector(_a, clamp(l, 0.22, 0.36) / l);
      E.HL.spring(_t, dt, 260, 24);
    }
    // brake hand: low beside the hip, locked down and back while she holds a fall
    _t.copy(D).addScaledVector(this.sRight, 0.2).addScaledVector(this.wup, -0.13 - 0.1 * lock).addScaledVector(this.sFwd, -0.04 - 0.1 * lock);
    _t.addScaledVector(this.wup, Math.sin(now * 1.3) * 0.006);
    E.HR.spring(_t, dt, 220, 22);
    const k = damp(12, dt);
    this.grip.R += (1 - this.grip.R) * k;
    if (!cheer) this.grip.L += (0.85 - this.grip.L) * k;
  }
}
const _bA = { HL: new V3(), HR: new V3() }, _bV = { HL: new V3(), HR: new V3() };

export function createBelayer(wall, kit = KIT, opts = {}) {
  const fig = new BelayFigure(wall, {
    kickTop: opts.kickTop ?? 0, matTop: opts.matTop ?? 0, kit,
    palette: { ...BELAYER_PALETTE, ...(opts.palette || {}) }, outfit: { ...BELAYER_OUTFIT, ...(opts.outfit || {}) },
    gearLook: { ...BELAYER_GEAR, ...(opts.gearLook || {}) },
  });
  fig.setGear({ shoes: null, rope: 'workhorse', draws: 0, extra: null, helmet: true });
  fig.setShoes(null); // her own shoes (palette), not a model of the rack
  const group = new THREE.Group();
  group.name = 'belayer-rope';
  wall.add(group);
  // the tail (device -> brake hand -> pile) and the pile: plain rope colour, no weave at this size
  const mat = kit.addRim(new THREE.MeshToonMaterial({ color: ROPE_DEFAULT.color, gradientMap: kit.RAMP }), 0.22);
  const tail = new kit.Tube(kit.tubeRings([[0, 0.0115], [1, 0.0115]], 14, 1.2, () => 0, false, false), 6);
  const tailMesh = new THREE.Mesh(tail.geo, mat);
  tailMesh.frustumCulled = false; tailMesh.castShadow = true;
  const coils = [];
  for (let i = 0; i < 7; i++) { // a loose heap of coils lying on the ground (its local y is the world up)
    const r = 0.2 - i * 0.017, c = new THREE.TorusGeometry(r, 0.0125, 5, 22);
    c.rotateX(Math.PI / 2 + Math.sin(i * 2.3) * 0.16); c.rotateZ(Math.cos(i * 1.7) * 0.12);
    c.translate(Math.sin(i * 1.9) * 0.05, 0.016 + i * 0.013, Math.cos(i * 2.9) * 0.05);
    coils.push(c);
  }
  const pile = new THREE.Mesh(kit.merge(coils), mat);
  pile.castShadow = true;
  group.add(tailMesh, pile);
  const pilePos = new V3(), tp = [new V3(), new V3(), new V3(), new V3()];
  const curve = (t, out) => kit.chainCurve(tp, t, out);
  let placed = false, angle = 0, exprT = Infinity;
  const api = {
    figure: fig, group,
    set aimed(b) { fig.hasAim = !!b; }, // createRope.attachBelayer: `aim` is live
    hand: fig.device,           // wall-local: the lower end of the rope (the belay device)
    aim: fig.aim,
    // feet mid-point on the ground (wall-local); she faces the rock
    place(posLocal) {
      fig.base.copy(posLocal); fig.stepIn = 0; fig.braceT = -99;
      fig.frame(angle);
      fig.placeStanding(posLocal);
      fig.device.copy(fig.tie);
      placed = true;
    },
    // lookLocal: what she watches (the climber's pelvis or head)
    update(dt, now, angleDeg, lookLocal) {
      if (!placed || fig.mode === 'hidden') return;
      if (angleDeg !== angle) { // the wall frame changed under her (harness only): stand her up again
        angle = angleDeg; fig.frame(angle); const b = fig.base.clone(); fig.now = now; api.place(b);
      }
      if (lookLocal) { (fig.stand.look || (fig.stand.look = new V3())).copy(lookLocal); } else fig.stand.look = null;
      if (now > exprT) { fig.setExpr('calm'); exprT = Infinity; }
      fig.update(dt, now, angleDeg);
      fig.device.copy(fig.tie);
      // tail: device -> brake hand -> over the hand, down into the pile beside her right foot
      pilePos.copy(fig.base).addScaledVector(fig.sRight, 0.42).addScaledVector(fig.sFwd, 0.08);
      pile.position.copy(pilePos); pile.quaternion.setFromUnitVectors(_Y, fig.wup);
      tp[0].copy(fig.device); tp[1].copy(fig.J.hR).addScaledVector(fig.wup, -0.02);
      tp[2].copy(tp[1]).lerp(pilePos, 0.5).addScaledVector(fig.sRight, 0.07).addScaledVector(fig.wup, -0.06);
      tp[3].copy(pilePos).addScaledVector(fig.wup, 0.1);
      tail.update(curve, fig.sRight);
    },
    // she catches a fall: a step in, down into the harness, the brake hand locked
    brace() { fig.braceT = fig.now; fig.setExpr('effort'); exprT = fig.now + 1.4; },
    // a send: an arm up, a hop (the brake hand stays on the rope)
    cheer() { const st = fig.stand; st.action = 'celebrate'; st.t0 = fig.now; st.faceTarget = 0; fig.braceT = -99; fig.setExpr('happy'); exprT = fig.now + 3.2; },
    setLook(l) { if (l && l.color) { mat.color.set(l.color); if (fig.gp) fig.gp.knotMat.color.set(l.color); } },
    setVisible(b) { group.visible = !!b; if (b) { if (fig.mode === 'hidden' && placed) api.place(fig.base.clone()); } else fig.hide(); },
    dispose() { wall.remove(group); wall.remove(fig.root); tail.geo.dispose(); pile.geometry.dispose(); mat.dispose(); },
  };
  return api;
}

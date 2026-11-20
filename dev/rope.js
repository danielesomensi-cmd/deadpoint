// DEV harness for src/rope.js (see dev/rope.html for the query parameters). Never built into dist/.
// A plain tilted wall with the holds and hangers of a generated route, the RopeClimber, the rope and
// the belayer, driven the way src/outdoor.js is meant to drive them. Lockstep API on window.__ROPE:
//   set(state, opts)   pose a scenario (same keys as the query string)
//   run(seconds)       advance the simulation at 1/60 s per step, then render (returns a promise)
//   info()             numbers for test/rope_shots.mjs (heights, rope length error, NaN check, events)
import * as THREE from 'three';
import { RopeClimber, createRope, createBelayer, ropeSpec, GEAR_LOOK } from '/src/rope.js';
import { KIT, Climber } from '/src/climber.js';
import { ROUTE_TABLE } from '/src/shapes.js';

const qs = new URLSearchParams(location.search);
const str = (k, d) => qs.get(k) ?? d, num = (k, d) => (qs.has(k) ? +qs.get(k) : d);
const V3 = THREE.Vector3;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

let generateRoute, handsAt, waistAt, fallFrom;
try { ({ generateRoute, handsAt, waistAt, fallFrom } = await import('/src/route.js')); } catch (e) { console.warn('route.js unavailable, using the fake route', e); }
const routeId = str('route', 'miele');
let route;
if (generateRoute) route = generateRoute(routeId);
else { const m = await import('./fake_route.js'); route = (m.fakeRoute || m.default)(routeId); }
const angle = num('angle', route.angle ?? (ROUTE_TABLE.find((r) => r.id === routeId) || {}).angle ?? 10);

// ---- renderer, scene, wall
const canvas = document.getElementById('c'), hud = document.getElementById('hud');
if (str('hud', '1') === '0') hud.style.display = 'none';
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
const scene = new THREE.Scene();
scene.userData.tier = str('tier', 'mid');
scene.background = new THREE.Color(str('sky', '#a9cbe8'));
const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 120);
scene.add(new THREE.HemisphereLight('#dbe8ff', '#9a8468', 1.15));
const sun = new THREE.DirectionalLight('#ffd9a8', 2.4);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 6, bottom: -6, near: 1, far: 40 });
scene.add(sun, sun.target);

const wall = new THREE.Group();
wall.rotation.x = THREE.MathUtils.degToRad(angle);
scene.add(wall);
{
  // the rock: a flat pale face (warm limestone or orange tufa), a darker band every metre to read heights
  const tufa = route.crag === 'sirena', H = route.length + 3;
  const face = new THREE.Mesh(new THREE.PlaneGeometry(9, H, 1, 1), new THREE.MeshLambertMaterial({ color: tufa ? '#cf9a6a' : '#d8cbb2' }));
  face.position.set(0, H / 2 - 0.5, 0); face.receiveShadow = true;
  wall.add(face);
  const marks = [];
  for (let y = 1; y < H; y++) { const g = new THREE.PlaneGeometry(9, 0.012); g.translate(0, y, 0.002); marks.push(g); }
  wall.add(new THREE.Mesh(KIT.merge(marks), new THREE.MeshBasicMaterial({ color: tufa ? '#b88458' : '#c4b79f' })));
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshLambertMaterial({ color: '#8f9068' }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  scene.add(ground);
  // holds (chalked lumps for the hands, dark rubber for the feet) and the hangers
  const lump = new THREE.SphereGeometry(1, 10, 8), hm = new THREE.MeshLambertMaterial({ color: '#f3efe6' }), fm = new THREE.MeshLambertMaterial({ color: '#4b443d' });
  const hands = route.holds.filter((h) => route.roles[h.id] !== 'foot'), feet = route.holds.filter((h) => route.roles[h.id] === 'foot');
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new V3(), p = new V3();
  for (const [list, mat, k] of [[hands, hm, 1], [feet, fm, 0.55]]) {
    const im = new THREE.InstancedMesh(lump, mat, Math.max(1, list.length));
    list.forEach((h, i) => im.setMatrixAt(i, M.compose(p.set(h.x, h.y, 0), q, s.set(0.075 * k * (h.size || 1), 0.04 * k, 0.035 * k))));
    im.count = list.length; im.receiveShadow = true;
    wall.add(im);
  }
  const hanger = new THREE.BoxGeometry(0.05, 0.06, 0.012), bm = new THREE.MeshLambertMaterial({ color: '#a9afb8' });
  const ib = new THREE.InstancedMesh(hanger, bm, route.bolts.length + 2);
  route.bolts.forEach((b, i) => ib.setMatrixAt(i, M.compose(p.set(b.x, b.y, 0.008), q, s.set(1, 1, 1))));
  ib.setMatrixAt(route.bolts.length, M.compose(p.set(route.anchor.x - 0.1, route.anchor.y, 0.008), q, s.set(1, 1, 1)));
  ib.setMatrixAt(route.bolts.length + 1, M.compose(p.set(route.anchor.x + 0.1, route.anchor.y, 0.008), q, s.set(1, 1, 1)));
  wall.add(ib);
}
wall.updateMatrixWorld(true);
const toLocal = (x, y, z, out) => wall.worldToLocal(out.set(x, y, z));

// ---- the cast
const climber = new RopeClimber(wall, { kickTop: 0, matTop: 0 });
climber.frame(angle);
const rope = createRope(wall, KIT);
const belayer = createBelayer(wall, KIT, { kickTop: 0, matTop: 0 });
rope.setRoute(route);
rope.attach(climber);
rope.attachBelayer(belayer);
const belayAt = toLocal(num('bx', 0.95), 0, num('bz', 2.1), new V3());
belayer.update(0, 0, angle, null);
belayer.place(belayAt);

const log = [];
climber.onCatch = (d) => { log.push({ type: 'catch', t: +now.toFixed(3), dist: +d.toFixed(2) }); belayer.brace(); };
climber.onBrace = (v) => log.push({ type: 'brace', t: +now.toFixed(3), v: +v.toFixed(2) });
climber.onSettle = () => log.push({ type: 'settle', t: +now.toFixed(3) });
climber.onGround = () => log.push({ type: 'ground', t: +now.toFixed(3) });

// ---- scenario state
const nSt = route.stances.length, nB = route.bolts.length;
const S = {
  state: 'climb', stance: 0, clipped: new Array(nB).fill(false), hung: new Array(nB).fill(false),
  gear: null, draws: 0, clip: null, lowerV: 0, t0: 0,
};
let now = 0, minH = Infinity, maxErr = 0, bad = false, catchT = null, settleT = null;
const last = () => S.clipped.lastIndexOf(true);
const gateTmp = new V3(), hangerTmp = new V3(), vTmp = new V3();

function stanceIdx(v) {
  if (v == null || Number.isNaN(+v)) return 0;
  v = +v;
  return clamp(v < 1 || (v === 1 && !Number.isInteger(v)) ? Math.round(v * (nSt - 1)) : v | 0, 0, nSt - 1);
}
function inputAt(st) {
  const I = climber.input, hd = handsAt ? handsAt(route, st) : route.start, F = route.stances[st];
  const hL = route.holds[hd.L], hR = route.holds[hd.R];
  I.HL.set(hL.x, hL.y + 0.012, 0.035); I.HR.set(hR.x, hR.y + 0.012, 0.035);
  I.FL.set(F.FL.x, F.FL.y + 0.03, (F.FL.z ?? 0.04) + 0.075); I.FR.set(F.FR.x, F.FR.y + 0.03, (F.FR.z ?? 0.04) + 0.075);
  I.drivenL = I.drivenR = false; I.gripL = I.gripR = 1; I.feetOn = true; I.look = null;
  I.driveS.set(0, 0, 0); I.driveP.set(0, 0, 0);
  return I;
}
function applyGear(o) {
  const g = o.gear;
  if (g === '0' || g === 0 || g === null) { S.gear = null; climber.setGear(null); rope.setVisible(o.rope === '1'); return; }
  const [shoes = 'allround', rp = 'workhorse', draws = '8', extra = ''] = String(g ?? 'allround,workhorse,8').split(',');
  S.gear = { shoes, rope: rp, draws: +draws, chalk: 'block', extra: extra || null, helmet: true };
  climber.setGear(S.gear);
  rope.setLook(GEAR_LOOK.rope[rp] || GEAR_LOOK.rope.workhorse);
  belayer.setLook(GEAR_LOOK.rope[rp] || GEAR_LOOK.rope.workhorse);
  rope.setVisible(true);
}
function syncRope() {
  rope.setState({ hung: S.hung, clipped: S.clipped, top: S.top });
  const used = S.hung.filter(Boolean).length + S.clipped.filter((c, i) => c && !S.hung[i]).length;
  S.draws = Math.max(0, (S.gear ? S.gear.draws : 0) - used);
}
// pose a scenario: opts has the keys of the query string
function set(state, o = {}) {
  S.state = state; S.clip = null; S.lowerV = 0; S.t0 = now; S.top = false; S.spec = null;
  log.length = 0; minH = Infinity; maxErr = 0; bad = false; catchT = settleT = null;
  applyGear(o);
  const st = S.stance = stanceIdx(o.stance ?? 0.4);
  const tieY = waistAt ? waistAt(route, st) : route.holds[route.start.L].y - 0.55;
  // clipped: all the bolts below her waist, or the first n
  const nClip = o.clipped != null ? clamp(+o.clipped | 0, 0, nB) : route.bolts.filter((b) => b.y < tieY + 0.25).length;
  for (let i = 0; i < nB; i++) { S.clipped[i] = i < nClip; S.hung[i] = i < nClip || (!!o.hungAll && true); }
  if (o.hung && nClip < nB) S.hung[nClip] = true;
  syncRope();
  climber.setDraws(S.draws);
  rope.setSlack(+(o.slack ?? 0.35)); rope.setHand(null); rope.pull(0); rope.reset();
  belayer.setVisible(o.belayer !== '0');
  if (state === 'hang' || state === 'lower') {
    const top = state === 'lower' || o.top;
    if (top) { for (let i = 0; i < nB; i++) S.clipped[i] = S.hung[i] = true; S.top = true; }
    syncRope(); climber.setDraws(S.draws);
    primeRope();
    const A = top ? rope.anchorGate(gateTmp) : rope.gate(Math.max(0, last()), gateTmp);
    climber.placeClimbing(inputAt(st));
    climber.hangOn(A, +(o.len ?? 1.6));
    S.lowerV = state === 'lower' ? +(o.v ?? 1.1) : 0;
    S.anchor = A.clone();
  } else {
    climber.placeClimbing(inputAt(st));
    climber.setExpr('focus');
    for (let k = 0; k < 90; k++) tick(1 / 60);
    if (state === 'clip') {
      const b = route.bolts[nClip] || route.bolts[nB - 1];
      S.clip = { bolt: b.i, p: +(o.p ?? 0), T: +(o.T ?? 0.9), run: !!o.runClip, hand: o.hand || (b.x >= climber.P.x ? 'R' : 'L'), took: false, pre: S.hung[b.i], done: false };
      for (let k = 0; k < (S.clip.run ? 1 : 50); k++) tick(1 / 60);
    }
    if (state === 'fall') {
      const clipping = !!o.clipping;
      if (clipping) { const b = route.bolts[nClip] || route.bolts[nB - 1]; S.clip = { bolt: b.i, p: 0.8, T: 0.9, run: false, hand: b.x >= climber.P.x ? 'R' : 'L', took: false, pre: S.hung[b.i], done: false }; for (let k = 0; k < 40; k++) tick(1 / 60); }
      startFall(clipping, o);
    }
    if (state === 'cheer') belayer.cheer();
  }
  log.length = 0; minH = Infinity; maxErr = 0; bad = false; catchT = settleT = null; S.t0 = now;
  if (o.t) for (let k = Math.round(+o.t * 60); k > 0; k--) tick(1 / 60);
}
function primeRope() { for (let k = 0; k < 3; k++) rope.update(1 / 60, climber.g); }
// a rope fall exactly as the director would start it
function startFall(clipping, o = {}) {
  const li = last();
  S.clip = null; rope.setHand(null); rope.pull(0);
  if (li < 0) { climber.fall('fall'); S.state = 'ground'; return; }
  const A = rope.gate(li, gateTmp), tieY = climber.tie.y, stretch = +(o.stretch ?? 0.06);
  // the rules' fall from this stance (route.js fallFrom); o.free = ignore them, just slack and stretch
  const rule = fallFrom && !o.free ? fallFrom(route, S.stance, li, { stretch }, clipping) : null;
  if (rule && rule.ground) { climber.fall('fall'); S.state = 'ground'; S.spec = { ground: true, dist: rule.dist }; return; }
  const spec = ropeSpec(climber.tie, A, { slack: 0.6 + (clipping ? 1.2 : 0), ropeOut: tieY + 1.5, stretch, dist: rule ? rule.dist : null, up: climber.wup });
  S.spec = { len: spec.len, stretch: spec.stretch, over: tieY - A.y, dist: rule ? rule.dist : null };
  S.anchor = A.clone(); S.state = 'fall';
  climber.setExpr('fall');
  climber.fall('rope', vTmp.set(+(o.vx ?? 0), 0, 0.5), spec);
}

// ---- one simulation step: the order a director must keep
function tick(dt) {
  now += dt;
  const C = S.clip;
  if (climber.mode === 'climb') {
    inputAt(S.stance);
    if (C && !C.done) {
      if (C.run) C.p += dt / C.T;
      const b = route.bolts[C.bolt];
      const r = climber.clipPose(C.p, { hand: C.hand, bolt: hangerTmp.set(b.x, b.y, 0.016), gate: rope.gate(C.bolt, gateTmp), hung: C.pre });
      if (r.took && !C.took && !C.pre) { C.took = true; climber.setDraws(climber.draws.n - 1, C.hand); }
      if (r.hung && !S.hung[C.bolt]) { S.hung[C.bolt] = true; rope.setState({ hung: S.hung, clipped: S.clipped }); }
      if (r.hold) { rope.setHand(climber.J['h' + C.hand]); rope.pull(r.pull); } else rope.setHand(null);
      if (C.run && C.p >= 1) { // the gate snaps: the rope is in
        S.clipped[C.bolt] = true; rope.setState({ hung: S.hung, clipped: S.clipped }); rope.setHand(null); rope.pull(0);
        C.done = true; log.push({ type: 'clip', t: +now.toFixed(3), bolt: C.bolt });
      }
    }
  } else if (climber.mode === 'hang' && S.lowerV > 0) climber.lowerBy(S.lowerV * dt);
  climber.update(dt, now, angle);
  belayer.update(dt, now, angle, climber.J.head);
  rope.update(dt, climber.g);
  // measures
  const h = climber.height, st = rope.stats();
  if (climber.roped) { if (h < minH) minH = h; if (st.err > maxErr) maxErr = st.err; }
  if (!Number.isFinite(climber.P.x + climber.P.y + climber.P.z + climber.J.hL.x + climber.J.ftR.y + rope.lowestPoint().y)) bad = true;
  if (catchT === null && log.some((e) => e.type === 'catch')) catchT = now - S.t0;
  if (settleT === null && climber.settled && S.state === 'fall') settleT = now - S.t0;
}

// ---- cameras (world coordinates)
const camName = () => S.cam || str('cam', 'game');
const focusL = new V3(), focusW = new V3(), pos = new V3(), look = new V3(), right = new V3(), tmpW = new V3();
function frameCamera() {
  const portrait = innerWidth < innerHeight, cam = camName();
  camera.fov = portrait ? 50 : 42;
  const span = S.span || num('span', 0);
  // [yaw deg, distance, height above the focus, thirds shift, look lift]
  const P = { game: [34, 4.6, 0.3, 0.2, 0.1], close: [26, 2.3, 0.25, 0, 0.1], gear: [32, 1.35, 0.05, 0, 0], back: [14, 1.5, 0.05, 0, -0.1],
    side: [82, 6, 0.2, 0, 0], belayer: [38, 3.2, 0.5, 0, 0], wide: [52, 9, 0.5, 0, 0], front: [0, 3.2, 0.1, 0, 0] }[cam] || [34, 4.6, 0.3, 0.2, 0.1];
  if (cam === 'belayer') focusL.copy(belayer.figure.P).addScaledVector(climber.wup, 0.25);
  else if (cam === 'wide') focusL.copy(climber.P).lerp(belayer.figure.P, 0.5);
  else if (cam === 'side' && S.anchor && climber.roped) focusL.copy(climber.P).lerp(S.anchor, 0.5);
  else if (cam === 'gear' || cam === 'back') focusL.copy(climber.P).addScaledVector(climber.up, 0.12);
  else focusL.copy(climber.S).lerp(climber.P, 0.5);
  if (S.focus) focusL.copy(S.focus);
  focusW.copy(focusL); wall.localToWorld(focusW);
  const yaw = THREE.MathUtils.degToRad(S.yaw ?? num('yaw', P[0]));
  let D = S.dist ?? num('dist', P[1]);
  if (span > 0) D = span / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  pos.set(focusW.x + Math.sin(yaw) * D, Math.max(0.25, focusW.y + (S.dy ?? num('dy', P[2]))), focusW.z + Math.cos(yaw) * D);
  camera.position.copy(pos); camera.up.set(0, 1, 0); camera.lookAt(focusW); camera.updateMatrixWorld();
  right.setFromMatrixColumn(camera.matrixWorld, 0);
  look.copy(focusW).addScaledVector(right, -P[3]); look.y += P[4];
  camera.lookAt(look); camera.updateProjectionMatrix(); camera.updateMatrixWorld();
  // the sun follows the focus (one shadow box around the climber)
  sun.target.position.copy(focusW); sun.position.copy(focusW).add(tmpW.set(-5, 9, 7)); sun.target.updateMatrixWorld();
}

// ---- loop
const lock = qs.has('lock');
let frames = 0, lastT = performance.now(), fps = 0, fN = 0, fT = lastT;
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
function frame(t) {
  const dt = Math.min(0.05, (t - lastT) / 1000); lastT = t;
  if (!lock && dt > 0) tick(dt);
  frameCamera();
  renderer.render(scene, camera);
  frames++; fN++;
  if (t - fT > 500) { fps = (fN * 1000) / (t - fT); fN = 0; fT = t; }
  if (frames % 15 === 3 && str('hud', '1') !== '0') {
    const i = info();
    hud.textContent = `${route.id} ${angle}° · ${S.state} · ${climber.mode} · stance ${S.stance}/${nSt - 1}\nh ${i.height} m · rope err ${(i.ropeErr * 100).toFixed(1)}% · ${fps.toFixed(0)} fps · calls ${renderer.info.render.calls}\n${log.slice(-3).map((e) => JSON.stringify(e)).join('\n')}`;
  }
  if (frames >= 3) window.__ROPE.ready = true;
  requestAnimationFrame(frame);
}
function info() {
  const st = rope.stats();
  return {
    state: S.state, mode: climber.mode, settled: climber.settled, roped: climber.roped, height: +climber.height.toFixed(3), minHeight: +minH.toFixed(3),
    tie: climber.tie.toArray().map((v) => +v.toFixed(3)), ropeErr: +st.err.toFixed(4), maxRopeErr: +maxErr.toFixed(4), ropeLow: +(-rope.lowestPoint().dot(climber.g)).toFixed(3),
    nan: bad, catchT: catchT && +catchT.toFixed(2), settleT: settleT && +settleT.toFixed(2), spec: S.spec || null, draws: climber.draws.n, clipped: S.clipped.filter(Boolean).length,
    calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, log: log.slice(), fps: +fps.toFixed(0),
  };
}
// A RopeClimber that wore gear and took it off against a plain Climber: same inputs, same pose?
function boardCheck() {
  const g = new THREE.Group(); g.rotation.x = THREE.MathUtils.degToRad(40);
  const A = new Climber(g), B = new RopeClimber(g);
  B.setGear({ shoes: 'talons', rope: 'feather', draws: 9, extra: 'kneepad', helmet: true }); B.setGear(null);
  const rnd = Math.random; Math.random = () => 0.5;
  let maxDiff = 0, frames = 0, t = 0;
  const inp = { HL: new V3(-0.25, 2.2, 0.03), HR: new V3(0.2, 2.35, 0.03), FL: new V3(-0.2, 1.1, 0.1), FR: new V3(0.25, 1.2, 0.1) };
  const both = (f) => { f(A); f(B); };
  const run = (n, drive) => { for (let k = 0; k < n; k++) { t += 1 / 60; both((c) => { if (drive) drive(c, k); c.update(1 / 60, t, 40); }); frames++;
    for (const j in A.J) maxDiff = Math.max(maxDiff, A.J[j].distanceTo(B.J[j])); maxDiff = Math.max(maxDiff, A.tail[A.tail.length - 1].distanceTo(B.tail[B.tail.length - 1]), Math.abs(A.headQ.angleTo(B.headQ))); } };
  both((c) => { c.frame(40); c.placeClimbing(inp); });
  run(120, (c, k) => { const I = c.input; I.HR.set(0.2 + 0.3 * Math.sin(k * 0.05), 2.35 + 0.4 * Math.sin(k * 0.04), 0.03 + 0.1 * Math.sin(k * 0.1)); I.drivenR = true; I.feetOn = k < 60 || k > 90; I.driveP.set(0, 0.05 * Math.sin(k * 0.2), 0.1 * Math.sin(k * 0.13)); });
  both((c) => c.fall('fall')); run(150);
  both((c) => c.placeStanding(new V3(0, -0.4, 1.2))); run(90);
  both((c) => c.fall('drop', new V3(0, 0.5, 0.4))); run(120);
  Math.random = rnd;
  const gp = B.gp, visibleGear = !!gp && Object.values(gp).some((m) => m && m.isObject3D && m.visible);
  let colors = ['shoe', 'rand', 'sole', 'strap'].every((k) => A.mat[k].color.equals(B.mat[k].color)) && A.tieAnchor.equals(B.tieAnchor);
  for (const sd of ['L', 'R']) colors = colors && B.parts['toe' + sd].rotation.x === 0 && B.parts['toe' + sd].position.lengthSq() === 0 && B.parts['heel' + sd].scale.x === 1;
  g.remove(A.root, B.root);
  return { maxDiff, frames, visibleGear, colors };
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
window.__ROPE = {
  ready: false, climber, rope, belayer, route, wall, scene, camera, renderer, S, angle,
  set(state, o = {}) { for (const k of ['cam', 'span', 'yaw', 'dist', 'dy', 'focus']) S[k] = o[k] ?? undefined; set(state, o); return nextFrame(); },
  run(sec) { for (let k = Math.round(sec * 60); k > 0; k--) tick(1 / 60); return nextFrame().then(info); },
  view(o) { Object.assign(S, o); return nextFrame(); },
  info, tick, startFall, boardCheck,
  // garbage check: bytes of JS heap per simulated frame over n steps (needs --enable-precise-memory-info)
  heap(n = 600) { const m = performance.memory; if (!m) return null; const h0 = m.usedJSHeapSize; for (let k = 0; k < n; k++) tick(1 / 60); return (m.usedJSHeapSize - h0) / n; },
};
// initial scenario from the query string
const o0 = Object.fromEntries(qs.entries());
if (qs.has('clipping')) o0.clipping = true;
if (qs.has('run')) o0.runClip = true;
set(str('state', 'climb'), o0);
requestAnimationFrame(frame);

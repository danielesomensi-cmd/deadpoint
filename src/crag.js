// DEADPOINT: Open Air — the crag venue (TECH 2.7 / 2.8): the outdoor world.
// One terrain engine, two crags by parameters (src/crag/look.js CRAG_LOOK):
//   crag/face.js     the rock of one route: a displaced sheet with baked light, flat in the corridor
//   crag/marks.js    what sits on it: sculpted holds, chalk, rubber, tick marks, hangers, the anchor
//   crag/env.js      everything else: cliffs, terrain, sea or valley, trees, birds, motes, shafts
//   crag/shaders.js  the materials ("painted light"), crag/grade.js the final grade pass
// The venue shares the game's renderer and camera and has its own scene. It draws no rope, no
// quickdraws, no belayer and no climber. Nothing here allocates per frame.
import * as THREE from 'three';
import { CRAG_LOOK } from './crag/look.js';
import { makeUniforms, rockMaterial, skyMaterial, puffMaterial } from './crag/shaders.js';
import { makeNoiseTex, makeRockTex, makeDecalAtlas } from './crag/textures.js';
import { buildFace } from './crag/face.js';
import { buildMarks, gripDepth } from './crag/marks.js';
import { buildEnv } from './crag/env.js';
import { GradePass } from './crag/grade.js';
import { deg, clamp, lerp, smooth } from './crag/noise.js';

export { CRAG_LOOK };
export { GradePass };

const V3 = THREE.Vector3;
const TIER = {
  high: { shadow: 2048, rockTex: 1024, noiseTex: 256, skyFull: true, puffs: 48 },
  mid: { shadow: 1024, rockTex: 512, noiseTex: 256, skyFull: true, puffs: 36 },
  low: { shadow: 0, rockTex: 256, noiseTex: 128, skyFull: false, puffs: 20 },
};
const SHADOW_HALF = 3.4; // half size of the sun's shadow box around the focus (m)
const NPUFF = 48;

export function createCrag(world, { tier = 'mid' } = {}) {
  const { renderer, camera } = world;
  const scene = new THREE.Scene();
  scene.userData.tier = tier;
  const wall = new THREE.Group();
  scene.add(wall);
  const U = makeUniforms();
  const grade = new GradePass();
  let Q = TIER[tier] || TIER.mid;
  let look = null, cragId = null, route = null, beta = {}, face = null, faceMesh = null, marks = null, env = null, active = false;
  let angle = 0, cs = 1, sn = 0;
  const times = { crag: 0, face: 0, textures: 0, env: 0, marks: 0 };
  const sunDir = new V3(0, 1, 0);
  const stat = { calls: 0, triangles: 0 };
  scene.onAfterRender = () => { stat.calls = renderer.info.render.calls; stat.triangles = renderer.info.render.triangles; };

  // ---- lights: they only reach the things other modules add (climber, rope, belayer). The crag's
  // own materials read the same sun from the shared uniforms.
  const sun = new THREE.DirectionalLight('#ffffff', 2.5);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.025; sun.shadow.radius = 2.5;
  Object.assign(sun.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 70 });
  const hemi = new THREE.HemisphereLight('#ffffff', '#ffffff', 0.8);
  const rim = new THREE.DirectionalLight('#a9c2ff', 0.5);
  scene.add(sun, sun.target, hemi, rim);
  scene.fog = new THREE.FogExp2('#c8d6ea', 0.0004); // for foreign materials only (ours fade by airPerspective)

  // ---- shared textures and materials (built at the first setCrag, rebuilt when the tier changes)
  let mats = null, sky = null, puffs = null;
  const wallUp = new V3(0, 1, 0);
  function ensureShared() {
    if (mats) return;
    const t0 = performance.now();
    U.uNoise.value = makeNoiseTex(Q.noiseTex);
    U.uRock.value = makeRockTex(Q.rockTex, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    U.uAtlas.value = makeDecalAtlas(Q.rockTex >= 512 ? 512 : 256);
    mats = { rock: rockMaterial(U, { near: true, wallUp }), sky: skyMaterial(U, Q.skyFull), puff: puffMaterial(U) };
    sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mats.sky);
    sky.frustumCulled = false; sky.renderOrder = -10;
    scene.add(sky);
    // chalk / dust puffs: wall-local points, alive ones integrated in update()
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NPUFF * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aLife', new THREE.BufferAttribute(new Float32Array(NPUFF * 2).fill(1), 2).setUsage(THREE.DynamicDrawUsage));
    puffs = new THREE.Points(g, mats.puff); puffs.frustumCulled = false; puffs.renderOrder = 8; puffs.visible = false;
    wall.add(puffs);
    times.textures = performance.now() - t0;
  }
  function disposeShared() {
    if (!mats) return;
    for (const k of ['uNoise', 'uRock', 'uAtlas']) { U[k].value.dispose(); U[k].value = null; }
    scene.remove(sky); sky.geometry.dispose(); wall.remove(puffs); puffs.geometry.dispose();
    for (const k in mats) mats[k].dispose();
    mats = sky = puffs = null;
  }

  const view = { exposure: 1, bloom: { strength: 0.4, radius: 0.5, threshold: 1.25 }, near: 0.05, far: 9000, fov: { portrait: 60, landscape: 50 }, final: grade };

  function applyLook() {
    const L = look, c = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
    const el = deg(L.sun.el), h = Math.hypot(L.sun.dir[0], L.sun.dir[1]);
    sunDir.set((L.sun.dir[0] / h) * Math.cos(el), Math.sin(el), (L.sun.dir[1] / h) * Math.cos(el)).normalize();
    U.uSunDir.value.copy(sunDir);
    U.uSunCol.value.copy(c(L.sun.color, L.sun.rock));
    U.uSkyCol.value.copy(c(L.ambient.sky, L.ambient.skyK));
    U.uBounceCol.value.copy(c(L.ambient.bounce, L.ambient.bounceK));
    U.uHazeWarm.value.set(L.sky.hazeWarm); U.uHazeCool.value.set(L.sky.hazeCool);
    U.uSkyZen.value.set(L.sky.zenith); U.uSkyMid.value.set(L.sky.mid);
    U.uCloudLit.value.set(L.sky.cloudLit); U.uCloudShade.value.set(L.sky.cloudShade);
    U.uCloud.value.fromArray(L.sky.cloud); U.uCirrus.value.fromArray(L.sky.cirrus);
    U.uSunSize.value.fromArray(L.sky.sunSize); U.uSunGlow.value.set(L.sky.sunGlow[0], L.sky.sunGlow[1], L.sky.sunGlow[2], 0);
    U.uSunDisc.value.set(L.sun.disc);
    U.uFog.value.fromArray(L.fog);
    const R = L.rock;
    U.uRkBase.value.set(R.base); U.uRkBed.value.set(R.bed); U.uRkStreak.value.set(R.streak); U.uRkPatina.value.set(R.patina);
    U.uRkDark.value.set(R.dark); U.uRkPolish.value.set(R.polish);
    U.uRkScale.value.set(R.scale[0], R.scale[1], R.scale[2], 0);
    U.uRkBedP.value.fromArray(R.bed_); U.uRkStreakP.value.fromArray(R.streakP); U.uRkThr.value.fromArray(R.thr);
    U.uRkMix.value.fromArray(R.mix); U.uRkDetail.value.fromArray(R.detail); U.uRkLight.value.set(R.light[0], R.light[1], R.light[2], 0);
    U.uChalkCol.value.copy(c(L.chalk.color, L.chalk.gain)); U.uRubberCol.value.set(L.chalk.rubber);
    U.uChalkGlow.value.setScalar(L.chalk.glow);
    const E = L.env, W = E.water, T = E.terrace;
    U.uTer.value.set(T.step, T.warp, T.wall, 1); U.uTerCol.value.set(T.color);
    U.uSeaDeep.value.set(W.deep); U.uSeaShallow.value.set(W.shallow); U.uFoamCol.value.set(W.foam);
    U.uSeaP.value.set(W.ripple, W.path, W.sparkle, W.glitter);
    U.uShaftCol.value.copy(c(E.shaft[0], E.shaft[1]));
    U.uWind.value.fromArray(E.wind);
    sun.color.set(L.sun.color); sun.intensity = L.sun.actor;
    hemi.color.set(L.ambient.sky); hemi.groundColor.set(L.ambient.bounce); hemi.intensity = L.ambient.hemi;
    rim.color.set(L.ambient.rim[0]); rim.intensity = L.ambient.rim[1];
    rim.position.set(4, 3, -1.5);
    scene.fog.color.set(L.sky.hazeCool); scene.fog.density = L.fog[0];
    Object.assign(view, { exposure: L.view.exposure, far: L.view.far });
    Object.assign(view.bloom, L.view.bloom); Object.assign(view.fov, L.view.fov);
    grade.setLook(L.grade);
    if (active && world.setView) world.setView({ ...view, scene });
  }

  // ---- crag: the environment (one at a time; switching crags rebuilds it)
  function setCrag(id) {
    if (id === cragId && env) return;
    if (!CRAG_LOOK[id]) id = 'lumera';
    const t0 = performance.now();
    cragId = id; look = CRAG_LOOK[id];
    ensureShared();
    applyLook();
    if (env) { scene.remove(env.group); env.dispose(); }
    env = buildEnv(look, tier, U, sunDir);
    scene.add(env.group);
    times.env = env.ms;
    times.crag = performance.now() - t0;
    // a bare prow until a route of this crag is set (the hub's vista)
    if (!route || route.crag !== id) { const [length, ang] = look.face.bare; buildRoute({ kind: 'route', id: 'bare:' + id, crag: id, length, angle: ang, holds: [], moves: [], stances: [], roles: {}, bolts: [], anchor: { x: 0, y: length }, secs: [], bare: true }, {}); }
  }

  // ---- route: face + marks
  const LINE_DY = 0.5; let lineX = new Float32Array(2);
  function buildRoute(r, b) {
    const t0 = performance.now();
    route = r; beta = b || {};
    angle = r.angle; cs = Math.cos(deg(angle)); sn = Math.sin(deg(angle));
    wall.rotation.x = deg(angle);
    wall.updateMatrixWorld(true);
    wallUp.set(0, cs, sn);
    if (face) { face.dispose(); wall.remove(faceMesh); }
    if (marks) { wall.remove(marks.group); marks.dispose(); marks = null; }
    face = buildFace(r, look, tier, sunDir);
    faceMesh = new THREE.Mesh(face.geo, mats.rock);
    faceMesh.receiveShadow = true; faceMesh.castShadow = false; faceMesh.name = 'face';
    wall.add(faceMesh);
    times.face = performance.now() - t0;
    const t1 = performance.now();
    if (!r.bare) { marks = buildMarks({ route: r, face, look, tier, U, wallUp, beta }); wall.add(marks.group); }
    times.marks = performance.now() - t1;
    // the line of the route: mean x of the hand holds by height (cameras)
    const n = Math.ceil(r.length / LINE_DY) + 1; lineX = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      let s = 0, w = 0;
      for (const h of r.holds) { if (r.roles[h.id] === 'foot') continue; const d = Math.abs(h.y - k * LINE_DY); if (d < 2.2) { const ww = 2.2 - d; s += h.x * ww; w += ww; } }
      lineX[k] = w ? s / w : (k ? lineX[k - 1] : 0);
    }
    venue.dims.top = r.length;
    sweep.t0 = -1; sweep.ptr = marks ? marks.marks.length : 0; U.uMark.value.set(1e6, -1, 0);
    setFocus(_f.set(0, 1.5, 0.3));
  }
  function setRoute(r, { beta: b = {} } = {}) {
    if (!look || (r.crag && r.crag !== cragId)) { route = r; setCrag(r.crag || cragId || 'lumera'); }
    buildRoute(r, b);
  }
  const xOfLine = (y) => { const f = clamp(y / LINE_DY, 0, lineX.length - 1), i = Math.min(lineX.length - 2, Math.floor(f)); return lineX.length < 2 ? 0 : lerp(lineX[i], lineX[i + 1], f - i); };

  // ---- marks: the reveal sweep (a glint running up the chalk) and the breathing next hold
  const sweep = { t0: -1, ptr: 0, step: 0.04 };
  function showProblem(p, instant) {
    if (p && p !== route && p.kind === 'route') setRoute(p, { beta });
    const n = marks ? marks.marks.length : 0;
    sweep.t0 = -1; sweep.ptr = instant ? n : 0; sweep.step = Math.min(0.05, 1.6 / Math.max(1, n));
    U.uMark.value.x = instant ? 1e6 : -10;
  }
  function scheduleSweep(t0) { sweep.t0 = t0; sweep.ptr = 0; U.uMark.value.x = -10; }
  function revealAll() { sweep.t0 = -1; sweep.ptr = marks ? marks.marks.length : 0; U.uMark.value.x = 1e6; }
  function updateMarks(now, nextId, onFirstOn) {
    U.uMark.value.y = nextId == null ? -1 : nextId;
    if (sweep.t0 < 0 || !marks) return;
    const front = (now - sweep.t0) / sweep.step, M = marks.marks;
    U.uMark.value.x = front;
    while (sweep.ptr < M.length && M[sweep.ptr].order <= front) { if (onFirstOn) onFirstOn(M[sweep.ptr]); sweep.ptr++; }
    if (front > M.length + 4) revealAll();
  }

  // ---- puffs
  const pv = new Float32Array(NPUFF * 3); let pNext = 0, pAlive = 0;
  function puff(p, n = 6, power = 1) {
    if (!puffs) return;
    const P = puffs.geometry.attributes.position.array, A = puffs.geometry.attributes.aLife.array;
    n = Math.min(n | 0, Q.puffs);
    for (let k = 0; k < n; k++) {
      const i = pNext; pNext = (pNext + 1) % Q.puffs;
      const a = Math.random() * 6.283, r = Math.random(), sp = (0.25 + 0.6 * Math.random()) * power;
      P[i * 3] = p.x + Math.cos(a) * r * 0.04; P[i * 3 + 1] = p.y + Math.sin(a) * r * 0.04; P[i * 3 + 2] = p.z + 0.02;
      pv[i * 3] = Math.cos(a) * sp * 0.6; pv[i * 3 + 1] = Math.sin(a) * sp * 0.6 + 0.12; pv[i * 3 + 2] = (0.25 + 0.5 * Math.random()) * sp;
      A[i * 2] = 0; A[i * 2 + 1] = (0.07 + 0.08 * Math.random()) * (0.7 + 0.3 * power);
    }
    pAlive = Q.puffs; puffs.visible = true;
  }
  function updatePuffs(dt) {
    if (!pAlive || !puffs) return;
    const P = puffs.geometry.attributes.position.array, A = puffs.geometry.attributes.aLife.array, drag = Math.exp(-2.6 * dt);
    let alive = 0;
    for (let i = 0; i < Q.puffs; i++) {
      if (A[i * 2] >= 1) continue;
      A[i * 2] += dt / 1.5; alive++;
      pv[i * 3] *= drag; pv[i * 3 + 1] = pv[i * 3 + 1] * drag - 0.25 * cs * dt; pv[i * 3 + 2] = pv[i * 3 + 2] * drag + 0.25 * sn * dt;
      P[i * 3] += (pv[i * 3] + U.uWind.value.x * 0.08) * dt; P[i * 3 + 1] += pv[i * 3 + 1] * dt; P[i * 3 + 2] += pv[i * 3 + 2] * dt;
    }
    puffs.geometry.attributes.position.needsUpdate = true; puffs.geometry.attributes.aLife.needsUpdate = true;
    pAlive = alive; if (!alive) puffs.visible = false;
  }

  // ---- the sun's shadow box follows the climber (snapped to shadow texels: no shimmer)
  const _f = new V3(), _fw = new V3(), _r = new V3(), _u = new V3(), _fl = new V3(0, 1.5, 0.3);
  function setFocus(p) {
    _fl.copy(p);
    _fw.set(p.x, p.y * cs - p.z * sn, p.y * sn + p.z * cs);
    U.uFocus.value.copy(_fw);
    if (Q.shadow) {
      _r.set(sunDir.z, 0, -sunDir.x).normalize(); _u.crossVectors(sunDir, _r);
      const tx = (2 * SHADOW_HALF) / Q.shadow, a = Math.round(_fw.dot(_r) / tx) * tx, b = Math.round(_fw.dot(_u) / tx) * tx, c = _fw.dot(sunDir);
      _fw.set(0, 0, 0).addScaledVector(_r, a).addScaledVector(_u, b).addScaledVector(sunDir, c);
    } else if (marks) marks.setBlob(p.x, p.y - 0.15, active && p.y > 0.9);   // low: a blob on the rock behind her
    sun.target.position.copy(_fw);
    sun.position.copy(_fw).addScaledVector(sunDir, 32);
    sun.target.updateMatrixWorld();
  }

  function setQuality(t) {
    t = TIER[t] ? t : 'mid';
    const changed = t !== tier;
    tier = t; Q = TIER[tier];
    scene.userData.tier = tier;
    sun.castShadow = Q.shadow > 0;
    if (Q.shadow && sun.shadow.mapSize.x !== Q.shadow) { sun.shadow.mapSize.set(Q.shadow, Q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
    if (changed && look) {
      // geometry densities and texture sizes belong to the tier: rebuild what exists (rare: the perf guard steps down once)
      const r = route, b = beta, id = cragId;
      if (face) { face.dispose(); wall.remove(faceMesh); face = null; }
      if (marks) { wall.remove(marks.group); marks.dispose(); marks = null; }
      if (env) { scene.remove(env.group); env.dispose(); env = null; }
      disposeShared(); cragId = null; route = r && !r.bare ? r : null;
      setCrag(id);
      if (r && !r.bare) buildRoute(r, b);
    }
  }
  sun.castShadow = Q.shadow > 0; if (Q.shadow) sun.shadow.mapSize.set(Q.shadow, Q.shadow);

  // ---- cameras (world coords). Both keep the climb on a third and the open air on the other two.
  const _c = new V3();
  function frontAt(y, out) { const f = face.front(clamp(y, 0, route.length)); return out.set(xOfLine(y), f[0], f[1]); }
  function orbit(focus, yawDeg, dist, dy, thirds, ly, outPos, outLook) {
    const yaw = deg(yawDeg), s = Math.sin(yaw), c = Math.cos(yaw);
    outPos.set(focus.x + s * dist, Math.max(focus.y + dy, 0.8), focus.z + c * dist);
    outLook.set(focus.x - c * thirds, focus.y + ly, focus.z + s * thirds);
  }
  // hub background: the whole prow from the right, drifting slowly
  function vista(t, outPos, outLook) {
    const Vv = look.vista, L = route.length, port = camera.aspect < 1;
    frontAt(L * Vv.h, _c);
    const sway = Math.sin(t * 0.05), bob = Math.sin(t * 0.033 + 1);
    orbit(_c, Vv.yaw + Vv.drift * sway, Vv.dist * (port ? 1.25 : 1) * (L / 22) * (1 + 0.03 * bob), Vv.dy + bob * 0.6, Vv.thirds * (port ? 0.75 : 1.35), 1.0 + (port ? 0 : -1), outPos, outLook);
  }
  // k 0..1: crane from the base to the anchor
  function flyover(k, outPos, outLook) {
    const e = smooth(0, 1, k), L = route.length, port = camera.aspect < 1;
    frontAt(lerp(1.4, L - 0.7, e), _c);
    orbit(_c, lerp(16, 48, e), lerp(5.2, 7.6, e) * (port ? 1 : 0.92), lerp(-0.4, 1.9, e), lerp(0.5, 1.5, e) * (port ? 1 : 1.7), lerp(1.3, -0.5, e), outPos, outLook);
  }

  const venue = {
    id: 'crag', scene, wall,
    get angle() { return angle; },
    setAngle() {},
    origin: 0,
    dims: { top: 12, floor: 0, width: 2.4 },
    hold: (id) => route.holds[id],
    gripPos: (id, out) => { const h = route.holds[id]; return out.set(h.x, h.y + 0.012, face.surfZ(h.x, h.y) + gripDepth(h)); },
    footPos: (f, out) => out.set(f.x, f.y + 0.03, face.surfZ(f.x, f.y) + (f.z ?? 0.04) + 0.075),
    showProblem, scheduleSweep, revealAll, updateMarks,
    puff,
    update(dt, simT) {
      U.uTime.value = simT;
      U.uPx.value = renderer.domElement.height / (2 * Math.tan(deg(camera.fov) / 2));
      updatePuffs(dt);
    },
    onLand() { puff(_c.set(_fl.x, 0.75 * sn + 0.05, 0.75 * cs), 10, 0.8); },
    enter() { active = true; }, leave() { active = false; },
    setQuality,
    view, director: null,
    setCrag, setRoute, setFocus,
    vista, flyover,
    groundPoint: (x, zOut, out) => out.set(x, zOut * sn, zOut * cs),
    sunDir,
    stats: () => stat,
    // extras (harness, director)
    lineX: xOfLine, frontAt,
    get face() { return face; }, get look() { return look; }, get env() { return env; }, get marks() { return marks; }, get route() { return route; }, times, U,
  };
  return venue;
}

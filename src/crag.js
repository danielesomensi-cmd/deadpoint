// DEADPOINT: Open Air — the crag venue (TECH 2.7 / 2.8): the outdoor world.
// One terrain engine, two crags by parameters (src/crag/look.js CRAG_LOOK):
//   crag/face.js     the rock of one route: a displaced sheet with baked light, flat in the corridor
//   crag/marks.js    what sits on it: sculpted holds, chalk, rubber, tick marks, hangers, the anchor
//   crag/env.js      everything else: sky, ridges, terrain, sea or valley, trees, birds, motes, shafts
//   crag/shaders.js  the materials ("painted light"), crag/grade.js the final grade pass
// The venue shares the game's renderer and camera and has its own scene. It draws no rope, no
// quickdraws, no belayer and no climber.
import * as THREE from 'three';
import { CRAG_LOOK } from './crag/look.js';
import { makeUniforms, rockMaterial, skyMaterial } from './crag/shaders.js';
import { makeNoiseTex, makeRockTex, makeDecalAtlas } from './crag/textures.js';
import { buildFace } from './crag/face.js';
import { GradePass } from './crag/grade.js';
import { deg } from './crag/noise.js';

export { CRAG_LOOK };
export { GradePass };

const V3 = THREE.Vector3;
const TIER = {
  high: { shadow: 2048, rockTex: 1024, noiseTex: 256, skyFull: true },
  mid: { shadow: 1024, rockTex: 512, noiseTex: 256, skyFull: true },
  low: { shadow: 0, rockTex: 256, noiseTex: 128, skyFull: false },
};
const SHADOW_HALF = 3.4; // half size of the sun's shadow box around the focus (m)

export function createCrag(world, { tier = 'mid' } = {}) {
  const { renderer, camera } = world;
  const scene = new THREE.Scene();
  scene.userData.tier = tier;
  const wall = new THREE.Group();
  scene.add(wall);
  const U = makeUniforms();
  const grade = new GradePass();
  let Q = TIER[tier] || TIER.mid;
  let look = null, cragId = null, route = null, face = null, faceMesh = null, active = false;
  let angle = 0, cs = 1, sn = 0;
  const times = { crag: 0, face: 0, textures: 0 };
  const sunDir = new V3(0, 1, 0);

  // ---- lights: they only reach the things other modules add (climber, rope, belayer). The crag's
  // own materials read the same sun from the shared uniforms.
  const sun = new THREE.DirectionalLight('#ffffff', 2.5);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.025; sun.shadow.radius = 2.5;
  Object.assign(sun.shadow.camera, { left: -SHADOW_HALF, right: SHADOW_HALF, top: SHADOW_HALF, bottom: -SHADOW_HALF, near: 1, far: 70 });
  const hemi = new THREE.HemisphereLight('#ffffff', '#ffffff', 0.8);
  const rim = new THREE.DirectionalLight('#a9c2ff', 0.5);
  scene.add(sun, sun.target, hemi, rim);
  scene.fog = new THREE.FogExp2('#c8d6ea', 0.0004); // for foreign materials only (ours fade by airPerspective)

  // ---- shared textures and materials (built at the first setCrag)
  let mats = null;
  const wallUp = new V3(0, 1, 0);
  function ensureShared() {
    if (mats) return;
    const t0 = performance.now();
    U.uNoise.value = makeNoiseTex(Q.noiseTex);
    U.uRock.value = makeRockTex(Q.rockTex, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    U.uAtlas.value = makeDecalAtlas(Q.rockTex >= 512 ? 512 : 256);
    mats = {
      rock: rockMaterial(U, { near: true, wallUp }),
      sky: skyMaterial(U, Q.skyFull),
    };
    times.textures = performance.now() - t0;
  }

  // ---- environment (placeholder: sky dome only; env.js replaces it)
  let sky = null;
  function buildEnv() {
    if (sky) return;
    sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mats.sky);
    sky.frustumCulled = false; sky.renderOrder = -10;
    scene.add(sky);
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

  function setCrag(id) {
    if (id === cragId) return;
    const t0 = performance.now();
    cragId = id; look = CRAG_LOOK[id];
    ensureShared();
    applyLook();
    buildEnv();
    times.crag = performance.now() - t0;
  }

  function setRoute(r, { beta = {} } = {}) {
    if (!look || r.crag !== cragId) setCrag(r.crag || cragId || 'lumera');
    const t0 = performance.now();
    route = r;
    angle = r.angle; cs = Math.cos(deg(angle)); sn = Math.sin(deg(angle));
    wall.rotation.x = deg(angle);
    wall.updateMatrixWorld(true);
    wallUp.set(0, cs, sn);
    if (face) { face.dispose(); wall.remove(faceMesh); }
    face = buildFace(r, look, tier, sunDir);
    faceMesh = new THREE.Mesh(face.geo, mats.rock);
    faceMesh.receiveShadow = true; faceMesh.castShadow = false;
    wall.add(faceMesh);
    venue.dims.top = r.length;
    setFocus(_f.set(0, 1.5, 0.3));
    times.face = performance.now() - t0;
  }

  // ---- the sun's shadow box follows the climber (snapped to shadow texels: no shimmer)
  const _f = new V3(), _fw = new V3(), _r = new V3(), _u = new V3();
  function setFocus(p) {
    _fw.set(p.x, p.y * cs - p.z * sn, p.y * sn + p.z * cs);
    U.uFocus.value.copy(_fw);
    if (Q.shadow) {
      _r.set(sunDir.z, 0, -sunDir.x).normalize(); _u.crossVectors(sunDir, _r);
      const tx = (2 * SHADOW_HALF) / Q.shadow, a = Math.round(_fw.dot(_r) / tx) * tx, b = Math.round(_fw.dot(_u) / tx) * tx, c = _fw.dot(sunDir);
      _fw.set(0, 0, 0).addScaledVector(_r, a).addScaledVector(_u, b).addScaledVector(sunDir, c);
    }
    sun.target.position.copy(_fw);
    sun.position.copy(_fw).addScaledVector(sunDir, 32);
    sun.target.updateMatrixWorld();
  }

  function setQuality(t) {
    tier = TIER[t] ? t : 'mid'; Q = TIER[tier];
    scene.userData.tier = tier;
    sun.castShadow = Q.shadow > 0;
    if (Q.shadow) {
      if (sun.shadow.mapSize.x !== Q.shadow) { sun.shadow.mapSize.set(Q.shadow, Q.shadow); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
    }
  }
  setQuality(tier);

  const venue = {
    id: 'crag', scene, wall,
    get angle() { return angle; },
    setAngle() {},
    origin: 0,
    dims: { top: 12, floor: 0, width: 2.4 },
    hold: (id) => route.holds[id],
    gripPos: (id, out) => { const h = route.holds[id]; return out.set(h.x, h.y + 0.012, face.surfZ(h.x, h.y) + 0.08); },
    footPos: (f, out) => out.set(f.x, f.y + 0.03, face.surfZ(f.x, f.y) + (f.z ?? 0.04) + 0.075),
    showProblem() {}, scheduleSweep() {}, revealAll() {}, updateMarks() {},
    puff() {},
    update(dt, simT) { U.uTime.value = simT; },
    onLand() {},
    enter() { active = true; }, leave() { active = false; },
    setQuality,
    view, director: null,
    setCrag, setRoute, setFocus,
    vista(t, outPos, outLook) { outPos.set(30, 14, 40); outLook.set(0, 10, 0); },
    flyover(k, outPos, outLook) { outPos.set(6, 2 + k * 20, 9); outLook.set(0, 2 + k * 20, 0); },
    groundPoint: (x, zOut, out) => out.set(x, zOut * sn, zOut * cs),
    sunDir,
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
    get face() { return face; }, get look() { return look; }, times, U,
  };
  return venue;
}

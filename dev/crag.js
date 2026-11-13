// DEV harness for src/crag.js (see dev/crag.html for the query parameters). Never built into dist/.
// The fake world mirrors src/world.js: one renderer (ACES, sRGB, PCF soft shadows), one camera, an
// EffectComposer RenderPass -> UnrealBloom -> post -> OutputPass -> final on high / mid, nothing on low.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createCrag } from '/src/crag.js';
import { Climber } from './_frozen/climber.js';
import { ROUTE_TABLE } from '/src/shapes.js';

const qs = new URLSearchParams(location.search);
const str = (k, d) => qs.get(k) ?? d, num = (k, d) => (qs.has(k) ? +qs.get(k) : d);
const V3 = THREE.Vector3;
const QUALITY = { high: { dpr: 2, bloom: true, msaa: 4 }, mid: { dpr: 1.5, bloom: true, msaa: 2 }, low: { dpr: 1, bloom: false, msaa: 0 } };

function fakeWorld(canvas, tier) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 60);
  const Q = QUALITY[tier];
  const view = { scene: new THREE.Scene(), exposure: 1, bloom: { strength: 0.5, radius: 0.3, threshold: 0.95 }, near: 0.05, far: 60, post: [], output: null, final: [] };
  let W = 1, H = 1, composer = null, renderPass, bloomPass, outputPass;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.dpr));
  const list = (p) => (p ? [].concat(p) : []);
  function chain() {
    if (!composer) return;
    renderPass.scene = view.scene;
    Object.assign(bloomPass, view.bloom); bloomPass.enabled = view.bloom.strength > 0;
    const c = [renderPass, bloomPass, ...view.post, view.output || outputPass, ...view.final], pr = renderer.getPixelRatio();
    for (const p of c) if (!composer.passes.includes(p)) p.setSize(W * pr, H * pr);
    composer.passes = c;
  }
  if (Q.bloom) {
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: Q.msaa }));
    renderPass = new RenderPass(view.scene, camera);
    bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.3, 0.95);
    outputPass = new OutputPass();
  }
  return {
    renderer, camera, quality: tier,
    get view() { return view; }, get composer() { return composer; },
    setView(v) {
      if (v.scene) view.scene = v.scene;
      if (v.exposure != null) view.exposure = v.exposure;
      if (v.bloom) Object.assign(view.bloom, v.bloom);
      if (v.near != null) view.near = v.near;
      if (v.far != null) view.far = v.far;
      if (v.post !== undefined) view.post = list(v.post);
      if (v.output !== undefined) view.output = v.output || null;
      if (v.final !== undefined) view.final = list(v.final);
      view.scene.userData.tier = tier;
      renderer.toneMappingExposure = view.exposure;
      camera.near = view.near; camera.far = view.far; camera.updateProjectionMatrix();
      chain();
    },
    resize(w, h) {
      W = w; H = h; renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
      if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(W, H); }
    },
    render() { if (composer) composer.render(); else renderer.render(view.scene, camera); },
  };
}

const tier = str('tier', 'mid'), cragId = str('crag', 'lumera');
const routeId = str('route', (ROUTE_TABLE.find((r) => r.crag === cragId) || ROUTE_TABLE[0]).id);
const canvas = document.getElementById('c'), hud = document.getElementById('hud');
const world = fakeWorld(canvas, tier);
const { camera, renderer } = world;

let generateRoute, handsAt;
try { ({ generateRoute, handsAt } = await import('/src/route.js')); } catch (e) { console.warn('route.js unavailable, using the fake route', e); }
let route;
if (generateRoute) route = generateRoute(routeId);
else { const m = await import('./fake_route.js'); route = (m.fakeRoute || m.default)(routeId); }

const tB0 = performance.now();
const venue = createCrag(world, { tier });
venue.setCrag(route.crag || cragId);
const beta = qs.has('beta') ? Object.fromEntries(route.secs.map((s, i) => [i, 2])) : {};
venue.setRoute(route, { beta });
const buildMs = performance.now() - tB0;
world.setView({ near: 0.05, post: null, output: null, final: null, ...venue.view, scene: venue.scene });
venue.setQuality(tier);

// ---- the climber at a stance
const nSt = route.stances.length;
let st = num('stance', 0.5);
st = Math.max(0, Math.min(nSt - 1, st <= 1 && !Number.isInteger(st) || (st === 1 && !qs.has('stanceIdx')) ? Math.round(st * (nSt - 1)) : st | 0));
const hands = handsAt ? handsAt(route, st) : { L: route.start.L, R: route.start.R };
const climber = new Climber(venue.wall, { kickTop: 0, matTop: 0 });
venue.enter(climber);
climber.frame(venue.angle);
const showClimber = str('climber', '1') !== '0';
const focusL = new V3(0, 1.5, 0.3);
if (showClimber) {
  const I = climber.input, S = route.stances[st];
  venue.gripPos(hands.L, I.HL); venue.gripPos(hands.R, I.HR);
  venue.footPos(S.FL, I.FL); venue.footPos(S.FR, I.FR);
  climber.placeClimbing(I);
  climber.setExpr && climber.setExpr('focus');
  for (let k = 0; k < 140; k++) climber.update(1 / 60, k / 60, venue.angle);
  focusL.copy(climber.S).lerp(climber.P, 0.5);
} else { const h = route.holds[hands.L]; focusL.set(h.x, h.y - 0.6, 0.3); }
venue.setFocus(focusL);
venue.showProblem(route, true);
venue.revealAll(0);
const nextMove = route.moves[st], nextId = str('next', '1') !== '0' && nextMove ? nextMove.to : null;

// ---- cameras
const cam = str('cam', 'game'), pos = new V3(), look = new V3(), right = new V3(), focusW = new V3();
function frameCamera(t) {
  const portrait = innerWidth < innerHeight;
  camera.fov = portrait ? venue.view.fov.portrait : venue.view.fov.landscape;
  focusW.copy(focusL); venue.wall.localToWorld(focusW);
  if (cam === 'vista') { venue.vista(num('vt', t), pos, look); }
  else if (cam === 'fly') { venue.flyover(num('k', 0), pos, look); }
  else {
    // rear three-quarter views around the climber; the look-at point is pushed toward the open air
    const P = { game: [portrait ? 34 : 38, portrait ? 4.6 : 4.4, 0.3, portrait ? 0.7 : 1.25, 0.1],
      close: [24, 1.55, 0.55, 0.12, 0.5], anchor: [66, 5.4, 2.0, portrait ? 0.9 : 2.2, -0.5], side: [80, 7, 0.5, 0.4, 0] }[cam] || [36, 4.5, 0.3, 0.7, 0];
    const yaw = THREE.MathUtils.degToRad(num('yaw', P[0])), D = num('dist', P[1]), dy = num('dy', P[2]), thirds = num('thirds', P[3]), ly = num('ly', P[4]);
    pos.set(focusW.x + Math.sin(yaw) * D, focusW.y + dy, focusW.z + Math.cos(yaw) * D);
    camera.position.copy(pos); camera.up.set(0, 1, 0); camera.lookAt(focusW); camera.updateMatrixWorld();
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    look.copy(focusW).addScaledVector(right, -thirds); look.y += ly;
  }
  camera.position.copy(pos); camera.up.set(0, 1, 0); camera.lookAt(look);
  camera.updateProjectionMatrix(); camera.updateMatrixWorld();
}

// ---- loop
const anim = qs.has('anim'), T0 = num('t', 20);
let frames = 0, simT = T0, last = performance.now(), acc = 0, fps = 0, fN = 0, fT = last;
function resize() { world.resize(innerWidth, innerHeight); }
addEventListener('resize', resize); resize();
const noop = () => {};
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (anim) simT += dt;
  if (showClimber && anim) climber.update(dt, simT, venue.angle);
  venue.updateMarks(simT, nextId, noop);
  venue.update(anim ? dt : 1 / 60, simT);
  frameCamera(simT);
  world.render();
  frames++; fN++;
  if (now - fT > 500) { fps = (fN * 1000) / (now - fT); fN = 0; fT = now; }
  if (frames === 3) window.__CRAG.info = info();
  if (frames % 20 === 3 && str('hud', '1') !== '0') { const i = info(); hud.textContent = `${route.id} · ${tier} · ${cam} · stance ${st}/${nSt - 1}\ncalls ${i.calls} · tris ${(i.triangles / 1000).toFixed(1)}k · ${fps.toFixed(0)} fps\nbuild ${i.buildMs.toFixed(0)} ms (crag ${i.times.crag.toFixed(0)} · face ${i.times.face.toFixed(0)})`; }
  if (frames >= 4) window.__CRAG.ready = true;
  requestAnimationFrame(frame);
}
function info() {
  // renderer.info resets per render() call: with a composer the last call is a full-screen pass, so count a plain scene render
  renderer.info.autoReset = false; renderer.info.reset();
  const rt = renderer.getRenderTarget();
  renderer.render(venue.scene, camera);
  renderer.setRenderTarget(rt);
  const s = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
  renderer.info.autoReset = true;
  return { ...s, buildMs, times: { ...venue.times }, tier, route: route.id, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries };
}

// ---- measures for test/crag_shots.mjs
// mean display luminance of a screen disc (CSS px) read back from a plain render of the scene
const _px = new Uint8Array(4 * 64 * 64), LIN = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
function lumAt(wx, wy, r) {
  const gl = renderer.getContext(), pr = renderer.getPixelRatio();
  const x = Math.round(wx * pr), y = Math.round((innerHeight - wy) * pr), R = Math.max(1, Math.min(31, Math.round(r * pr)));
  gl.readPixels(x - R, y - R, 2 * R, 2 * R, gl.RGBA, gl.UNSIGNED_BYTE, _px);
  let s = 0; const n = 4 * R * R;
  for (let i = 0; i < n; i++) s += 0.2126 * LIN[_px[i * 4]] + 0.7152 * LIN[_px[i * 4 + 1]] + 0.0722 * LIN[_px[i * 4 + 2]];   // linear light
  return s / n;
}
const _v = new V3();
function toScreen(lx, ly, lz) { _v.set(lx, ly, lz); venue.wall.localToWorld(_v); _v.project(camera); return [(_v.x * 0.5 + 0.5) * innerWidth, (1 - (_v.y * 0.5 + 0.5)) * innerHeight]; }
// chalk vs rock: for every hand hold, look straight at it and compare the chalk with the rock 0.3 m around
function measureChalk() {
  const out = [], save = [camera.position.clone(), camera.quaternion.clone(), climber.root.visible];
  climber.root.visible = false;
  renderer.setRenderTarget(null);
  for (const h of route.holds) {
    if (route.roles[h.id] === 'foot') continue;
    const g = venue.gripPos(h.id, new V3()), c = g.clone(); venue.wall.localToWorld(c);
    const n = new V3(0, 0, 1).transformDirection(venue.wall.matrixWorld);
    camera.position.copy(c).addScaledVector(n, 2.2); camera.lookAt(c); camera.updateMatrixWorld();
    renderer.render(venue.scene, camera);
    const [sx, sy] = toScreen(g.x, g.y, g.z), [ex] = toScreen(g.x + 0.3, g.y, g.z), d = Math.abs(ex - sx);
    // the chalk patch: the brightest of four discs (2 cm radius: a finger pad) on and just above the lump
    let chalk = 0; for (const k of [0.04, 0.1, 0.16, 0.22]) chalk = Math.max(chalk, lumAt(sx, sy - d * k, d * 0.07));
    let rock = 0; const ring = [[-0.72, 0.2], [0.72, 0.2], [-0.55, -0.55], [0.55, -0.55], [0, 0.8]];   // the rock around the patch: 0.2 - 0.24 m from the hold
    for (const [a, b] of ring) rock += lumAt(sx + a * d, sy - b * d, d * 0.1) / ring.length;
    out.push({ id: h.id, look: h.look, chalk: +chalk.toFixed(3), rock: +rock.toFixed(3), ratio: +(chalk / Math.max(rock, 1e-3)).toFixed(2) });
  }
  camera.position.copy(save[0]); camera.quaternion.copy(save[1]); climber.root.visible = save[2];
  return out;
}
// corridor flatness: |surfZ| over everything the rig touches
function measureFlat() {
  let m = 0; const f = venue.face;
  for (const h of route.holds) m = Math.max(m, Math.abs(f.surfZ(h.x, h.y)));
  for (const s of route.stances) for (const k of ['FL', 'FR']) m = Math.max(m, Math.abs(f.surfZ(s[k].x, s[k].y)));
  for (const b of route.bolts) m = Math.max(m, Math.abs(f.surfZ(b.x, b.y)));
  for (let y = 0; y <= route.length; y += 0.1) { const x0 = Math.min(...route.holds.filter((h) => Math.abs(h.y - y) < 1.5).map((h) => h.x), 0), x1 = Math.max(...route.holds.filter((h) => Math.abs(h.y - y) < 1.5).map((h) => h.x), 0); for (let x = x0; x <= x1; x += 0.1) m = Math.max(m, Math.abs(f.surfZ(x, y))); }
  return m;
}
// frame time of the scene alone (no vsync): N renders timed with gl.finish
function measureFrame(n = 30) {
  const gl = renderer.getContext(); world.render(); gl.finish();
  const t0 = performance.now(); for (let i = 0; i < n; i++) world.render(); gl.finish();
  return (performance.now() - t0) / n;
}
// frames per second of the real loop over `ms` (vsync-bound: 60 = no dropped frame)
function measureFps(ms = 1500) { return new Promise((res) => { const f0 = frames, t0 = performance.now(); setTimeout(() => res(((frames - f0) * 1000) / (performance.now() - t0)), ms); }); }
async function exercise() {
  const out = { swept: 0, errors: 0 }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  venue.showProblem(route, false); venue.scheduleSweep(simT);
  const t0 = simT; for (let k = 0; k < 400; k++) venue.updateMarks(t0 + k * 0.01, null, (m) => { if (m.order === out.swept) out.swept++; });
  out.marks = venue.marks.marks.length;
  venue.puff(climber.E.HL.pos, 8, 1); venue.onLand(simT);
  await wait(300); out.puffVisible = venue.wall.children.some((c) => c.isPoints && c.visible);
  const other = tier === 'low' ? 'mid' : 'low';
  venue.setQuality(other); out.switchMs = venue.times.crag + venue.times.face + venue.times.marks; await wait(250); out.callsOther = venue.stats().calls;
  venue.setQuality(tier); await wait(250); out.callsBack = venue.stats().calls; out.trisBack = venue.stats().triangles;
  venue.setFocus(focusL); venue.revealAll(simT);
  // heap growth over 300 frames of the real loop (venue.update + updateMarks + render): ~0 means no per-frame garbage that survives
  const h0 = performance.memory ? performance.memory.usedJSHeapSize : 0; const f0 = frames; while (frames - f0 < 300) await wait(50);
  out.heapKBper300f = performance.memory ? Math.round((performance.memory.usedJSHeapSize - h0) / 1024) : null;
  return out;
}
window.__CRAG = { exercise, measureFps, venue, world, climber, route, info: null, ready: false, measureChalk, measureFlat, measureFrame, getInfo: info, heap: () => (performance.memory ? performance.memory.usedJSHeapSize : 0) };
requestAnimationFrame(frame);

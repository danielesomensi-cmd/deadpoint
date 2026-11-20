// DEADPOINT: Open Air — crag: what sits on the rock of a route. No LEDs outdoors:
//   holds     sculpted rock by `look` (bucket, flake, edge, pocket, crimp, tufa, sloper, smear), all
//             of them ONE mesh in wall-local coords with the face's rock material (HOLD variant):
//             chalk on what hands use, rubber on what only feet use;
//   decals    one instanced quad mesh over a 4x4 alpha atlas: chalk smudges, drop shadows away from
//             the sun (the rock never casts into the shadow map), pocket mouths, rubber smears, rust
//             under the hangers, tick marks on the sections the player has beta for;
//   steel     bolt hangers and the anchor (two bolts, two chains, a ring), one mesh.
// The reveal sweep and the breathing of the next hold are driven by the `uMark` uniform (sweep
// front in order units, next hold id): nothing is written into buffers per frame.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, seedOf, clamp, lerp, smooth } from './noise.js';
import { rockMaterial, decalMaterial, steelMaterial } from './shaders.js';
import { ATLAS } from './textures.js';

// look -> half width, half height, depth (m), profile exponent (small = steep sides, flat top),
// flat (0..1: how much the upper outline is cut level = a positive edge), lip (the top pushed up: incut),
// chalk patch size (m), y offset of the lump
export const HOLD_SHAPE = {
  bucket: { w: 0.085, h: 0.05, d: 0.062, p: 0.6, flat: 0.6, lip: 0.45, chalk: 0.3, dy: 0 },
  flake: { w: 0.095, h: 0.055, d: 0.04, p: 0.45, flat: 0.72, lip: 0.25, chalk: 0.28, dy: 0 },
  edge: { w: 0.08, h: 0.024, d: 0.032, p: 0.45, flat: 0.75, lip: 0.1, chalk: 0.24, dy: 0 },
  crimp: { w: 0.052, h: 0.015, d: 0.019, p: 0.45, flat: 0.75, lip: 0, chalk: 0.19, dy: 0 },
  pocket: { w: 0.052, h: 0.02, d: 0.016, p: 0.8, flat: 0.3, lip: 0, chalk: 0.22, dy: -0.034 },
  tufa: { w: 0.034, h: 0.15, d: 0.06, p: 0.75, flat: 0, lip: 0, chalk: 0.3, dy: 0, ck: [0.15, 0.8, 0.2, 1] },      // pinched all round
  sloper: { w: 0.1, h: 0.072, d: 0.042, p: 1, flat: 0.25, lip: 0, chalk: 0.3, dy: 0, ck: [0.2, 0.55, 0.55, 1] },   // palmed on top
  smear: { w: 0.03, h: 0.018, d: 0.016, p: 0.7, flat: 0.4, lip: 0, chalk: 0.14, dy: 0 },
};
const shapeOf = (h) => HOLD_SHAPE[h.look] || HOLD_SHAPE.edge;
// how far the grip sits above the rock (m): hands land on the lump, not in the wall
export const gripDepth = (h) => shapeOf(h).d * (h.size || 1) * 0.85 + 0.025;
const CK0 = [0.4, 0.2, 0.9, 0.8];
const rotOf = (h) => (h.look === 'tufa' ? 0.25 : 0.45) * (h.rot || 0);

/**
 * @param o { route, face, look, tier, U, wallUp, beta }
 * @returns { group, marks: [{ id, order, x, y, hold }], tris, setBlob(x, y, on), dispose() }
 */
export function buildMarks({ route, face, look, tier, U, wallUp, beta = {} }) {
  const low = tier === 'low', NU = low ? 7 : 10, NV = low ? 3 : 4;
  const rnd = mulberry32(seedOf('marks:' + route.id));
  const group = new THREE.Group();
  const sl = face.sunLocal, chalkC = new THREE.Color(look.chalk.color).multiplyScalar(look.chalk.gain), rubC = new THREE.Color(look.chalk.rubber);

  // reveal order: bottom to top over everything a hand uses
  const hands = route.holds.filter((h) => route.roles[h.id] !== 'foot').sort((a, b) => a.y - b.y);
  const order = new Map(); hands.forEach((h, i) => order.set(h.id, i));
  const marks = hands.map((h, i) => ({ id: h.id, order: i, x: h.x, y: h.y, hold: h }));
  // sections with beta: hold id -> pips
  const pips = new Map();
  route.moves.forEach((m) => { const p = beta[m.sec] | 0; if (p > 0) pips.set(m.to, Math.max(pips.get(m.to) || 0, p)); });

  // ---- holds: one soup
  const nH = route.holds.length, vPer = NU * NV + 1, nv = nH * vPer;
  const pos = new Float32Array(nv * 3), col = new Float32Array(nv * 3), mark = new Float32Array(nv * 4), hid = new Float32Array(nv), idx = new Uint16Array(nH * (NU * (NV - 1) * 6 + NU * 3));
  let vi = 0, ii = 0;
  for (const h of route.holds) {
    const S = shapeOf(h), sz = h.size || 1, rot = rotOf(h), cr = Math.cos(rot), sr = Math.sin(rot), foot = route.roles[h.id] === 'foot';
    const CK = S.ck || CK0;                                    // chalk on the lump: start along the profile, base, top bias, amount
    const z0 = face.surfZ(h.x, h.y) - 0.006, vis = face.visAt(h.x, h.y), ao = face.aoAt(h.x, h.y), ord = foot ? -100 : order.get(h.id), base = vi;
    const put = (lx, ly, lz, r, g) => {
      pos[vi * 3] = h.x + (lx * cr - ly * sr) * sz; pos[vi * 3 + 1] = h.y + (lx * sr + ly * cr) * sz; pos[vi * 3 + 2] = z0 + lz * sz;
      col[vi * 3] = r; col[vi * 3 + 1] = g; col[vi * 3 + 2] = 1;
      mark[vi * 4] = ord; mark[vi * 4 + 1] = foot ? 1 : 0; mark[vi * 4 + 2] = vis; mark[vi * 4 + 3] = ao; hid[vi] = h.id; vi++;
    };
    for (let j = 0; j < NV; j++) {
      const b = j / NV, shrink = Math.pow(Math.cos((b * Math.PI) / 2), S.p), dz = S.d * Math.pow(Math.sin((b * Math.PI) / 2), S.p);
      for (let i = 0; i < NU; i++) {
        const a = (i / NU) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), wob = 1 + 0.2 * (rnd() - 0.5) * (j ? 1 : 0.6);
        const oy = S.h * sa * (sa > 0 ? 1 - S.flat : 1);
        const chalk = foot ? smooth(0.1, 0.5, b) * 0.85 : smooth(CK[0], 0.9, b) * clamp(CK[1] + CK[2] * sa, 0, 1) * CK[3];
        put(S.w * ca * shrink * wob, S.dy + oy * shrink * wob + S.lip * S.h * b, dz, chalk, lerp(0.55, 1, smooth(0, 0.4, b)));
      }
    }
    put(0, S.dy + S.lip * S.h * 0.9 - (S.flat > 0.5 ? S.h * 0.15 : 0), S.d, foot ? 0.85 : CK[3] > 0.9 ? 0.95 : 0.5, 1);
    for (let j = 0; j < NV - 1; j++) for (let i = 0; i < NU; i++) {
      const A = base + j * NU + i, B = base + j * NU + ((i + 1) % NU), C = A + NU, D = B + NU;
      idx[ii++] = A; idx[ii++] = B; idx[ii++] = C; idx[ii++] = B; idx[ii++] = D; idx[ii++] = C;
    }
    for (let i = 0; i < NU; i++) { idx[ii++] = base + (NV - 1) * NU + i; idx[ii++] = base + (NV - 1) * NU + ((i + 1) % NU); idx[ii++] = base + NV * NU; }
  }
  const hg = new THREE.BufferGeometry();
  hg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); hg.setAttribute('color', new THREE.BufferAttribute(col, 3));
  hg.setAttribute('aMark', new THREE.BufferAttribute(mark, 4)); hg.setAttribute('aHold', new THREE.BufferAttribute(hid, 1));
  hg.setIndex(new THREE.BufferAttribute(idx, 1)); hg.computeVertexNormals(); hg.computeBoundingSphere();
  const holdMat = rockMaterial(U, { near: true, hold: true, wallUp });
  const holds = new THREE.Mesh(hg, holdMat); holds.receiveShadow = true; holds.name = 'holds'; group.add(holds);

  // ---- decals
  const cap = 2 + nH * 6 + route.bolts.length + 8;
  const dMat = decalMaterial(U, ATLAS.n), dGeo = new THREE.PlaneGeometry(1, 1);
  const dec = new THREE.InstancedMesh(dGeo, dMat, cap);
  const aDec = new Float32Array(cap * 4), aCol = new Float32Array(cap * 4), aLit = new Float32Array(cap * 2);
  const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _z = new THREE.Vector3(0, 0, 1);
  let nd = 0;
  // one decal: centre (x, y), size, rotation, atlas cell, colour (linear rgb), lit flag, opacity, hold id / order for the glow
  const decal = (x, y, w, hgt, rot, cell, c, lit, op, id = -1, ord = -100, lift = 0) => {
    if (nd >= cap) return -1;
    _m.compose(_p.set(x, y, face.surfZ(x, y) + 0.004 + lift + nd * 0.00002), _q.setFromAxisAngle(_z, rot), _s.set(w, hgt, 1));
    dec.setMatrixAt(nd, _m);
    aDec.set([cell, op, id, ord], nd * 4); aCol.set([c.r, c.g, c.b, lit], nd * 4); aLit.set([face.visAt(x, y), face.aoAt(x, y)], nd * 2);
    return nd++;
  };
  const shadowC = new THREE.Color(look.chalk.shadow || '#23263a'), holeC = new THREE.Color('#0b0a0c'), rustC = new THREE.Color(look.chalk.rust || '#7a4a2c');
  const blob = decal(0, 1.2, 0.001, 0.001, 0, ATLAS.soft, shadowC, 0, 0.85);                 // the climber's blob shadow (low tier)
  // drop shadows first (under everything), cast away from the sun along the wall
  const sp = Math.hypot(sl.x, sl.y), sdx = sp > 1e-3 ? -sl.x / sp : 1, sdy = sp > 1e-3 ? -sl.y / sp : 0, grazing = sp / Math.max(sl.z, 0.12);
  for (const h of route.holds) {
    const S = shapeOf(h), sz = h.size || 1, vis = face.visAt(h.x, h.y);
    if (vis < 0.45 || sl.z < 0.03) continue;
    const len = clamp(S.d * sz * grazing, 0.02, 0.4), wd = Math.max(S.w, S.h) * sz * 1.7, L = len + S.w * sz * 0.8;
    decal(h.x + sdx * L * 0.5, h.y + S.dy * sz + sdy * L * 0.5, L, wd, Math.atan2(sdy, sdx), ATLAS.shadow, shadowC, 0, 0.62 * smooth(0.45, 0.7, vis));
  }
  for (const h of route.holds) {
    const S = shapeOf(h), sz = h.size || 1, rot = rotOf(h), foot = route.roles[h.id] === 'foot';
    decal(h.x + sdx * 0.012, h.y + S.dy * sz - S.h * sz * 0.9 - 0.012, S.w * sz * 3.1, S.h * sz * 2.2 + 0.06, rot, ATLAS.soft, shadowC, 0, foot ? 0.25 : h.look === 'tufa' ? 0.28 : 0.42);   // contact shadow under the lump
    if (h.look === 'pocket') decal(h.x, h.y + 0.004, 0.125 * sz, 0.085 * sz, rot, ATLAS.pocket, holeC, 0, 0.94);
    if (foot) { decal(h.x, h.y - 0.01, 0.17 * sz, 0.11 * sz, rot + (rnd() - 0.5) * 0.6, ATLAS.rubber[(rnd() * 2) | 0], rubC, 1, 0.6); continue; }
    const c = S.chalk * sz, tall = h.look === 'tufa' ? 1.15 : 1, o = order.get(h.id);
    decal(h.x, h.y - 0.02, 0.56 * sz, 0.5 * sz * tall, 0, ATLAS.soft, shadowC, 0, 0.29);       // the dark polish of a used hold: the chalk reads against it
    decal(h.x + (rnd() - 0.5) * 0.02, h.y + 0.02 * tall, c * (0.9 + 0.2 * rnd()), c * tall * (0.8 + 0.2 * rnd()), rot + (rnd() - 0.5) * 0.5, ATLAS.chalk[(rnd() * 4) | 0], chalkC, 1, 0.62, h.id, o);
    decal(h.x, h.y + (h.look === 'pocket' ? 0.05 : Math.min(S.h * sz * 0.6, 0.03) + 0.02), c * 0.56, c * 0.4 * tall, rot, ATLAS.pad, chalkC, 1, 1, h.id, o, 0.001);   // the dense core: >= 2x the rock's luminance
    const pp = pips.get(h.id) || 0;
    if (pp > 0 && (pp > 1 || o % 2 === 0)) {
      const side = h.x < face.areteX(h.y) + 0.45 || rnd() < 0.5 ? 1 : -1, lean = side * (0.45 + 0.4 * rnd());   // a chalk line beside the hold, leaning toward it
      for (let k = 0; k < (pp > 2 ? 2 : 1); k++) decal(h.x + side * (0.14 + k * 0.05), h.y + 0.1 + k * 0.012, 0.05, 0.13, lean, ATLAS.tick, chalkC, 1, 0.95);
    }
  }
  for (const b of route.bolts) decal(b.x + 0.004, b.y - 0.13, 0.06, 0.26, 0, ATLAS.rust, rustC, 1, 0.55);
  decal(route.anchor.x - 0.11, route.anchor.y + 0.03, 0.06, 0.24, 0, ATLAS.rust, rustC, 1, 0.5); decal(route.anchor.x + 0.11, route.anchor.y + 0.03, 0.06, 0.24, 0, ATLAS.rust, rustC, 1, 0.5);
  dec.count = nd;
  dGeo.setAttribute('aDec', new THREE.InstancedBufferAttribute(aDec, 4)); dGeo.setAttribute('aDecCol', new THREE.InstancedBufferAttribute(aCol, 4)); dGeo.setAttribute('aDecLit', new THREE.InstancedBufferAttribute(aLit, 2));
  dec.instanceMatrix.needsUpdate = true; dec.frustumCulled = false; dec.receiveShadow = true; dec.renderOrder = 2; dec.name = 'decals'; group.add(dec);

  // ---- steel: hangers + anchor
  const parts = [], _e = new THREE.Euler();
  const part = (g, x, y, z, rx = 0, ry = 0, rz = 0) => { g.applyMatrix4(_m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(1, 1, 1))); parts.push(g.index ? g.toNonIndexed() : g); };
  const K = 1.35;                                                  // a little larger than life: they have to read from 5 m
  const hanger = (x, y, tilt) => {
    const z = face.surfZ(x, y);
    part(new THREE.BoxGeometry(0.042 * K, 0.046 * K, 0.006 * K), x, y, z + 0.005 * K, 0, 0, tilt);
    part(new THREE.CylinderGeometry(0.0085 * K, 0.0085 * K, 0.014 * K, 6), x, y + 0.006 * K, z + 0.012 * K, Math.PI / 2, 0, 0);
    part(new THREE.TorusGeometry(0.017 * K, 0.0042 * K, 5, 10), x + Math.sin(tilt) * 0.03 * K, y - Math.cos(tilt) * 0.03 * K, z + 0.014 * K, 0.9, 0, tilt);   // the eye
  };
  for (const b of route.bolts) hanger(b.x, b.y, (rnd() - 0.5) * 0.3);
  { // the anchor: two bolts above the last jug, two chains hanging along gravity to one ring
    const th = (route.angle * Math.PI) / 180, gx = 0, gy = -Math.cos(th), gz = Math.sin(th), A = route.anchor;
    const ring = new THREE.Vector3(A.x, A.y + 0.14, face.surfZ(A.x, A.y) + 0.03).add(new THREE.Vector3(gx, gy, gz).multiplyScalar(0.26));
    for (const sgn of [-1, 1]) {
      const bx = A.x + sgn * 0.12, by = A.y + 0.15 + sgn * 0.03, bz = face.surfZ(bx, by) + 0.02;
      hanger(bx, by, sgn * 0.5);
      const from = new THREE.Vector3(bx, by - 0.04, bz), n = 5, d = new THREE.Vector3().subVectors(ring, from), rz = Math.atan2(-d.x, d.y);
      for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; part(new THREE.TorusGeometry(0.02, 0.0052, 5, 8).scale(0.72, 1.15, 1), from.x + d.x * t, from.y + d.y * t, from.z + d.z * t, 0, k % 2 ? Math.PI / 2 : 0.25, rz); }
    }
    part(new THREE.TorusGeometry(0.034, 0.0075, 6, 14), ring.x, ring.y - 0.03, ring.z, 0, 0.5, 0);
  }
  const sg = mergeGeometries(parts); for (const p of parts) p.dispose();
  const sMat = steelMaterial(U, look.chalk.steel || '#b9bec6');
  const steel = new THREE.Mesh(sg, sMat); steel.castShadow = !low; steel.receiveShadow = true; steel.name = 'steel'; group.add(steel);

  return {
    group, marks, tris: idx.length / 3 + nd * 2 + sg.attributes.position.count / 3,
    // the climber's blob shadow on the rock (low tier only: no shadow map there)
    setBlob(x, y, on) {
      x += sdx * 0.5; y += sdy * 0.5;                             // thrown away from the sun, like the shadow it stands for
      _m.compose(_p.set(x, y, face.surfZ(x, y) + 0.006), _q.identity(), on ? _s.set(1.25, 1.75, 1) : _s.set(1e-4, 1e-4, 1));
      dec.setMatrixAt(blob, _m); dec.instanceMatrix.updateRange.offset = blob * 16; dec.instanceMatrix.updateRange.count = 16; dec.instanceMatrix.needsUpdate = true;
    },
    dispose() { hg.dispose(); holdMat.dispose(); dGeo.dispose(); dMat.dispose(); dec.dispose(); sg.dispose(); sMat.dispose(); },
  };
}

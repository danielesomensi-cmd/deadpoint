// DEADPOINT: Open Air — crag: the few procedural textures every crag shares.
//   noiseTex   256² RGBA, four independent tiling value-noise fields: every "painted" mask of the
//              shaders (streaks, patina, clouds, waves, cloud shadows) is a thresholded lookup of
//              it. Texture noise instead of sin-hash noise: identical on every GPU, mediump safe.
//   rockTex    tiling chiselled-rock detail: RG = normal xy, B = crease / crack darkness, A = grain.
//              Flat tilted facets with crisp borders: under the toon ramp each facet falls in one
//              band, which is what makes the rock look painted instead of noisy.
//   decalAtlas 4x4 cells of alpha shapes: chalk smudges, tick mark, rubber smears, drop shadow,
//              rust streak, pocket mouth, lichen.
import * as THREE from 'three';
import { mulberry32, clamp } from './noise.js';

function dataTex(data, w, h, { mip = true, aniso = 1 } = {}) {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = mip;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

// one tiling octave: lattice of p x p random values, smooth interpolation, added into `out` (N x N)
function addOctave(out, N, p, amp, rnd) {
  const L = new Float32Array(p * p);
  for (let i = 0; i < L.length; i++) L[i] = rnd();
  const k = p / N;
  for (let y = 0; y < N; y++) {
    const fy = y * k, yi = Math.floor(fy), y1 = (yi + 1) % p;
    let v = fy - yi; v = v * v * (3 - 2 * v);
    for (let x = 0; x < N; x++) {
      const fx = x * k, xi = Math.floor(fx), x1 = (xi + 1) % p;
      let u = fx - xi; u = u * u * (3 - 2 * u);
      const a = L[yi * p + xi], b = L[yi * p + x1], c = L[y1 * p + xi], d = L[y1 * p + x1];
      out[y * N + x] += amp * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
    }
  }
}
// stretch a field so that its 1st..99th percentile span [0, 1] (thresholds in shaders stay meaningful)
function normalize(f) {
  const s = Float32Array.from(f).sort();
  const lo = s[Math.floor(s.length * 0.01)], hi = s[Math.floor(s.length * 0.99)], k = 1 / Math.max(1e-6, hi - lo);
  for (let i = 0; i < f.length; i++) f[i] = clamp((f[i] - lo) * k, 0, 1);
  return f;
}

export function makeNoiseTex(N = 256) {
  const data = new Uint8Array(N * N * 4), rnd = mulberry32(90210);
  for (let ch = 0; ch < 4; ch++) {
    const f = new Float32Array(N * N);
    addOctave(f, N, 8, 0.55, rnd); addOctave(f, N, 16, 0.28, rnd); addOctave(f, N, 32, 0.17, rnd);
    normalize(f);
    for (let i = 0; i < f.length; i++) data[i * 4 + ch] = Math.round(f[i] * 255);
  }
  return dataTex(data, N, N);
}

// Tiling Worley layer: G x G jittered sites, every cell a flat facet with its own tilt.
// Writes height (facet planes) into H and the border distance F2 - F1 (in cells) into E.
function facets(H, E, N, G, amp, rnd) {
  const sx = new Float32Array(G * G), sy = new Float32Array(G * G), tx = new Float32Array(G * G), ty = new Float32Array(G * G), off = new Float32Array(G * G);
  for (let i = 0; i < G * G; i++) { sx[i] = 0.15 + 0.7 * rnd(); sy[i] = 0.15 + 0.7 * rnd(); tx[i] = rnd() * 2 - 1; ty[i] = rnd() * 2 - 1; off[i] = rnd(); }
  const k = G / N;
  for (let y = 0; y < N; y++) {
    const fy = y * k, cy = Math.floor(fy);
    for (let x = 0; x < N; x++) {
      const fx = x * k, cx = Math.floor(fx);
      let d1 = 9, d2 = 9, best = 0, bdx = 0, bdy = 0;
      for (let j = -1; j <= 1; j++) {
        const yy = cy + j, wy = ((yy % G) + G) % G;
        for (let i = -1; i <= 1; i++) {
          const xx = cx + i, c = wy * G + (((xx % G) + G) % G);
          const dx = fx - (xx + sx[c]), dy = fy - (yy + sy[c]), d = dx * dx + dy * dy;
          if (d < d1) { d2 = d1; d1 = d; best = c; bdx = dx; bdy = dy; } else if (d < d2) d2 = d;
        }
      }
      const o = y * N + x;
      H[o] += amp * (0.55 * (off[best] - 0.5) + 0.9 * (tx[best] * bdx + ty[best] * bdy));
      const e = Math.sqrt(d2) - Math.sqrt(d1);
      // a third of the borders are open cracks (decided per facet), the others are plain edges
      if (E) E[o] = Math.min(E[o], off[best] < 0.36 ? e : 0.5 + e);
    }
  }
}

export function makeRockTex(N = 512, aniso = 4) {
  const rnd = mulberry32(4711);
  const H = new Float32Array(N * N), E = new Float32Array(N * N).fill(9), G = new Float32Array(N * N);
  facets(H, E, N, 7, 1.0, rnd);     // big chiselled planes (~1/7 of the tile)
  facets(H, null, N, 19, 0.34, rnd); // secondary chipping
  addOctave(G, N, 64, 0.6, rnd); addOctave(G, N, 128, 0.4, rnd);
  normalize(G);
  const data = new Uint8Array(N * N * 4), at = (x, y) => H[((y + N) % N) * N + ((x + N) % N)];
  const K = N * 0.012; // normal strength: texel-size independent
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const o = y * N + x;
    let dx = (at(x + 1, y) - at(x - 1, y)) * K, dy = (at(x, y + 1) - at(x, y - 1)) * K;
    dx = clamp(dx, -1.6, 1.6); dy = clamp(dy, -1.6, 1.6); // the jump at a facet border: a crisp crease, not a spike
    const l = Math.hypot(dx, dy, 1);
    const crack = clamp(E[o] / 0.035, 0, 1);              // 0 in an open crack
    const pit = G[o] > 0.93 ? 1 - (G[o] - 0.93) / 0.07 : 1; // sparse pitting
    data[o * 4] = Math.round((-dx / l * 0.5 + 0.5) * 255);
    data[o * 4 + 1] = Math.round((-dy / l * 0.5 + 0.5) * 255);
    data[o * 4 + 2] = Math.round(Math.min(crack * crack * (3 - 2 * crack), pit) * 255);
    data[o * 4 + 3] = Math.round(G[o] * 255);
  }
  return dataTex(data, N, N, { aniso });
}

// ---- decal atlas -------------------------------------------------------------------------
// Only the alpha channel is read (colour comes from the instance), so shapes are drawn in white.
export const ATLAS = {
  n: 4, // cells per side
  chalk: [0, 1, 2, 3], pad: 4, tick: 5, streaks: 6, dust: 7,
  rubber: [8, 9], shadow: 10, rust: 11,
  pocket: 12, lichen: 13, crack: 14, soft: 15,
};
export function makeDecalAtlas(size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d'), S = size / ATLAS.n, rnd = mulberry32(31337);
  const cell = (i, draw) => {
    g.save();
    g.beginPath(); g.rect((i % 4) * S, Math.floor(i / 4) * S, S, S); g.clip();
    g.translate((i % 4) * S, Math.floor(i / 4) * S); g.scale(S / 100, S / 100); // each cell is 100 x 100 units
    draw();
    g.restore();
  };
  const blob = (x, y, r, a, hard = 0.35) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(hard, `rgba(255,255,255,${a * 0.85})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
  };
  // chalk smudges: a dense core where the fingers sit (upper middle), patted powder around it,
  // and finger drags going down
  for (const i of ATLAS.chalk) cell(i, () => {
    for (let k = 0; k < 16; k++) blob(50 + (rnd() - 0.5) * 42, 46 + (rnd() - 0.5) * 30, 9 + rnd() * 13, 0.2 + rnd() * 0.2, 0.5);
    for (let k = 0; k < 9; k++) blob(50 + (rnd() - 0.5) * 26, 42 + (rnd() - 0.5) * 14, 8 + rnd() * 8, 0.5 + rnd() * 0.3, 0.6);
    g.lineCap = 'round';
    for (let k = 0; k < 5; k++) {
      const x = 32 + k * 9 + (rnd() - 0.5) * 5;
      g.strokeStyle = `rgba(255,255,255,${0.1 + rnd() * 0.14})`; g.lineWidth = 3 + rnd() * 2.5;
      g.beginPath(); g.moveTo(x, 44); g.lineTo(x + (rnd() - 0.5) * 6, 58 + rnd() * 12); g.stroke();
    }
    for (let k = 0; k < 26; k++) { g.fillStyle = `rgba(255,255,255,${0.2 + rnd() * 0.5})`; g.beginPath(); g.arc(50 + (rnd() - 0.5) * 78, 50 + (rnd() - 0.5) * 74, 0.6 + rnd() * 1.5, 0, 7); g.fill(); }
  });
  cell(ATLAS.pad, () => { for (let k = 0; k < 34; k++) blob(50 + (rnd() - 0.5) * 52, 50 + (rnd() - 0.5) * 44, 10 + rnd() * 16, 0.18 + rnd() * 0.22, 0.5); for (let k = 0; k < 10; k++) blob(50 + (rnd() - 0.5) * 30, 50 + (rnd() - 0.5) * 22, 12 + rnd() * 8, 0.6, 0.7); });
  // tick mark: one confident chalk line (drawn pointing up; the instance rotates it at the hold)
  cell(ATLAS.tick, () => {
    g.lineCap = 'round'; g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 9;
    g.beginPath(); g.moveTo(50, 84); g.quadraticCurveTo(53, 52, 49, 18); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.45)'; g.lineWidth = 14;
    g.beginPath(); g.moveTo(50, 78); g.lineTo(50, 26); g.stroke();
  });
  cell(ATLAS.streaks, () => {
    g.lineCap = 'round';
    for (let k = 0; k < 7; k++) { const x = 22 + k * 9.5; g.strokeStyle = `rgba(255,255,255,${0.2 + rnd() * 0.35})`; g.lineWidth = 3 + rnd() * 3; g.beginPath(); g.moveTo(x, 14 + rnd() * 20); g.lineTo(x + (rnd() - 0.5) * 8, 60 + rnd() * 30); g.stroke(); }
  });
  cell(ATLAS.dust, () => { for (let k = 0; k < 60; k++) blob(50 + (rnd() - 0.5) * 80, 50 + (rnd() - 0.5) * 80, 2 + rnd() * 6, 0.1 + rnd() * 0.25, 0.4); });
  // rubber: dark streaks where shoes pivot (mostly horizontal smears with a dense patch)
  for (const i of ATLAS.rubber) cell(i, () => {
    for (let k = 0; k < 10; k++) blob(50 + (rnd() - 0.5) * 34, 50 + (rnd() - 0.5) * 16, 7 + rnd() * 9, 0.4 + rnd() * 0.3, 0.6);
    g.lineCap = 'round';
    for (let k = 0; k < 9; k++) {
      const y = 36 + rnd() * 30, x = 20 + rnd() * 30;
      g.strokeStyle = `rgba(255,255,255,${0.25 + rnd() * 0.4})`; g.lineWidth = 2 + rnd() * 4;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 18, y + (rnd() - 0.5) * 10, x + 28 + rnd() * 24, y + (rnd() - 0.5) * 12); g.stroke();
    }
  });
  // drop shadow of a hold: a crisp teardrop starting at the left edge of the cell (the caster) and
  // tapering to the right; the instance rotates it away from the sun and stretches it
  cell(ATLAS.shadow, () => {
    const gr = g.createLinearGradient(8, 0, 96, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(6, 30); g.bezierCurveTo(40, 22, 80, 40, 97, 50); g.bezierCurveTo(80, 62, 40, 78, 6, 70); g.closePath(); g.fill();
  });
  cell(ATLAS.rust, () => {
    const gr = g.createLinearGradient(0, 10, 0, 98);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.strokeStyle = gr; g.lineCap = 'round';
    for (const [x, w, l] of [[50, 9, 96], [44, 4, 62], [57, 5, 76], [38, 2.5, 40]]) { g.lineWidth = w; g.beginPath(); g.moveTo(x, 12); g.quadraticCurveTo(x + (rnd() - 0.5) * 6, 50, x + (rnd() - 0.5) * 8, l); g.stroke(); }
  });
  // pocket mouth: a hole. Crisp upper lip (the roof casts into it), softer lower lip
  cell(ATLAS.pocket, () => {
    g.fillStyle = 'rgba(255,255,255,1)';
    g.beginPath(); g.moveTo(14, 46); g.bezierCurveTo(22, 24, 78, 22, 86, 44); g.bezierCurveTo(88, 62, 68, 74, 50, 74); g.bezierCurveTo(30, 74, 12, 64, 14, 46); g.fill();
    g.globalCompositeOperation = 'destination-out';
    const gr = g.createLinearGradient(0, 52, 0, 78); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.75)');
    g.fillStyle = gr; g.fillRect(0, 50, 100, 30);
    g.globalCompositeOperation = 'source-over';
  });
  cell(ATLAS.lichen, () => { for (let k = 0; k < 22; k++) blob(50 + (rnd() - 0.5) * 60, 50 + (rnd() - 0.5) * 60, 4 + rnd() * 10, 0.5 + rnd() * 0.4, 0.8); });
  cell(ATLAS.crack, () => {
    g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 2.2; g.lineJoin = 'round';
    g.beginPath(); let x = 6, y = 50; g.moveTo(x, y);
    while (x < 94) { x += 5 + rnd() * 9; y += (rnd() - 0.5) * 12; y = clamp(y, 30, 70); g.lineTo(x, y); }
    g.stroke();
  });
  cell(ATLAS.soft, () => blob(50, 50, 48, 1, 0.25));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

// DEADPOINT: Open Air — crag: every material of the outdoor world ("painted light").
// One small lighting model shared by all of them, so rock, ground, trees and sea sit together:
//   - a warm sun through a 4-band ramp (crisp terminator), cool sky from above, warm bounce from
//     below, ambient occlusion and sun visibility baked per vertex and thresholded per pixel;
//   - aerial perspective toward the colour the sky has at the horizon in that direction (warm on
//     the sun side, cool away from it): far layers melt into the sky instead of into a flat fog;
//   - every mask is a thresholded lookup of one tiling noise texture (no sin-hash noise: the same
//     picture on every GPU, safe at mediump), every material tone-maps like three's own.
// The shared uniforms live in one registry (`U`): a crag is a set of values written into it.
// WebGL2 core only, no extensions; nothing here allocates per frame.
import * as THREE from 'three';

const V3 = THREE.Vector3, C = THREE.Color, V4 = THREE.Vector4;

// ---- the registry of shared uniforms ------------------------------------------------------
export function makeUniforms() {
  const u = (value) => ({ value });
  return {
    uTime: u(0),
    uSunDir: u(new V3(0, 1, 0)), uSunCol: u(new C(1, 1, 1)), uSkyCol: u(new C(0.3, 0.4, 0.6)), uBounceCol: u(new C(0.3, 0.25, 0.2)),
    uHazeWarm: u(new C(1, 0.9, 0.8)), uHazeCool: u(new C(0.7, 0.8, 0.95)), uFog: u(new V4(0.0005, 0.004, 0, 0.95)),
    uNoise: u(null), uRock: u(null), uAtlas: u(null),
    uCloudSh: u(new V4(0.0016, 0.0028, 0.3, 120)),         // cloud shadows: scale, speed, strength, start distance
    uSkyZen: u(new C(0.1, 0.3, 0.7)), uSkyMid: u(new C(0.4, 0.6, 0.9)), uSunDisc: u(new C(1, 0.9, 0.7)),
    uSunSize: u(new V4(0.9995, 0.9990, 60, 6)),             // cos(inner), cos(outer) of the disc, glow exponents
    uSunGlow: u(new V4(18, 0.6, 0.22, 0)),                  // disc gain, tight glow, wide glow
    uCloudLit: u(new C(1, 0.95, 0.9)), uCloudShade: u(new C(0.6, 0.65, 0.8)),
    uCloud: u(new V4(0.52, 0.16, 0.004, 1)),                // coverage threshold, softness, drift speed, amount
    uCirrus: u(new V4(0.6, 0.25, 0.0025, 0.5)),
    uWind: u(new V4(1, 0, 0.5, 1.3)),                       // direction x, z, strength, gust frequency
    uFocus: u(new V3()),                                    // world position the life follows (motes, puffs)
    // rock palette + pattern (per crag)
    uRkBase: u(new C()), uRkBed: u(new C()), uRkStreak: u(new C()), uRkPatina: u(new C()), uRkDark: u(new C()), uRkPolish: u(new C()),
    uRkScale: u(new V4(0.6, 0.6, 2.2, 1)),                  // detail tile u, detail tile y, fine detail ratio, -
    uRkBedP: u(new V4(0.6, 0.8, 0.5, 0.06)),                // beds per metre, warp (m), tone amount, joint width
    uRkStreakP: u(new V4(0.21, 0.02, 0.6, 0.045)),          // wide streaks u/y scale, thin drips u/y scale
    uRkThr: u(new V4(0.56, 0.6, 0.7, 0.03)),                // thresholds: streak, patina, drip; edge softness
    uRkMix: u(new V4(0.7, 0.6, 0.6, 0.6)),                  // amounts: streak, patina, drip, corridor polish
    uRkDetail: u(new V4(0.9, 0.45, 0.4, 0.14)),             // normal strength coarse, fine; crease darkness; grain
    uRkLight: u(new V4(1, 1, 0.25, 0)),                     // sun gain, ambient gain, warm terminator, -
    uChalkCol: u(new C(0.93, 0.92, 0.88)), uRubberCol: u(new C(0.035, 0.035, 0.04)), uChalkGlow: u(new C(1.6, 1.6, 1.6)),
    uMark: u(new V3(1e6, -1, 0)),                           // reveal sweep front (order units), id of the next hold, -
    uTer: u(new V4(3.2, 3, 0.14, 1)), uTerCol: u(new C(0.6, 0.55, 0.45)),   // terraces: step (m), warp (m), wall share, amount
    uSeaDeep: u(new C(0.02, 0.12, 0.2)), uSeaShallow: u(new C(0.1, 0.5, 0.5)), uFoamCol: u(new C(1, 1, 1)),
    uSeaP: u(new V4(0.07, 0.9993, 0.62, 1)),                // ripple amplitude, cos(half width) of the glitter path, sparkle threshold, glitter gain
    uShore: u(null), uShoreP: u(new V4(1 / 2048, 0.5, 0, 0)),  // shore map: 1 / world size, foam level, -, -
    uShaftCol: u(new C(1, 0.85, 0.6)), uPx: u(800),           // light shafts; pixels per unit of tan (point sprites)
  };
}
const pick = (U, names) => { const o = {}; for (const n of names) o[n] = U[n]; return o; };

// ---- GLSL shared by every crag shader -------------------------------------------------------
const COMMON = /* glsl */`
uniform float uTime;
uniform vec3 uSunDir, uSunCol, uSkyCol, uBounceCol, uHazeWarm, uHazeCool, uSkyZen, uSkyMid;
uniform vec4 uFog, uCloudSh;
uniform sampler2D uNoise;
// 0 looking away from the sun .. 1 toward it (azimuth only)
float sunSide(vec3 v) {
  vec2 a = normalize(v.xz + vec2(1e-4, 0.0)), s = normalize(uSunDir.xz);
  float k = max(dot(a, s), 0.0);
  return k * k;
}
vec3 hazeColor(vec3 v) { return mix(uHazeCool, uHazeWarm, sunSide(v)); }
// the sky without sun and clouds: also what water reflects and what haze fades to
vec3 skyGradient(vec3 d) {
  vec3 col = mix(uSkyMid, uSkyZen, smoothstep(0.06, 0.78, d.y));
  return mix(hazeColor(d), col, pow(smoothstep(-0.02, 0.42, d.y), 0.7));
}
vec3 airPerspective(vec3 col, vec3 wpos) {
  vec3 v = wpos - cameraPosition;
  float d = length(v);
  float h = max(0.5 * (wpos.y + cameraPosition.y) - uFog.z, 0.0);
  float f = min(uFog.w, 1.0 - exp(-d * uFog.x * exp(-h * uFog.y)));
  return mix(col, hazeColor(v), f);
}
// sun through four flat bands with thin soft steps: a crisp, anti-aliased terminator
float toon4(float x) {
  return 0.40 * smoothstep(0.0, 0.05, x) + 0.34 * smoothstep(0.24, 0.30, x) + 0.26 * smoothstep(0.58, 0.65, x);
}
// slow cloud shadows on everything far (never on the crag itself: the corridor stays the brightest area)
float cloudShadow(vec3 wpos) {
  vec2 p = wpos.xz * uCloudSh.x + uTime * uCloudSh.y * vec2(1.0, 0.35);
  float n = texture2D(uNoise, p).r * 0.65 + texture2D(uNoise, p * 2.7 + 0.5).g * 0.35;
  float far = smoothstep(uCloudSh.w * 0.5, uCloudSh.w, length(wpos.xz));
  return 1.0 - uCloudSh.z * far * smoothstep(0.50, 0.66, n);
}
`;
const OUT = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

// ---- rock: the face, its holds, and the far cliffs ---------------------------------------------
// defines: NEAR (receives the climber's shadow map, fine detail), HOLD (instanced, chalk / rubber)
const ROCK_VERT = /* glsl */`
attribute vec2 aUY;      // pattern coordinates: upright section coordinate, height along the wall (m)
attribute vec4 aBake;    // sun visibility, ambient occlusion, relief mask (0 corridor .. 1 free), wet / tufa
attribute vec3 aTint;
#ifdef HOLD
attribute vec4 aMark;    // order in the reveal sweep, kind (0 chalk, 1 rubber), sun visibility and AO of the rock under it
attribute float aHold;   // hold id
uniform vec3 uMark;
uniform float uTime;
varying vec4 vMark;      // breathing (the next hold), kind, sweep flash, -
varying vec3 vCol;       // r: where the chalk / rubber sits, g: sculpted darkness (contact line)
#endif
varying vec3 vWorld, vNrm, vTint;
varying vec2 vUY;
varying vec4 vBake;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  #ifdef HOLD
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;          // all the holds of a route are one mesh in wall-local coords:
    vNrm = normalize(mat3(modelMatrix) * normal);              // the rock pattern continues from the face behind them
    vUY = position.xy;
    vBake = vec4(aMark.z, aMark.w, 0.0, 0.0);
    vTint = vec3(1.0);
    float isNext = 1.0 - step(0.5, abs(aHold - uMark.y));
    vMark = vec4(isNext * (0.5 + 0.5 * sin(uTime * 4.2)), aMark.y, max(0.0, 1.0 - abs(uMark.x - aMark.x) * 0.5), 0.0);
    vCol = color;
  #else
    vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    vNrm = normalize(mat3(modelMatrix) * normal);
    vUY = aUY; vBake = aBake; vTint = aTint;
  #endif
}`;
const ROCK_FRAG = /* glsl */`
varying vec3 vWorld, vNrm, vTint;
varying vec2 vUY;
varying vec4 vBake;
#ifdef HOLD
varying vec4 vMark;
varying vec3 vCol;
uniform vec3 uChalkCol, uRubberCol, uChalkGlow;
#endif
uniform sampler2D uRock;
uniform vec3 uRkBase, uRkBed, uRkStreak, uRkPatina, uRkDark, uRkPolish, uWallUp;
uniform vec4 uRkScale, uRkBedP, uRkStreakP, uRkThr, uRkMix, uRkDetail, uRkLight;
#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${COMMON}
void main() {
  vec3 N = normalize(vNrm);
  vec3 T = normalize(cross(uWallUp, N) + vec3(1e-4, 0.0, 0.0));
  vec3 B = cross(N, T);
  // chiselled detail at two scales
  vec2 uv = vUY * uRkScale.xy;
  vec4 d1 = texture2D(uRock, uv);
  #ifdef NEAR
    vec4 d2 = texture2D(uRock, uv * uRkScale.z + 0.37);
    vec2 nxy = (d1.xy - 0.5) * uRkDetail.x + (d2.xy - 0.5) * uRkDetail.y;
    float crease = d1.b * mix(1.0, d2.b, 0.6), grain = d2.a;
  #else
    vec2 nxy = (d1.xy - 0.5) * uRkDetail.x;
    float crease = d1.b, grain = d1.a;
  #endif
  N = normalize(N + (T * nxy.x + B * nxy.y) * 2.0);
  // the paint: beds, water streaks, patina, drips. Thresholds lean on the creases so that the
  // shapes break along the rock instead of along the noise.
  float e = uRkThr.w, bias = (d1.b - 0.5) * 0.10 + (d1.a - 0.5) * 0.06;
  vec4 n1 = texture2D(uNoise, vUY * vec2(0.047, 0.033));
  vec4 n2 = texture2D(uNoise, vUY * uRkStreakP.xy + n1.xy * 0.05);
  vec4 n3 = texture2D(uNoise, vUY * uRkStreakP.zw + 0.31);
  float bed = (vWorld.y + (n1.r - 0.5) * uRkBedP.y) * uRkBedP.x;
  float bf = fract(bed);
  float bedTone = texture2D(uNoise, vec2(floor(bed) * 0.173 + 0.11, 0.37)).g - 0.5;
  vec3 alb = mix(uRkBase, uRkBed, clamp(0.5 + bedTone * 2.0 * uRkBedP.z, 0.0, 1.0));
  float sA = smoothstep(uRkThr.x - e, uRkThr.x + e, n2.r + bias);
  alb = mix(alb, uRkStreak, sA * uRkMix.x);
  float pA = smoothstep(uRkThr.y - e, uRkThr.y + e, n1.g * 0.6 + n2.b * 0.4 + bias);
  alb = mix(alb, uRkPatina, pA * uRkMix.y);
  float dA = smoothstep(uRkThr.z - e * 0.6, uRkThr.z + e * 0.6, n3.b + bias * 0.5) * (0.35 + 0.65 * vBake.w);
  alb = mix(alb, uRkDark, dA * uRkMix.z);
  alb = mix(alb, uRkPolish, (1.0 - vBake.z) * uRkMix.w * (1.0 - 0.5 * sA));
  alb *= vTint;
  alb *= mix(1.0 - uRkDetail.z, 1.0, crease) * (1.0 + (grain - 0.5) * uRkDetail.w);
  alb *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, uRkBedP.w, bf));     // the joint between two beds
  float glow = 0.0;
  #ifdef HOLD
    alb *= vCol.g;                                               // contact line and crevices sculpted into the hold
    float mk = clamp(vCol.r, 0.0, 1.0);
    alb = mix(alb, mix(uChalkCol, uRubberCol, vMark.y), mk * mix(0.94, 0.85, vMark.y));
    glow = (vMark.x * 0.9 + vMark.z * 1.3) * (0.35 + 0.65 * vCol.r) * (1.0 - vMark.y);
  #endif
  // light
  float ndl = dot(N, uSunDir);
  float vis = smoothstep(0.40, 0.60, vBake.x + (d1.a - 0.5) * 0.22);
  float sh = getShadowMask();
  float lit = toon4(ndl) * vis * sh;
  #ifndef NEAR
    lit *= cloudShadow(vWorld);
  #endif
  float term = smoothstep(0.25, 0.5, vBake.x) * (1.0 - smoothstep(0.5, 0.8, vBake.x));   // a saturated stroke along the terminator
  vec3 amb = mix(uBounceCol, uSkyCol, N.y * 0.5 + 0.5) * vBake.y * uRkLight.y;
  vec3 col = alb * (uSunCol * (lit * uRkLight.x + term * uRkLight.z * 0.3) + amb);
  #ifdef HOLD
    col += uChalkGlow * glow;
  #endif
  col = airPerspective(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  ${OUT}
}`;
export function rockMaterial(U, { near = true, hold = false, wallUp = new V3(0, 1, 0) } = {}) {
  const defines = {};
  if (near) defines.NEAR = 1;
  if (hold) defines.HOLD = 1;
  return new THREE.ShaderMaterial({
    name: 'cragRock' + (hold ? 'Hold' : near ? 'Near' : 'Far'), defines, lights: true, vertexColors: hold,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), uWallUp: { value: wallUp },
      ...pick(U, ['uTime', 'uSunDir', 'uSunCol', 'uSkyCol', 'uBounceCol', 'uHazeWarm', 'uHazeCool', 'uSkyZen', 'uSkyMid', 'uFog', 'uCloudSh', 'uNoise', 'uRock',
        'uRkBase', 'uRkBed', 'uRkStreak', 'uRkPatina', 'uRkDark', 'uRkPolish', 'uRkScale', 'uRkBedP', 'uRkStreakP', 'uRkThr', 'uRkMix', 'uRkDetail', 'uRkLight',
        'uChalkCol', 'uRubberCol', 'uChalkGlow', 'uMark']),
    },
    vertexShader: ROCK_VERT, fragmentShader: ROCK_FRAG,
  });
}

// ---- decals on the rock: chalk, ticks, rubber, drop shadows, rust, pocket mouths ----------------
const DECAL_VERT = /* glsl */`
attribute vec4 aDec;     // atlas cell, opacity, hold id (-1: none), order in the reveal sweep
uniform vec3 uMark;
uniform float uTime;
varying float vGlow;
attribute vec4 aDecCol;  // colour, lit flag (0 = flat colour, e.g. a shadow)
attribute vec2 aDecLit;  // sun visibility and AO of the rock under it
uniform float uCells;
varying vec2 vUv;
varying vec4 vDec, vDecCol;
varying vec2 vLit;
varying vec3 vWorld, vNrm;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  float c = floor(aDec.x + 0.5);
  vUv = (vec2(mod(c, uCells), uCells - 1.0 - floor(c / uCells)) + uv) / uCells;
  vDec = aDec; vDecCol = aDecCol; vLit = aDecLit;
  vGlow = step(-0.5, aDec.z) * ((1.0 - step(0.5, abs(aDec.z - uMark.y))) * (0.5 + 0.5 * sin(uTime * 4.2)) * 0.9 + max(0.0, 1.0 - abs(uMark.x - aDec.w) * 0.5) * 1.3);
  vec4 wl = instanceMatrix * vec4(position, 1.0);
  vWorld = (modelMatrix * wl).xyz;
  vNrm = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
}`;
const DECAL_FRAG = /* glsl */`
uniform sampler2D uAtlas;
uniform vec3 uChalkGlow;
varying vec2 vUv;
varying vec4 vDec, vDecCol;
varying vec2 vLit;
varying float vGlow;
varying vec3 vWorld, vNrm;
#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${COMMON}
void main() {
  float a = texture2D(uAtlas, vUv).a * vDec.y;
  if (a < 0.004) discard;
  vec3 N = normalize(vNrm);
  float lit = toon4(dot(N, uSunDir)) * smoothstep(0.40, 0.60, vLit.x) * getShadowMask();
  vec3 amb = mix(uBounceCol, uSkyCol, N.y * 0.5 + 0.5) * vLit.y;
  vec3 col = vDecCol.rgb * mix(vec3(1.0), uSunCol * lit + amb, vDecCol.a);
  col += uChalkGlow * vGlow * a;
  col = airPerspective(col, vWorld);
  gl_FragColor = vec4(col, a);
  ${OUT}
}`;
export function decalMaterial(U, cells) {
  return new THREE.ShaderMaterial({
    name: 'cragDecal', lights: true, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), uCells: { value: cells },
      ...pick(U, ['uTime', 'uSunDir', 'uSunCol', 'uSkyCol', 'uBounceCol', 'uHazeWarm', 'uHazeCool', 'uSkyZen', 'uSkyMid', 'uFog', 'uCloudSh', 'uNoise', 'uAtlas', 'uChalkGlow', 'uMark']),
    },
    vertexShader: DECAL_VERT, fragmentShader: DECAL_FRAG,
  });
}

// ---- steel: bolt hangers and the anchor chains (two tones and a hot glint) ----------------------
const STEEL_VERT = /* glsl */`
varying vec3 vWorld, vNrm;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  #ifdef USE_INSTANCING
    vec4 wl = instanceMatrix * vec4(position, 1.0);
    vNrm = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  #else
    vec4 wl = vec4(position, 1.0);
    vNrm = normalize(mat3(modelMatrix) * normal);
  #endif
  vWorld = (modelMatrix * wl).xyz;
}`;
const STEEL_FRAG = /* glsl */`
uniform vec3 uSteel;
varying vec3 vWorld, vNrm;
#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${COMMON}
void main() {
  vec3 N = normalize(vNrm), V = normalize(cameraPosition - vWorld);
  float sh = getShadowMask();
  float ndl = dot(N, uSunDir);
  float lit = (0.45 * smoothstep(-0.1, 0.0, ndl) + 0.55 * smoothstep(0.3, 0.38, ndl)) * sh;
  vec3 sky = skyGradient(reflect(-V, N));
  vec3 col = uSteel * (uSunCol * lit * 0.8 + sky * 0.55 + uBounceCol * 0.3);
  float spec = smoothstep(0.90, 0.96, dot(reflect(-uSunDir, N), -V)) * sh;
  col += uSunCol * spec * 1.4;
  col = airPerspective(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  ${OUT}
}`;
export function steelMaterial(U, color = '#b9bec6') {
  return new THREE.ShaderMaterial({
    name: 'cragSteel', lights: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), uSteel: { value: new C(color) },
      ...pick(U, ['uTime', 'uSunDir', 'uSunCol', 'uSkyCol', 'uBounceCol', 'uHazeWarm', 'uHazeCool', 'uSkyZen', 'uSkyMid', 'uFog', 'uCloudSh', 'uNoise']),
    },
    vertexShader: STEEL_VERT, fragmentShader: STEEL_FRAG,
  });
}

// ---- sky dome: gradient, sun disc and glow, two drifting cloud layers ----------------------------
const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);   // rotation only: always centred on the camera
  gl_Position = p.xyww;                                                // on the far plane
}`;
const SKY_FRAG = /* glsl */`
varying vec3 vDir;
uniform vec3 uSunDisc, uCloudLit, uCloudShade;
uniform vec4 uSunSize, uSunGlow, uCloud, uCirrus;
#include <common>
${COMMON}
void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyGradient(d);
  float sd = max(dot(d, uSunDir), 0.0);
  float glowT = pow(sd, uSunSize.z), glowW = pow(sd, uSunSize.w);
  col += uSunDisc * (glowT * uSunGlow.y + glowW * uSunGlow.z);
  float up = smoothstep(0.0, 0.14, d.y);
  // cumulus: a soft-edged threshold of two octaves on a flattened dome, lit from the sun's side
  vec2 cp = d.xz / (d.y + 0.22);
  vec2 drift = uTime * uCloud.z * vec2(1.0, 0.3);
  vec2 q = cp * vec2(0.2, 0.3) + drift;                              // wider than deep: flat-bottomed banks
  float n = texture2D(uNoise, q).r * 0.62 + texture2D(uNoise, q * 3.1 + 0.4).g * 0.38;
  #ifdef SKY_FULL
    vec2 toSun = normalize(uSunDir.xz) * 0.012;
    float n2 = texture2D(uNoise, q + toSun).r * 0.62 + texture2D(uNoise, (q + toSun) * 3.1 + 0.4).g * 0.38;
    float shade = clamp(0.5 + (n - n2) * 5.0, 0.0, 1.0);          // thicker toward the sun = this side is in shade
  #else
    float shade = 0.35;
  #endif
  float dens = smoothstep(uCloud.x, uCloud.x + uCloud.y, n) * up * uCloud.w;
  vec3 cl = mix(uCloudLit, uCloudShade, shade * 0.85);
  cl = mix(cl, hazeColor(d), 0.55 * (1.0 - smoothstep(0.02, 0.3, d.y)));   // low clouds sit in the haze
  cl += uSunDisc * glowW * 0.35;                                          // silver lining near the sun
  col = mix(col, cl, dens);
  #ifdef SKY_FULL
    // cirrus: long thin streaks high up
    vec2 q2 = cp * vec2(0.035, 0.16) + uTime * uCirrus.z * vec2(1.0, 0.1) + 0.7;
    float c2 = texture2D(uNoise, q2).b * 0.7 + texture2D(uNoise, q2 * vec2(2.3, 3.7)).a * 0.3;
    col = mix(col, mix(uCloudLit, hazeColor(d), 0.3), smoothstep(uCirrus.x, uCirrus.x + uCirrus.y, c2) * up * uCirrus.w * (1.0 - dens));
  #endif
  // the disc last, dimmed by cloud
  col += uSunDisc * uSunGlow.x * smoothstep(uSunSize.y, uSunSize.x, sd) * (1.0 - 0.8 * dens);
  gl_FragColor = vec4(col, 1.0);
  ${OUT}
  gl_FragColor.rgb += (texture2D(uNoise, gl_FragCoord.xy / 256.0).a - 0.5) / 255.0;   // dither: no banding in the gradient
}`;
export function skyMaterial(U, full = true) {
  return new THREE.ShaderMaterial({
    name: 'cragSky', defines: full ? { SKY_FULL: 1 } : {}, side: THREE.BackSide, depthWrite: false, depthTest: true,
    uniforms: pick(U, ['uTime', 'uSunDir', 'uSunCol', 'uSkyCol', 'uBounceCol', 'uHazeWarm', 'uHazeCool', 'uSkyZen', 'uSkyMid', 'uFog', 'uCloudSh', 'uNoise',
      'uSunDisc', 'uSunSize', 'uSunGlow', 'uCloudLit', 'uCloudShade', 'uCloud', 'uCirrus']),
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
  });
}

const SHARED = ['uTime', 'uSunDir', 'uSunCol', 'uSkyCol', 'uBounceCol', 'uHazeWarm', 'uHazeCool', 'uSkyZen', 'uSkyMid', 'uFog', 'uCloudSh', 'uNoise'];

// ---- terrain: ground, slopes, plateau, ridge layers, boulders (albedo painted per vertex) ---------
const TERRAIN_VERT = /* glsl */`
attribute vec4 aBake;    // sun visibility, ambient occlusion, terrace mask, flatness of the paint (1 = no dabs: ridges)
varying vec3 vWorld, vNrm, vCol;
varying vec4 vBake;
#include <common>
#include <shadowmap_pars_vertex>
void main() {
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNrm = normalize(mat3(modelMatrix) * normal);
  vCol = color; vBake = aBake;
}`;
const TERRAIN_FRAG = /* glsl */`
varying vec3 vWorld, vNrm, vCol;
varying vec4 vBake;
uniform vec4 uTer;
uniform vec3 uTerCol;
#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
${COMMON}
void main() {
  vec3 N = normalize(vNrm);
  vec4 n1 = texture2D(uNoise, vWorld.xz * 0.0043);
  vec4 n2 = texture2D(uNoise, vWorld.xz * 0.061 + 0.3);
  float dab = 1.0 - vBake.w;
  // painted dabs: two tones of every colour, broken along the noise
  float n3 = texture2D(uNoise, vWorld.xz * 0.47 + 0.7).a;                      // fine dabs: only the ground near the camera resolves them
  vec3 alb = vCol * (1.0 + dab * (0.30 * (smoothstep(0.42, 0.58, n2.r) - 0.5) + 0.22 * (smoothstep(0.4, 0.6, n1.b) - 0.5) + 0.15 * (smoothstep(0.4, 0.6, n3) - 0.5)));
  // cultivated terraces: a pale dry-stone line every few metres of height, fields alternating between them
  float th = (vWorld.y + (n1.g - 0.5) * uTer.y) / uTer.x, tf = fract(th);
  float wallLine = (1.0 - smoothstep(uTer.z * 0.6, uTer.z, tf)) * vBake.z * uTer.w;
  alb = mix(alb * (1.0 + 0.16 * vBake.z * (mod(floor(th), 2.0) - 0.5)), uTerCol, wallLine * 0.85);
  float ndl = dot(N, uSunDir) + (n2.g - 0.5) * 0.12 * dab;
  float lit = toon4(ndl) * vBake.x * getShadowMask() * cloudShadow(vWorld);
  vec3 amb = mix(uBounceCol, uSkyCol, N.y * 0.5 + 0.5) * vBake.y;
  vec3 col = alb * (uSunCol * lit + amb);
  col = airPerspective(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  ${OUT}
}`;
export function terrainMaterial(U) {
  return new THREE.ShaderMaterial({
    name: 'cragTerrain', lights: true, vertexColors: true,
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights), ...pick(U, [...SHARED, 'uTer', 'uTerCol']) },
    vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG,
  });
}

// ---- foliage: instanced trees, bushes and grass; they sway in the wind -------------------------------
const FOLIAGE_VERT = /* glsl */`
uniform float uTime, uSway;
uniform vec4 uWind;
varying vec3 vWorld, vNrm, vTint;
varying float vH;
void main() {
  vec4 w = modelMatrix * (instanceMatrix * vec4(position, 1.0));
  vec3 base = (modelMatrix * (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0))).xyz;
  float h = max(w.y - base.y, 0.0), ph = base.x * 0.37 + base.z * 0.23;
  float s = (sin(uTime * uWind.w + ph) + 0.5 * sin(uTime * uWind.w * 2.3 + ph * 1.7)) * uWind.z * uSway;
  w.xz += uWind.xy * s * h * (0.4 + 0.6 * position.y);
  vWorld = w.xyz;
  vNrm = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  #ifdef USE_INSTANCING_COLOR
    vTint = instanceColor;
  #else
    vTint = vec3(1.0);
  #endif
  vH = position.y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FOLIAGE_FRAG = /* glsl */`
varying vec3 vWorld, vNrm, vTint;
varying float vH;
#include <common>
${COMMON}
void main() {
  vec3 N = normalize(vNrm);
  // the band edges are broken by the noise: leaves in dabs instead of polygons
  float ndl = dot(N, uSunDir) + (texture2D(uNoise, vWorld.xz * 0.83 + vWorld.y * 0.57).g - 0.5) * 0.55;
  float lit = (0.5 * smoothstep(-0.2, -0.1, ndl) + 0.5 * smoothstep(0.28, 0.36, ndl)) * cloudShadow(vWorld);
  float ao = mix(0.4, 1.0, smoothstep(0.0, 0.75, vH));
  vec3 alb = vTint * (0.88 + 0.24 * texture2D(uNoise, vWorld.xz * 0.045).r);
  vec3 col = alb * (uSunCol * lit * ao + mix(uBounceCol, uSkyCol, N.y * 0.5 + 0.5) * ao);
  col = airPerspective(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  ${OUT}
}`;
export function foliageMaterial(U, sway = 0.02) {
  return new THREE.ShaderMaterial({
    name: 'cragFoliage', uniforms: { ...pick(U, [...SHARED, 'uWind']), uSway: { value: sway } },
    vertexShader: FOLIAGE_VERT, fragmentShader: FOLIAGE_FRAG,
  });
}

// ---- water: the sea (SHORE: shallows and foam from the shore map) and the river ---------------------
const WATER_VERT = /* glsl */`
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const WATER_FRAG = /* glsl */`
varying vec3 vWorld;
uniform vec3 uSeaDeep, uSeaShallow, uFoamCol;
uniform vec4 uSeaP, uShoreP;
uniform sampler2D uShore;
#include <common>
${COMMON}
void main() {
  vec3 Vv = cameraPosition - vWorld;
  float dist = length(Vv);
  vec3 V = Vv / dist;
  vec2 p = vWorld.xz;
  // two scrolling ripple fields; they calm down with distance so that the far sea is a clean gradient
  vec2 w1 = texture2D(uNoise, p * 0.019 + uTime * vec2(0.006, 0.004)).rg - 0.5;
  vec2 w2 = texture2D(uNoise, p * 0.077 - uTime * vec2(0.011, 0.007)).ba - 0.5;
  float amp = uSeaP.x / (1.0 + dist * 0.006);
  vec3 N = normalize(vec3((w1.x + w2.x * 0.6) * amp, 1.0, (w1.y + w2.y * 0.6) * amp));
  float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 R = reflect(-V, N); R.y = abs(R.y);
  vec3 Rs = normalize(vec3(R.x, max(R.y, 0.16), R.z));      // far water is a field of tilted facets: it mirrors the sky above the haze
  fres = min(fres, 0.72);
  float shallow = 0.0, foam = 0.0;
  #ifdef SHORE
    vec2 suv = p * uShoreP.x + 0.5;
    float sh = texture2D(uShore, suv).r * step(abs(suv.x - 0.5), 0.5) * step(abs(suv.y - 0.5), 0.5);
    shallow = smoothstep(0.3, uShoreP.y, sh + w1.x * 0.12) * 0.85;
    // foam: a band hugging the rock that breathes with the swell, and a thin lapping line further out
    float swell = 0.035 * sin(uTime * 0.7 + p.x * 0.05 + p.y * 0.03);
    foam = smoothstep(uShoreP.y - 0.01, uShoreP.y + 0.04, sh + w2.x * 0.2 + w1.y * 0.12 + swell) * (0.55 + 0.45 * smoothstep(0.35, 0.6, texture2D(uNoise, p * 0.13 + uTime * 0.01).g));
    foam = max(foam, 0.55 * (1.0 - smoothstep(0.0, 0.03, abs(sh + w1.x * 0.14 - (uShoreP.y - 0.2 + swell * 2.0)))) * step(0.2, sh));
  #endif
  vec3 body = mix(uSeaDeep, uSeaShallow, shallow) * (uSkyCol * 1.1 + uSunCol * 0.45);
  vec3 col = mix(body, skyGradient(Rs), fres);
  // glitter path: sparkles where the camera looks along the sun's azimuth, wider toward the viewer
  float az = dot(normalize(-V.xz), normalize(uSunDir.xz));
  float path = smoothstep(uSeaP.y - 0.02 / (1.0 + dist * 0.002), 1.0, az) * smoothstep(0.0, 0.2, 1.0 - V.y);
  float sp = texture2D(uNoise, p * 0.31 + uTime * vec2(0.021, 0.013)).r * texture2D(uNoise, p * 0.23 - uTime * vec2(0.017, 0.019)).g;
  float mipSafe = 1.0 / (1.0 + dist * 0.0015);
  float sparkle = mix(0.18, smoothstep(uSeaP.z * 0.5, uSeaP.z * 0.5 + 0.04, sp), mipSafe);
  col += uSunCol * uSeaP.w * path * (0.25 + 2.2 * sparkle) * cloudShadow(vWorld);
  col = mix(col, uFoamCol * (uSunCol * 0.75 + uSkyCol * 0.9), foam * 0.92);
  col *= mix(1.0, cloudShadow(vWorld), 0.7);
  col = mix(col, airPerspective(col, vWorld), 0.55);          // the sea keeps its colour to the horizon: a crisp line under the haze
  gl_FragColor = vec4(col, 1.0);
  ${OUT}
}`;
export function waterMaterial(U, shore = false) {
  return new THREE.ShaderMaterial({
    name: shore ? 'cragSea' : 'cragRiver', defines: shore ? { SHORE: 1 } : {},
    uniforms: pick(U, [...SHARED, 'uSeaDeep', 'uSeaShallow', 'uFoamCol', 'uSeaP', 'uShore', 'uShoreP']),
    vertexShader: WATER_VERT, fragmentShader: WATER_FRAG,
  });
}

// ---- light shafts: additive cards along the sun's rays ------------------------------------------------
const SHAFT_VERT = /* glsl */`
attribute float aSeed;
varying vec2 vUv;
varying vec3 vWorld, vNrm;
varying float vSeed;
void main() {
  vUv = uv; vSeed = aSeed;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz; vNrm = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const SHAFT_FRAG = /* glsl */`
uniform vec3 uShaftCol;
varying vec2 vUv;
varying vec3 vWorld, vNrm;
varying float vSeed;
#include <common>
${COMMON}
void main() {
  float across = sin(vUv.x * 3.14159); across *= across;
  float along = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.5, 1.0, vUv.y));
  float streak = 0.45 + 0.55 * texture2D(uNoise, vec2(vUv.x * 0.35 + vSeed, uTime * 0.003 + vSeed * 3.1)).r;
  vec3 Vv = cameraPosition - vWorld;
  float d = length(Vv);
  float facing = smoothstep(0.08, 0.5, abs(dot(normalize(vNrm), Vv / d)));       // a card seen edge-on disappears
  float a = across * along * streak * facing * smoothstep(2.0, 9.0, d);
  gl_FragColor = vec4(uShaftCol * a, 1.0);
  ${OUT}
}`;
export function shaftMaterial(U) {
  return new THREE.ShaderMaterial({
    name: 'cragShaft', uniforms: pick(U, [...SHARED, 'uShaftCol']), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG,
  });
}

// ---- motes: dust in the sun around the climber (points that wrap inside a box following uFocus) ------
const MOTE_VERT = /* glsl */`
attribute vec4 aSeed;
uniform float uTime, uPx;
uniform vec3 uFocus;
varying float vA;
void main() {
  vec3 q = fract(aSeed.xyz + uTime * vec3(0.013, 0.007, 0.005) * (0.4 + aSeed.w) + 0.02 * sin(uTime * 0.31 + aSeed.w * 40.0)) - 0.5;
  vec3 w = uFocus + q * vec3(10.0, 8.0, 7.0) + vec3(-1.5, 0.6, 2.2);
  vec4 mv = viewMatrix * vec4(w, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uPx * (0.012 + 0.022 * aSeed.w) / max(-mv.z, 0.1), 1.0, 12.0);
  float edge = 1.0 - smoothstep(0.34, 0.5, max(abs(q.x), max(abs(q.y), abs(q.z))));
  vA = edge * smoothstep(0.7, 2.6, -mv.z) * (0.45 + 0.55 * sin(uTime * (0.6 + aSeed.w) + aSeed.x * 50.0));
}`;
const MOTE_FRAG = /* glsl */`
uniform vec3 uSunCol;
varying float vA;
#include <common>
void main() {
  float d = length(gl_PointCoord - 0.5);
  gl_FragColor = vec4(uSunCol * 0.22 * max(vA, 0.0) * (1.0 - smoothstep(0.12, 0.5, d)), 1.0);
  ${OUT}
}`;
export function moteMaterial(U) {
  return new THREE.ShaderMaterial({
    name: 'cragMotes', uniforms: pick(U, ['uTime', 'uPx', 'uFocus', 'uSunCol']), transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG,
  });
}

// ---- birds: every bird is two triangles; the flight path and the wing beat run in the vertex shader ---
const BIRD_VERT = /* glsl */`
attribute vec4 aPath;    // phase, radius (m), height (m), angular speed (rad / s)
attribute vec4 aFly;     // flap rate, flap phase, tip flag, shade
uniform float uTime;
uniform vec3 uBirdC;
varying float vShade;
varying vec3 vWorld;
void main() {
  float a = aPath.x + uTime * aPath.w, r = aPath.y * (1.0 + 0.25 * sin(a * 1.7 + aPath.x));
  vec3 c = uBirdC + vec3(cos(a) * r, aPath.z + 2.5 * sin(a * 2.3 + aPath.x * 3.0), sin(a) * r * 0.7);
  float sg = sign(aPath.w);
  vec2 fw = sg * vec2(-sin(a), cos(a) * 0.7); fw = normalize(fw);
  float glide = smoothstep(-0.2, 0.4, sin(uTime * 0.37 + aFly.y * 2.0));                 // beats alternate with glides
  float beat = sin(uTime * aFly.x + aFly.y) * mix(0.75, 0.12, glide) + 0.12;
  vec3 p = vec3(position.x * cos(beat * aFly.z), abs(position.x) * sin(beat * aFly.z) + position.y, position.z);
  vec3 w = c + vec3(fw.y, 0.0, -fw.x) * p.x + vec3(0.0, 1.0, 0.0) * p.y + vec3(fw.x, 0.0, fw.y) * p.z;
  vWorld = w; vShade = aFly.w * (0.75 + 0.25 * aFly.z * sin(beat));
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const BIRD_FRAG = /* glsl */`
uniform vec3 uBirdCol;
varying float vShade;
varying vec3 vWorld;
#include <common>
${COMMON}
void main() {
  vec3 col = uBirdCol * vShade * (uSunCol * 0.6 + uSkyCol);
  col = airPerspective(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  ${OUT}
}`;
export function birdMaterial(U, color, centre) {
  return new THREE.ShaderMaterial({
    name: 'cragBirds', uniforms: { ...pick(U, SHARED), uBirdCol: { value: new C(color) }, uBirdC: { value: centre } }, side: THREE.DoubleSide,
    vertexShader: BIRD_VERT, fragmentShader: BIRD_FRAG,
  });
}

// ---- chalk / dust puffs: a small pool of soft sprites driven from JS (only while one is alive) -------
const PUFF_VERT = /* glsl */`
attribute vec2 aLife;    // age 0..1 (>= 1: dead), size (m)
uniform float uPx;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float k = clamp(aLife.x, 0.0, 1.0);
  gl_PointSize = aLife.x >= 1.0 ? 0.0 : clamp(uPx * aLife.y * (0.5 + 1.6 * k) / max(-mv.z, 0.1), 1.0, 96.0);
  vA = (1.0 - k) * (1.0 - k) * smoothstep(0.0, 0.08, k);
}`;
const PUFF_FRAG = /* glsl */`
uniform vec3 uSunCol, uSkyCol, uPuffCol;
varying float vA;
#include <common>
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = vA * 0.5 * (1.0 - smoothstep(0.15, 0.5, d));
  if (a < 0.004) discard;
  gl_FragColor = vec4(uPuffCol * (uSunCol * 0.7 + uSkyCol), a);
  ${OUT}
}`;
export function puffMaterial(U) {
  return new THREE.ShaderMaterial({
    name: 'cragPuff', uniforms: { ...pick(U, ['uPx', 'uSunCol', 'uSkyCol']), uPuffCol: { value: new C('#f2efe6') } }, transparent: true, depthWrite: false,
    vertexShader: PUFF_VERT, fragmentShader: PUFF_FRAG,
  });
}

export { COMMON as GLSL_COMMON, OUT as GLSL_OUT, pick as pickUniforms };

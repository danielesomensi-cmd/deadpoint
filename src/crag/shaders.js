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
attribute vec4 aMark;    // chalk amount (0..1 revealed, >1 breathing), kind (0 chalk, 1 rubber), sun visibility, AO
varying vec4 vMark;
varying vec3 vCol;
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
    vec4 wl = instanceMatrix * vec4(position, 1.0);            // wall-local: the pattern continues from the rock behind
    mat3 im = mat3(instanceMatrix);
    vec3 nl = im * (normal / vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])));
    vWorld = (modelMatrix * wl).xyz;
    vNrm = normalize(mat3(modelMatrix) * nl);
    vUY = wl.xy;
    vBake = vec4(aMark.z, aMark.w, 0.0, 0.0);
    vTint = vec3(1.0);
    vMark = aMark;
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
    float mk = clamp(vCol.r * min(vMark.x, 1.0), 0.0, 1.0);
    alb = mix(alb, mix(uChalkCol, uRubberCol, vMark.y), mk * mix(0.94, 0.85, vMark.y));
    glow = max(vMark.x - 1.0, 0.0) * vCol.r * (1.0 - vMark.y);
  #endif
  // light
  float ndl = dot(N, uSunDir);
  float vis = smoothstep(0.40, 0.60, vBake.x + (d1.a - 0.5) * 0.22);
  float sh = getShadowMask();
  float lit = toon4(ndl) * vis * sh;
  float term = smoothstep(0.25, 0.5, vBake.x) * (1.0 - smoothstep(0.5, 0.8, vBake.x));   // a saturated stroke along the terminator
  vec3 amb = mix(uBounceCol, uSkyCol, N.y * 0.5 + 0.5) * vBake.y * uRkLight.y;
  vec3 col = alb * (uSunCol * (lit * uRkLight.x + term * uRkLight.z * 0.3) + amb);
  col += uChalkGlow * glow;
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
        'uChalkCol', 'uRubberCol', 'uChalkGlow']),
    },
    vertexShader: ROCK_VERT, fragmentShader: ROCK_FRAG,
  });
}

// ---- decals on the rock: chalk, ticks, rubber, drop shadows, rust, pocket mouths ----------------
const DECAL_VERT = /* glsl */`
attribute vec4 aDec;     // atlas cell, opacity, glow (the next hold breathes), -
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
  col += uChalkGlow * vDec.z * a;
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
      ...pick(U, ['uTime', 'uSunDir', 'uSunCol', 'uSkyCol', 'uBounceCol', 'uHazeWarm', 'uHazeCool', 'uSkyZen', 'uSkyMid', 'uFog', 'uCloudSh', 'uNoise', 'uAtlas', 'uChalkGlow']),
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
  vec2 q = cp * 0.11 + drift;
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

export { COMMON as GLSL_COMMON, OUT as GLSL_OUT, pick as pickUniforms };

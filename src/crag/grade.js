// DEADPOINT: Open Air — crag: the final grade. One full-screen pass on the display-referred image
// (after three's OutputPass): warm highlights, cool shadows, a gentle S curve, a little saturation,
// a soft vignette and a 1-bit dither against banding in the sky.
// It is a plain EffectComposer pass: a venue hands it to world.setView({ final: pass }) (the crag
// does it through `view.final`), so it only runs on the tiers that have a composer (high, mid).
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const FRAG = /* glsl */`
uniform sampler2D tDiffuse;
uniform vec3 uWarm, uCool;
uniform vec4 uGrade;      // split amount, contrast, saturation, vignette
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, c * mix(uCool, uWarm, smoothstep(0.18, 0.72, l)), uGrade.x * 4.0 * l * (1.0 - l) + uGrade.x * 0.35);
  c = mix(c, c * c * (3.0 - 2.0 * c), uGrade.y);
  l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uGrade.z);
  vec2 q = (vUv - 0.5) * 2.0;                                   // an ellipse that hugs the frame, portrait or landscape
  c *= 1.0 - uGrade.w * smoothstep(0.7, 1.45, length(q));
  // interleaved gradient noise, +-half an 8 bit step
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(clamp(c + (n - 0.5) / 255.0, 0.0, 1.0), 1.0);
}`;

export class GradePass extends Pass {
  constructor() {
    super();
    this.uniforms = {
      tDiffuse: { value: null }, uWarm: { value: new THREE.Vector3(1, 1, 1) }, uCool: { value: new THREE.Vector3(1, 1, 1) },
      uGrade: { value: new THREE.Vector4(0, 0, 1, 0) },
    };
    this.material = new THREE.ShaderMaterial({
      name: 'cragGrade', uniforms: this.uniforms, depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: FRAG,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }
  // look: { warm: [r, g, b], cool: [r, g, b], split, contrast, sat, vignette } (CRAG_LOOK[id].grade)
  setLook(g) {
    this.uniforms.uWarm.value.fromArray(g.warm); this.uniforms.uCool.value.fromArray(g.cool);
    this.uniforms.uGrade.value.set(g.split, g.contrast, g.sat, g.vignette);
  }
  setSize() {}
  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (!this.renderToScreen && this.clear) renderer.clear();
    this.fsQuad.render(renderer);
  }
  dispose() { this.material.dispose(); this.fsQuad.dispose(); }
}

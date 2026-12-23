// Post-processing: the player's view goes through an EffectComposer.
//   high:   scene → GTAO (corners and wall bases darken) → reduced-size bloom → tone map → grade
//   medium: scene → reduced-size bloom → tone map → grade
//   low:    plain renderer.render (phones)
// The scene draws into a 2x multisampled HDR target (the canvas itself has no MSAA).
// The grade runs last, on display colours: a split tone (teal shadows, amber
// highlights), a soft S-curve, vignette, film grain and the damage/freeze
// smear, and an angel hit's blurred vision (setBlur, claws.js; on Low the canvas
// gets a CSS blur instead). setGrading() takes per-theme values (render.js
// applyTheme feeds each level's theme).
// GOD's capture never comes through here: render.js snaps it directly.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

// Warm torch-lit dungeon: the default until themes bring their own.
export const DEFAULT_GRADING = {
  shadows: [-0.018, 0.012, 0.024], // added to the darks: a cold teal floor under the torchlight
  highlights: [0.05, 0.018, -0.03], // added to the lights: amber
  contrast: 0.22, // 0 = none, 1 = full smoothstep S-curve
  saturation: 1.06,
  lift: 0.008, // raises pure black a touch so crushed corners keep a little shape
  vignette: 0.42,
  grain: 0.035,
};

const PULSE = {
  damage: { ms: 380, tint: [1.0, 0.18, 0.12], smear: 1.0 },
  freeze: { ms: 700, tint: [0.45, 0.8, 1.0], smear: 0.7 },
};

const PULSE_GAP_MS = 250;

// The pulse to show after a request for `kind` at `now`: the same kind again
// within 250 ms is ignored (lava damage ticks about 12 times a second), a
// different kind takes over at once, an unknown kind changes nothing.
export function nextPulse(current, kind, now) {
  if (!PULSE[kind]) return current;
  if (current && current.kind === kind && now - current.born < PULSE_GAP_MS) return current;
  return { kind, born: now };
}

const GradeShader = {
  name: 'GodsEyeGrade',
  uniforms: {
    tDiffuse: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uShadows: { value: new THREE.Vector3() },
    uHighlights: { value: new THREE.Vector3() },
    uContrast: { value: 0 },
    uSaturation: { value: 1 },
    uLift: { value: 0 },
    uVignette: { value: 0 },
    uGrain: { value: 0 },
    uPulse: { value: 0 },
    uSmear: { value: 0 },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uBlur: { value: 0 }, // radius in target pixels; 0 = sharp
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uRes;
    uniform float uTime, uContrast, uSaturation, uLift, uVignette, uGrain, uPulse, uSmear, uBlur;
    uniform vec3 uShadows, uHighlights, uTint;
    varying vec2 vUv;
    float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    // One look at the scene, with the damage smear (s > 0): red and blue
    // pulled apart from the centre, d being the offset from it.
    vec3 tap(vec2 uv, vec2 d, float s) {
      if (s <= 0.0001) return texture2D(tDiffuse, uv).rgb;
      return vec3(texture2D(tDiffuse, uv + d * s * 2.0).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - d * s * 2.0).b);
    }
    void main() {
      vec2 d = vUv - 0.5;
      float s = uPulse * uSmear * 0.018;
      vec3 c;
      if (uBlur > 0.05) {
        // Blurred vision after a hit: 12 taps on a Vogel disc, turned per pixel
        // (the grain hides the noise): about a Gaussian of sigma uBlur, like
        // CSS blur(). Each tap carries the smear too, so a hit gets both.
        float turn = hash(vUv * uRes) * 6.2832;
        c = vec3(0.0);
        for (int k = 0; k < 12; k++) {
          float a = float(k) * 2.39996 + turn;
          float r = sqrt((float(k) + 0.5) / 12.0) * uBlur * 2.0;
          c += tap(vUv + vec2(cos(a), sin(a)) * r / uRes, d, s);
        }
        c /= 12.0;
      } else {
        c = tap(vUv, d, s);
      }
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c += uShadows * pow(1.0 - clamp(l, 0.0, 1.0), 3.0) + uHighlights * smoothstep(0.25, 1.0, l);
      c = clamp(c, 0.0, 1.0);
      c = mix(c, c * c * (3.0 - 2.0 * c), uContrast);
      l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSaturation);
      c = uLift + c * (1.0 - uLift);
      float r = length(d * vec2(uRes.x / uRes.y, 1.0));
      c *= 1.0 - uVignette * smoothstep(0.35, 1.05, r);
      c = mix(c, c * uTint + uTint * 0.06, uPulse * 0.45);
      float g = hash(vUv * uRes + fract(uTime) * 91.7) - 0.5;
      c += g * uGrain * (1.0 - 0.6 * l);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

// options.reduced() -> prefers-reduced-motion (grain holds still, no smear).
export function createPost(renderer, scene, camera, { reduced = () => false } = {}) {
  let quality = 'low';
  let chain = null; // built on first use, so a phone on low never allocates it
  let pulse = null; // { kind, born }
  let blurPx = 0; // the hit blur (setBlur), CSS pixels
  let aoList = [];
  let aoListAt = -Infinity;
  const size = new THREE.Vector2(innerWidth, innerHeight);
  const grading = { ...DEFAULT_GRADING };

  function build() {
    // Multisampled HDR targets: the composer's defaults have no MSAA, so edges would alias on high/medium.
    const pr = renderer.getPixelRatio();
    const target = new THREE.WebGLRenderTarget(size.x * pr, size.y * pr, { type: THREE.HalfFloatType, samples: 2 });
    const composer = new EffectComposer(renderer, target);
    const render = new RenderPass(scene, camera);
    // three encodes the clear colour for whatever target is bound when it is
    // set, and RenderPass clears before its own draw re-sets it: set while the
    // canvas was bound, the colour arrives sRGB-encoded in this linear HDR
    // target (a fog colour of 0.004 clears to 0.06), so anything past the far
    // plane showed as a pale slab at the end of a long corridor. Re-set it
    // with the target bound first.
    const drawScene = render.render.bind(render);
    const clearColor = new THREE.Color();
    render.render = (r, writeBuffer, readBuffer, ...rest) => {
      r.setRenderTarget(readBuffer);
      r.setClearColor(r.getClearColor(clearColor), r.getClearAlpha());
      drawScene(r, writeBuffer, readBuffer, ...rest);
    };
    const gtao = new GTAOPass(scene, camera, size.x, size.y);
    gtao.blendIntensity = 1;
    // Its normal/depth pass draws every visible mesh solid. Points and lines
    // (its own rule), glows, beams and blur discs (transparent, no depth
    // write) would leave dark smudges, and skinned characters (the fox) render
    // black through it: they sit it out. The list of them is kept, re-read
    // from the scene 4 times a second, instead of a walk of the scene every frame.
    gtao._overrideVisibility = () => {
      const now = performance.now();
      if (now - aoListAt > AO_LIST_MS) { aoListAt = now; aoList = aoSkips(scene); }
      for (const o of aoList) {
        if (!o.visible) continue;
        o.visible = false;
        gtao._visibilityCache.push(o); // _restoreVisibility shows them again
      }
    };
    gtao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.6, thickness: 1.6, scale: 1.15, samples: 8 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 8 });
    const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.8, 0.2, 0.85);
    // Favour the tight mips: a glow that hugs lava seams and flames instead of a haze over everything.
    bloom.compositeMaterial.uniforms.bloomFactors.value = [1.0, 0.65, 0.3, 0.08, 0.0]; // the coarsest mips upsample into squares
    const output = new OutputPass();
    const grade = new ShaderPass(GradeShader);
    composer.addPass(render);
    composer.addPass(gtao);
    composer.addPass(bloom);
    composer.addPass(output);
    composer.addPass(grade);
    return { composer, gtao, bloom, grade };
  }

  function applyGrading() {
    if (!chain) return;
    const u = chain.grade.uniforms;
    u.uShadows.value.fromArray(grading.shadows);
    u.uHighlights.value.fromArray(grading.highlights);
    u.uContrast.value = grading.contrast;
    u.uSaturation.value = grading.saturation;
    u.uLift.value = grading.lift;
    u.uVignette.value = grading.vignette;
    u.uGrain.value = grading.grain;
  }

  function resize(w = innerWidth, h = innerHeight) {
    size.set(w, h);
    if (!chain) return;
    const pr = renderer.getPixelRatio();
    chain.composer.setPixelRatio(pr);
    chain.composer.setSize(w, h);
    // AO at half resolution (it is smooth; the blend upsamples it). Bloom from
    // a reduced copy on both levels (the pass halves again inside), sized from
    // CSS pixels, not device pixels: its blur is counted in its own pixels, so
    // a size tied to the pixel ratio would widen the glow each time the
    // monitor lowers the resolution. 0.7 is the old Medium on a 1.4 ratio.
    chain.gtao.setSize(Math.round(w * pr / 2), Math.round(h * pr / 2));
    chain.bloom.setSize(Math.round(w * BLOOM_SCALE), Math.round(h * BLOOM_SCALE));
    chain.grade.uniforms.uRes.value.set(w * pr, h * pr);
  }

  function setQuality(q) {
    if (!['high', 'medium', 'low'].includes(q)) return;
    quality = q;
    if (q === 'low') return;
    if (!chain) { chain = build(); applyGrading(); }
    chain.gtao.enabled = q === 'high';
    resize(size.x, size.y);
  }

  // A partial override, e.g. setGrading({ vignette: 0.6 }); null resets to the default.
  function setGrading(next) {
    Object.assign(grading, next ? next : DEFAULT_GRADING);
    applyGrading();
  }

  function render() {
    if (quality === 'low' || !chain) { renderer.render(scene, camera); return; }
    const now = performance.now();
    const u = chain.grade.uniforms;
    if (!reduced()) u.uTime.value = now / 1000;
    let amount = 0;
    if (pulse) {
      const p = PULSE[pulse.kind];
      const t = (now - pulse.born) / p.ms;
      if (t >= 1) pulse = null;
      else {
        amount = (1 - t) * (1 - t);
        u.uTint.value.fromArray(p.tint);
        u.uSmear.value = reduced() ? 0 : p.smear;
      }
    }
    u.uPulse.value = amount;
    u.uBlur.value = blurPx * renderer.getPixelRatio();
    chain.composer.render();
  }

  return {
    render,
    setQuality,
    setGrading,
    resize,
    pulse(kind) { pulse = nextPulse(pulse, kind, performance.now()); },
    // The hit blur in CSS pixels; true if the grade draws it (false on Low:
    // the caller blurs the canvas instead).
    setBlur(px) { blurPx = px > 0 ? px : 0; return quality !== 'low' && chain !== null; },
    get quality() { return quality; },
    get passes() { return chain; }, // for debugging and tuning in the console
  };
}

const AO_LIST_MS = 250;
const BLOOM_SCALE = 0.7; // bloom's input size per CSS pixel (see resize)
// What GTAO's normal pass must not draw (see build): points and lines,
// skinned meshes, and meshes with a transparent, no-depth-write material.
export function aoSkips(root) {
  const out = [];
  root.traverse((o) => {
    if (o.isPoints || o.isLine || o.isLine2 || o.isSkinnedMesh) { out.push(o); return; }
    const m = o.material;
    if (o.isMesh && m && !Array.isArray(m) && m.transparent && !m.depthWrite) out.push(o);
  });
  return out;
}

// Molten lava: the materials and meshes hazard-art.js lays in a lava corridor.
// The surface is a MeshStandardMaterial patched in onBeforeCompile so it keeps
// scene lights, fog and tone mapping: domain-warped cellular noise makes dark
// cooling crust plates with molten cracks between them, drifting along the
// corridor. Heat 1 is live lava; heat 0 is cooled rock (the cold twist once
// revealed) with only dull red seams. Every lava material shares one program;
// only uHeat is per material. uTime is shared and frozen under reduced motion.
import * as THREE from 'three';

const NOISE = /* glsl */ `
  uniform float uTime;
  uniform float uHeat;
  uniform float uGlow;
  uniform float uOctaves; // 4 on High, 2 on Medium and Low (setLavaDetail)
  varying vec3 vLavaW;
  varying vec2 vLavaFlow;
  float lh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  // Lattice hash on a wrapped cell id: the noise tiles every 289 cells, and the
  // hash input stays small however far the flow has scrolled (no blockiness).
  float lhw(vec2 i) { return lh(mod(i, 289.0)); }
  vec2 lh2(vec2 p) { p = mod(p, 289.0); float n = lh(p); return vec2(n, lh(p + n * 17.0 + 3.1)); }
  float lnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(lhw(i), lhw(i + vec2(1.0, 0.0)), u.x), mix(lhw(i + vec2(0.0, 1.0)), lhw(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  // Fewer octaves drop only the finest grain: the missing octaves' average
  // (half their weight) stands in for them, so the plates, seams, heat bands
  // and pools keep their size and spread. (Scaling the sum up instead would
  // stretch the coarse octaves: more extreme heat, much bigger pools.)
  float lfbm(vec2 p) {
    float a = 0.5, s = 0.0;
    for (int k = 0; k < 4; k++) {
      if (float(k) >= uOctaves) break;
      s += a * lnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5;
    }
    return s + 0.5 * (0.9375 - (1.0 - 2.0 * a)); // n octaves weigh 1 - 2a of the full 0.9375
  }
  // x: distance to the nearest plate edge (F2 - F1), y: F1.
  vec2 lworley(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    float d1 = 8.0, d2 = 8.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 r = g + 0.15 + 0.7 * lh2(i + g) - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
    return vec2(sqrt(d2) - sqrt(d1), sqrt(d1));
  }
  // Hot core yellow-white -> orange -> deep red -> black (linear, HDR: the core blooms).
  vec3 lavaRamp(float h) {
    vec3 c = mix(vec3(0.0), vec3(0.32, 0.018, 0.0), smoothstep(0.06, 0.32, h));
    c = mix(c, vec3(1.7, 0.34, 0.02), smoothstep(0.32, 0.66, h));
    c = mix(c, vec3(3.4, 1.8, 0.55), smoothstep(0.7, 1.0, h));
    return c;
  }
  // x: heat 0..1, y: plate height 0..1, z: crust detail, w: molten pool 0..1.
  vec4 lavaField(vec2 w, vec2 flow, float t) {
    vec2 side = vec2(-flow.y, flow.x);
    vec2 p = vec2(dot(w, side), dot(w, flow)) * 1.9; // corridor frame: y runs with the flow
    p.y -= t * 0.16;
    vec2 warp = vec2(lfbm(p * 0.55 + vec2(0.0, t * 0.05)), lfbm(p * 0.55 + vec2(5.2, 1.3) - vec2(t * 0.04, 0.0))) - 0.5;
    vec2 pc = p + warp * 1.1;
    vec2 wv = lworley(pc);
    float hot = clamp((lfbm(p * 0.45 + vec2(t * 0.035, -t * 0.02)) - 0.25) / 0.45, 0.0, 1.0); // fbm sits near 0.47: spread it to 0..1
    float detail = lfbm(pc * 5.0 + 11.0);
    // Plate edges: hairline where the crust is thick, wide molten seams where it is hot.
    float width = mix(0.015, 0.15, smoothstep(0.2, 0.85, hot)) * (0.6 + 0.8 * lnoise(pc * 2.3));
    // Far away a seam thinner than a pixel breaks into dashes: widen it to the
    // pixel and dim it to match, so it stays a continuous line.
    float w2 = max(width, fwidth(wv.x) * 1.5);
    float crack = (1.0 - smoothstep(0.0, w2, wv.x)) * mix(1.0, width / w2, 0.6);
    // Fine secondary fractures inside the plates, dimmer.
    float fineEdge = lworley(pc * 3.7 + 7.0).x;
    float fine = (1.0 - smoothstep(0.0, 0.035 + fwidth(fineEdge), fineEdge)) * smoothstep(0.3, 0.75, hot) * 0.5;
    // The crust warms near a seam, only just.
    float rim = (1.0 - smoothstep(0.0, width * 1.8 + 0.02, wv.x)) * 0.28;
    // Molten pools where the plates have melted away, with a swirling skin.
    float pool = smoothstep(0.78, 0.95, hot + 0.3 * (detail - 0.5));
    float skin = lfbm(pc * 2.6 + vec2(t * 0.25, -t * 0.18));
    float throb = 0.86 + 0.14 * lnoise(pc * 1.7 + t * 0.6);
    // Seams run red-orange through cooler crust and yellow-white where it is hot.
    float h = max(max(crack * throb * mix(0.55, 1.0, hot), max(rim, fine)), pool * (0.46 + 0.5 * skin * skin));
    float height = smoothstep(0.0, width * 1.6, wv.x) * (1.0 - pool) * (0.75 + 0.25 * detail);
    return vec4(h, height, detail, pool);
  }
`;

const uTime = { value: 0 };
const t0 = performance.now();
// HDR lava cores and sparks are meant for bloom. With bloom off (low quality,
// GOD's capture) tone mapping would turn them white, so they are dimmed to
// read orange, like render.js does for seams and flames (setGlow).
const uGlow = { value: 1 };
export function setLavaGlow(on) { uGlow.value = on ? 1 : 0.42; }
// The noise octaves: a uniform, not a define, so a quality change never
// recompiles the lava (High 4, Medium and Low 2: about half the noise work).
const uOctaves = { value: 4 };
export function setLavaDetail(octaves) { uOctaves.value = octaves; }

// Called as material.onBeforeCompile(...), so `this` is the material.
function onBeforeCompile(shader) {
  shader.uniforms.uTime = uTime;
  shader.uniforms.uHeat = this.userData.heat;
  shader.uniforms.uGlow = uGlow;
  shader.uniforms.uOctaves = uOctaves;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vLavaW;\nvarying vec2 vLavaFlow;')
    .replace('#include <project_vertex>', `#include <project_vertex>
      vLavaW = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vLavaFlow = normalize((modelMatrix * vec4(0.0, 0.0, -1.0, 0.0)).xz);`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${NOISE}`)
    .replace('#include <map_fragment>', `
      vec4 lf = lavaField(vLavaW.xz, vLavaFlow, uTime);
      float lHot = lf.x * uHeat;
      // Cooled: only the seams keep a dull red; pools have skinned over.
      float lCold = (1.0 - smoothstep(0.0, 0.12, lf.y)) * (1.0 - lf.w) * (1.0 - uHeat);
      vec3 crustHot = mix(vec3(0.004, 0.003, 0.003), vec3(0.016, 0.011, 0.009), lf.z * lf.z);
      vec3 crustCold = mix(vec3(0.014, 0.0135, 0.013), vec3(0.04, 0.038, 0.036), lf.z) * (1.0 - 0.5 * lf.w);
      diffuseColor.rgb = mix(crustCold, crustHot, uHeat) * (1.0 - smoothstep(0.25, 0.7, lHot));`)
    .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(0.92, 0.45, smoothstep(0.3, 0.8, lHot));`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        // Bumped crust: plates stand proud of the cracks.
        vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
        float hx = dFdx(lf.y) * 0.06, hy = dFdy(lf.y) * 0.06;
        vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
        float det = dot(dpx, r1);
        vec3 grad = sign(det) * (hx * r1 + hy * r2);
        normal = normalize(abs(det) * normal - grad);
      }`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance = lavaRamp(lHot) * uGlow + vec3(0.07, 0.004, 0.0) * lCold;`);
}

// One material per heat uniform; they all compile to the same program.
export function lavaMaterial(heat = 1) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0 });
  m.userData.heat = { value: heat };
  m.onBeforeCompile = onBeforeCompile;
  m.customProgramCacheKey = () => 'godseye-lava';
  return m;
}

// Rising embers over a strip: additive points animated entirely on the GPU.
// Local frame: x across the corridor, -z along it; spread is the strip's half depth.
export function emberGeometry(count, halfW, halfD) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 4);
  let s = 11;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < count; k++) {
    pos.set([(rnd() * 2 - 1) * halfW, 0, (rnd() * 2 - 1) * halfD], k * 3);
    seed.set([rnd(), 0.18 + rnd() * 0.3, rnd() * 6.283, 0.6 + rnd() * 0.8], k * 4); // phase, speed, sway, size
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.2, 0), Math.hypot(halfW, halfD, 1.5));
  return geo;
}

// Points for a strip's embers. Their size is set from the height of whatever
// they are drawn into (the screen, the composer's target or GOD's 288 px
// capture), so they keep their proportions in every picture.
const drawSize = new THREE.Vector2();
export function emberPoints(geo, mat) {
  const pts = new THREE.Points(geo, mat);
  pts.onBeforeRender = (renderer) => {
    const target = renderer.getRenderTarget();
    mat.uniforms.uPx.value = (target ? target.height : renderer.getDrawingBufferSize(drawSize).y) / 2;
  };
  return pts;
}

export function emberMaterial() {
  const m = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uPx: { value: 400 } }]),
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      uniform float uTime, uPx;
      attribute vec4 seed;
      varying float vLife;
      void main() {
        float off = fract(dot(modelMatrix[3].xz, vec2(0.131, 0.717)));
        float life = fract(uTime * seed.y + seed.x + off);
        vec3 p = position;
        p.y = 0.05 + life * life * 2.4 + life * 0.3;
        p.x += sin(uTime * 1.3 + seed.z) * 0.18 * life;
        p.z += cos(uTime * 0.9 + seed.z * 1.7) * 0.14 * life;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        float px = seed.w * 0.035 * uPx * projectionMatrix[1][1] / max(0.1, -mvPosition.z) * (1.0 - life * 0.6);
        gl_PointSize = clamp(px, 1.5, uPx * 0.025); // never a blob, even right up close
        vLife = life;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uGlow;
      varying float vLife;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d >= 0.5) discard;
        // A steep Gaussian: only the core pixel or two is hot enough to bloom,
        // so the sprite reads as a spark, never as its square.
        float a = exp(-d * d * 28.0);
        float fade = smoothstep(0.0, 0.08, vLife) * (1.0 - smoothstep(0.55, 1.0, vLife));
        vec3 c = mix(vec3(2.6, 1.15, 0.28), vec3(1.2, 0.14, 0.02), smoothstep(0.1, 0.8, vLife));
        gl_FragColor = vec4(c * uGlow * a * fade, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #ifdef USE_FOG
          // Additive: fog dims the spark rather than painting fog colour on top.
          #ifdef FOG_EXP2
            float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          #else
            float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
          #endif
          gl_FragColor.rgb *= 1.0 - fogFactor;
        #endif
      }`,
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  m.uniforms.uTime = uTime; // shared clock (merge() above copies, so set after)
  m.uniforms.uGlow = uGlow;
  return m;
}

// A low basalt lip with a rounded top, `len` long across the corridor (local
// x), its profile along local z: the channel's ends are lips, so the molten
// surface reads as sunk below them rather than painted on the floor.
export function lipGeometry(len, depth = 0.2, height = 0.085) {
  const s = new THREE.Shape();
  const d = depth / 2;
  s.moveTo(-d, 0);
  s.lineTo(d, 0);
  s.lineTo(d * 0.75, height * 0.75);
  s.quadraticCurveTo(d * 0.45, height, 0, height);
  s.quadraticCurveTo(-d * 0.45, height, -d * 0.75, height * 0.75);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false, curveSegments: 4 });
  // Shape x -> along the corridor (local -z), extrusion -> across (local x).
  geo.rotateY(Math.PI / 2);
  geo.translate(-len / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

// Scorched stone around the channel: alpha strongest at the lip, ragged as it fades.
export function scorchTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 128, 256);
  // v (canvas y) runs along the corridor; the channel covers the middle.
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.28, 'rgba(255,255,255,0.85)');
  grad.addColorStop(0.72, 'rgba(255,255,255,0.85)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 256);
  let s = 5;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.globalCompositeOperation = 'source-over';
  for (let k = 0; k < 90; k++) {
    const y = rnd() < 0.5 ? 20 + rnd() * 60 : 176 + rnd() * 60;
    const x = rnd() * 128;
    const r = 4 + rnd() * 14;
    const blot = g.createRadialGradient(x, y, 0, x, y, r);
    blot.addColorStop(0, `rgba(255,255,255,${0.25 + rnd() * 0.4})`);
    blot.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = blot;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

// Advance the shared lava clock (seconds). Frozen under reduced motion.
// The clock wraps every 30 min (one invisible-in-practice jump) so float time
// and the scrolled noise coordinates never grow large enough to lose precision.
const WRAP_S = 1800;
export function tickLava(now, still) {
  if (!still) uTime.value = ((now - t0) / 1000) % WRAP_S;
}

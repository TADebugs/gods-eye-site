// Animated glTF characters. Loading never rejects: a missing or broken file
// resolves undefined and the caller keeps its procedural mesh.
import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

// ?v= is a hash of the file's bytes (vite.config.js defines __MODEL_V__ at
// build): the 7-day cache never keeps an old model against new code.
/* global __MODEL_V__ */
const MODEL_V = typeof __MODEL_V__ === 'object' && __MODEL_V__ ? __MODEL_V__ : {};
const versioned = (name, url) => (MODEL_V[name] ? `${url}?v=${MODEL_V[name]}` : url);
const FILES = {
  fox: versioned('fox', '/assets/models/fox.glb'), // Khronos Fox: model CC0 (PixelMannen), rig/animation CC-BY 4.0 (tomkranis)
  angel: versioned('angel', '/assets/models/angel.glb'), // built in Blender for this site (tools/build_angel.py)
};

export async function loadModels(files = FILES) {
  let GLTFLoader;
  try {
    ({ GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js'));
  } catch { return {}; }
  const loader = new GLTFLoader();
  const out = {};
  await Promise.all(Object.entries(files).map(async ([name, url]) => {
    try {
      const gltf = await loader.loadAsync(url);
      out[name] = { scene: gltf.scene, animations: gltf.animations };
    } catch { out[name] = undefined; }
  }));
  return out;
}

// A fresh skeleton-safe copy with its own mixer. Geometry, textures and
// materials stay shared with the source (userData.shared marks them).
export function cloneModel(model) {
  const root = clone(model.scene);
  const mixer = new THREE.AnimationMixer(root);
  const actions = {};
  for (const clip of model.animations) actions[clip.name] = mixer.clipAction(clip);
  root.traverse((o) => { if (o.isMesh) { o.userData.shared = true; o.frustumCulled = false; } });
  return { root, mixer, actions };
}

// Scale a model to `height` metres and stand it on y = 0; returns a wrapper
// group (the source stays untouched). `faceBack` turns a +Z-facing model to -Z.
export function fitModel(root, height, { faceBack = true } = {}) {
  const box = new THREE.Box3().setFromObject(root);
  const s = height / Math.max(0.0001, box.max.y - box.min.y);
  const wrap = new THREE.Group();
  root.scale.multiplyScalar(s);
  root.position.set(0, -box.min.y * s, 0);
  if (faceBack) wrap.rotation.y = Math.PI;
  wrap.add(root);
  return wrap;
}

// White-fox tint: keep the texture's light and dark detail (luma) but drain
// the orange, so the fur reads as pale spirit-white with the markings intact.
export function whiten(model) {
  model.scene.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || m.userData.whitened) continue;
      m.userData.whitened = true;
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
          float fl = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = mix(vec3(fl), diffuseColor.rgb, 0.12) * vec3(1.55, 1.55, 1.6);`);
      };
      m.needsUpdate = true;
    }
  });
}

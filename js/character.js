import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export async function loadCharacter(url, renderer) {
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(url);

  const root = new THREE.Group();
  root.add(gltf.scene);

  const morphMeshes = [];
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      if (m.name === 'EyeTrans') {
        o.visible = false;
        continue;
      }
      if (m.map) {
        m.map.colorSpace = THREE.SRGBColorSpace;
        m.map.anisotropy = maxAniso;
      }
      if (m.name === 'Body' || m.name === 'faceroomSkin') {
        m.roughness = 0.45;
        m.metalness = 0.0;
        m.color.setRGB(1.05, 0.97, 0.90);
        if ('specularIntensity' in m) m.specularIntensity = 0.35;
      }
    }
    if (o.morphTargetDictionary) morphMeshes.push(o);
  });

  function setMorphs(values) {
    for (const mesh of morphMeshes) {
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      for (const key in values) {
        const i = dict[key];
        if (i !== undefined) inf[i] = values[key];
      }
    }
  }

  function setPose({ x, y, z, sx = 1.4, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0, order = 'XZY' }) {
    root.position.set(x, y, z);
    root.rotation.set(rx, ry, rz, order);
    root.scale.set(sx, sy, sz);
  }

  return { root, gltf, morphMeshes, setMorphs, setPose };
}

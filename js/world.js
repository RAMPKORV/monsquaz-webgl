import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  STAGE_W, STAGE_H, ACTION_VIS_W, VIS_H,
  cssX, cssZ, depthScale, projectX, projectZ,
  lerpKeys, clamp, mulberry32, tanHalfFov, D2R
} from './util.js';

const BMP_SX = 574.0 / 513.0;
const BMP_SY = 429.0 / 371.0;

const UP_STOPS = [
  '#bbffdd', '#aaffd5', '#99ffcc', '#88ffc4', '#77ffbb', '#66ffb3',
  '#55ffaa', '#33ff99', '#22ff91', '#11ff88', '#00ff80', '#00ee77',
  '#00dd6f', '#00cc66', '#00bb5e', '#00aa55', '#00994d', '#008844',
  '#00773c', '#006633', '#00552b', '#004422', '#00331a', '#001109'
];
const DOWN_STOPS = [
  '#ffeef6', '#ffddee', '#ffbbdd', '#ffaad4', '#ff99cc', '#ff88c3',
  '#ff77bb', '#ff66b2', '#ff55aa', '#ff44a1', '#ff3399', '#ff2290',
  '#ff1188', '#ff007f', '#ee0077', '#dd006e', '#cc0066', '#bb005d',
  '#99004c', '#99004c', '#77003b', '#660033', '#55002a', '#440022'
];

function gradientTexture(stops) {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = stops.length;
  const ctx = c.getContext('2d');
  for (let i = 0; i < stops.length; i++) {
    ctx.fillStyle = stops[i];
    ctx.fillRect(0, i, 4, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  return tex;
}

export function makeBackgrounds() {
  return { up: gradientTexture(UP_STOPS), down: gradientTexture(DOWN_STOPS) };
}

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.85)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const DOT_TEX = dotTexture();
const ARROW_THICK = 0.32;

// ---- real 3D arrows: cuboid shaft + pyramid head ----
// Local space: width 1, height 1, origin at the bottom centre.
function pyramidGeometry(baseY, apexY, halfW, halfD, reverse) {
  const P = [
    [-halfW, baseY, -halfD],
    [halfW, baseY, -halfD],
    [halfW, baseY, halfD],
    [-halfW, baseY, halfD],
    [0, apexY, 0]
  ];
  const tris = [
    [0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0],
    [0, 1, 2], [0, 2, 3]
  ];
  const pos = [];
  for (const t of tris) {
    const order = reverse ? [t[0], t[2], t[1]] : t;
    for (const i of order) pos.push(P[i][0], P[i][1], P[i][2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function arrow3DGeometry(headFrac, shaftFrac, dir) {
  const shaftH = 1 - headFrac;
  const box = new THREE.BoxGeometry(shaftFrac, shaftH, ARROW_THICK).toNonIndexed();
  box.deleteAttribute('uv');
  box.translate(0, dir === 'up' ? shaftH / 2 : headFrac + shaftH / 2, 0);

  const baseY = dir === 'up' ? shaftH : headFrac;
  const apexY = dir === 'up' ? 1 : 0;
  const head = pyramidGeometry(baseY, apexY, 0.5, ARROW_THICK / 2, dir === 'down');

  const merged = mergeGeometries([box, head], false);
  merged.translate(0, -0.5, 0);
  merged.computeVertexNormals();
  return merged;
}

const arrowGeoCache = new Map();
const OUTLINE_VIEWPORT = new THREE.Vector2();
let arrowStencilId = 0;

// Screen-space outline, independent of the camera distance and arrow yaw.
// Eight copies of the silhouette are shifted one pixel in eight directions in
// clip space; their union is a one-pixel dilation of the arrow. The body and
// face write a unique stencil id, so the copies' interiors are rejected by a
// NotEqual test. That keeps the rim outside the silhouette and avoids all
// depth bias/z-fighting problems on the sloped pyramid faces.
const OUTLINE_DIRS = (() => {
  const s = Math.SQRT1_2;
  return [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [s, s], [-s, s], [s, -s], [-s, -s]
  ];
})();

function outlineMaterial(colorHex, dx, dy) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uPixelRatio: { value: 1 },
      uOffset: { value: new THREE.Vector2(dx, dy) },
      // The extra half pixel is covered by the body's antialiased edge, so
      // the visible rim settles at one solid screen pixel.
      uWidth: { value: 1.5 }
    },
    vertexShader: `
      uniform vec2 uResolution;
      uniform float uPixelRatio;
      uniform vec2 uOffset;
      uniform float uWidth;
      void main() {
        vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        vec2 px = uOffset * uWidth * uPixelRatio;
        clip.xy += px * (2.0 / uResolution) * clip.w;
        gl_Position = clip;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      void main() { gl_FragColor = vec4(uColor, 1.0); }
    `,
    side: THREE.DoubleSide,
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessDepth,
    stencilWrite: true,
    stencilWriteMask: 0x00,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilFuncMask: 0xff,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,
    stencilZPass: THREE.KeepStencilOp
  });
}

function syncOutlineViewport(renderer, material) {
  renderer.getDrawingBufferSize(OUTLINE_VIEWPORT);
  material.uniforms.uResolution.value.copy(OUTLINE_VIEWPORT);
  material.uniforms.uPixelRatio.value = renderer.getPixelRatio();
}

// The original sprites have three layers: black/pink rim, a directional
// bevel, and a flat neon face. Rebuild that on the 3D cuboid+pyramid so the
// arrows keep their exact front look and still have real volume from the side.
function stencilWriter(mat) {
  mat.stencilWrite = true;
  mat.stencilWriteMask = 0xff;
  mat.stencilFunc = THREE.AlwaysStencilFunc;
  mat.stencilFail = THREE.KeepStencilOp;
  mat.stencilZFail = THREE.KeepStencilOp;
  mat.stencilZPass = THREE.ReplaceStencilOp;
  return mat;
}

function arrow3DMaterials(outlineHex, lightHex, darkHex, faceHex) {
  // The bright inset face is painted on the body itself instead of being a
  // second scaled/offset copy of the geometry. That old "face plate" stuck out
  // through the pyramid near the tip (a thin plane when seen from the side)
  // and covered the outline, leaving gaps at some angles.
  const bevel = stencilWriter(new THREE.ShaderMaterial({
    uniforms: {
      uLight: { value: new THREE.Color(lightHex) },
      uDark: { value: new THREE.Color(darkHex) },
      uFace: { value: new THREE.Color(faceHex) },
      uHeadFrac: { value: 0.4 },
      uShaftFrac: { value: 0.3 },
      uFlip: { value: 0.0 }
    },
    vertexShader: `
      varying vec3 vP;
      varying vec3 vN;
      void main() {
        vP = position;
        vN = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vP;
      varying vec3 vN;
      uniform vec3 uLight;
      uniform vec3 uDark;
      uniform vec3 uFace;
      uniform float uHeadFrac;
      uniform float uShaftFrac;
      uniform float uFlip;

      // Local arrow silhouette, y -0.5..0.5, pointing up after uFlip.
      float arrowMask(vec2 p) {
        float y = uFlip > 0.5 ? -p.y : p.y;
        float headBase = (1.0 - uHeadFrac) - 0.5;
        float halfW;
        if (y <= headBase) {
          halfW = uShaftFrac * 0.5;
        } else {
          halfW = 0.5 * (0.5 - y) / max(uHeadFrac, 1e-4);
        }
        return step(abs(p.x), halfW) * step(abs(y), 0.5);
      }

      void main() {
        float t = clamp(0.5 + vP.x * 0.9 + vP.y * 0.28, 0.0, 1.0);
        vec3 color = mix(uDark, uLight, t);

        // The extruded sides must read as thickness, not as a second flat
        // face: darken everything that does not point at the camera.
        float side = 1.0 - smoothstep(0.45, 0.9, vN.z);
        color = mix(color, uDark * 0.55, side);

        // Object-space normals: the front box face and the front pyramid
        // facet point at +z, the sides and back do not. The 0.85 inset
        // reproduces the old scaled plate, now coplanar with the body.
        if (vN.z > 0.5) {
          vec2 inset = vP.xy / 0.85;
          color = mix(color, uFace, arrowMask(inset));
        }
        gl_FragColor = vec4(color, 1.0);
      }
    `
  }));
  return {
    outlines: OUTLINE_DIRS.map(([dx, dy]) => outlineMaterial(outlineHex, dx, dy)),
    bevel
  };
}

function makeArrow3D(headFrac, shaftFrac, dir, mats) {
  const key = `${dir}:${headFrac.toFixed(4)}:${shaftFrac.toFixed(4)}`;
  let geo = arrowGeoCache.get(key);
  if (!geo) {
    geo = arrow3DGeometry(headFrac, shaftFrac, dir);
    arrowGeoCache.set(key, geo);
  }

  const stencilRef = (arrowStencilId++ % 255) + 1;
  const root = new THREE.Group();

  // full-volume cuboid + pyramid, gradient bevel and inset face on every side
  const body = new THREE.Mesh(geo, mats.bevel);
  body.renderOrder = 0;
  body.onBeforeRender = () => {
    mats.bevel.stencilRef = stencilRef;
    mats.bevel.uniforms.uHeadFrac.value = headFrac;
    mats.bevel.uniforms.uShaftFrac.value = shaftFrac;
    mats.bevel.uniforms.uFlip.value = dir === 'down' ? 1 : 0;
  };
  root.add(body);

  // eight shifted silhouettes; drawn after the body and stencil-masked
  for (const mat of mats.outlines) {
    const outline = new THREE.Mesh(geo, mat);
    outline.renderOrder = 2;
    outline.onBeforeRender = (renderer) => {
      mat.stencilRef = stencilRef;
      syncOutlineViewport(renderer, mat);
    };
    root.add(outline);
  }

  return root;
}

// The field is a real 3D ring around the scene, not a camera-plane billboard
// layout. The camera at (0, .6, 1.7) sits inside the ring, so arrows surround
// Monsquaz in every direction and orbit correctly with the mouse.
const FIELD_RX = 1.05;
const FIELD_RZ = 3.6;
const FIELD_Z0 = -1.5;
const DEFAULT_EYE = new THREE.Vector3(0, 0.60, 1.70);

function addFieldArrows(group, mats, defs, dir) {
  const n = defs.length;
  const phase = 0;

  defs.forEach(([bx, by, bw, bh, hh, sw], i) => {
    const theta = phase + (i * 2 * Math.PI / n);
    // slightly different radius per arrow: a thick 3D shell, not a flat hoop
    const rr = 0.86 + 0.26 * ((i * 0.6180339887) % 1);

    const x = FIELD_RX * rr * Math.sin(theta);
    const z = FIELD_Z0 + FIELD_RZ * rr * Math.cos(theta);
    // golden-sequence heights, so the same count spreads through the volume
    const y = -0.2 + ((i * 0.6180339887) % 1) * 1.1;

    const dist = Math.hypot(x - DEFAULT_EYE.x, y - DEFAULT_EYE.y, z - DEFAULT_EYE.z);
    const comp = clamp(0.7 + 0.65 * (dist / 1.7), 0.8, 3.2);

    const w = (bw * BMP_SX / STAGE_W) * ACTION_VIS_W * comp;
    const h = (bh * BMP_SY / STAGE_H) * VIS_H * comp;

    const mesh = makeArrow3D(hh / bh, sw / bw, dir, mats);
    mesh.scale.set(w, h, w);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ((i * 37 + (dir === 'up' ? 8 : 22)) % 46 - 23) * D2R;
    group.add(mesh);
  });
}

function addMover(group, mats, cfg, dir) {
  const headFrac = cfg.headFrac;
  const shaftFrac = cfg.shaftFrac;
  const mesh = makeArrow3D(headFrac, shaftFrac, dir, mats);
  group.add(mesh);
  return { ...cfg, mesh };
}

function placeMover(m, k) {
  const top = m.top0 + (m.top1 - m.top0) * k;
  const d = m.d0 + (m.d1 - m.d0) * k;
  const comp = depthScale(d);
  const w = (m.width / STAGE_W) * ACTION_VIS_W * comp;
  const h = (m.height / STAGE_H) * VIS_H * comp;
  m.mesh.scale.set(w, h, w);
  m.mesh.position.set(
    projectX(cssX(m.left + m.width / 2), d),
    projectZ(cssZ(top + m.height), d) + h / 2,
    -d
  );
}

function makeDust(group, { count, color, seed, riseMin, riseMax, size }) {
  const rnd = mulberry32(seed);
  const pos = new Float32Array(count * 3);
  const baseY = new Float32Array(count);
  const rise = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const x = (rnd() * 2 - 1) * 1.6;
    const y0 = -0.8 + rnd() * 2.2;
    const yDepth = -0.8 + rnd() * 3.4;
    baseY[i] = y0;
    rise[i] = riseMin + rnd() * (riseMax - riseMin);
    pos[i * 3 + 0] = x;
    pos[i * 3 + 1] = y0;
    pos[i * 3 + 2] = -yDepth;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color,
    size,
    map: DOT_TEX,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    toneMapped: false
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  group.add(points);
  return {
    points,
    update(local, dur) {
      const k = clamp(local / dur, 0, 1);
      const arr = geo.attributes.position.array;
      for (let i = 0; i < count; i++) arr[i * 3 + 1] = baseY[i] + rise[i] * k;
      geo.attributes.position.needsUpdate = true;
    }
  };
}

function makeBlade(w, h, lean) {
  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array([
    -w / 2, 0, 0,
    w / 2, 0, 0,
    w / 2 + lean, h, 0,
    -w / 2 + lean, h, 0
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  return geo;
}

// ---------------- scene 1: green ascent ----------------
function buildS1(scene, tex, bg) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  const upMats = arrow3DMaterials('#000000', '#49e9a0', '#13974e', '#1de376');
  const UP_BG = [
    [30, 20, 105, 105, 45, 35],
    [315, 20, 105, 120, 45, 35],
    [215, 105, 105, 120, 45, 35],
    [45, 195, 100, 120, 40, 35],
    [340, 155, 95, 130, 45, 35]
  ];
  addFieldArrows(group, upMats, UP_BG, 'up');

  const movers = [
    addMover(group, upMats, {
      left: 55, width: 125, height: 149, headFrac: 63 / 149, shaftFrac: 48 / 125,
      top0: 200, top1: 100, d0: 0.70, d1: 0.55
    }, 'up'),
    addMover(group, upMats, {
      left: 330, width: 125, height: 149, headFrac: 63 / 149, shaftFrac: 48 / 125,
      top0: 300, top1: 0, d0: 1.40, d1: 1.10
    }, 'up')
  ];

  group.add(new THREE.HemisphereLight(0x9fffd0, 0x03150c, 0.22));
  const key = new THREE.DirectionalLight(0xffd7b0, 2.6);
  key.position.set(1.2, 1.6, 1.5);
  group.add(key);
  const fill = new THREE.DirectionalLight(0x9fc8ff, 0.55);
  fill.position.set(-1.5, 1.0, 1.2);
  group.add(fill);
  const front = new THREE.DirectionalLight(0xffe2c4, 0.55);
  front.position.set(0, 0.7, 1.6);
  group.add(front);
  const rim = new THREE.DirectionalLight(0x22ff88, 1.3);
  rim.position.set(-1.0, 1.4, -1.4);
  group.add(rim);
  const rim2 = new THREE.DirectionalLight(0xff2a80, 0.7);
  rim2.position.set(1.2, 1.1, -1.2);
  group.add(rim2);
  group.add(new THREE.AmbientLight(0x16352a, 0.22));

  const dust = makeDust(group, {
    count: 34, color: 0xc9ffe0, seed: 7, riseMin: 0.35, riseMax: 0.9, size: 0.009
  });

  return {
    group, bg,
    update(local, dur) {
      const k = clamp(local / dur, 0, 1);
      for (const m of movers) placeMover(m, k);
      dust.update(local, dur);
    }
  };
}

// ---------------- scene 2: sunset dance ----------------
function buildS2(scene, tex) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  const sunsetMat = new THREE.MeshBasicMaterial({ map: tex.sunset, toneMapped: false });
  sunsetMat.color.setScalar(1.16);
  const sunset = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 3.65), sunsetMat);
  sunset.position.set(0, -0.127, -6.0);
  group.add(sunset);

  const devenGeo = new THREE.PlaneGeometry(1, 1);
  const devenMat = new THREE.MeshBasicMaterial({
    map: tex.deven,
    transparent: false,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    toneMapped: false
  });
  devenMat.color.setScalar(1.1);
  const dev1 = new THREE.Mesh(devenGeo, devenMat);
  const dev2 = new THREE.Mesh(devenGeo, devenMat);
  group.add(dev1, dev2);

  // grass silhouettes, matching the Blender layout
  const grassMat = new THREE.MeshBasicMaterial({
    color: 0x03170b, side: THREE.DoubleSide, toneMapped: false
  });
  const rnd = mulberry32(19);
  for (let i = 0; i < 26; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (0.9 + rnd() * 1.7) + (rnd() * 2 - 1) * 0.12;
    const depth = -0.9 + rnd() * 1.8;
    const z = -0.35 + rnd() * 0.23;
    const h = 0.22 + rnd() * 0.33;
    const w = 0.008 + rnd() * 0.012;
    const lean = (rnd() * 2 - 1) * 0.12;
    const m = new THREE.Mesh(makeBlade(w, h, lean), grassMat);
    m.position.set(x, z, -depth);
    group.add(m);
  }
  for (let i = 0; i < 14; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (0.9 + rnd() * 1.4);
    const depth = -1.35 + rnd() * 0.8;
    const z = -0.22 + rnd() * 0.17;
    const h = 0.35 + rnd() * 0.4;
    const w = 0.018 + rnd() * 0.027;
    const lean = (rnd() * 2 - 1) * 0.2;
    const m = new THREE.Mesh(makeBlade(w, h, lean), grassMat);
    m.position.set(x, z, -depth);
    group.add(m);
  }

  group.add(new THREE.HemisphereLight(0xffd0a0, 0x1a0a05, 0.38));
  const key = new THREE.DirectionalLight(0xffc58c, 2.5);
  key.position.set(1.4, 1.2, 1.0);
  group.add(key);
  const fill = new THREE.DirectionalLight(0x7fa0ff, 0.7);
  fill.position.set(-1.4, 0.8, 1.2);
  group.add(fill);
  const front = new THREE.DirectionalLight(0xffe0c0, 0.8);
  front.position.set(0, 0.6, 1.6);
  group.add(front);
  const sunRim = new THREE.DirectionalLight(0xff7a30, 2.2);
  sunRim.position.set(1.2, 1.0, -1.6);
  group.add(sunRim);
  group.add(new THREE.AmbientLight(0x3a1b10, 0.3));

  const dust = makeDust(group, {
    count: 30, color: 0xffd28a, seed: 23, riseMin: 0.15, riseMax: 0.5, size: 0.008
  });

  const D1 = [[0, 170], [10, 230], [19, 170], [29, 230], [40, 170]];
  const D2 = [[0, 230], [10, 170], [19, 230], [29, 170], [40, 230]];

  function placeDeven(mesh, left, top, d, yaw) {
    const s = depthScale(d);
    const cx = cssX(left + 104 / 2);
    const bottom = cssZ(top + 277);
    const wx = (104 / STAGE_W) * ACTION_VIS_W * s;
    const hz = (277 / STAGE_H) * VIS_H * s;
    mesh.scale.set(wx, hz, 1);
    mesh.position.set(projectX(cx, d), projectZ(bottom, d) + hz / 2, -d);
    mesh.rotation.y = yaw;
  }

  return {
    group,
    update(local, dur) {
      const cssf = (local / dur) * 40;
      placeDeven(dev1, 5, lerpKeys(D1, cssf), 0.50, -2.5 * D2R);
      placeDeven(dev2, 470, lerpKeys(D2, cssf), 0.52, 2.5 * D2R);
      dust.update(local, dur);
    }
  };
}

// ---------------- scene 3: pink descent ----------------
function buildS3(scene, tex, bg) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  const downMats = arrow3DMaterials('#ff9ccb', '#ff6ab5', '#b00057', '#ff007f');
  const DOWN_BG = [
    [35, 30, 100, 130, 70, 35],
    [90, 85, 75, 90, 60, 30],
    [155, 25, 75, 125, 60, 30],
    [195, 100, 95, 145, 75, 35],
    [375, 25, 80, 135, 70, 35],
    [330, 135, 100, 140, 75, 35],
    [95, 215, 85, 140, 70, 35],
    [235, 245, 90, 155, 70, 35],
    [375, 215, 80, 140, 70, 35]
  ];
  addFieldArrows(group, downMats, DOWN_BG, 'down');

  const movers = [
    addMover(group, downMats, {
      left: 330, width: 101, height: 121, headFrac: 54 / 121, shaftFrac: 38 / 101,
      top0: 0, top1: 300, d0: 0.55, d1: 0.85
    }, 'down'),
    addMover(group, downMats, {
      left: 55, width: 101, height: 121, headFrac: 54 / 121, shaftFrac: 38 / 101,
      top0: 100, top1: 200, d0: 1.00, d1: 1.30
    }, 'down')
  ];

  group.add(new THREE.HemisphereLight(0xffb0d0, 0x1a0510, 0.25));
  const key = new THREE.DirectionalLight(0xffc8d8, 2.4);
  key.position.set(1.2, 1.4, 1.2);
  group.add(key);
  const fill = new THREE.DirectionalLight(0x8f9dff, 0.6);
  fill.position.set(-1.3, 1.0, 1.1);
  group.add(fill);
  const front = new THREE.DirectionalLight(0xffd9e6, 0.5);
  front.position.set(0, 0.7, 1.6);
  group.add(front);
  const rim = new THREE.DirectionalLight(0xff2a80, 1.4);
  rim.position.set(-0.9, 1.4, -1.4);
  group.add(rim);
  const rim2 = new THREE.DirectionalLight(0x8b3dff, 0.8);
  rim2.position.set(1.2, 1.0, -1.2);
  group.add(rim2);
  group.add(new THREE.AmbientLight(0x35101e, 0.25));

  const dust = makeDust(group, {
    count: 28, color: 0xffd0e4, seed: 23, riseMin: 0.2, riseMax: 0.7, size: 0.008
  });

  return {
    group, bg,
    update(local, dur) {
      const k = clamp(local / dur, 0, 1);
      for (const m of movers) placeMover(m, k);
      dust.update(local, dur);
    }
  };
}

// ---------------- scene 4 / 4b: ring tunnel finale ----------------
function buildS4(scene) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  const yMat = new THREE.MeshBasicMaterial({ color: 0xffff00, toneMapped: false });
  yMat.color.multiplyScalar(1.2);
  const gMat = new THREE.MeshBasicMaterial({ color: 0x00ff80, toneMapped: false });
  gMat.color.multiplyScalar(1.0);
  const yDim = new THREE.MeshBasicMaterial({ color: 0xffff00, toneMapped: false });
  yDim.color.multiplyScalar(0.9);
  const gDim = new THREE.MeshBasicMaterial({ color: 0x00ff80, toneMapped: false });
  gDim.color.multiplyScalar(0.9);

  const frontGeo = new THREE.TorusGeometry(1, 0.013, 8, 96);
  const tunnelGeo = new THREE.TorusGeometry(1, 0.011, 8, 96);

  const frontYellow = new THREE.Mesh(frontGeo, yMat);
  const frontGreen = new THREE.Mesh(frontGeo, gMat);
  group.add(frontYellow, frontGreen);

  const tunnel = [];
  for (let i = 0; i < 6; i++) {
    const mesh = new THREE.Mesh(tunnelGeo, i % 2 === 0 ? yDim : gDim);
    group.add(mesh);
    tunnel.push({ mesh, i });
  }

  const redMat = new THREE.MeshBasicMaterial({ color: 0xff0000, toneMapped: false });
  const portalGeoH = new THREE.BoxGeometry(2, 0.035, 0.03);
  const portalGeoV = new THREE.BoxGeometry(0.035, 2, 0.03);
  const portals = [];
  for (let i = 0; i < 3; i++) {
    const parent = new THREE.Group();
    const bars = [
      { geo: portalGeoH, x: 0, y: 1 },
      { geo: portalGeoH, x: 0, y: -1 },
      { geo: portalGeoV, x: -1, y: 0 },
      { geo: portalGeoV, x: 1, y: 0 }
    ];
    for (const b of bars) {
      const m = new THREE.Mesh(b.geo, redMat);
      m.position.set(b.x, b.y, 0);
      parent.add(m);
    }
    group.add(parent);
    portals.push({ parent, py: [1.3, 2.8, 4.6][i] });
  }

  group.add(new THREE.HemisphereLight(0xbfd0ff, 0x0a0010, 0.24));
  const key = new THREE.DirectionalLight(0xffe3cc, 2.6);
  key.position.set(0.9, 1.3, 1.4);
  group.add(key);
  const fill = new THREE.DirectionalLight(0x8fa8ff, 0.55);
  fill.position.set(-1.3, 1.0, 1.0);
  group.add(fill);
  const front = new THREE.DirectionalLight(0xffd9c0, 0.9);
  front.position.set(0, 0.6, 1.6);
  group.add(front);
  const rim = new THREE.DirectionalLight(0x2aff88, 0.45);
  rim.position.set(-0.7, 1.2, -1.2);
  group.add(rim);
  group.add(new THREE.AmbientLight(0x1a2035, 0.26));

  const redLight = new THREE.PointLight(0xff1508, 0, 4.0, 1.6);
  redLight.position.set(0, 0.7, 1.25);
  group.add(redLight);

  const dust = makeDust(group, {
    count: 30, color: 0xbfe8ff, seed: 31, riseMin: 0.2, riseMax: 0.7, size: 0.007
  });

  const YELLOW_KEYS = [[0, 0], [7, 1], [14, 0], [21, 1], [28, 0], [35, 1], [39, 0]];
  const GREEN_KEYS = [[0, 0], [7, 0], [14, 1], [21, 0], [28, 1], [35, 0], [39, 1]];
  const RED_KEYS = [[0, 0], [6, 1], [12, 0], [18, 1], [24, 0], [30, 1], [34, 0], [39, 1]];

  const bgColor = new THREE.Color('#000080');
  const navy = new THREE.Color('#000080');
  const red = new THREE.Color('#ff0000');
  const tmp = new THREE.Vector3();
  const axis = new THREE.Vector3();

  function axisAt(py, pos, aim, out) {
    const t = (pos.z - (-py)) / (pos.z - aim.z);
    return out.copy(pos).lerp(aim, t);
  }

  return {
    group,
    bgColor,
    update(progress, cam) {
      const cssf = progress * 39;
      const redVal = lerpKeys(RED_KEYS, cssf);

      bgColor.copy(navy).lerp(red, redVal);
      redMat.color.setRGB(redVal * 1.25, 0.0, 0.0);
      redLight.intensity = redVal * 1.6;

      const tanv = tanHalfFov(cam.lens);
      const cx = cam.aim.x;
      const cy = cam.aim.y + 0.08;
      const centre = { x: cx, y: cy, z: -0.50 };
      const frontDist = cam.pos.z + 0.50;

      const rings = [
        { mesh: frontYellow, frac: lerpKeys(YELLOW_KEYS, cssf) },
        { mesh: frontGreen, frac: lerpKeys(GREEN_KEYS, cssf) }
      ];
      for (const r of rings) {
        const rad = r.frac * frontDist * tanv;
        if (rad < 1e-5) {
          r.mesh.visible = false;
        } else {
          r.mesh.visible = true;
          r.mesh.position.set(centre.x, centre.y, centre.z);
          r.mesh.scale.set(rad * 4 / 3, rad, 1);
        }
      }

      for (const { mesh, i } of tunnel) {
        const phase = ((cssf + i * 6.5) % 39) / 39;
        const py = 6.0 - phase * 5.1;
        axisAt(py, cam.pos, cam.aim, axis);
        const dist = py + cam.pos.z;
        const rad = (0.50 + 0.06 * (i % 3)) * dist * tanv;
        mesh.position.copy(axis);
        mesh.scale.set(rad * 4 / 3, rad, 1);
      }

      for (const { parent, py } of portals) {
        axisAt(py, cam.pos, cam.aim, axis);
        const half = 0.78 * (py + cam.pos.z) * tanv;
        parent.position.copy(axis);
        parent.scale.set(half, half, 1);
      }

      dust.update(progress * 1.95, 1.95);
    }
  };
}

export function buildStages(scene, textures, backgrounds) {
  return {
    s1: buildS1(scene, textures, backgrounds.up),
    s2: buildS2(scene, textures),
    s3: buildS3(scene, textures, backgrounds.down),
    s4: buildS4(scene),
    backgrounds
  };
}

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { CYCLE, AIM_Z, LENS } from './util.js';
import { loadCharacter } from './character.js';
import { buildStages, makeBackgrounds } from './world.js';
import { createTimeline } from './timeline.js';
import { createOrbit } from './orbit.js';

const canvas = document.getElementById('stage');
const loading = document.getElementById('loading');
const soundBtn = document.getElementById('sound');
const soundLabel = soundBtn.querySelector('.label');

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
  stencil: true,
  powerPreference: 'high-performance'
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setClearColor(0x000000, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(26.14, 16 / 9, 0.01, 100);
camera.position.set(0, 0.60, 1.70);
camera.lookAt(0, AIM_Z, 0);

// The composer's target needs a stencil buffer for the arrow rim mask.
const composerTarget = new THREE.WebGLRenderTarget(
  Math.max(1, canvas.clientWidth || window.innerWidth),
  Math.max(1, canvas.clientHeight || window.innerHeight),
  { type: THREE.HalfFloatType, stencilBuffer: true }
);
const composer = new EffectComposer(renderer, composerTarget);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.5, 0.95);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const audio = document.getElementById('audio');
const EMBED = (typeof window !== 'undefined' && window.__MONSQUAZ_EMBEDDED__) || null;
const asset = (key, fallback) => (EMBED && EMBED[key]) ? EMBED[key] : fallback;
if (EMBED && EMBED.audio) audio.src = EMBED.audio;

let manualTime = null;
let fallbackStart = performance.now();
let lastState = null;
let ready = false;
let timeline = null;

function resize() {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

function cycleTime() {
  if (manualTime !== null) return manualTime;
  if (!audio.paused && audio.readyState >= 2 && audio.duration > 0) {
    return audio.currentTime % CYCLE;
  }
  return ((performance.now() - fallbackStart) / 1000) % CYCLE;
}

function syncAudioClock() {
  // called once the element is actually playing; align it with the visual clock
  if (!audio.paused && audio.readyState >= 2) {
    audio.currentTime = ((performance.now() - fallbackStart) / 1000) % CYCLE;
  }
}

function startSilentAudio() {
  audio.muted = true;
  audio.currentTime = 0;
  const p = audio.play();
  if (p && p.then) p.then(syncAudioClock).catch(() => {});
}

function setSound(on) {
  if (on) {
    if (audio.paused) {
      audio.currentTime = ((performance.now() - fallbackStart) / 1000) % CYCLE;
      const p = audio.play();
      if (p && p.then) p.catch(() => {});
    }
    audio.muted = false;
  } else {
    audio.muted = true;
  }
  soundBtn.classList.toggle('on', on);
  soundBtn.setAttribute('aria-pressed', String(on));
  soundLabel.textContent = on ? 'SOUND ON' : 'SOUND OFF';
  soundBtn.setAttribute('aria-label', on ? 'Turn sound off' : 'Turn sound on');
}

soundBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setSound(audio.muted);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'm' || e.key === 'M') setSound(audio.muted);
  if (e.key === 'd' || e.key === 'D') {
    const debug = document.getElementById('debug');
    debug.hidden = !debug.hidden;
  }
});

async function boot() {
  try {
    const texLoader = new THREE.TextureLoader();
    const loadTex = async (url, srgb = true) => {
      const t = await texLoader.loadAsync(url);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      return t;
    };

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const [character, sunset, deven] = await Promise.all([
      loadCharacter(asset('glb', 'assets/monsquaz.glb'), renderer),
      loadTex(asset('sunset', 'assets/sunset_wide.png')),
      loadTex(asset('deven', 'assets/deven.png'))
    ]);
    sunset.anisotropy = maxAniso;
    deven.anisotropy = maxAniso;

    const textures = { sunset, deven };
    const backgrounds = makeBackgrounds();
    const stages = buildStages(scene, textures, backgrounds);
    scene.add(character.root);

    const orbit = createOrbit(canvas);
    timeline = createTimeline({ scene, camera, stages, character, orbit });
    lastState = timeline.update(0);

    window.__webgl = {
      THREE, scene, camera, renderer, composer, character, stages, timeline, orbit,
      setTime(t) { manualTime = t; },
      resume() { manualTime = null; },
      setSound,
      state() {
        return {
          t: cycleTime(),
          segment: lastState ? lastState.key : null,
          camera: camera.position.toArray(),
          fov: camera.fov,
          char: character.root.position.toArray()
        };
      }
    };

    resize();
    loading.classList.add('hidden');
    ready = true;
    window.__webgl.ready = true;

    // visuals are already at t=0; align the muted audio to them
    fallbackStart = performance.now();
    startSilentAudio();
    setSound(false);
  } catch (err) {
    console.error('BOOT_ERROR', err);
    loading.textContent = 'FAILED TO LOAD 3D SCENE';
  }
}

let lastNow = 0;
function frame(now) {
  requestAnimationFrame(frame);
  lastNow = now;
  if (!ready || !timeline) {
    composer.render();
    return;
  }
  const t = cycleTime();
  lastState = timeline.update(t);
  composer.render();
}

requestAnimationFrame(frame);
resize();
boot();

const debug = document.getElementById('debug');
setInterval(() => {
  if (debug.hidden || !lastState || !window.__webgl) return;
  const s = lastState;
  const c = s.cam;
  debug.textContent =
    'MONSQUAZ WEBGL\n' +
    `t ${cycleTime().toFixed(2)} / ${CYCLE.toFixed(2)}  seg ${s.key}\n` +
    `cam ${c.pos.x.toFixed(2)}, ${c.pos.y.toFixed(2)}, ${c.pos.z.toFixed(2)}  lens ${c.lens.toFixed(1)}\n` +
    `char ${window.__webgl.character.root.position.y.toFixed(3)}  fov ${camera.fov.toFixed(2)}\n` +
    `audio ${audio.paused ? 'paused' : 'playing'}${audio.muted ? ' (muted)' : ''}  ${audio.currentTime.toFixed(2)}s`;
}, 150);

import * as THREE from 'three';
import {
  AIM_Z, CAM_DIST, LENS, CHAR_H, D2R,
  CYCLE, segmentAt, clamp, lerp, smoothstep, lerpKeys,
  cssX, cssZ, fovForLens
} from './util.js';

const DANCE_LEFT = [[0, 150], [10, 100], [19, 150], [29, 200], [40, 150]];
const DANCE_TOP = [[0, 50], [10, 100], [19, 50], [29, 100], [40, 50]];

const S2_BG = new THREE.Color('#01040a');

export function createTimeline({ scene, camera, stages, character, orbit }) {
  const cam = {
    pos: new THREE.Vector3(),
    aim: new THREE.Vector3(0, AIM_Z, 0),
    lens: LENS
  };

  const morph = {
    Breath: 0, HeadTurn: 0, HeadNod: 0,
    ThighL: 0, ThighR: 0, KneeL: 0, KneeR: 0,
    LegTuck: 0, KneeTuck: 0
  };

  let lastBase = '';
  let lastFov = 0;

  function setLife(t, amp, offset) {
    morph.Breath = 0.45 + 0.35 * Math.sin(2.0 * Math.PI * t / 1.9 + offset);
    morph.HeadTurn = amp * (0.55 * Math.sin(2.0 * Math.PI * t / 3.1 + 0.7 + offset) + 0.10);
    morph.HeadNod = 0.6 * amp * Math.sin(2.0 * Math.PI * t / 4.0 + 0.3 + offset);
    morph.ThighL = morph.ThighR = 0;
    morph.KneeL = morph.KneeR = 0;
    morph.LegTuck = 0;
    morph.KneeTuck = 0;
  }

  function setBase(base) {
    if (base === lastBase) return;
    lastBase = base;
    stages.s1.group.visible = base === 's1';
    stages.s2.group.visible = base === 's2';
    stages.s3.group.visible = base === 's3';
    stages.s4.group.visible = base === 's4';
    if (base === 's1') scene.background = stages.s1.bg;
    else if (base === 's3') scene.background = stages.s3.bg;
    else if (base === 's2') scene.background = S2_BG;
    else scene.background = stages.s4.bgColor;
  }

  function cameraAt(seg, progress) {
    const p = clamp(progress, 0, 1);
    if (seg.base === 's1') {
      const a = (-1.2 + 2.4 * p) * D2R;
      const d = CAM_DIST;
      cam.pos.set(d * Math.sin(a), 0.60, d * Math.cos(a));
      cam.aim.set(0, AIM_Z, 0);
      cam.lens = LENS;
    } else if (seg.base === 's2') {
      const e = smoothstep(p);
      const a = (-2.2 + 4.4 * e) * D2R;
      const d = 1.70 - 0.04 * e;
      cam.pos.set(d * Math.sin(a), 0.60, d * Math.cos(a));
      cam.aim.set(0, AIM_Z, 0);
      cam.lens = LENS;
    } else if (seg.base === 's3') {
      const a = (-1.2 + 2.4 * p) * D2R;
      const d = CAM_DIST;
      cam.pos.set(d * Math.sin(a), 0.60, d * Math.cos(a));
      cam.aim.set(0, AIM_Z, 0);
      cam.lens = LENS;
    } else if (seg.variant === 'groin') {
      const e = smoothstep(p);
      cam.pos.set(0, 0.60, 1.70 - 0.75 * e);
      cam.aim.set(0, 0.44 - 0.13 * e, 0);
      cam.lens = 43.6 + 26.4 * e;
    } else {
      const e = smoothstep(p);
      cam.pos.set(0, 0.60, 1.70 - 0.55 * e);
      cam.aim.set(-0.04 * e, 0.44 + 0.16 * e, 0);
      cam.lens = 43.6 + 36.4 * e;
    }
  }

  function characterAt(seg, local, progress) {
    const p = clamp(progress, 0, 1);
    let x = 0, y = 0, z = 0;
    let rx = 0, ry = 0, rz = 0;
    let sy = 1;

    if (seg.base === 's1') {
      const cssf = p * 41;
      const top = 450.0 - 900.0 * (cssf / 41.0);
      x = cssX(251.5) + 0.0325 * 1.4;
      y = cssZ(top) - CHAR_H;
      setLife(local, 0.7, 0.6);
    } else if (seg.base === 's2') {
      const cssf = p * 40;
      const left = lerpKeys(DANCE_LEFT, cssf);
      const top = lerpKeys(DANCE_TOP, cssf);

      const starts = [0, 10, 19, 29, 40];
      let s = 0;
      for (let i = 0; i < 4; i++) {
        if (cssf >= starts[i] && cssf <= starts[i + 1]) { s = i; break; }
      }
      const f0 = starts[s], f1 = starts[s + 1];
      const ph = clamp((cssf - f0) / (f1 - f0), 0, 1);
      const hop = Math.sin(Math.PI * ph);

      const leftL = lerpKeys(DANCE_LEFT, Math.max(0, cssf - 1.5));
      const leftR = lerpKeys(DANCE_LEFT, Math.min(40, cssf + 1.5));
      const vel = leftR - leftL;
      const phase = Math.cos(2.0 * Math.PI * (cssf - 10.0) / 40.0);
      const lean = (clamp(vel / 8.0, -1, 1) * 2.0 + phase * 1.4) * D2R;
      const twist = (0.8 + phase * 0.8) * D2R;

      x = cssX(left + 101.5) + 0.0325 * 1.4;
      y = cssZ(top) - CHAR_H + 0.075 * hop;
      ry = lean;
      rz = -twist;
      sy = 1.0 - 0.018 * (1.0 - hop);

      setLife(local, 1.0, 0.2);
      morph.LegTuck = hop;
      morph.KneeTuck = hop;
    } else if (seg.base === 's3') {
      const cssf = p * 38;
      const top = -450.0 + 900.0 * (cssf / 38.0);
      const phase = Math.sin(2.0 * Math.PI * cssf / 38.0);
      x = cssX(251.5) + 0.0325 * 1.4;
      y = cssZ(top) - CHAR_H;
      rx = -2.5 * D2R * phase;
      ry = 1.2 * D2R * phase;
      rz = -1.0 * D2R;
      setLife(local, 0.7, 1.4);
    } else {
      const t = p;
      const head = 0.282 + (0.742 - 0.282) * t;
      x = -0.0196;
      y = head - CHAR_H;
      ry = 0.8 * D2R * Math.sin(t * Math.PI);
      rz = -0.6 * D2R;
      setLife(local, 0.85, 0.9);
    }

    character.setPose({ x, y, z, sx: 1.4, sy, sz: 1, rx, ry, rz, order: 'XZY' });
    character.setMorphs(morph);
  }

  function update(t) {
    const { seg, local, progress } = segmentAt(t);
    setBase(seg.base);
    cameraAt(seg, progress);
    if (orbit) orbit.apply(cam);

    camera.position.copy(cam.pos);
    camera.lookAt(cam.aim);
    const fov = fovForLens(cam.lens);
    if (Math.abs(fov - lastFov) > 1e-4) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
      lastFov = fov;
    }

    if (seg.base === 's1') stages.s1.update(local, seg.dur);
    else if (seg.base === 's2') stages.s2.update(local, seg.dur);
    else if (seg.base === 's3') stages.s3.update(local, seg.dur);
    else stages.s4.update(progress, cam, seg.variant);

    characterAt(seg, local, progress);
    return { key: seg.key, base: seg.base, local, progress, cam };
  }

  return { update, cam };
}

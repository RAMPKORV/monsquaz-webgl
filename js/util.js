// Shared math + the original Blender camera/sprite mapping.
// Blender world: X right, Y depth (+ away from camera), Z up.
// Three world:   X right, Y up,    Z toward camera.
// Conversion: three.x = blender.x, three.y = blender.z, three.z = -blender.y.

export const FPS = 60;
export const CYCLE = 15.8;

export const STAGE_W = 574.0;
export const STAGE_H = 429.0;
export const ACTION_W = 960.0;
export const ACTION_H = 720.0;

export const AIM_Z = 0.4395;      // Blender height of the aim point
export const CAM_DIST = 1.70;     // Blender camera distance
export const LENS = 43.6;         // mm
export const SENSOR_W = 36.0;
export const SENSOR_H = SENSOR_W * 720 / 1280; // 20.25
export const VIS_H = 2.0 * CAM_DIST * (SENSOR_H / (2.0 * LENS));
export const VIS_W = VIS_H * 16 / 9;
export const ACTION_VIS_W = VIS_H * ACTION_W / ACTION_H;

export const CHAR_H = 0.7424;
export const CHAR_CENTER_OFF = -0.0325;

export const D2R = Math.PI / 180;

export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;

export function smoothstep(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}

export function easeInOut(t) {
  return smoothstep(t);
}

export function lerpKeys(keys, x) {
  if (x <= keys[0][0]) return keys[0][1];
  if (x >= keys[keys.length - 1][0]) return keys[keys.length - 1][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [a, va] = keys[i];
    const [b, vb] = keys[i + 1];
    if (x >= a && x <= b) return va + (vb - va) * (x - a) / (b - a);
  }
  return keys[keys.length - 1][1];
}

export function cssX(x) {
  return (x / STAGE_W - 0.5) * ACTION_VIS_W;
}

export function cssZ(y) {
  return AIM_Z + (0.5 - y / STAGE_H) * VIS_H;
}

export function depthScale(d) {
  return (CAM_DIST + d) / CAM_DIST;
}

export function projectX(x0, d) {
  return x0 * depthScale(d);
}

export function projectZ(z0, d) {
  return AIM_Z + (z0 - AIM_Z) * depthScale(d);
}

export function fovForLens(lens) {
  return 2 * Math.atan(SENSOR_H / (2 * lens)) * 180 / Math.PI;
}

export function tanHalfFov(lens) {
  return SENSOR_H / (2 * lens);
}

// deterministic PRNG for the dust/grass fields
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Master timeline. Every duration is seconds of the 15.8 s two-loop cycle.
// s4b is 1.85 s followed by a 0.10 s green hold, exactly like the approved
// seamless video: the last 0.1 s is the first green frame, then the cycle wraps.
export const SEGMENTS = [
  { key: 's1',  start: 0.00,  end: 2.05,  dur: 2.05, base: 's1' },
  { key: 's2',  start: 2.05,  end: 4.05,  dur: 2.00, base: 's2' },
  { key: 's3',  start: 4.05,  end: 5.95,  dur: 1.90, base: 's3' },
  { key: 's4',  start: 5.95,  end: 7.90,  dur: 1.95, base: 's4', variant: 'face' },
  { key: 's1b', start: 7.90,  end: 9.95,  dur: 2.05, base: 's1' },
  { key: 's2b', start: 9.95,  end: 11.95, dur: 2.00, base: 's2' },
  { key: 's3b', start: 11.95, end: 13.85, dur: 1.90, base: 's3' },
  { key: 's4b', start: 13.85, end: 15.70, dur: 1.85, base: 's4', variant: 'groin' },
  { key: 'green', start: 15.70, end: 15.80, dur: 0.10, base: 's1' }
];

export function segmentAt(t) {
  t = ((t % CYCLE) + CYCLE) % CYCLE;
  for (const s of SEGMENTS) {
    if (t >= s.start && t < s.end) {
      return { seg: s, local: t - s.start, progress: (t - s.start) / s.dur };
    }
  }
  return { seg: SEGMENTS[0], local: 0, progress: 0 };
}

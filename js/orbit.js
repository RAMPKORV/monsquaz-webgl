import { clamp } from './util.js';

// Adds a user orbit/zoom offset on top of the cinematic camera path.
// The timeline calls apply(cam) every frame after computing its base camera.
export function createOrbit(canvas) {
  const target = { yaw: 0, pitch: 0, zoom: 1 };
  const current = { yaw: 0, pitch: 0, zoom: 1 };
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let interacted = false;
  const hint = document.getElementById('orbit-hint');

  function hideHint() {
    if (interacted || !hint) return;
    interacted = true;
    hint.classList.add('hidden');
  }

  function reset() {
    target.yaw = 0;
    target.pitch = 0;
    target.zoom = 1;
    hideHint();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.classList.add('dragging');
    if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
    hideHint();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    target.yaw -= dx * 0.005;
    target.pitch = clamp(target.pitch + dy * 0.004, -0.85, 0.85);
  });

  function endDrag() {
    dragging = false;
    canvas.classList.remove('dragging');
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => { if (!dragging) endDrag(); });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    target.zoom = clamp(target.zoom * Math.exp(e.deltaY * 0.0012), 0.5, 2.5);
    hideHint();
  }, { passive: false });

  canvas.addEventListener('dblclick', reset);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'r' || e.key === 'R') reset();
  });

  function apply(cam) {
    current.yaw += (target.yaw - current.yaw) * 0.18;
    current.pitch += (target.pitch - current.pitch) * 0.18;
    current.zoom += (target.zoom - current.zoom) * 0.18;

    const dx = cam.pos.x - cam.aim.x;
    const dy = cam.pos.y - cam.aim.y;
    const dz = cam.pos.z - cam.aim.z;
    const baseR = Math.hypot(dx, dy, dz) || 1;
    const baseYaw = Math.atan2(dx, dz);
    const basePitch = Math.asin(clamp(dy / baseR, -1, 1));

    const yaw = baseYaw + current.yaw;
    const pitch = clamp(basePitch + current.pitch, -1.15, 1.15);
    const r = clamp(baseR * current.zoom, 0.30, 9.0);

    cam.pos.set(
      cam.aim.x + r * Math.cos(pitch) * Math.sin(yaw),
      cam.aim.y + r * Math.sin(pitch),
      cam.aim.z + r * Math.cos(pitch) * Math.cos(yaw)
    );
  }

  return { apply, reset, target };
}

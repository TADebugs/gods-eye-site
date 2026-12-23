// Pure control helpers for /play (no DOM, no three.js, so node --test runs them).

// Physical keys (KeyboardEvent.code), so WASD sits in the same place on AZERTY,
// Dvorak and non-Latin layouts.
const CODES = {
  KeyW: 'f', ArrowUp: 'f',
  KeyS: 'b', ArrowDown: 'b',
  KeyA: 'l', ArrowLeft: 'l',
  KeyD: 'r', ArrowRight: 'r',
  KeyQ: 'tl', KeyE: 'tr',
  Space: 'jump',
  Enter: 'strike', NumpadEnter: 'strike', KeyF: 'strike',
  KeyM: 'map',
};
/** @returns {'f'|'b'|'l'|'r'|'tl'|'tr'|'jump'|'strike'|'map'|null} */
export function keyFromCode(code) {
  return Object.hasOwn(CODES, code) ? CODES[code] : null;
}

// One mouse event's movement, cut to ±max px: Chrome can report a huge
// movementX (the first event after locking, some Windows mice).
export function clampLook(dx, dy, max = 150) {
  const c = (v) => (Number.isFinite(v) ? Math.max(-max, Math.min(max, v)) : 0);
  return [c(dx), c(dy)];
}

// Ease one velocity axis toward its target, frame-rate independent:
// tauUp when speeding up, tauDown when slowing down (seconds).
export function smoothVel(vel, target, dt, tauUp = 0.06, tauDown = 0.08) {
  if (!(dt > 0)) return vel;
  const tau = Math.abs(target) >= Math.abs(vel) ? tauUp : tauDown;
  return vel + (target - vel) * (1 - Math.exp(-dt / tau));
}

// A thumb's offset from where it landed on the joystick, as a vector of
// length 0..1 (x right, y down). Inside the dead zone it is 0; past it the
// length is rescaled so it still runs smoothly from 0 to 1 at the rim.
export function joystickVector(dx, dy, radius, dead = 0.15) {
  const d = Math.hypot(dx, dy);
  const len = d / radius;
  if (!(len > dead)) return { x: 0, y: 0 };
  const m = Math.min(1, (len - dead) / (1 - dead));
  return { x: (dx / d) * m, y: (dy / d) * m };
}

// A point inside a circle (a prop, grown by the player's radius) goes to its
// rim, straight out from the centre; one outside is left alone. Walking into
// a barrel then glides round it instead of stopping.
export function slideOutOfCircle(x, z, cx, cz, r) {
  const dx = x - cx;
  const dz = z - cz;
  const d = Math.hypot(dx, dz);
  if (d >= r) return { x, z };
  if (d < 1e-9) return { x: cx + r, z: cz };
  return { x: cx + (dx / d) * r, z: cz + (dz / d) * r };
}

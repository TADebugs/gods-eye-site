// Vertical motion for the candidate: gravity, jump, coyote time, jump buffer.
// Pure (no three.js, no DOM) so it can be unit-tested in Node.

export const GRAVITY = 22;      // m/s^2
export const JUMP_SPEED = 7;    // m/s, peak ~1.1 m, airtime ~0.64 s
export const COYOTE_MS = 100;   // still allowed to jump this long after leaving the ground
export const BUFFER_MS = 100;   // a jump pressed this early before landing still fires

export function createMotion() {
  return { y: 0, vy: 0, grounded: true, lastGroundedAt: 0, jumpQueuedAt: -Infinity };
}

export function queueJump(m, now) {
  m.jumpQueuedAt = now;
}

// dt in seconds, now in ms. Returns what happened this step so the caller can
// play sounds and shake the camera.
export function stepMotion(m, dt, now, { frozen = false } = {}) {
  if (m.grounded) m.lastGroundedAt = now;
  let jumped = false;
  let landed = false;

  // A queued press fires if it is fresh and we are on (or just left) the ground.
  const tryJump = () => {
    if (frozen || jumped) return;
    if (now - m.jumpQueuedAt > BUFFER_MS) return;
    if (!m.grounded && now - m.lastGroundedAt > COYOTE_MS) return;
    m.vy = JUMP_SPEED;
    m.grounded = false;
    m.jumpQueuedAt = -Infinity; // consume, so it cannot double-fire
    m.lastGroundedAt = -Infinity; // coyote is for walking off ledges, not after jumping
    jumped = true;
  };

  tryJump();

  if (!m.grounded) {
    // Semi-implicit Euler: velocity first, then position.
    m.vy -= GRAVITY * dt;
    m.y += m.vy * dt;
    if (m.y <= 0) {
      m.y = 0; // never below the floor, even at dt = 0.05
      m.vy = 0;
      m.grounded = true;
      m.lastGroundedAt = now;
      landed = true;
      tryJump(); // buffered press fires the moment we touch down
    }
  }
  return { jumped, landed };
}

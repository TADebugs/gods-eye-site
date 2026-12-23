// Run: node --test tests/
// The fixed accent pool (lightpool.js), GOD's call timeout and the live-call
// breaker (god.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { assignAccents, ACCENT_SLOTS, assignTorches, torchKey } from '../src/play/lightpool.js';
import { askGod, nextLiveAllowed, BREAKER_START, liveOutcome, GOD_TIMEOUT_MS } from '../src/play/god.js';

const req = (id, x, z, priority = 1, extra = {}) => ({ id, x, y: 2, z, color: 0xffffff, intensity: 2, distance: 4, priority, ...extra });
const cam = { x: 0, y: 1.7, z: 0 };

test('assignAccents: always exactly `slots` entries', () => {
  assert.equal(ACCENT_SLOTS, 3);
  assert.equal(assignAccents([], 3, cam).length, 3);
  assert.deepEqual(assignAccents([], 3, cam), [null, null, null]);
  assert.equal(assignAccents([req('a', 1, 1)], 3, cam).length, 3);
  const many = Array.from({ length: 9 }, (_, k) => req(`r${k}`, k, k));
  assert.equal(assignAccents(many, 3, cam).length, 3);
  assert.equal(assignAccents(many, 1, cam).length, 1);
});

test('assignAccents: with more requests than slots, higher priority wins, then the nearer', () => {
  const far = req('far-red', 20, 0, 3);
  const near = [req('n1', 1, 0), req('n2', 2, 0), req('n3', 3, 0), req('n4', 4, 0)];
  const got = assignAccents([...near, far], 3, cam).map((r) => r?.id).sort();
  assert.deepEqual(got, ['far-red', 'n1', 'n2']);
  // Same priority: the three nearest to the camera.
  const same = assignAccents([req('d9', 9, 0), req('d1', 0, 1), req('d5', 5, 0), req('d2', 0, -2)], 3, cam).map((r) => r?.id).sort();
  assert.deepEqual(same, ['d1', 'd2', 'd5']);
});

test('assignAccents: a request with no light (intensity 0) never takes a slot', () => {
  const got = assignAccents([req('off', 0, 1, 9, { intensity: 0 }), req('on', 5, 0)], 3, cam);
  assert.deepEqual(got.map((r) => r?.id ?? null), ['on', null, null]);
});

test('assignAccents: stable — the same input gives the same slot indices', () => {
  const rs = [req('a', 3, 0), req('b', 1, 0), req('c', 2, 0), req('d', 9, 0)];
  const one = assignAccents(rs, 3, cam).map((r) => r?.id ?? null);
  const two = assignAccents(rs, 3, cam).map((r) => r?.id ?? null);
  assert.deepEqual(one, two);
});

test('assignAccents: a request keeps last frame\'s slot while it is still winning', () => {
  const a = req('a', 1, 0);
  const b = req('b', 2, 0);
  const c = req('c', 3, 0);
  const first = assignAccents([a, b, c], 3, cam);
  // The order of the requests and their distances shuffle; the winners don't change.
  a.x = 3; c.x = 1;
  const second = assignAccents([c, b, a], 3, cam, first);
  assert.deepEqual(second.map((r) => r.id), first.map((r) => r.id));
  // A new nearer request takes over the loser's slot only; the others stay put.
  const d = req('d', 0.5, 0);
  a.x = 8;
  const third = assignAccents([a, b, c, d], 3, cam, second);
  third.forEach((r, k) => { if (second[k].id !== 'a') assert.equal(r.id, second[k].id); });
  assert.equal(third[second.findIndex((r) => r.id === 'a')].id, 'd');
});

test('askGod: a call that never answers is abandoned after the timeout', async () => {
  let asked = null;
  let abort = null;
  const timeout = (ms) => {
    asked = ms;
    const c = new AbortController();
    abort = () => c.abort(new DOMException('The operation timed out.', 'TimeoutError'));
    return c.signal;
  };
  // A fetch that hangs until its signal aborts (as the browser's does).
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const pending = askGod({ views: {}, state: {}, history: [], live: true }, { fetchImpl, timeout });
  assert.equal(asked, GOD_TIMEOUT_MS);
  assert.equal(GOD_TIMEOUT_MS, 10000);
  abort(); // the fake timer fires
  const plan = await pending;
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, 'timeout');
  assert.equal(plan.source, 'stand-in'); // GOD still plans the look
});

test('askGod: a 503 and an offline fetch fall back to the stand-in with their reason', async () => {
  const r503 = await askGod({ views: {}, state: {}, history: [], live: true }, { fetchImpl: async () => ({ ok: false, status: 503 }) });
  assert.equal(r503.ok, false);
  assert.equal(r503.reason, 'model_unavailable');
  assert.equal(r503.source, 'stand-in');
  const off = await askGod({ views: {}, state: {}, history: [], live: true }, { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
  assert.equal(off.reason, 'offline');
  const live = await askGod({ views: {}, state: {}, history: [], live: true }, { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ intent: 'x', source: 'live' }) }) });
  assert.equal(live.ok, true);
  assert.equal(live.source, 'live');
  const skipped = await askGod({ views: {}, state: {}, history: [], live: false, reason: 'backoff' });
  assert.equal(skipped.ok, false);
  assert.equal(skipped.reason, 'backoff');
});

test('nextLiveAllowed: after a failure it skips 1, then 2, then 4 looks; a success resets it', () => {
  let s = BREAKER_START;
  assert.equal(s.allowed, true);
  const skips = [];
  for (let round = 0; round < 4; round++) {
    s = nextLiveAllowed(s, 'fail');
    let n = 0;
    while (!s.allowed) { s = nextLiveAllowed(s, 'skipped'); n++; }
    skips.push(n);
  }
  assert.deepEqual(skips, [1, 2, 4, 4]);
  s = nextLiveAllowed(s, 'ok');
  assert.deepEqual(s, BREAKER_START);
  assert.equal(nextLiveAllowed(s, 'fail').skip, 1);
  // An outcome that says nothing about the gateway (a pause, the run's look limit) changes nothing.
  const mid = nextLiveAllowed(BREAKER_START, 'fail');
  assert.deepEqual(nextLiveAllowed(mid, 'ignored'), mid);
});

test('liveOutcome: 503, 5xx, timeout, offline and 429 feed the breaker; the look limit does not', () => {
  for (const r of ['model_unavailable', 'timeout', 'offline', 'http_502', 'http_504', 'rate_limited']) assert.equal(liveOutcome({ ok: false, reason: r }), 'fail', r);
  assert.equal(liveOutcome({ ok: true, reason: null }), 'ok');
  assert.equal(liveOutcome({ ok: false, reason: 'look_limit' }), 'ignored');
  assert.equal(liveOutcome({ ok: false, reason: 'http_400' }), 'ignored');
  assert.equal(liveOutcome({ ok: false, reason: 'backoff' }), 'skipped');
});

// ---- the torch pool ----
const spot = (block, x, z, extra = {}) => ({ block, x, z, ...extra });
const keys = (out) => out.map((t) => (t ? torchKey(t) : null));

test('assignTorches: exactly `count` entries, nearest first, null when short', () => {
  const p = { x: 0, z: 0, yaw: 0 };
  const out = assignTorches([spot('B1', 0, -9), spot('B1', 0, -3), spot('B1', 0, -6)], 2, p);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((t) => t.z), [-3, -6]);
  assert.deepEqual(assignTorches([spot('B1', 0, -3)], 3, p).map((t) => t && t.z), [-3, null, null]);
});

test('assignTorches: a rebuilt block (new spot objects, same torches) keeps every light on its torch', () => {
  const p = { x: 0, z: 0, yaw: 0 };
  const first = [spot('B1', -3.7, -2.3), spot('B1', 3.7, 2.3), spot('B2', 0, -9), spot('B1', -3.9, -3.9, { minor: true, y: 1.4 })];
  const a = assignTorches(first, 4, p);
  const rebuilt = first.map((t) => ({ ...t })).reverse(); // refreshBlock pushes fresh objects, in any order
  const b = assignTorches(rebuilt, 4, p, keys(a));
  assert.deepEqual(keys(b), keys(a));
  assert.ok(b.every((t) => rebuilt.includes(t))); // the new objects (their colour and strength) are used
});

test('assignTorches: turning around never swaps two near-equal torches', () => {
  const ahead = spot('B1', 0, -5);
  const behind = spot('B1', 0, 5.4);
  let held = keys(assignTorches([ahead, behind], 1, { x: 0, z: 0, yaw: 0 })); // facing -z
  assert.deepEqual(held, [torchKey(ahead)]);
  for (const yaw of [Math.PI, 0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
    held = keys(assignTorches([ahead, behind], 1, { x: 0, z: 0, yaw }, held));
    assert.deepEqual(held, [torchKey(ahead)], `yaw ${yaw}`);
  }
  // A much nearer torch still wins.
  const near = spot('B1', 0, 2);
  assert.deepEqual(keys(assignTorches([ahead, behind, near], 1, { x: 0, z: 0, yaw: 0 }, held)), [torchKey(near)]);
});

test('assignTorches: a brazier counts as further than a torch, and only within 12 m', () => {
  const p = { x: 0, z: 0, yaw: 0 };
  const torch = spot('B1', 0, -6);
  const brazier = spot('B1', 0, -5, { minor: true, y: 0.5 });
  assert.deepEqual(keys(assignTorches([brazier, torch], 1, p)), [torchKey(torch)]);
  assert.deepEqual(keys(assignTorches([spot('B1', 0, -13, { minor: true })], 1, p)), [null]);
  // In view beats behind: a brazier just ahead outranks a torch a little nearer at the player's back.
  const close = spot('B1', 0, -3.5, { minor: true, y: 0.5 });
  assert.deepEqual(keys(assignTorches([spot('B1', 0, 4.4), close], 1, p)), [torchKey(close)]);
});

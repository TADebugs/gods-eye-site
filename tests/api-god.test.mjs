// api/god.ts input caps: everything a request carries is pasted into the
// prompt, so its size is bounded before it costs anything. Node runs the
// TypeScript directly (type stripping); the model is never called here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanHistory, MAX_BODY_BYTES, MAX_IMAGE_CHARS, MAX_STATE_CHARS, parseRequest, readBody } from '../api/god.ts';

const jpeg = (kb) => `data:image/jpeg;base64,${'A'.repeat(Math.ceil((kb * 1024 * 4) / 3))}`;
const state = { level: 12, hp: 64, open_exits: Array.from({ length: 30 }, (_, k) => ({ id: `B${k}.N`, distance_m: k * 3, max_corridor: 5, max_room: 5 })) };
const history = [1, 2, 3].map((k) => ({ intent: `Keep it here ${k}.`, built: ['road A from B1.N: corridor 4 + room 4×4 (lava)', 'road B from B1.E'], outcome: 'player took 12 damage and destroyed 1 of your enemies; hp now 64' }));
const normal = () => ({ views: { player: jpeg(60), god: jpeg(60) }, state, history });
const post = (body, headers = {}) => new Request('http://x/api/god', { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } });

test('a normal look (two 60 KB JPEGs, a big state, 3 looks of history) fits with room to spare', async () => {
  const text = JSON.stringify(normal());
  assert.ok(text.length < MAX_BODY_BYTES * 0.5, `${text.length} of ${MAX_BODY_BYTES}`);
  const body = await readBody(post(text));
  assert.equal(body.ok, true);
  const parsed = parseRequest(body.value);
  assert.equal(parsed.success, true);
  assert.deepEqual(parsed.data.history, history);
});

test('a body over the cap is refused by its content-length before it is read', async () => {
  let read = false;
  const req = post('{}', { 'content-length': String(MAX_BODY_BYTES + 1) });
  const orig = req.text.bind(req);
  req.text = () => { read = true; return orig(); };
  assert.deepEqual(await readBody(req), { ok: false, status: 413 });
  assert.equal(read, false);
});

test('a body over the cap with no content-length is refused once read', async () => {
  const big = JSON.stringify({ ...normal(), pad: 'x'.repeat(MAX_BODY_BYTES) });
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } });
  const req = new Request('http://x/api/god', { method: 'POST', body: stream, duplex: 'half' });
  assert.equal(req.headers.get('content-length'), null);
  assert.deepEqual(await readBody(req), { ok: false, status: 413 });
});

test('bad JSON is a 400', async () => {
  assert.deepEqual(await readBody(post('{nope')), { ok: false, status: 400 });
});

test('an oversized state is refused', () => {
  const body = { ...normal(), state: { blob: 'x'.repeat(MAX_STATE_CHARS) } };
  assert.equal(parseRequest(body).success, false);
});

test('images: each capped, exactly two', () => {
  assert.equal(parseRequest({ ...normal(), views: { player: jpeg(60), god: `data:image/jpeg;base64,${'A'.repeat(MAX_IMAGE_CHARS)}` } }).success, false);
  assert.equal(parseRequest({ ...normal(), views: { ...normal().views, third: jpeg(10) } }).success, false);
  assert.equal(parseRequest({ ...normal(), views: { player: jpeg(10) } }).success, false);
  assert.equal(parseRequest({ ...normal(), views: { player: 'data:image/png;base64,AAAA', god: jpeg(10) } }).success, false);
});

test('history: the last 3 looks, every field capped, anything else dropped', () => {
  const long = Array.from({ length: 9 }, (_, k) => ({ intent: `${k}`.repeat(1000), built: Array.from({ length: 40 }, () => 'b'.repeat(500)), outcome: 'o'.repeat(900), extra: 'x'.repeat(5000) }));
  const h = cleanHistory(long);
  assert.equal(h.length, 3);
  assert.equal(h[0].intent[0], '6');
  for (const x of h) {
    assert.deepEqual(Object.keys(x), ['intent', 'built', 'outcome']);
    assert.ok(x.intent.length <= 240 && x.outcome.length <= 240);
    assert.ok(x.built.length <= 12 && x.built.every((b) => b.length <= 160));
  }
  assert.ok(JSON.stringify(h).length < 8000);
  assert.deepEqual(cleanHistory([null, 'x', { intent: 5 }]), [
    { intent: '', built: [], outcome: '' }, { intent: '', built: [], outcome: '' }, { intent: '', built: [], outcome: '' },
  ]);
  assert.equal(parseRequest({ ...normal(), history: Array.from({ length: 21 }, () => ({})) }).success, false);
});

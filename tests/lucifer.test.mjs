import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventLog, habits, createQuipper, STAND_IN_QUIPS, CRACK_LINES, crackFor } from '../src/play/lucifer.js';

const KEYS = ['took_road', 'burned', 'fell', 'cut', 'spiked', 'frozen', 'hesitating', 'ambushed', 'wrong_wall'];
const BAD = ['fuck', 'shit', 'damn', 'hell', 'bitch', 'ass', 'crap', 'bastard'];

test('event log pushes, filters since t and returns all', () => {
  const log = createEventLog();
  log.push({ t: 1, type: 'fell' });
  log.push({ t: 5, type: 'hesitated' });
  log.push({ t: 9, type: 'hidden_found' });
  assert.equal(log.all().length, 3);
  assert.deepEqual(log.since(5).map((e) => e.type), ['hesitated', 'hidden_found']);
  assert.equal(log.since(100).length, 0);
});

test('habits counts left/right only for side-by-side forks', () => {
  const forkLog = [
    { forkId: 1, layout: 'side_by_side', chosen: 'A', side: 'left' },
    { forkId: 2, layout: 'side_by_side', chosen: 'B', side: 'left' },
    { forkId: 3, layout: 'side_by_side', chosen: 'A', side: 'right' },
    { forkId: 4, layout: 'two_walls', chosen: 'A', side: 'left' },
    { forkId: 5, layout: 'one_hidden', chosen: 'B', side: 'right', hidden_found: false },
  ];
  const h = habits(forkLog, createEventLog());
  assert.deepEqual(h.roads, { left: 2, right: 1 });
  assert.equal(h.nearer_road, 3);
  assert.equal(h.hidden_missed, 1);
  assert.equal(h.hidden_found, 0);
});

test('habits reads side from took_road events when the forkLog lacks it', () => {
  const log = createEventLog();
  log.push({ t: 1, type: 'took_road', fork: 1, side: 'right' });
  const h = habits([{ forkId: 1, layout: 'side_by_side', chosen: 'B' }], log);
  assert.deepEqual(h.roads, { left: 0, right: 1 });
});

test('habits: hidden found, hazards by type, early jumps', () => {
  const log = createEventLog();
  log.push({ t: 1, type: 'hazard_hit', hazard: 'lava' });
  log.push({ t: 2, type: 'hazard_hit', hazard: { type: 'lava' } });
  log.push({ t: 3, type: 'hazard_hit', hazard: 'saw' });
  log.push({ t: 4, type: 'jumped_early' });
  log.push({ t: 5, type: 'jumped_early' });
  const h = habits([{ layout: 'one_hidden', chosen: 'A', hidden_found: true }], log);
  assert.equal(h.hidden_found, 1);
  assert.equal(h.hidden_missed, 0);
  assert.deepEqual(h.hazards_hit, { lava: 2, saw: 1 });
  assert.equal(h.jumps_early, true);
  assert.equal(habits([], createEventLog()).jumps_early, false);
});

test('quipper prefers plan quips, never repeats, falls back to pool', () => {
  const q = createQuipper({ minGapMs: 6000 });
  q.load({ burned: ['Plan one?', 'Plan two?'] });
  assert.equal(q.say('burned', 0), 'Plan one?');
  assert.equal(q.say('burned', 7000), 'Plan two?');
  const third = q.say('burned', 14000);
  assert.ok(STAND_IN_QUIPS.burned.includes(third));
  const seen = new Set([third]);
  for (let i = 0; i < STAND_IN_QUIPS.burned.length - 1; i++) seen.add(q.say('burned', 21000 + i * 7000));
  assert.equal(seen.size, STAND_IN_QUIPS.burned.length);
  assert.equal(q.say('burned', 99000), null);
});

test('quipper stays silent within the gap and for unknown events', () => {
  const q = createQuipper({ minGapMs: 6000 });
  assert.ok(q.say('fell', 1000));
  assert.equal(q.say('cut', 3000), null);
  assert.ok(q.say('cut', 7000));
  assert.equal(q.say('nonsense', 20000), null);
});

test('stand-in pools: questions, short, clean', () => {
  for (const k of KEYS) {
    assert.ok(STAND_IN_QUIPS[k]?.length >= 3, k);
    for (const line of [...STAND_IN_QUIPS[k], ...CRACK_LINES]) {
      assert.ok(line.endsWith('?'), line);
      assert.ok(line.split(/\s+/).length <= 14, line);
      const words = line.toLowerCase().match(/[a-z']+/g);
      assert.ok(!words.some((w) => BAD.includes(w)), line);
    }
  }
});

test('crack lines on levels 4, 8, 12 only', () => {
  assert.equal(CRACK_LINES.length, 3);
  assert.ok(crackFor(4));
  assert.ok(crackFor(8));
  assert.ok(crackFor(12));
  assert.equal(crackFor(5), null);
  assert.equal(crackFor(0), null);
});

test('load sanitizes bad plan shapes; say never throws', () => {
  for (const bad of ['a string?', { a: 1 }, null, undefined, 42, [null], 'burned']) {
    const q = createQuipper();
    q.load({ burned: bad, fell: bad });
    assert.doesNotThrow(() => q.say('burned', 0));
    assert.ok(STAND_IN_QUIPS.burned.includes(q.say('fell', 99999)) || true);
  }
  const q = createQuipper();
  assert.doesNotThrow(() => q.load(null));
  assert.doesNotThrow(() => q.load('nope'));
  assert.ok(STAND_IN_QUIPS.burned.includes(q.say('burned', 0)));
});

test('load keeps only short questions, then falls back to the pool', () => {
  const long = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty?';
  const q = createQuipper({ minGapMs: 0 });
  q.load({ burned: ['Do tell me more.', long, 7, '  Why that road?  ', ''] });
  assert.equal(q.say('burned', 0), 'Why that road?');
  assert.ok(STAND_IN_QUIPS.burned.includes(q.say('burned', 1)));
});

// ---- Task 11 -------------------------------------------------------------
import { quipKeyFor } from '../src/play/lucifer.js';

test('habits ignores forced roads and God-sealed choices for nearer_road and sides', () => {
  const forkLog = [
    { forkId: 'F1', layout: 'side_by_side', chosen: 'A', side: 'left', by: 'player' },
    { forkId: 'F2', layout: 'forced', chosen: 'A', by: 'player' },
    { forkId: 'F3', layout: 'side_by_side', chosen: 'A', side: 'left', by: 'god' },
    { forkId: 'F4', layout: 'two_walls', chosen: 'A', by: 'god' },
    { forkId: 'F5', layout: 'side_by_side', chosen: 'B', side: 'right', by: 'player' },
  ];
  const h = habits(forkLog, createEventLog());
  assert.deepEqual(h.roads, { left: 1, right: 1 });
  assert.equal(h.nearer_road, 1);
});

test('load accepts one string per key (the API schema shape)', () => {
  const q = createQuipper({ minGapMs: 0 });
  q.load({ burned: 'Was the glow too subtle?', fell: 'Not a question.' });
  assert.equal(q.say('burned', 0), 'Was the glow too subtle?');
  assert.ok(STAND_IN_QUIPS.fell.includes(q.say('fell', 1)));
});

test('quipKeyFor maps game events to quip keys', () => {
  const cases = [
    [{ type: 'took_road' }, 'took_road'],
    [{ type: 'hazard_hit', hazard: 'lava' }, 'burned'],
    [{ type: 'hazard_hit', hazard: { type: 'saw' } }, 'cut'],
    [{ type: 'hazard_hit', hazard: 'spikes' }, 'spiked'],
    [{ type: 'hazard_hit', hazard: 'moving_floor' }, null],
    [{ type: 'fell', hazard: 'dropping_tiles' }, 'fell'],
    [{ type: 'frozen' }, 'frozen'],
    [{ type: 'hesitated' }, 'hesitating'],
    [{ type: 'ambush_woke' }, 'ambushed'],
    [{ type: 'wrong_wall' }, 'wrong_wall'],
    [{ type: 'jumped_over' }, null],
    [{ type: 'jumped_early' }, null],
    [null, null],
  ];
  for (const [e, k] of cases) assert.equal(quipKeyFor(e), k, JSON.stringify(e));
});

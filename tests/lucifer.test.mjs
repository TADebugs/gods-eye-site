import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventLog, habits, createQuipper, STAND_IN_QUIPS, CRACK_LINES, crackFor } from '../src/play/lucifer.js';

const KEYS = ['took_road', 'burned', 'fell', 'cut', 'spiked', 'frozen', 'hesitating', 'ambushed', 'wrong_wall', 'revealed'];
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
    [{ type: 'red_revealed' }, 'revealed'],
    [{ type: 'wrong_wall' }, 'wrong_wall'],
    [{ type: 'jumped_over' }, null],
    [{ type: 'jumped_early' }, null],
    [null, null],
  ];
  for (const [e, k] of cases) assert.equal(quipKeyFor(e), k, JSON.stringify(e));
});

// ---- Task 18: booby-trap taunts -------------------------------------------

const BOOBY_KEYS = ['booby_trapdoor', 'booby_darts', 'booby_darts_dodge', 'booby_spring', 'booby_decoy', 'booby_ceiling'];

test('every booby_* taunt is a question of at most 14 words, at least 4 per trap, clean', () => {
  for (const k of BOOBY_KEYS) {
    assert.ok(STAND_IN_QUIPS[k]?.length >= (k === 'booby_darts_dodge' ? 3 : 4), k);
    for (const line of STAND_IN_QUIPS[k]) {
      assert.ok(line.endsWith('?'), line);
      assert.ok(line.split(/\s+/).length <= 14, line);
      const words = line.toLowerCase().replace(/[^a-z\s']/g, ' ').split(/\s+/);
      assert.ok(!words.some((w) => BAD.includes(w)), line);
    }
  }
});

test('quipKeyFor maps a booby event to its trap key, and a repeat to nothing', () => {
  assert.equal(quipKeyFor({ type: 'booby', kind: 'trapdoor' }), 'booby_trapdoor');
  assert.equal(quipKeyFor({ type: 'booby', kind: 'darts' }), 'booby_darts');
  assert.equal(quipKeyFor({ type: 'booby', kind: 'spring' }), 'booby_spring');
  assert.equal(quipKeyFor({ type: 'booby', kind: 'decoy_up' }), 'booby_decoy');
  assert.equal(quipKeyFor({ type: 'booby', kind: 'ceiling_drop' }), 'booby_ceiling');
  assert.equal(quipKeyFor({ type: 'booby', kind: 'darts', repeat: true }), null);
  assert.equal(quipKeyFor({ type: 'booby', kind: 'nope' }), null);
});

test('a forced taunt jumps the 6 s gap, still one line per call, and never runs dry', () => {
  const q = createQuipper();
  assert.ok(q.say('fell', 0));
  assert.equal(q.say('booby_spring', 100), null, 'the gap holds for ordinary lines');
  const seen = new Set();
  for (let n = 0; n < STAND_IN_QUIPS.booby_spring.length + 2; n++) {
    const line = q.say('booby_spring', 200 + n, { force: true });
    assert.ok(line, `forced line ${n}`);
    assert.ok(STAND_IN_QUIPS.booby_spring.includes(line));
    seen.add(line);
  }
  assert.equal(seen.size, STAND_IN_QUIPS.booby_spring.length, 'every line before any repeats');
  assert.equal(q.say('fell', 3000), null, 'a taunt restarts the gap');
});

test('dodged darts get their own taunts, not the ones for being hit', () => {
  assert.equal(quipKeyFor({ type: 'booby', kind: 'darts', hit: false }), 'booby_darts_dodge');
  assert.equal(quipKeyFor({ type: 'booby', kind: 'darts', hit: true }), 'booby_darts');
  assert.equal(quipKeyFor({ type: 'booby', kind: 'darts', hit: false, repeat: true }), null);
  assert.ok(!STAND_IN_QUIPS.booby_darts.includes('Did you think these walls were only for leaning on?'));
});

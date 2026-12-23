// Lucifer: the event log, the player's habits and the lines he speaks between
// God's looks. Pure data; no three.js, no DOM. He only ever asks questions,
// and only about the player's choices.

export function createEventLog() {
  const list = [];
  return {
    push(e) { list.push(e); },
    since(t) { return list.filter((e) => e.t >= t); },
    all() { return list.slice(); },
  };
}

const hazardName = (h) => (typeof h === 'string' ? h : h?.type ?? 'unknown');

// forkLog entries (main.js): { forkId, layout, chosen: 'A'|'B' (A = nearer road),
// by: 'player'|'god', hidden_found, side?: 'left'|'right', ... }. `side` is read
// from the entry, or from a took_road event carrying { fork, side }. Only the
// player's own choices between two roads count as road habits: a forced road
// or a road GOD kept after sealing the other says nothing about the player.
export function habits(forkLog = [], eventLog = createEventLog()) {
  const events = eventLog.all();
  const sideOf = (f) => f.side ?? events.find((e) => e.type === 'took_road' && e.fork === f.forkId)?.side;
  const out = { roads: { left: 0, right: 0 }, nearer_road: 0, hidden_found: 0, hidden_missed: 0, jumps_early: false, hazards_hit: {} };
  for (const f of forkLog) {
    const chose = f.layout !== 'forced' && f.by !== 'god';
    if (chose && f.chosen === 'A') out.nearer_road++;
    if (chose && f.layout === 'side_by_side') {
      const s = sideOf(f);
      if (s === 'left' || s === 'right') out.roads[s]++;
    }
    if (f.layout === 'one_hidden') f.hidden_found ? out.hidden_found++ : out.hidden_missed++;
  }
  for (const e of events) {
    if (e.type === 'hazard_hit') {
      const n = hazardName(e.hazard);
      out.hazards_hit[n] = (out.hazards_hit[n] ?? 0) + 1;
    }
  }
  out.jumps_early = events.filter((e) => e.type === 'jumped_early').length >= 2;
  return out;
}

export const STAND_IN_QUIPS = {
  took_road: [
    'You chose that road. Did anything about it suggest a reason?',
    'The nearer road again, or was that a coin?',
    'Was the other road really so much worse?',
    'Does choosing quickly count as choosing well?',
  ],
  burned: [
    'Did the glow on the floor mean nothing to you?',
    'Lava is bright. Was that not enough of a hint?',
    'Do you ever look down before you step?',
    'Was jumping an option you forgot you had?',
  ],
  fell: [
    'Was the floor not trustworthy, or were you not looking?',
    'Did you check which tiles were whole?',
    'Is falling a habit or a strategy?',
    'How far down did you expect that to go?',
  ],
  cut: [
    'Did you hear it humming, or only see it?',
    'A blade that swings. Did you time it, or hope?',
    'Was running through it the plan all along?',
    'Is it brave to ignore the rhythm?',
  ],
  spiked: [
    'Did the floor not look a little too tidy?',
    'Do you step where it looks safest, always?',
    'Was that pattern invisible, or just inconvenient?',
    'Who told you those tiles were quiet?',
  ],
  frozen: [
    'Was looking at it really your best idea?',
    'Does it help to meet its eyes?',
    'Why does it freeze you, and why do you keep looking?',
    'Did you need to see it to know it was there?',
  ],
  hesitating: [
    'Are you waiting for the door to decide for you?',
    'Does standing still feel like progress?',
    'What exactly are you hoping changes if you wait?',
    'Is this the part where you think it through?',
  ],
  ambushed: [
    'Did the quiet room not seem suspicious?',
    'Was an empty room ever really empty?',
    'Why do you trust a door that closes behind you?',
    'Did you count how many were sleeping?',
  ],
  // The disguised red angel lowers its hands (enemies.js stepReveal).
  revealed: [
    'Did it look like the others to you?',
    'Were its hands ever really covering its eyes?',
    'How long had it been watching you weep with it?',
    'Did you think every statue was weeping?',
  ],
  wrong_wall: [
    'Did you expect every wall to be solid?',
    'Was it the wall that lied, or your hands?',
    'Do you test the walls, or only lean on them?',
    'That doorway looked wrong. Did you not think so?',
  ],
  // Hidden booby traps (booby.js): the taunt lands the moment one springs.
  booby_trapdoor: [
    'Did you think the floor owed you anything?',
    'Was that tile load-bearing, or just optimistic?',
    'How long have you trusted floors without asking them first?',
    'Do you always step where the floor looks most sure of itself?',
    'Did the floor seem a little too ordinary to be true?',
    'Is falling a plan now, or still just a hobby?',
  ],
  booby_darts: [
    'Was that click not polite enough?',
    'Did the click sound like a suggestion to you?',
    'When a wall clicks at you, do you usually stay for the rest?',
    'Do you usually let the architecture throw things at you?',
    'Were you waiting for the darts to introduce themselves?',
    'Did you think the click was the whole trap?',
  ],
  // The darts missed: he is not impressed either.
  booby_darts_dodge: [
    'Did you leave before the punchline on purpose?',
    'Were the darts slow, or are you just used to running?',
    'Do you think the wall will miss twice?',
    'Was that skill, or did the darts feel sorry for you?',
  ],
  booby_spring: [
    'Going somewhere?',
    'Did you want to go that way, or did the floor decide?',
    'Was that progress, or a very confident step backwards?',
    'Shall we call that a jump, or a refund?',
    'Did you enjoy the flight more than the landing?',
    'Does the floor here seem to have opinions about your direction?',
  ],
  booby_decoy: [
    'Did the green light look honest to you?',
    'Do you run toward every green light that asks nicely?',
    'Did it seem odd that the way up was this easy?',
    'Since when does anything in here want you to leave?',
    'Did you read the light, or just its colour?',
    'Was it the glow that convinced you, or the hope?',
  ],
  booby_ceiling: [
    'Not planning to go back, were you?',
    'Did you need the way back, or was it sentimental?',
    'Did you look up even once, or only forward?',
    'Who told you the ceiling was finished?',
    'Is a door behind you still a door, or just a memory?',
    'Did you want a choice, or was forward fine?',
  ],
};

export function createQuipper({ pools = STAND_IN_QUIPS, minGapMs = 6000 } = {}) {
  let plan = {};
  const used = new Set();
  let last = -Infinity;
  const take = (list) => (list ?? []).find((l) => !used.has(l));
  return {
    load(planQuips) {
      plan = {};
      if (!planQuips || typeof planQuips !== 'object') return;
      for (const [k, raw] of Object.entries(planQuips)) {
        const v = typeof raw === 'string' ? [raw] : raw; // the API sends one string per key
        if (!Array.isArray(v)) continue;
        plan[k] = v
          .filter((l) => typeof l === 'string')
          .map((l) => l.trim())
          .filter((l) => l.endsWith('?') && l.split(/\s+/).length <= 14);
      }
    },
    // force: a booby trap's taunt is the punchline, so it jumps the gap (still
    // one line per call) and, once every line has been heard, starts over.
    say(eventType, now, { force = false } = {}) {
      if (!force && now - last < minGapMs) return null;
      let line = take(plan[eventType]) ?? take(pools[eventType]);
      if (!line && force) {
        for (const l of [...(plan[eventType] ?? []), ...(pools[eventType] ?? [])]) used.delete(l);
        line = take(plan[eventType]) ?? take(pools[eventType]);
      }
      if (!line) return null;
      used.add(line);
      last = now;
      return line;
    },
  };
}

// Which quip a game event calls for (null: none). Events are main.js's log
// entries; hazard is a type string or a hazard object.
const QUIP_FOR = {
  took_road: 'took_road', fell: 'fell', frozen: 'frozen', hesitated: 'hesitating',
  ambush_woke: 'ambushed', wrong_wall: 'wrong_wall', red_revealed: 'revealed',
};
const QUIP_FOR_HIT = { lava: 'burned', saw: 'cut', spikes: 'spiked' };
const QUIP_FOR_BOOBY = {
  trapdoor: 'booby_trapdoor', darts: 'booby_darts', spring: 'booby_spring', decoy_up: 'booby_decoy', ceiling_drop: 'booby_ceiling',
};
export function quipKeyFor(e) {
  if (!e || typeof e !== 'object') return null;
  if (e.type === 'booby') {
    if (e.repeat) return null; // re-armed darts don't taunt twice
    if (e.kind === 'darts' && e.hit === false) return 'booby_darts_dodge';
    return QUIP_FOR_BOOBY[e.kind] ?? null;
  }
  if (e.type === 'hazard_hit') return QUIP_FOR_HIT[hazardName(e.hazard)] ?? null;
  return QUIP_FOR[e.type] ?? null;
}

export const CRACK_LINES = [
  'Has anyone ever asked why it watches you so closely?',
  'Where do you think the last one who stood here went?',
  'Why do you suppose the way up keeps moving?',
];

export function crackFor(level) {
  if (!Number.isInteger(level) || level < 4 || level % 4 !== 0) return null;
  return CRACK_LINES[(level / 4 - 1) % CRACK_LINES.length];
}

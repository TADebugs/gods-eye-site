// When GOD looks, what he is told, and what happens when the live model is not
// available (a scripted stand-in that follows the same rules, clearly labelled).

export const CADENCE = {
  firstLookMs: 6000,
  everyMs: 20000,
  edgeLingerMs: 2000,
  minGapMs: 8000,
  liveLooksPerRun: 20,
};

export async function askGod({ views, state, history, live }) {
  if (live) {
    try {
      const res = await fetch('/api/god', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ views, state, history }),
      });
      if (res.ok) return await res.json();
      const reason = res.status === 429 ? 'rate_limited' : res.status === 503 ? 'model_unavailable' : `http_${res.status}`;
      return { ...standIn(state), fallbackReason: reason };
    } catch {
      return { ...standIn(state), fallbackReason: 'offline' };
    }
  }
  return { ...standIn(state), fallbackReason: 'look_limit' };
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// A rule-based GOD used when the live model can't answer. Same output shape.
export function standIn(state) {
  const build = [];
  const spawns = [];
  const exits = state.open_exits ?? [];
  const rooms = (state.blocks ?? []).filter((b) => b.kind === 'room');
  const alive = state.alive ?? { white: 0, red: 0, fox: 0 };
  const totalAlive = alive.white + alive.red + alive.fox;
  let intent;
  let question;

  if (state.covenant?.must_open_way_up && !state.way_up) {
    const room = rooms[rooms.length - 1] ?? rooms[0];
    build.push({ op: 'way_up', block: room.id, exit: null, length: null, size: null, dead_end: null });
    intent = 'The Covenant binds me. Let it climb.';
    question = 'Why would something that wants you gone show you the way up?';
  } else {
    const near = exits.find((e) => e.id === state.player?.near_exit);
    const exit = near ?? exits.sort((a, b) => b.max_corridor - a.max_corridor)[0];
    if (exit && exit.max_corridor >= 2) {
      const decoy = (state.blocks?.length ?? 0) > 4 && Math.random() < 0.25;
      build.push({ op: 'corridor', exit: exit.id, length: Math.min(exit.max_corridor, 3 + Math.floor(Math.random() * 3)), dead_end: decoy, block: null, size: null });
      if (!decoy) build.push({ op: 'room', exit: 'prev', size: 4, block: null, length: null, dead_end: null });
      intent = decoy ? 'Give it a hallway to nowhere.' : near ? 'It wants that wall. Let it have a trap.' : 'Extend the maze. Watch it choose.';
      question = decoy ? 'Have you noticed this passage has no seam at its end?' : 'Why did the wall open exactly where you were standing?';
    } else {
      intent = 'Let it wait in the dark.';
      question = 'What is GOD waiting for?';
    }
  }

  const target = build.some((b) => b.op === 'room') ? 'new' : rooms[rooms.length - 1]?.id ?? 'B1';
  if (totalAlive < 3) {
    if ((state.kills_level ?? 0) >= 3 && alive.red === 0) {
      spawns.push({ enemy: 'red', block: target, delay_seconds: 4 });
      intent = 'It is getting confident. Send the red one.';
      question = 'What happens if you look it in the eyes?';
    } else if ((state.hp ?? 100) < 60 && alive.fox === 0) {
      spawns.push({ enemy: 'fox', block: target, delay_seconds: 2 });
      question = 'Why would GOD send you something that can heal you?';
    } else {
      spawns.push({ enemy: 'white', block: target, delay_seconds: 3 });
      if ((state.level ?? 1) > 1 || (state.kills_total ?? 0) > 2) spawns.push({ enemy: 'white', block: target, delay_seconds: 9 });
    }
  }

  return {
    intent,
    reasoning: 'Scripted stand-in: the live model was not available, so a rule-based GOD made this plan from the same state.',
    build,
    spawns,
    mood: Math.random() < 0.3 ? { torches: pick(['dim', 'normal']), fog: pick(['normal', 'thick']) } : null,
    teleport_to: null,
    lucifer_question: question,
    source: 'stand-in',
  };
}

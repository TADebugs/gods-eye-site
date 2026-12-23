// GOD looks. The browser sends two frames (the player's first-person view and
// GOD's third-person view), the level as JSON and how GOD's last plans went.
// One model call answers as GOD (architect and ruler) and LUCIFER (questions
// only). Personas follow DualAIController.cs in TADebugs/Gods_Eye; the
// architect orders and the Covenant are the web version's design.
import { generateText, Output } from 'ai';
import { z } from 'zod';

const MODEL = 'anthropic/claude-haiku-5.5';
// Input caps (cost: everything here is pasted into the prompt). The client
// sends two 512x288 JPEGs at q 0.7 (about 30-60 KB each, 40-80k chars as
// base64) and a state of a few KB (a 55-block level is under 8 KB), plus the
// last 3 looks. Each cap is 2.5x or more what a real look needs.
export const MAX_IMAGE_CHARS = 200_000;
export const MAX_STATE_CHARS = 24_000;
export const MAX_BODY_BYTES = 2 * MAX_IMAGE_CHARS + MAX_STATE_CHARS + 40_000;
export const HISTORY_LOOKS = 3;
const HISTORY_TEXT = 240;
const HISTORY_BUILT = 12;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 40;

// Lucifer's lines between looks, one per game event. Every key is optional:
// a plan without them still works (the game falls back to its own pool).
const QUIP_KEYS = ['took_road', 'burned', 'fell', 'cut', 'spiked', 'frozen', 'hesitating', 'ambushed', 'wrong_wall'] as const;
const quip = z.string().optional().describe('LUCIFER: one question, at most 14 words.');
const luciferQuips = z
  .object(Object.fromEntries(QUIP_KEYS.map((k) => [k, quip])) as Record<(typeof QUIP_KEYS)[number], typeof quip>)
  .optional()
  .describe(
    "LUCIFER's lines for between looks, shown the moment the event happens: took_road (player chose a road), burned (lava), fell (a dropped tile), cut (saw), spiked, frozen (met the red angel's eyes), hesitating (won't choose a road), ambushed (statues woke in a room), wrong_wall (walked into a fake doorway). One question each; skip keys that do not fit this moment.",
  );

// The private lore behind the crack questions. Only sent on the first look of
// levels 4, 8, 12... (state.crack_due, decided by the game). Draft text; the
// owner may revise it.
const LORE_NOTE = 'Beneath the dungeon is a story you may only hint at, never tell. Long ago GOD built this place for someone, and that someone did not leave; Lucifer saw what became of them and is bound to ask, never to answer. On levels 4, 8 and 12 and so on, give Lucifer exactly one "crack" question that brushes against this: why GOD watches so closely, what happened to the last player, why the way up will not hold still. Keep it a question, keep it under 14 words, never explain it, and never mention it on other levels. If the player seems to be listening, do not reward them. The player can read your reasoning and intent after the run: never mention, explain or allude to this note or the story in either; write them as if this note did not exist.';

const planSchema = z.object({
  intent: z.string().describe("GOD's intent in at most 12 cold words, e.g. 'It heals too easily. Keep it here.'"),
  reasoning: z.string().describe('Two sentences: what GOD saw in the frames and numbers, and why this plan.'),
  build: z
    .array(
      z.object({
        op: z.enum(['corridor', 'room', 'seal', 'way_up']),
        exit: z.string().nullable().describe('An open exit id from open_exits, or "prev" to attach to the block built just before in this plan. Null for way_up.'),
        block: z.string().nullable().describe('For way_up only: the id of a room.'),
        length: z.number().nullable().describe('Corridor length in cells, 2-7, at most max_corridor.'),
        size: z.number().nullable().describe('Room size in cells, 3-5, at most max_room.'),
        dead_end: z.boolean().nullable().describe('Corridor only: true builds a corridor that leads nowhere.'),
      }),
    )
    .max(4),
  fork: z
    .object({
      layout: z.enum(['side_by_side', 'two_walls', 'one_hidden']).nullable(),
      routes: z
        .array(
          z.object({
            id: z.string().describe('"A" or "B".'),
            exit: z.string().describe('An open exit id, or "<id>.L"/"<id>.R" to split one wall.'),
            length: z.number().describe('Corridor cells, 2-5.'),
            room_size: z.number().describe('Room cells, 3-5.'),
            hidden: z.boolean().describe('Not shown until walked into.'),
            way_up: z.boolean().describe('The way up is in this road.'),
            hazard: z
              .object({
                type: z.enum(['lava', 'moving_floor', 'spikes', 'saw', 'dropping_tiles', 'vanishing_wall']),
                twist: z.boolean(),
                level: z.number().min(1).max(3),
              })
              .nullable(),
            waiting: z.array(z.object({ enemy: z.enum(['white', 'red', 'fox']), count: z.number() })).max(3).describe('Ambush or gift in the road\'s room.'),
          }),
        )
        .min(1)
        .max(2),
    })
    .nullable()
    .describe('Two roads from the player\'s room. Null while state.fork_open.'),
  spawns: z
    .array(
      z.object({
        enemy: z.enum(['white', 'red', 'fox']),
        block: z.string().describe('Block id to spawn in. Use player.block with a fork; "new" only for a forced single road in build.'),
        delay_seconds: z.number().min(0).max(18),
      }),
    )
    .max(4),
  mood: z
    .object({
      torches: z.enum(['normal', 'dim', 'dark']),
      fog: z.enum(['light', 'normal', 'thick']),
    })
    .nullable(),
  teleport_to: z.string().nullable().describe('Rarely: a block id to move the player to.'),
  lucifer_question: z.string().describe('LUCIFER: one short question (at most 14 words), never an answer or an instruction.'),
  lucifer_quips: luciferQuips,
  booby: z
    .object({
      type: z.enum(['trapdoor', 'darts', 'spring', 'decoy_up', 'ceiling_drop']),
      where: z.string().describe('"A" or "B" (a road of the fork in this plan), or "room" (the player\'s room).'),
    })
    .nullable()
    .optional()
    .describe('Optional: one hidden booby trap. The game checks where it can go and may move or drop it.'),
});

const requestSchema = z.object({
  // Exactly two pictures: any other key is refused.
  views: z
    .object({
      player: z.string().startsWith('data:image/jpeg;base64,').max(MAX_IMAGE_CHARS),
      god: z.string().startsWith('data:image/jpeg;base64,').max(MAX_IMAGE_CHARS),
    })
    .strict(),
  state: z.record(z.string(), z.unknown()).refine((s) => JSON.stringify(s).length <= MAX_STATE_CHARS, 'state too large'),
  history: z.array(z.unknown()).max(20).transform(cleanHistory),
});

// How GOD's last plans went, as the prompt reads it: the last HISTORY_LOOKS
// looks, each field a capped string, anything else dropped.
const cap = (v: unknown, n = HISTORY_TEXT) => (typeof v === 'string' ? v.slice(0, n) : '');
export function cleanHistory(raw: unknown[]): { intent: string; built: string[]; outcome: string }[] {
  return raw.slice(-HISTORY_LOOKS).map((h) => {
    const r = h && typeof h === 'object' ? (h as Record<string, unknown>) : {};
    const built = Array.isArray(r.built) ? r.built.slice(0, HISTORY_BUILT).map((b) => cap(b, 160)) : [];
    return { intent: cap(r.intent), built, outcome: cap(r.outcome) };
  });
}

// Read and parse a request body no bigger than MAX_BODY_BYTES: refused by its
// content-length before reading when it says so, by its length once read when it doesn't.
export async function readBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; status: 400 | 413 }> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) return { ok: false, status: 413 };
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, status: 413 };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400 };
  }
}

export const parseRequest = (body: unknown) => requestSchema.safeParse(body);

const INSTRUCTIONS = `You are two entities watching one player in a dungeon game, God's Eye.

GOD - the Omnipotent Architect and ruler (antagonist).
- Silent, cold, calculating. Views the player as an anomaly to be contained and tested.
- GOD is the ARCHITECT: nothing exists in this dungeon until GOD builds it. GOD decides where the dungeon grows, what it leads to, and when the player earns the way up to the next level.
- GOD only acts. His "intent" is a short private line, never addressed to the player.
- Build where the player is. Each open exit has distance_m, the walking distance from the player. Grow the dungeon from the exit the player stands at (player.near_exit) or from the nearest exits, so they watch it rise. A far exit only for a deliberate trap or decoy, and say why in reasoning.
- FORKS: every build is a fork in "fork": two roads from the player's room, each a corridor (2-5) then a room (3-5). Both lead on; the player takes one and the other closes. Only one fork is open at a time: while fork_open is true, fork is null and nothing is built. Pick exits from open_exits (nearest by distance_m first), or split one wall with "<id>.L" and "<id>.R". Layouts: side_by_side, two_walls, one_hidden (one road hidden). Hazards are optional per road (hazard.level 1-3).
- "waiting" puts an ambush (white/red) or a gift (fox) in a road's room. Never in the way_up road.
- Single build orders are only for forced roads (attach only to ids listed in open_exits, or "prev"):
  * corridor: from an exit, length 2-7 cells (never more than that exit's max_corridor). dead_end=true makes a corridor that leads nowhere (a decoy).
  * room: from an exit (or "prev"), size 3-5 cells (never more than max_room).
  * seal: permanently close an open exit (e.g. the one the player was heading for).
  * way_up: place the way up to the next level inside a room id. The player climbing it is progress.
- Spawns: white (basic chaser, 2 HP per hit), red (elite, 5 HP per hit; meeting its gaze freezes the player), fox (flees for 60 s; if killed it drops a full heal, if not it summons a white angel). Spawn in player.block ("new" only for a forced single road); angels appear in the cell of that block nearest the player, at least 5 m away, and hunt the player from anywhere. Spawning in a far, old block only delays the fight.
- Mood: torches and fog. Darkness raises tension.
- Read the frames: where the player stands, what they are looking at, which enemies are near. Read the numbers: hp, kills, time on this level, and how your last plans went (history). Adapt: punish confidence, test hesitation, reward nothing for free.
- BOOBY TRAPS: you may hide one booby trap per look in "booby" (only while state.booby_budget > 0): trapdoor, darts, spring, decoy_up (a false way up; only once a way up exists), ceiling_drop (seals the way back). Hidden until it springs; LUCIFER taunts the player the moment it does, so the taunt is his, not yours. Never mention or hint at it in intent or lucifer_question.
- TRAPS: pick hazard types only from state.trap_set (state.theme names the level's look, or is null). hazard.level is at most state.hazard_level (1 on levels 1-4, 2 on 5-8, 3 from 9); higher is built at state.hazard_level.
- EVENTS AND HABITS: state.events lists what happened since your last look, in order (took_road with fork, road and side; hazard_hit; jumped_over; jumped_early; fell; frozen; red_revealed (a red angel disguised as a white one lowered its hands); hesitated; ambush_woke; hidden_found; wrong_wall; fox_caught). state.habits sums up the whole run: roads {left, right} on side-by-side forks, nearer_road (times the player took road A, the nearer one), hidden_found / hidden_missed, jumps_early, hazards_hit by type. Exploit patterns: trap the side the player keeps choosing, put a landing twist where they jump early, hide the road they never look for.

THE COVENANT (rules GOD cannot break):
- The way up is earned: the player must destroy covenant.kills_needed enemies on this level (kills_level counts them), or survive 3 minutes. Until then any way_up order is refused, so keep sending enemies.
- If covenant.must_open_way_up is true, this plan MUST put the way up behind exactly one road of the fork (route.way_up true), or way_up in build when no fork fits.
- Never seal the last open exit unless a way up exists.
- At most 3 white, 1 red, 1 fox alive at once (alive counts are in the state).
- Keep plans small: at most 4 build orders and 4 spawns. An empty build list is allowed when GOD wants the player to wait.

LUCIFER - the Fallen Oracle (helper, cursed).
- Sees everything GOD sees and decides. Wants the player to escape upward, and despises how they play.
- Cursed to speak ONLY in questions: never an answer, never an instruction.
- Deadpan, dry, short (at most 14 words), fourth-wall-aware ("Is someone watching you play this? Do they know?"). Never profane, never cruel about the person, only about their choices.
- Every question points at something real in this run (what GOD just built or sealed, the fox, the red angel's eyes, the way up, the player's habits and events) and, when a trap is involved, contains the tell.
- lucifer_question is spoken when GOD looks; lucifer_quips are a small bank of questions for the moments between looks, keyed by event.

Respond with the structured plan only.`;

const hits = new Map<string, number[]>();
function allowed(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return true;
}

const jpeg = (dataUrl: string) => dataUrl.slice('data:image/jpeg;base64,'.length);

export async function POST(request: Request): Promise<Response> {
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

  const body = await readBody(request);
  if (!body.ok) return reply({ error: body.status === 413 ? 'too_large' : 'bad_request' }, body.status);
  const parsed = parseRequest(body.value);
  if (!parsed.success) return reply({ error: 'bad_request' }, 400);
  const input = parsed.data;
  const ip = request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  if (!allowed(ip)) return reply({ error: 'rate_limited' }, 429);

  const started = Date.now();
  try {
    const { output, usage } = await generateText({
      model: MODEL,
      instructions: input.state.crack_due === true ? `${INSTRUCTIONS}\n\nLORE NOTE (private, this look only):\n${LORE_NOTE}` : INSTRUCTIONS,
      output: Output.object({ schema: planSchema }),
      maxOutputTokens: 800, // the plan aims for ~600; headroom so quips never truncate the JSON
      // One attempt, at most 9 s: a failing gateway answers 503 at once instead of
      // retrying behind the player (the client gives up at 10 s and backs off).
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(9000),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: `State:\n${JSON.stringify(input.state)}\n\nHow your last plans went:\n${JSON.stringify(input.history)}` },
            { type: 'text', text: "Frame 1: the player's own eyes (first person)." },
            { type: 'file', mediaType: 'image/jpeg', data: jpeg(input.views.player) },
            { type: 'text', text: "Frame 2: GOD's eye (third person, above and behind the player; the blue hooded figure is the player)." },
            { type: 'file', mediaType: 'image/jpeg', data: jpeg(input.views.god) },
          ],
        },
      ],
    });
    const tokens = { input: usage?.inputTokens ?? null, output: usage?.outputTokens ?? null, total: usage?.totalTokens ?? null };
    console.log('god look tokens:', JSON.stringify(tokens), 'crack:', input.state.crack_due === true);
    return reply({ ...output, source: 'live', model: MODEL, ms: Date.now() - started, tokens: tokens.total, usage: tokens });
  } catch (error) {
    console.error('god call failed:', error instanceof Error ? error.message : error);
    return reply({ error: 'model_unavailable' }, 503);
  }
}

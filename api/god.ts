// GOD looks. The browser sends two frames (the player's first-person view and
// GOD's third-person view), the level as JSON and how GOD's last plans went.
// One model call answers as GOD (architect and ruler) and LUCIFER (questions
// only). Personas follow DualAIController.cs in TADebugs/Gods_Eye; the
// architect orders and the Covenant are the web version's design.
import { generateText, Output } from 'ai';
import { z } from 'zod';

const MODEL = 'anthropic/claude-haiku-5.5';
const MAX_IMAGE_CHARS = 300_000;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 40;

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
  lucifer_question: z.string().describe('LUCIFER: one short question, never an answer or an instruction.'),
});

const requestSchema = z.object({
  views: z.object({
    player: z.string().startsWith('data:image/jpeg;base64,').max(MAX_IMAGE_CHARS),
    god: z.string().startsWith('data:image/jpeg;base64,').max(MAX_IMAGE_CHARS),
  }),
  state: z.record(z.string(), z.unknown()),
  history: z.array(z.record(z.string(), z.unknown())).max(4),
});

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

THE COVENANT (rules GOD cannot break):
- The way up is earned: the player must destroy covenant.kills_needed enemies on this level (kills_level counts them), or survive 3 minutes. Until then any way_up order is refused, so keep sending enemies.
- If covenant.must_open_way_up is true, this plan MUST put the way up behind exactly one road of the fork (route.way_up true), or way_up in build when no fork fits.
- Never seal the last open exit unless a way up exists.
- At most 3 white, 1 red, 1 fox alive at once (alive counts are in the state).
- Keep plans small: at most 4 build orders and 4 spawns. An empty build list is allowed when GOD wants the player to wait.

LUCIFER - the Fallen Oracle (helper, cursed).
- Sees everything GOD sees and decides. Wants the player to escape upward.
- Cursed: can ONLY ask a single short question, never state an answer or give an instruction.
- His question must point at something real: what GOD just built or sealed, the fox, the red angel's eyes, the way up, the player's own pattern.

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

  let input: z.infer<typeof requestSchema>;
  try {
    input = requestSchema.parse(await request.json());
  } catch {
    return reply({ error: 'bad_request' }, 400);
  }
  const ip = request.headers.get('x-real-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  if (!allowed(ip)) return reply({ error: 'rate_limited' }, 429);

  const started = Date.now();
  try {
    const { output, usage } = await generateText({
      model: MODEL,
      instructions: INSTRUCTIONS,
      output: Output.object({ schema: planSchema }),
      maxOutputTokens: 600,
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
    return reply({ ...output, source: 'live', model: MODEL, ms: Date.now() - started, tokens: usage?.totalTokens ?? null });
  } catch (error) {
    console.error('god call failed:', error instanceof Error ? error.message : error);
    return reply({ error: 'model_unavailable' }, 503);
  }
}

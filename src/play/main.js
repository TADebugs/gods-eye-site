import * as THREE from 'three';
import { applyBuild, blockAt, canStand, CELL, createLevel, describe, DIRS, findExit, openExits, spawnCell, toCell } from './grid.js';
import { createRenderer, SLAM_MS, WALL_H } from './render.js';
import {
  applyFork, commitIfEntered, hasWayForward, placeWayUpHere, placeWayUpOnFork, planFork, repairFork, roadSide, scheduleForLevel, sealByGod, unfoundBlocks,
} from './forks.js';
import { createEnemies, RULES } from './enemies.js';
import { loadModels, whiten } from './models.js';
import { askGod, BREAKER_START, CADENCE, liveOutcome, nextLiveAllowed, planClock } from './god.js';
import { createMotion, queueJump, stepMotion } from './player.js';
import { applyDamage, earlyJump, placeHazard, rearmTiles, respawnPoint, revealSafe, shiftHazards, stepHazards } from './hazards.js';
import { hazardLevelFor, roomProps, themeFor, trapLevel } from './themes.js';
import { createHazardArt } from './hazard-art.js';
import { createEventLog, createQuipper, crackFor, habits, quipKeyFor } from './lucifer.js';
import { applySeal, BOOBY_TYPES, boobiesNearWayUp, boobyCountFor, GOD_GLOATS, placeBooby, removeBoobiesIn, shiftBoobies, stepBooby } from './booby.js';
import { createBoobyArt } from './booby-art.js';
import { createMonitor, monitorFrame, monitorLevelChange, monitorReset, MONITOR, readQuality } from './quality.js';
import { createClaws } from './claws.js';
import { clampLook, joystickVector, keyFromCode, slideOutOfCircle, smoothVel } from './input.js';

const $ = (id) => document.getElementById(id);
const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
const PLAYER_SPEED = 4.4;
const TURN_RATE = 1.8; // rad/s for Q/E
const STRIKE_COOLDOWN = 500;
const HESITATION_MS = 25000; // an open fork God seals himself if the player won't choose
const UNVEIL_M = 2; // a hidden door shows itself within this distance
const HESITATE_QUIP_MS = 12000; // Lucifer asks about the wait halfway to GOD's 25 s seal
const QUIP_MS = 5000; // how long a quip stays on screen
const EVENTS_PER_LOOK = 12; // GOD is told at most this many events since his last look

// Where graphics quality starts (a stored choice, else Low on a touch-only
// device, Medium elsewhere). Only a game that starts on Low draws straight to
// the canvas, so only it asks the canvas for MSAA (render.js createRenderer).
const QUALITY_KEY = 'godseye-quality';
const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
const startQuality = touchOnly ? 'low' : 'medium';
const storedQuality = readQuality(localStorage.getItem(QUALITY_KEY));

let gfx;
try {
  gfx = createRenderer($('view'), { reduced: () => reducedQuery.matches, antialias: (storedQuality ?? startQuality) === 'low' });
} catch (error) {
  $('fallback').hidden = false;
  console.error('3D could not start', error);
  throw error;
}
const { camera } = gfx;

const player = { x: 0, z: 0, yaw: 0, pitch: 0, hp: 100, sparedThisLevel: false };
const run = { boobySeen: new Set(), level: null, number: 1, killsTotal: 0, killsLevel: 0, highest: 1, startedAt: 0, levelStartedAt: 0, spawnedThisLevel: 0, damageTaken: 0, liveLooks: 0, looks: [], mustOpenLooks: 0, forkLog: [], redRevealed: false, best: Number(localStorage.getItem('godseye-best') || 0) };
const keys = new Set(); // held moves: 'f' 'b' 'l' 'r' 'tl' 'tr' (input.js keyFromCode)
const stick = { x: 0, y: 0 }; // the touch joystick, length 0..1 (x right, y down)
const vel = { f: 0, s: 0, turn: 0 }; // eased forward/strafe speed (m/s) and turn rate (rad/s)
let playing = false;
// performance.now() when the game was paused (How to Play, Esc, a hidden tab);
// null while it runs. Resuming moves the game's clocks on by the pause.
let pausedAt = null;
let looking = false;
let pauses = 0; // pauses so far: a GOD call that timed out across one isn't held against the gateway
// The breaker on live GOD calls (god.js): while the gateway fails, the next
// 1, 2, then 4 looks don't call it and the stand-in plans them. Page-wide, so
// a down gateway stays backed off into the next run.
let breaker = BREAKER_START;
let aiDownShown = false;
let nextLookAt = 0;
let lastLookAt = 0;
let nearExit = null;
let nearExitSince = 0;
let lastStrike = 0;
let pending = []; // delayed spawns
// Lucifer between looks: what happened (events), and his lines for it. Reset per run.
let eventLog = createEventLog();
let quipper = createQuipper();
let lastLookT = 0; // run seconds of GOD's last look: events since then go in his state
let quietUntil = 0; // a look's question (or the crack line) is not talked over by quips
let tauntUntil = 0; // a booby trap's taunt holds the line this long, even against a look's question
let lastFrame = performance.now();

// levelEpoch: bumped by startLevel. Game timers go through `later`, so a timer
// set on one level never acts on the next (scheduleForLevel in forks.js).
const levelEpoch = { value: 0 };
const later = (fn, ms) => setTimeout(scheduleForLevel(levelEpoch, fn), ms);
// HUD timers (text lines, toast, flashes) are not level-scoped: each owns one
// element and is replaced, not stacked. They run off the frame clock instead
// of setTimeout, so nothing can fire stale or leave a line stuck on screen.
const uiTimers = new Map(); // key -> { at, fn }
// Timed from the pause's start when set during one: resuming moves it on by the pause.
function uiAfter(key, ms, fn) { uiTimers.set(key, { at: planClock(pausedAt) + ms, fn }); }
function tickUi(now) {
  // A Map walk survives deleting the current entry, and a timer set by fn
  // lands at the end with a later time: no copy of the map every frame.
  for (const [key, t] of uiTimers) {
    if (now < t.at) continue;
    uiTimers.delete(key);
    t.fn();
  }
}

// Fork state that lives outside the level model. Reset by startLevel.
let forceFork = false; // Covenant: after a seal left no way forward, the next look must build
let forkCells = null; // { cells } snapshot of the open fork's road cells, for removing enemies after a seal
let shownWayUp = null; // the level.wayUp the green pad is drawn for
let theme = themeFor(1).theme; // the level's dungeon (themes.js): look and trap set

// Traps: rules in hazards.js (level.hazards), their look in hazard-art.js.
const hazardArt = createHazardArt(gfx.scene, {
  blockY: gfx.blockY, addTorch: gfx.addTorch, removeTorches: gfx.removeTorches, reduced: () => reducedQuery.matches, envMap: gfx.envMap, addGlow: gfx.addGlow,
  surfaces: gfx.surfaces, cutWater: gfx.cutWater,
});
let hazardDebt = 0; // fractional lava damage not yet taken (HP stays a whole number)

// Hidden booby traps: rules in booby.js (level.boobies), their look in booby-art.js.
const boobyArt = createBoobyArt(gfx.scene, {
  blockY: gfx.blockY, surfaces: gfx.surfaces, cutWater: gfx.cutWater, reduced: () => reducedQuery.matches, envMap: gfx.envMap,
  floorHole: (blockId, cell, half) => gfx.setFloorHole(run.level, blockId, cell, half),
  wallH: WALL_H, noCeiling: () => Boolean(theme?.noCeiling), accents: gfx.accents,
});
const ALIVE_LIMITS = { white: RULES.white.max, red: RULES.red.max, fox: RULES.fox.max };
const tuning = { fallMs: 700 }; // a trapdoor's fall: the drop into the dark, then you wake by a door (debug may slow it)
const FLING_S = 0.5; // a spring's throw is spread over its hop
let falling = null; // { at, x, z, cell: [i, j], hx, hz } while dropping through a hatch
let fling = null; // { x, z, left } metres of a spring's throw still to travel
let shakeUntil = 0; // a ceiling slab landing shakes the camera

// Angel hits rake the screen and blur the view (claws.js).
// The blur is the grade shader's on Medium and High (post.setBlur), a CSS blur on Low.
const claws = createClaws($('fx-claws'), $('view'), { reduced: () => reducedQuery.matches, shaderBlur: (px) => gfx.post.setBlur(px) });

const enemies = createEnemies(gfx.scene, {
  accents: gfx.accents, // glows ask the fixed accent pool for a light (render.js)
  // Angels and the fox walk round the corner props as the player does.
  canPass: (level, x0, z0, x, z, r) => clearOfProps(level, x0, z0, x, z, r),
  onDamage(amount, enemy) {
    if (!playing) return;
    if (enemy && enemy.type !== 'fox') claws.hit(enemy.type, performance.now());
    player.hp = Math.max(0, player.hp - amount);
    run.damageTaken += amount;
    flash($('fx-hurt'));
    gfx.post.pulse('damage');
    updateHp();
    if (player.hp <= 0) die();
  },
  onKill(enemy) {
    run.killsTotal++;
    run.killsLevel++;
    updateLevelHud();
    if (enemy.type === 'fox') { toast('THE FOX DROPPED A HEAL', false, 1600); logEvent({ type: 'fox_caught' }); }
  },
  // A statue in a road's room woke because the player walked in: an ambush (the fox is a gift).
  onWake(enemy) {
    const room = blockAt(run.level, ...toCell(enemy.x, enemy.z));
    if (enemy.type === 'fox') logEvent({ type: 'fox_woke', room });
    else logEvent({ type: 'ambush_woke', enemy: enemy.type, room });
  },
  // A disguised red angel saw the player and lowers its hands. Only the run's
  // first reveal is forced (player held, camera on its face); run state, not storage.
  // The flag is set when the hands are down (onRevealed), so a forced reveal cut
  // short (its angel sealed away mid-reveal) leaves the next one forced.
  isFirstReveal: () => !run.redRevealed,
  canReveal: () => !falling && revealSafe(run.level, toCell(player.x, player.z), motion.y),
  onReveal(enemy, { forced }) {
    logEvent({ type: 'red_revealed', room: blockAt(run.level, ...toCell(enemy.x, enemy.z)), forced });
  },
  onRevealed() { run.redRevealed = true; },
  onSummon(fox) {
    toast('THE FOX ESCAPED. IT CALLED AN ANGEL.', true, 2000);
    enemies.spawn('white', toCell(fox.x, fox.z), performance.now());
    run.spawnedThisLevel++;
  },
  onHeal() {
    player.hp = 100;
    updateHp();
    toast('HEALED TO 100', false, 1400);
  },
  onFreeze(seconds) {
    logEvent({ type: 'frozen', seconds });
    $('fx-freeze').classList.add('on');
    gfx.post.pulse('freeze');
    uiAfter('freeze', seconds * 1000, () => $('fx-freeze').classList.remove('on'));
  },
});

// ---------- levels and runs ----------
// The way up is earned: destroy this many of GOD's enemies on the level
// (4 on level 1, one more each level, at most 8), or survive 3 minutes.
const KILLS_TO_CLEAR = (n) => Math.min(3 + n, 8);
const LEVEL_TIMEOUT_MS = 180000;

// Vertical motion (jump), shared with hazards. Reset in place so references stay valid.
const motion = createMotion();
const DIP_MS = 120;
const DIP_M = 0.06;
let dipStartedAt = -Infinity;

function updateLevelHud() {
  const need = KILLS_TO_CLEAR(run.number);
  const done = run.level?.wayUp ? 'REACH THE GREEN LIGHT' : `ANGELS ${Math.min(run.killsLevel, need)}/${need}`;
  // Three parts so a phone can drop the theme name (play.css) and keep the line on one row.
  hudText('level-n', `LEVEL ${run.number}`);
  hudText('level-theme', ` · ${theme.name.toUpperCase()}`);
  hudText('level-goal', ` · ${done}`);
}

function startLevel(number) {
  levelEpoch.value++;
  gfx.clearWorld();
  hazardArt.clear();
  boobyArt.clear();
  falling = null;
  fling = null;
  shakeUntil = 0;
  uiTimers.delete('fall-dark');
  $('fx-look').classList.remove('on');
  enemies.clear();
  claws.clear();
  stopMoving();
  lockFrom = null;
  pending = [];
  hazardDebt = 0;
  player.sparedThisLevel = false; // the Covenant spares you once per level
  forceFork = false;
  forkCells = null;
  shownWayUp = null;
  quipper.load(null); // the old level's plan lines don't carry over
  ({ theme } = themeFor(number));
  gfx.applyTheme(theme); // before the blocks: ceilings, water and embers are per block
  hazardArt.style(theme); // the trap tiles' look, now, so the re-warm applyTheme starts compiles it
  document.body.dataset.theme = theme.id;
  $('frames').hidden = true; // last level's YOUR EYES / GOD'S EYE pictures wait for the next look
  setText('intent', ''); // and so does GOD's line about the last level's roads
  run.level = createLevel(number);
  run.level.hazards = [];
  run.level.hazardMem = undefined;
  run.level.boobies = [];
  run.level.boobyMem = undefined;
  run.number = number;
  run.killsLevel = 0;
  run.spawnedThisLevel = 0;
  run.mustOpenLooks = 0;
  run.levelStartedAt = performance.now();
  run.level.blocks.forEach((b) => gfx.addBlock(run.level, b, false));
  player.x = 0;
  player.z = 0;
  Object.assign(motion, createMotion());
  dipStartedAt = -Infinity;
  player.yaw = 0;
  player.pitch = 0;
  const now = performance.now();
  nextLookAt = now + CADENCE.firstLookMs;
  lastLookAt = now - CADENCE.minGapMs;
  updateLevelHud();
  run.highest = Math.max(run.highest, number);
  drawMap(true);
  monitorReset(monitor, now); // a new level's first frames (theme maps uploading) aren't its pace
}

function startRun() {
  Object.assign(run, { killsTotal: 0, highest: 1, damageTaken: 0, liveLooks: 0, looks: [], forkLog: [], startedAt: performance.now(), boobySeen: new Set(), redRevealed: false });
  eventLog = createEventLog();
  quipper = createQuipper();
  lastLookT = 0;
  quietUntil = 0;
  player.hp = 100;
  updateHp();
  setText('intent', '');
  setText('lucifer', 'Why do you think there is only one room?', 9000);
  $('frames').hidden = true;
  startLevel(1);
  playing = true;
}

function die() {
  playing = false;
  claws.clear();
  clearInput();
  stopMoving();
  if (document.pointerLockElement) document.exitPointerLock(); // the recap needs the cursor
  run.best = Math.max(run.best, run.highest);
  localStorage.setItem('godseye-best', String(run.best));
  later(showRecap, 900);
  toast('GOD CORRECTED THE ANOMALY', true, 1200);
}

function ascend() {
  playing = false;
  $('fx-look').classList.add('on');
  // Behind the climb's fade: the one moment auto quality may step back up.
  if (!quality.chosen) applyStep(monitorLevelChange(monitor));
  toast(`YOU CLIMB TO LEVEL ${run.number + 1}`, false, 1500);
  later(() => {
    startLevel(run.number + 1);
    $('fx-look').classList.remove('on');
    setText('lucifer', 'Do you think GOD will build the same way twice?', 7000);
    // How to Play opened during the climb: the new level waits behind it.
    // The tab went hidden, or the mouse lock was lost (Esc) while nothing could
    // pause: the new level waits behind "click to resume", and its clocks (GOD's
    // first look, the 3-minute timer) start when the player comes back.
    const now = performance.now();
    if (menuOpen()) pausedAt = now;
    else if (document.hidden || (lockWorks === true && !locked)) { playing = true; pauseGame(now, true); }
    else playing = true;
  }, 1100);
}

// ---------- GOD ----------
function aliveCounts() { return enemies.counts(); }

function levelCleared() {
  const alive = aliveCounts();
  return run.killsLevel >= KILLS_TO_CLEAR(run.number) && alive.white + alive.red + alive.fox === 0 && pending.length === 0;
}

function mustOpenWayUp(now) {
  return !run.level.wayUp && (levelCleared() || now - run.levelStartedAt > LEVEL_TIMEOUT_MS);
}

function facing() {
  const a = ((player.yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return ['N', 'W', 'S', 'E'][Math.round(a / (Math.PI / 2)) % 4];
}

function godState(now) {
  const cell = toCell(player.x, player.z);
  const alive = aliveCounts();
  const looksThisLevel = run.looks.filter((l) => l.level === run.number).length;
  return describe(run.level, {
    time_on_level_s: Math.round((now - run.levelStartedAt) / 1000),
    hp: player.hp,
    kills_level: run.killsLevel,
    kills_total: run.killsTotal,
    alive,
    player: { block: blockAt(run.level, cell[0], cell[1]), facing: facing(), near_exit: nearExit?.id ?? null },
    enemies: enemies.list.map((e) => ({ type: e.type, block: blockAt(run.level, ...toCell(e.x, e.z)) })),
    covenant: { kills_needed: KILLS_TO_CLEAR(run.number), level_cleared: levelCleared(), must_open_way_up: mustOpenWayUp(now) },
    looks_this_level: looksThisLevel,
    fork_open: Boolean(run.level.openFork),
    theme: theme.name,
    trap_set: theme.traps,
    hazard_level: hazardLevelFor(run.number),
    booby_budget: Math.max(0, boobyCountFor(run.number) - (run.level.boobies?.length ?? 0)),
    events: eventLog.since(lastLookT).slice(-EVENTS_PER_LOOK),
    habits: habits(run.forkLog, eventLog),
    // Levels 4, 8, 12...: the first look of the level carries the crack question.
    crack_due: Boolean(crackFor(run.number)) && looksThisLevel === 0,
  }, cell);
}

function history() {
  return run.looks.slice(-3).map((l) => ({ intent: l.plan.intent, built: l.applied.map((a) => a.summary), outcome: l.outcome ?? 'in progress' }));
}

async function look(now, reason) {
  looking = true;
  lastLookAt = now;
  const prev = run.looks[run.looks.length - 1];
  if (prev && !prev.outcome) prev.outcome = outcomeSince(prev);
  $('eye').classList.add('looking');
  hudClass('eye', 'closed', false);
  hudText('eye-label', 'GOD IS LOOKING');
  hudText('eye-sub', reason === 'edge' ? 'you stood at the edge' : 'through your eyes, and his');
  $('fx-look').classList.add('on');
  const epoch = levelEpoch.value;
  // A plan made for another level (the player climbed while GOD looked or
  // thought, or died) is dropped; one that lands during a pause is built as usual.
  const gone = () => (!playing && pausedAt === null) || epoch !== levelEpoch.value;
  const state = godState(now);
  lastLookT = runT();
  // An unfound hidden road (and anything in it) stays out of both captures.
  // The capture takes a few frames (capture() in render.js) and never stalls one.
  const unfound = unfoundBlocks(run.level);
  uiAfter('look-fx', 350, () => $('fx-look').classList.remove('on'));
  let views = null;
  try {
    views = await gfx.capture(player, {
      blocks: unfound,
      objects: [...enemies.list.filter((e) => unfound.has(blockAt(run.level, ...toCell(e.x, e.z)))).map((e) => e.mesh), ...hazardArt.objectsIn(unfound), ...boobyArt.hiddenObjects(unfound)],
    });
  } catch (err) {
    console.warn('GOD could not capture the view; the stand-in plans this look', err);
  }
  if (gone()) { looking = false; return; }
  if (views) {
    $('frame-player').src = views.player;
    $('frame-god').src = views.god;
    $('frames').hidden = false;
  }

  const mustOpen = state.covenant.must_open_way_up;
  // Live while the run has live looks left and the breaker allows a call.
  const underLimit = run.liveLooks < CADENCE.liveLooksPerRun;
  const live = Boolean(views) && underLimit && breaker.allowed;
  const pausesAt = pauses;
  const ask = { views, state, history: history(), live, reason: !views ? 'no_capture' : underLimit ? 'backoff' : 'look_limit' };
  let plan;
  try {
    plan = await askGod(ask);
  } catch (err) { // askGod answers every failure itself; this is the last line, so `looking` can't stick
    console.warn('GOD could not be asked; the stand-in plans this look', err);
    plan = await askGod({ ...ask, live: false, reason: 'offline' });
  }
  if (plan.source === 'live') {
    run.liveLooks++;
    console.info('GOD look tokens', plan.usage ?? plan.tokens ?? null);
  }
  let outcome = liveOutcome(plan);
  if (outcome === 'fail' && plan.reason === 'timeout' && pauses !== pausesAt) outcome = 'ignored'; // the wait spanned a pause
  breaker = nextLiveAllowed(breaker, outcome);
  if (outcome === 'fail') {
    console.info(`GOD's live call failed (${plan.reason}); the stand-in plans the next ${breaker.skip} look(s)`);
    if (!aiDownShown) {
      aiDownShown = true;
      $('ai-status').textContent = "GOD's live model isn't answering right now, so a scripted stand-in plays him (marked STAND-IN). The game keeps asking, less often, and nothing is stored.";
    }
  }
  if (gone()) { looking = false; return; }
  quipper.load(plan.lucifer_quips); // this moment's lines; missing keys fall back to the pool

  // A plan that lands during a pause is built on the pause's clock (planClock).
  const applied = executePlan(plan, now);
  const entry = {
    at: Math.round((performance.now() - run.startedAt) / 1000), level: run.number, views, plan, applied,
    reason, hpAt: player.hp, killsAt: run.killsTotal, damageAt: run.damageTaken,
    crack: state.crack_due, // the private lore note went with this look: its reasoning stays out of the recap
  };
  run.looks.push(entry);

  if (mustOpen && !run.level.wayUp) {
    // Safety valve: two earned looks without a way up (e.g. the player
    // lingers at a forced road nothing else can build past) puts it here.
    run.mustOpenLooks++;
    if (run.mustOpenLooks >= 2 && wayUpHere()) entry.applied.push({ summary: 'THE COVENANT forced a way up', ok: true });
  }

  setText('intent', plan.intent, 6500);
  // A booby trap's taunt that just landed keeps the line; the question follows it.
  const wait = tauntUntil - planClock(pausedAt);
  if (wait > 0) uiAfter('text:lucifer', wait, () => { if (epoch === levelEpoch.value) setText('lucifer', plan.lucifer_question, 9000); });
  else setText('lucifer', plan.lucifer_question, 9000);
  quietUntil = planClock(pausedAt) + (state.crack_due ? 9000 : 4000);
  $('eye').classList.remove('looking');
  hudText('eye-label', plan.source === 'live' ? 'GOD HAS DECIDED' : 'GOD HAS DECIDED · STAND-IN');
  drawMap(true);
  nextLookAt = planClock(pausedAt) + CADENCE.everyMs;
  looking = false;
}

function outcomeSince(entry) {
  const dmg = run.damageTaken - entry.damageAt;
  const kills = run.killsTotal - entry.killsAt;
  return `player took ${dmg} damage and destroyed ${kills} of your enemies; hp now ${player.hp}`;
}

// ---------- forks ----------
// Every build is a fork: two roads (or one forced road) from the player's
// room. Walking 2 cells into a road commits to it; the other road slams shut
// and vanishes. forks.js holds the rules; this is the glue to the world.

const ENEMY_TYPES = ['white', 'red', 'fox'];
const blockById = (id) => run.level.blocks.find((b) => b.id === id);
const clampCount = (n) => Math.max(1, Math.min(3, Number.isFinite(n) ? Math.round(n) : 1));

// What GOD asked to build, as a fork request. A legacy corridor/room order
// (the live model may still send one) becomes a single forced road.
function forkRequest(plan) {
  if (Array.isArray(plan.fork?.routes) && plan.fork.routes.length) return { fork: plan.fork, single: false };
  const orders = (plan.build ?? []).filter((o) => o.op === 'corridor' || o.op === 'room');
  if (!orders.length) return null;
  const first = orders.find((o) => typeof o.exit === 'string' && o.exit !== 'prev') ?? orders[0];
  const corridor = orders.find((o) => o.op === 'corridor');
  const room = orders.find((o) => o.op === 'room');
  return { fork: { routes: [{ exit: first.exit === 'prev' ? null : first.exit, length: corridor?.length, room_size: room?.size }] }, single: true };
}

// GOD's per-road extras (waiting, way_up, hazard) for each applied road: by
// exit id when GOD's exit survived repair, otherwise by position.
function routeExtras(fork, godFork) {
  const asked = Array.isArray(godFork?.routes) ? godFork.routes : [];
  const used = new Set();
  const out = fork.routes.map((r) => {
    const k = asked.findIndex((g, n) => !used.has(n) && g?.exit === r.exitId);
    if (k < 0) return null;
    used.add(k);
    return asked[k];
  });
  return out.map((x, k) => x ?? (asked[k] && !used.has(k) ? (used.add(k), asked[k]) : null));
}

// Statues in a road's room, on the far side from its door. They count toward
// the alive limits; enemies.spawn refuses past each type's maximum.
function spawnWaiting(route, waiting, now, applied) {
  const room = blockById(route.roomId);
  if (!room || !waiting.length) return;
  const [ei, ej] = room.entry.cell;
  const cells = room.cells.filter(([i, j]) => i !== ei || j !== ej)
    .sort((a, b) => Math.abs(b[0] - ei) + Math.abs(b[1] - ej) - Math.abs(a[0] - ei) - Math.abs(a[1] - ej));
  let n = 0;
  for (const w of waiting) {
    if (!ENEMY_TYPES.includes(w?.enemy)) continue;
    let placed = 0;
    for (let c = 0; c < clampCount(w.count) && n < 3; c++) {
      if (!enemies.spawn(w.enemy, cells[n % cells.length], now, { waitIn: route.roomId })) break;
      n++;
      placed++;
      run.spawnedThisLevel++;
    }
    applied.push({ summary: placed ? `${placed} ${w.enemy} waiting in ${route.roomId} (road ${route.id})` : `${w.enemy} waiting in road ${route.id}: refused, alive limit`, ok: placed > 0 });
  }
}

function onForkBuilt(fork, godFork, earned, now, applied, who) {
  const level = run.level;
  for (const r of fork.routes) {
    gfx.addBlock(level, blockById(r.corridorId), true);
    gfx.addBlock(level, blockById(r.roomId), true);
  }
  gfx.refreshBlock(level, blockById(fork.baseBlock)); // its exits connected (and maybe a wall split)
  for (const r of fork.routes) if (findExit(level, r.exitId)?.exit.hidden) gfx.setExitDisguise(r.exitId, true, { level });
  // Snapshot the road cells now: after a seal the blocks are gone from the
  // level, and enemies.removeInBlocks finds enemies by cell.
  const cells = new Map();
  for (const r of fork.routes) for (const id of [r.corridorId, r.roomId]) for (const [i, j] of blockById(id).cells) cells.set(`${i},${j}`, id);
  forkCells = { cells };

  const extras = routeExtras(fork, godFork);
  // The way up, once earned, hides behind one road (GOD's pick if he made one).
  // applyFork has already placed it if it was owed from a sealed road.
  if (earned && !level.wayUp) {
    const k = extras.findIndex((x) => x?.way_up);
    placeWayUpOnFork(level, fork, k >= 0 ? () => (k + 0.5) / fork.routes.length : Math.random);
  }
  const up = fork.routes.findIndex((r) => level.wayUp?.block === r.roomId);
  fork.wayUpRoute = up >= 0 ? fork.routes[up].id : null;
  fork.hiddenFound = false;
  fork.routes.forEach((r, k) => { r.hazard = extras[k]?.hazard ?? null; });
  const trapNotes = fork.routes.map((r, k) => placeRouteTrap(r, k === up));

  for (const [k, r] of fork.routes.entries()) {
    const c = blockById(r.corridorId);
    const tags = [r.hidden && 'hidden', k === up && 'way up', trapNotes[k]].filter(Boolean);
    applied.push({ summary: `road ${r.id} from ${r.exitId}: corridor ${c.length} + room ${blockById(r.roomId).size}×${blockById(r.roomId).size}${tags.length ? ` (${tags.join(', ')})` : ''}`, ok: true });
  }
  applied.unshift({ summary: `${who} opened fork ${fork.id} (${fork.layout.replace(/_/g, ' ')}) from ${fork.baseBlock}`, ok: true });

  // Waiting enemies never stand in the way-up road: they move to the other road.
  const waits = fork.routes.map((r, k) => (Array.isArray(extras[k]?.waiting) ? extras[k].waiting.slice() : []));
  if (up >= 0) {
    const other = fork.routes.findIndex((_, k) => k !== up);
    if (other >= 0) waits[other].push(...waits[up]);
    waits[up] = [];
  }
  fork.routes.forEach((r, k) => spawnWaiting(r, waits[k], now, applied));
  syncWayUp();
}

// GOD's trap for one road, laid in its corridor. On levels 1-2 the way-up road
// stays untrapped (the early game is fair). Returns a note for the look log.
function placeRouteTrap(route, isWayUp) {
  const want = route.hazard;
  route.hazardId = null;
  if (!want?.type) return null;
  if (isWayUp && run.number <= 2) { route.hazard = null; return `${want.type}: dropped, way up on level ${run.number}`; }
  // Only the theme's traps exist on this level: anything else becomes one of them.
  const swapped = theme.traps.includes(want.type) ? null : want.type;
  if (swapped) want.type = theme.traps[Math.floor(Math.random() * theme.traps.length)];
  // The model's level is at most this cycle's hazard level.
  want.level = trapLevel(want.level, run.number);
  const h = placeHazard(run.level, blockById(route.corridorId), { type: want.type, twist: Boolean(want.twist), level: want.level }, Math.random, theme);
  if (!h) return `${want.type}: refused, corridor too short`;
  route.hazardId = h.id;
  hazardArt.add(h, theme);
  const note = h.variant ? `${h.type} (${h.variant})` : h.type;
  return swapped ? `${note}, for ${swapped} (not in the ${theme.name} set)` : note;
}

// Take the traps of removed blocks out of the rules now, and out of the world
// after delayMs (they stay visible while a sealed road's door slams).
function removeTrapsIn(blockIds, delayMs = 0) {
  const level = run.level;
  const gone = new Set(blockIds);
  const keep = [];
  for (const h of level.hazards ?? []) {
    if (gone.has(h.corridorId)) hazardArt.remove(h.id, delayMs);
    else keep.push(h);
  }
  level.hazards = keep;
}

// A fork closed: the player walked into a road, or GOD lost patience.
function settleFork(res, by) {
  const level = run.level;
  const reduced = reducedQuery.matches;
  const { fork, chosen, sealed } = res;
  const hiddenRoute = fork.routes.find((r) => r.hidden);
  const hiddenFound = hiddenRoute ? Boolean(fork.hiddenFound) : null;
  if (sealed) {
    const sealedRoute = fork.routes.find((r) => r.exitId === sealed.exitId);
    const unseen = sealedRoute?.hidden && !fork.hiddenFound;
    // A hidden road nobody found just turns to sealed wall; a seen one slams.
    gfx.setExitDisguise(sealed.exitId, false, { instant: true });
    gfx.sealExit(level, sealed.exitId, reduced || unseen);
    for (const id of sealed.removedIds) gfx.removeBlock(id, reduced || unseen ? 0 : SLAM_MS);
    removeTrapsIn(sealed.removedIds, reduced || unseen ? 0 : SLAM_MS);
    for (const b of removeBoobiesIn(level, sealed.removedIds)) boobyArt.remove(b.id, reduced || unseen ? 0 : SLAM_MS);
    if (forkCells) enemies.removeInBlocks(forkCells, sealed.removedIds);
  }
  forkCells = null;
  // The kept road can't stay disguised: if GOD kept one the player never
  // found (or a teleport carried them past it), show it, or it plays as a wall.
  const kept = findExit(level, chosen.exitId)?.exit;
  if (kept?.hidden) {
    kept.hidden = false;
    gfx.setExitDisguise(chosen.exitId, false);
  }
  if (by === 'god') setText('intent', 'He chose for you.', 6500);
  const side = fork.layout === 'side_by_side' ? roadSide(chosen.exitId) : null;
  run.forkLog.push({
    forkId: fork.id, layout: fork.layout, chosen: chosen.id, chosen_exit: chosen.exitId, by,
    hidden_found: hiddenFound, way_up_route: fork.wayUpRoute ?? null, level: run.number, side,
  });
  // No quip here: the 12 s `hesitated` event already asked about the wait.
  if (by === 'god') logEvent({ type: 'sealed_by_god', fork: fork.id, kept: chosen.id }, null);
  else if (fork.layout !== 'forced') logEvent({ type: 'took_road', fork: fork.id, road: chosen.id, side, layout: fork.layout });
  if (res.wayUpMoved) toast('THE WAY UP WAS DOWN THE OTHER ROAD', true, 2400);
  syncWayUp();
  // Covenant: if this seal left no way forward, the next look must build.
  if (!hasWayForward(level, toCell(player.x, player.z))) forceFork = true;
  drawMap(true);
}

// Every frame while playing: hidden doors, commits and hesitation.
function tickForks(now) {
  const level = run.level;
  const fork = level.openFork;
  if (!fork) return;
  for (const r of fork.routes) {
    const exit = findExit(level, r.exitId)?.exit;
    if (!exit?.hidden) continue;
    const { di, dj } = DIRS[exit.dir];
    if (Math.hypot(player.x - (exit.cell[0] + di / 2) * CELL, player.z - (exit.cell[1] + dj / 2) * CELL) >= UNVEIL_M) continue;
    exit.hidden = false; // once, for good
    fork.hiddenFound = true;
    logEvent({ type: 'hidden_found', fork: fork.id, road: r.id });
    gfx.setExitDisguise(r.exitId, false);
    drawMap(true);
  }
  if (fork.routes.length > 1 && !fork.hesitated && now - fork.openedAt >= HESITATE_QUIP_MS) {
    fork.hesitated = true;
    logEvent({ type: 'hesitated', fork: fork.id, seconds: Math.round((now - fork.openedAt) / 1000) });
  }
  const cell = toCell(player.x, player.z);
  const res = commitIfEntered(level, cell)
    ?? (fork.routes.length > 1 && now - fork.openedAt >= HESITATION_MS ? sealByGod(level, fork, cell) : null);
  if (res) settleFork(res, res.fork.state === 'committed' ? 'player' : 'god');
}

// Draw the green pad wherever level.wayUp points (it moves when sealed away).
function syncWayUp() {
  if (run.level.wayUp === shownWayUp) return;
  shownWayUp = run.level.wayUp;
  // The way up moved beside an unfired booby trap: the trap goes (never one by the way up).
  const evict = new Set(boobiesNearWayUp(run.level));
  if (evict.size) {
    run.level.boobies = run.level.boobies.filter((b) => !evict.has(b));
    for (const b of evict) boobyArt.remove(b.id);
  }
  gfx.setWayUp(shownWayUp);
  updateLevelHud();
  drawMap(true);
}

// The Covenant's fallback: the way up appears in the player's room.
function wayUpHere() {
  if (!placeWayUpHere(run.level, toCell(player.x, player.z))) return false;
  syncWayUp();
  toast('THE COVENANT FORCES GOD’S HAND: A WAY UP', false, 2600);
  return true;
}

function executePlan(plan, lookAt = performance.now()) {
  const level = run.level;
  const applied = [];
  const now = planClock(pausedAt); // the pause's start if the plan landed during one
  const cell = toCell(player.x, player.z);
  // The way up is earned, never given early (kill quota or timeout).
  const earned = mustOpenWayUp(lookAt) && !level.wayUp;
  let fork = null;

  // All growth goes through forks, and nothing grows while a fork is open.
  const request = forkRequest(plan);
  if (request && level.openFork) applied.push({ summary: `build: refused, fork ${level.openFork.id} is still open`, ok: false, note: 'fork open' });
  else if (request) {
    const p = repairFork(level, cell, request.fork);
    fork = p && applyFork(level, request.single ? { ...p, layout: 'forced', routes: [p.routes[0]] } : p, { now });
    if (fork) onForkBuilt(fork, request.fork, earned, now, applied, 'GOD');
    else applied.push({ summary: 'fork: refused, no road fits from here', ok: false, note: 'no space' });
  }

  for (const order of plan.build ?? []) {
    if (order.op === 'way_up') {
      const res = !earned ? { ok: false, note: 'not earned yet' } : applyBuild(level, order);
      applied.push({ summary: res.ok ? `way up in ${order.block}` : `way up in ${order.block}: refused, ${res.note}`, ok: res.ok, note: res.note });
    } else if (order.op === 'seal') {
      const res = level.openFork ? { ok: false, note: 'a fork is open' } : applyBuild(level, order);
      if (res.ok && !hasWayForward(level, cell)) {
        res.sealed.state = 'potential'; // Covenant: never seal the way forward
        Object.assign(res, { ok: false, note: 'the Covenant forbids sealing the last way forward' });
      }
      applied.push({ summary: res.ok ? `seal ${order.exit}` : `seal ${order.exit}: refused, ${res.note}`, ok: res.ok, note: res.note });
      const owner = res.ok && level.blocks.find((b) => b.exits.includes(res.sealed));
      if (owner) gfx.refreshBlock(level, owner);
    }
  }

  // Covenant: build anyway when a seal left no way forward, or the way up is
  // earned and GOD placed none. If no fork fits, try again next look.
  if (!fork && !level.openFork && (forceFork || (earned && !level.wayUp))) {
    const p = planFork(level, cell);
    fork = p && applyFork(level, p, { now });
    if (fork) onForkBuilt(fork, null, earned, now, applied, 'THE COVENANT');
    else if (forceFork) applied.push({ summary: 'THE COVENANT: no road fits yet; next look tries again', ok: false });
  }
  if (fork) forceFork = false;
  if (plan.booby) placePlanBooby(plan.booby, request && fork ? fork : null, request?.fork ?? null, applied);
  // No fork could be planned: the earned way up appears where the player is.
  if (earned && !level.wayUp && !level.openFork && wayUpHere()) applied.push({ summary: 'THE COVENANT put the way up in your room', ok: true });
  syncWayUp();

  // 'new' spawns go to a road the player can see that isn't the way-up road.
  const lastNew = fork?.routes.find((r) => !findExit(level, r.exitId)?.exit.hidden && r.id !== fork.wayUpRoute)?.roomId ?? null;
  for (const s of plan.spawns ?? []) {
    const here = blockAt(level, ...toCell(player.x, player.z)) ?? 'B1';
    const block = s.block === 'new' ? lastNew ?? here : level.blocks.some((b) => b.id === s.block) ? s.block : here;
    pending.push({ type: s.enemy, block, at: now + Math.min(18, Math.max(0, s.delay_seconds)) * 1000 });
    applied.push({ summary: `${s.enemy} in ${block} after ${s.delay_seconds}s`, ok: true });
  }
  if (plan.mood) gfx.setMood(plan.mood);
  if (plan.teleport_to) {
    const block = level.blocks.find((b) => b.id === plan.teleport_to);
    if (block) {
      const tx = (block.i0 + (block.w - 1) / 2) * CELL;
      const tz = (block.j0 + (block.h - 1) / 2) * CELL;
      const safe = enemies.list.every((e) => Math.hypot(e.x - tx, e.z - tz) > 4);
      if (safe) {
        player.x = tx;
        player.z = tz;
        run.level.hazardMem = undefined; // no swept line from where the player was
        run.level.boobyMem = undefined;
        applied.push({ summary: `teleported the player to ${block.id}`, ok: true });
      } else applied.push({ summary: `teleport to ${block.id}: refused, enemies too close`, ok: false });
    }
  }
  return applied;
}

function tickGod(now) {
  if (!playing) return;
  // The 3-minute fallback: the way up appears in the player's room.
  if (!run.level.wayUp && now - run.levelStartedAt > LEVEL_TIMEOUT_MS) wayUpHere();
  if (looking) return;
  const due = now >= nextLookAt;
  const edge = nearExit && now - nearExitSince >= CADENCE.edgeLingerMs && now - lastLookAt >= CADENCE.minGapMs;
  if (due || edge) look(now, edge && !due ? 'edge' : 'rhythm');
  else {
    const s = Math.max(0, Math.ceil((nextLookAt - now) / 1000));
    hudText('eye-label', s <= 3 ? 'THE EYE IS OPENING' : 'GOD IS WATCHING');
    hudText('eye-sub', nearExit ? 'stay at the seam and he will look' : `looks in ${s}s`);
    hudClass('eye', 'closed', s > 3);
  }
  for (const p of [...pending]) {
    if (now < p.at) continue;
    pending.splice(pending.indexOf(p), 1);
    const enemy = enemies.spawn(p.type, spawnCell(run.level, p.block, player.x, player.z), now);
    if (enemy) run.spawnedThisLevel++;
  }
}

// ---------- the player ----------
// Props in room corners (themes.js roomProps, drawn by render.js) can't be
// walked through (by the player or by enemies). They stand in corner cells,
// compact beside a doorway, never in one, and clear
// of the cell's centre, so they never cut a way off; a move that ends inside
// one is refused only if it goes deeper, so nobody can be caught in one.
const propMemo = new WeakMap(); // block -> { sig, list }
function propBlockers(level, block) {
  const sig = `${level.number}|${theme.id}|${block.exits.map((e) => `${e.id}@${e.cell}`).join(',')}`;
  const have = propMemo.get(block);
  if (have?.sig === sig) return have.list;
  const list = roomProps(level, block, theme).flatMap((p) => p.blockers);
  propMemo.set(block, { sig, list });
  return list;
}
function clearOfProps(level, x0, z0, x, z, r = 0.35) {
  const id = blockAt(level, ...toCell(x, z));
  const block = id && level.blocks.find((b) => b.id === id);
  if (!block || block.kind !== 'room') return true;
  for (const c of propBlockers(level, block)) {
    const d = Math.hypot(x - c.x, z - c.z);
    if (d < c.r + r && d < Math.hypot(x0 - c.x, z0 - c.z)) return false;
  }
  return true;
}
const canWalk = (level, x0, z0, x, z) => canStand(level, x0, z0, x, z) && clearOfProps(level, x0, z0, x, z);

// Walking: the frame's move in slices of at most WALK_SLICE, each axis tried on
// its own, so the player stops within 5 cm of a wall at any frame rate and
// slides along it at a shallow angle. A step into a prop is put back on the
// prop's rim (slideOutOfCircle), so the player glides round barrels and statues.
const WALK_SLICE = 0.05;
function walk(level, dx, dz) {
  const len = Math.hypot(dx, dz);
  if (!(len > 0)) return;
  const n = Math.ceil(len / WALK_SLICE);
  for (let k = 0; k < n; k++) {
    stepTo(level, player.x + dx / n, player.z);
    stepTo(level, player.x, player.z + dz / n);
  }
}
function stepTo(level, x, z, r = 0.35) {
  const id = blockAt(level, ...toCell(x, z));
  const block = id && level.blocks.find((b) => b.id === id);
  if (block?.kind === 'room') {
    for (const c of propBlockers(level, block)) {
      // Already inside (never expected): no push-out jump; clearOfProps lets it walk out.
      if (Math.hypot(player.x - c.x, player.z - c.z) < c.r + r) continue;
      // A hair past the rim, so rounding can't leave it "deeper" for clearOfProps.
      ({ x, z } = slideOutOfCircle(x, z, c.x, c.z, c.r + r + 1e-4));
    }
  }
  if (!canWalk(level, player.x, player.z, x, z)) return false;
  player.x = x;
  player.z = z;
  return true;
}
function stopMoving() { vel.f = 0; vel.s = 0; vel.turn = 0; }
const settle = (v, target) => (target === 0 && Math.abs(v) < 1e-3 ? 0 : v);

const LOCK_EASE_MS = 300;
let lockFrom = null; // { at, yaw, pitch } where the view was when a forced reveal took it
function updatePlayer(dt, now) {
  if (falling) { tickFall(now); return; }
  const frozen = enemies.frozen(now);
  const prevX = player.x;
  const prevZ = player.z;
  if (frozen) stopMoving(); // a freeze is a hard stop
  else {
    // Eased speeds (input.js smoothVel: ~60 ms to speed up, ~80 ms to stop).
    const turnTo = (Number(keys.has('tl')) - Number(keys.has('tr'))) * TURN_RATE;
    vel.turn = settle(smoothVel(vel.turn, turnTo, dt), turnTo);
    player.yaw += vel.turn * dt;
    // Keys and the joystick add up; diagonals are no faster.
    let f = Number(keys.has('f')) - Number(keys.has('b')) - stick.y;
    let s = Number(keys.has('r')) - Number(keys.has('l')) + stick.x;
    const len = Math.hypot(f, s);
    if (len > 1) { f /= len; s /= len; }
    vel.f = settle(smoothVel(vel.f, f * PLAYER_SPEED, dt), f);
    vel.s = settle(smoothVel(vel.s, s * PLAYER_SPEED, dt), s);
    const sin = Math.sin(player.yaw);
    const cos = Math.cos(player.yaw);
    walk(run.level, (-sin * vel.f + cos * vel.s) * dt, (-cos * vel.f - sin * vel.s) * dt);
  }
  if (fling) tickFling(dt);
  const { landed, jumped } = stepMotion(motion, dt, now, { frozen });
  if (landed && !reducedQuery.matches) dipStartedAt = now;
  if (jumped) {
    const early = earlyJump(run.level, player.x, player.z, prevX, prevZ);
    if (early) logEvent({ type: 'jumped_early', hazard: early });
  }

  // Lingering at an unbuilt exit makes GOD look sooner.
  const exits = openExits(run.level);
  const close = exits.find((e) => {
    const { di, dj } = DIRS[e.dir];
    const ex = e.cell[0] * CELL + di * CELL / 2;
    const ez = e.cell[1] * CELL + dj * CELL / 2;
    return Math.hypot(player.x - ex, player.z - ez) < 2.2;
  }) ?? null;
  if (close?.id !== nearExit?.id) nearExitSince = now;
  nearExit = close;

  tickForks(now);
  tickHazards(dt, now);
  if (!playing) return; // a trap killed the player
  tickBooby(dt, now);
  if (!playing || falling) return; // a booby trap killed the player, or opened under them

  // The run's first red reveal holds the view on the angel's face: a 0.3 s
  // smoothstep from where the player was looking (timed from the reveal's
  // start, so a slow frame can't leave it short), then locked until the hands
  // are down. The player is frozen meanwhile, so nothing fights it.
  const lock = enemies.lookLock();
  if (lock) {
    if (lockFrom?.at !== lock.at) lockFrom = { at: lock.at, yaw: player.yaw, pitch: player.pitch };
    const dx = lock.x - player.x;
    const dz = lock.z - player.z;
    const yaw = Math.atan2(-dx, -dz);
    const pitch = THREE.MathUtils.clamp(Math.atan2(lock.y - (1.7 + motion.y), Math.hypot(dx, dz)), -0.8, 0.8);
    const t = reducedQuery.matches ? 1 : Math.min(1, Math.max(0, (now - lock.at) / LOCK_EASE_MS));
    const k = t * t * (3 - 2 * t);
    player.yaw = lockFrom.yaw + Math.atan2(Math.sin(yaw - lockFrom.yaw), Math.cos(yaw - lockFrom.yaw)) * k;
    player.pitch = lockFrom.pitch + (pitch - lockFrom.pitch) * k;
  } else lockFrom = null;

  const dipT = (now - dipStartedAt) / DIP_MS;
  const dip = dipT >= 0 && dipT < 1 ? DIP_M * Math.sin(Math.PI * dipT) : 0;
  camera.position.set(player.x, 1.7 + motion.y - dip, player.z);
  camera.rotation.set(player.pitch, player.yaw, 0);
  if (now < shakeUntil && !reducedQuery.matches) {
    const k = (shakeUntil - now) / 450;
    camera.position.x += Math.sin(now * 0.09) * 0.06 * k;
    camera.position.y += Math.sin(now * 0.13 + 1) * 0.05 * k;
    camera.rotation.z = Math.sin(now * 0.07) * 0.015 * k;
  }

  if (run.level.wayUp) {
    const wx = run.level.wayUp.i * CELL;
    const wz = run.level.wayUp.j * CELL;
    if (Math.hypot(player.x - wx, player.z - wz) < 1.3) ascend();
  }
}

// Traps act on the player only (enemies are immune). Damage is taken once,
// through applyDamage (the Covenant's once-per-level spare); a push goes
// through canStand like walking, so it never carries the player through a wall.
const PUSH_SLICE = 0.25; // metres: a 1 m knockback stops at a wall instead of being refused
function tickHazards(dt, now) {
  const level = run.level;
  const out = stepHazards(level, player, motion, dt, now);
  for (const e of out.events) logEvent(e);
  hazardDebt += out.damage;
  const whole = Math.floor(hazardDebt + 1e-6);
  let spared = false;
  if (whole > 0) {
    hazardDebt = Math.max(0, hazardDebt - whole);
    const before = player.hp;
    ({ spared } = applyDamage(player, whole));
    run.damageTaken += before - player.hp;
    flash($('fx-hurt'));
    gfx.post.pulse('damage');
    updateHp();
    if (spared) toast('The Covenant spares you. Once.', false, 2600);
    if (player.hp <= 0) { die(); return; }
  }
  if (out.fell) {
    // Wake up at the corridor's entrance (or the fork room's door), grounded.
    const [i, j] = respawnPoint(level, out.fell);
    rearmTiles(out.fell);
    player.x = i * CELL;
    player.z = j * CELL;
    Object.assign(motion, createMotion());
    stopMoving();
    level.hazardMem = undefined;
    level.boobyMem = undefined;
    hazardDebt = 0;
    if (!reducedQuery.matches) flash($('fx-look'));
    if (!spared) toast('YOU FELL. YOU WAKE WHERE THE ROAD BEGAN.', true, 1800); // the spare's words win
    return;
  }
  const len = Math.hypot(out.push.x, out.push.z);
  if (len > 0) {
    const n = Math.ceil(len / PUSH_SLICE);
    const sx = out.push.x / n;
    const sz = out.push.z / n;
    for (let k = 0; k < n; k++) {
      if (canWalk(level, player.x, player.z, player.x + sx, player.z)) player.x += sx;
      if (canWalk(level, player.x, player.z, player.x, player.z + sz)) player.z += sz;
    }
    // The rules remember where the player ended up, not where the push began.
    level.hazardMem = { x: player.x, z: player.z, known: true };
  }
}

// ---------- booby traps ----------
// GOD's booby trap from a plan: on a road of the fork he just built ('A'/'B'),
// in the player's room ('room', from level 3; never the start room before
// that), or a block id. An unknown or unfitting kind is repaired to another
// that fits; the level's budget (boobyCountFor) is never exceeded.
function placePlanBooby(want, fork, godFork, applied) {
  const level = run.level;
  if (!want || typeof want !== 'object') return;
  if (level.boobies.length >= boobyCountFor(run.number)) { applied.push({ summary: 'booby trap: refused, this level has its share', ok: false }); return; }
  let where = null;
  // GOD's 'A'/'B' name his roads; repair may reorder them, so match by exit like the hazards do.
  let route = null;
  if (fork && (want.where === 'A' || want.where === 'B')) {
    const asked = Array.isArray(godFork?.routes) ? godFork.routes.find((g) => g?.id === want.where) : null;
    const k = asked ? routeExtras(fork, godFork).indexOf(asked) : -1;
    route = k >= 0 ? fork.routes[k] : fork.routes.find((r) => r.id === want.where) ?? null;
  }
  if (route) where = [route.corridorId, route.roomId];
  else if (want.where === 'room') {
    const here = blockAt(level, ...toCell(player.x, player.z));
    if (here && (run.number >= 3 || here !== 'B1')) where = [here];
  } else if (typeof want.where === 'string' && level.blocks.some((b) => b.id === want.where)) where = [want.where];
  if (!where) { applied.push({ summary: `booby trap at ${want.where}: refused, no such place`, ok: false }); return; }
  const first = BOOBY_TYPES.includes(want.type) ? want.type : null;
  const others = BOOBY_TYPES.filter((t) => t !== first).sort(() => Math.random() - 0.5);
  for (const type of first ? [first, ...others] : others) {
    const b = placeBooby(level, { type, where, avoid: [toCell(player.x, player.z)] }, Math.random, theme);
    if (!b) continue;
    boobyArt.add(b, run.boobySeen);
    const swapped = first && type !== first ? `, for ${first} (no place for it)` : '';
    applied.push({ summary: `a hidden ${type.replace('_', ' ')} in ${b.blockId}${swapped}`, ok: true });
    return;
  }
  applied.push({ summary: `booby trap ${want.type}: refused, nowhere fits`, ok: false });
}

function tickBooby(dt, now) {
  const level = run.level;
  const out = stepBooby(level, player, motion, dt, now, { wayUp: level.wayUp, aliveCounts: aliveCounts(), limits: ALIVE_LIMITS });
  for (const e of out.events) {
    run.boobySeen.add(e.kind);
    logEvent(e, null);
    taunt(e);
  }
  if (out.events.length) drawMap(true); // a fired decoy leaves the map
  // The seal goes first: a fall or a death below returns early.
  if (out.seal) {
    const res = applySeal(level, out.seal.exitId);
    if (res) {
      gfx.sealExit(level, out.seal.exitId, reducedQuery.matches);
      shakeUntil = now + SLAM_MS + 450;
      if (!hasWayForward(level, toCell(player.x, player.z))) forceFork = true; // never expected: placement and firing check it
      drawMap(true);
    } else console.warn('booby: ceiling drop fired but no exit to seal', out.seal.exitId);
  }
  let spared = false;
  if (out.damage > 0) {
    const before = player.hp;
    ({ spared } = applyDamage(player, out.damage));
    run.damageTaken += before - player.hp;
    flash($('fx-hurt'));
    gfx.post.pulse('damage');
    updateHp();
    if (spared) toast('The Covenant spares you. Once.', false, 2600);
    if (player.hp <= 0) { die(); return; }
  }
  if (out.respawnAt) { startFall(out.respawnAt, now, spared); return; }
  if (out.push.x || out.push.z) {
    fling = { x: out.push.x, z: out.push.z, left: 1 };
    motion.vy = Math.max(motion.vy, out.push.y);
    motion.grounded = false;
    if (!reducedQuery.matches) flash($('fx-look'));
  }
  if (out.wake) {
    const b = out.events.find((e) => e.kind === 'decoy_up');
    const room = level.boobies.find((x) => x.id === b?.id)?.blockId ?? blockAt(level, ...toCell(player.x, player.z));
    const enemy = enemies.spawn(out.wake.type, spawnCell(level, room, player.x, player.z), now);
    if (enemy) run.spawnedThisLevel++;
  }
}

// Lucifer's taunt lands with the trap: it jumps the 6 s gap and talks over a
// look's question. One time in three GOD gloats on the red line a beat later.
function taunt(e) {
  const key = quipKeyFor(e);
  if (!key || !playing) return;
  const now = performance.now();
  const line = quipper.say(key, now, { force: true });
  if (line) { setText('lucifer', line, QUIP_MS + 1500); tauntUntil = now + 3000; }
  quietUntil = Math.max(quietUntil, now + 3000); // the punchline isn't talked over
  const gloats = e.kind === 'darts' && e.hit === false ? null : GOD_GLOATS[e.kind];
  if (gloats && Math.random() < 1 / 3) later(() => setText('intent', gloats[Math.floor(Math.random() * gloats.length)], 4500), 1300);
}

// Through the hatch: the view drops into the shaft and goes dark, then you
// wake on the door cell. Reduced motion: you simply wake there.
function startFall(cell, now, spared) {
  const level = run.level;
  clearInput();
  stopMoving();
  fling = null;
  const b = level.boobies.find((x) => x.type === 'trapdoor' && x.state.firedAt === now);
  const hx = b ? b.cell[0] * CELL : player.x;
  const hz = b ? b.cell[1] * CELL : player.z;
  falling = { at: now, x: player.x, z: player.z, hx, hz, cell, spared };
  if (reducedQuery.matches) { endFall(); return; }
  uiAfter('fall-dark', 260, () => $('fx-look').classList.add('on'));
}
function tickFall(now) {
  const f = falling;
  const t = (now - f.at) / tuning.fallMs;
  if (t >= 1) { endFall(); return; }
  const pull = Math.min(1, t * 2.5); // slide to the middle of the hole as you go
  camera.position.set(f.x + (f.hx - f.x) * pull * 0.6, 1.7 - 4.2 * t * t, f.z + (f.hz - f.z) * pull * 0.6);
  camera.rotation.set(player.pitch + 0.55 * t, player.yaw, 0.12 * Math.sin(t * 3));
}
function endFall() {
  const f = falling;
  falling = null;
  const level = run.level;
  player.x = f.cell[0] * CELL;
  player.z = f.cell[1] * CELL;
  Object.assign(motion, createMotion());
  level.hazardMem = undefined;
  level.boobyMem = undefined;
  camera.position.set(player.x, 1.7, player.z);
  camera.rotation.set(player.pitch, player.yaw, 0);
  uiTimers.delete('fall-dark');
  uiAfter('fall-dark', 180, () => $('fx-look').classList.remove('on'));
  claws.clear();
  if (!f.spared) toast('THE FLOOR OPENED. YOU WAKE BY THE DOOR.', true, 2000);
}

// A spring's throw: the rest of its 2.5 m each frame of the hop, through the
// same wall-safe slices as a saw's knockback.
function tickFling(dt) {
  const level = run.level;
  const step = Math.min(fling.left, dt / FLING_S);
  fling.left -= step;
  pushPlayer(level, fling.x * step, fling.z * step);
  if (fling.left <= 1e-6) fling = null;
  // hazardMem is left alone: the hazard sweep runs from last frame to here, over the thrown path.
  if (level.boobyMem) Object.assign(level.boobyMem, { x: player.x, z: player.z });
}
function pushPlayer(level, px, pz) {
  const len = Math.hypot(px, pz);
  if (!(len > 0)) return;
  const n = Math.ceil(len / PUSH_SLICE);
  for (let k = 0; k < n; k++) {
    if (canWalk(level, player.x, player.z, player.x + px / n, player.z)) player.x += px / n;
    if (canWalk(level, player.x, player.z, player.x, player.z + pz / n)) player.z += pz / n;
  }
}

function strike() {
  const now = performance.now();
  if (!playing || now - lastStrike < STRIKE_COOLDOWN || enemies.frozen(now)) return;
  lastStrike = now;
  const hit = enemies.strike(camera);
  const cross = document.querySelector('.crosshair');
  cross.classList.add('hit');
  uiAfter('crosshair', 120, () => cross.classList.remove('hit'));
  if (hit) drawMap(false);
}

// ---------- Lucifer between looks ----------
// Every event goes in the log (GOD reads it at his next look); the ones with
// a quip key make Lucifer speak at once, at most one line per 6 s (quipper).
// Quips are spoken synchronously from the frame that saw the event, never
// from a timer, so nothing from an old level can speak on a new one.
const runT = () => Math.round((performance.now() - run.startedAt) / 100) / 10;
function logEvent(e, key = quipKeyFor(e)) {
  const ev = { t: runT(), ...e };
  if (ev.hazard && typeof ev.hazard === 'object') {
    const h = ev.hazard;
    ev.hazard = h.type;
    if (h.variant) ev.variant = h.variant;
  }
  eventLog.push(ev);
  if (key) quip(key);
  return ev;
}
function quip(key) {
  const now = performance.now();
  if (!playing || now < quietUntil) return null;
  const line = quipper.say(key, now);
  if (line) setText('lucifer', line, QUIP_MS); // textContent, never HTML
  return line;
}

// ---------- HUD ----------
// Per-frame HUD writes go through these: the DOM is touched only on a change
// (setting textContent replaces the text node even when it's the same string).
const hudLast = new Map();
function hudText(id, text) {
  if (hudLast.get(id) === text) return;
  hudLast.set(id, text);
  $(id).textContent = text;
}
function hudClass(id, cls, on) {
  const k = `${id}.${cls}`;
  if (hudLast.get(k) === on) return;
  hudLast.set(k, on);
  $(id).classList.toggle(cls, on);
}

function setText(id, text, ms) {
  const el = $(id);
  uiTimers.delete(`text:${id}`);
  if (!text) { el.classList.remove('on'); return; }
  el.textContent = text;
  el.classList.add('on');
  if (ms) uiAfter(`text:${id}`, ms, () => el.classList.remove('on'));
}
function toast(text, warn, ms) {
  const el = $('toast');
  el.textContent = text;
  el.classList.toggle('warn', Boolean(warn));
  el.hidden = false;
  uiAfter('toast', ms, () => (el.hidden = true));
}
function flash(el) {
  el.classList.add('on');
  uiAfter(`flash:${el.id}`, 140, () => el.classList.remove('on'));
}
function updateHp() {
  $('hp-bar').style.width = `${player.hp}%`;
  $('hp-num').textContent = String(player.hp);
}

const SVG = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function bounds(level, skip = new Set()) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const b of level.blocks) {
    if (skip.has(b.id)) continue;
    x0 = Math.min(x0, b.i0); x1 = Math.max(x1, b.i0 + b.w);
    z0 = Math.min(z0, b.j0); z1 = Math.max(z1, b.j0 + b.h);
  }
  const size = Math.max(x1 - x0, z1 - z0, 7) + 2;
  return [(x0 + x1) / 2 - size / 2 - 0.5, (z0 + z1) / 2 - size / 2 - 0.5, size];
}

function drawLevelInto(svg, level, now, withLive) {
  svg.replaceChildren();
  const skip = withLive ? unfoundBlocks(level) : new Set(); // the recap shows everything
  const [vx, vz, size] = bounds(level, skip);
  svg.setAttribute('viewBox', `${vx} ${vz} ${size} ${size}`);
  for (const b of level.blocks) {
    if (skip.has(b.id)) continue;
    const fresh = now - b.bornAt < 2500;
    svg.append(svgEl('rect', { x: b.i0 - 0.5, y: b.j0 - 0.5, width: b.w, height: b.h, class: `m-block ${b.kind}${fresh ? ' new' : ''}` }));
    for (const e of b.exits) {
      const { di, dj } = DIRS[e.dir];
      const ex = e.cell[0] + di * 0.5;
      const ez = e.cell[1] + dj * 0.5;
      if (e.state === 'potential' && !e.hidden) svg.append(svgEl('circle', { cx: ex, cy: ez, r: 0.22, class: 'm-exit' }));
      if (e.state === 'sealed') svg.append(svgEl('line', { x1: ex - (dj ? 0.45 : 0), y1: ez - (di ? 0.45 : 0), x2: ex + (dj ? 0.45 : 0), y2: ez + (di ? 0.45 : 0), class: 'm-sealed' }));
    }
  }
  if (level.wayUp && !skip.has(level.wayUp.block)) svg.append(svgEl('rect', { x: level.wayUp.i - 0.35, y: level.wayUp.j - 0.35, width: 0.7, height: 0.7, class: 'm-up' }));
  // An unfired decoy is a way up as far as the map knows (the map never gives a trap away).
  if (withLive) for (const b of level.boobies ?? []) if (b.type === 'decoy_up' && !b.state.fired && !skip.has(b.blockId)) svg.append(svgEl('rect', { x: b.cell[0] - 0.35, y: b.cell[1] - 0.35, width: 0.7, height: 0.7, class: 'm-up' }));
  if (withLive) {
    const enemyLayer = svgEl('g', { id: 'm-enemies' });
    svg.append(enemyLayer);
    svg.append(svgEl('polygon', { id: 'm-player', points: '0,-0.45 0.3,0.3 0,0.15 -0.3,0.3', class: 'm-player' }));
  }
}

// The minimap: the player and enemy dots move 10 times a second, in place
// (pooled circles, cached element refs). The level is redrawn only when it
// changed: drawMap(true) where the game changes it, a cheap signature of what
// the map shows (a missed case), and when a new block's highlight runs out.
const MAP_MS = 100;
let mapDirty = true;
let mapAt = -Infinity;
let mapSig = '';
let mapFreshUntil = Infinity;
let mapRefs = null; // { player, layer, dots: [{ el, cx, cy, cls, on }], transform }
function drawMap(force) {
  if (force) mapDirty = true;
}
// M (or a tap on the map, the way phones enlarge it) toggles the big map.
function toggleMap() { document.querySelector('.minimap').classList.toggle('big'); }
document.querySelector('.minimap').addEventListener('click', toggleMap);
function mapSignature(level) {
  let s = `${level.blocks.length}|${level.wayUp ? `${level.wayUp.i},${level.wayUp.j}` : '-'}|`;
  for (const b of level.blocks) for (const e of b.exits) s += e.state[0] + (e.hidden ? 'h' : '');
  for (const b of level.boobies ?? []) if (b.type === 'decoy_up') s += b.state.fired ? 'F' : 'u';
  return s;
}
function setAttr(el, name, value, have) {
  if (have === value) return value;
  el.setAttribute(name, value);
  return value;
}
function updateMap(now) {
  if (!mapDirty && now - mapAt < MAP_MS) return;
  mapAt = now;
  const level = run.level;
  const sig = mapSignature(level);
  if (sig !== mapSig || now >= mapFreshUntil) mapDirty = true;
  if (mapDirty) {
    const svg = $('minimap');
    drawLevelInto(svg, level, now, true);
    const count = level.blocks.length - unfoundBlocks(level).size;
    hudText('map-count', `${count} BLOCK${count === 1 ? '' : 'S'}`);
    mapSig = sig;
    mapFreshUntil = Math.min(Infinity, ...level.blocks.map((b) => b.bornAt + 2500).filter((t) => t > now));
    mapRefs = { player: svg.querySelector('#m-player'), layer: svg.querySelector('#m-enemies'), dots: [], transform: null };
    mapDirty = false;
  }
  const refs = mapRefs;
  if (!refs?.player || !refs.layer) return;
  const r2 = (v) => Math.round(v * 100) / 100;
  refs.transform = setAttr(refs.player, 'transform', `translate(${r2(player.x / CELL)} ${r2(player.z / CELL)}) rotate(${Math.round((-player.yaw * 180) / Math.PI)})`, refs.transform);
  const skip = unfoundBlocks(level);
  let n = 0;
  for (const e of enemies.list) {
    if (skip.size && skip.has(blockAt(level, ...toCell(e.x, e.z)))) continue;
    let dot = refs.dots[n];
    if (!dot) {
      dot = { el: svgEl('circle', { r: 0.28 }), cx: null, cy: null, cls: null, on: true };
      refs.layer.append(dot.el);
      refs.dots.push(dot);
    }
    dot.cx = setAttr(dot.el, 'cx', String(r2(e.x / CELL)), dot.cx);
    dot.cy = setAttr(dot.el, 'cy', String(r2(e.z / CELL)), dot.cy);
    dot.cls = setAttr(dot.el, 'class', e.type === 'fox' ? 'm-fox' : 'm-enemy', dot.cls);
    if (!dot.on) { dot.el.style.display = ''; dot.on = true; }
    n++;
  }
  for (let k = n; k < refs.dots.length; k++) {
    const dot = refs.dots[k];
    if (dot.on) { dot.el.style.display = 'none'; dot.on = false; }
  }
}

function showRecap() {
  const seconds = Math.round((performance.now() - run.startedAt) / 1000);
  const live = run.looks.filter((l) => l.plan.source === 'live').length;
  const built = run.looks.reduce((n, l) => n + l.applied.filter((a) => a.ok && /room|corridor/.test(a.summary)).length, 0);
  $('recap-stats').replaceChildren(
    ...[[run.highest, 'HIGHEST LEVEL'], [run.best, 'YOUR BEST'], [run.looks.length, 'TIMES GOD LOOKED'], [live, 'LIVE AI DECISIONS'], [built + run.highest, 'BLOCKS GOD BUILT'], [run.killsTotal, 'ENEMIES DESTROYED'], [`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, 'SURVIVED']]
      .map(([v, label]) => { const d = document.createElement('div'); d.className = 'stat'; d.innerHTML = `<b></b><span></span>`; d.querySelector('b').textContent = v; d.querySelector('span').textContent = label; return d; }),
  );
  drawLevelInto($('recap-map'), run.level, Infinity, false);
  const items = run.looks.map((l, k) => {
    const li = document.createElement('li');
    li.className = 'look';
    li.innerHTML = `
      <figure><img alt="Your view"><figcaption>YOUR EYES</figcaption></figure>
      <figure><img alt="GOD's view"><figcaption>GOD'S EYE</figcaption></figure>
      <div class="look-body">
        <p class="look-meta"></p>
        <p class="look-intent"></p>
        <p class="look-luc"></p>
        <p class="look-orders"></p>
        <details><summary>GOD's reasoning and raw plan</summary><p class="look-why"></p><pre></pre></details>
      </div>`;
    const [a, b] = li.querySelectorAll('img');
    // A look whose capture failed has no pictures: no empty (broken) image boxes.
    if (l.views?.player) a.src = l.views.player; else a.closest('figure').hidden = true;
    if (l.views?.god) b.src = l.views.god; else b.closest('figure').hidden = true;
    const meta = li.querySelector('.look-meta');
    meta.textContent = `LOOK ${k + 1} · LEVEL ${l.level} · ${l.at}s · HP ${l.hpAt}${l.reason === 'edge' ? ' · YOU STOOD AT THE EDGE' : ''}`;
    const badge = document.createElement('span');
    badge.className = `badge ${l.plan.source}`;
    badge.textContent = l.plan.source === 'live' ? 'LIVE' : 'STAND-IN';
    meta.append(badge);
    li.querySelector('.look-intent').textContent = `GOD — ${l.plan.intent}`;
    li.querySelector('.look-luc').textContent = `LUCIFER — ${l.plan.lucifer_question}`;
    li.querySelector('.look-orders').textContent = l.applied.length ? l.applied.map((x) => `→ ${x.summary}`).join('\n') : '→ GOD built nothing and made it wait';
    li.querySelector('.look-orders').style.whiteSpace = 'pre-line';
    // A crack look's reasoning may brush the lore the note says never to explain: withheld.
    const why = l.crack && l.plan.source === 'live' ? 'GOD keeps this look’s reasoning to himself.' : l.plan.reasoning ?? '';
    li.querySelector('.look-why').textContent = why;
    const { views, ok, reason, ...raw } = l.plan; // capture data and the call's bookkeeping aren't GOD's plan
    if (l.crack && l.plan.source === 'live') raw.reasoning = '(withheld)';
    li.querySelector('pre').textContent = JSON.stringify(raw, null, 2);
    return li;
  });
  $('timeline').replaceChildren(...items);
  $('recap').hidden = false;
  $('recap').scrollTop = 0;
  $('again').focus();
}

// ---------- input ----------
// Desktop looks through pointer lock: click the view to capture the mouse, Esc
// releases it and pauses behind "click to resume". A page that can't lock (an
// iframe without allow-pointer-lock, an old browser) falls back to drag-look.
// Touch drags to look (one finger, tracked by id) and moves with a joystick
// (touchOnly: see the top, it also picks the starting quality).
const view = $('view');
const LOOK_YAW = 0.004; // rad per px
const LOOK_PITCH = 0.003;
const menuOpen = () => !$('intro').classList.contains('gone');

// Mouse or finger motion turns the view, unless the player is frozen or the
// forced reveal holds the camera. Motion while held is dropped, never saved
// up, so the view carries on from where it is when the hold ends (no snap).
function applyLook(dx, dy) {
  if (!playing) return;
  const now = performance.now();
  if (enemies.frozen(now) || enemies.lookLock()) return;
  player.yaw -= dx * LOOK_YAW;
  player.pitch = THREE.MathUtils.clamp(player.pitch - dy * LOOK_PITCH, -0.8, 0.8);
}

// Anything that can swallow a keyup (a context menu, Cmd held on macOS, a
// hidden tab, losing the lock) lets go of every held key and the joystick.
function clearInput() {
  keys.clear();
  endStick();
  lookId = null;
}

// ---- pause ----
// Every game clock that counts toward something moves on by the pause, so a
// pause never spends a freeze, a reveal, GOD's countdown or a pending spawn.
function shiftClocks(ms) {
  if (!(ms > 0)) return;
  enemies.shift(ms);
  if (lockFrom) lockFrom.at += ms; // the reveal's camera ease is keyed and timed by its start
  nextLookAt += ms;
  lastLookAt += ms;
  nearExitSince += ms;
  run.levelStartedAt += ms;
  quietUntil += ms;
  tauntUntil += ms;
  dipStartedAt += ms;
  shakeUntil += ms;
  for (const p of pending) p.at += ms;
  if (run.level?.openFork) run.level.openFork.openedAt += ms;
  if (falling) falling.at += ms;
  for (const t of uiTimers.values()) t.at += ms;
  shiftHazards(run.level, ms); // a dropping tile's 0.4 s warning, a saw's grace
  shiftBoobies(run.level, ms); // a dart plate's 0.25 s click, re-arms, a fired trap's sequence
}
function pauseGame(now, overlay) {
  if (!playing) return;
  pauses++;
  playing = false;
  pausedAt = now;
  clearInput();
  stopMoving();
  if (overlay) $('resume').hidden = false;
}
function resumeGame(now) {
  $('resume').hidden = true;
  if (pausedAt === null) return;
  shiftClocks(now - pausedAt);
  pausedAt = null;
  lastFrame = now; // no catch-up step for the paused time
  monitorReset(monitor, now); // nor does auto quality judge the first frames back
  playing = true;
}

// ---- pointer lock ----
let locked = false;
let lockWorks = null; // null: not settled; true: a lock was granted once; false: this page can't lock (drag-look)
let lockRefusals = 0; // refusals in a row before any lock was granted
let lockPending = false;
let lockByPromise = false; // this browser answers requestPointerLock with a promise
let skipLockMoves = 0; // the first move after locking can carry a huge jump
const canLock = () => !touchOnly && typeof view.requestPointerLock === 'function' && lockWorks !== false;
function requestLock() {
  if (!canLock() || locked || lockPending) return;
  lockPending = true;
  const ask = (opts) => { try { return view.requestPointerLock(opts); } catch (err) { return Promise.reject(err); } };
  const p = ask({ unadjustedMovement: true }); // raw mouse input where the platform has it
  lockByPromise = Boolean(p && typeof p.then === 'function');
  if (!lockByPromise) return; // older browsers answer with pointerlockchange / pointerlockerror
  p.catch((err) => (err?.name === 'NotSupportedError' ? ask() : Promise.reject(err)))
    .catch(lockRefused);
}
// One refusal may be a fluke (a click the browser didn't count as a gesture,
// Chrome's pause of about a second after Esc): the next click tries again.
// Drag-look takes over only when this page can't lock: a WrongDocumentError
// (an iframe without allow-pointer-lock), no lock even without raw input, or
// two refusals in a row before any lock was granted. Once a lock has worked it
// is never given up.
const LOCK_IMPOSSIBLE = new Set(['WrongDocumentError', 'NotSupportedError']);
function lockRefused(err) {
  lockPending = false;
  if (lockWorks !== true) {
    lockRefusals++;
    if (LOCK_IMPOSSIBLE.has(err?.name) || lockRefusals >= 2) {
      lockWorks = false;
      document.body.classList.add('drag-look');
      $('look-how').textContent = 'DRAG';
    }
  }
  // The overlay stays up for another click unless the page can't lock at all.
  if (!$('resume').hidden && lockWorks === false) resumeGame(performance.now());
}
document.addEventListener('pointerlockerror', () => { if (lockPending && !lockByPromise) lockRefused(); });
document.addEventListener('pointerlockchange', () => {
  lockPending = false;
  clearInput();
  if (document.pointerLockElement === view) {
    locked = true;
    lockWorks = true;
    lockRefusals = 0;
    skipLockMoves = 1;
    document.body.classList.remove('drag-look');
    if (pausedAt !== null && !menuOpen()) resumeGame(performance.now()); // the resume overlay's click
    return;
  }
  locked = false;
  if (playing) pauseGame(performance.now(), true); // Esc, alt-tab, or the browser took it back
});
$('resume').textContent = touchOnly ? 'TAP TO RESUME' : 'CLICK TO RESUME';
$('resume').addEventListener('click', (e) => {
  if (pausedAt === null) { $('resume').hidden = true; return; }
  // Resumes when the lock lands; still locked (a tab hidden and back) or no lock: at once.
  if (canLock() && !locked && e.pointerType !== 'touch') requestLock();
  else resumeGame(performance.now());
});

// ---- keys ----
// Bound on e.code (input.js), so WASD is where it should be on any layout.
addEventListener('keydown', (e) => {
  if (e.key === 'Meta') { keys.clear(); return; }
  const k = keyFromCode(e.code);
  if (!k || e.metaKey || e.ctrlKey) return; // browser shortcuts; Cmd also swallows keyups
  if (k === 'map') { if (!menuOpen() && $('recap').hidden) toggleMap(); return; } // not behind the intro or the recap
  if (!playing) return;
  if (k === 'jump' || k === 'strike') {
    // A focused button, link or field keeps Space and Enter for itself.
    if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) return;
    e.preventDefault();
    if (e.repeat) return;
    if (k === 'jump') queueJump(motion, performance.now());
    else strike();
    return;
  }
  e.preventDefault();
  keys.add(k);
});
addEventListener('keyup', (e) => {
  if (e.key === 'Meta') { keys.clear(); return; }
  const k = keyFromCode(e.code);
  if (k) keys.delete(k);
});
addEventListener('blur', clearInput);
// A context menu can swallow the keyup of a held key, so it lets go of the
// keys, and only the keys. Android fires contextmenu for a finger held still
// for about half a second (a thumb resting on the stick, a look finger
// pausing): that must never drop a finger, so touch is left alone entirely.
addEventListener('contextmenu', (e) => {
  if (touchOnly || e.pointerType === 'touch' || e.pointerType === 'pen') return;
  keys.clear();
});
for (const el of [view, document.querySelector('.touch')]) el.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  clearInput();
  pauseGame(performance.now(), true);
});

// ---- look: pointer lock (mouse) or drag (touch, or a page that can't lock) ----
let lookId = null; // the one pointer that drags the view
let moved = 0, lastX = 0, lastY = 0;
view.addEventListener('pointerdown', (e) => {
  if (!playing) return;
  if (e.pointerType === 'mouse' && canLock()) {
    if (locked) { if (e.button === 0) strike(); } // locked: a click is a strike
    else requestLock(); // the click that captures the mouse never strikes
    return;
  }
  if (lookId !== null) return; // another finger already looks
  lookId = e.pointerId;
  moved = 0;
  lastX = e.clientX;
  lastY = e.clientY;
  view.setPointerCapture(e.pointerId);
});
view.addEventListener('pointermove', (e) => {
  if (locked) {
    if (skipLockMoves > 0) { skipLockMoves--; return; }
    const [dx, dy] = clampLook(e.movementX, e.movementY);
    applyLook(dx, dy);
    return;
  }
  if (e.pointerId !== lookId) return;
  // The last position is kept even while the look is held, so the first
  // move after a freeze is one event's worth, not everything since (C1).
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  moved += Math.abs(dx) + Math.abs(dy);
  applyLook(dx, dy);
});
view.addEventListener('pointerup', (e) => {
  if (e.pointerId !== lookId) return;
  lookId = null;
  if (moved < 6 && e.pointerType === 'mouse') strike(); // drag-look fallback: a still click strikes
});
for (const t of ['pointercancel', 'lostpointercapture']) view.addEventListener(t, (e) => { if (e.pointerId === lookId) lookId = null; });

// ---- touch: joystick, jump, strike ----
// The joystick's centre is where the thumb lands; the thumb's offset (dead
// zone 15%, full speed at STICK_R) is analog forward/strafe for updatePlayer.
const STICK_R = 48; // px
const stickEl = $('stick');
const stickBase = stickEl.querySelector('.stick-base');
const stickKnob = stickEl.querySelector('.stick-knob');
let stickId = null, stickX0 = 0, stickY0 = 0;
function endStick() {
  stickId = null;
  stick.x = 0;
  stick.y = 0;
  stickEl.classList.remove('on');
  stickBase.style.transform = '';
  stickKnob.style.transform = '';
}
stickEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (stickId !== null || !playing) return;
  stickId = e.pointerId;
  stickX0 = e.clientX;
  stickY0 = e.clientY;
  const box = stickEl.getBoundingClientRect();
  stickBase.style.transform = `translate(${e.clientX - box.left - box.width / 2}px, ${e.clientY - box.top - box.height / 2}px)`;
  stickEl.classList.add('on');
  stickEl.setPointerCapture(e.pointerId); // the thumb may slide off the pad and keep steering
});
stickEl.addEventListener('pointermove', (e) => {
  if (e.pointerId !== stickId) return;
  const dx = e.clientX - stickX0;
  const dy = e.clientY - stickY0;
  ({ x: stick.x, y: stick.y } = joystickVector(dx, dy, STICK_R));
  const d = Math.hypot(dx, dy);
  const k = d > STICK_R ? STICK_R / d : 1;
  stickKnob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
});
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stickEl.addEventListener(t, (e) => { if (e.pointerId === stickId) endStick(); });
$('strike-btn').addEventListener('pointerdown', (e) => { e.preventDefault(); strike(); });
$('jump-btn').addEventListener('pointerdown', (e) => { e.preventDefault(); if (playing) queueJump(motion, performance.now()); });

$('begin').addEventListener('click', () => {
  $('intro').classList.add('gone');
  $('intro').inert = true;
  if (!run.startedAt) startRun();
  else if (pausedAt !== null) resumeGame(performance.now());
  else playing = true;
  view.focus();
  requestLock();
});
$('help').addEventListener('click', () => {
  pauseGame(performance.now(), false);
  clearInput();
  $('resume').hidden = true;
  if (document.pointerLockElement) document.exitPointerLock();
  $('intro').inert = false;
  $('intro').classList.remove('gone');
  $('begin').firstChild.textContent = 'BACK TO THE DUNGEON ';
});
$('again').addEventListener('click', () => {
  $('recap').hidden = true;
  // HOW TO PLAY opened in the 900 ms between death and the recap: the new run
  // must not play behind it.
  $('intro').classList.add('gone');
  $('intro').inert = true;
  pausedAt = null;
  $('resume').hidden = true;
  startRun();
  view.focus();
  requestLock();
});
addEventListener('resize', () => gfx.resize());

// ---------- graphics quality ----------
// A choice made in HOW TO PLAY is kept (localStorage) and holds. Otherwise
// (auto) the game starts on Medium (Low on a touch-only device) and a rolling
// monitor watches the whole run (quality.js): two slow 3 s windows in a row
// lower the resolution a rung, and only at the lowest rung the post level;
// a fast level gets one step back at the next climb, behind its fade.
// Paused time and the first frames after a resume, a level start or a switch
// are never judged.
const QUALITY_SETTLE_MS = MONITOR.settleMs; // counted from the switch itself, not the request
const quality = { chosen: storedQuality };
let monitor = createMonitor({ quality: quality.chosen ?? startQuality, deviceDpr: devicePixelRatio });
gfx.setPixelRatio(monitor.dpr);

function showQualityButtons(inForce) {
  for (const b of document.querySelectorAll('[data-quality]')) {
    const on = quality.chosen ? b.dataset.quality === quality.chosen : b.dataset.quality === 'auto';
    b.setAttribute('aria-pressed', String(on));
  }
  const auto = document.querySelector('[data-quality="auto"]');
  if (auto) auto.textContent = quality.chosen ? 'AUTO' : `AUTO · ${inForce.toUpperCase()}`;
}
// Switch to q (and the drawing resolution dpr). The shaders compile first
// (render.js setQuality); the page's own vignette, the resolution and the
// monitor's settle time change when the switch lands, not when it's asked for.
async function applyQuality(q, dpr = null) {
  const inForce = await gfx.setQuality(q);
  if (inForce !== q) return; // a newer change took over
  if (dpr !== null) gfx.setPixelRatio(dpr);
  document.body.classList.toggle('post-on', inForce !== 'low'); // post draws its own vignette
  monitorReset(monitor, performance.now(), QUALITY_SETTLE_MS);
  showQualityButtons(inForce);
}
// A step the monitor asked for: a resolution rung (no compile) or a post level.
function applyStep(step) {
  if (!step) return;
  if (step.kind === 'dpr') gfx.setPixelRatio(step.dpr);
  else applyQuality(step.quality, step.dpr);
}
applyQuality(monitor.quality, monitor.dpr);
for (const b of document.querySelectorAll('[data-quality]')) {
  b.addEventListener('click', () => {
    quality.chosen = readQuality(b.dataset.quality);
    if (quality.chosen) localStorage.setItem(QUALITY_KEY, quality.chosen);
    else localStorage.removeItem(QUALITY_KEY);
    // A choice gets its level's full resolution; back to auto starts afresh.
    monitor = createMonitor({ quality: quality.chosen ?? startQuality, deviceDpr: devicePixelRatio });
    showQualityButtons(gfx.post.quality);
    applyQuality(monitor.quality, monitor.dpr);
  });
}
// Every frame while playing (auto only): dtMs since the last frame, workMs
// what this one cost (CPU, or the GPU's time when the browser can measure it).
let monitorHold = false; // debug: the monitor is being fed synthetic frames
let feedClock = 0;
function sampleFrame(now, dtMs, workMs) {
  if (quality.chosen || !playing || pausedAt !== null || monitorHold) return;
  if (claws.blurring) return; // a hit's blur is the hit's cost, not the scene's
  applyStep(monitorFrame(monitor, now, dtMs, workMs));
}

// ---------- loop ----------
startLevel(1);
camera.position.set(0, 1.7, 0);
function frame(now) {
  requestAnimationFrame(frame);
  const dtMs = now - lastFrame;
  const dt = Math.min(dtMs / 1000, 0.05);
  lastFrame = now;
  if (document.hidden) return;
  const t0 = performance.now();
  if (pausedAt === null) tickUi(now); // HUD timers wait out a pause (shiftClocks moves them on)
  const reduced = reducedQuery.matches;
  if (playing) {
    updatePlayer(dt, now);
    enemies.update(dt, now, run.level, player, camera, reduced);
    tickGod(now);
  } else if (pausedAt === null) { // paused: the view stays exactly where it was
    camera.position.set(player.x, 1.7, player.z);
    camera.rotation.set(player.pitch, player.yaw + (reduced || run.startedAt ? 0 : now * 0.00005), 0);
  }
  gfx.update(now, player, reduced);
  hazardArt.update(now, run.level);
  boobyArt.update(now, run.level, run.boobySeen);
  updateMap(now);
  claws.update(now);
  gfx.render();
  const gpu = gfx.gpuMs;
  sampleFrame(now, dtMs, gpu === null ? null : Math.max(performance.now() - t0, gpu));
}
requestAnimationFrame(frame);
$('begin').disabled = false;

// Compile what comes and goes during play (enemies, pickups, the way up, the
// decoy) for every light state behind the intro, so nothing compiles when it
// first appears (render.js warm); again for the glTF builds once they load.
const warmUp = (samples) => gfx.warm(samples).catch((err) => console.warn('shader warm-up failed', err));
gfx.onWarm(() => boobyArt.syncSamples()); // the trapdoor shaft's sample follows the level's wall
warmUp([...enemies.samples(), ...boobyArt.samples(), ...hazardArt.samples()]);

// glTF characters (fox, angel); procedural meshes stand in until they load.
loadModels()
  .then((m) => { if (m.fox) whiten(m.fox); enemies.setModels(m); warmUp(enemies.samples()); })
  .catch((err) => console.warn('models failed to load; keeping procedural enemies', err));

// Debug hook for automated checks.
window.__godseye = {
  run, player, motion, enemies,
  get level() { return run.level; },
  get fork() { return run.level.openFork; },
  look: () => look(performance.now(), 'debug'),
  lookNow: () => (looking ? false : (look(performance.now(), 'debug'), true)),
  // Stand at the centre of a cell.
  goto(i, j) { player.x = i * CELL; player.z = j * CELL; run.level.hazardMem = undefined; run.level.boobyMem = undefined; },
  // The cell `depth` cells into a road of the open fork (2 commits to it).
  roadCell(routeId, depth = 2) {
    const r = run.level.openFork?.routes.find((x) => x.id === routeId);
    const c = r && blockById(r.corridorId);
    if (!c) return null;
    const { di, dj } = DIRS[c.dir];
    return [c.entry.cell[0] + di * (depth - 1), c.entry.cell[1] + dj * (depth - 1)];
  },
  // Make the open fork 25 s old so GOD seals one road on the next frame.
  hurryHesitation() { if (run.level.openFork) run.level.openFork.openedAt -= HESITATION_MS; },
  // Debug: a fox two cells east of the player.
  spawnFox() { const c = toCell(player.x, player.z); return enemies.spawn('fox', [c[0] + 2, c[1]], performance.now()); },
  // Debug: an angel two cells east of the player (red if `red`, disguised unless `revealed`); `waitIn` a block id makes it a waiting statue.
  spawnAngel(red = false, { waitIn = null, revealed = false, cell = null } = {}) { const c = toCell(player.x, player.z); return enemies.spawn(red ? 'red' : 'white', cell ?? [c[0] + 2, c[1]], performance.now(), { waitIn, revealed }); },
  claws, // claws.hit('white' | 'red', performance.now())
  // A hidden tab pauses the game behind "click to resume" (the preview pane hides between checks).
  get paused() { return pausedAt !== null; },
  resume: () => resumeGame(performance.now()),
  get breaker() { return breaker; }, // the live-call backoff (god.js nextLiveAllowed)
  // Meet the kill quota with no enemies left, so the next look must place the way up.
  earnWayUp() { run.killsLevel = KILLS_TO_CLEAR(run.number); enemies.clear(); pending = []; updateLevelHud(); },
  epoch: levelEpoch,
  hazardArt,
  post: gfx.post, // quality and passes (post.passes.bloom etc.) for tuning
  // Auto quality's monitor (quality.js) and a way to drive it: feed(dtMs,
  // seconds, workMs) pushes synthetic frames (on a clock of their own) through
  // the real path, and the steps are applied; e.g. feed(40, 6.6) walks the
  // resolution down a rung. While fed, real frames aren't sampled
  // (qualityMonitor.hold = false gives it back to them).
  qualityMonitor: {
    get state() { return monitor; },
    get hold() { return monitorHold; },
    set hold(on) { monitorHold = Boolean(on); },
    feed(dtMs, seconds, workMs = null) {
      monitorHold = true;
      const steps = [];
      let t = Math.max(feedClock, performance.now());
      for (const end = t + seconds * 1000; t < end; t += dtMs) {
        const step = monitorFrame(monitor, t, dtMs, workMs);
        if (step) { steps.push(step); applyStep(step); }
      }
      feedClock = t;
      return steps;
    },
    levelChange() { const step = monitorLevelChange(monitor); applyStep(step); return step; },
  },
  // Lucifer and habits: the run's event log, the habits GOD is told, the
  // state GOD would get now, and a way to inject an event (e.g. { type: 'frozen' }).
  events: () => eventLog.all(),
  habits: () => habits(run.forkLog, eventLog),
  godState: () => godState(performance.now()),
  event: (e) => logEvent(e),
  // Jump straight to level n (e.g. 4 to see the crack line on its first look).
  gotoLevel(n) { startLevel(n); pausedAt = null; $('resume').hidden = true; playing = true; },
  // Climb to the next level now, as if the player stood on the way up (themes cycle per level).
  ascend: () => ascend(),
  get theme() { return theme; },
  gfx,
  // Put a trap in road A's corridor: the open fork's, or a new forced
  // single road (corridor 5 if it fits) from the player's room.
  placeTrap: (type, twist = false, lvl = 1) => placeTrapDebug(type, twist, lvl),
  // Hide a booby trap (BOOBY_TYPES) in road A of the open fork, or a new forced
  // road from the player's room; a decoy gets a way up to imitate if none exists.
  placeBooby: (type) => placeBoobyDebug(type),
  // Stand next to the last placed booby trap (or the one with this id), facing it:
  // walk forward (W) to spring it.
  gotoBooby: (id) => gotoBoobyDebug(id),
  get boobies() { return run.level.boobies; },
  tuning, // e.g. tuning.fallMs = 6000 to watch a trapdoor's fall frame by frame
  boobyArt,
  // Stand one cell before the last placed trap (or the trap with this id), facing it.
  gotoTrap(id) {
    const hs = run.level.hazards ?? [];
    const h = id ? hs.find((x) => x.id === id) : hs[hs.length - 1];
    if (!h) return null;
    const { di, dj } = DIRS[h.dir];
    const [i, j] = [h.cells[0][0] - di, h.cells[0][1] - dj];
    window.__godseye.goto(i, j);
    player.yaw = { N: 0, S: Math.PI, E: -Math.PI / 2, W: Math.PI / 2 }[h.dir];
    player.pitch = -0.25;
    Object.assign(motion, createMotion());
    return [i, j];
  },
};

// A road to put a debug trap in: road A of the open fork, or a new forced
// single road (corridor 5 if it fits) from the player's room.
function debugFork() {
  const level = run.level;
  const now = performance.now();
  let fork = level.openFork;
  if (!fork) {
    const cell = toCell(player.x, player.z);
    // The player's room first (repairFork forks from it, or the nearest rooms on foot).
    const here = blockAt(level, ...cell);
    const exits = level.blocks.filter((b) => b.kind === 'room').sort((a, b) => (b.id === here) - (a.id === here))
      .flatMap((b) => b.exits.filter((e) => e.state === 'potential').map((e) => e.id));
    let p = null;
    for (const exit of exits) {
      const q = repairFork(level, cell, { routes: [{ exit, length: 5, room_size: 3 }] });
      if (q && q.routes[0].length >= 3) { p = q; break; }
    }
    fork = p && applyFork(level, { ...p, layout: 'forced', routes: [p.routes[0]] }, { now });
    if (!fork) { console.warn('placeTrap: no road of 3+ cells fits from here; try from a room with an open wall'); return null; }
    onForkBuilt(fork, null, false, now, [], 'DEBUG');
    drawMap(true);
  }
  return fork;
}

function placeTrapDebug(type, twist, lvl) {
  const level = run.level;
  const fork = debugFork();
  if (!fork) return null;
  const route = fork.routes[0];
  const corridor = blockById(route.corridorId);
  removeTrapsIn([route.corridorId]);
  route.hazard = { type, twist: Boolean(twist), level: lvl };
  const h = placeHazard(level, corridor, route.hazard, Math.random, theme);
  if (!h) { console.warn(`placeTrap: refused (${type} on a corridor of ${corridor.length})`); return null; }
  route.hazardId = h.id;
  hazardArt.add(h, theme);
  const k = (c) => Math.abs(c[0] - h.entry[0]) + Math.abs(c[1] - h.entry[1]);
  return { id: h.id, type: h.type, variant: h.variant, lvl: h.lvl, dir: h.dir, entry: h.entry, cells: h.cells, ks: h.cells.map(k), corridor: corridor.id, length: corridor.length, road: route.id };
}

function placeBoobyDebug(type) {
  const level = run.level;
  if (!BOOBY_TYPES.includes(type)) { console.warn(`placeBooby: one of ${BOOBY_TYPES.join(', ')}`); return null; }
  const fork = debugFork();
  if (!fork) return null;
  const route = fork.routes[0];
  if (type === 'decoy_up' && !level.wayUp) {
    // Something to imitate: a way up in a corner of the room the road leaves from.
    const base = blockById(fork.baseBlock);
    level.wayUp = { block: base.id, i: base.i0 + base.w - 1, j: base.j0 + base.h - 1 };
    syncWayUp();
  }
  const tries = type === 'decoy_up' ? [route.roomId] : [route.corridorId, route.roomId];
  for (const where of tries) {
    const b = placeBooby(level, { type, where, ignoreCap: true }, Math.random, theme);
    if (!b) continue;
    boobyArt.add(b, run.boobySeen);
    drawMap(true);
    return { id: b.id, type: b.type, cell: b.cell, block: b.blockId, dir: b.dir, exitId: b.exitId ?? null, road: route.id };
  }
  console.warn(`placeBooby: no place for ${type} on road ${route.id}`);
  return null;
}

function gotoBoobyDebug(id) {
  const level = run.level;
  const list = level.boobies ?? [];
  const b = id ? list.find((x) => x.id === id) : list[list.length - 1];
  if (!b) return null;
  const block = blockById(b.blockId);
  let from;
  if (block.kind === 'corridor') {
    const { di, dj } = DIRS[b.dir];
    from = [b.cell[0] - di, b.cell[1] - dj];
  } else {
    // Two cells off in the room if there is space, else one.
    const inRoom = (c) => level.cells.get(`${c[0]},${c[1]}`) === b.blockId;
    const ways = Object.values(DIRS).map(({ di, dj }) => [[b.cell[0] - di * 2, b.cell[1] - dj * 2], [b.cell[0] - di, b.cell[1] - dj]]);
    from = ways.find(([two, one]) => inRoom(two) && inRoom(one))?.[0] ?? ways.find(([, one]) => inRoom(one))?.[1] ?? b.cell;
  }
  window.__godseye.goto(from[0], from[1]);
  player.yaw = Math.atan2(-(b.cell[0] - from[0]), -(b.cell[1] - from[1]));
  player.pitch = -0.2;
  Object.assign(motion, createMotion());
  return { from, cell: b.cell, type: b.type };
}

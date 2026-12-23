import * as THREE from 'three';
import { applyBuild, blockAt, canStand, CELL, createLevel, describe, DIRS, forceWayUp, openExits, spawnCell, toCell } from './grid.js';
import { createRenderer } from './render.js';
import { createEnemies } from './enemies.js';
import { askGod, CADENCE } from './god.js';
import { createMotion, queueJump, stepMotion } from './player.js';

const $ = (id) => document.getElementById(id);
const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
const PLAYER_SPEED = 4.4;
const STRIKE_COOLDOWN = 500;

let gfx;
try {
  gfx = createRenderer($('view'));
} catch (error) {
  $('fallback').hidden = false;
  console.error('3D could not start', error);
  throw error;
}
const { camera } = gfx;

const player = { x: 0, z: 0, yaw: 0, pitch: 0, hp: 100 };
const run = { level: null, number: 1, killsTotal: 0, killsLevel: 0, highest: 1, startedAt: 0, levelStartedAt: 0, spawnedThisLevel: 0, damageTaken: 0, liveLooks: 0, looks: [], mustOpenLooks: 0, best: Number(localStorage.getItem('godseye-best') || 0) };
const keys = new Set();
let playing = false;
let looking = false;
let nextLookAt = 0;
let lastLookAt = 0;
let nearExit = null;
let nearExitSince = 0;
let lastStrike = 0;
let pending = []; // delayed spawns
let lastFrame = performance.now();

const enemies = createEnemies(gfx.scene, {
  onDamage(amount) {
    if (!playing) return;
    player.hp = Math.max(0, player.hp - amount);
    run.damageTaken += amount;
    flash($('fx-hurt'));
    updateHp();
    if (player.hp <= 0) die();
  },
  onKill(enemy) {
    run.killsTotal++;
    run.killsLevel++;
    updateLevelHud();
    if (enemy.type === 'fox') toast('THE FOX DROPPED A HEAL', false, 1600);
  },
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
    $('fx-freeze').classList.add('on');
    setTimeout(() => $('fx-freeze').classList.remove('on'), seconds * 1000);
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
  $('level').textContent = `LEVEL ${run.number} · ${done}`;
}

function startLevel(number) {
  gfx.clearWorld();
  enemies.clear();
  pending = [];
  run.level = createLevel(number);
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
}

function startRun() {
  Object.assign(run, { killsTotal: 0, highest: 1, damageTaken: 0, liveLooks: 0, looks: [], startedAt: performance.now() });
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
  keys.clear();
  run.best = Math.max(run.best, run.highest);
  localStorage.setItem('godseye-best', String(run.best));
  setTimeout(showRecap, 900);
  toast('GOD CORRECTED THE ANOMALY', true, 1200);
}

function ascend() {
  playing = false;
  $('fx-look').classList.add('on');
  toast(`YOU CLIMB TO LEVEL ${run.number + 1}`, false, 1500);
  setTimeout(() => {
    startLevel(run.number + 1);
    $('fx-look').classList.remove('on');
    setText('lucifer', 'Do you think GOD will build the same way twice?', 7000);
    playing = true;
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
  return describe(run.level, {
    time_on_level_s: Math.round((now - run.levelStartedAt) / 1000),
    hp: player.hp,
    kills_level: run.killsLevel,
    kills_total: run.killsTotal,
    alive,
    player: { block: blockAt(run.level, cell[0], cell[1]), facing: facing(), near_exit: nearExit?.id ?? null },
    enemies: enemies.list.map((e) => ({ type: e.type, block: blockAt(run.level, ...toCell(e.x, e.z)) })),
    covenant: { kills_needed: KILLS_TO_CLEAR(run.number), level_cleared: levelCleared(), must_open_way_up: mustOpenWayUp(now) },
    looks_this_level: run.looks.filter((l) => l.level === run.number).length,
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
  $('eye').classList.remove('closed');
  $('eye-label').textContent = 'GOD IS LOOKING';
  $('eye-sub').textContent = reason === 'edge' ? 'you stood at the edge' : 'through your eyes, and his';
  $('fx-look').classList.add('on');
  const views = gfx.capture(player);
  setTimeout(() => $('fx-look').classList.remove('on'), 350);
  $('frame-player').src = views.player;
  $('frame-god').src = views.god;
  $('frames').hidden = false;

  const state = godState(now);
  const mustOpen = state.covenant.must_open_way_up;
  const live = run.liveLooks < CADENCE.liveLooksPerRun;
  const plan = await askGod({ views, state, history: history(), live });
  if (plan.source === 'live') run.liveLooks++;
  if (!playing) { looking = false; return; }

  const applied = executePlan(plan);
  const entry = {
    at: Math.round((performance.now() - run.startedAt) / 1000), level: run.number, views, plan, applied,
    reason, hpAt: player.hp, killsAt: run.killsTotal, damageAt: run.damageTaken,
  };
  run.looks.push(entry);

  if (mustOpen && !run.level.wayUp) {
    run.mustOpenLooks++;
    if (run.mustOpenLooks >= 2) {
      const forced = forceWayUp(run.level, toCell(player.x, player.z));
      if (forced.ok) {
        gfx.setWayUp(run.level.wayUp);
        updateLevelHud();
        entry.applied.push({ summary: 'THE COVENANT forced a way up', ok: true });
        toast('THE COVENANT FORCES GOD’S HAND: A WAY UP', false, 2600);
      }
    }
  }

  setText('intent', plan.intent, 6500);
  setText('lucifer', plan.lucifer_question, 9000);
  $('eye').classList.remove('looking');
  $('eye-label').textContent = plan.source === 'live' ? 'GOD HAS DECIDED' : 'GOD HAS DECIDED · STAND-IN';
  drawMap(true);
  nextLookAt = performance.now() + CADENCE.everyMs;
  looking = false;
}

function outcomeSince(entry) {
  const dmg = run.damageTaken - entry.damageAt;
  const kills = run.killsTotal - entry.killsAt;
  return `player took ${dmg} damage and destroyed ${kills} of your enemies; hp now ${player.hp}`;
}

function executePlan(plan) {
  const level = run.level;
  const applied = [];
  let prevBlock = null;
  let lastNew = null;
  const earned = mustOpenWayUp(performance.now());
  for (const order of plan.build ?? []) {
    // The way up is earned, never given early (kill quota or timeout).
    const res = order.op === 'way_up' && !earned ? { ok: false, note: 'not earned yet' } : applyBuild(level, order, prevBlock);
    const what = order.op === 'way_up' ? `way up in ${order.block}` : order.op === 'seal' ? `seal ${order.exit}` : `${order.dead_end ? 'dead-end ' : ''}${order.op} from ${order.exit}${order.length ? ` (${order.length})` : ''}${order.size ? ` (${order.size}×${order.size})` : ''}`;
    applied.push({ summary: res.ok ? what : `${what}: refused, ${res.note}`, ok: res.ok, note: res.note });
    if (!res.ok) continue;
    if (res.block) {
      gfx.addBlock(level, res.block, true);
      const from = level.blocks.find((b) => b.id === res.block.entry.from);
      if (from) gfx.refreshBlock(level, from);
      prevBlock = res.block;
      lastNew = res.block;
    }
    if (res.sealed) {
      const owner = level.blocks.find((b) => b.exits.includes(res.sealed));
      if (owner) gfx.refreshBlock(level, owner);
    }
    if (res.wayUp) { gfx.setWayUp(level.wayUp); updateLevelHud(); }
  }

  const now = performance.now();
  for (const s of plan.spawns ?? []) {
    const here = blockAt(level, ...toCell(player.x, player.z)) ?? 'B1';
    const block = s.block === 'new' ? lastNew?.id ?? here : level.blocks.some((b) => b.id === s.block) ? s.block : here;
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
        applied.push({ summary: `teleported the player to ${block.id}`, ok: true });
      } else applied.push({ summary: `teleport to ${block.id}: refused, enemies too close`, ok: false });
    }
  }
  return applied;
}

function tickGod(now) {
  if (!playing || looking) return;
  const due = now >= nextLookAt;
  const edge = nearExit && now - nearExitSince >= CADENCE.edgeLingerMs && now - lastLookAt >= CADENCE.minGapMs;
  if (due || edge) look(now, edge && !due ? 'edge' : 'rhythm');
  else {
    const s = Math.max(0, Math.ceil((nextLookAt - now) / 1000));
    $('eye-label').textContent = s <= 3 ? 'THE EYE IS OPENING' : 'GOD IS WATCHING';
    $('eye-sub').textContent = nearExit ? 'stay at the seam and he will look' : `looks in ${s}s`;
    $('eye').classList.toggle('closed', s > 3);
  }
  for (const p of [...pending]) {
    if (now < p.at) continue;
    pending.splice(pending.indexOf(p), 1);
    const enemy = enemies.spawn(p.type, spawnCell(run.level, p.block, player.x, player.z), now);
    if (enemy) run.spawnedThisLevel++;
  }
}

// ---------- the player ----------
function updatePlayer(dt, now) {
  const frozen = enemies.frozen(now);
  if (!frozen) {
    if (keys.has('turn-left')) player.yaw += 1.8 * dt;
    if (keys.has('turn-right')) player.yaw -= 1.8 * dt;
    let f = Number(keys.has('forward')) - Number(keys.has('backward'));
    let s = Number(keys.has('right')) - Number(keys.has('left'));
    const len = Math.hypot(f, s) || 1;
    f /= len;
    s /= len;
    const nx = player.x + (-Math.sin(player.yaw) * f + Math.cos(player.yaw) * s) * PLAYER_SPEED * dt;
    const nz = player.z + (-Math.cos(player.yaw) * f - Math.sin(player.yaw) * s) * PLAYER_SPEED * dt;
    if (canStand(run.level, player.x, player.z, nx, player.z)) player.x = nx;
    if (canStand(run.level, player.x, player.z, player.x, nz)) player.z = nz;
  }
  const { landed } = stepMotion(motion, dt, now, { frozen });
  if (landed && !reducedQuery.matches) dipStartedAt = now;
  const dipT = (now - dipStartedAt) / DIP_MS;
  const dip = dipT >= 0 && dipT < 1 ? DIP_M * Math.sin(Math.PI * dipT) : 0;
  camera.position.set(player.x, 1.7 + motion.y - dip, player.z);
  camera.rotation.set(player.pitch, player.yaw, 0);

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

  if (run.level.wayUp) {
    const wx = run.level.wayUp.i * CELL;
    const wz = run.level.wayUp.j * CELL;
    if (Math.hypot(player.x - wx, player.z - wz) < 1.3) ascend();
  }
}

function strike() {
  const now = performance.now();
  if (!playing || now - lastStrike < STRIKE_COOLDOWN || enemies.frozen(now)) return;
  lastStrike = now;
  const hit = enemies.strike(camera);
  const cross = document.querySelector('.crosshair');
  cross.classList.add('hit');
  setTimeout(() => cross.classList.remove('hit'), 120);
  if (hit) drawMap(false);
}

// ---------- HUD ----------
const timers = {};
function setText(id, text, ms) {
  const el = $(id);
  clearTimeout(timers[id]);
  if (!text) { el.classList.remove('on'); return; }
  el.textContent = text;
  el.classList.add('on');
  if (ms) timers[id] = setTimeout(() => el.classList.remove('on'), ms);
}
let toastTimer;
function toast(text, warn, ms) {
  const el = $('toast');
  el.textContent = text;
  el.classList.toggle('warn', Boolean(warn));
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}
function flash(el) {
  el.classList.add('on');
  setTimeout(() => el.classList.remove('on'), 140);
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

function bounds(level) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const b of level.blocks) {
    x0 = Math.min(x0, b.i0); x1 = Math.max(x1, b.i0 + b.w);
    z0 = Math.min(z0, b.j0); z1 = Math.max(z1, b.j0 + b.h);
  }
  const size = Math.max(x1 - x0, z1 - z0, 7) + 2;
  return [(x0 + x1) / 2 - size / 2 - 0.5, (z0 + z1) / 2 - size / 2 - 0.5, size];
}

function drawLevelInto(svg, level, now, withLive) {
  svg.replaceChildren();
  const [vx, vz, size] = bounds(level);
  svg.setAttribute('viewBox', `${vx} ${vz} ${size} ${size}`);
  for (const b of level.blocks) {
    const fresh = now - b.bornAt < 2500;
    svg.append(svgEl('rect', { x: b.i0 - 0.5, y: b.j0 - 0.5, width: b.w, height: b.h, class: `m-block ${b.kind}${fresh ? ' new' : ''}` }));
    for (const e of b.exits) {
      const { di, dj } = DIRS[e.dir];
      const ex = e.cell[0] + di * 0.5;
      const ez = e.cell[1] + dj * 0.5;
      if (e.state === 'potential') svg.append(svgEl('circle', { cx: ex, cy: ez, r: 0.22, class: 'm-exit' }));
      if (e.state === 'sealed') svg.append(svgEl('line', { x1: ex - (dj ? 0.45 : 0), y1: ez - (di ? 0.45 : 0), x2: ex + (dj ? 0.45 : 0), y2: ez + (di ? 0.45 : 0), class: 'm-sealed' }));
    }
  }
  if (level.wayUp) svg.append(svgEl('rect', { x: level.wayUp.i - 0.35, y: level.wayUp.j - 0.35, width: 0.7, height: 0.7, class: 'm-up' }));
  if (withLive) {
    const enemyLayer = svgEl('g', { id: 'm-enemies' });
    svg.append(enemyLayer);
    svg.append(svgEl('polygon', { id: 'm-player', points: '0,-0.45 0.3,0.3 0,0.15 -0.3,0.3', class: 'm-player' }));
  }
}

let mapDirty = true;
function drawMap(force) {
  if (force) mapDirty = true;
}
function updateMap(now) {
  const svg = $('minimap');
  if (mapDirty || now % 1000 < 20) {
    drawLevelInto(svg, run.level, now, true);
    $('map-count').textContent = `${run.level.blocks.length} BLOCK${run.level.blocks.length === 1 ? '' : 'S'}`;
    mapDirty = false;
  }
  const p = svg.querySelector('#m-player');
  if (p) p.setAttribute('transform', `translate(${player.x / CELL} ${player.z / CELL}) rotate(${(-player.yaw * 180) / Math.PI})`);
  const layer = svg.querySelector('#m-enemies');
  if (layer) {
    layer.replaceChildren(...enemies.list.map((e) => svgEl('circle', { cx: e.x / CELL, cy: e.z / CELL, r: 0.28, class: e.type === 'fox' ? 'm-fox' : 'm-enemy' })));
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
    a.src = l.views.player;
    b.src = l.views.god;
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
    li.querySelector('.look-why').textContent = l.plan.reasoning ?? '';
    const { views, ...raw } = l.plan;
    li.querySelector('pre').textContent = JSON.stringify(raw, null, 2);
    return li;
  });
  $('timeline').replaceChildren(...items);
  $('recap').hidden = false;
  $('recap').scrollTop = 0;
  $('again').focus();
}

// ---------- input ----------
const keyMap = { w: 'forward', arrowup: 'forward', s: 'backward', arrowdown: 'backward', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right', q: 'turn-left', e: 'turn-right' };
addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === ' ' && playing) { e.preventDefault(); if (!e.repeat) queueJump(motion, performance.now()); return; }
  if (k === 'f' && playing) { if (!e.repeat) strike(); return; }
  if (k === 'm') { document.querySelector('.minimap').classList.toggle('big'); return; }
  const move = keyMap[k];
  if (move && playing) { e.preventDefault(); keys.add(move); }
});
addEventListener('keyup', (e) => { const move = keyMap[e.key.toLowerCase()]; if (move) keys.delete(move); });
addEventListener('blur', () => keys.clear());

const view = $('view');
let dragging = false, moved = 0, lastX = 0, lastY = 0;
view.addEventListener('pointerdown', (e) => { if (!playing) return; dragging = true; moved = 0; lastX = e.clientX; lastY = e.clientY; view.setPointerCapture(e.pointerId); });
view.addEventListener('pointermove', (e) => {
  if (!dragging || enemies.frozen(performance.now())) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  moved += Math.abs(dx) + Math.abs(dy);
  player.yaw -= dx * 0.004;
  player.pitch = THREE.MathUtils.clamp(player.pitch - dy * 0.003, -0.8, 0.8);
  lastX = e.clientX;
  lastY = e.clientY;
});
view.addEventListener('pointerup', (e) => { if (dragging && moved < 6 && e.pointerType === 'mouse') strike(); dragging = false; });
view.addEventListener('pointercancel', () => (dragging = false));
document.querySelectorAll('[data-move]').forEach((btn) => {
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); if (playing) keys.add(btn.dataset.move); });
  for (const t of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(t, () => keys.delete(btn.dataset.move));
});
$('strike-btn').addEventListener('pointerdown', (e) => { e.preventDefault(); strike(); });
$('jump-btn').addEventListener('pointerdown', (e) => { e.preventDefault(); if (playing) queueJump(motion, performance.now()); });

$('begin').addEventListener('click', () => {
  $('intro').classList.add('gone');
  $('intro').inert = true;
  if (!run.startedAt) startRun();
  else playing = true;
  view.focus();
});
$('help').addEventListener('click', () => {
  playing = false;
  keys.clear();
  $('intro').inert = false;
  $('intro').classList.remove('gone');
  $('begin').firstChild.textContent = 'BACK TO THE DUNGEON ';
});
$('again').addEventListener('click', () => {
  $('recap').hidden = true;
  startRun();
  view.focus();
});
addEventListener('resize', () => gfx.resize());

// ---------- loop ----------
startLevel(1);
camera.position.set(0, 1.7, 0);
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;
  if (document.hidden) return;
  const reduced = reducedQuery.matches;
  if (playing) {
    updatePlayer(dt, now);
    enemies.update(dt, now, run.level, player, camera, reduced);
    tickGod(now);
  } else {
    camera.position.set(player.x, 1.7, player.z);
    camera.rotation.set(player.pitch, player.yaw + (reduced || run.startedAt ? 0 : now * 0.00005), 0);
  }
  gfx.update(now, player, reduced);
  updateMap(now);
  gfx.renderer.render(gfx.scene, camera);
}
requestAnimationFrame(frame);
$('begin').disabled = false;

// Debug hook for automated checks.
window.__godseye = { run, player, motion, enemies, look: () => look(performance.now(), 'debug') };

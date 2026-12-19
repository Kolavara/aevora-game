// AEVORA — bootstrap, game rules and the frame loop.
import * as THREE from 'three';
import { clamp, damp, params, store } from './config.js';
import { installHaze, createStage } from './scene.js';
import { buildTextures } from './textures.js';
import { World } from './world.js';
import { Hero, TIER_AT, MAX_MISSILES } from './ship.js';
import { injectSpeedInsights } from '@vercel/speed-insights';
import { inject } from '@vercel/analytics';

// Vercel Speed Insights. Its script only exists on a Vercel deployment, so it is skipped when running locally (it would 404).
if (!['localhost', '127.0.0.1', ''].includes(location.hostname)) injectSpeedInsights();

// Vercel Web Analytics. Similar to Speed Insights, only active on Vercel deployments.
if (!['localhost', '127.0.0.1', ''].includes(location.hostname)) inject();
import { Squadron } from './enemies.js';
import { Boss } from './boss.js';
import { Missiles, Scrap } from './combat.js';
import { FX, Trail } from './fx.js';
import { HUD } from './hud.js';
import { GameAudio } from './audio.js';
import { Input } from './input.js';
import { CameraRig } from './camera.js';

const $ = (id) => document.getElementById(id);
const BOLT_SPEED = 1300, LOCK_T = 0.7, CHAIN_T = 5.5, MISSILE_DMG = 12;
const TIER_NAME = ['', '', 'CANNONS MK II — TWIN LINK', 'CANNONS MK III — COLD CYCLE', 'CANNONS MK IV — NOSE LANCE'];

// Flight school: one prompt at a time, each cleared by actually doing the thing (or after a timeout).
const LESSONS = [
  { keys: { mouse: 'MOUSE', pad: 'LEFT STICK', touch: 'LEFT THUMB' }, text: { mouse: 'Push the reticle off-centre to turn — centre it to fly straight', pad: 'Steer with the left stick', touch: 'Drag anywhere on the left side to steer' }, done: (a) => a.steer > 1.4 },
  { keys: { mouse: 'LMB / SPACE', pad: 'RT', touch: 'FIRE' }, text: 'Hold to fire — bolts converge on the reticle, the arc is gun heat', done: (a) => a.shots > 14 },
  { keys: { mouse: 'SHIFT / W', pad: 'A', touch: 'BOOST' }, text: 'Afterburner — close the gap, or outrun a missile', done: (a) => a.boost > 0.8 },
  { keys: { mouse: 'A / D', pad: 'LB / RB', touch: 'ROLL' }, text: 'Dodge roll — incoming fire passes straight through you', done: (a) => a.rolls > 0 },
  { keys: { mouse: 'RMB / E', pad: 'X', touch: 'MSL' }, combat: true, text: 'Keep a target in the reticle until the ring closes, then launch', done: (a) => a.missiles > 0 },
  { keys: { mouse: 'S', pad: 'LT', touch: 'BRK' }, text: 'Airbrake — trade speed for a much tighter turn', done: (a) => a.brake > 0.6 },
  { keys: { mouse: 'TIP', pad: 'TIP', touch: 'TIP' }, combat: true, text: 'Grab the gold scrap: it repairs the hull and upgrades your cannons', done: (a) => a.scrap > 0 },
  { keys: { mouse: 'TIP', pad: 'TIP', touch: 'TIP' }, text: 'Skim the deck for fast boost regen — boost through a crane gantry for a refill', done: () => false },
];

async function boot() {
  installHaze();
  const stage = createStage($('gl'));
  const { scene, camera, composer, final } = stage;
  const loadBar = $('loadBar');
  const progress = (p) => { if (loadBar) loadBar.style.transform = `scaleX(${p})`; };
  const breathe = () => new Promise((r) => setTimeout(r, 0));

  const tex = await buildTextures(stage.renderer, (p) => progress(p * 0.72));
  stage.buildSky(tex); progress(0.78); await breathe();
  const world = new World(scene, tex); progress(0.86); await breathe();
  const hero = new Hero(scene, tex);
  const fx = new FX(scene);
  const squad = new Squadron(scene, tex);
  const boss = new Boss(scene, tex, squad);
  const missiles = new Missiles(scene, tex);
  const scrap = new Scrap(scene, tex);
  const hud = new HUD($('hud'));
  const audio = new GameAudio();
  const input = new Input($('stage'));
  const rig = new CameraRig(camera);
  const vapor = [new Trail(scene, [0.4, 0.75, 0.9], 0.06, 30), new Trail(scene, [0.4, 0.75, 0.9], 0.06, 30)];
  const titleEl = $('title'), pauseEl = $('pause'), sndEl = $('btnSnd');
  progress(0.92); await breathe();

  // soft key light riding behind the camera so the backlit hero hull keeps its form
  const fill = new THREE.PointLight(new THREE.Color(0.8, 0.93, 1.0), 0, 42, 2);
  scene.add(fill);

  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3(), _ray = new THREE.Vector3(), _dir = new THREE.Vector3();
  const aimDir = new THREE.Vector3(0, 0, -1), prevPos = new THREE.Vector3(), bore = { x: 0, y: 0 };
  const nullCtl = { mx: 0, my: 0, boost: false, brake: false, dodge: 0 }, ctl = { mx: 0, my: 0, boost: false, brake: false, dodge: 0 };
  const targets = [];
  const solid = { collide: (p, r, n) => world.collide(p, r, n) || boss.collide(p, r, n) }; // what a camera may not sit inside
  const newStats = () => ({ wave: 1, kills: 0, shots: 0, hits: 0, maxChain: 1, scrap: 0, time: 0, missiles: 0 });
  const newActs = () => ({ steer: 0, shots: 0, boost: 0, rolls: 0, missiles: 0, brake: 0, scrap: 0 });

  const game = {
    state: 'title', playing: false, score: 0, best: store.get('best', 0), newBest: false, wave: 1, chain: 1, streak: 0, chainT: 0, deadT: 0, time: 0, waveT: 0, cleared: true,
    lock: null, lockT: 0, toned: false, fps: 60, stop: 0, slow: 0, ca: 0, gray: 0, god: false, sandbox: false,
    stats: newStats(), skim: { on: false, t: 0, bank: 0, off: 0 }, threadCd: 0, alarmT: 0, warnT: 0, bossLevel: 0,
    lesson: store.get('tut', false) && !params.has('tut') ? LESSONS.length : 0, lessonT: 0, acts: newActs(),
    boss, bot: params.has('bot'),
  };

  // ------------------------------------------------------------------ scoring
  const say = (text, color, dur) => hud.message(text, color, dur);
  function addScore(base, pos, label, color, big) {
    const pts = base * game.chain; game.score += pts;
    if (pos) hud.popup(pos, label ? `${label}  +${pts}` : `+${pts}`, color || (game.chain > 1 ? '#ffb02e' : '#9dff4f'), big);
  }
  // two kills per multiplier step, and the streak dies with the timer or the first hit that reaches the hull
  function chainUp() { game.streak++; game.chain = Math.min(9, 1 + (game.streak >> 1)); game.chainT = CHAIN_T; game.stats.maxChain = Math.max(game.stats.maxChain, game.chain); }
  function chainBreak() { game.chain = 1; game.streak = 0; }
  const near = (pos, range) => clamp(1 - pos.distanceTo(camera.position) / range, 0, 1);

  // ------------------------------------------------------------------ combat callbacks
  game.enemyFire = (src, pos, dir, kind) => {
    fx.bolt(pos, dir, kind === 2 ? 400 : 560, kind); fx.muzzle(pos, dir, kind, src.vel);
    const v = clamp(1 - pos.distanceTo(hero.pos) / 900, 0.15, 1);
    if (kind === 2) audio.heavyShot(v); else audio.enemyShot(v);
  };
  game.hostileMissile = (pos, dir, vel) => { if (missiles.fire(pos, dir, vel, null, false)) audio.missile(); };
  game.missileEvaded = (m) => { addScore(150, m.pos, 'EVADED', '#7fe6ff'); };
  game.missileHit = (t, m) => { fx.shake(0.25 + 0.4 * near(m.pos, 500)); hitTarget(t, t.kind === 'part' ? MISSILE_DMG * 2.5 : MISSILE_DMG, true); }; // warheads are the anti-armour tool
  game.heroHit = (dmg, vel, pos) => {
    if (!hero.alive || game.god) return;
    _n.copy(vel).normalize().negate();
    const what = hero.damage(dmg, _n);
    hud.hitFrom(_n); fx.sparks(pos || hero.pos, _n, 12, what === 'shield' ? [2, 6, 8] : [8, 2, 1.5]);
    fx.shake(what === 'shield' ? 0.3 : 0.5); game.ca = Math.max(game.ca, what === 'shield' ? 0.5 : 1);
    if (what === 'shield') audio.shieldHit(); else { audio.hurt(); if (game.chain > 1) say('CHAIN BROKEN', '#ff4d33', 1.2); chainBreak(); }
    input.rumble(what === 'shield' ? 0.3 : 0.8, 0.6, 160);
  };
  game.wreck = (e) => { // a crippled hull finished its spiral
    fx.explode(e.pos, e.vel, e.type === 'bruiser' ? 1.7 : 1.15);
    const k = near(e.pos, 900);
    fx.shake(0.12 + 0.6 * k); audio.explode(0.3 + 0.7 * k); fx.flash = Math.max(fx.flash, k * k * 0.12); // a routine kill only kisses the exposure; the full white-out is kept for the corvette
  };
  game.bossEvent = (type, p) => {
    if (type === 'engine') { addScore(750, p.pos, 'DRIVE DOWN', '#ffd24a', true); scrap.drop(p.pos, boss.vel, 3, 40); if (boss.parts.some((q) => q.name === 'engine' && q.alive)) say('DRIVE DESTROYED — ONE LEFT', '#ffb02e', 3); audio.explode(1); fx.shake(0.6); game.stop = 0.07; }
    else if (type === 'phase2') { say('REACTOR SHIELD DOWN — HIT THE CORE', '#ffb02e', 3.5); audio.horn(); } // fired after the second drive's own event
    else if (type === 'turret') { addScore(300, p.pos, 'TURRET'); scrap.drop(p.pos, boss.vel, 2, 30); audio.explode(0.8); }
    else if (type === 'dying') { say('REACTOR BREACH', '#ffd24a', 3); game.stop = 0.12; game.slow = 0.9; audio.explode(1); fx.shake(0.8); }
    else if (type === 'cookoff') { audio.explode(0.25 + 0.5 * near(p.pos, 900)); fx.shake(0.15); }
    else if (type === 'down') {
      fx.explode(p.pos, boss.vel, 6); _a.copy(p.pos).addScaledVector(boss.dir, 80); fx.explode(_a, boss.vel, 4); _a.copy(p.pos).addScaledVector(boss.dir, -80); fx.explode(_a, boss.vel, 4);
      fx.flash = 1; fx.shake(1); audio.bigExplode(); game.slow = 1.6; input.rumble(1, 1, 700);
      scrap.drop(p.pos, boss.vel, 18, 90);
      game.stats.kills++; chainUp(); addScore(5000 * boss.level, p.pos, 'JAWBREAKER SCRAPPED', '#ffd24a', true);
      say('JAWBREAKER SCRAPPED', '#9dff4f', 4); hero.missiles = MAX_MISSILES; audio.boss = false;
      if (game.lock && game.lock.kind === 'part') { game.lock = null; game.lockT = 0; }
    }
  };

  function hitTarget(t, dmg, heavy) {
    if (!t.alive) return;
    t.hp -= dmg; t.flash = 1;
    if (t.hp > 0) return;
    if (game.lock === t) { game.lock = null; game.lockT = 0; game.toned = false; }
    if (t.kind === 'part') { boss.destroy(t, game, fx); return; }
    // fighter kill: a hit-stop beat, salvage thrown clear, and the wreck spirals off burning
    t.cripple();
    fx.explode(t.pos, t.vel, 0.55, false);
    const k = near(t.pos, 800);
    fx.shake(0.1 + 0.45 * k); audio.explode(0.25 + 0.5 * k);
    game.stats.kills++; addScore(t.T.score, t.pos, t.type === 'int' ? '' : t.type === 'ace' ? 'ACE' : 'GUNSHIP'); chainUp();
    scrap.drop(t.pos, t.vel, t.T.scrap);
    game.stop = heavy ? 0.07 : 0.045;
  }

  function collect(c) {
    const before = hero.tier;
    hero.scrap++; game.stats.scrap++; game.acts.scrap++;
    hero.hull = Math.min(100, hero.hull + 3);
    game.score += 10 * game.chain; game.chainT = Math.min(CHAIN_T, game.chainT + 1.2);
    audio.pickup(hero.scrap % 13); fx.burst(c.p, [3, 1.6, 0.3], 6, 26, 1);
    while (hero.tier < 4 && hero.scrap >= TIER_AT[hero.tier]) hero.tier++;
    if (hero.tier !== before) { say(TIER_NAME[hero.tier], '#ffd24a', 3); audio.tierUp(); fx.burst(hero.pos, [1.5, 4, 1], 34, 70, 1.6); fx.flash = Math.max(fx.flash, 0.2); }
  }

  function bumped() {
    fx.sparks(hero.pos, hero.bumpNormal, 18, [8, 4.5, 1.4], 90); fx.shake(0.5); audio.hurt(); hud.hitFrom(_n.copy(hero.bumpNormal).negate());
    game.ca = 1; input.rumble(0.9, 0.5, 200);
  }

  // ------------------------------------------------------------------ main menu
  // Two modes: the wave run, and free flight (game.sandbox) with no hostiles and no damage. Hover, arrows or a tap pick one.
  const menu = { mode: 'run', quit: false, ui: false };
  const menuItems = [...document.querySelectorAll('#menu .item')];
  const pick = (m) => { menu.mode = m; for (const el of menuItems) el.classList.toggle('sel', el.dataset.mode === m); };
  for (const el of menuItems) for (const ev of ['pointerenter', 'pointerdown']) el.addEventListener(ev, () => pick(el.dataset.mode));
  window.addEventListener('keydown', (e) => {
    if (game.state !== 'title' || e.repeat || !['ArrowUp', 'ArrowDown', 'KeyW', 'KeyS', 'Tab'].includes(e.code)) return;
    e.preventDefault(); pick(menu.mode === 'run' ? 'free' : 'run');
  });
  // free-flight options, changed from the pause card: cannon mark, what to spawn, whether it shoots back, invulnerability
  const sb = { tier: 1, fire: false, invuln: true, boost: false, cool: false, msl: false };
  const sbEl = $('sbPanel');
  const invuln = () => game.god || (game.sandbox && sb.invuln);
  function sbSync() {
    for (const o of sbEl.querySelectorAll('[data-v]')) {
      const k = o.parentNode.dataset.sb, v = o.dataset.v;
      o.classList.toggle('on', k === 'tier' ? +v === sb.tier : k === 'fire' ? (v === '1') === sb.fire : k === 'invuln' ? (v === '1') === sb.invuln : k === 'boost' ? (v === '1') === sb.boost : k === 'cool' ? (v === '1') === sb.cool : k === 'msl' ? (v === '1') === sb.msl : false);
    }
  }
  function sbTier(n) { sb.tier = n; hero.tier = n; hero.scrap = TIER_AT[n - 1]; }
  function sbSpawn(v) {
    if (v === 'clear') { squad.clear(); boss.hide(); missiles.clear(); game.lock = null; game.lockT = 0; audio.boss = false; return 'TARGETS CLEARED'; }
    if (v === 'boss') { if (!boss.active) { boss.spawn(hero, 1); audio.boss = true; } return 'CORVETTE INBOUND'; }
    if (v === 'static') {
      squad.spawnTargets(hero, 6);
      for (const e of squad.list) if (e.static) for (let i = 0; i < 12 && world.collide(e.pos, 8, _n) > 0; i++) e.pos.y += 24; // never inside a tower
      return 'PRACTICE TARGETS AHEAD';
    }
    squad.spawnWave(v === 'bruiser' ? [v, v] : [v, v, v], 1, hero);
    return v === 'int' ? 'FIGHTERS INBOUND' : v === 'ace' ? 'ACES INBOUND' : 'GUNSHIPS INBOUND';
  }
  sbEl.addEventListener('pointerdown', (e) => {
    menu.ui = true; // this click is for the panel, not "resume"
    const o = e.target.closest('[data-v]'); if (!o || game.state !== 'pause') return;
    const k = o.parentNode.dataset.sb, v = o.dataset.v;
    if (k === 'tier') sbTier(+v); else if (k === 'fire') sb.fire = v === '1'; else if (k === 'invuln') sb.invuln = v === '1'; else if (k === 'boost') sb.boost = v === '1'; else if (k === 'cool') sb.cool = v === '1'; else if (k === 'msl') sb.msl = v === '1'; else say(sbSpawn(v), '#7fe6ff', 2.2);
    sbSync();
    if (k === 'spawn') { o.classList.add('on'); setTimeout(() => o.classList.remove('on'), 260); }
  });
  const quitEl = $('pauseQuit'); if (quitEl) quitEl.addEventListener('pointerdown', () => { menu.quit = true; }); // read by the click that follows

  // ------------------------------------------------------------------ waves
  function waveTypes(w) {
    const n = Math.min(3 + Math.floor(w * 0.7), 8), aces = Math.min(3, Math.floor(w / 3)), bru = Math.min(2, Math.floor((w - 1) / 3));
    const L = []; for (let i = 0; i < n; i++) L.push(i < bru ? 'bruiser' : i < bru + aces ? 'ace' : 'int');
    // heavies in the middle of the formation, escorts on the flanks
    const out = []; L.forEach((v, i) => (i % 2 ? out.push(v) : out.unshift(v)));
    return out;
  }
  function startWave(w) {
    game.wave = w; game.stats.wave = w; game.cleared = false; game.waveT = 0;
    if (w % 5 === 0) {
      game.bossLevel++; boss.spawn(hero, game.bossLevel); squad.spawnWave(['int', 'int'], w, hero);
      say('CORVETTE INBOUND — KILL ITS DRIVES', '#ff7a2e', 4.5); audio.horn(); audio.boss = true;
    } else { squad.spawnWave(waveTypes(w), w, hero); say(`WAVE ${String(w).padStart(2, '0')} INBOUND`, '#ffb02e', 2.6); audio.wave(); }
  }

  // ------------------------------------------------------------------ state changes
  function refreshTitle() {
    const b = $('best'); if (b) b.textContent = game.best > 0 ? `BEST ${game.best}` : '';
    const s = $('sndState'); if (s) s.textContent = audio.on || audio.wanted ? 'ON' : 'OFF';
    if (sndEl) sndEl.textContent = audio.on ? 'SND ON' : 'SND OFF';
  }
  function start() {
    game.sandbox = menu.mode === 'free';
    game.state = 'play'; game.playing = true;
    titleEl.classList.add('gone'); document.body.classList.add('playing');
    audio.restore(); refreshTitle(); input.recentre();
    if (game.sandbox) { squad.clear(); game.lock = null; game.lockT = 0; game.cleared = true; sbTier(sb.tier); say(input.device === 'touch' ? 'FREE FLIGHT — PAUSE FOR TARGETS AND OPTIONS' : 'FREE FLIGHT — P FOR TARGETS AND OPTIONS', '#7fe6ff', 4); }
    else { say('PIRATE INTERCEPTORS AHEAD — WEAPONS FREE', '#ffb02e', 3.2); audio.wave(); game.cleared = false; }
  }
  function resetRun() {
    squad.clear(); boss.hide(); missiles.clear(); scrap.clear(); hud.reset();
    for (const b of fx.bolts) b.alive = false;
    hero.reset(Math.round(hero.pos.x / 640) * 640, hero.pos.z);
    rig.snap(hero); rig.inside = undefined; rig.dist = 14; input.recentre();
    Object.assign(game, { score: 0, newBest: false, wave: 1, chain: 1, streak: 0, chainT: 0, waveT: 0, cleared: false, lock: null, lockT: 0, bossLevel: 0, stats: newStats(), slow: 0, stop: 0 });
    game.skim.bank = 0; audio.boss = false;
    squad.spawnWave(['int', 'int', 'int'], 1, hero, true);
  }
  function relaunch() {
    resetRun(); game.state = 'play'; game.playing = true;
    if (game.sandbox) { squad.clear(); game.cleared = true; sbTier(sb.tier); say('FREE FLIGHT', '#7fe6ff'); } else say('RELAUNCHED — WAVE 01', '#9dff4f');
  }
  function toMenu() {
    if (game.state === 'pause') { pauseEl.classList.remove('show'); audio.setPaused(false); }
    resetRun(); game.state = 'title'; game.playing = false; game.sandbox = false; input.holdCursor = false; rig.set(0);
    titleEl.classList.remove('gone'); document.body.classList.remove('playing'); input.unlock(); refreshTitle();
  }
  function die() {
    game.state = 'dead'; game.playing = false; game.deadT = 0; game.slow = 1.3;
    game.newBest = !game.sandbox && game.score > game.best; if (game.newBest) { game.best = game.score; store.set('best', game.best); }
    fx.explode(hero.pos, hero.vel, 1.7); fx.shake(1); fx.flash = 0.6; audio.explode(1); audio.dead(); input.rumble(1, 1, 500);
    hero.group.visible = false; hero.setCockpit(false); rig.set(0);
    game.lock = null; game.lockT = 0;
  }
  function setPause(on) {
    if (on && game.state === 'play') { game.state = 'pause'; input.unlock(); input.holdCursor = game.sandbox; }
    else if (!on && game.state === 'pause') { game.state = 'play'; input.holdCursor = false; input.lock(); input.recentre(); }
    else return;
    pauseEl.classList.toggle('show', on); pauseEl.classList.toggle('sb', game.sandbox); sbSync(); audio.setPaused(on);
    $('pauseSens').textContent = input.sens.toFixed(1); $('pauseInv').textContent = input.invert ? 'ON' : 'OFF';
  }

  // ------------------------------------------------------------------ test pilot (enabled with ?bot)
  const bot = { missile: 0, breakT: 0 };
  function botFly(dt) {
    let t = game.lock, best = 1e9;
    if (!t) for (const e of targets) { const d = e.pos.distanceTo(hero.pos) - (e.prio || 0) * 6000; if (d < best) { best = d; t = e; } }
    if (t) { const d = t.pos.distanceTo(hero.pos); _dir.copy(t.pos).addScaledVector(t.vel, d / BOLT_SPEED).sub(hero.pos).normalize(); } else _dir.set(hero.fwd.x, 0, hero.fwd.z).normalize();
    const dist = t ? t.pos.distanceTo(hero.pos) : 0, on = t ? _dir.dot(hero.fwd) : 0;
    world.avoid(hero.pos, hero.fwd, _n); _dir.addScaledVector(_n, 1.4);
    // a capital ship is flown as strafing runs: press the attack, break off before the hull, extend, come back round
    const cap = !!t && t.kind === 'part';
    bot.breakT -= dt;
    if (cap && bot.breakT <= 0 && dist < 240) bot.breakT = 2.4;
    const brk = cap && bot.breakT > 0;
    if (brk) { _dir.subVectors(hero.pos, boss.pos).normalize().addScaledVector(hero.fwd, 0.7); _dir.y += 0.15; }
    if (hero.pos.y < 34) _dir.y += (34 - hero.pos.y) * 0.05;
    _dir.normalize();
    let dy = Math.atan2(-_dir.x, -_dir.z) - hero.yaw; while (dy > Math.PI) dy -= Math.PI * 2; while (dy < -Math.PI) dy += Math.PI * 2;
    ctl.mx = clamp(-dy * 2.4, -1, 1); ctl.my = clamp(-(Math.asin(clamp(_dir.y, -1, 1)) - hero.pitch) * 2.4, -1, 1);
    ctl.boost = brk || (!!t && dist > 420 && on > 0.9); ctl.brake = !!t && !cap && dist < 140; ctl.dodge = missiles.threats > 0 && Math.random() < dt * 1.5 ? 2 : 0;
    bot.missile -= dt;
    if (hero.heat > 6.8) bot.cool = true; else if (hero.heat < 2) bot.cool = false; // fires in bursts, like a person
    const fire = !!t && !brk && on > 0.965 && dist < 900 && !bot.cool;
    if (game.lock && game.lockT >= LOCK_T && bot.missile <= 0) { bot.missile = 1.5; input.events.push('missile'); }
    return fire;
  }

  // ------------------------------------------------------------------ first frame
  hero.update(0.001, nullCtl, world, 0);
  rig.snap(hero); prevPos.copy(hero.pos);
  squad.spawnWave(['int', 'int', 'int'], 1, hero, true);
  // Warm every shader before the player can click: nothing should compile mid-dogfight. compile() walks hidden
  // objects too (the corvette, missiles, cockpit), but the program variant depends on the render target, so it
  // has to be asked for against the composer's HDR buffer rather than the canvas.
  world.update(0.016, hero.pos, camera); rig.update(0.016, hero, 0, 0, world);
  stage.renderer.setRenderTarget(composer.readBuffer);
  try { await stage.renderer.compileAsync(scene, camera); } catch { /* falls back to compiling on first draw */ }
  stage.renderer.setRenderTarget(null);
  // ...and then actually draw every object once behind the loader. The D3D/Metal backends only finish building a
  // shader on its first real draw call, so a hidden corvette or an empty particle pool would still hitch later.
  const undo = [];
  const force = (o, k, v) => { if (o[k] !== v) { undo.push([o, k, o[k]]); o[k] = v; } };
  scene.traverse((o) => {
    force(o, 'visible', true);
    if (o.isMesh || o.isLine || o.isPoints) force(o, 'frustumCulled', false);
    if (o.isInstancedMesh && o.count === 0) force(o, 'count', 1);
    if (o.geometry && o.geometry.isInstancedBufferGeometry && o.geometry.instanceCount === 0) force(o.geometry, 'instanceCount', 1);
  });
  composer.render(0.016);
  for (const [o, k, v] of undo) o[k] = v;
  composer.render(0.016);
  progress(1); refreshTitle();

  // ms the last frame spent in [simulation, world streaming, effects, HUD, render]: tools/shots.mjs uses it to say what a long frame was doing
  const prof = new Float32Array(5);
  let last = performance.now(), prevNow = last, frames = 0, slowT = 0, fastT = 0, ups = 0, worst = 0, avgDt = 1 / 60;
  function frame(now) {
    requestAnimationFrame(frame);
    const P0 = performance.now(); let P1 = P0, P2 = P0, P3 = P0; // stage timings, see `prof`
    const rdt = Math.min(0.05, (now - last) / 1000); last = now;
    if (rdt <= 0) return;
    avgDt += (Math.min(0.25, (now - prevNow) / 1000) - avgDt) * 0.05; game.fps = 1 / avgDt; // averaged frame *time*, so hitches are not hidden
    worst = Math.max(worst, (now - prevNow) / 1000); prevNow = now;

    // ---- input events (real time)
    input.update();
    let dodge = 0, wantMissile = false, fire = false;
    for (const ev of input.take()) {
      if (ev === 'start') { if (game.state === 'title') start(); else if (game.state === 'dead' && game.deadT > 1.6) relaunch(); else if (game.state === 'pause') { if (menu.quit) toMenu(); else if (!menu.ui && !game.sandbox) setPause(false); } menu.quit = menu.ui = false; } // (in free flight the pause card is an options screen: only P / Esc leaves it)
      else if (ev === 'quit') { if (game.state === 'pause' || (game.state === 'dead' && game.deadT > 1.6)) toMenu(); }
      else if (ev === 'pause') { if (game.state === 'play') setPause(true); else if (game.state === 'pause') setPause(false); }
      else if (ev === 'unlock' || ev === 'blur') setPause(true);
      else if (ev === 'dodgeL') dodge = -1; else if (ev === 'dodgeR') dodge = 1; else if (ev === 'dodge') dodge = 2;
      else if (ev === 'missile') wantMissile = true;
      else if (ev === 'cam') { if (game.state === 'title') pick(menu.mode === 'run' ? 'free' : 'run'); else rig.next(); }
      else if (ev.startsWith('cam')) rig.set(Number(ev[3]));
      else if (ev === 'mute') { const on = audio.toggle(); refreshTitle(); say(on ? 'SOUND ON' : 'SOUND OFF', '#7fe6ff', 1.2); }
      else if (ev === 'sensUp' || ev === 'sensDown') { const v = input.setSens(ev === 'sensUp' ? 0.1 : -0.1); say(`MOUSE SENSITIVITY ${v.toFixed(1)}`, '#7fe6ff', 1.2); $('pauseSens').textContent = v.toFixed(1); }
      else if (ev === 'invert') { const v = input.toggleInvert(); say(v ? 'PITCH INVERTED' : 'PITCH NORMAL', '#7fe6ff', 1.2); $('pauseInv').textContent = v ? 'ON' : 'OFF'; }
    }
    const paused = game.state === 'pause';
    hero.god = invuln(); game.pacify = game.sandbox && !sb.fire;
    if (game.sandbox && sb.boost) hero.energy = 1;
    if (game.sandbox && sb.msl) hero.missiles = MAX_MISSILES; // the rack never empties
    if (game.sandbox && sb.cool) { hero.heat = 0; hero.overheated = false; } // cannons never heat: hold the trigger as long as you like
    if (game.state === 'title' && input.locked) input.unlock(); // the menu needs the real cursor back
    // hit-stop and slow-motion bend simulation time only; the HUD and input stay on the wall clock
    game.stop -= rdt; game.slow -= rdt;
    const dt = paused ? 0 : rdt * (game.stop > 0 ? 0.04 : game.slow > 0 ? 0.3 + 0.7 * clamp(1 - game.slow / 0.5, 0, 1) : 1);
    const playing = game.state === 'play';
    game.time += dt; const time = game.time;

    if (!paused) {
      // ---- hero
      fire = playing && input.fire;
      if (playing) {
        if (game.bot) fire = botFly(dt); else { ctl.mx = input.mx; ctl.my = input.my; ctl.boost = input.boost; ctl.brake = input.brake; ctl.dodge = dodge; }
        game.stats.time += dt;
      }
      hero.update(dt, playing ? ctl : nullCtl, world, time);
      for (const ev of hero.events) {
        if (ev === 'bump') bumped();
        else if (ev === 'roll') { audio.roll(); game.acts.rolls++; }
        else if (ev === 'rearm') audio.rearm();
      }
      if (hero.justOverheated) { hero.justOverheated = false; audio.vent(); say('OVERHEAT — VENTING', '#ff4d33', 1.6); }
      if (hero.overheated && Math.random() < dt * 30) { // vent steam off the dorsal radiators
        _a.set((Math.random() - 0.5) * 0.8, 0.8, 3.2); hero.group.localToWorld(_a);
        fx.smoke.spawn(_a.x, _a.y, _a.z, hero.vel.x * 0.6, hero.vel.y * 0.6 + 3, hero.vel.z * 0.6, 0.45, 0.7, 2.8, 0.75, 0.8, 0.85, 0.24, 0.5);
      }
      if (hero.alive && hero.hull < 35) { // a crippled hull trails smoke and nags
        hero.nozzleWorld(_a); fx.burn(_a, hero.vel, dt, 26, 0.5);
        game.alarmT -= dt; if (game.alarmT <= 0 && playing) { game.alarmT = 1.5; audio.alarm(); }
      }
      if (playing) {
        const a = game.acts; a.steer += Math.hypot(ctl.mx, ctl.my) * dt; a.boost += hero.boostMix * dt; a.brake += hero.brakeMix * dt;
        // deck skim: flying low is dangerous, so it pays — faster boost regen, banked score, a frozen chain timer
        const sk = game.skim, low = hero.alive && hero.pos.y < 22 && hero.speed > 110;
        sk.on = low; hero.regenK = low ? 2.5 : 1;
        if (low) { sk.off = 0; sk.t += dt; if (sk.t > 0.5) { sk.t = 0; const p = 10 * game.chain; game.score += p; sk.bank += p; } if (hero.pos.y < 15) fx.wake(hero.pos, hero.vel, 1); }
        else { sk.off += dt; if (sk.off > 2) sk.bank = 0; }
        // crane threading: burning through a gantry gap refuels the afterburner
        game.threadCd -= dt;
        if (hero.alive && game.threadCd <= 0 && world.threaded(prevPos, hero.pos)) {
          game.threadCd = 1.5;
          // only a pass at afterburner speed counts: the reward is the fuel to keep that line going
          if (hero.boostMix > 0.6) { hero.energy = Math.min(1, hero.energy + 0.4); if (game.chain > 1) game.chainT = CHAIN_T; addScore(100, hero.pos, 'THREADED', '#ffd24a', true); audio.thread(); fx.burst(hero.pos, [1, 3, 4], 22, 60, 1.4); }
        }
        if (!low) game.chainT -= dt;
        if (game.chainT <= 0 && game.streak > 0) chainBreak();
        if (!hero.alive) die();
      }
      prevPos.copy(hero.pos);
      if (game.state === 'dead') game.deadT += rdt;

      // ---- hostiles, munitions, salvage
      squad.update(dt, hero, world, game, fx, time);
      boss.update(dt, hero, game, fx, time);
      missiles.update(dt, hero, world, game, fx);
      scrap.update(dt, hero, fx, collect);
      targets.length = 0;
      for (const e of squad.list) if (e.alive) targets.push(e);
      for (const p of boss.targets) targets.push(p);

      // ---- ramming and hull contact
      if (hero.alive && playing) {
        for (const e of squad.list) {
          if (!e.alive) continue;
          const d2 = e.pos.distanceToSquared(hero.pos), close = d2 < 46 * 46;
          if (close && !e.near) audio.flyby(clamp(e.speed / 240, 0.4, 1));
          e.near = close;
          if (d2 < e.hitR2 * 0.9 + 9 && hero.bumpCd <= 0 && hero.rollT <= 0) {
            _n.subVectors(hero.pos, e.pos).normalize(); hero.bumpCd = 0.5; hero.bumpNormal.copy(_n);
            hero.pos.addScaledVector(_n, 2); hero.damage(e.T.ram, _n); bumped(); hitTarget(e, 6, true);
          }
        }
        const depth = boss.collide(hero.pos, 2.3, _n);
        if (depth > 0) { const n0 = hero.events.length; hero.deflect(_n, depth, 8, 16); if (hero.events.length > n0) bumped(); }
      }
    }

    // ---- camera
    rig.update(dt, hero, fx.trauma, time, solid);
    fill.position.set(hero.pos.x + Math.sin(rig.yaw) * 9, hero.pos.y + 5.5, hero.pos.z + Math.cos(rig.yaw) * 9);
    fill.intensity = hero.alive ? (rig.mode === 1 ? 30 : 150) : 0;

    if (!paused) {
      // ---- aiming: bolts converge on the reticle ray (boresight for pad / touch / tactical view)
      const stickAim = input.device === 'mouse' && rig.mode !== 2 && !game.bot;
      if (!stickAim) aimDir.copy(hero.fwd);
      else {
        _ray.set((input.px / innerWidth) * 2 - 1, -(input.py / innerHeight) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
        aimDir.copy(camera.position).addScaledVector(_ray, 650).sub(hero.pos).normalize();
        const ang = aimDir.angleTo(hero.fwd);
        if (ang > 0.5) aimDir.lerp(hero.fwd, 1 - 0.5 / ang).normalize();
      }
      _a.copy(hero.pos).addScaledVector(hero.fwd, 600).project(camera);
      bore.x = (_a.x * 0.5 + 0.5) * innerWidth; bore.y = (-_a.y * 0.5 + 0.5) * innerHeight;

      // ---- target lock: closest to the aim line; holding it spins up the missile seeker
      let best = null, bestS = stickAim ? 0.42 : 0.5;
      for (const e of targets) {
        _a.subVectors(e.pos, hero.pos); const d = _a.length(); if (d > 1500) continue;
        let s = aimDir.angleTo(_a) + d * 0.00012 - (e === game.lock ? 0.025 : 0) - (e.prio || 0);
        if (s < bestS && e.kind === 'part' && boss.occluded(hero.pos, e)) s += 0.35; // hidden behind its own hull from here
        if (s < bestS) { bestS = s; best = e; }
      }
      if (best !== game.lock) { game.lock = best; game.lockT = 0; game.toned = false; if (best && playing) audio.lock(); }
      if (game.lock && playing) {
        game.lockT += dt; if (game.lock.lockedT !== undefined) game.lock.lockedT = Math.min(1, game.lock.lockedT + dt * 1.5);
        if (game.lockT >= LOCK_T && !game.toned && hero.missiles > 0) { game.toned = true; audio.mslTone(); }
      }

      // ---- missiles
      if (wantMissile && playing && hero.alive) {
        if (hero.missiles > 0 && hero.missileCd <= 0) {
          const tgt = game.lock && game.lockT >= LOCK_T ? game.lock : null;
          hero.rackWorld(hero.missiles - 1, _b);
          if (missiles.fire(_b, tgt ? hero.fwd : aimDir, hero.vel, tgt, true)) {
            if (hero.missiles === MAX_MISSILES) hero.missileT = 0;
            hero.missiles--; hero.missileCd = 0.3; audio.missile(); rig.punch = 1; game.acts.missiles++; game.stats.missiles++; input.rumble(0.4, 0.7, 140);
          }
        } else if (hero.missiles <= 0) audio.deny();
      }

      // ---- cannons: MK I alternates barrels, MK II fires both, MK IV adds a heavy nose lance
      if (hero.tryFire(fire)) {
        _c.copy(hero.pos).addScaledVector(aimDir, 520);
        if (game.lock) {
          const e = game.lock, d = e.pos.distanceTo(hero.pos);
          _a.copy(e.pos).addScaledVector(e.vel, d / BOLT_SPEED);
          if (_n.subVectors(_a, hero.pos).angleTo(aimDir) < (stickAim ? 0.12 : 0.26)) _c.copy(_a);
        }
        const twin = hero.tier >= 2;
        for (let i = 0; i < 2; i++) {
          if (!twin && i !== hero.gun) continue;
          hero.muzzleWorld(i, _b); _dir.subVectors(_c, _b).normalize();
          fx.bolt(_b, _dir, BOLT_SPEED, 0); fx.muzzle(_b, _dir, 0, hero.vel); game.stats.shots++; game.acts.shots++;
        }
        if (hero.tier >= 4 && hero.gun) { hero.muzzleWorld(2, _b); _dir.subVectors(_c, _b).normalize(); fx.bolt(_b, _dir, BOLT_SPEED, 3); fx.muzzle(_b, _dir, 3, hero.vel); audio.lance(); game.stats.shots++; }
        audio.shot(hero.tier);
      }

      // ---- bolt collisions (swept against this frame's travel)
      for (const b of fx.bolts) {
        if (!b.alive) continue;
        _b.copy(b.v).multiplyScalar(dt); const L2 = _b.lengthSq() || 1;
        if (b.player) {
          let hit = false;
          for (const e of targets) {
            _a.subVectors(e.pos, b.p);
            const t = clamp(_a.dot(_b) / L2, 0, 1);
            if (_a.addScaledVector(_b, -t).lengthSq() < e.hitR2) {
              b.alive = false; hit = true; game.stats.hits++;
              _c.copy(b.p).addScaledVector(_b, t); _n.copy(b.v).normalize().negate();
              fx.sparks(_c, _n, b.kind === 3 ? 14 : 9, [3, 8, 2]); audio.hit();
              hitTarget(e, b.dmg, false);
              break;
            }
          }
          if (!hit) for (const m of missiles.pool) { // seekers can be shot out of the sky
            if (!m.alive || m.friendly) continue;
            _a.subVectors(m.pos, b.p); const t = clamp(_a.dot(_b) / L2, 0, 1);
            if (_a.addScaledVector(_b, -t).lengthSq() < m.hitR2) { b.alive = false; hit = true; m.hp -= b.dmg; if (m.hp <= 0) { game.stats.hits++; addScore(100, m.pos, 'INTERCEPT', '#7fe6ff'); } break; }
          }
          if (!hit && boss.collide(b.p, 0.6, _n, true) > 0) { b.alive = false; fx.sparks(b.p, _n, 5, boss.phase === 1 ? [2, 5, 8] : [8, 4, 1.5], 45); if (Math.random() < 0.3) audio.deflect(); }
        } else if (hero.alive) {
          _a.subVectors(hero.pos, b.p);
          const t = clamp(_a.dot(_b) / L2, 0, 1);
          if (_a.addScaledVector(_b, -t).lengthSq() < (b.kind === 2 ? 16 : 9) && hero.rollT <= 0) { b.alive = false; game.heroHit(b.dmg, b.v, null); }
        }
        if (b.alive && (b.p.y < 0.6 || world.collide(b.p, 0.5, _n) > 0)) {
          b.alive = false; if (b.p.y < 0.6) _n.set(0, 1, 0);
          fx.sparks(b.p, _n, 5, b.player ? [3, 7, 2] : [8, 2, 1.5], 45);
        }
      }

      // ---- waves
      if (playing && !game.sandbox && squad.list.length === 0 && !boss.active) {
        if (!game.cleared) { game.cleared = true; const bonus = 500 * game.wave; game.score += bonus; say(`WAVE ${String(game.wave).padStart(2, '0')} CLEAR   +${bonus}`, '#9dff4f', 2.2); }
        game.waveT += dt;
        if (game.waveT > 2.8) startWave(game.wave + 1);
      }
      // seeker warning beeps faster as it closes
      const threats = missiles.threats;
      if (threats && playing) { game.warnT -= dt; if (game.warnT <= 0) { game.warnT = 0.22; audio.warn(); } }

      // ---- flight school
      if (playing && game.lesson < LESSONS.length) {
        game.lessonT += dt;
        if ((game.sandbox && LESSONS[game.lesson].combat) || (game.lessonT > 1.6 && LESSONS[game.lesson].done(game.acts)) || game.lessonT > (game.lesson === LESSONS.length - 1 ? 8 : 14)) {
          game.lesson++; game.lessonT = -0.7;
          while (game.lesson < LESSONS.length - 1 && LESSONS[game.lesson].done(game.acts)) game.lesson++; // already learned by doing
          if (game.lesson >= LESSONS.length && !game.sandbox) store.set('tut', true);
        }
      }

      // ---- world, sky, fx
      P1 = performance.now();
      world.update(dt, hero.pos, camera);
      P2 = performance.now();
      stage.update(dt, time, hero);
      for (let i = 0; i < 2; i++) {
        _a.set(i ? 5 : -5, -0.24, 4.6); hero.group.localToWorld(_a);
        _b.set(1, 0, 0).applyQuaternion(hero.group.quaternion);
        vapor[i].update(dt, _a, _b);
        vapor[i].mat.uniforms.uA.value = hero.alive ? clamp(hero.boostMix * 0.9 + hero.brakeMix * 0.6 + Math.abs(hero.rollVel) * 0.2 + (hero.rollT > 0 ? 0.35 : 0), 0, 1) : 0;
      }
      fx.update(dt, camera, hero, time);
      fx.flash = Math.max(0, fx.flash - (rdt - dt) * 2.4); // the white-out always clears in real time, even in slow motion
      const tone = game.lockT >= LOCK_T && hero.missiles > 0;
      // `targets` was gathered before this frame's hits landed, so skip anything that died (or whose ship is going down) since
      for (const e of targets) { if (game.state === 'title' || !e.alive || (e.owner && e.owner.dying > 0)) e.marker.hide(); else e.marker.update(rdt, camera, e, e === game.lock ? (tone ? 2 : 1) : 0, time); }
      audio.engine(clamp((hero.speed - 150) / 175, -0.4, 1), hero.boostMix, hero.brakeMix);
      // the score leans in when things are close and hot
      let heat = 0; for (const e of squad.list) if (e.alive && e.pos.distanceToSquared(hero.pos) < 500 * 500) heat += e.state === 'attack' ? 0.3 : 0.16;
      audio.target = playing ? clamp(0.15 + heat + (boss.active ? 0.6 : 0) + (game.chain - 1) * 0.06, 0, 1) : 0;
    }

    // ---- HUD + cockpit instruments
    const lesson = game.lesson < LESSONS.length && game.lessonT > 0 ? LESSONS[game.lesson] : null;
    const s = {
      hero, enemies: squad.list, lock: game.lock, lockK: clamp(game.lockT / LOCK_T, 0, 1), camera, time, state: paused || frames < 2 ? 'play' : game.state, // (first frames, under the loader, warm the HUD fonts)
      score: game.score, best: game.best, newBest: game.newBest, wave: game.wave, sandbox: game.sandbox, hostiles: targets.length, chain: game.chain, chainK: game.chainT / CHAIN_T,
      mode: rig.mode, cursor: { x: input.px, y: input.py }, radius: input.radius, bore, device: game.bot ? 'pad' : input.device, deadT: game.deadT, stats: game.stats,
      boss: boss.active ? boss : null, missiles: missiles.pool, threats: missiles.threats, scrap: scrap.list, skim: game.skim,
      tut: lesson ? { keys: lesson.keys[input.device], text: lesson.text[input.device] || lesson.text } : null,
    };
    if (hero.cockpit.group.visible && !paused) hero.cockpit.draw(rdt, s);
    P3 = performance.now();
    hud.draw(rdt, s);

    // ---- post uniforms + render
    const u = final.uniforms;
    game.ca = Math.max(0, game.ca - rdt * 3.5);
    game.gray = damp(game.gray, paused ? 0.55 : game.state === 'dead' ? 0.7 : 0, 4, rdt);
    u.uBoost.value = hero.boostMix * (rig.mode === 1 ? 0.6 : 1);
    hero.nozzleWorld(_a).project(camera);
    u.uHeatPos.value.set(_a.x * 0.5 + 0.5, _a.y * 0.5 + 0.5);
    u.uHeatAmt.value = hero.alive && rig.mode === 0 && rig.blend >= 1 ? 0.7 + 0.8 * hero.boostMix : 0;
    u.uDamage.value = Math.max(hero.flash, hero.alive && hero.hull < 35 ? 0.16 + 0.1 * Math.sin(time * 6) : 0);
    u.uFlash.value = fx.flash; u.uGray.value = game.gray; u.uCA.value = game.ca + hero.boostMix * 0.12;
    const P4 = performance.now();
    composer.render(rdt);
    const P5 = performance.now(); prof[0] = P1 - P0; prof[1] = P2 - P1; prof[2] = P3 - P2; prof[3] = P4 - P3; prof[4] = P5 - P4;
    frames++;

    // ---- dynamic resolution: shed 3D pixels (never HUD sharpness) if the frame rate sags
    if (playing && game.stats.time > 4) {
      slowT = game.fps < 50 ? slowT + rdt : 0; fastT = game.fps > 58.5 ? fastT + rdt : 0;
      if (slowT > 0.6 && stage.scale > 0.5) { stage.setScale(Math.max(0.5, stage.scale * clamp(Math.sqrt(game.fps / 60), 0.7, 0.9))); slowT = 0; fastT = 0; }
      else if (fastT > 12 && stage.scale < 1 && ups < 2) { ups++; stage.setScale(Math.min(1, stage.scale * 1.15)); fastT = 0; }
    }
  }

  window.addEventListener('resize', () => { stage.resize(); hud.resize(); });
  window.__game = {
    stage, world, game, hero, squad, boss, missiles, scrap, rig, fx, input, audio, hud, targets,
    get frames() { return frames; }, get worst() { return worst; }, resetWorst() { worst = 0; }, prof, ready: true,
    debug: { wave: (w) => { squad.clear(); boss.hide(); startWave(w); }, hurt: (d) => { hero.god = invuln(); game.heroHit(d, _a.set(0, 0, 1), null); }, scrap: (n) => scrap.drop(_a.copy(hero.pos).addScaledVector(hero.fwd, 120), hero.vel, n) },
  };
  requestAnimationFrame(frame);
  const loader = $('loader'); if (loader) { loader.classList.add('gone'); setTimeout(() => loader.remove(), 700); }
}

boot().catch((e) => {
  console.error(e);
  const l = $('loadText'); if (l) l.textContent = 'This build needs WebGL2. ' + (e && e.message ? e.message : '');
});

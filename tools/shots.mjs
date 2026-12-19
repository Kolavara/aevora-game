// Headless verification: build, serve, then actually play the game with real input.
//   1. manual pass  — mouse/keyboard through every view and mechanic, 1280x720 screenshots
//   2. bot pass     — the built-in test pilot fights waves, salvages, then takes on the corvette
//   3. device pass  — pointer-lock path, a mocked gamepad, and a phone-sized touch context
//   4. pace pass    — a second, vsync'd browser plays a whole run at dpr 1 and 2 and reports every long frame
// Passes 1-3 run with the frame-rate limit off so they finish quickly; that makes the page outrun the GPU and stall on
// back-pressure, so frame pacing is only ever judged in pass 4.
// Any console error or failed expectation fails the run.
import { build, preview } from 'vite';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'shots');
mkdirSync(out, { recursive: true });
const only = process.argv[2] || 'all';

await build({ root, logLevel: 'warn' });
const server = await preview({ root, preview: { port: 4317, strictPort: false }, logLevel: 'warn' });
const url = server.resolvedUrls.local[0];

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || 'chrome', headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--autoplay-policy=no-user-gesture-required'],
});
const errors = [], fails = [];
const expect = (ok, what) => { console.log((ok ? '  ok   ' : '  FAIL ') + what); if (!ok) fails.push(what); };
const open = async (query, opts = {}, tag = '') => {
  const { init, ...ctxOpts } = opts;
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, ...ctxOpts });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + m.text()); });
  page.on('pageerror', (e) => errors.push(tag + 'PAGEERROR ' + e.message));
  if (init) await page.addInitScript(init);
  await page.goto(url + query);
  await page.waitForFunction(() => window.__game && window.__game.ready && window.__game.frames > 5, null, { timeout: 120000 });
  return page;
};
const shot = async (page, name) => { await page.screenshot({ path: path.join(out, name + '.png') }); console.log('shot', name); };
// wait until the pilot is looking at something worth photographing
const framed = (page, what, range, timeout = 40000) => page.waitForFunction(([what, range]) => {
  const g = window.__game, h = g.hero;
  const p = what === 'core' ? (g.boss.phase === 2 ? g.boss.parts[5].pos : null) : what === 'boss' ? (g.boss.active ? g.boss.pos : null) : (g.squad.list.find((e) => e.type === what && e.alive) || {}).pos;
  if (!p) return false;
  const dx = p.x - h.pos.x, dy = p.y - h.pos.y, dz = p.z - h.pos.z, d = Math.hypot(dx, dy, dz);
  return d < range && d > 60 && (dx * h.fwd.x + dy * h.fwd.y + dz * h.fwd.z) / d > 0.95;
}, [what, range], { timeout }).then(() => true).catch(() => false);
const info = (page) => page.evaluate(() => {
  const g = window.__game, G = g.game, h = g.hero;
  return { state: G.state, fps: Math.round(G.fps), worstMs: Math.round(g.worst * 1000), sandbox: G.sandbox, score: G.score, wave: G.wave, chain: G.chain, kills: G.stats.kills, scrap: h.scrap, tier: h.tier, msl: h.missiles, hull: Math.round(h.hull), shield: Math.round(h.shield), y: Math.round(h.pos.y), speed: Math.round(h.speed), enemies: g.squad.list.length, boss: g.boss.active ? g.boss.phase : 0, scale: g.stage.scale };
});

// ------------------------------------------------------------------ 1. manual pass
if (only === 'all' || only === 'manual') {
  console.log('\n== manual pass');
  const page = await open('?nolock&tut');
  const wait = (ms) => page.waitForTimeout(ms);
  console.log('renderer', await page.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a'; }));
  await page.mouse.move(640, 360);
  await wait(2500);
  await shot(page, '01-title');
  expect((await info(page)).state === 'title', 'boots to the title screen');

  await page.mouse.click(640, 360);
  await wait(700);
  expect((await info(page)).state === 'play', 'click launches');
  await page.mouse.move(650, 350);
  await page.keyboard.down('ShiftLeft');
  await page.mouse.down({ button: 'left' });
  await wait(1500);
  await shot(page, '02-chase-boost-fire');
  let i = await info(page);
  expect(i.speed > 230, `shift boosts (speed ${i.speed})`);
  await page.keyboard.up('ShiftLeft');
  await page.waitForFunction(() => window.__game.game.stats.kills > 0, null, { timeout: 15000 }).catch(() => {});
  await wait(120);
  await shot(page, '03-chase-kill');
  i = await info(page); console.log(i);
  expect(i.kills > 0, 'LMB cannons score a kill');

  // lock-on missile
  await page.mouse.up({ button: 'left' });
  await page.mouse.move(640, 352);
  const toned = await page.waitForFunction(() => { const G = window.__game.game; return G.lock && G.lockT >= 0.7; }, null, { timeout: 12000 }).then(() => true).catch(() => false);
  expect(toned, 'holding a target spins up a missile lock');
  await shot(page, '04-missile-lock');
  await page.mouse.click(640, 352, { button: 'right' });
  await wait(260);
  await shot(page, '05-missile-away');
  i = await info(page);
  expect(i.msl === 3, `RMB launches a missile (rack ${i.msl}/4)`);
  await page.mouse.down({ button: 'left' });

  // cockpit + tactical
  await page.keyboard.press('Digit2'); await wait(1500); await shot(page, '06-cockpit');
  await wait(900); await shot(page, '07-cockpit-combat');
  await page.keyboard.press('Digit3'); await wait(1600); await shot(page, '08-tactical');
  await page.keyboard.press('KeyC'); await wait(1100);
  expect(await page.evaluate(() => window.__game.rig.mode) === 0, 'C cycles the camera back to chase');

  // dodge roll + airbrake
  await page.mouse.up({ button: 'left' });
  const x0 = await page.evaluate(() => window.__game.hero.pos.x);
  await page.keyboard.press('KeyD'); await wait(260); await shot(page, '09-dodge-roll'); await wait(500);
  const x1 = await page.evaluate(() => window.__game.hero.pos.x);
  expect(Math.abs(x1 - x0) > 12, `D dodge side-steps (${(x1 - x0).toFixed(1)} units)`);
  await page.keyboard.down('KeyS'); await wait(1300);
  i = await info(page); expect(i.speed < 115, `S airbrake slows (speed ${i.speed})`);
  await shot(page, '10-airbrake');
  await page.keyboard.up('KeyS');

  // settings + pause
  await page.keyboard.press('BracketRight');
  expect(await page.evaluate(() => window.__game.input.sens) > 1, '] raises mouse sensitivity');
  await page.keyboard.press('BracketLeft');
  await page.keyboard.press('KeyP'); await wait(500);
  const t0 = await page.evaluate(() => window.__game.game.time); await wait(400);
  const t1 = await page.evaluate(() => window.__game.game.time);
  expect((await info(page)).state === 'pause' && t1 === t0, 'P pauses and freezes the simulation');
  await shot(page, '11-pause');
  await page.mouse.click(640, 360); await wait(300);
  expect((await info(page)).state === 'play', 'click resumes');

  // sound: starts muted, M turns it on, and something is audibly playing
  expect(await page.evaluate(() => window.__game.audio.on) === false, 'audio starts muted');
  await page.keyboard.press('KeyM'); await page.mouse.down({ button: 'left' }); await wait(1500);
  const rms = await page.evaluate(() => window.__game.audio.rms());
  expect(rms > 0.002, `M enables sound (output RMS ${rms.toFixed(4)})`);
  await page.keyboard.press('KeyM'); await page.mouse.up({ button: 'left' });

  // salvage + cannon tier, low-altitude skim
  await page.evaluate(() => { const g = window.__game; g.game.god = true; g.debug.scrap(8); });
  await page.mouse.move(640, 360);
  await page.waitForFunction(() => window.__game.hero.tier >= 2, null, { timeout: 8000 }).catch(() => {});
  i = await info(page); expect(i.tier >= 2 && i.scrap >= 6, `scrap upgrades the cannons (tier ${i.tier}, scrap ${i.scrap})`);
  await shot(page, '12-tier-up');
  await page.mouse.move(640, 420); await wait(1500); await page.mouse.move(640, 360);
  await page.waitForFunction(() => window.__game.game.skim.on, null, { timeout: 6000 }).catch(() => {});
  await page.mouse.down({ button: 'left' }); await wait(500);
  await shot(page, '13-deck-skim');
  expect(await page.evaluate(() => window.__game.game.skim.bank > 0 || window.__game.game.skim.on), 'deck skim registers');
  await page.mouse.up({ button: 'left' });
  await page.mouse.move(640, 330); await wait(900); await page.mouse.move(640, 360);

  // death + debrief + relaunch
  await page.evaluate(() => { const g = window.__game; g.game.god = false; g.debug.hurt(500); });
  await wait(2600);
  await shot(page, '14-debrief');
  expect((await info(page)).state === 'dead', 'losing the hull ends the run');
  await page.mouse.click(640, 360); await wait(600);
  i = await info(page); expect(i.state === 'play' && i.score === 0 && i.tier === 1, 'click relaunches a clean run');
  console.log(i);
  await page.context().close();
}

// ------------------------------------------------------------------ 1b. menu + free flight
if (only === 'all' || only === 'menu') {
  console.log('\n== menu pass');
  const page = await open('?nolock', {}, '[menu] ');
  const wait = (ms) => page.waitForTimeout(ms);
  const sel = () => page.evaluate(() => document.querySelector('#menu .item.sel').dataset.mode);
  await wait(900);
  expect((await sel()) === 'run', 'menu opens on the salvage run');
  await page.keyboard.press('ArrowDown'); await wait(300);
  expect((await sel()) === 'free', 'arrow keys move the selection');
  await page.mouse.move(250, 330); await page.mouse.move(260, 332); await wait(200);
  await shot(page, '26-menu');
  await page.mouse.move(640, 60); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await wait(200);
  if ((await sel()) !== 'free') await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter'); await wait(1200);
  await page.mouse.move(760, 330); await page.mouse.down(); await page.keyboard.down('ShiftLeft'); await wait(6000); await page.keyboard.up('ShiftLeft'); await page.mouse.up();
  let i = await info(page);
  expect(i.state === 'play' && i.sandbox && i.enemies === 0 && i.boss === 0, `free flight launches with no hostiles (${i.enemies} enemies)`);
  await shot(page, '27-free-flight');
  await page.evaluate(() => window.__game.debug.hurt(500)); await wait(1500);
  i = await info(page);
  expect(i.state === 'play' && i.hull === 100 && i.enemies === 0 && i.wave === 1, 'free flight: no damage, no waves ever arrive');
  // free-flight options on the pause card
  await page.keyboard.press('KeyP'); await wait(300);
  await page.click('#sbPanel [data-sb="tier"] [data-v="3"]'); await page.click('#sbPanel [data-v="static"]'); await page.click('#sbPanel [data-v="bruiser"]'); await wait(300);
  const sb1 = await page.evaluate(() => { const g = window.__game; return { state: g.game.state, tier: g.hero.tier, n: g.squad.list.filter((e) => e.static).length, all: g.squad.list.length, p: g.squad.list.filter((e) => e.static).map((e) => e.pos.x + e.pos.y + e.pos.z) }; });
  expect(sb1.state === 'pause' && sb1.tier === 3 && sb1.n === 6 && sb1.all === 8, `options: MK III selected, 6 static targets and 2 gunships spawned, still paused (tier ${sb1.tier}, ${sb1.n} static, ${sb1.all} total)`);
  await shot(page, '28-sandbox-options');
  await page.mouse.click(30, 700); await page.waitForTimeout(200); await page.keyboard.press('KeyP'); await wait(400);
  await page.mouse.move(640, 360); await page.mouse.down(); await wait(5000); await page.mouse.up();
  const sb2 = await page.evaluate(() => { const g = window.__game; return { state: g.game.state, hull: g.hero.hull, p: g.squad.list.filter((e) => e.static).map((e) => e.pos.x + e.pos.y + e.pos.z), bolts: g.fx.bolts.filter((b) => b.alive && !b.player).length }; });
  expect(sb2.state === 'play' && sb2.p.every((v) => sb1.p.includes(v)), 'static targets stay exactly where they were put');
  expect(sb2.bolts === 0 && sb2.hull === 100, 'targets hold fire by default');
  await shot(page, '29-sandbox-targets');
  await page.keyboard.press('KeyP'); await wait(300);
  await page.click('#sbPanel [data-sb="fire"] [data-v="1"]'); await page.click('#sbPanel [data-sb="invuln"] [data-v="0"]'); await page.click('#sbPanel [data-v="int"]');
  await page.mouse.click(30, 700); await page.waitForTimeout(200); await page.keyboard.press('KeyP'); await wait(300);
  const hit = await page.waitForFunction(() => { const g = window.__game; return g.hero.hull < 100 || g.hero.shield < 100 || g.game.state === 'dead'; }, null, { timeout: 45000, polling: 250 }).then(() => true).catch(() => false);
  expect(hit, 'with fire on and invulnerability off, hostiles can hurt you');
  if ((await info(page)).state === 'dead') { await wait(2200); await page.mouse.click(640, 360); await wait(500); }
  await page.keyboard.press('KeyP'); await wait(300); if ((await info(page)).state !== 'pause') { await page.keyboard.press('KeyP'); await wait(300); }
  await page.keyboard.press('KeyQ'); await wait(900);
  i = await info(page);
  expect(i.state === 'title' && !(await page.evaluate(() => document.getElementById('title').classList.contains('gone'))), 'Q on the pause screen returns to the menu');
  await page.keyboard.press('ArrowUp'); await wait(150); if ((await sel()) !== 'run') await page.keyboard.press('ArrowUp');
  await page.mouse.click(640, 360); await wait(700);
  i = await info(page);
  expect(i.state === 'play' && !i.sandbox && i.enemies === 3, 'the salvage run still starts from the menu with its three pirates');
  await page.context().close();
  // with real pointer capture: choosing options must not grab the cursor back
  const lp = await open('', {}, '[menu-lock] ');
  await lp.waitForTimeout(600); await lp.keyboard.press('ArrowDown'); await lp.mouse.click(640, 360); await lp.waitForTimeout(700);
  const wasLocked = await lp.evaluate(() => window.__game.input.locked);
  await lp.keyboard.press('KeyP'); await lp.waitForTimeout(400);
  await lp.click('#sbPanel [data-sb="tier"] [data-v="2"]'); await lp.waitForTimeout(300); await lp.click('#sbPanel [data-v="static"]'); await lp.waitForTimeout(500);
  await lp.click('#sbPanel [data-sb="boost"] [data-v="1"]');
  const st = await lp.evaluate(() => { const g = window.__game; return { locked: g.input.locked, state: g.game.state, tier: g.hero.tier, n: g.squad.list.length, off: Math.max(...g.squad.list.map((e) => e.group.position.distanceTo(e.pos))) }; });
  expect(st.off < 1, `targets spawned while paused are drawn where they are (${st.off.toFixed(1)})`);
  expect(st.state === 'pause' && !st.locked && st.tier === 2 && st.n === 6, `cursor stays free while picking several options (captured in flight: ${wasLocked}, after two picks: ${st.locked})`);
  await lp.keyboard.press('KeyP'); await lp.waitForTimeout(500);
  const st2 = await lp.evaluate(() => { const g = window.__game; return { locked: g.input.locked, state: g.game.state }; });
  expect(st2.state === 'play', `P resumes flight (cursor recaptured: ${st2.locked})`);
  await lp.waitForTimeout(700);
  const st3 = await lp.evaluate(() => { const g = window.__game; return { mx: g.input.mx, my: g.input.my, dbg: JSON.stringify({ vx: g.input.vx, vy: g.input.vy, px: g.input.px, py: g.input.py, locked: g.input.locked, dev: g.input.device, keys: [...g.input.keys], since: Math.round(performance.now() - g.input.lockAt), W: innerWidth, H: innerHeight }) }; });

  expect(Math.abs(st3.mx) < 0.05 && Math.abs(st3.my) < 0.05, `no steering lurch after resuming from the options (stick ${st3.mx.toFixed(2)}, ${st3.my.toFixed(2)})` + (Math.abs(st3.mx) + Math.abs(st3.my) > 0.05 ? ' ' + st3.dbg : ''));
  await lp.keyboard.down('ShiftLeft'); await lp.waitForTimeout(6000);
  const e6 = await lp.evaluate(() => ({ e: window.__game.hero.energy, v: window.__game.hero.speed }));
  await lp.keyboard.up('ShiftLeft');
  expect(e6.e > 0.99 && e6.v > 300, `unlimited boost: still at full boost after 6 s of afterburner (energy ${e6.e.toFixed(2)}, speed ${Math.round(e6.v)})`);
  await lp.keyboard.press('KeyP'); await lp.waitForTimeout(300); await lp.click('#sbPanel [data-sb="cool"] [data-v="1"]'); await lp.click('#sbPanel [data-sb="msl"] [data-v="1"]'); await lp.keyboard.press('KeyP'); await lp.waitForTimeout(300);
  const shots0 = await lp.evaluate(() => window.__game.game.stats.shots);
  await lp.keyboard.down('Space'); await lp.waitForTimeout(8000);
  const h8 = await lp.evaluate(() => { const g = window.__game; return { heat: g.hero.heat, over: g.hero.overheated, shots: g.game.stats.shots }; });
  await lp.keyboard.up('Space');
  expect(!h8.over && h8.heat < 1 && h8.shots - shots0 > 80, `no overheat: 8 s of continuous fire, guns still cold (heat ${h8.heat.toFixed(1)}, ${h8.shots - shots0} shots)`);
  await lp.evaluate(() => { window.__game.hero.missiles = 0; }); await lp.waitForTimeout(300);
  expect((await lp.evaluate(() => window.__game.hero.missiles)) === 4, 'unlimited missiles: an emptied rack is full again at once');
  await lp.keyboard.press('Digit2'); await lp.waitForTimeout(60);
  await lp.screenshot({ path: path.join(out, '30-cockpit-switch.png') });
  await lp.context().close();
}

// ------------------------------------------------------------------ 2. bot pass
if (only === 'all' || only === 'bot') {
  console.log('\n== bot pass');
  const page = await open('?nolock&bot', {}, '[bot] ');
  const wait = (ms) => page.waitForTimeout(ms);
  await page.mouse.click(640, 360);
  await page.evaluate(() => { window.__game.game.god = true; });
  await page.waitForFunction(() => window.__game.game.wave >= 3, null, { timeout: 110000 }).catch(() => {});
  let i = await info(page); console.log(i);
  expect(i.wave >= 3, `test pilot clears waves on its own (wave ${i.wave}, kills ${i.kills})`);
  expect(i.scrap > 0, `salvage is collected in normal play (scrap ${i.scrap})`);
  await page.waitForFunction(() => window.__game.squad.list.some((e) => e.type === 'ace'), null, { timeout: 20000 }).catch(() => {});
  await wait(2500);
  await shot(page, '15-wave3-ace');

  // gunships
  await page.evaluate(() => window.__game.debug.wave(4));
  expect(await page.evaluate(() => window.__game.squad.list.some((e) => e.type === 'bruiser')), 'wave 4 brings a gunship');
  if (!(await framed(page, 'bruiser', 420))) console.log('  (gunship was not in frame for its screenshot this run)');
  await shot(page, '16-gunship');

  // corvette
  await page.evaluate(() => window.__game.debug.wave(5));
  await wait(400);
  expect((await info(page)).boss === 1, 'wave 5 spawns the corvette');
  await framed(page, 'boss', 520, 60000);
  await shot(page, '17-boss-approach');
  await page.waitForFunction(() => window.__game.boss.engineFrac < 0.8, null, { timeout: 60000 }).catch(() => {});
  const hp1 = await page.evaluate(() => window.__game.boss.engineFrac);
  expect(hp1 < 1, `the drives take damage from play (1.00 -> ${hp1.toFixed(2)})`);
  await framed(page, 'boss', 420);
  await shot(page, '18-boss-fight');
  console.log(await info(page));
  // hurry the fight along: leave each drive one hit from death, then let the pilot finish them
  await page.evaluate(() => { for (const p of window.__game.boss.parts) if (p.name === 'engine' && p.alive) p.hp = 1; });
  const ph2 = await page.waitForFunction(() => window.__game.boss.phase === 2, null, { timeout: 60000 }).then(() => true).catch(() => false);
  expect(ph2, 'destroying both drives exposes the core');
  await framed(page, 'core', 420, 30000);
  await shot(page, '19-boss-core-exposed');
  await page.evaluate(() => { const c = window.__game.boss.parts[5]; c.hp = Math.min(c.hp, 4); });
  const dying = await page.waitForFunction(() => window.__game.boss.dying > 0, null, { timeout: 60000 }).then(() => true).catch(() => false);
  expect(dying, 'the exposed core can be killed');
  await wait(1700);
  await shot(page, '20-boss-cookoff');
  const down = await page.waitForFunction(() => !window.__game.boss.active, null, { timeout: 20000 }).then(() => true).catch(() => false);
  await wait(350);
  await shot(page, '21-boss-down');
  expect(down, 'the corvette goes down');
  await page.waitForFunction(() => window.__game.game.wave >= 6, null, { timeout: 30000 }).catch(() => {});
  i = await info(page); console.log(i);
  expect(i.wave >= 6, 'play continues to wave 6 after the corvette');
  await page.context().close();
}

// ------------------------------------------------------------------ 3. device pass
if (only === 'all' || only === 'device') {
  console.log('\n== device pass');
  // pointer lock (may be unavailable headless: the game must then fall back to the real cursor)
  let page = await open('', {}, '[lock] ');
  await page.mouse.click(640, 360); await page.waitForTimeout(600);
  const locked = await page.evaluate(() => window.__game.input.locked);
  console.log('  pointer lock granted in this browser:', locked);
  if (locked) {
    await page.mouse.move(760, 300); await page.waitForTimeout(300);
    const v = await page.evaluate(() => { const i = window.__game.input; return [i.vx, i.vy, i.mx]; });
    expect(Math.abs(v[0]) > 20 && Math.abs(v[2]) > 0.05, `locked reticle steers (offset ${v[0].toFixed(0)},${v[1].toFixed(0)})`);
    await page.mouse.move(4000, 300); await page.waitForTimeout(200);
    const r = await page.evaluate(() => { const i = window.__game.input; return [Math.hypot(i.vx, i.vy), i.radius]; });
    expect(r[0] <= r[1] + 0.5, 'locked reticle is clamped to its ring');
  } else {
    await page.mouse.move(900, 360); await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.__game.input.mx) > 0.1, 'without a lock the real cursor still steers');
  }
  expect((await info(page)).state === 'play', 'game is playing either way');
  await page.context().close();

  // gamepad
  page = await open('?nolock', { init: () => {
    const pad = { index: 0, connected: true, mapping: 'standard', id: 'mock', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    window.__pad = pad; navigator.getGamepads = () => [pad];
  } }, '[pad] ');
  await page.evaluate(() => { window.__pad.buttons[0] = { pressed: true, value: 1 }; }); await page.waitForTimeout(200);
  await page.evaluate(() => { window.__pad.buttons[0] = { pressed: false, value: 0 }; });
  expect((await info(page)).state === 'play', 'gamepad A launches');
  const yaw0 = await page.evaluate(() => window.__game.hero.yaw);
  await page.evaluate(() => { window.__pad.axes[0] = 0.9; window.__pad.buttons[7] = { pressed: true, value: 1 }; }); await page.waitForTimeout(700);
  const padState = await page.evaluate(() => ({ dev: window.__game.input.device, yaw: window.__game.hero.yaw, shots: window.__game.game.stats.shots }));
  expect(padState.dev === 'pad' && padState.yaw < yaw0 - 0.2 && padState.shots > 0, `left stick steers and RT fires (yaw ${yaw0.toFixed(2)} -> ${padState.yaw.toFixed(2)})`);
  await shot(page, '22-gamepad');
  await page.context().close();

  // phone
  const mp = await open('', { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, '[mobile] ');
  await mp.waitForTimeout(900); // let the loader finish fading
  await mp.screenshot({ path: path.join(out, '23-mobile-title.png') });
  await mp.touchscreen.tap(300, 200);
  await mp.waitForTimeout(1800);
  await mp.screenshot({ path: path.join(out, '24-mobile-play.png') });
  const m = await mp.evaluate(() => ({ state: window.__game.game.state, device: window.__game.input.device, fire: !!document.getElementById('btnFire').offsetParent }));
  expect(m.state === 'play' && m.device === 'touch' && m.fire, 'tap launches with the touch controls showing');
  await mp.tap('#btnMsl'); await mp.waitForTimeout(300);
  expect(await mp.evaluate(() => window.__game.hero.missiles) === 3, 'touch MSL button launches a missile');
  await mp.tap('#btnPause'); await mp.waitForTimeout(400);
  await mp.screenshot({ path: path.join(out, '25-mobile-pause.png') });
  expect(await mp.evaluate(() => window.__game.game.state) === 'pause', 'touch pause button pauses');
  await mp.context().close();
}

// ------------------------------------------------------------------ 4. pace pass
if (only === 'all' || only === 'pace') {
  console.log('\n== pace pass (vsync on)');
  // Frame pacing is only meaningful on a quiet GPU. Say so when something else is already loading it.
  try {
    const [util, temp] = execFileSync('nvidia-smi', ['--query-gpu=utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'], { encoding: 'utf8', timeout: 5000 }).trim().split(/\s*,\s*/).map(Number);
    console.log(`  GPU before this pass: ${util}% busy, ${temp} C` + (util > 25 ? '  <-- other programs are using the GPU: the figures below are pessimistic' : ''));
  } catch { /* no NVIDIA tooling: nothing to report */ }
  const b2 = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  for (const dpr of process.argv[3] ? [Number(process.argv[3])] : [1, 2]) {
    const page = await (await b2.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dpr })).newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push('[pace] ' + m.text()); });
    page.on('pageerror', (e) => errors.push('[pace] PAGEERROR ' + e.message));
    await page.goto(url + '?nolock&bot');
    await page.waitForFunction(() => window.__game && window.__game.ready && window.__game.frames > 5, null, { timeout: 120000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      const L = (window.__pace = { long: [], n: 0, t0: performance.now(), tag: 'title', prev: '' }); let last = L.t0;
      const tick = (now) => { const d = now - last; last = now; L.n++; const g = window.__game;
        if (d > 34) L.long.push([Math.round(now - L.t0), Math.round(d), L.tag, L.prev + ` | particles ${g.fx.glow.n}+${g.fx.smoke.n}, scale ${g.stage.scale.toFixed(2)}, wave ${g.game.wave}, hostiles ${g.squad.list.length}, alt ${Math.round(g.hero.pos.y)}, ${g.game.state}`]);
        L.prev = Array.from(g.prof, (x) => Math.round(x)).join('/'); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    const tag = (t) => page.evaluate((t) => { window.__pace.tag = t; }, t);
    const wait = (ms) => page.waitForTimeout(ms);
    await tag('launch'); await page.mouse.click(640, 360);
    await page.evaluate(() => { window.__game.game.god = true; });
    await wait(600); await tag('waves 1-2'); await wait(12000);
    for (const w of [3, 4]) { await tag('wave ' + w); await page.evaluate((w) => window.__game.debug.wave(w), w); await wait(8000); }
    await tag('corvette'); await page.evaluate(() => window.__game.debug.wave(5)); await wait(10000);
    await tag('phase 2'); await page.evaluate(() => { for (const p of window.__game.boss.parts) if (p.name === 'engine') p.hp = 1; }); await wait(12000);
    await tag('corvette dies'); await page.evaluate(() => { const c = window.__game.boss.parts[5]; c.hp = Math.min(c.hp, 4); });
    await page.waitForFunction(() => !window.__game.boss.active, null, { timeout: 40000, polling: 500 }).catch(() => {});
    await wait(5000);
    for (const k of ['Digit2', 'Digit3', 'Digit1']) { await tag('camera ' + k); await page.keyboard.press(k); await wait(2500); }
    await tag('pause'); await page.keyboard.press('KeyP'); await wait(800); await tag('resume'); await page.keyboard.press('KeyP'); await wait(1500);
    await tag('sound on'); await page.keyboard.press('KeyM'); await wait(2500);
    await tag('death'); await page.evaluate(() => { window.__game.game.god = false; window.__game.debug.hurt(500); }); await wait(3500);
    await tag('relaunch'); await page.mouse.click(640, 360); await wait(2500);
    const L = await page.evaluate(() => ({ ...window.__pace, el: performance.now() - window.__pace.t0, scale: window.__game.stage.scale, wave: window.__game.game.wave }));
    const fps = L.n / (L.el / 1000), worst = L.long.reduce((m, l) => Math.max(m, l[1]), 0);
    console.log(`  dpr ${dpr}: ${L.n} frames in ${(L.el / 1000).toFixed(0)} s = ${fps.toFixed(0)} fps average, render scale ${L.scale}, ${L.long.length} frames over 34 ms`);
    for (const l of L.long) console.log(`    t=${l[0]} ms  ${l[1]} ms  during "${l[2]}"  [sim/world/fx/hud/render ms: ${l[3]}]`);
    expect(fps >= 58, `dpr ${dpr}: holds 60 fps on average (${fps.toFixed(0)})`);
    expect(worst < 120, `dpr ${dpr}: no frame over 120 ms (worst ${worst} ms)`);
    expect(L.long.filter((l) => !/launch|sound on/.test(l[2])).length <= 2, `dpr ${dpr}: no hitching in play (long frames outside launch / first sound: ${L.long.filter((l) => !/launch|sound on/.test(l[2])).length})`);
    await page.context().close();
  }
  await b2.close();
}

await browser.close();
await server.close();
if (errors.length) console.error('\nCONSOLE ERRORS:\n' + errors.join('\n'));
if (fails.length) console.error('\nFAILED EXPECTATIONS:\n' + fails.join('\n'));
if (errors.length || fails.length) process.exit(1);
console.log('\nOK: zero console errors, every expectation met');
process.exit(0);

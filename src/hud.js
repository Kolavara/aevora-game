// 2D overlay. Every element answers a question the pilot actually asks mid-fight:
//   reticle + heat arc ....... where am I steering / can I keep firing?
//   lock ring + tag .......... is the missile ready, what is that, how far?
//   top-left telemetry ....... speed, heat, boost, shield, hull, score, chain, cannon tier, missiles
//   radar .................... where is everything I cannot see (trench corridors, hostiles, salvage)
//   edge arrows / hit arcs ... what is off-screen, and where did that hit come from?
import * as THREE from 'three';
import { CELL, AVE_X, AVE_Z, clamp } from './config.js';
import { TIER_AT, MAX_MISSILES } from './ship.js';

const FONT = '"Bahnschrift","DIN Alternate","Segoe UI",system-ui,sans-serif';
const CYAN = '#7fe6ff', LIME = '#9dff4f', AMBER = '#ffb02e', RED = '#ff4d33', GOLD = '#ffd24a', WHITE = '#f2fbff', INK = 'rgba(4,12,16,0.55)', DIM = 'rgba(127,230,255,0.16)';
const ROMAN = ['I', 'II', 'III', 'IV'];
const NAMES = { int: 'INTERCEPTOR', ace: 'ACE', bruiser: 'GUNSHIP' };
const _v = new THREE.Vector3();

export class HUD {
  constructor(canvas) {
    this.c = canvas; this.x = canvas.getContext('2d');
    this.popups = []; this.msg = null; this.hits = []; this.scorePop = 0; this.shown = 0;
    this.resize();
  }
  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.W = window.innerWidth; this.H = window.innerHeight;
    this.c.width = this.W * this.dpr; this.c.height = this.H * this.dpr;
  }
  popup(pos, text, color = LIME, big = false) { if (this.popups.length > 24) this.popups.shift(); this.popups.push({ p: pos.clone(), text, color, t: 0, big }); }
  message(text, color = CYAN, dur = 2.4) { this.msg = { text, color, t: 0, dur }; }
  hitFrom(dir) { if (this.hits.length > 5) this.hits.shift(); this.hits.push({ d: dir.clone(), t: 0 }); }
  reset() { this.popups.length = 0; this.hits.length = 0; this.msg = null; }

  project(p, camera) {
    _v.copy(p).applyMatrix4(camera.matrixWorldInverse);
    const behind = _v.z > 0;
    _v.applyMatrix4(camera.projectionMatrix);
    return { x: (_v.x * 0.5 + 0.5) * this.W, y: (-_v.y * 0.5 + 0.5) * this.H, behind };
  }

  draw(dt, s) {
    const x = this.x, W = this.W, H = this.H, hero = s.hero, t = s.time;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    x.clearRect(0, 0, W, H);
    if (s.state === 'title') return;
    const u = clamp(Math.min(W, H) / 720, 0.62, 1.25); // UI scale
    const cx = W / 2, cy = H / 2, play = s.state === 'play', touch = s.device === 'touch';
    x.lineCap = 'butt'; x.textBaseline = 'alphabetic';
    const font = (w, px) => { x.font = `${w} ${Math.round(px * u)}px ${FONT}`; };

    // ---------- score popups (world-anchored)
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i]; p.t += dt;
      const life = p.big ? 1.9 : 1.4;
      if (p.t > life) { this.popups.splice(i, 1); continue; }
      const q = this.project(p.p, s.camera); if (q.behind) continue;
      const k = p.t / life, pop = Math.min(1, p.t * 9);
      x.globalAlpha = 1 - k * k; font(700, (p.big ? 22 : 15) + 9 * pop); x.textAlign = 'center';
      x.lineWidth = 4; x.strokeStyle = 'rgba(0,0,0,0.6)'; x.strokeText(p.text, q.x, q.y - 26 * u - k * 46);
      x.fillStyle = p.color; x.fillText(p.text, q.x, q.y - 26 * u - k * 46);
    }
    x.globalAlpha = 1;

    // ---------- off-screen arrows
    const rx = W / 2 - 46 * u, ry = H / 2 - 46 * u;
    const arrow = (pos, col, size, pulseHz) => {
      const q = this.project(pos, s.camera);
      if (!q.behind && q.x > 10 && q.x < W - 10 && q.y > 10 && q.y < H - 10) return q;
      let dx = q.x - cx, dy = q.y - cy; if (q.behind) { dx = -dx; dy = -dy; }
      const a = Math.atan2(dy, dx), k = 1 / Math.max(Math.abs(Math.cos(a)) / rx, Math.abs(Math.sin(a)) / ry);
      x.save(); x.translate(cx + Math.cos(a) * k, cy + Math.sin(a) * k); x.rotate(a); x.scale(size * u, size * u);
      x.globalAlpha = 0.65 + 0.35 * Math.sin(t * pulseHz); x.fillStyle = col;
      x.beginPath(); x.moveTo(15, 0); x.lineTo(-7, -9); x.lineTo(-2, 0); x.lineTo(-7, 9); x.closePath(); x.fill();
      x.restore(); x.globalAlpha = 1;
      return null;
    };
    for (const e of s.enemies) if (e.alive) arrow(e.pos, e.state === 'attack' ? RED : AMBER, e.type === 'bruiser' ? 1.3 : 1, 7);
    if (s.boss) arrow(s.boss.pos, '#ff7a2e', 1.8, 4);
    for (const m of s.missiles) if (m.alive && !m.friendly) arrow(m.pos, RED, 0.8, 22);

    // ---------- lock ring and tag on the current target
    if (s.lock && play) {
      const e = s.lock, q = this.project(e.pos, s.camera);
      if (!q.behind) {
        const dc = e.pos.distanceTo(s.camera.position), tanH = Math.tan((s.camera.fov * Math.PI) / 360);
        const R = Math.max(14 * u, ((clamp(dc * 0.034, 6, 60) * (e.mark || 1) * 1.62) / dc) * (H / 2 / tanH));
        if (s.lockK < 1 && hero.missiles > 0) { // missile seeker spinning up
          x.strokeStyle = GOLD; x.lineWidth = 2.5 * u; x.beginPath(); x.arc(q.x, q.y, R, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * s.lockK); x.stroke();
        }
        font(600, 10); x.textAlign = 'left';
        const tone = s.lockK >= 1 && hero.missiles > 0;
        x.fillStyle = tone ? GOLD : LIME;
        x.fillText(`${e.label || NAMES[e.type] || ''}  ${Math.round(e.pos.distanceTo(hero.pos))}m`, q.x + R + 6 * u, q.y - 2 * u);
        if (tone && Math.sin(t * 14) > -0.4) { font(700, 10); x.fillText(s.device === 'pad' ? 'MSL LOCK  ·  X' : touch ? 'MSL LOCK' : 'MSL LOCK  ·  RMB', q.x + R + 6 * u, q.y + 11 * u); }
      }
    }

    // ---------- reticle (virtual stick) + boresight, each carrying the weapon heat arc
    const heatArc = (px, py, r) => {
      if (hero.heat < 0.3 && !hero.overheated) return;
      const a0 = Math.PI * 0.65, span = Math.PI * 0.7, k = clamp(hero.heat / 8, 0, 1);
      x.lineWidth = 3 * u; x.strokeStyle = 'rgba(4,12,16,0.5)'; x.beginPath(); x.arc(px, py, r, a0, a0 + span); x.stroke();
      x.strokeStyle = hero.overheated ? (Math.sin(t * 22) > 0 ? RED : '#7a1c10') : k > 0.75 ? RED : k > 0.5 ? AMBER : LIME;
      x.beginPath(); x.arc(px, py, r, a0 + span * (1 - k), a0 + span); x.stroke();
      if (hero.overheated) { font(700, 9); x.textAlign = 'center'; x.fillStyle = RED; x.fillText('VENTING', px, py + r + 14 * u); }
    };
    const stickAim = play && s.device === 'mouse' && s.mode !== 2;
    if (play && s.mode !== 2) {
      const bx = s.bore.x, by = s.bore.y;
      x.strokeStyle = 'rgba(157,255,79,0.75)'; x.lineWidth = 1.5;
      x.beginPath(); x.moveTo(bx - 14 * u, by); x.lineTo(bx - 5 * u, by); x.moveTo(bx + 5 * u, by); x.lineTo(bx + 14 * u, by); x.moveTo(bx, by - 14 * u); x.lineTo(bx, by - 5 * u); x.stroke();
      if (!stickAim) heatArc(bx, by, 22 * u);
    }
    if (play && s.device === 'mouse') {
      const mx = s.cursor.x, my = s.cursor.y;
      // the dead-zone ring shows where "fly straight" is; the tether shows how hard the stick is over
      x.strokeStyle = 'rgba(127,230,255,0.22)'; x.lineWidth = 1; x.beginPath(); x.arc(cx, cy, s.radius * 0.07, 0, 7); x.stroke();
      x.strokeStyle = 'rgba(127,230,255,0.28)'; x.setLineDash([3, 5]); x.beginPath(); x.moveTo(cx, cy); x.lineTo(mx, my); x.stroke(); x.setLineDash([]);
      x.strokeStyle = hero.overheated ? RED : WHITE; x.lineWidth = 1.6;
      x.beginPath(); x.arc(mx, my, 11 * u, 0, 7); x.stroke();
      x.fillStyle = x.strokeStyle; x.beginPath(); x.arc(mx, my, 1.8, 0, 7); x.fill();
      if (stickAim) heatArc(mx, my, 19 * u);
    }

    // ---------- incoming-damage direction arcs
    const fwx = -Math.sin(hero.yaw), fwz = -Math.cos(hero.yaw);
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i]; h.t += dt; if (h.t > 1.3) { this.hits.splice(i, 1); continue; }
      const a = Math.atan2(h.d.x * -fwz + h.d.z * fwx, h.d.x * fwx + h.d.z * fwz) - Math.PI / 2; // 0 rad = dead ahead (top of ring)
      x.globalAlpha = (1 - h.t / 1.3) * 0.9; x.strokeStyle = RED; x.lineWidth = 7 * u; x.lineCap = 'round';
      x.beginPath(); x.arc(cx, cy, 118 * u, a - 0.3, a + 0.3); x.stroke();
    }
    x.globalAlpha = 1; x.lineCap = 'butt';

    // ---------- top-left telemetry
    this.scorePop = Math.max(0, this.scorePop - dt * 4); if (s.score !== this.shownScore) { this.shownScore = s.score; this.scorePop = 1; }
    x.save(); x.translate(22 * u, 20 * u); x.scale(u, u);
    const gx = 38, gy = 58, R1 = 36, R2 = 27;
    // one backing plate for the whole cluster (speed dial on the left, readouts on the right) keeps it legible over
    // sunlit roofs and explosions; the dial used to sit half on, half off a separate score plate and read as an overlap
    x.fillStyle = 'rgba(4,12,16,0.46)'; x.beginPath(); x.roundRect(-12, -6, 314, 132, 12); x.fill();
    x.strokeStyle = 'rgba(127,230,255,0.14)'; x.lineWidth = 1; x.beginPath(); x.moveTo(89, 8); x.lineTo(89, 112); x.stroke(); // divider
    const a0 = Math.PI * 0.75, span = Math.PI * 1.5;
    x.lineWidth = 6;
    for (let i = 0; i < 8; i++) { // heat: 8 segmented bars on the outer arc
      const s0 = a0 + (span * i) / 8 + 0.035, s1 = a0 + (span * (i + 1)) / 8 - 0.035, on = hero.heat > i + 0.5;
      x.strokeStyle = on ? (hero.overheated ? (Math.sin(t * 22) > 0 ? RED : '#7a1c10') : i >= 6 ? RED : i >= 4 ? AMBER : LIME) : DIM;
      x.beginPath(); x.arc(gx, gy, R1, s0, s1); x.stroke();
    }
    x.lineWidth = 3.5; x.strokeStyle = DIM; x.beginPath(); x.arc(gx, gy, R2, a0, a0 + span); x.stroke();
    x.strokeStyle = hero.boostLock ? RED : hero.boostMix > 0.3 ? LIME : s.skim.on ? GOLD : CYAN; x.beginPath(); x.arc(gx, gy, R2, a0, a0 + span * hero.energy); x.stroke();
    x.textAlign = 'center'; x.fillStyle = WHITE; x.font = `700 19px ${FONT}`; x.fillText(String(Math.round(hero.speed * 3.6)), gx, gy + 5);
    x.fillStyle = CYAN; x.font = `600 8px ${FONT}`; x.fillText('KM/H', gx, gy + 16);
    x.fillStyle = hero.overheated ? RED : 'rgba(127,230,255,0.8)'; x.fillText(hero.overheated ? 'VENT' : 'HEAT', gx - 17, gy + 37); x.fillStyle = 'rgba(127,230,255,0.8)'; x.fillText('BOOST', gx + 17, gy + 37);

    x.textAlign = 'left';
    x.fillStyle = CYAN; x.font = `600 10px ${FONT}`; x.fillText('SCORE', 100, 18);
    x.fillStyle = WHITE; x.font = `700 ${28 + 3 * this.scorePop}px ${FONT}`; x.fillText(String(s.score).padStart(6, '0'), 100, 44);
    x.fillStyle = CYAN; x.font = `600 10px ${FONT}`;
    if (s.sandbox) x.fillText('FREE FLIGHT', 100, 62); else { x.fillText(`WAVE ${String(s.wave).padStart(2, '0')}`, 100, 62); x.fillText(s.boss ? 'CORVETTE' : `HOSTILES ${s.hostiles}`, 160, 62); }
    // chain multiplier with its decay timer
    if (s.chain > 1) {
      x.fillStyle = AMBER; x.font = `700 24px ${FONT}`; x.fillText(`x${s.chain}`, 214, 44);
      x.font = `600 8px ${FONT}`; x.fillText('CHAIN', 214, 18);
      x.fillStyle = DIM; x.fillRect(214, 49, 40, 3); x.fillStyle = AMBER; x.fillRect(214, 49, 40 * clamp(s.chainK, 0, 1), 3);
    }
    const bar = (y, v, col, label) => {
      x.fillStyle = DIM; x.fillRect(100, y, 150, 4); x.fillStyle = col; x.fillRect(100, y, 150 * clamp(v, 0, 1), 4);
      x.fillStyle = 'rgba(127,230,255,0.8)'; x.font = `600 8px ${FONT}`; x.fillText(label, 256, y + 5);
    };
    const crit = hero.hull < 35 && hero.alive;
    bar(72, hero.shield / 100, '#58d8ff', 'SHD'); bar(81, hero.hull / 100, crit ? (Math.sin(t * 10) > 0 ? RED : '#8a2418') : LIME, crit ? 'HULL CRITICAL' : 'HULL');
    // cannon tier fed by salvage, and the missile rack
    const tier = hero.tier, next = TIER_AT[tier], prev = TIER_AT[tier - 1];
    x.fillStyle = LIME; x.font = `700 10px ${FONT}`; x.fillText(`MK ${ROMAN[tier - 1]}`, 100, 100);
    x.fillStyle = DIM; x.fillRect(138, 94, 112, 4);
    x.fillStyle = GOLD; x.fillRect(138, 94, 112 * (next ? clamp((hero.scrap - prev) / (next - prev), 0, 1) : 1), 4);
    x.fillStyle = 'rgba(127,230,255,0.8)'; x.font = `600 8px ${FONT}`; x.fillText(next ? `SCRAP ${hero.scrap}/${next}` : 'MAX', 256, 99);
    x.fillStyle = CYAN; x.font = `700 10px ${FONT}`; x.fillText('MSL', 100, 114);
    for (let i = 0; i < MAX_MISSILES; i++) {
      x.fillStyle = DIM; x.fillRect(138 + i * 29, 108, 25, 4);
      const k = i < hero.missiles ? 1 : i === hero.missiles ? hero.missileT / 7 : 0;
      if (k > 0) { x.fillStyle = k >= 1 ? WHITE : 'rgba(127,230,255,0.55)'; x.fillRect(138 + i * 29, 108, 25 * k, 4); }
    }
    x.restore();

    // ---------- corvette health (top centre): drives first, then the core
    if (s.boss) {
      const b = s.boss, bw = 170 * u, by = 30 * u, gap = 6 * u;
      font(700, 13); x.textAlign = 'center'; x.fillStyle = '#ff9a4a'; x.fillText('J A W B R E A K E R', cx, by - 8 * u);
      const seg = (x0, v, col, label, off) => {
        x.fillStyle = INK; x.fillRect(x0, by, bw, 7 * u); x.fillStyle = off ? 'rgba(88,216,255,0.35)' : col; x.fillRect(x0, by, bw * clamp(v, 0, 1), 7 * u);
        font(600, 8); x.fillStyle = 'rgba(214,244,255,0.85)'; x.fillText(label, x0 + bw / 2, by + 18 * u);
      };
      seg(cx - bw - gap / 2, b.engineFrac, AMBER, 'MAIN DRIVES', false);
      seg(cx + gap / 2, b.coreFrac, RED, b.phase === 2 ? 'REACTOR CORE' : 'CORE — SHIELDED', b.phase !== 2);
    }

    // ---------- radar (bottom right; top right on touch so thumbs do not cover it)
    const RR = 78 * u, ox = W - RR - 24 * u, oy = touch ? RR + 64 : H - RR - 24 * u, range = 1300, k = RR / range;
    const rxx = -fwz, rzz = fwx;
    const map = (wx, wz) => { const dx = wx - hero.pos.x, dz = wz - hero.pos.z; return [ox + (dx * rxx + dz * rzz) * k, oy - (dx * fwx + dz * fwz) * k]; };
    x.save();
    x.beginPath(); x.arc(ox, oy, RR, 0, 7); x.fillStyle = 'rgba(4,14,18,0.62)'; x.fill(); x.clip();
    const line = (a, b, w, col) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); };
    const sx = AVE_X * CELL, sz = AVE_Z * CELL;
    for (let i = Math.floor((hero.pos.x - range) / sx); i <= Math.ceil((hero.pos.x + range) / sx); i++) {
      const a = map(i * sx, hero.pos.z - range * 1.5), b = map(i * sx, hero.pos.z + range * 1.5);
      line(a, b, CELL * k * 1.2, 'rgba(127,230,255,0.13)'); line(a, b, 1.4, i === 0 ? 'rgba(255,190,90,0.95)' : 'rgba(255,120,40,0.6)');
    }
    for (let i = Math.floor((hero.pos.z - range) / sz); i <= Math.ceil((hero.pos.z + range) / sz); i++) {
      const a = map(hero.pos.x - range * 1.5, i * sz), b = map(hero.pos.x + range * 1.5, i * sz);
      line(a, b, CELL * k * 1.2, 'rgba(127,230,255,0.13)'); line(a, b, 1.4, 'rgba(255,120,40,0.6)');
    }
    x.strokeStyle = 'rgba(127,230,255,0.22)'; x.lineWidth = 1;
    for (const r of [0.33, 0.66]) { x.beginPath(); x.arc(ox, oy, RR * r, 0, 7); x.stroke(); }
    const g = x.createRadialGradient(ox, oy, 0, ox, oy, RR); g.addColorStop(0, 'rgba(157,255,79,0.2)'); g.addColorStop(1, 'rgba(157,255,79,0)');
    x.fillStyle = g; x.beginPath(); x.moveTo(ox, oy); x.arc(ox, oy, RR, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); x.closePath(); x.fill();
    x.fillStyle = GOLD; // salvage
    for (const c of s.scrap) { const [bx, by] = map(c.p.x, c.p.z); x.fillRect(bx - 1.2 * u, by - 1.2 * u, 2.4 * u, 2.4 * u); }
    x.restore();
    const blip = (pos, col, size, phase, ring) => {
      let [bx, by] = map(pos.x, pos.z); const dx = bx - ox, dy = by - oy, l = Math.hypot(dx, dy), edge = l > RR - 5;
      if (edge) { bx = ox + (dx / l) * (RR - 5); by = oy + (dy / l) * (RR - 5); }
      if (ring) { const pulse = (t * 1.6 + phase) % 1; x.strokeStyle = `rgba(255,77,51,${(1 - pulse) * 0.8})`; x.lineWidth = 1.5; x.beginPath(); x.arc(bx, by, (3 + pulse * 9) * u * size, 0, 7); x.stroke(); }
      x.fillStyle = col; x.beginPath(); x.arc(bx, by, (edge ? 2.2 : 3.2) * u * size, 0, 7); x.fill();
    };
    for (const e of s.enemies) if (e.alive) blip(e.pos, e === s.lock ? LIME : e.type === 'ace' ? GOLD : RED, e.type === 'bruiser' ? 1.5 : 1, e.phase, true);
    if (s.boss) blip(s.boss.pos, '#ff7a2e', 2.4, 0, true);
    for (const m of s.missiles) if (m.alive && !m.friendly && Math.sin(t * 26) > 0) blip(m.pos, WHITE, 0.7, 0, false);
    x.fillStyle = WHITE; x.beginPath(); x.moveTo(ox, oy - 7 * u); x.lineTo(ox + 5 * u, oy + 5 * u); x.lineTo(ox, oy + 2 * u); x.lineTo(ox - 5 * u, oy + 5 * u); x.closePath(); x.fill();
    x.strokeStyle = 'rgba(127,230,255,0.7)'; x.lineWidth = 1.5; x.beginPath(); x.arc(ox, oy, RR, 0, 7); x.stroke();
    const nn = map(hero.pos.x, hero.pos.z - 1e5), nl = Math.hypot(nn[0] - ox, nn[1] - oy);
    font(700, 10); x.fillStyle = CYAN; x.textAlign = 'center'; x.fillText('N', ox + ((nn[0] - ox) / nl) * (RR + 9 * u), oy + ((nn[1] - oy) / nl) * (RR + 9 * u) + 3.5 * u);
    x.textAlign = 'right'; font(600, 9); x.fillStyle = 'rgba(127,230,255,0.8)';
    x.fillText(['CHASE', 'COCKPIT', 'TACTICAL'][s.mode] + ' CAM', ox - RR - 10 * u, oy + RR - 4 * u);

    // ---------- deck-skim bank (bottom left)
    this.shown += ((s.skim.on ? 1 : 0) - this.shown) * Math.min(1, dt * 8);
    if (this.shown > 0.02 && play) {
      x.globalAlpha = this.shown; x.textAlign = 'left'; font(700, 12); x.fillStyle = GOLD; x.fillText('DECK SKIM', 24 * u, H - 40 * u);
      font(600, 9); x.fillStyle = 'rgba(255,230,170,0.9)'; x.fillText(`BOOST REGEN x2.5   ·   +${s.skim.bank}`, 24 * u, H - 26 * u);
      x.globalAlpha = 1;
    }

    // ---------- seeker warning + contextual flight-school prompt (bottom centre)
    if (s.threats > 0 && play && Math.sin(t * 16) > -0.2) {
      font(700, 15); x.textAlign = 'center'; x.fillStyle = RED;
      x.fillText(`◆  MISSILE x${s.threats}  ·  BOOST AWAY OR DODGE LATE  ◆`, cx, H - 96 * u);
    }
    if (s.tut && play) {
      font(600, 13); x.textAlign = 'left';
      const kw = x.measureText(s.tut.keys).width, tw = x.measureText(s.tut.text).width, pad = 12 * u, w = kw + tw + pad * 4, h = 30 * u, x0 = cx - w / 2, y0 = H - 66 * u;
      x.fillStyle = 'rgba(4,14,18,0.72)'; x.beginPath(); x.roundRect(x0, y0, w, h, 6 * u); x.fill();
      x.fillStyle = AMBER; x.beginPath(); x.roundRect(x0 + 4 * u, y0 + 4 * u, kw + pad * 1.4, h - 8 * u, 4 * u); x.fill();
      x.fillStyle = '#1a0e02'; font(700, 13); x.fillText(s.tut.keys, x0 + 4 * u + pad * 0.7, y0 + h * 0.66);
      x.fillStyle = WHITE; font(600, 13); x.fillText(s.tut.text, x0 + kw + pad * 2.6, y0 + h * 0.66);
    }

    // ---------- callouts
    if (this.msg) {
      const m = this.msg; m.t += dt;
      if (m.t > m.dur) this.msg = null; else {
        const a = Math.min(1, m.t * 6) * Math.min(1, (m.dur - m.t) * 3);
        x.globalAlpha = a; x.textAlign = 'center'; font(700, 22);
        x.fillStyle = m.color; x.fillText(m.text.split('').join('\u200A'), cx, H * 0.2);
        const w = x.measureText(m.text).width * 0.62; x.fillRect(cx - w, H * 0.2 + 10 * u, w * 2 * (1 - m.t / m.dur), 2);
        x.globalAlpha = 1;
      }
    }

    // ---------- debrief
    if (s.state === 'dead') {
      const a = clamp((s.deadT - 0.9) * 1.6, 0, 1), st = s.stats;
      x.fillStyle = `rgba(6,0,0,${0.42 * a})`; x.fillRect(0, 0, W, H);
      x.globalAlpha = a; x.textAlign = 'center';
      const pw = 430 * u, ph = 292 * u, px = cx - pw / 2, py = cy - ph / 2 - 6 * u;
      x.fillStyle = 'rgba(4,12,16,0.8)'; x.beginPath(); x.roundRect(px, py, pw, ph, 10 * u); x.fill();
      x.strokeStyle = 'rgba(255,77,51,0.6)'; x.lineWidth = 1.5; x.stroke();
      x.fillStyle = RED; font(700, 40); x.fillText('SHIP LOST', cx, py + 52 * u);
      x.fillStyle = WHITE; font(700, 46); x.fillText(String(s.score), cx, py + 106 * u);
      font(700, 11); x.fillStyle = s.newBest ? GOLD : CYAN;
      x.fillText(s.newBest ? '★  NEW BEST  ★' : `BEST ${s.best}`, cx, py + 126 * u);
      const rows = [['WAVE', st.wave], ['KILLS', st.kills], ['ACCURACY', st.shots ? Math.round((100 * st.hits) / st.shots) + '%' : '—'], ['BEST CHAIN', 'x' + st.maxChain], ['SCRAP', st.scrap], ['FLIGHT TIME', `${Math.floor(st.time / 60)}:${String(Math.floor(st.time % 60)).padStart(2, '0')}`]];
      rows.forEach(([label, v], i) => {
        const col = i % 2, r = Math.floor(i / 2), bx = px + pw * (col ? 0.54 : 0.1), by = py + (158 + r * 28) * u;
        x.textAlign = 'left'; font(600, 10); x.fillStyle = CYAN; x.fillText(label, bx, by);
        x.textAlign = 'right'; font(700, 15); x.fillStyle = WHITE; x.fillText(String(v), bx + pw * 0.36, by + 1 * u);
      });
      if (s.deadT > 1.6 && Math.sin(t * 5) > -0.3) { x.textAlign = 'center'; font(700, 13); x.fillStyle = LIME; x.fillText(touch ? 'TAP TO RELAUNCH' : s.device === 'pad' ? 'PRESS A TO RELAUNCH' : 'CLICK TO RELAUNCH  ·  Q FOR MENU', cx, py + ph - 20 * u); }
      x.globalAlpha = 1;
    }
  }
}

// Pirate squadrons. Three hull classes share one steering brain but fight differently:
//   int     — interceptor: weaves in the sightline, peels off for head-on firing passes
//   ace     — bone-white veteran: faster, jinks the moment it is locked, breaks hard when a missile closes
//   bruiser — armoured gunship: slow, soaks fire, telegraphs then throws heavy slugs
// Also owns the diegetic 3D target markers (lock diamond + health bar), pooled so nothing recompiles mid-fight.
import * as THREE from 'three';
import { clamp, damp } from './config.js';
import { loft, ring, airfoil, resample, merge, tf, nozzle } from './geo.js';
import { pbr } from './textures.js';
import { Trail } from './fx.js';
import { plumeGeometry, plumeMaterial } from './ship.js';

function buildPirateGeo() {
  const hull = [], accent = [], glow = [], eye = [];
  const F = resample([[-5.8, 0.02, 0.02, 0.02], [-5.0, 0.2, 0.14, 0.12], [-3.4, 0.46, 0.3, 0.26], [-1.4, 0.66, 0.5, 0.36], [0.6, 0.76, 0.56, 0.4], [2.4, 0.7, 0.48, 0.4], [3.8, 0.56, 0.4, 0.36]], 26);
  hull.push(loft(F.map(([z, w, ht, hb]) => ring(z, w, ht, hb, 0, 2.2, 24)), { capEnd: true, uRepeat: 2, vRepeat: 2 }));
  for (const s of [-1, 1]) {
    // forward-swept, drooped wings ending in forward prongs
    const W = [[0.5, 3.4, 0.3, 0.4, 0.0], [2.2, 2.2, 0.2, -0.7, -0.25], [4.3, 1.1, 0.1, -2.1, -0.7]];
    hull.push(loft(W.map(([x, c, t, z, y]) => airfoil(s * x, c, t, z, y)), { capStart: true, capEnd: true, uRepeat: 2, vRepeat: 2 }));
    const prong = resample([[-5.6, 0.02], [-4.6, 0.12], [-2.6, 0.2], [-1.0, 0.18], [-0.4, 0.04]], 10);
    accent.push(loft(prong.map(([z, r]) => ring(z, r, r * 1.5, r * 1.5, -0.7, 2, 12, s * 4.3)), {}));
    // twin engine booms
    const B = resample([[0.2, 0.04], [0.8, 0.3], [2.6, 0.4], [4.2, 0.34]], 10);
    hull.push(loft(B.map(([z, r]) => ring(z, r, r, r, -0.12, 2.4, 16, s * 1.25)), {}));
    hull.push(tf(nozzle(0.42, 0.8, 18), { p: [s * 1.25, -0.12, 4.1] }));
    glow.push(tf(new THREE.CircleGeometry(0.32, 14), { p: [s * 1.25, -0.12, 4.22] }));
    // canted ventral fins
    const fin = loft([[0, 1.6, 0.14, 2.0, 0], [1.3, 0.6, 0.05, 3.2, 0]].map(([x, c, t, z, y]) => airfoil(x, c, t, z, y)), { capStart: true, capEnd: true });
    accent.push(tf(fin, { r: [0, 0, s > 0 ? -0.9 : Math.PI + 0.9], p: [s * 1.1, -0.2, 0] }));
  }
  const fin = loft([[0, 2.4, 0.16, 1.2, 0], [1.6, 0.8, 0.05, 3.0, 0]].map(([x, c, t, z, y]) => airfoil(x, c, t, z, y)), { capStart: true, capEnd: true });
  hull.push(tf(fin, { r: [0, 0, Math.PI / 2], p: [0, 0.4, 0] }));
  // glowing visor slit
  const vis = resample([[-3.5, 0.02, 0.02], [-3.0, 0.3, 0.1], [-2.0, 0.44, 0.14], [-1.2, 0.3, 0.08], [-0.9, 0.02, 0.02]], 10);
  eye.push(loft(vis.map(([z, w, h]) => ring(z, w, h, 0.02, 0.26 + (z + 3.5) * 0.085, 2.4, 14)), {}));
  return { hull: merge(hull), accent: merge(accent), glow: merge(glow), eye: merge(eye) };
}

function buildBruiserGeo() {
  const hull = [], accent = [], glow = [], eye = [];
  // broad armoured lifting body
  const F = resample([[-6.4, 0.25, 0.16, 0.16], [-5.4, 1.2, 0.5, 0.46], [-3.0, 2.05, 0.86, 0.8], [0, 2.45, 1.05, 0.95], [3.0, 2.25, 0.98, 0.9], [5.2, 1.7, 0.78, 0.7]], 24);
  hull.push(loft(F.map(([z, w, ht, hb]) => ring(z, w, ht, hb, 0, 3.2, 28)), { capStart: true, capEnd: true, uRepeat: 3, vRepeat: 2 }));
  // dorsal armour hump
  const D = resample([[-2.8, 0.1, 0.08], [-1.6, 0.95, 0.5], [0.6, 1.15, 0.7], [3.2, 0.95, 0.5], [4.6, 0.2, 0.1]], 12);
  accent.push(loft(D.map(([z, w, h]) => ring(z, w, h, 0.05, 0.9, 2.6, 16)), {}));
  for (const s of [-1, 1]) {
    // stub wings carrying the gun pods
    const W = [[1.8, 4.4, 0.5, -1.6, 0.1], [3.6, 3.3, 0.36, -0.9, -0.3], [5.2, 2.0, 0.2, 0.0, -0.62]];
    hull.push(loft(W.map(([x, c, t, z, y]) => airfoil(s * x, c, t, z, y)), { capStart: true, capEnd: true, uRepeat: 2, vRepeat: 2 }));
    const P = resample([[-4.6, 0.3], [-3.8, 0.62], [-1.0, 0.72], [1.6, 0.6], [2.7, 0.28]], 12);
    hull.push(loft(P.map(([z, r]) => ring(z, r, r, r, -0.78, 2.4, 16, s * 3.7)), { capStart: true, capEnd: true }));
    // heavy cannon barrel with a flared muzzle brake
    const Q = resample([[-7.5, 0.2], [-7.3, 0.32], [-6.9, 0.2], [-4.4, 0.24]], 8);
    accent.push(loft(Q.map(([z, r]) => ring(z, r, r, r, -0.78, 2, 12, s * 3.7)), { capStart: true }));
    // engines
    const E = resample([[2.0, 0.5], [3.2, 0.82], [5.4, 0.86], [6.2, 0.7]], 8);
    hull.push(loft(E.map(([z, r]) => ring(z, r, r, r, 0.15, 2.4, 16, s * 1.5)), {}));
    hull.push(tf(nozzle(0.8, 1.1, 18), { p: [s * 1.5, 0.15, 6.1] }));
    glow.push(tf(new THREE.CircleGeometry(0.62, 16), { p: [s * 1.5, 0.15, 6.32] }));
    // canted tail fins
    const fin = loft([[0, 2.6, 0.2, 2.6, 0], [2.3, 1.0, 0.07, 4.4, 0]].map(([x, c, t, z, y]) => airfoil(x, c, t, z, y)), { capStart: true, capEnd: true });
    accent.push(tf(fin, { r: [0, 0, s > 0 ? 0.95 : Math.PI - 0.95], p: [s * 1.7, 0.5, 0] }));
  }
  // wide armoured visor
  const vis = resample([[-5.3, 0.04, 0.02], [-4.9, 0.7, 0.1], [-4.2, 1.1, 0.14], [-3.6, 0.8, 0.08], [-3.3, 0.04, 0.02]], 10);
  eye.push(loft(vis.map(([z, w, h]) => ring(z, w, h, 0.02, 0.36 + (z + 5.3) * 0.2, 2.6, 14)), {}));
  return { hull: merge(hull), accent: merge(accent), glow: merge(glow), eye: merge(eye) };
}

export const TYPES = {
  int: { geo: 'pirate', hp: 5, hpW: 0.8, speed: 150, turn: 1, scale: 1.5, hitR2: 30, ram: 6, score: 100, scrap: 2, eng: [[-1.25, -0.12, 4.2], [1.25, -0.12, 4.2]], plumeR: 0.34, plume: 4.5, trail: [5, 0.5, 1.4], trailW: 0.42, mark: 1, lead: 5 },
  ace: { geo: 'pirate', hp: 8, hpW: 1, speed: 165, turn: 1.4, scale: 1.5, hitR2: 30, ram: 6, score: 250, scrap: 3, eng: [[-1.25, -0.12, 4.2], [1.25, -0.12, 4.2]], plumeR: 0.34, plume: 5.5, trail: [5, 2.4, 0.5], trailW: 0.42, mark: 1, lead: 3.5 },
  bruiser: { geo: 'bruiser', hp: 20, hpW: 2, speed: 125, turn: 0.72, scale: 1.75, hitR2: 95, ram: 11, score: 400, scrap: 5, eng: [[-1.5, 0.15, 6.3], [1.5, 0.15, 6.3]], plumeR: 0.66, plume: 4.2, trail: [5, 1.3, 0.3], trailW: 0.8, mark: 1.55, lead: 2.5 },
};

const _t = new THREE.Vector3(), _d = new THREE.Vector3(), _a = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _z = new THREE.Vector3(0, 0, 1), _r = new THREE.Vector3();

// Lock diamond + health bar that rides on anything shootable.
export class Marker {
  constructor(kit, scene) {
    this.group = new THREE.Group();
    const basic = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, depthTest: false, depthWrite: false, opacity: o, fog: false });
    this.dMat = basic(new THREE.Color(2.4, 0.5, 0.3), 0.85); this.bgMat = basic(0x05080a, 0.6); this.barMat = basic(new THREE.Color(0.6, 2.6, 0.4), 1);
    this.diamond = new THREE.Mesh(kit.diamondGeo, this.dMat); this.ticks = new THREE.Mesh(kit.tickGeo, this.dMat);
    this.barBg = new THREE.Mesh(kit.barGeo, this.bgMat); this.bar = new THREE.Mesh(kit.barGeo, this.barMat);
    this.barBg.position.set(0, 1.45, 0); this.barBg.scale.set(1.08, 1.5, 1); this.bar.position.set(0, 1.45, 0.001);
    this.group.add(this.diamond, this.ticks, this.barBg, this.bar);
    for (const o of this.group.children) o.renderOrder = 20;
    this.group.visible = false; this.shown = 0;
    scene.add(this.group);
  }
  // state: 0 none, 1 gun lock, 2 missile tone
  update(dt, camera, t, state, time) {
    const d = camera.position.distanceTo(t.pos), s = clamp(d * 0.034, 6, 60) * (t.mark || 1);
    this.group.visible = true; this.group.position.copy(t.pos); this.group.quaternion.copy(camera.quaternion); this.group.scale.setScalar(s);
    this.shown = damp(this.shown, state ? 1 : 0, 10, dt);
    const k = this.shown, tone = state === 2;
    this.diamond.rotation.z = Math.PI / 4 + (state ? time * (tone ? 5 : 1.6) : 0);
    this.diamond.scale.setScalar(0.72 + 0.28 * k);
    this.ticks.visible = k > 0.5; this.ticks.scale.setScalar(1 + 0.06 * Math.sin(time * 9)); this.ticks.rotation.z = tone ? Math.PI / 4 : 0;
    if (tone) this.dMat.color.setRGB(3.2, 2.3, 0.3); else this.dMat.color.setRGB(2.4 + 0.6 * k, 0.5 + 2.6 * k, 0.3);
    this.dMat.opacity = 0.4 + 0.6 * k;
    const h = clamp(t.hp / t.maxHp, 0, 1);
    this.bar.scale.set(Math.max(h, 0.001), 1, 1); this.bar.position.x = -(1 - h) * 0.8;
    this.barMat.color.setRGB(h < 0.4 ? 3 : 0.6, h < 0.4 ? 0.6 : 2.6, 0.4);
    this.bar.visible = this.barBg.visible = t.hp < t.maxHp || !!state;
  }
  hide() { this.group.visible = false; this.shown = 0; }
}

class Enemy {
  constructor(sq, type, pos, dir, wave, slot) {
    const T = TYPES[type], geo = sq.geo[T.geo];
    this.sq = sq; this.type = type; this.T = T; this.kind = 'ship';
    this.group = new THREE.Group();
    this.hullMat = sq.takeHull();
    const add = (g, m) => { const o = new THREE.Mesh(g, m); o.castShadow = true; this.group.add(o); return o; };
    add(geo.hull, this.hullMat); add(geo.accent, type === 'ace' ? sq.aceMat : sq.accentMat);
    this.group.add(new THREE.Mesh(geo.glow, sq.glowMat), new THREE.Mesh(geo.eye, type === 'ace' ? sq.aceEyeMat : sq.eyeMat));
    for (const [x, y, z] of T.eng) {
      const p = new THREE.Mesh(sq.plumeGeo[T.geo], sq.plumeMat); p.position.set(x, y, z + 0.5); p.scale.set(1, 1, T.plume);
      const h = new THREE.Sprite(sq.haloMat); h.position.set(x, y, z + 0.3); h.scale.setScalar(T.plumeR * 6.5);
      this.group.add(p, h);
    }
    this.group.scale.setScalar(T.scale);
    sq.scene.add(this.group);
    this.pos = this.group.position; this.pos.copy(pos);
    this.dir = dir.clone().normalize(); this.vel = new THREE.Vector3(); this.speed = T.speed; this.roll = 0; this.yaw = Math.atan2(-dir.x, -dir.z);
    this.maxHp = Math.round(T.hp + T.hpW * wave); this.hp = this.maxHp; this.flash = 0; this.alive = true; this.dying = 0; this.spin = 1;
    this.hitR2 = T.hitR2; this.mark = T.mark; this.lockedT = 0; this.evadeCd = 0; this.near = false;
    this.state = 'lead'; this.stateT = T.lead + slot * 3.2 + Math.random() * 2; this.t = Math.random() * 10; this.phase = Math.random() * 6.28;
    this.slot = slot; this.fireCd = 1; this.burst = 0; this.charge = 0; this.wave = wave; this.breakDir = new THREE.Vector3();
    this.trails = T.eng.map(() => new Trail(sq.scene, T.trail, T.trailW, 40));
    this.marker = sq.takeMarker();
  }

  // a missile is closing: only aces know what to do about it
  warn(dist) {
    if (this.type !== 'ace' || this.evadeCd > 0 || dist > 240 || this.dying) return;
    this.evadeCd = 6; this.state = 'break'; this.stateT = 1.0;
    _r.crossVectors(this.dir, _up).normalize();
    this.breakDir.copy(this.dir).multiplyScalar(0.25).addScaledVector(_r, Math.random() < 0.5 ? -1 : 1).addScaledVector(_up, 0.5).normalize();
  }

  // returns true once a crippled hull has finished its death spiral
  update(dt, hero, world, game, fx) {
    const sq = this.sq, T = this.T;
    this.t += dt;
    if (this.dying > 0) {
      this.dying -= dt;
      this.dir.y -= dt * 0.7; this.dir.normalize();
      this.speed = damp(this.speed, 110, 1.2, dt);
      this.vel.copy(this.dir).multiplyScalar(this.speed); this.pos.addScaledVector(this.vel, dt);
      this.roll += dt * 8 * this.spin;
      _m.lookAt(this.pos, _t.copy(this.pos).add(this.dir), _up);
      this.group.quaternion.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(_z, this.roll));
      fx.burn(this.pos, this.vel, dt, 90, T.scale * 0.7);
      this.hullMat.emissive.setRGB(1.6, 0.5, 0.1);
      this.updateTrails(dt);
      return this.dying <= 0 || this.pos.y < 4 || world.collide(this.pos, 2.5, _n) > 0;
    }
    if (this.static) { // practice target: hangs where it was put and never fires
      this.vel.set(0, 0, 0); this.group.position.copy(this.pos);
      _m.lookAt(this.pos, _t.copy(this.pos).add(this.dir), _up); this.group.quaternion.setFromRotationMatrix(_m);
      this.flash = Math.max(0, this.flash - dt * 6);
      this.hullMat.emissive.setRGB(this.flash * 3, this.flash * 2.2, this.flash * 1.6);
      return false;
    }
    this.stateT -= dt; this.fireCd -= dt; this.evadeCd -= dt; this.lockedT = Math.max(0, this.lockedT - dt * 0.5);
    const hf = _a.set(hero.fwd.x, 0, hero.fwd.z).normalize();
    const hrx = -hf.z, hrz = hf.x;
    const toHero = _d.subVectors(hero.pos, this.pos), dist = toHero.length();
    let want = T.speed, turn = 1.6 * T.turn, fire = false;

    if (this.state === 'lead') {
      // hold a weaving slot in the player's forward sightline
      const jink = this.type === 'ace' && this.lockedT > 0.3 ? 1 : 0;
      const ahead = 150 + this.slot * 30 + Math.sin(this.t * 0.5 + this.phase) * 40;
      const lat = (this.slot - (sq.slots - 1) / 2) * 44 + Math.sin(this.t * 0.9 + this.phase) * 52 + jink * Math.sin(this.t * 3.9) * 46;
      _t.copy(hero.pos).addScaledVector(hf, ahead); _t.x += hrx * lat; _t.z += hrz * lat;
      _t.y = Math.max(16, hero.pos.y + 6 + Math.sin(this.t * 0.7 + this.phase * 2) * 16 + jink * Math.sin(this.t * 5.1) * 16 + hero.fwd.y * ahead * 0.6);
      const along = (_t.x - this.pos.x) * hf.x + (_t.z - this.pos.z) * hf.z;
      want = clamp(hero.speed + along * 0.9, 80, hero.speed * 1.5 + 110);
      if (jink) turn *= 1.5;
      _t.addScaledVector(hf, 150); // aim past the slot so the nose lines up with the corridor
      // chasing in from behind? take pot-shots
      if (along > 120 && dist < 650 && this.dir.dot(toHero) / dist > 0.96) fire = true;
      if (game.playing && this.stateT <= 0 && dist < 520 && along < 80 && sq.attackers < 1 + Math.floor(this.wave / 3)) { this.state = 'extend'; this.stateT = 2.4; }
    } else if (this.state === 'extend') {
      _t.copy(this.pos).addScaledVector(hf, 300); _t.y = hero.pos.y + 30;
      want = hero.speed + 150;
      if (this.stateT <= 0) { this.state = 'attack'; this.stateT = 6; }
    } else if (this.state === 'attack') {
      // head-on firing pass
      _t.copy(hero.pos).addScaledVector(hero.vel, Math.min(1, dist / 700) * 0.7);
      turn = 2.6 * T.turn;
      if (dist < 850 && this.dir.dot(toHero) / dist > 0.975) fire = true;
      if (dist < 95 || this.stateT <= 0) {
        this.state = 'break'; this.stateT = 1.7;
        this.breakDir.copy(this.dir).addScaledVector(_up, 0.35 + Math.random() * 0.3).addScaledVector(_r.set(hrx, 0, hrz), (Math.random() < 0.5 ? -1 : 1) * 0.6).normalize();
      }
    } else { // break away, then swing back around into the lead slot
      _t.copy(this.pos).addScaledVector(this.breakDir, 200);
      want = T.speed + 90; turn = 2.4 * T.turn;
      if (this.stateT <= 0) { this.state = 'lead'; this.stateT = T.lead + Math.random() * 6; }
    }

    // steering with structure avoidance
    const desired = _t.sub(this.pos).normalize();
    world.avoid(this.pos, this.dir, _n);
    desired.addScaledVector(_n, 0.9).normalize();
    if (this.pos.y < 14) desired.y += 0.6;
    const ang = this.dir.angleTo(desired);
    if (ang > 1e-4) this.dir.lerp(desired, Math.min(1, (turn * dt) / ang)).normalize();
    this.speed = damp(this.speed, want, 1.6, dt);
    this.vel.copy(this.dir).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);
    if (this.pos.y < 9) this.pos.y = 9;
    const depth = world.collide(this.pos, 3, _n);
    if (depth > 0) this.pos.addScaledVector(_n, depth);

    // bank into turns
    const yaw = Math.atan2(-this.dir.x, -this.dir.z);
    let dy = yaw - this.yaw; if (dy > Math.PI) dy -= Math.PI * 2; if (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw = yaw;
    this.roll = damp(this.roll, clamp((dy / Math.max(dt, 1e-3)) * 0.85, -1.35, 1.35), 5, dt);
    _m.lookAt(this.pos, _t.copy(this.pos).add(this.dir), _up);
    this.group.quaternion.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(_z, this.roll));

    // weapons
    const can = fire && game.playing && !game.pacify && hero.alive;
    if (this.type === 'bruiser') {
      // wind up (the muzzles visibly charge), then a paired heavy volley
      if (can && this.fireCd <= 0 && this.charge <= 0) this.charge = 0.001;
      if (this.charge > 0) {
        this.charge += dt;
        for (const s of [-1, 1]) {
          _t.set(s * 3.7, -0.78, -7.6).multiplyScalar(T.scale).applyQuaternion(this.group.quaternion).add(this.pos);
          fx.glow.spawn(_t.x, _t.y, _t.z, this.vel.x, this.vel.y, this.vel.z, 0.05, 1.5 + this.charge * 9, 1, 9, 3.4, 0.5, 0.9);
        }
        if (this.charge > 0.55) {
          this.charge = 0; this.fireCd = 2.3 - Math.min(0.8, this.wave * 0.05);
          for (const s of [-1, 1]) {
            _r.set(s * 3.7, -0.78, -7.6).multiplyScalar(T.scale).applyQuaternion(this.group.quaternion).add(this.pos);
            _t.copy(hero.pos).addScaledVector(hero.vel, (dist / 400) * 0.85).sub(_r).normalize();
            if (_t.dot(this.dir) > 0.8) game.enemyFire(this, _r, _t, 2);
          }
        }
      }
    } else if (can && this.fireCd <= 0) {
      const ace = this.type === 'ace', spread = ace ? 0.022 : 0.035;
      _t.copy(hero.pos).addScaledVector(hero.vel, (dist / 560) * 0.9).sub(this.pos).normalize();
      _t.x += (Math.random() - 0.5) * spread; _t.y += (Math.random() - 0.5) * spread; _t.z += (Math.random() - 0.5) * spread;
      _r.copy(this.pos).addScaledVector(this.dir, 7);
      game.enemyFire(this, _r, _t.normalize(), 1);
      this.burst++; this.fireCd = this.burst % (ace ? 4 : 3) === 0 ? 1.5 - Math.min(0.6, this.wave * 0.06) : 0.14;
    }

    this.updateTrails(dt);
    this.flash = Math.max(0, this.flash - dt * 6);
    this.hullMat.emissive.setRGB(this.flash * 3, this.flash * 2.2, this.flash * 1.6);
    return false;
  }

  updateTrails(dt) {
    const T = this.T;
    _r.set(1, 0, 0).applyQuaternion(this.group.quaternion);
    for (let i = 0; i < this.trails.length; i++) {
      const e = T.eng[i];
      _t.set(e[0], e[1], e[2] + 1).multiplyScalar(T.scale).applyQuaternion(this.group.quaternion).add(this.pos);
      this.trails[i].update(dt, _t, _r);
    }
  }

  cripple() { this.alive = false; this.dying = 0.55 + Math.random() * 0.6; this.spin = Math.random() < 0.5 ? -1 : 1; this.marker.hide(); }

  dispose() {
    const sq = this.sq;
    sq.scene.remove(this.group);
    for (const t of this.trails) t.dispose(sq.scene);
    this.hullMat.emissive.setRGB(0, 0, 0); sq.hullPool.push(this.hullMat);
    this.marker.hide(); sq.markerPool.push(this.marker);
  }
}

export class Squadron {
  constructor(scene, tex) {
    this.scene = scene; this.list = []; this.attackers = 0; this.slots = 3;
    this.geo = { pirate: buildPirateGeo(), bruiser: buildBruiserGeo() };
    this.hullProto = pbr(tex.pirate, { envMapIntensity: 1.3, emissive: 0x000000 });
    this.accentMat = pbr(tex.pirateAccent, { envMapIntensity: 1.1 });
    this.aceMat = pbr(tex.pirateAce, { envMapIntensity: 1.2 });
    this.glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 0.8, 1.6) });
    this.eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.35, 0.2) });
    this.aceEyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.2, 0.4) });
    this.plumeGeo = { pirate: plumeGeometry(0.34), bruiser: plumeGeometry(0.66) };
    this.plumeMat = plumeMaterial([1.0, 0.16, 0.3], [1.0, 0.16, 0.3], 0);
    this.haloMat = new THREE.SpriteMaterial({ map: tex.puff, color: new THREE.Color(2.6, 0.35, 0.7), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    // square outline (rendered rotated 45deg => diamond), lock ticks, health bar
    const sh = new THREE.Shape(); sh.moveTo(-1, -1); sh.lineTo(1, -1); sh.lineTo(1, 1); sh.lineTo(-1, 1); sh.closePath();
    const hole = new THREE.Path(); hole.moveTo(-0.9, -0.9); hole.lineTo(-0.9, 0.9); hole.lineTo(0.9, 0.9); hole.lineTo(0.9, -0.9); hole.closePath();
    sh.holes.push(hole);
    const ticks = [];
    for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2; ticks.push(tf(new THREE.PlaneGeometry(0.42, 0.09), { p: [Math.cos(a) * 1.75, Math.sin(a) * 1.75, 0], r: [0, 0, a] })); }
    this.kit = { diamondGeo: new THREE.ShapeGeometry(sh), tickGeo: merge(ticks), barGeo: new THREE.PlaneGeometry(1.6, 0.12) };
    // Pools: hull materials (each needs its own hit-flash) and markers are recycled, never disposed, so the
    // GPU programs stay cached and a fresh wave never costs a shader compile.
    this.hullPool = []; this.markerPool = [];
    for (let i = 0; i < 10; i++) this.hullPool.push(this.hullProto.clone());
    for (let i = 0; i < 16; i++) this.markerPool.push(new Marker(this.kit, scene));
  }
  takeHull() { return this.hullPool.pop() || this.hullProto.clone(); }
  takeMarker() { return this.markerPool.pop() || new Marker(this.kit, this.scene); }

  spawnWave(types, wave, hero, opening = false) {
    const n = types.length;
    this.slots = Math.max(n, 3);
    const hf = new THREE.Vector3(hero.fwd.x, 0, hero.fwd.z).normalize(), hr = new THREE.Vector3(-hf.z, 0, hf.x);
    for (let i = 0; i < n; i++) {
      const lat = (i - (n - 1) / 2) * (opening ? 34 : 70);
      const p = hero.pos.clone().addScaledVector(hf, opening ? 150 + Math.abs(i - (n - 1) / 2) * 42 : 1000 + Math.random() * 400).addScaledVector(hr, lat);
      p.y = Math.max(30, hero.pos.y + (opening ? 4 + (i % 2) * 9 : 30 + Math.random() * 80));
      const dir = opening ? hf.clone() : hf.clone().multiplyScalar(-1);
      const e = new Enemy(this, types[i], p, dir, wave, i);
      if (!opening) { e.state = 'attack'; e.stateT = 7; }
      this.list.push(e);
    }
  }

  get living() { let n = 0; for (const e of this.list) if (e.alive) n++; return n; }

  // free flight: a loose wall of stationary hulls ahead of the player, for aim practice
  spawnTargets(hero, n = 6) {
    const hf = new THREE.Vector3(hero.fwd.x, 0, hero.fwd.z).normalize(), hr = new THREE.Vector3(-hf.z, 0, hf.x);
    for (let i = 0; i < n; i++) {
      const p = hero.pos.clone().addScaledVector(hf, 340 + (i % 3) * 110).addScaledVector(hr, (i - (n - 1) / 2) * 55);
      p.y = Math.max(45, hero.pos.y - 15 + ((i * 37) % 70));
      const e = new Enemy(this, i % 3 === 2 ? 'bruiser' : 'int', p, hf.clone().multiplyScalar(-1), 1, i);
      e.static = true; e.speed = 0; e.vel.set(0, 0, 0);
      this.list.push(e);
    }
  }

  update(dt, hero, world, game, fx, time) {
    this.attackers = 0;
    for (const e of this.list) if (e.alive && (e.state === 'extend' || e.state === 'attack')) this.attackers++;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      if (e.update(dt, hero, world, game, fx)) { this.list.splice(i, 1); game.wreck(e); e.dispose(); }
    }
    this.plumeMat.uniforms.uTime.value = time;
  }

  clear() { for (const e of this.list) e.dispose(); this.list.length = 0; }
}

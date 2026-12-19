// Guided munitions and salvage.
//   Missiles — the player's lock-on rack, and the corvette's seekers (which can be out-run on afterburner,
//              shaken with a dodge roll at the last moment, or simply shot down).
//   Scrap    — glowing hull fragments left by every kill. Flying through them repairs the hull and
//              feeds the cannon upgrade track, so wrecks are worth chasing instead of just scoring.
import * as THREE from 'three';
import { clamp } from './config.js';
import { missileGeometry } from './geo.js';
import { pbr } from './textures.js';
import { Trail } from './fx.js';

const _t = new THREE.Vector3(), _d = new THREE.Vector3(), _n = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();
const _fwd = new THREE.Vector3(0, 0, -1), _side = new THREE.Vector3(0, 1, 0);
const rnd = (a, b) => a + Math.random() * (b - a);

export class Missiles {
  constructor(scene, tex) {
    this.scene = scene; this.pool = [];
    const geo = missileGeometry();
    const mats = [pbr(tex.gunmetal, { color: 0xe8eef2, envMapIntensity: 1 }), pbr(tex.pirateAccent, { envMapIntensity: 1 })];
    const halos = [[1.2, 2.2, 2.8], [3.2, 0.9, 0.3]].map((c) => new THREE.SpriteMaterial({ map: tex.puff, color: new THREE.Color(...c), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    // six friendly slots, eight hostile
    for (let i = 0; i < 14; i++) {
      const friendly = i < 6, k = friendly ? 0 : 1;
      const mesh = new THREE.Mesh(geo, mats[k]); mesh.scale.setScalar(friendly ? 1.25 : 1.9); mesh.visible = false; mesh.castShadow = true;
      const halo = new THREE.Sprite(halos[k]); halo.position.z = 1.7; halo.scale.setScalar(friendly ? 3.2 : 2.6); mesh.add(halo);
      const trail = new Trail(scene, friendly ? [1.1, 1.9, 2.4] : [3.0, 0.8, 0.3], friendly ? 0.3 : 0.5, 34, 0.012); trail.mesh.visible = false;
      scene.add(mesh);
      this.pool.push({ friendly, mesh, trail, alive: false, pos: mesh.position, vel: new THREE.Vector3(), dir: new THREE.Vector3(), target: null, speed: 0, life: 0, hp: 2, blind: false, hitR2: 22, puff: 0 });
    }
  }

  fire(pos, dir, base, target, friendly) {
    const m = this.pool.find((x) => !x.alive && x.friendly === friendly); if (!m) return null;
    m.alive = true; m.pos.copy(pos); m.dir.copy(dir).normalize(); m.target = target; m.blind = false; m.hp = 2; m.puff = 0;
    m.speed = Math.max(friendly ? 240 : 150, base.dot(m.dir) + (friendly ? 60 : 30)); m.life = friendly ? 5 : 8.5; m.boostT = friendly ? 0.16 : 0.5; // brief unguided drop before the motor lights
    m.mesh.visible = true; m.trail.started = false; m.trail.mesh.visible = true;
    return m;
  }

  get threats() { let n = 0; for (const m of this.pool) if (m.alive && !m.friendly && !m.blind) n++; return n; }

  kill(m, fx, bang = 0.45) {
    m.alive = false; m.mesh.visible = false; m.trail.mesh.visible = false;
    if (bang) fx.explode(m.pos, m.vel, bang);
  }

  update(dt, hero, world, game, fx) {
    for (const m of this.pool) {
      if (!m.alive) continue;
      m.life -= dt; m.boostT -= dt;
      const f = m.friendly, top = f ? 580 : 286, turn = m.boostT > 0 ? 0 : f ? 3.6 : 1.3;
      m.speed = Math.min(top, m.speed + (f ? 520 : 110) * dt);
      // guidance: lead pursuit
      let tp = null, tv = null, hitR = 5;
      if (f) { const t = m.target; if (t && t.alive && t.hp > 0) { tp = t.pos; tv = t.vel; hitR = Math.sqrt(t.hitR2) + 2.5; } else m.target = null; }
      else if (!m.blind && hero.alive) { tp = hero.pos; tv = hero.vel; hitR = 5.5; }
      if (tp) {
        const dist = _d.subVectors(tp, m.pos).length();
        _d.addScaledVector(tv, Math.min(1.2, dist / m.speed) * 0.85).normalize();
        const ang = m.dir.angleTo(_d);
        if (ang > 1e-4 && turn > 0) m.dir.lerp(_d, Math.min(1, (turn * dt) / ang)).normalize();
        if (f && m.target.warn) m.target.warn(dist);
        // a seeker that gets rolled past, or left behind its own nose, loses the lock for good
        if (!f && ((hero.rollT > 0 && dist < 150) || (dist < 60 && ang > 1.2))) { m.blind = true; game.missileEvaded(m); }
        // proximity fuse, swept over this frame's travel
        if (dist < hitR + m.speed * dt) {
          if (f) { game.missileHit(m.target, m); this.kill(m, fx, 0.7); continue; }
          if (hero.rollT <= 0) { game.heroHit(22, m.vel, m.pos); this.kill(m, fx, 0.8); continue; }
        }
      }
      m.vel.copy(m.dir).multiplyScalar(m.speed);
      m.pos.addScaledVector(m.vel, dt);
      if (m.life <= 0 || m.hp <= 0 || m.pos.y < 1 || world.collide(m.pos, 0.8, _n) > 0 || (f && game.boss.collide(m.pos, 0.5, _n, true) > 0)) { this.kill(m, fx, 0.5); continue; }
      m.mesh.quaternion.setFromUnitVectors(_fwd, m.dir);
      _t.copy(m.pos).addScaledVector(m.dir, -2);
      m.trail.update(dt, _t, _side.set(0, 1, 0).cross(m.dir).normalize());
      m.puff += dt;
      if (m.puff > 0.03 && m.boostT <= 0) { m.puff = 0; fx.smoke.spawn(_t.x, _t.y, _t.z, rnd(-3, 3), rnd(-3, 3), rnd(-3, 3), rnd(0.5, 0.9), 0.8, 4.5, 0.55, 0.57, 0.6, 0.3, 0.6); }
    }
  }

  clear() { for (const m of this.pool) { m.alive = false; m.mesh.visible = false; m.trail.mesh.visible = false; } }
}

const MAX_SCRAP = 96;
export class Scrap {
  constructor(scene, tex) {
    const g = new THREE.TetrahedronGeometry(1, 0); g.scale(1, 0.5, 1.7);
    // warm emissive so a fragment still reads as "pick me up" in a trench shadow
    this.mesh = new THREE.InstancedMesh(g, pbr(tex.gunmetal, { color: 0xffc878, emissive: new THREE.Color(1.5, 0.75, 0.16), envMapIntensity: 1.4 }), MAX_SCRAP);
    this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.castShadow = true;
    scene.add(this.mesh);
    this.list = [];
  }

  drop(pos, vel, n, spread = 26) {
    for (let i = 0; i < n && this.list.length < MAX_SCRAP; i++) {
      const v = new THREE.Vector3(rnd(-1, 1), rnd(-0.4, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(0.3, 1) * spread).addScaledVector(vel, 0.3);
      this.list.push({ p: pos.clone(), v, r: new THREE.Euler(rnd(0, 6), rnd(0, 6), rnd(0, 6)), w: new THREE.Vector3(rnd(-4, 4), rnd(-4, 4), rnd(-4, 4)), life: 16, s: rnd(0.75, 1.15), pull: false, tw: Math.random() });
    }
  }

  update(dt, hero, fx, onCollect) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const c = L[i]; c.life -= dt;
      const d = _d.subVectors(hero.pos, c.p).length();
      if (hero.alive && d < 9) { L.splice(i, 1); onCollect(c); continue; }
      if (c.life <= 0) { L.splice(i, 1); continue; }
      if (hero.alive && d < 110) { // tractor: fragments swing in toward the hull
        c.pull = true;
        const k = 1 - Math.exp(-7 * dt);
        c.v.lerp(_d.multiplyScalar((hero.speed + 190) / d), k);
      } else { c.pull = false; c.v.multiplyScalar(Math.exp(-1.3 * dt)); }
      c.p.addScaledVector(c.v, dt); if (c.p.y < 7) { c.p.y = 7; c.v.y = Math.abs(c.v.y) * 0.4; }
      c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt;
      c.tw += dt * 7;
      if (c.tw > 1) { c.tw = 0; fx.glow.spawn(c.p.x, c.p.y, c.p.z, c.v.x, c.v.y, c.v.z, 0.3, 5.5 * c.s, 2, 2.4, 1.3, 0.25, 0.55); }
    }
    for (let i = 0; i < L.length; i++) {
      const c = L[i], s = c.s * clamp(c.life / 1.5, 0, 1) * 1.5;
      this.mesh.setMatrixAt(i, _m.compose(c.p, _q.setFromEuler(_e.copy(c.r)), _s.setScalar(s)));
    }
    this.mesh.count = L.length; this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() { this.list.length = 0; this.mesh.count = 0; }
}

// Three camera rigs (chase / glass cockpit / high-angle tactical) with damped blends between them.
import * as THREE from 'three';
import { damp, smooth } from './config.js';

const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _t = new THREE.Vector3(), _o = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _z = new THREE.Vector3(0, 0, 1), _n = new THREE.Vector3();

export class CameraRig {
  constructor(camera) {
    this.camera = camera; this.mode = 0; this.prev = 0; this.blend = 1;
    this.yaw = 0; this.pitch = 0; this.dist = 14; this.tyaw = 0;
    this.a = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 60 };
    this.b = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 60 };
    this.punch = 0; // brief FOV kick (missile launch, heavy hits)
  }
  // Chase <-> tactical glide; anything involving the cockpit is a cut, because the glide went straight through the hull and engines.
  set(mode) { if (mode === this.mode) return; const cut = mode === 1 || this.mode === 1; this.prev = this.mode; this.mode = mode; this.blend = cut ? 1 : 0; if (cut) this.punch = 0.5; }
  next() { this.set((this.mode + 1) % 3); }
  snap(hero) { this.yaw = this.tyaw = hero.yaw; this.pitch = hero.pitch; }

  pose(mode, hero, out) {
    if (mode === 0) { // cinematic low chase: ship low in frame, sky dominant
      _q.setFromEuler(_e.set(this.pitch * 0.92, this.yaw, 0, 'YXZ'));
      out.pos.copy(_o.set(0, 2.5, this.dist).applyQuaternion(_q)).add(hero.pos);
      _t.set(0, 4.6, -42).applyQuaternion(_q).add(hero.pos);
      _m.lookAt(out.pos, _t, _up);
      out.quat.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(_z, hero.roll * 0.22));
      out.fov = 60 + 15 * hero.boostMix - 7 * hero.brakeMix;
    } else if (mode === 1) { // glass cockpit
      out.pos.copy(hero.eye); hero.group.localToWorld(out.pos);
      out.quat.copy(hero.group.quaternion);
      out.fov = 74 + 8 * hero.boostMix - 4 * hero.brakeMix;
    } else { // high-angle tactical
      const sy = Math.sin(this.tyaw), cy = Math.cos(this.tyaw);
      out.pos.set(hero.pos.x + sy * 46, hero.pos.y + 64, hero.pos.z + cy * 46);
      _t.set(hero.pos.x - sy * 52, hero.pos.y - 6, hero.pos.z - cy * 52);
      _m.lookAt(out.pos, _t, _up); out.quat.setFromRotationMatrix(_m);
      out.fov = 56 + 8 * hero.boostMix;
    }
  }

  update(dt, hero, trauma, time, world) {
    if (hero.alive) {
      this.yaw = damp(this.yaw, hero.yaw, 5.5, dt);
      this.pitch = damp(this.pitch, hero.pitch, 5, dt);
      this.tyaw = damp(this.tyaw, hero.yaw, 3, dt);
      this.dist = damp(this.dist, 13.5 + 3.2 * hero.boostMix - 2.2 * hero.brakeMix, 4, dt);
    } else { // wreck cam: pull back and drift around the fireball
      this.yaw += dt * 0.3; this.tyaw += dt * 0.3;
      this.pitch = damp(this.pitch, -0.2, 1.5, dt);
      this.dist = damp(this.dist, 40, 1.4, dt);
    }
    this.punch = Math.max(0, this.punch - dt * 3.5);
    this.blend = Math.min(1, this.blend + dt / 0.75);
    const cam = this.camera, k = smooth(this.blend);
    this.pose(this.mode, hero, this.b);
    if (k < 1) {
      this.pose(this.prev, hero, this.a);
      cam.position.lerpVectors(this.a.pos, this.b.pos, k);
      cam.quaternion.slerpQuaternions(this.a.quat, this.b.quat, k);
      cam.fov = this.a.fov + (this.b.fov - this.a.fov) * k;
    } else { cam.position.copy(this.b.pos); cam.quaternion.copy(this.b.quat); cam.fov = this.b.fov; }
    cam.fov += this.punch * 7;
    // external cameras never dip under the deck or sit inside a building
    if (world && !(this.mode === 1 && k >= 1)) {
      if (cam.position.y < 2.2) cam.position.y = 2.2;
      const depth = world.collide(cam.position, 1.6, _n);
      if (depth > 0) cam.position.addScaledVector(_n, depth);
    }
    // cockpit interior swaps in once the camera is nearly seated
    const inside = (this.mode === 1 && k > 0.8) || (this.prev === 1 && k < 0.2);
    if (inside !== this.inside) { this.inside = inside; hero.setCockpit(inside && hero.alive); }
    // trauma shake
    if (trauma > 0.001) {
      const s = trauma * trauma, m = this.mode === 1 ? 0.35 : 1;
      cam.position.x += Math.sin(time * 71) * s * 1.1 * m; cam.position.y += Math.sin(time * 83 + 1) * s * 1.1 * m;
      cam.rotateZ(Math.sin(time * 59 + 2) * s * 0.035); cam.rotateX(Math.sin(time * 67) * s * 0.018);
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}

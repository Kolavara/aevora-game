// JAWBREAKER — the pirate salvage corvette that anchors every fifth wave.
// Phase 1: it runs ahead of the player above the skyline; its reactor is shielded, so the two main
//          engines are the only way in. Turrets and seeker missiles punish a lazy tail chase.
// Phase 2: engines gone, it wallows — the reactor shield collapses and the caged core is the target.
import * as THREE from 'three';
import { clamp, damp, NOISE_GLSL } from './config.js';
import { loft, ring, airfoil, resample, merge, tf, nozzle } from './geo.js';
import { pbr } from './textures.js';
import { plumeGeometry, plumeMaterial } from './ship.js';

const FORE = [[-58, 1.5, 1.2, 1.2], [-52, 6, 3.4, 2.8], [-42, 10, 5.6, 4.6], [-28, 12.5, 6.8, 5.8], [-14, 11.5, 6.4, 5.6], [-9, 8, 4.5, 4]];
const AFT = [[12, 8, 5, 4.5], [18, 12, 7.5, 6.5], [30, 14, 8.5, 7.2], [44, 13, 8, 7], [52, 9.5, 6, 5.2]];
const row = (T, z) => { // linear lookup into a [z, w, hTop, hBot] hull table
  for (let i = 0; i < T.length - 1; i++) if (z <= T[i + 1][0]) { const k = clamp((z - T[i][0]) / (T[i + 1][0] - T[i][0]), 0, 1); return T[i].map((v, j) => v + (T[i + 1][j] - v) * k); }
  return T[T.length - 1];
};
// collision capsules along local Z: [x, y, z0, z1, radius, yStretch] — yStretch > 1 flattens the section to fit the hull
const CAPS = [[0, 0, -46, -18, 11.6, 1.8], [0, 0, -10, 12, 9.4, 1], [0, 0.5, 22, 44, 13, 1.6], [-17, 0, 32, 56, 5.2, 1], [17, 0, 32, 56, 5.2, 1], [-10.5, -1.6, -72, -40, 3, 1], [10.5, -1.6, -72, -40, 3, 1]];
const CRUISE = 360;
const S = 2.2; // hull scale: ~300 units nose to nozzle, so it fills the sky from a tail chase

function buildHull() {
  const hull = [], accent = [], bone = [], hazard = [], glow = [];
  hull.push(loft(resample(FORE, 26).map(([z, w, ht, hb]) => ring(z, w, ht, hb, 0, 3, 36)), { capStart: true, capEnd: true, uRepeat: 14, vRepeat: 10 }));
  hull.push(loft(resample(AFT, 22).map(([z, w, ht, hb]) => ring(z, w, ht, hb, 0, 3, 36)), { capStart: true, capEnd: true, uRepeat: 16, vRepeat: 9 }));
  // reactor cage: four longerons and four ribs around the core
  for (const [x, y] of [[0, 8.6], [0, -8.6], [8.6, 0], [-8.6, 0]]) hull.push(loft([-13, -4, 6, 15].map((z) => ring(z, 1.25, 1.25, 1.25, y, 3, 12, x)), { vRepeat: 3 }));
  for (const z of [-7.5, -2.5, 4.5, 9.5]) accent.push(tf(new THREE.TorusGeometry(8.6, 0.75, 10, 40), { p: [0, 0, z] }));
  for (const s of [-1, 1]) {
    // mandibles: the "jaw" that gives the ship its name, lined with bone-white teeth
    const M = resample([[-79, 5, -2.6, 0.3], [-74, 7.5, -2.4, 1.2], [-64, 11, -2, 2.3], [-50, 11.5, -1.5, 3.0], [-34, 9, -1, 3.2]], 18);
    accent.push(loft(M.map(([z, x, y, r]) => ring(z, r * 0.8, r, r, y, 2.4, 16, s * x)), { capEnd: true, uRepeat: 2, vRepeat: 5 }));
    for (const [z, x] of [[-46, 8.3], [-52, 8.7], [-58, 8.7], [-64, 8.3], [-70, 7.1]]) bone.push(tf(new THREE.ConeGeometry(0.75, 3.4, 10), { r: [0, 0, (s * Math.PI) / 2], p: [s * x, -1.9, z] }));
    // nacelle pylons and nacelles
    hull.push(loft([[9, 17, 2.4, 27, 0], [14.5, 12, 1.6, 31, 0]].map(([x, c, t, z, y]) => airfoil(s * x, c, t, z, y)), { capStart: true, capEnd: true, uRepeat: 3, vRepeat: 3 }));
    const N = resample([[26, 1.5], [30, 4.4], [44, 5], [54, 4.6], [58, 3.8]], 14);
    hull.push(loft(N.map(([z, r]) => ring(z, r, r, r, 0, 2.4, 24, s * 17)), { capStart: true, uRepeat: 7, vRepeat: 7 }));
    hull.push(tf(nozzle(4.2, 4, 28), { p: [s * 17, 0, 57] }));
    // lit ports down both flanks
    for (let z = -44; z <= -16; z += 3.5) { const r = row(FORE, z); glow.push(tf(new THREE.BoxGeometry(0.3, 0.42, 1.5), { p: [s * (r[1] * 0.994 + 0.04), 1.6, z] })); }
    for (let z = 21; z <= 45; z += 3.5) { const r = row(AFT, z); glow.push(tf(new THREE.BoxGeometry(0.3, 0.42, 1.5), { p: [s * (r[1] * 0.992 + 0.04), 2.1, z] })); }
  }
  // hazard collars
  for (const [T, z0, z1] of [[FORE, -31, -27], [AFT, 38, 41.5]]) hazard.push(loft([z0, z1].map((z) => { const r = row(T, z); return ring(z, r[1] * 1.012, r[2] * 1.012, r[3] * 1.012, 0, 3, 36); }), { uRepeat: 10, vRepeat: 1 }));
  // bridge tower and dorsal sensor fin
  const B = resample([[21, 0.5, 0.3], [24.5, 3.1, 3.2], [31, 3.5, 4.1], [36, 2.5, 2.3], [38.5, 0.4, 0.3]], 14);
  hull.push(loft(B.map(([z, w, h]) => ring(z, w, h, 0.4, 8.0, 2.8, 18)), { uRepeat: 2, vRepeat: 2 }));
  glow.push(tf(new THREE.BoxGeometry(4.6, 0.5, 0.3), { p: [0, 10.5, 24.2], r: [0.75, 0, 0] }));
  const fin = loft([[0, 14, 1.0, 34, 0], [10, 5, 0.3, 44, 0]].map(([x, c, t, z, y]) => airfoil(x, c, t, z, y)), { capStart: true, capEnd: true, uRepeat: 2, vRepeat: 2 });
  accent.push(tf(fin, { r: [0, 0, Math.PI / 2], p: [0, 7.5, 0] }));
  // turret barbettes
  hull.push(tf(new THREE.CylinderGeometry(2.9, 3.4, 2.2, 24), { p: [0, 7.2, -30] }), tf(new THREE.CylinderGeometry(2.9, 3.4, 2.2, 24), { p: [0, 8.9, 44] }), tf(new THREE.CylinderGeometry(3.4, 2.9, 2.2, 24), { p: [0, -6.2, -22] }));
  return { hull: merge(hull), accent: merge(accent), bone: merge(bone), hazard: merge(hazard), glow: merge(glow) };
}

function turretGeometry() { // barrels along +Z so Object3D.lookAt points them at the target
  const parts = [tf(new THREE.SphereGeometry(2.3, 20, 12), { s: [1, 0.72, 1.15] })];
  for (const s of [-1, 1]) {
    const Q = resample([[1.2, 0.5], [2.6, 0.42], [6.6, 0.36], [7.0, 0.52], [7.5, 0.5]], 8);
    parts.push(loft(Q.map(([z, r]) => ring(z, r, r, r, 0.15, 2, 12, s * 0.85)), { capEnd: true }));
  }
  return merge(parts);
}

const CORE_FRAG = /* glsl */ `
varying vec3 vP; varying vec3 vN; varying vec3 vV; uniform float uTime, uHot, uHit;
${NOISE_GLSL}
void main(){
  float n = fbm3(vP * 0.42 + vec3(0.0, uTime * 0.7, uTime * 0.3));
  float veins = pow(clamp(1.0 - abs(n * 2.0 - 1.0), 0.0, 1.0), 5.0);
  float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
  vec3 col = mix(vec3(1.0, 0.2, 0.03), vec3(1.0, 0.8, 0.3), n) * (0.9 + uHot * 1.6) + vec3(1.0, 0.9, 0.6) * veins * (1.5 + 3.0 * uHot) + vec3(1.0, 0.45, 0.12) * fr * 1.5;
  gl_FragColor = vec4(col * (1.0 + uHit * 2.5), 1.0);
}`;
const SHELL_FRAG = /* glsl */ `
varying vec3 vP; varying vec3 vN; varying vec3 vV; uniform float uTime, uA, uHit;
void main(){
  float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.8);
  vec3 p = normalize(vP); vec2 h = vec2(atan(p.z, p.x) * 6.0, p.y * 10.0); h.x += floor(h.y) * 0.5;
  vec2 f = abs(fract(h) - 0.5); float cell = smoothstep(0.36, 0.5, max(f.x, f.y));
  float sweep = 0.5 + 0.5 * sin(p.y * 9.0 - uTime * 3.0);
  gl_FragColor = vec4(vec3(0.2, 0.8, 1.0) * (fr * 1.6 + cell * (0.35 + 0.4 * sweep) + uHit * 1.5) * uA, 1.0);
}`;
const VERT = 'varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vN = normalMatrix * normal; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }';

const _o = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3();
const _t = new THREE.Vector3(), _d = new THREE.Vector3(), _a = new THREE.Vector3(), _l = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();

export class Boss {
  constructor(scene, tex, squad) {
    this.scene = scene; this.squad = squad;
    const g = buildHull(), group = (this.group = new THREE.Group());
    this.hullMat = pbr(tex.pirate, { envMapIntensity: 1.25, emissive: 0x000000 });
    const add = (geo, mat, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.receiveShadow = shadow; group.add(m); return m; };
    add(g.hull, this.hullMat); add(g.accent, pbr(tex.pirateAccent, { envMapIntensity: 1.1 })); add(g.bone, pbr(tex.pirateAce, { envMapIntensity: 1 })); add(g.hazard, pbr(tex.hazard, {}));
    add(g.glow, new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 2.6, 0.7) }), false);
    // reactor core + its shield shell
    this.coreMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uHot: { value: 0 }, uHit: { value: 0 } }, vertexShader: VERT, fragmentShader: CORE_FRAG });
    this.core = add(new THREE.SphereGeometry(5.3, 40, 24), this.coreMat, false); this.core.position.set(0, 0, 1);
    this.shellMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uA: { value: 1 }, uHit: { value: 0 } }, vertexShader: VERT, fragmentShader: SHELL_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.shell = add(new THREE.SphereGeometry(10.4, 40, 24), this.shellMat, false); this.shell.position.set(0, 0, 1); this.shell.scale.set(1, 1, 1.25);
    // the reactor's spill is a glow sprite, not a real light: a point light would cost every lit pixel in the scene
    this.coreGlowMat = new THREE.SpriteMaterial({ map: tex.puff, color: new THREE.Color(2.2, 0.8, 0.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    this.coreGlow = new THREE.Sprite(this.coreGlowMat); this.coreGlow.position.set(0, 0, 1); group.add(this.coreGlow); this.glowK = 0;

    this.plumeMat = plumeMaterial([1.0, 0.22, 0.2], [1.0, 0.5, 0.2], 0);
    this.plumeMat.uniforms.uPower.value = 0.5;
    this.haloMat = new THREE.SpriteMaterial({ map: tex.puff, color: new THREE.Color(1.6, 0.4, 0.3), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    const tg = turretGeometry(), tm = pbr(tex.gunmetal, { color: 0x9aa2aa, envMapIntensity: 1.1 });
    // prio biases the auto-lock: whatever currently gates the fight wins a close call against a turret
    const part = (name, label, x, y, z, hp, hitR2, mark) => ({ kind: 'part', owner: this, name, label, local: new THREE.Vector3(x, y, z), pos: new THREE.Vector3(), vel: null, hp, maxHp: hp, baseHp: hp, hitR2: hitR2 * S * S * 0.85, mark: mark * 1.5, prio: name === 'turret' ? 0 : 0.07, alive: true, flash: 0, marker: null, phase: Math.random() * 6 });
    this.parts = [
      part('engine', 'PORT DRIVE', -17, 0, 57, 110, 100, 1.5), part('engine', 'STARBOARD DRIVE', 17, 0, 57, 110, 100, 1.5),
      part('turret', 'TURRET', 0, 9.6, -30, 40, 36, 0.9), part('turret', 'TURRET', 0, 11.3, 44, 40, 36, 0.9), part('turret', 'TURRET', 0, -8.6, -22, 40, 36, 0.9),
      part('core', 'REACTOR CORE', 0, 0, 1, 420, 70, 1.6),
    ];
    for (const p of this.parts) {
      if (p.name === 'engine') {
        p.plume = new THREE.Mesh(plumeGeometry(3.5), this.plumeMat); p.plume.position.set(p.local.x, 0, 59); p.plume.scale.set(1, 1, 16);
        p.halo = new THREE.Sprite(this.haloMat); p.halo.position.set(p.local.x, 0, 60.5); p.halo.scale.setScalar(6);
        p.disc = new THREE.Mesh(new THREE.CircleGeometry(3.4, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 1.4, 1.2) })); p.disc.position.set(p.local.x, 0, 59.6);
        group.add(p.plume, p.halo, p.disc);
      } else if (p.name === 'turret') {
        p.head = new THREE.Mesh(tg, tm); p.head.castShadow = true; p.head.position.copy(p.local); p.up = Math.sign(p.local.y); p.cd = 1 + Math.random() * 2; p.burst = 0;
        group.add(p.head);
      }
    }
    this.pos = group.position; this.vel = new THREE.Vector3(); this.dir = new THREE.Vector3(0, 0, -1);
    for (const p of this.parts) p.vel = this.vel;
    this.list = []; this.active = false; this.dying = 0; this.phase = 1; this.level = 1; this.t = 0; this.yaw = 0; this.roll = 0; this.speed = 80; this.mslCd = 6; this.boomT = 0;
    group.visible = false;
    group.scale.setScalar(S);
    scene.add(group);
  }

  spawn(hero, level) {
    this.level = level; this.active = true; this.dying = 0; this.phase = 1; this.t = 0; this.mslCd = 7; this.speed = 70; this.roll = 0;
    const k = 1 + (level - 1) * 0.6;
    for (const p of this.parts) {
      p.alive = true; p.maxHp = p.hp = Math.round(p.baseHp * k); p.flash = 0;
      if (!p.marker) p.marker = this.squad.takeMarker();
      if (p.plume) { p.plume.visible = p.halo.visible = true; p.disc.material.color.setRGB(8, 1.4, 1.2); }
      if (p.head) p.head.visible = true;
    }
    this.shell.visible = true; this.shellMat.uniforms.uA.value = 1; this.coreMat.uniforms.uHot.value = 0; this.glowK = 0.3;
    _a.set(hero.fwd.x, 0, hero.fwd.z).normalize();
    this.pos.copy(hero.pos).addScaledVector(_a, 1500); this.pos.y = CRUISE + 40;
    this.dir.copy(_a); this.yaw = Math.atan2(-_a.x, -_a.z);
    this.group.visible = true;
    this.place();
  }

  place() {
    this.group.quaternion.setFromEuler(_e.set(Math.asin(clamp(this.dir.y, -1, 1)), this.yaw, this.roll, 'YXZ'));
    for (const p of this.parts) p.pos.copy(p.local).multiplyScalar(S).applyQuaternion(this.group.quaternion).add(this.pos);
    this.coreGlow.scale.setScalar(0.001 + this.glowK * 30);
  }

  // everything the player may currently lock and shoot
  get targets() {
    const L = this.list; L.length = 0;
    if (this.active && this.dying <= 0) for (const p of this.parts) if (p.alive && (p.name !== 'core' || this.phase === 2)) L.push(p);
    return L;
  }
  get engineFrac() { let h = 0, m = 0; for (const p of this.parts) if (p.name === 'engine') { h += Math.max(0, p.hp); m += p.maxHp; } return h / m; }
  get coreFrac() { const c = this.parts[5]; return Math.max(0, c.hp) / c.maxHp; }

  // penetration depth of a sphere into the hull (0 = clear); n receives the push-out normal.
  // Munitions pass shot=true: once the reactor shield is down the open cage no longer stops them.
  collide(p, rad, n, shot = false) {
    if (!this.active) return 0;
    _l.copy(p).sub(this.pos); if (_l.lengthSq() > 96 * 96 * S * S) return 0;
    _l.applyQuaternion(_q.copy(this.group.quaternion).invert()).divideScalar(S);
    let best = 0; const r = rad / S;
    for (let i = 0; i < CAPS.length; i++) {
      const c = CAPS[i]; if (i === 1 && shot && this.phase === 2) continue;
      const z = clamp(_l.z, c[2], c[3]), dx = _l.x - c[0], dy = (_l.y - c[1]) * c[5], dz = _l.z - z, d = Math.hypot(dx, dy, dz), depth = c[4] + r - d;
      if (depth > best) { best = depth; n.set(dx, dy * c[5], dz).normalize(); }
    }
    if (best > 0) n.applyQuaternion(this.group.quaternion);
    return best * S;
  }

  // Is the hull itself between `from` and this part? The auto-lock skips parts you could only spark off the armour.
  occluded(from, part) {
    const R = Math.sqrt(part.hitR2);
    _o.subVectors(part.pos, from); const len = _o.length(); if (len <= R) return false;
    _o.divideScalar(len);
    const end = len - R, start = Math.max(0, end - 280);
    for (let i = 0; i <= 12; i++) if (this.collide(_p.copy(from).addScaledVector(_o, start + ((end - start) * i) / 12), 0.5, _n, true) > 0) return true;
    return false;
  }

  // a part ran out of hit points
  destroy(p, game, fx) {
    p.alive = false; p.marker.hide();
    fx.explode(p.pos, this.vel, p.name === 'turret' ? 1.3 : 2.8);
    if (p.plume) { p.plume.visible = p.halo.visible = false; p.disc.material.color.setRGB(0.05, 0.03, 0.03); }
    if (p.head) p.head.visible = false;
    if (p.name === 'core') { this.dying = 3.3; this.boomT = 0; for (const q of this.parts) q.marker.hide(); game.bossEvent('dying', p); return; }
    game.bossEvent(p.name, p);
    if (this.phase === 1 && !this.parts[0].alive && !this.parts[1].alive) { this.phase = 2; this.mslCd = 3; fx.burst(this.parts[5].pos, [1, 4, 6], 40, 90, 3); game.bossEvent('phase2', p); }
  }

  update(dt, hero, game, fx, time) {
    if (!this.active) return;
    this.t += dt;
    const P = this.parts, core = P[5];
    this.plumeMat.uniforms.uTime.value = time; this.coreMat.uniforms.uTime.value = time; this.shellMat.uniforms.uTime.value = time;

    if (this.dying > 0) { // staged death: the hull cooks off section by section, then the reactor goes
      this.dying -= dt; this.boomT -= dt;
      this.speed = damp(this.speed, 30, 0.8, dt); this.dir.y = damp(this.dir.y, -0.22, 0.6, dt); this.dir.normalize(); this.roll += dt * 0.16;
      this.vel.copy(this.dir).multiplyScalar(this.speed); this.pos.addScaledVector(this.vel, dt); this.place();
      this.coreMat.uniforms.uHot.value = 1.6 + Math.sin(time * 40) * 0.6; this.glowK = 1.5;
      if (this.boomT <= 0) {
        this.boomT = 0.13 + Math.random() * 0.12;
        _t.set((Math.random() - 0.5) * 22, (Math.random() - 0.5) * 12, -55 + Math.random() * 108).multiplyScalar(S).applyQuaternion(this.group.quaternion).add(this.pos);
        fx.explode(_t, this.vel, 1.1 + Math.random() * 1.5, false); game.bossEvent('cookoff', core); // no shockwave rings: a dozen of them at point-blank just whites out the lens
      }
      if (this.dying <= 0) { this.active = false; this.group.visible = false; game.bossEvent('down', core); }
      return;
    }

    // ---- flight
    const hf = _a.set(hero.fwd.x, 0, hero.fwd.z); if (hf.lengthSq() < 1e-4) hf.set(this.dir.x, 0, this.dir.z); hf.normalize();
    const range = this.pos.distanceTo(hero.pos), far = range > 1300;
    let want;
    if (this.phase === 1 || far) { // run: hold a slot ahead of the player, above the skyline
      _t.copy(hero.pos).addScaledVector(hf, 300); _t.y = CRUISE + Math.sin(this.t * 0.23) * 22;
      const along = (_t.x - this.pos.x) * hf.x + (_t.z - this.pos.z) * hf.z;
      want = clamp(hero.speed + along * 0.5, 45, far ? 340 : 250);
      _t.addScaledVector(hf, 520).sub(this.pos).normalize(); _t.y = clamp(_t.y, -0.25, 0.25); _t.normalize();
    } else { // crippled: it can no longer run, so it wallows broadside-on — which is exactly what bares the reactor cage
      _t.subVectors(this.pos, hero.pos); _t.y = 0; _t.normalize();
      _t.set(-_t.z, 0, _t.x); if (_t.dot(this.dir) < 0) _t.negate();
      _t.y = clamp((CRUISE - this.pos.y) * 0.01, -0.2, 0.2); _t.normalize();
      want = 55;
    }
    const ang = this.dir.angleTo(_t), turn = this.phase === 1 ? 0.5 : 0.36;
    if (ang > 1e-4) this.dir.lerp(_t, Math.min(1, (turn * dt) / ang)).normalize();
    this.speed = damp(this.speed, want, 0.9, dt);
    this.vel.copy(this.dir).multiplyScalar(this.speed); this.pos.addScaledVector(this.vel, dt);
    const yaw = Math.atan2(-this.dir.x, -this.dir.z);
    let dy = yaw - this.yaw; if (dy > Math.PI) dy -= Math.PI * 2; if (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw = yaw;
    this.roll = damp(this.roll, clamp((dy / Math.max(dt, 1e-3)) * 0.9, -0.3, 0.3) + (this.phase === 2 ? Math.sin(this.t * 0.6) * 0.07 : 0), 1.5, dt);
    this.place();

    // ---- parts: hit flash, wreck smoke
    let fl = 0;
    for (const p of P) {
      p.flash = Math.max(0, p.flash - dt * 6); fl = Math.max(fl, p.flash);
      if (!p.alive && p.name !== 'core') fx.burn(p.pos, this.vel, dt, 30, p.name === 'engine' ? 3.4 : 2);
    }
    this.hullMat.emissive.setRGB(fl * 0.5, fl * 0.35, fl * 0.25);
    this.coreMat.uniforms.uHit.value = core.flash; this.shellMat.uniforms.uHit.value = core.flash;
    const open = this.phase === 2;
    this.shellMat.uniforms.uA.value = damp(this.shellMat.uniforms.uA.value, open ? 0 : 1, 3, dt); this.shell.visible = this.shellMat.uniforms.uA.value > 0.01;
    this.coreMat.uniforms.uHot.value = open ? 0.5 + (1 - this.coreFrac) * 1.2 : 0;
    this.glowK = open ? 0.75 + (1 - this.coreFrac) * 0.5 : 0.3;

    // ---- turrets track the player and fire paired heavy slugs when they have the angle
    const dist = range, armed = game.playing && !game.pacify && hero.alive && dist < 1000;
    for (const p of P) {
      if (p.name !== 'turret' || !p.alive) continue;
      _d.copy(hero.pos).addScaledVector(hero.vel, (dist / 420) * 0.8);
      p.head.lookAt(_d);
      p.cd -= dt;
      const side = _t.copy(hero.pos).sub(p.pos).applyQuaternion(_q.copy(this.group.quaternion).invert()).y * p.up; // on this turret's side of the hull?
      if (armed && p.cd <= 0 && side > -6) {
        _d.sub(p.pos).normalize(); _d.x += (Math.random() - 0.5) * 0.03; _d.y += (Math.random() - 0.5) * 0.03; _d.z += (Math.random() - 0.5) * 0.03; _d.normalize();
        _t.copy(p.pos).addScaledVector(_d, 8.5 * S);
        game.enemyFire(this, _t, _d, 2);
        p.burst++; p.cd = p.burst % 2 ? 0.22 : (open ? 1.7 : 2.5) + Math.random() * 0.6;
      }
    }
    // ---- seeker missiles from the jaw
    this.mslCd -= dt;
    if (armed && this.mslCd <= 0) {
      this.mslCd = open ? 7 : 10;
      const n = 2;
      for (let i = 0; i < n; i++) {
        _t.set((i - (n - 1) / 2) * 9, 9, -40).multiplyScalar(S).applyQuaternion(this.group.quaternion).add(this.pos);
        _d.set((i - (n - 1) / 2) * 0.5, 1, -0.2).applyQuaternion(this.group.quaternion).normalize();
        game.hostileMissile(_t, _d, this.vel);
      }
    }
  }

  hide() { this.active = false; this.dying = 0; this.group.visible = false; for (const p of this.parts) if (p.marker) p.marker.hide(); }
}

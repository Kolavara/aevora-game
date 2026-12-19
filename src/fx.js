// Combat juice: energy bolts, particles, layered explosions, debris, shockwaves, ribbons,
// speed lines and pooled dynamic lights.
import * as THREE from 'three';
import { HAZE_GLSL, NOISE_GLSL } from './config.js';

const STRIDE = 20;
// per-kind bolt tuning: colour (HDR), core width, length, damage, lifetime, muzzle flash size
export const BOLT = [
  { col: [1.4, 7, 1.0], w: 0.15, len: 9, dmg: 1, life: 1.5, flash: 1.7 },
  { col: [8, 0.9, 1.4], w: 0.17, len: 6, dmg: 8, life: 2.6, flash: 2.4 },
  { col: [9, 3.4, 0.5], w: 0.46, len: 4.5, dmg: 14, life: 3.4, flash: 4.2 },
  { col: [3.5, 8, 3.2], w: 0.26, len: 12, dmg: 2.5, life: 1.5, flash: 2.6 },
];
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));

class Particles {
  constructor(scene, max, additive) {
    this.max = max; this.n = 0; this.d = new Float32Array(max * STRIDE);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aOff = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aPar = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aOff', this.aOff); g.setAttribute('aPar', this.aPar); g.setAttribute('aCol', this.aCol);
    g.instanceCount = 0;
    const vs = /* glsl */ `attribute vec3 aOff; attribute vec4 aPar; attribute vec3 aCol; varying vec2 vUv; varying vec3 vCol; varying float vA; varying float vSeed; varying vec3 vW;
      void main(){ vUv = uv; vCol = aCol; vSeed = aPar.w; vW = aOff;
        vec4 mv = viewMatrix * vec4(aOff, 1.0); float c = cos(aPar.z), s = sin(aPar.z);
        // a sprite that would fill the lens fades out instead: flying through your own kill never whites out the screen
        vA = aPar.y * smoothstep(0.6, 2.2, -mv.z / max(aPar.x, 0.001));
        mv.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y) * aPar.x; gl_Position = projectionMatrix * mv; }`;
    const fs = additive
      ? `varying vec2 vUv; varying vec3 vCol; varying float vA; void main(){ float d = length(vUv - 0.5) * 2.0; float a = pow(max(1.0 - d, 0.0), 1.6); gl_FragColor = vec4(vCol * a * vA, 1.0); }`
      : /* glsl */ `varying vec2 vUv; varying vec3 vCol; varying float vA; varying float vSeed; varying vec3 vW; ${HAZE_GLSL} ${NOISE_GLSL}
        void main(){ vec2 c = (vUv - 0.5) * 2.0; float r = length(c); float n = fbm2(vUv * 3.0 + vSeed * 17.0);
          float a = (1.0 - smoothstep(0.2, 1.0, r + (n - 0.5) * 0.9)) * vA; if (a < 0.004) discard;
          vec3 col = vCol * (0.5 + 0.9 * n) + vec3(1.0, 0.6, 0.3) * 0.25 * max(0.0, c.y * -0.5 + c.x * -0.5 + 0.3);
          vec3 d = vW - cameraPosition; gl_FragColor = vec4(mix(col, hazeColor(d), hazeAmount(length(d))), a); }`;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 6 : 4;
    scene.add(this.mesh);
  }
  // p: position, v: velocity, life, s0/s1 size start/end, color [r,g,b], alpha, drag, grav
  spawn(px, py, pz, vx, vy, vz, life, s0, s1, r, g, b, alpha = 1, drag = 0, grav = 0) {
    if (this.n >= this.max) return;
    const d = this.d, o = this.n++ * STRIDE;
    d[o] = px; d[o + 1] = py; d[o + 2] = pz; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz; d[o + 6] = life; d[o + 7] = life;
    d[o + 8] = s0; d[o + 9] = s1; d[o + 10] = r; d[o + 11] = g; d[o + 12] = b; d[o + 13] = alpha; d[o + 14] = drag; d[o + 15] = grav;
    d[o + 16] = Math.random() * 6.283; d[o + 17] = (Math.random() - 0.5) * 2; d[o + 18] = Math.random();
  }
  update(dt) {
    const d = this.d, off = this.aOff.array, par = this.aPar.array, col = this.aCol.array;
    for (let i = 0; i < this.n; i++) {
      const o = i * STRIDE;
      d[o + 6] -= dt;
      if (d[o + 6] <= 0) { this.n--; d.copyWithin(o, this.n * STRIDE, (this.n + 1) * STRIDE); i--; continue; }
      const k = Math.exp(-d[o + 14] * dt);
      d[o + 3] *= k; d[o + 4] = d[o + 4] * k - d[o + 15] * dt; d[o + 5] *= k;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt; d[o + 16] += d[o + 17] * dt;
      const t = 1 - d[o + 6] / d[o + 7];
      off[i * 3] = d[o]; off[i * 3 + 1] = d[o + 1]; off[i * 3 + 2] = d[o + 2];
      par[i * 4] = d[o + 8] + (d[o + 9] - d[o + 8]) * t; par[i * 4 + 1] = d[o + 13] * (1 - t) * Math.min(1, t * 12 + 0.3); par[i * 4 + 2] = d[o + 16]; par[i * 4 + 3] = d[o + 18];
      col[i * 3] = d[o + 10]; col[i * 3 + 1] = d[o + 11]; col[i * 3 + 2] = d[o + 12];
    }
    this.aOff.needsUpdate = this.aPar.needsUpdate = this.aCol.needsUpdate = true;
    this.mesh.geometry.instanceCount = this.n;
  }
}

// Glowing ribbon trail that keeps the emitter's wing axis, so banking twists the ribbon.
export class Trail {
  constructor(scene, color, width = 1, N = 36, step = 0.009) {
    this.step = step; this.N = N; this.width = width; this.acc = 0; this.started = false;
    this.pts = new Float32Array(N * 3); this.side = new Float32Array(N * 3);
    const g = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(N * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const uv = new Float32Array(N * 4), idx = [];
    for (let i = 0; i < N; i++) { uv[i * 4] = i / (N - 1); uv[i * 4 + 1] = 0; uv[i * 4 + 2] = i / (N - 1); uv[i * 4 + 3] = 1; if (i < N - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
    g.setAttribute('position', this.posAttr); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Color(...color) }, uA: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform vec3 uCol; uniform float uA; void main(){ float e = sin(vUv.y * 3.14159); float a = pow(clamp(1.0 - vUv.x, 0.0, 1.0), 1.6) * e * e * uA; gl_FragColor = vec4(uCol * a, 1.0); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }
  update(dt, p, side) {
    const P = this.pts, S = this.side, N = this.N;
    if (!this.started) { for (let i = 0; i < N; i++) { P.set([p.x, p.y, p.z], i * 3); S.set([side.x, side.y, side.z], i * 3); } this.started = true; }
    this.acc += dt;
    if (this.acc > this.step) { this.acc = 0; P.copyWithin(3, 0, (N - 1) * 3); S.copyWithin(3, 0, (N - 1) * 3); }
    P[0] = p.x; P[1] = p.y; P[2] = p.z; S[0] = side.x; S[1] = side.y; S[2] = side.z;
    const a = this.posAttr.array, w = this.width;
    for (let i = 0; i < N; i++) {
      const k = i * 3, ww = w * (1 - (i / N) * 0.6);
      a[i * 6] = P[k] - S[k] * ww; a[i * 6 + 1] = P[k + 1] - S[k + 1] * ww; a[i * 6 + 2] = P[k + 2] - S[k + 2] * ww;
      a[i * 6 + 3] = P[k] + S[k] * ww; a[i * 6 + 4] = P[k + 1] + S[k + 1] * ww; a[i * 6 + 5] = P[k + 2] + S[k + 2] * ww;
    }
    this.posAttr.needsUpdate = true;
  }
  dispose(scene) { scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mat.dispose(); }
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _z = new THREE.Vector3(0, 0, 1), _d = new THREE.Vector3(), _e = new THREE.Euler();
const _c = new THREE.Color();

export class FX {
  constructor(scene) {
    this.scene = scene;
    this.glow = new Particles(scene, 2600, true);
    this.smoke = new Particles(scene, 700, false);
    this.trauma = 0; this.flash = 0;

    // bolts
    const bg = new THREE.CapsuleGeometry(1, 1, 3, 8); bg.rotateX(Math.PI / 2);
    this.boltMesh = new THREE.InstancedMesh(bg, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }), 320);
    this.boltMesh.setColorAt(0, _c.setRGB(1, 1, 1)); this.boltMesh.frustumCulled = false; this.boltMesh.count = 0; this.boltMesh.renderOrder = 6;
    scene.add(this.boltMesh);
    this.bolts = [];
    for (let i = 0; i < 320; i++) this.bolts.push({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, player: false, kind: 0, dmg: 1 });
    this.boltI = 0;

    // tumbling debris shards
    const dg = new THREE.TetrahedronGeometry(1, 0); dg.scale(1, 0.35, 1.9);
    this.debrisMesh = new THREE.InstancedMesh(dg, new THREE.MeshBasicMaterial(), 160);
    this.debrisMesh.setColorAt(0, _c.setRGB(1, 1, 1)); this.debrisMesh.frustumCulled = false; this.debrisMesh.count = 0;
    scene.add(this.debrisMesh);
    this.debris = [];

    // plasma shockwave rings
    this.rings = [];
    const rg = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uT: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec2 vUv; uniform float uT; void main(){ float d = length(vUv - 0.5) * 2.0; float r = 0.1 + 0.88 * uT;
          float ring = smoothstep(r - 0.22, r, d) * (1.0 - smoothstep(r, r + 0.035, d)); float inner = (1.0 - smoothstep(0.0, r, d)) * 0.12;
          vec3 col = mix(vec3(1.0, 0.55, 0.2), vec3(0.6, 0.95, 1.0), ring) * (ring * 5.0 + inner); gl_FragColor = vec4(col * pow(clamp(1.0 - uT, 0.0, 1.0), 1.6), 1.0); }`,
      });
      const m = new THREE.Mesh(rg, mat); m.visible = false; m.renderOrder = 6; scene.add(m);
      this.rings.push({ m, t: 1, dur: 0.5 });
    }

    // pooled lights
    this.muzzleLight = new THREE.PointLight(new THREE.Color(0.5, 1, 0.4), 0, 70, 1.6);
    // one pooled explosion light: every always-present point light is paid for by every lit pixel on screen
    this.expLights = [0].map(() => new THREE.PointLight(new THREE.Color(1, 0.55, 0.2), 0, 420, 1.5));
    scene.add(this.muzzleLight, ...this.expLights);
    this.expI = 0;

    // boost speed lines
    const N = 110, pos = new Float32Array(N * 6), seed = new Float32Array(N * 8);
    for (let i = 0; i < N; i++) { const a = Math.random(), b = Math.random(), c = Math.random(); seed.set([a, b, c, 0, a, b, c, 1], i * 8); }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); lg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.lineMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uAmt: { value: 0 }, uOrigin: { value: new THREE.Vector3() }, uFwd: { value: new THREE.Vector3(0, 0, -1) }, uRight: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) } },
      vertexShader: /* glsl */ `attribute vec4 aSeed; uniform float uTime, uAmt; uniform vec3 uOrigin, uFwd, uRight, uUp; varying float vA;
        void main(){ float ang = aSeed.x * 6.2832; float rad = 7.0 + aSeed.y * aSeed.y * 46.0;
          float z = (fract(aSeed.z - uTime * (1.4 + aSeed.y)) - 0.5) * 260.0 + aSeed.w * (10.0 + 26.0 * uAmt);
          vec3 p = uOrigin + uRight * cos(ang) * rad + uUp * sin(ang) * rad + uFwd * z;
          vA = (1.0 - aSeed.w) * uAmt * (1.0 - smoothstep(60.0, 130.0, abs(z))) * 0.9;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: 'varying float vA; void main(){ gl_FragColor = vec4(vec3(0.75, 1.0, 0.9) * vA * 0.55, 1.0); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.lines = new THREE.LineSegments(lg, this.lineMat); this.lines.frustumCulled = false; scene.add(this.lines);
  }

  // kind: 0 player bolt, 1 pirate bolt, 2 pirate heavy slug, 3 player heavy lance
  bolt(p, dir, speed, kind = 0) {
    let b = null;
    for (let i = 0; i < 320; i++) { const c = this.bolts[(this.boltI + i) % 320]; if (!c.alive) { b = c; this.boltI = (this.boltI + i + 1) % 320; break; } }
    if (!b) return;
    const K = BOLT[kind];
    b.alive = true; b.p.copy(p); b.v.copy(dir).multiplyScalar(speed); b.life = K.life; b.player = kind === 0 || kind === 3; b.kind = kind; b.dmg = K.dmg;
  }

  // the flash rides with the gun (vel = shooter's velocity); left in place it fell astern and read as a blob beside the ship
  muzzle(p, dir, kind = 0, vel = null) {
    const c = BOLT[kind].col, player = kind === 0 || kind === 3, vx = vel ? vel.x : 0, vy = vel ? vel.y : 0, vz = vel ? vel.z : 0;
    this.glow.spawn(p.x, p.y, p.z, vx + dir.x * 30, vy + dir.y * 30, vz + dir.z * 30, 0.07, BOLT[kind].flash, 0.4, c[0], c[1], c[2], 1);
    if (player) { this.muzzleLight.position.copy(p); this.muzzleLight.intensity = 170; }
  }

  // sparkle burst (pickups, shield pops)
  burst(p, col, count = 10, speed = 30, size = 1.2) {
    for (let i = 0; i < count; i++) {
      _d.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(0.3, 1) * speed);
      this.glow.spawn(p.x, p.y, p.z, _d.x, _d.y, _d.z, rnd(0.25, 0.6), rnd(0.5, 1) * size, 0.1, col[0], col[1], col[2], 1, 2.5);
    }
  }

  // sparks + dust kicked off the deck when the hull skims it
  wake(p, vel, k = 1) {
    for (let i = 0; i < 2; i++) {
      const sx = rnd(-3.5, 3.5);
      this.glow.spawn(p.x + sx, 0.6, p.z + rnd(-2, 2), vel.x * 0.35 + rnd(-14, 14), rnd(6, 26) * k, vel.z * 0.35 + rnd(-14, 14), rnd(0.25, 0.6), rnd(0.4, 0.9), 0.1, 7, 3.2, 0.8, 0.9, 1.2, 45);
    }
    if (Math.random() < 0.35) this.smoke.spawn(p.x + rnd(-3, 3), 1.2, p.z + rnd(-3, 3), vel.x * 0.2, 5, vel.z * 0.2, rnd(0.6, 1.1), 3, 11, 0.3, 0.27, 0.24, 0.22, 0.8);
  }

  // a persistent burning plume for crippled hulls: call every frame with an accumulator-free rate
  burn(p, vel, dt, rate = 60, size = 1) {
    if (Math.random() < rate * dt) this.glow.spawn(p.x + rnd(-1, 1) * size, p.y + rnd(-1, 1) * size, p.z + rnd(-1, 1) * size, vel.x * 0.6 + rnd(-6, 6), vel.y * 0.6 + rnd(2, 10), vel.z * 0.6 + rnd(-6, 6), rnd(0.25, 0.55), 3.2 * size, 0.6, 6, rnd(1.6, 2.8), 0.4, 0.9, 1.5);
    if (Math.random() < rate * 0.45 * dt) this.smoke.spawn(p.x, p.y, p.z, vel.x * 0.35 + rnd(-4, 4), vel.y * 0.35 + rnd(2, 8), vel.z * 0.35 + rnd(-4, 4), rnd(0.9, 1.8), 2.4 * size, 9 * size, 0.07, 0.065, 0.07, 0.6, 0.7);
  }

  sparks(p, n, count = 8, hot = [8, 4, 1.2], speed = 60) {
    for (let i = 0; i < count; i++) {
      _d.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().addScaledVector(n, 0.9).normalize().multiplyScalar(rnd(0.3, 1) * speed);
      this.glow.spawn(p.x, p.y, p.z, _d.x, _d.y, _d.z, rnd(0.25, 0.7), rnd(0.5, 1.1), 0.1, hot[0], hot[1], hot[2], 1, 1.5, 40);
    }
    this.glow.spawn(p.x, p.y, p.z, 0, 0, 0, 0.1, 2.6, 0.6, hot[0], hot[1], hot[2], 0.8);
  }

  explode(p, vel, scale = 1, ring = true) {
    const g = this.glow, s = scale, sf = s <= 2 ? s : 2 + (s - 2) * 0.5; // the flash core grows slower than the blast, or big kills are just a white disc
    g.spawn(p.x, p.y, p.z, 0, 0, 0, 0.14, 32 * sf, 52 * sf, 4, 3.3, 2.4, 1); // flash core: hot enough to bloom, not a flat white disc
    g.spawn(p.x, p.y, p.z, 0, 0, 0, 0.5, 20 * s, 34 * s, 5, 2.2, 0.6, 0.9);
    for (let i = 0; i < 18; i++) { // fireball lobes
      _d.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(10, 46) * s);
      g.spawn(p.x, p.y, p.z, _d.x + vel.x * 0.4, _d.y + vel.y * 0.4, _d.z + vel.z * 0.4, rnd(0.35, 0.85), rnd(5, 9) * s, rnd(12, 20) * s, 4.5, rnd(1.2, 2.4), 0.35, 0.9, 2.2);
    }
    for (let i = 0; i < 44; i++) { // sparks
      _d.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(40, 170) * s);
      g.spawn(p.x, p.y, p.z, _d.x + vel.x * 0.5, _d.y + vel.y * 0.5, _d.z + vel.z * 0.5, rnd(0.5, 1.4), rnd(0.6, 1.4), 0.1, 8, rnd(3, 5.5), 1.2, 1, 1.1, 50);
    }
    for (let i = 0; i < 10; i++) { // volumetric smoke
      _d.set(rnd(-1, 1), rnd(-0.4, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(6, 22) * s);
      this.smoke.spawn(p.x + _d.x * 0.3, p.y + _d.y * 0.3, p.z + _d.z * 0.3, _d.x + vel.x * 0.25, _d.y + 4, _d.z + vel.z * 0.25, rnd(1.6, 3.2), rnd(8, 12) * s, rnd(24, 38) * s, 0.09, 0.08, 0.085, 0.75, 0.9, -2);
    }
    for (let i = 0; i < 12 && this.debris.length < 160; i++) { // burning shards
      _d.set(rnd(-1, 1), rnd(-0.6, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(25, 95) * s);
      this.debris.push({ p: p.clone(), v: _d.clone().addScaledVector(vel, 0.6), r: new THREE.Euler(rnd(6), rnd(6), rnd(6)), w: new THREE.Vector3(rnd(-9, 9), rnd(-9, 9), rnd(-9, 9)), life: rnd(1.3, 2.6), max: 2.6, s: rnd(0.5, 1.5) * s, acc: 0 });
    }
    if (ring) { // plasma shockwave (skipped for the small first pop of a kill, where it read as a shield bubble)
      const r = this.rings.find((x) => x.t >= 1) || this.rings[0];
      r.t = 0; r.dur = 0.55; r.m.visible = true; r.m.position.copy(p); r.m.scale.setScalar(90 * s); r.tilt = rnd(-0.5, 0.5);
    }
    const L = this.expLights[0], li = Math.min(18000 * s * s, 110000); if (li >= L.intensity) { L.position.copy(p); L.intensity = li; } // the biggest live blast owns the light
  }

  shake(a) { this.trauma = Math.min(1, this.trauma + a); }

  update(dt, camera, hero, time) {
    // bolts
    let n = 0;
    for (const b of this.bolts) {
      if (!b.alive) continue;
      b.life -= dt; if (b.life <= 0) { b.alive = false; continue; }
      b.p.addScaledVector(b.v, dt);
      _q.setFromUnitVectors(_z, _d.copy(b.v).normalize());
      const K = BOLT[b.kind], dist = b.p.distanceTo(camera.position), w = K.w + dist * 0.0009;
      this.boltMesh.setMatrixAt(n, _m.compose(b.p, _q, _s.set(w, w, K.len)));
      this.boltMesh.setColorAt(n, _c.setRGB(K.col[0], K.col[1], K.col[2]));
      n++;
    }
    this.boltMesh.count = n; this.boltMesh.instanceMatrix.needsUpdate = true; this.boltMesh.instanceColor.needsUpdate = true;

    // debris
    let k = 0;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]; d.life -= dt;
      if (d.life <= 0 || d.p.y < 0.5) { this.debris.splice(i, 1); continue; }
      d.v.y -= 28 * dt; d.v.multiplyScalar(Math.exp(-0.5 * dt)); d.p.addScaledVector(d.v, dt);
      d.r.x += d.w.x * dt; d.r.y += d.w.y * dt; d.r.z += d.w.z * dt;
      d.acc += dt;
      if (d.acc > 0.035) { d.acc = 0; const h = d.life / d.max; this.glow.spawn(d.p.x, d.p.y, d.p.z, rnd(-3, 3), rnd(-3, 3), rnd(-3, 3), 0.35, 2.2 * d.s, 0.4, 5 * h, 1.8 * h, 0.3 * h, 0.8, 1); if (Math.random() < 0.3) this.smoke.spawn(d.p.x, d.p.y, d.p.z, 0, 2, 0, 1.1, 2 * d.s, 7 * d.s, 0.08, 0.075, 0.08, 0.4, 0.5); }
    }
    for (const d of this.debris) {
      const h = Math.max(0, d.life / d.max);
      this.debrisMesh.setMatrixAt(k, _m.compose(d.p, _q.setFromEuler(d.r), _s.setScalar(d.s)));
      this.debrisMesh.setColorAt(k, _c.setRGB(0.04 + 6 * h * h, 0.04 + 2 * h * h * h, 0.05 + 0.3 * h * h * h)); k++;
    }
    this.debrisMesh.count = k; this.debrisMesh.instanceMatrix.needsUpdate = true; this.debrisMesh.instanceColor.needsUpdate = true;

    for (const r of this.rings) {
      if (r.t >= 1) continue;
      r.t += dt / r.dur; if (r.t >= 1) { r.m.visible = false; continue; }
      r.m.material.uniforms.uT.value = r.t; r.m.quaternion.copy(camera.quaternion); r.m.rotateX(r.tilt); r.m.rotateY(r.tilt * 0.7);
    }
    this.muzzleLight.intensity *= Math.exp(-dt * 30);
    for (const L of this.expLights) L.intensity *= Math.exp(-dt * 7);
    this.glow.update(dt); this.smoke.update(dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.flash = Math.max(0, this.flash - dt * 2.4);

    const u = this.lineMat.uniforms;
    u.uTime.value = time; u.uAmt.value = hero.boostMix; u.uOrigin.value.copy(hero.pos); u.uFwd.value.copy(hero.fwd); u.uRight.value.copy(hero.right);
    u.uUp.value.crossVectors(hero.right, hero.fwd);
    this.lines.visible = hero.boostMix > 0.02;
    void _p; void _e;
  }
}

// Hero interceptor: lofted hull, flight model, afterburner plumes and the 3D glass cockpit.
import * as THREE from 'three';
import { clamp, damp, NOISE_GLSL } from './config.js';
import { loft, ring, airfoil, resample, sampleTable, merge, tf, nozzle, missileGeometry } from './geo.js';
import { pbr, rep } from './textures.js';

// z, halfWidth, heightTop, heightBottom, yCenter, superellipse exponent
const FUS = [
  [-6.4, 0.02, 0.02, 0.02, -0.08, 2.0], [-6.0, 0.15, 0.1, 0.09, -0.08, 2.0], [-5.2, 0.33, 0.22, 0.17, -0.06, 2.1],
  [-4.2, 0.54, 0.36, 0.27, -0.03, 2.2], [-3.0, 0.76, 0.5, 0.38, 0, 2.3], [-1.6, 0.93, 0.62, 0.46, 0, 2.5],
  [0, 1.04, 0.66, 0.5, 0, 2.6], [1.6, 1.08, 0.62, 0.5, 0, 2.6], [3.0, 1.02, 0.52, 0.46, 0, 2.6],
  [4.2, 0.9, 0.42, 0.4, 0, 2.5], [4.8, 0.76, 0.34, 0.33, 0, 2.4],
];
const fusTop = (z) => { const s = sampleTable(FUS, z); return s[4] + s[2]; };

const PLUME_FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
uniform float uTime, uBoost, uPower, uSoft; uniform vec3 uColA, uColB;
${NOISE_GLSL}
void main(){
  float v = vUv.y;
  float f = 0.2 + 0.8 * pow(abs(dot(normalize(vN), normalize(vV))), mix(1.8, 0.9, uSoft));
  v = clamp(v, 0.0, 1.0);
  float n = vnoise(vec2(vUv.x * 12.0, v * 7.0 - uTime * 16.0));
  float diamonds = 0.62 + 0.38 * sin(v * 30.0 - uTime * 34.0) * (1.0 - v);
  float a = f * pow(1.0 - v, mix(1.2, 2.0, uSoft)) * (0.6 + 0.6 * n) * diamonds * uPower;
  vec3 hot = mix(uColA, uColB, uBoost);
  vec3 core = mix(vec3(1.0, 0.78, 0.4), vec3(0.7, 1.0, 0.8), uBoost);
  vec3 col = mix(hot, core, pow(f, 3.0) * (1.0 - v) * (1.0 - uSoft)) * (1.15 + 0.6 * uBoost);
  gl_FragColor = vec4(col * a, 1.0);
}`;

export function plumeMaterial(colA, colB, soft = 0) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uBoost: { value: 0 }, uPower: { value: 1 }, uSoft: { value: soft }, uColA: { value: new THREE.Color(...colA) }, uColB: { value: new THREE.Color(...colB) } },
    vertexShader: 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = vec2(uv.x, 1.0 - uv.y); vN = normalMatrix * normal; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
    fragmentShader: PLUME_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

export function plumeGeometry(r) {
  const g = new THREE.CylinderGeometry(r, r * 0.12, 1, 20, 10, true);
  g.rotateX(-Math.PI / 2); // wide end at z=-0.5 ... narrow at +0.5
  g.translate(0, 0, 0.5);
  return g;
}

function wing(sign, stations, opts) {
  return loft(stations.map(([x, c, t, z, y]) => airfoil(sign * x, c, t, z, y)), { capStart: true, capEnd: true, ...opts });
}

function buildHero(tex) {
  const hull = [], metal = [], haz = [], glow = [], dark = [];
  const fus = resample(FUS, 34);
  hull.push(loft(fus.map(([z, w, ht, hb, y, e]) => ring(z, w, ht, hb, y, e, 32)), { capEnd: true, uRepeat: 2, vRepeat: 3 }));
  // gunmetal nose cap
  metal.push(loft(resample(FUS.slice(0, 4), 10).map(([z, w, ht, hb, y, e]) => ring(z, w * 1.03 + 0.004, ht * 1.03 + 0.004, hb * 1.03 + 0.004, y, e, 32)).slice(0, 7), { uRepeat: 1, vRepeat: 0.5 }));

  const WING = [[0.85, 4.3, 0.36, -0.9, -0.06], [2.0, 3.25, 0.27, 0.1, -0.1], [3.4, 2.1, 0.17, 1.3, -0.16], [5.0, 1.05, 0.09, 2.75, -0.24]];
  const lerpSt = (x) => { for (let i = 0; i < WING.length - 1; i++) { const a = WING[i], b = WING[i + 1]; if (x <= b[0]) { const t = (x - a[0]) / (b[0] - a[0]); return a.map((v, k) => v + (b[k] - v) * t); } } return WING[WING.length - 1]; };
  for (const s of [-1, 1]) {
    hull.push(wing(s, WING, { uRepeat: 2, vRepeat: 2 }));
    // hazard-striped band near the tip + gunmetal leading-edge root strake
    const band = [3.7, 4.0, 4.3].map((x) => { const q = lerpSt(x); return [q[0], q[1] * 1.02, q[2] * 1.35 + 0.02, q[3] - q[1] * 0.01, q[4]]; });
    haz.push(wing(s, band, { uRepeat: 1.5, vRepeat: 0.4 }));
    metal.push(wing(s, [[0.6, 2.6, 0.2, -3.0, 0.0], [1.5, 1.4, 0.14, -1.6, -0.05], [2.3, 0.5, 0.08, -0.3, -0.09]], { uRepeat: 1, vRepeat: 1 }));
    // canted tail fins
    const fin = wing(1, [[0, 2.1, 0.16, 2.6, 0], [1.0, 1.4, 0.11, 3.4, 0], [1.9, 0.75, 0.06, 4.2, 0]], { uRepeat: 1, vRepeat: 1 });
    hull.push(tf(fin, { r: [0, 0, s > 0 ? 1.15 : Math.PI - 1.15], p: [s * 0.72, 0.3, 0] }));
    // engine nacelle with recessed intake
    const nx = s * 1.2, ny = -0.1;
    const nac = [[-0.75, 0.26, 0.2], [-1.5, 0.36, 0.3], [-1.58, 0.44, 0.37], [-1.3, 0.5, 0.42], [0.2, 0.58, 0.48], [2.4, 0.6, 0.5], [4.3, 0.54, 0.46], [5.1, 0.46, 0.42]];
    metal.push(loft(nac.map(([z, w, h]) => ring(z, w, h, h, ny, 2.6, 24, nx)), { capStart: true, uRepeat: 1, vRepeat: 2 }));
    dark.push(tf(new THREE.CircleGeometry(0.3, 16), { p: [nx, ny, -0.78], r: [0, Math.PI, 0] }));
    metal.push(tf(nozzle(0.5, 1.0, 28), { p: [nx, ny, 5.0] }));
    glow.push(tf(new THREE.CircleGeometry(0.4, 20), { p: [nx, ny, 5.12] }));
    // wingtip weapon pod + barrel
    const px = s * 5.0, py = -0.26;
    const pod = resample([[1.5, 0.02], [1.75, 0.17], [2.6, 0.25], [3.9, 0.25], [4.5, 0.17], [4.75, 0.02]], 14);
    metal.push(loft(pod.map(([z, r]) => ring(z, r, r, r, py, 2, 16, px)), { uRepeat: 1, vRepeat: 1 }));
    metal.push(tf(new THREE.CylinderGeometry(0.065, 0.075, 1.7, 10), { r: [Math.PI / 2, 0, 0], p: [px, py, 0.9] }));
    metal.push(tf(new THREE.CylinderGeometry(0.1, 0.1, 0.3, 10), { r: [Math.PI / 2, 0, 0], p: [px, py, 0.2] }));
  }
  // dorsal radiator housing
  const hump = resample([[1.7, 0.02, 0.02], [2.1, 0.4, 0.14], [3.2, 0.46, 0.17], [4.3, 0.4, 0.13], [4.7, 0.05, 0.02]], 12);
  metal.push(loft(hump.map(([z, w, h]) => ring(z, w, h, 0.05, fusTop(z) - 0.06, 3, 16)), { uRepeat: 1, vRepeat: 1 }));
  const vents = [];
  for (const sx of [-1, 1]) vents.push(tf(new THREE.PlaneGeometry(0.3, 1.7), { r: [-Math.PI / 2 + 0.07, 0, sx * -0.12], p: [sx * 0.2, fusTop(3.2) + 0.118, 3.2] }));
  // canopy
  const can = resample([[-3.75, 0.02, 0.02], [-3.3, 0.27, 0.2], [-2.5, 0.42, 0.37], [-1.6, 0.44, 0.38], [-0.7, 0.34, 0.24], [0.1, 0.04, 0.03]], 18);
  const canopy = loft(can.map(([z, w, h]) => ring(z, w, h, 0.06, fusTop(z) - 0.1, 2.2, 24)), {});
  const frame = loft(can.map(([z, w, h]) => ring(z, w * 1.05 + 0.03, h * 0.35, 0.08, fusTop(z) - 0.12, 2.6, 24)), {});

  const g = new THREE.Group();
  const hullMat = pbr(tex.crimson, { envMapIntensity: 1.25 });
  const metalMat = pbr(tex.gunmetal, { envMapIntensity: 1.0 });
  const mk = (list, mat) => { const m = new THREE.Mesh(merge(list), mat); m.castShadow = true; g.add(m); return m; };
  mk(hull, hullMat); mk(metal, metalMat); mk(haz, pbr(tex.hazard)); mk([frame], metalMat);
  mk(vents, pbr(rep(tex.vent, 0.25, 0.5), { emissive: 0xffffff, emissiveIntensity: 3.2 }));
  mk(dark, new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.12, 0.02) }));
  const glass = new THREE.Mesh(canopy, new THREE.MeshPhysicalMaterial({ color: 0x1c1206, metalness: 1, roughness: 0.06, envMapIntensity: 2.2, clearcoat: 1 }));
  g.add(glass);
  const nozGlow = new THREE.Mesh(merge(glow), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 1.5, 0.4) }));
  g.add(nozGlow);
  // nav lights
  const nav = (x, col) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: col })); m.position.set(x, -0.24, 4.7); g.add(m); };
  nav(5.0, new THREE.Color(0.4, 6, 1)); nav(-5.0, new THREE.Color(14, 3.2, 0.5)); // port light is driven harder: green reads ~3x brighter than red at equal energy
  return { group: g, nozGlow, nozzles: [new THREE.Vector3(-1.2, -0.1, 5.75), new THREE.Vector3(1.2, -0.1, 5.75)], muzzles: [new THREE.Vector3(-5.0, -0.26, 0.0), new THREE.Vector3(5.0, -0.26, 0.0)] };
}

// ---------------------------------------------------------------- cockpit
const EYE = new THREE.Vector3(0, 0.86, -1.9);

class Cockpit {
  constructor(tex) {
    this.group = new THREE.Group();
    const metalMat = pbr(tex.gunmetal, { color: 0x8a9098, envMapIntensity: 0.7 });
    const parts = [];
    // dashboard coaming and side sills
    parts.push(loft(resample([[-1.3, 0.3, 0.14], [-0.8, 0.58, 0.18], [0, 0.66, 0.2], [0.8, 0.58, 0.18], [1.3, 0.3, 0.14]], 14).map(([x, y, d]) => ring(0, d, 0.1, 1.5, y, 3, 14, 0).map((p) => new THREE.Vector3(x, p.y, -3.12 + p.x))), { capStart: true, capEnd: true }));
    for (const s of [-1, 1]) {
      parts.push(loft(resample([[-0.4, 1.02, 0.36], [-1.6, 1.0, 0.33], [-2.6, 1.08, 0.28], [-3.1, 1.2, 0.2]], 8).map(([z, x, y]) => ring(z, 0.2, 0.09, 1.4, y, 3, 12, s * x)), { capStart: true }));
      // canopy bow struts
      const arc = []; for (let i = 0; i <= 14; i++) { const a = (i / 14) * 1.5; arc.push([s * (1.16 - 1.12 * (1 - Math.cos(a)) * 0.92), 0.32 + 1.18 * Math.sin(a), -3.05 + 1.1 * (1 - Math.cos(a))]); }
      parts.push(loft(arc.map(([x, y, z]) => ring(z, 0.035, 0.035, 0.035, y, 2, 8, x)), {}));
    }
    this.group.add(new THREE.Mesh(merge(parts), metalMat));
    // nose seen through the glass
    const nose = resample([[-2.95, 0.98, 0.3, 0.42], [-4.0, 0.62, 0.3, 0.45], [-5.2, 0.34, 0.22, 0.42], [-6.1, 0.14, 0.1, 0.44], [-6.5, 0.02, 0.02, 0.47]], 14);
    const noseMesh = new THREE.Mesh(loft(nose.map(([z, w, h, y]) => ring(z, w, h, 0.3, y, 2.3, 24)), { uRepeat: 2, vRepeat: 1.5 }), pbr(tex.crimson, { envMapIntensity: 1.2 }));
    this.group.add(noseMesh);

    // live instrument cluster
    this.dash = document.createElement('canvas'); this.dash.width = 1024; this.dash.height = 256;
    this.dctx = this.dash.getContext('2d');
    this.dashTex = new THREE.CanvasTexture(this.dash); this.dashTex.colorSpace = THREE.SRGBColorSpace; this.dashTex.anisotropy = 8;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.375), new THREE.MeshBasicMaterial({ map: this.dashTex, color: new THREE.Color(1.5, 1.5, 1.5) }));
    panel.position.set(0, 0.5, -2.88); panel.rotation.x = -0.3;
    this.group.add(panel);
    // holographic combiner glass
    this.holo = document.createElement('canvas'); this.holo.width = 512; this.holo.height = 512;
    this.hctx = this.holo.getContext('2d');
    this.holoTex = new THREE.CanvasTexture(this.holo); this.holoTex.colorSpace = THREE.SRGBColorSpace;
    const hm = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.38), new THREE.MeshBasicMaterial({ map: this.holoTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: new THREE.Color(1.7, 1.7, 1.7) }));
    hm.position.set(0, 0.97, -2.72);
    this.group.add(hm);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.008, 6, 4), metalMat); rim.rotation.z = Math.PI / 4; rim.position.copy(hm.position); rim.scale.set(0.81, 0.81, 1);
    this.group.add(rim);
    this.group.visible = false;
    this.acc = 0;
  }

  draw(dt, s) {
    this.acc += dt; if (this.acc < 0.05) return; this.acc = 0;
    const c = this.dctx, W = 1024, H = 256, F = '"Bahnschrift","DIN Alternate","Segoe UI",sans-serif';
    c.fillStyle = '#04090c'; c.fillRect(0, 0, W, H);
    const frame = (x, w) => { c.fillStyle = '#071318'; c.fillRect(x, 10, w, H - 20); c.strokeStyle = 'rgba(110,230,255,0.55)'; c.lineWidth = 2; c.strokeRect(x, 10, w, H - 20); };
    frame(14, 310); frame(340, 344); frame(700, 310);
    // left: radar scope
    c.save(); c.translate(169, 140);
    c.strokeStyle = 'rgba(110,230,255,0.5)'; c.lineWidth = 1.5;
    for (const r of [30, 60, 90]) { c.beginPath(); c.arc(0, 0, r, 0, 7); c.stroke(); }
    c.beginPath(); c.moveTo(-90, 0); c.lineTo(90, 0); c.moveTo(0, -90); c.lineTo(0, 90); c.stroke();
    const sw = s.time * 2.2; c.strokeStyle = 'rgba(140,240,60,0.9)'; c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(sw) * 90, Math.sin(sw) * 90); c.stroke();
    const fx = -Math.sin(s.hero.yaw), fz = -Math.cos(s.hero.yaw);
    for (const e of s.enemies) {
      const dx = e.pos.x - s.hero.pos.x, dz = e.pos.z - s.hero.pos.z;
      let rx = (dx * -fz + dz * fx) / 1100 * 90, ry = -(dx * fx + dz * fz) / 1100 * 90; const l = Math.hypot(rx, ry);
      if (l > 88) { rx *= 88 / l; ry *= 88 / l; }
      c.fillStyle = e === s.lock ? '#b8ff5a' : '#ff5a3c'; c.beginPath(); c.arc(rx, ry, 6, 0, 7); c.fill();
    }
    c.fillStyle = '#eafcff'; c.beginPath(); c.moveTo(0, -9); c.lineTo(6, 7); c.lineTo(-6, 7); c.fill();
    c.restore();
    // centre: speed + heat bars
    c.fillStyle = '#7fe6ff'; c.font = `600 22px ${F}`; c.textAlign = 'left'; c.fillText('VELOCITY', 360, 72); // (the coaming hides the top ~40 px of this panel: nothing is drawn up there)
    c.fillStyle = '#eafcff'; c.font = `700 70px ${F}`; c.fillText(String(Math.round(s.hero.speed * 3.6)).padStart(4, '0'), 356, 140);
    c.fillStyle = '#7fe6ff'; c.font = `600 22px ${F}`; c.fillText('HEAT', 360, 178);
    c.textAlign = 'right'; c.fillStyle = '#9dff4f'; c.fillText('MK ' + ['I', 'II', 'III', 'IV'][s.hero.tier - 1] + '   MSL ' + s.hero.missiles, 668, 72); c.textAlign = 'left';
    for (let i = 0; i < 8; i++) {
      const on = s.hero.heat > i + 0.5;
      c.fillStyle = on ? (s.hero.overheated ? '#ff4a2a' : i > 5 ? '#ffb02e' : '#8cf03c') : 'rgba(110,230,255,0.16)';
      c.fillRect(360 + i * 38, 188, 30, 40);
    }
    // right: hull / shield / boost
    const bar = (y, label, v, col) => { c.fillStyle = '#7fe6ff'; c.font = `600 22px ${F}`; c.fillText(label, 720, y); c.fillStyle = 'rgba(110,230,255,0.16)'; c.fillRect(720, y + 10, 270, 20); c.fillStyle = col; c.fillRect(720, y + 10, 270 * clamp(v, 0, 1), 20); };
    bar(72, 'SHIELD', s.hero.shield / 100, '#58d8ff'); bar(128, 'HULL', s.hero.hull / 100, '#8cf03c'); bar(184, 'BOOST', s.hero.energy, s.hero.boostMix > 0.3 ? '#8cf03c' : '#ffb02e');
    this.dashTex.needsUpdate = true;

    // holo combiner: pitch ladder + heading tape + target cue
    const h = this.hctx; h.clearRect(0, 0, 512, 512);
    h.strokeStyle = 'rgba(140,255,120,0.9)'; h.fillStyle = 'rgba(140,255,120,0.95)'; h.lineWidth = 3; h.font = `600 22px ${F}`; h.textAlign = 'center';
    h.save(); h.translate(256, 256); h.rotate(s.hero.roll + s.hero.barrel);
    const pd = (s.hero.pitch * 180) / Math.PI;
    for (let d = -40; d <= 40; d += 10) {
      const y = (pd - d) * 9; if (Math.abs(y) > 170) continue;
      const w = d === 0 ? 150 : 70;
      h.beginPath(); h.moveTo(-w, y); h.lineTo(-34, y); h.moveTo(34, y); h.lineTo(w, y); h.stroke();
      if (d !== 0) h.fillText(String(d), -w - 24, y + 7);
    }
    h.restore();
    h.beginPath(); h.arc(256, 256, 20, 0, 7); h.moveTo(226, 256); h.lineTo(204, 256); h.moveTo(286, 256); h.lineTo(308, 256); h.moveTo(256, 226); h.lineTo(256, 208); h.stroke();
    const hd = ((-(s.hero.yaw * 180) / Math.PI) % 360 + 360) % 360;
    h.fillText(String(Math.round(hd)).padStart(3, '0') + '°', 256, 40);
    h.textAlign = 'left'; h.fillText('SPD ' + Math.round(s.hero.speed * 3.6), 20, 470); h.textAlign = 'right'; h.fillText('ALT ' + Math.round(s.hero.pos.y * 3), 492, 470);
    if (s.lock) { h.textAlign = 'center'; h.fillStyle = '#ffd24a'; h.fillText('LOCK ' + Math.round(s.lock.pos.distanceTo(s.hero.pos)) + 'm', 256, 490); }
    h.strokeRect(6, 6, 500, 500);
    this.holoTex.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- hero
const _e = new THREE.Euler(), _n = new THREE.Vector3(), _v = new THREE.Vector3(), _q = new THREE.Quaternion();
const ROLL_T = 0.55;
export const TIER_AT = [0, 8, 22, 45]; // scrap banked to reach MK I..IV
export const MAX_MISSILES = 4;

const SHIELD_FRAG = /* glsl */ `
varying vec3 vN; varying vec3 vV; varying vec3 vP; uniform float uHit, uTime; uniform vec3 uDir;
void main(){
  float fr = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
  vec3 p = normalize(vP);
  float side = max(dot(p, normalize(uDir)), 0.0);
  float ripple = 0.5 + 0.5 * sin(side * 26.0 - uTime * 34.0);
  vec2 h = vec2(atan(p.z, p.x) * 5.0, p.y * 9.0); h.x += floor(h.y) * 0.5;
  vec2 f = abs(fract(h) - 0.5); float cell = smoothstep(0.38, 0.5, max(f.x, f.y));
  float a = uHit * (fr * 0.8 + side * side * (0.25 + 0.5 * ripple) + cell * 0.25 * (fr + side));
  gl_FragColor = vec4(vec3(0.25, 0.85, 1.0) * a * 2.4, 1.0);
}`;

export class Hero {
  constructor(scene, tex) {
    const b = buildHero(tex);
    this.group = new THREE.Group();
    this.exterior = b.group; this.nozGlow = b.nozGlow; this.nozzles = b.nozzles; this.muzzles = b.muzzles;
    this.noseMuzzle = new THREE.Vector3(0, -0.12, -6.6);
    this.group.add(this.exterior);
    this.cockpit = new Cockpit(tex);
    this.group.add(this.cockpit.group);
    this.eye = EYE;
    // afterburner plumes: tight core + soft outer sheath per engine, plus a halo that reads from dead astern
    this.plumes = [];
    this.coreMat = plumeMaterial([1.0, 0.36, 0.05], [0.15, 1.0, 0.3], 0);
    this.sheathMat = plumeMaterial([1.0, 0.22, 0.03], [0.08, 0.9, 0.45], 1);
    this.haloMat = new THREE.SpriteMaterial({ map: tex.puff, color: new THREE.Color(2.4, 0.9, 0.2), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
    this.halos = [];
    for (const n of b.nozzles) {
      const core = new THREE.Mesh(plumeGeometry(0.36), this.coreMat), sheath = new THREE.Mesh(plumeGeometry(0.62), this.sheathMat);
      core.position.copy(n); sheath.position.copy(n); sheath.position.z -= 0.1;
      const halo = new THREE.Sprite(this.haloMat); halo.position.copy(n); halo.position.z -= 0.25;
      this.exterior.add(core, sheath, halo); this.plumes.push(core, sheath); this.halos.push(halo);
    }
    // four lock-on missiles ride the wing rails and vanish as they are fired
    this.rack = [];
    const mg = missileGeometry(), mm = pbr(tex.gunmetal, { color: 0xe8eef2, envMapIntensity: 1 });
    this.rackPos = [[-2.3, -0.42, 0.9], [2.3, -0.42, 0.9], [-3.3, -0.46, 1.7], [3.3, -0.46, 1.7]];
    for (const [x, y, z] of this.rackPos) { const m = new THREE.Mesh(mg, mm); m.position.set(x, y, z); m.scale.setScalar(0.62); m.castShadow = true; this.exterior.add(m); this.rack.push(m); }
    // shield bubble: only flares where and when the shield soaks a hit
    this.shieldMat = new THREE.ShaderMaterial({
      uniforms: { uHit: { value: 0 }, uTime: { value: 0 }, uDir: { value: new THREE.Vector3(0, 0, 1) } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vP = position; vN = normalMatrix * normal; vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = -mv.xyz; gl_Position = projectionMatrix * mv; }',
      fragmentShader: SHIELD_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.bubble = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), this.shieldMat);
    this.bubble.scale.set(6.6, 2.5, 7.6); this.bubble.position.z = -0.4; this.bubble.visible = false; this.bubble.renderOrder = 7;
    this.group.add(this.bubble);

    scene.add(this.group);
    this.pos = this.group.position;
    this.fwd = new THREE.Vector3(0, 0, -1); this.right = new THREE.Vector3(1, 0, 0); this.vel = new THREE.Vector3();
    this.hitDir = new THREE.Vector3(0, 0, 1); this.bumpNormal = new THREE.Vector3(); this.events = [];
    this.reset();
  }

  reset(x = 0, z = 0) {
    this.pos.set(x, 46, z);
    this.yaw = 0; this.pitch = 0; this.roll = 0; this.rollVel = 0; this.barrel = 0; this.rollT = 0; this.rollDir = 1; this.side = 1; this.dodgeCd = 0;
    this.speed = 150; this.energy = 1; this.boostMix = 0; this.brakeMix = 0; this.boostLock = false; this.regenK = 1;
    this.heat = 0; this.overheated = false; this.fireCd = 0; this.sinceFire = 9; this.gun = 0;
    this.hull = 100; this.shield = 100; this.sinceHit = 9; this.bumpCd = 0; this.alive = true; this.flash = 0; this.shieldHit = 0;
    this.tier = 1; this.scrap = 0; this.missiles = MAX_MISSILES; this.missileT = 0; this.missileCd = 0;
    this.events.length = 0;
    this.group.visible = true;
  }

  // ctl: { mx, my, boost, brake, dodge } — dodge is -1 (left), +1 (right) or 2 (follow the steer direction).
  // Events raised this frame ('roll', 'bump', 'rearm') are left in this.events.
  update(dt, ctl, world, time) {
    const ev = this.events; ev.length = 0;
    const alive = this.alive;
    const mx = alive ? ctl.mx : 0, my = alive ? ctl.my : 0;

    // afterburner and airbrake are mutually exclusive
    if (this.energy <= 0) this.boostLock = true; else if (this.energy > 0.25) this.boostLock = false;
    const boosting = alive && ctl.boost && !ctl.brake && !this.boostLock;
    const braking = alive && ctl.brake && !ctl.boost;
    this.energy = clamp(this.energy + (boosting ? -0.2 : 0.12 * this.regenK) * dt, 0, 1);
    this.boostMix = damp(this.boostMix, boosting ? 1 : 0, 4.5, dt);
    this.brakeMix = damp(this.brakeMix, braking ? 1 : 0, 5, dt);
    this.speed = damp(this.speed, alive ? 150 + 175 * this.boostMix - 64 * this.brakeMix : 0, 2.6, dt);

    // slower is tighter: the airbrake trades speed for turn authority, the afterburner the reverse
    const turnK = 1 + 0.5 * this.brakeMix - 0.2 * this.boostMix;
    this.yaw -= mx * 1.55 * turnK * dt;
    this.pitch -= my * 1.25 * turnK * dt;
    if (Math.abs(my) < 0.03) this.pitch = damp(this.pitch, 0, 0.7, dt); // gentle horizon levelling
    this.pitch = clamp(this.pitch, -1.1, 1.1);
    if (this.pos.y < 11) this.pitch = Math.max(this.pitch, (11 - this.pos.y) * 0.09);
    if (this.pos.y > 560) this.pitch = Math.min(this.pitch, (560 - this.pos.y) * 0.004);
    // spring-damped bank into the turn
    const acc = (-mx * 0.95 - this.roll) * 40 - this.rollVel * 9.5;
    this.rollVel += acc * dt; this.roll += this.rollVel * dt;

    // dodge: a committed barrel roll that side-steps ~30 units and slips incoming fire
    this.dodgeCd -= dt;
    if (alive && ctl.dodge && this.dodgeCd <= 0) {
      const d = ctl.dodge === 2 ? (mx > 0.05 ? 1 : mx < -0.05 ? -1 : -this.side) : ctl.dodge;
      this.side = d; this.rollDir = -d; // positive roll banks left
      this.rollT = ROLL_T; this.dodgeCd = ROLL_T + 0.35; ev.push('roll');
    }
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch);
    this.fwd.set(-sy * cp, Math.sin(this.pitch), -cy * cp);
    this.right.set(cy, 0, -sy);
    if (this.rollT > 0) {
      this.rollT -= dt; const k = clamp(1 - this.rollT / ROLL_T, 0, 1), s = k * k * (3 - 2 * k);
      this.barrel = this.rollDir * Math.PI * 2 * s;
      this.pos.addScaledVector(this.right, -this.rollDir * 86 * Math.sin(k * Math.PI) * dt);
      if (this.rollT <= 0) this.barrel = 0;
    }
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);
    if (this.pos.y < 5) this.pos.y = 5;

    // collision deflection: push out, then slide the heading along the surface
    this.bumpCd -= dt;
    const depth = alive ? world.collide(this.pos, 2.3, _n) : 0;
    if (depth > 0) this.deflect(_n, depth, 6, 14);

    // weapon heat
    this.sinceFire += dt; this.fireCd -= dt; this.missileCd -= dt;
    if (this.overheated) { this.heat -= 2.7 * dt; if (this.heat <= 2) this.overheated = false; }
    else if (this.sinceFire > 0.22) this.heat -= 2.0 * dt;
    this.heat = Math.max(0, this.heat);
    // missiles re-arm one at a time
    if (alive && this.missiles < MAX_MISSILES) { this.missileT += dt; if (this.missileT > 7) { this.missiles++; this.missileT = 0; ev.push('rearm'); } }
    for (let i = 0; i < this.rack.length; i++) this.rack[i].visible = i < this.missiles;
    // shields recharge after a quiet spell; the hull only comes back through salvage
    this.sinceHit += dt; this.flash = Math.max(0, this.flash - dt * 2.2); this.shieldHit = Math.max(0, this.shieldHit - dt * 2.8);
    if (alive && this.sinceHit > 2.5) this.shield = Math.min(100, this.shield + 14 * dt);
    this.bubble.visible = this.shieldHit > 0.01 && this.exterior.visible;
    this.shieldMat.uniforms.uHit.value = this.shieldHit; this.shieldMat.uniforms.uTime.value = time;

    this.group.quaternion.setFromEuler(_e.set(this.pitch, this.yaw, this.roll + this.barrel, 'YXZ'));
    // plumes
    const bm = this.boostMix, br = this.brakeMix;
    const power = alive ? 0.75 + 0.5 * bm - 0.45 * br : 0, len = 3.6 + 6.5 * bm - 1.9 * br + Math.sin(time * 47) * 0.15;
    for (let i = 0; i < this.plumes.length; i++) this.plumes[i].scale.set(1 + 0.25 * bm, 1 + 0.25 * bm, len * (i % 2 ? 0.8 : 1));
    for (const m of [this.coreMat, this.sheathMat]) { m.uniforms.uTime.value = time; m.uniforms.uBoost.value = bm; m.uniforms.uPower.value = power * (m === this.sheathMat ? 0.3 : 1); }
    this.nozGlow.material.color.setRGB((3.4 - 2.6 * bm) * (1 - 0.5 * br), (1.5 + 2.3 * bm) * (1 - 0.5 * br), 0.4 + 1.2 * bm);
    const hs = alive ? (1.3 + 0.9 * bm - 0.45 * br) * (0.94 + 0.06 * Math.sin(time * 61)) : 0.001;
    for (const h of this.halos) h.scale.setScalar(hs);
    this.haloMat.color.setRGB(1.5 - 1.2 * bm, 0.55 + 1.0 * bm, 0.12 + 0.45 * bm);
  }

  // push out of a surface and slide the heading along it; base/impact tune the hull damage
  deflect(n, depth, base, impact) {
    this.pos.addScaledVector(n, depth + 0.05);
    const d = this.fwd.dot(n);
    if (d >= 0) return;
    _v.copy(this.fwd).addScaledVector(n, -d * 1.35).normalize();
    this.yaw = Math.atan2(-_v.x, -_v.z); this.pitch = clamp(Math.asin(clamp(_v.y, -1, 1)), -1.1, 1.1);
    this.speed *= 1 - Math.min(0.25, -d * 0.4);
    if (this.bumpCd <= 0) { this.bumpCd = 0.35; this.bumpNormal.copy(n); this.events.push('bump'); this.damage(base + -d * impact, n); }
  }

  // true when the guns may cycle this frame; handles heat and the overheat lock-out
  tryFire(want) {
    if (!this.alive || !want || this.overheated || this.fireCd > 0) return false;
    this.fireCd = 0.085; this.sinceFire = 0; this.heat += this.tier >= 3 ? 0.16 : 0.21; this.gun ^= 1;
    if (this.heat >= 8) { this.heat = 8; this.overheated = true; this.justOverheated = true; }
    return true;
  }

  // `from` is the world direction from the ship toward whatever hit it. Returns what soaked the blow.
  damage(d, from) {
    if (this.god) return 'shield'; // test hook
    this.sinceHit = 0; this.flash = 1;
    const s = Math.min(this.shield, d); this.shield -= s; this.hull -= d - s;
    if (from) this.hitDir.copy(from);
    if (s > 0) {
      this.shieldHit = 1;
      if (from) this.shieldMat.uniforms.uDir.value.copy(from).applyQuaternion(_q.copy(this.group.quaternion).invert()).divide(this.bubble.scale).normalize();
    }
    if (this.hull <= 0) { this.hull = 0; this.alive = false; }
    return s >= d ? 'shield' : 'hull';
  }

  setCockpit(on) { this.cockpit.group.visible = on; this.exterior.visible = !on; }
  muzzleWorld(i, out) { return this.group.localToWorld(out.copy(i === 2 ? this.noseMuzzle : this.muzzles[i])); }
  rackWorld(i, out) { const r = this.rackPos[i % 4]; return this.group.localToWorld(out.set(r[0], r[1] - 0.2, r[2])); }
  nozzleWorld(out) { return this.group.localToWorld(out.set(0, -0.1, 6.2)); }
}

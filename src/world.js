// Seamlessly streaming foundry megastructure: deterministic per-cell layout rendered through
// a handful of InstancedMeshes, plus analytic collision shapes for deflection.
import * as THREE from 'three';
import { CELL, AVE_X, AVE_Z, mod, HAZE_GLSL, NOISE_GLSL, SUN_DIR, glVec3 } from './config.js';
import { pbr, rep, worldUV, signRect, SIGN_TALL, SIGN_WIDE } from './textures.js';
import { merge, strut, tf } from './geo.js';

const RADIUS = 30; // cells streamed in every direction
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// Cell offsets sorted nearest-first. Writing instances in this order means the GPU draws near buildings
// first (far ones fail the depth test before they are shaded), and lets the shadow pass draw only a prefix.
const ORDER = [];
for (let dz = -RADIUS; dz <= RADIUS; dz++) for (let dx = -RADIUS; dx <= RADIUS; dx++) ORDER.push([dx, dz, dx * dx + dz * dz]);
ORDER.sort((a, b) => a[2] - b[2]);
const SHADOW_CELLS = 15; // towers throw long shadows under the low sun, so casters reach well past the shadow frustum
const NEAR_N = ORDER.findIndex((o) => o[2] > SHADOW_CELLS * SHADOW_CELLS);

function rngFor(cx, cz) {
  let a = (Math.imul(cx, 374761393) ^ Math.imul(cz, 668265263) ^ 0x5bd1e995) | 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const TINT_A = [0xd2cbbd, 0x9fa9ae, 0xb89474, 0x86999a, 0xb86a5c, 0xc9c4b8].map((c) => new THREE.Color(c));
const TINT_B = [0xb9bcbd, 0x8f9aa0, 0xa9785a, 0x7c8d8a, 0xc0a878, 0x9c4f44].map((c) => new THREE.Color(c));
const WHITE = new THREE.Color(1, 1, 1);

function craneGeometry() {
  const parts = [];
  const H = 56, X = 31, t = 0.75;
  for (const sx of [-1, 1]) { // lattice legs
    const cx = sx * X, o = 2.6;
    for (const [dx, dz] of [[-o, -o], [o, -o], [o, o], [-o, o]]) parts.push(strut(V(cx + dx, 0, dz), V(cx + dx, H, dz), t * 1.3));
    for (let k = 0; k < 7; k++) {
      const y0 = k * 8, y1 = y0 + 8, f = k % 2 ? 1 : -1;
      parts.push(strut(V(cx - o * f, y0, -o), V(cx + o * f, y1, -o), t * 0.7), strut(V(cx + o * f, y0, o), V(cx - o * f, y1, o), t * 0.7));
      parts.push(strut(V(cx - o, y0, -o * f), V(cx - o, y1, o * f), t * 0.7), strut(V(cx + o, y0, o * f), V(cx + o, y1, -o * f), t * 0.7));
    }
    parts.push(tf(new THREE.CylinderGeometry(4.4, 5.2, 2.2, 8), { p: [cx, 1.1, 0] }));
  }
  const y0 = H, y1 = H + 7, z = 3; // truss beam
  for (const [y, zz] of [[y0, -z], [y0, z], [y1, -z], [y1, z]]) parts.push(strut(V(-X - 5, y, zz), V(X + 5, y, zz), t * 1.2));
  for (let k = 0; k < 9; k++) {
    const xa = -X - 5 + (k * (2 * X + 10)) / 9, xb = xa + (2 * X + 10) / 9, f = k % 2;
    for (const zz of [-z, z]) parts.push(strut(V(xa, f ? y0 : y1, zz), V(xb, f ? y1 : y0, zz), t * 0.7), strut(V(xa, y0, zz), V(xa, y1, zz), t * 0.7));
    parts.push(strut(V(xa, y1, f ? -z : z), V(xb, y1, f ? z : -z), t * 0.6), strut(V(xa, y0, -z), V(xa, y0, z), t * 0.6));
  }
  // trolley + hoist tucked up under the beam (keeps the gap flyable)
  parts.push(tf(new THREE.CylinderGeometry(3.2, 2.4, 3.4, 6), { p: [12, y0 - 1.8, 0] }));
  parts.push(strut(V(12, y0 - 9, 0), V(12, y0 - 2, 0), 0.35));
  parts.push(tf(new THREE.CylinderGeometry(1.3, 0.6, 2.4, 6), { p: [12, y0 - 10, 0] }));
  return merge(parts);
}

function coolingTowerGeometry() {
  const pts = [];
  for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector2(0.62 + 0.38 * Math.pow((t - 0.68) / 0.68, 2), t)); }
  pts.push(new THREE.Vector2(0.655, 1.0), new THREE.Vector2(0.63, 0.9));
  return new THREE.LatheGeometry(pts, 32);
}

export class World {
  constructor(scene, tex) {
    this.scene = scene;
    this.cells = new Map();
    this.center = { cx: 1e9, cz: 1e9 };
    this.time = 0;
    const sc = 1 / 32;

    const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
    let cap = new THREE.CylinderGeometry(0.5 * Math.SQRT2 * 0.84, 0.5 * Math.SQRT2, 1, 4, 1); cap.rotateY(Math.PI / 4); cap.translate(0, 0.5, 0);
    cap = cap.toNonIndexed(); cap.computeVertexNormals();
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 24, 1); cyl.translate(0, 0.5, 0);
    const hemi = new THREE.SphereGeometry(1, 24, 9, 0, Math.PI * 2, 0, Math.PI / 2);
    const stackG = new THREE.CylinderGeometry(0.68, 1, 1, 18, 1); stackG.translate(0, 0.5, 0);
    const pad = new THREE.CircleGeometry(1, 36); pad.rotateX(-Math.PI / 2);
    const spire = new THREE.CylinderGeometry(0.12, 1, 1, 6, 1); spire.translate(0, 0.5, 0);
    const disc = new THREE.CircleGeometry(1, 24); disc.rotateX(-Math.PI / 2);
    const strip = new THREE.PlaneGeometry(1, 1); strip.rotateX(-Math.PI / 2);

    const mk = (geo, mat, capn, cast = true, receive = true) => {
      const m = new THREE.InstancedMesh(geo, mat, capn);
      m.count = 0; m.frustumCulled = false; m.castShadow = cast; m.receiveShadow = receive;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, WHITE); m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.userData.near = 0;
      if (cast) { // the shadow map only needs the casters around the player, not the whole streamed city
        m.onBeforeShadow = () => { m.userData.full = m.count; m.count = Math.min(m.count, m.userData.near); };
        m.onAfterShadow = () => { m.count = m.userData.full; };
      }
      scene.add(m);
      return m;
    };
    const glowMat = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });
    this.beaconMat = glowMat(7, 0.5, 0.3);
    this.m = {
      wallA: mk(box, worldUV(pbr(tex.wallA, { emissive: 0xffffff, emissiveIntensity: 1.9, envMapIntensity: 0.9 }), sc), 4200),
      wallB: mk(box, worldUV(pbr(tex.wallB, { emissive: 0xffffff, emissiveIntensity: 3.2 }), sc), 5200),
      cap: mk(cap, worldUV(pbr(tex.roof), sc), 6500),
      cyl: mk(cyl, pbr(rep(tex.gunmetal, 4, 1), { color: 0xc8ccd0 }), 2600),
      hazCyl: mk(cyl, pbr(rep(tex.hazard, 8, 0.5)), 500),
      hemi: mk(hemi, pbr(rep(tex.gunmetal, 3, 1), { color: 0xd4d8dc }), 2200),
      dome: mk(hemi, pbr(rep(tex.checker, 2, 0.5)), 420),
      tower: mk(coolingTowerGeometry(), pbr(rep(tex.tower, 6, 1), { side: THREE.DoubleSide }), 520),
      stack: mk(stackG, pbr(rep(tex.stack, 2, 1)), 380),
      pad: mk(pad, pbr(tex.helipad, { emissive: 0xffffff, emissiveIntensity: 3 }), 380, false),
      spire: mk(spire, pbr(tex.gunmetal), 1400),
      beacon: mk(new THREE.IcosahedronGeometry(1, 1), this.beaconMat, 2400, false, false),
      furnace: mk(disc, glowMat(5.5, 1.5, 0.25), 520, false, false),
      crane: mk(craneGeometry(), pbr(tex.craneYellow), 260),
      curb: mk(box, worldUV(pbr(tex.gunmetal), 1 / 16), 400),
    };

    // molten slag canals + their glow spilling onto the deck
    // Both strips lie almost on the deck, so from altitude the depth buffer could not separate them and they flickered.
    // They are lifted a little further apart and biased toward the camera; the deck is biased away.
    this.lavaMat = new THREE.ShaderMaterial({
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
      uniforms: { uTime: { value: 0 } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `varying vec3 vW; uniform float uTime; ${HAZE_GLSL} ${NOISE_GLSL}
        void main(){
          vec2 p = vW.xz * 0.11;
          vec2 q = p + 0.9 * vec2(fbm2(p * 0.7 + uTime * 0.06), fbm2(p * 0.7 - uTime * 0.05 + 7.0));
          float n = fbm2(q + vec2(0.0, uTime * 0.12));
          float hot = smoothstep(0.36, 0.7, n);
          vec3 col = mix(vec3(0.06, 0.012, 0.004), vec3(7.5, 1.9, 0.22), hot * hot) + vec3(9.0, 5.0, 1.6) * smoothstep(0.7, 0.86, n);
          vec3 d = vW - cameraPosition;
          gl_FragColor = vec4(mix(col, hazeColor(d) , hazeAmount(length(d)) * 0.8), 1.0);
        }`,
    });
    this.glowMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -16,
      vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec2 vUv; varying vec3 vW; ${HAZE_GLSL}
        void main(){ float a = exp(-abs(vUv.x - 0.5) * 9.0); float f = 1.0 - hazeAmount(length(vW - cameraPosition)); gl_FragColor = vec4(vec3(1.0, 0.33, 0.06) * a * 0.55 * f, 1.0); }`,
    });
    this.m.lava = mk(strip, this.lavaMat, 60, false, false);
    this.m.glow = mk(strip, this.glowMat, 60, false, false);

    // deck plane
    const deckSet = rep(tex.deck, 160, 160);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(6400, 6400), pbr(deckSet, { envMapIntensity: 0.6, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 }));
    this.ground.rotation.x = -Math.PI / 2; this.ground.receiveShadow = true; this.ground.renderOrder = 2; // after the buildings that hide most of it
    scene.add(this.ground);

    // furnace smoke: stateless GPU puffs rising from every cooling tower / stack near the player
    const MAXP = 1600;
    const qg = new THREE.InstancedBufferGeometry();
    qg.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    qg.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    qg.setIndex([0, 1, 2, 0, 2, 3]);
    this.smokeOrigin = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.smokeSeed = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 2), 2).setUsage(THREE.DynamicDrawUsage);
    qg.setAttribute('aOrigin', this.smokeOrigin); qg.setAttribute('aSeed', this.smokeSeed);
    qg.instanceCount = 0;
    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uSunView: { value: new THREE.Vector3() } },
      vertexShader: /* glsl */ `attribute vec4 aOrigin; attribute vec2 aSeed; uniform float uTime;
        varying vec2 vUv; varying float vT; varying float vSeed; varying vec3 vW;
        void main(){
          float t = fract(uTime * 0.045 * (0.75 + aSeed.x * 0.5) + aSeed.y);
          float H = 100.0 + aOrigin.w * 8.0; // short enough that neighbouring puffs overlap into one column instead of reading as loose cotton balls
          vec3 p = aOrigin.xyz + vec3(0.42 * H * t * t + sin(t * 9.0 + aSeed.x * 40.0) * 5.0 * t, H * t, 0.14 * H * t * t + cos(t * 7.0 + aSeed.x * 23.0) * 5.0 * t);
          float size = aOrigin.w * (1.0 + 4.0 * t);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float a = aSeed.x * 6.283 + t * 1.5; float c = cos(a), s = sin(a);
          mv.xy += vec2(c * position.x - s * position.y, s * position.x + c * position.y) * size;
          vUv = uv; vT = t; vSeed = aSeed.x; vW = p;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying float vT; varying float vSeed; varying vec3 vW; uniform vec3 uSunView;
        ${HAZE_GLSL} ${NOISE_GLSL}
        void main(){
          vec2 c = (vUv - 0.5) * 2.0; float r = length(c);
          float n = fbm2(vUv * 3.2 + vSeed * 31.0);
          float a = 1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * 0.9);
          a *= smoothstep(0.0, 0.07, vT) * pow(clamp(1.0 - vT, 0.0, 1.0), 1.7) * 0.62;
          if (a < 0.004) discard;
          vec3 nrm = normalize(vec3(c, sqrt(max(0.0, 1.0 - r * r)) + 0.25));
          float lit = max(dot(nrm, normalize(uSunView)), 0.0);
          vec3 col = mix(vec3(0.05, 0.07, 0.085), vec3(0.3, 0.27, 0.25), n) + vec3(1.3, 0.78, 0.42) * lit * 0.85;
          col += vec3(2.6, 0.7, 0.12) * pow(clamp(1.0 - vT, 0.0, 1.0), 9.0);
          vec3 d = vW - cameraPosition; float f = hazeAmount(length(d));
          gl_FragColor = vec4(mix(col, hazeColor(d), f), a * (1.0 - f * 0.85));
        }`,
    });
    this.smoke = new THREE.Mesh(qg, this.smokeMat);
    this.smoke.frustumCulled = false; this.smoke.renderOrder = 2;
    scene.add(this.smoke);
    this.sunView = new THREE.Vector3();

    // holographic signage: one instanced quad per sign, atlas rect per instance
    const SIGN_CAP = 1500;
    const sg = new THREE.PlaneGeometry(1, 1);
    this.signUV = new THREE.InstancedBufferAttribute(new Float32Array(SIGN_CAP * 4), 4).setUsage(THREE.DynamicDrawUsage);
    sg.setAttribute('aUV', this.signUV);
    this.signMat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex.signs }, uTime: { value: 0 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: /* glsl */ `attribute vec4 aUV; varying vec2 vL; varying vec4 vR; varying vec3 vW; varying float vSeed;
        void main(){ vL = uv; vR = aUV; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz;
          vSeed = fract(instanceMatrix[3].x * 0.0131 + instanceMatrix[3].z * 0.0077 + instanceMatrix[3].y * 0.031);
          gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `varying vec2 vL; varying vec4 vR; varying vec3 vW; varying float vSeed; uniform sampler2D uMap; uniform float uTime;
        ${HAZE_GLSL}
        void main(){
          vec2 l = vec2(gl_FrontFacing ? vL.x : 1.0 - vL.x, vL.y);
          vec4 t = texture2D(uMap, vR.xy + l * vR.zw);
          float flick = 0.86 + 0.14 * sin(uTime * (4.0 + vSeed * 9.0) + vSeed * 40.0);
          flick *= mix(1.0, step(0.06, fract(uTime * 0.45 + vSeed * 13.0)), step(0.7, vSeed)); // a few boards glitch
          float scan = 0.82 + 0.18 * sin(vW.y * 2.4 - uTime * 3.0);
          float lum = max(t.r, max(t.g, t.b));
          vec3 col = t.rgb * (0.25 + 2.9 * lum * lum) * flick * scan;
          vec3 d = vW - cameraPosition; float f = hazeAmount(length(d));
          gl_FragColor = vec4(mix(col, hazeColor(d), f), t.a * (1.0 - f * 0.92));
        }`,
    });
    this.signs = new THREE.InstancedMesh(sg, this.signMat, SIGN_CAP);
    this.signs.count = 0; this.signs.frustumCulled = false; this.signs.renderOrder = 3;
    this.signs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.signs);
  }

  // ---------------------------------------------------------------- layout
  cell(cx, cz) {
    const key = (cx + 32768) * 65536 + (cz + 32768);
    let c = this.cells.get(key);
    if (!c) { if (this.cells.size > 30000) this.cells.clear(); c = this.gen(cx, cz); this.cells.set(key, c); }
    return c;
  }

  gen(cx, cz) {
    const R = rngFor(cx, cz), x0 = cx * CELL, z0 = cz * CELL;
    const parts = [], shapes = [], smoke = [], signs = [];
    let crane = null;
    // a holo-sign on face f (0:+x 1:-x 2:+z 3:-z) of a w x d footprint centred on (x, z)
    const FACE = [[1, 0, Math.PI / 2], [-1, 0, -Math.PI / 2], [0, 1, 0], [0, -1, Math.PI]];
    const wallSign = (x, z, w, d, yc, sw, sh, idx) => {
      const f = (R() * 4) | 0, [nx, nz, ry] = FACE[f], span = (nx ? d : w) - sw - 4, off = span > 0 ? (R() - 0.5) * span : 0;
      signs.push([x + nx * (w / 2 + 0.7) + (nx ? 0 : off), yc, z + nz * (d / 2 + 0.7) + (nz ? 0 : off), sw, sh, ry, idx]);
    };
    const put = (k, x, y, z, sx, sy, sz, ry = 0, col = WHITE) => parts.push([k, x, y, z, sx, sy, sz, ry, col]);
    const block = (k, x, z, w, d, h, y0, col, capH = 1.8) => {
      put(k, x, y0, z, w, h, d, 0, col); put('cap', x, y0 + h, z, w, capH, d, 0, col);
      shapes.push({ t: 0, x, z, hw: w / 2, hd: d / 2, y0: 0, y1: y0 + h + capH });
    };
    const beacon = (x, y, z, s = 1.3) => put('beacon', x, y, z, s, s, s);
    const ax = mod(cx, AVE_X) === 0, az = mod(cz, AVE_Z) === 0;

    if (ax || az) {
      let ry = -1;
      if (ax && !az) { if (cx === 0 ? mod(cz, 5) === 2 : R() < 0.16) ry = 0; } else if (az && !ax && R() < 0.14) ry = Math.PI / 2;
      if (ry >= 0) {
        crane = { x: x0, z: z0, ry };
        put('crane', x0, 0, z0, 1, 1, 1, ry);
        const leg = (lx, lz) => shapes.push({ t: 0, x: x0 + lx, z: z0 + lz, hw: 3.6, hd: 3.6, y0: 0, y1: 57 });
        if (ry === 0) { leg(-31, 0); leg(31, 0); shapes.push({ t: 0, x: x0, z: z0, hw: 37, hd: 3.8, y0: 53.5, y1: 64 }); }
        else { leg(0, -31); leg(0, 31); shapes.push({ t: 0, x: x0, z: z0, hw: 3.8, hd: 37, y0: 53.5, y1: 64 }); }
        if (ry === 0) { beacon(x0 - 31, 64.5, z0, 0.9); beacon(x0 + 31, 64.5, z0, 0.9); } else { beacon(x0, 64.5, z0 - 31, 0.9); beacon(x0, 64.5, z0 + 31, 0.9); }
      }
      return { parts, shapes, smoke, signs, crane, ave: true };
    }

    const near = Math.abs(cx) <= 1; // flanks of the opening corridor stay low for sightlines
    let r = R();
    if (near && r >= 0.73) r = R() * 0.73;
    const colA = TINT_A[(R() * TINT_A.length) | 0], colB = TINT_B[(R() * TINT_B.length) | 0];
    const jx = (w) => x0 + (R() - 0.5) * (58 - w), jz = (d) => z0 + (R() - 0.5) * (58 - d);

    if (r < 0.3) { // low industrial shed
      const w = 34 + R() * 22, d = 34 + R() * 22, h = 8 + R() * 15, x = jx(w), z = jz(d);
      block('wallB', x, z, w, d, h, 0, colB);
      if (R() < 0.34) { const sw = 18 + R() * 8; signs.push([x + (R() - 0.5) * (w - 12), h + 3.4 + sw * 0.25, z + (R() - 0.5) * (d - 12), sw, sw * 0.5, FACE[(R() * 4) | 0][2], SIGN_TALL + ((R() * SIGN_WIDE) | 0)]); }
      const n = 1 + ((R() * 3) | 0);
      for (let i = 0; i < n; i++) {
        const uw = 6 + R() * 9, ud = 6 + R() * 9, uh = 3 + R() * 4;
        put('wallB', x + (R() - 0.5) * (w - uw - 6), h + 1.2, z + (R() - 0.5) * (d - ud - 6), uw, uh, ud, 0, colB);
      }
      if (R() < 0.5) { const tr = 3 + R() * 2.5, tx = x + (R() - 0.5) * (w - 14), tz = z + (R() - 0.5) * (d - 14); put('cyl', tx, h + 1, tz, tr, 5, tr); put('hemi', tx, h + 6, tz, tr, tr * 0.5, tr); }
      shapes[shapes.length - 1].y1 += 6;
    } else if (r < 0.5) { // mid-rise habitat block
      const w = 30 + R() * 22, d = 30 + R() * 22, h = 28 + R() * 36, x = jx(w), z = jz(d);
      block('wallA', x, z, w, d, h, 0, colA);
      if (R() < 0.5) { const sh = Math.min(26, h * 0.6); wallSign(x, z, w, d, h * 0.58, sh * 0.25, sh, (R() * SIGN_TALL) | 0); }
      const pw = w * (0.35 + R() * 0.25), pd = d * (0.35 + R() * 0.25);
      block('wallA', x + (R() - 0.5) * (w - pw) * 0.7, z + (R() - 0.5) * (d - pd) * 0.7, pw, pd, 5 + R() * 5, h + 1.8, colA, 1.2);
      if (R() < 0.4) { const ah = 12 + R() * 14; put('spire', x, h + 3, z, 0.7, ah, 0.7); beacon(x, h + 3 + ah, z, 0.8); }
    } else if (r < 0.6) { // tank farm
      const n = 2 + ((R() * 3) | 0), tr = 9 + R() * 3.5;
      for (let i = 0; i < n; i++) {
        const x = x0 + (i % 2 ? 14 : -14), z = z0 + (i < 2 ? -14 : 14), h = 14 + R() * 13;
        put('cyl', x, 0, z, tr, h, tr, R() * 6, colB); put('hemi', x, h, z, tr, tr * 0.42, tr, 0, colB);
        put('hazCyl', x, h * 0.72, z, tr * 1.02, 1.6, tr * 1.02);
        shapes.push({ t: 1, x, z, r: tr, y1: h + tr * 0.36 });
      }
    } else if (r < 0.67) { // checkered dome
      const dr = 21 + R() * 6, h = 7 + R() * 5;
      put('cyl', x0, 0, z0, dr * 1.04, h, dr * 1.04, 0, colB); put('dome', x0, h, z0, dr, dr * 0.82, dr, R() * 6);
      put('spire', x0, h + dr * 0.8, z0, 0.6, 9, 0.6); beacon(x0, h + dr * 0.8 + 9, z0, 0.8);
      shapes.push({ t: 1, x: x0, z: z0, r: dr * 1.04, y1: h + 2 }, { t: 2, x: x0, y: h, z: z0, r: dr * 0.86 });
    } else if (r < 0.73) { // helipad
      const pr = 22 + R() * 4, h = 5 + R() * 5;
      put('cyl', x0, 0, z0, pr, h, pr, 0, colB); put('hazCyl', x0, h - 1.2, z0, pr * 1.015, 1.25, pr * 1.015); put('pad', x0, h + 0.06, z0, pr * 0.94, 1, pr * 0.94, R() * 6);
      shapes.push({ t: 1, x: x0, z: z0, r: pr, y1: h });
      block('wallB', x0 + 30, z0 - 30, 9, 9, 5, 0, colB, 1);
    } else if (r < 0.8) { // cooling tower
      const tr = 21 + R() * 5, h = 72 + R() * 34;
      put('tower', x0, 0, z0, tr, h, tr, R() * 6); put('furnace', x0, h * 0.9, z0, tr * 0.63, 1, tr * 0.63);
      shapes.push({ t: 1, x: x0, z: z0, r: tr * 0.92, y1: h });
      smoke.push([x0, h * 0.96, z0, tr * 0.62]);
    } else if (r < 0.85) { // striped smoke stack on a plinth
      block('wallB', x0, z0, 30, 30, 10, 0, colB);
      const h = 130 + R() * 70, sx = x0 + (R() - 0.5) * 10, sz = z0 + (R() - 0.5) * 10;
      put('stack', sx, 11, sz, 5.6, h, 5.6, R() * 6); beacon(sx + 4.2, h * 0.6, sz, 0.7); beacon(sx - 4.2, h * 0.6, sz, 0.7); beacon(sx, h + 11.5, sz + 4, 0.7);
      shapes.push({ t: 1, x: sx, z: sz, r: 5.8, y1: h + 11 });
      smoke.push([sx, h + 12, sz, 5.5]);
    } else if (r < 0.97) { // tall stepped tower
      const w = 34 + R() * 12, d = 34 + R() * 12, h1 = 55 + R() * 45, x = jx(w), z = jz(d);
      block('wallA', x, z, w, d, h1, 0, colA);
      if (R() < 0.75) wallSign(x, z, w, d, h1 * 0.6, 8.5, 34, (R() * SIGN_TALL) | 0);
      if (R() < 0.4) wallSign(x, z, w, d, h1 * 0.3, 20, 10, SIGN_TALL + ((R() * SIGN_WIDE) | 0));
      const w2 = w * 0.72, d2 = d * 0.72, h2 = 40 + R() * 50;
      block('wallA', x, z, w2, d2, h2, h1 + 1.8, colA);
      let top = h1 + h2 + 3.6;
      if (R() < 0.55) { const h3 = 20 + R() * 40; block('wallA', x, z, w * 0.45, d * 0.45, h3, top, colA); top += h3 + 1.8; }
      const ah = 18 + R() * 22; put('spire', x, top, z, 0.9, ah, 0.9); beacon(x, top + ah, z, 1.1);
      for (const [bx, bz] of [[-1, -1], [1, 1]]) beacon(x + (bx * w) / 2, h1 + 2.4, z + (bz * d) / 2, 0.7);
    } else { // open yard with scattered stores
      for (let i = 0; i < 5; i++) { const s = 4 + R() * 5, x = x0 + (R() - 0.5) * 50, z = z0 + (R() - 0.5) * 50; block('wallB', x, z, s * 1.6, s, s, 0, colB, 0.6); }
    }
    return { parts, shapes, smoke, signs, crane, ave: false };
  }

  // ---------------------------------------------------------------- streaming
  refresh(ccx, ccz, px, pz) {
    this.center.cx = ccx; this.center.cz = ccz;
    const M = this.m;
    for (const k in M) M[k].count = 0;
    let ns = 0, nsg = 0;
    const sgm = this.signs.instanceMatrix.array, sgu = this.signUV.array, sgCap = this.signUV.count;
    const so = this.smokeOrigin.array, ss = this.smokeSeed.array, maxS = so.length / 4;
    for (let q = 0; q < ORDER.length; q++) {
      const dx = ORDER[q][0], dz = ORDER[q][1];
      if (q === NEAR_N) for (const k in M) M[k].userData.near = M[k].count;
      const c = this.cell(ccx + dx, ccz + dz);
      for (const p of c.parts) {
        const m = M[p[0]], i = m.count;
        if (i >= m.instanceMatrix.count) continue;
        const a = m.instanceMatrix.array, o = i * 16, co = Math.cos(p[7]), si = Math.sin(p[7]);
        a[o] = p[4] * co; a[o + 1] = 0; a[o + 2] = -p[4] * si; a[o + 3] = 0;
        a[o + 4] = 0; a[o + 5] = p[5]; a[o + 6] = 0; a[o + 7] = 0;
        a[o + 8] = p[6] * si; a[o + 9] = 0; a[o + 10] = p[6] * co; a[o + 11] = 0;
        a[o + 12] = p[1]; a[o + 13] = p[2]; a[o + 14] = p[3]; a[o + 15] = 1;
        const col = p[8], ca = m.instanceColor.array;
        ca[i * 3] = col.r; ca[i * 3 + 1] = col.g; ca[i * 3 + 2] = col.b;
        m.count = i + 1;
      }
      if (c.signs.length && Math.abs(dx) <= 24 && Math.abs(dz) <= 24) for (const g of c.signs) {
        if (nsg >= sgCap) break;
        const o = nsg * 16, co = Math.cos(g[5]), si = Math.sin(g[5]), r = signRect(g[6]);
        sgm[o] = g[3] * co; sgm[o + 1] = 0; sgm[o + 2] = -g[3] * si; sgm[o + 3] = 0; sgm[o + 4] = 0; sgm[o + 5] = g[4]; sgm[o + 6] = 0; sgm[o + 7] = 0;
        sgm[o + 8] = si; sgm[o + 9] = 0; sgm[o + 10] = co; sgm[o + 11] = 0; sgm[o + 12] = g[0]; sgm[o + 13] = g[1]; sgm[o + 14] = g[2]; sgm[o + 15] = 1;
        sgu[nsg * 4] = r[0]; sgu[nsg * 4 + 1] = r[1]; sgu[nsg * 4 + 2] = r[2]; sgu[nsg * 4 + 3] = r[3];
        nsg++;
      }
      if (c.smoke.length && Math.abs(dx) <= 20 && Math.abs(dz) <= 20) for (const s of c.smoke) {
        const n = s[3] > 10 ? 10 : 7, seed = (Math.abs(s[0] * 0.013 + s[2] * 0.0071)) % 1;
        for (let k = 0; k < n && ns < maxS; k++, ns++) { so[ns * 4] = s[0]; so[ns * 4 + 1] = s[1]; so[ns * 4 + 2] = s[2]; so[ns * 4 + 3] = s[3]; ss[ns * 2] = seed; ss[ns * 2 + 1] = k / n + seed; }
      }
    }
    // canals along every avenue in range
    const ext = (RADIUS * 2 + 1) * CELL, mx = ccx * CELL, mz = ccz * CELL;
    const strip = (x, z, ry) => {
      const P = (k, y, w, h) => { const m = M[k], i = m.count; if (i >= m.instanceMatrix.count) return null; m.count++; return [m, i, y, w, h]; };
      const write = (r, ox) => {
        if (!r) return; const [m, i, y, w, h] = r, a = m.instanceMatrix.array, o = i * 16, co = Math.cos(ry), si = Math.sin(ry);
        a[o] = w * co; a[o + 1] = 0; a[o + 2] = -w * si; a[o + 3] = 0; a[o + 4] = 0; a[o + 5] = h; a[o + 6] = 0; a[o + 7] = 0;
        a[o + 8] = ext * si; a[o + 9] = 0; a[o + 10] = ext * co; a[o + 11] = 0;
        a[o + 12] = x + ox * co; a[o + 13] = y; a[o + 14] = z - ox * si; a[o + 15] = 1;
        const ca = m.instanceColor.array; ca[i * 3] = ca[i * 3 + 1] = ca[i * 3 + 2] = 1;
      };
      write(P('lava', ry ? 0.45 : 0.6, 13, 1), 0); write(P('glow', ry ? 0.8 : 0.95, 64, 1), 0);
      write(P('curb', 0, 1.6, 1.3), -7.3); write(P('curb', 0, 1.6, 1.3), 7.3);
    };
    for (let k = Math.ceil((ccx - RADIUS) / AVE_X); k * AVE_X <= ccx + RADIUS; k++) strip(k * AVE_X * CELL, mz, 0);
    for (let k = Math.ceil((ccz - RADIUS) / AVE_Z); k * AVE_Z <= ccz + RADIUS; k++) strip(mx, k * AVE_Z * CELL, Math.PI / 2);
    for (const k in M) { M[k].instanceMatrix.needsUpdate = true; M[k].instanceColor.needsUpdate = true; }
    this.smokeOrigin.needsUpdate = true; this.smokeSeed.needsUpdate = true;
    this.smoke.geometry.instanceCount = ns;
    this.signs.count = nsg; this.signs.instanceMatrix.needsUpdate = true; this.signUV.needsUpdate = true;
    void px; void pz;
  }

  update(dt, pos, camera) {
    this.time += dt;
    const cx = Math.round(pos.x / CELL), cz = Math.round(pos.z / CELL);
    if (Math.abs(cx - this.center.cx) > 3 || Math.abs(cz - this.center.cz) > 3) this.refresh(cx, cz, pos.x, pos.z);
    this.ground.position.set(Math.round(pos.x / 80) * 80, 0, Math.round(pos.z / 80) * 80);
    this.lavaMat.uniforms.uTime.value = this.time; this.smokeMat.uniforms.uTime.value = this.time; this.signMat.uniforms.uTime.value = this.time;
    this.sunView.copy(SUN_DIR).transformDirection(camera.matrixWorldInverse);
    this.smokeMat.uniforms.uSunView.value.copy(this.sunView);
    const p = 0.55 + 0.45 * Math.sin(this.time * 3.2);
    this.beaconMat.color.setRGB(1.5 + 7 * p, 0.2 + 0.5 * p, 0.15 + 0.3 * p);
  }

  // ---------------------------------------------------------------- collision
  // Returns penetration depth (and writes the push-out normal into `n`) or 0 when clear.
  collide(p, rad, n) {
    const c = this.cell(Math.round(p.x / CELL), Math.round(p.z / CELL));
    let best = 0;
    for (const s of c.shapes) {
      if (s.t === 0) {
        const dx = p.x - s.x, dz = p.z - s.z;
        const px = s.hw + rad - Math.abs(dx), pz = s.hd + rad - Math.abs(dz), pt = s.y1 + rad - p.y, pb = p.y + rad - s.y0;
        if (px <= 0 || pz <= 0 || pt <= 0 || (s.y0 > 0 && pb <= 0)) continue;
        let d = px, nx = Math.sign(dx) || 1, ny = 0, nz = 0;
        if (pz < d) { d = pz; nx = 0; nz = Math.sign(dz) || 1; }
        if (pt < d) { d = pt; nx = 0; nz = 0; ny = 1; }
        if (s.y0 > 0 && pb < d) { d = pb; nx = 0; nz = 0; ny = -1; }
        if (d > best) { best = d; n.set(nx, ny, nz); }
      } else if (s.t === 1) {
        const dx = p.x - s.x, dz = p.z - s.z, dist = Math.hypot(dx, dz) || 0.001;
        const pr = s.r + rad - dist, pt = s.y1 + rad - p.y;
        if (pr <= 0 || pt <= 0) continue;
        if (pt < pr) { if (pt > best) { best = pt; n.set(0, 1, 0); } } else if (pr > best) { best = pr; n.set(dx / dist, 0, dz / dist); }
      } else {
        const dx = p.x - s.x, dy = p.y - s.y, dz = p.z - s.z, dist = Math.hypot(dx, dy, dz) || 0.001;
        const pr = s.r + rad - dist;
        if (pr > best && dy > -rad) { best = pr; n.set(dx / dist, dy / dist, dz / dist); }
      }
    }
    return best;
  }

  // Soft steering hint for AI: accumulate a push away from tall structures near `p` / ahead of it.
  avoid(p, dir, out) {
    out.set(0, 0, 0);
    for (const look of [0, 70, 150]) {
      const qx = p.x + dir.x * look, qz = p.z + dir.z * look, qy = p.y + dir.y * look;
      const c = this.cell(Math.round(qx / CELL), Math.round(qz / CELL));
      for (const s of c.shapes) {
        const top = s.t === 2 ? s.y + s.r : s.y1;
        if (top < qy - 14 || (s.t === 0 && s.y0 > qy + 14)) continue;
        const ext = s.t === 0 ? Math.max(s.hw, s.hd) : s.r;
        const dx = p.x - s.x, dz = p.z - s.z, d = Math.hypot(dx, dz) || 1;
        const k = Math.max(0, 1 - (d - ext) / (60 + look * 0.6));
        out.x += (dx / d) * k * 1.6; out.z += (dz / d) * k * 1.6;
        if (top - qy < 30) out.y += k * 1.2;
      }
    }
    return out;
  }

  // True when the segment a->b passed cleanly through a gantry crane's gap this frame.
  threaded(a, b) {
    const k = this.cell(Math.round(b.x / CELL), Math.round(b.z / CELL)).crane || this.cell(Math.round(a.x / CELL), Math.round(a.z / CELL)).crane;
    if (!k || b.y > 52) return false;
    if (k.ry === 0) return (a.z - k.z) * (b.z - k.z) < 0 && Math.abs(b.x - k.x) < 27;
    return (a.x - k.x) * (b.x - k.x) < 0 && Math.abs(b.z - k.z) < 27;
  }

  isAvenueX(cx) { return mod(cx, AVE_X) === 0; }
}

void glVec3;

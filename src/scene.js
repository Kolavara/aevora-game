// Renderer, lighting, post-processing and the far sky (sun, volcanic planet, shattered ring,
// asteroid field, drifting capital freighters).
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SUN_DIR, PLANET_DIR, FOG_COLOR, FOG_DENSITY, HAZE_GLSL, NOISE_GLSL, glVec3 } from './config.js';
import { loft, ring, resample, merge, tf, nozzle } from './geo.js';
import { pbr, rep, worldUV } from './textures.js';

// Replace the stock fog with directional haze (teal, golden toward the sun) for every built-in material.
export function installHaze() {
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = '#ifdef USE_FOG\n varying float vFogDepth;\n varying vec3 vFogDir;\n#endif';
  C.fog_vertex = '#ifdef USE_FOG\n vFogDepth = - mvPosition.z;\n vFogDir = transpose(mat3(viewMatrix)) * mvPosition.xyz;\n#endif';
  C.fog_pars_fragment = `#ifdef USE_FOG\n uniform vec3 fogColor;\n uniform float fogDensity;\n varying float vFogDepth;\n varying vec3 vFogDir;\n${HAZE_GLSL}\n#endif`;
  C.fog_fragment = '#ifdef USE_FOG\n gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor(vFogDir), hazeAmount(length(vFogDir)));\n#endif';
}

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform float uTime;
${HAZE_GLSL}
${NOISE_GLSL}
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 hz = hazeColor(d);
  vec3 mid = vec3(0.018, 0.085, 0.125);
  vec3 zen = vec3(0.004, 0.011, 0.03);
  vec3 col = mix(hz, mid, smoothstep(0.0, 0.2, h));
  col = mix(col, zen, smoothstep(0.14, 0.7, h));
  float s = max(dot(d, SUN_DIR_W), 0.0);
  col += vec3(1.0, 0.5, 0.18) * pow(s, 10.0) * 0.22 * smoothstep(-0.1, 0.1, h);
  col += vec3(1.0, 0.72, 0.38) * pow(s, 140.0) * 1.1;
  col += vec3(30.0, 19.0, 8.0) * smoothstep(0.99965, 0.99985, s);
  // nebula wisps + stars above the haze
  float up = smoothstep(0.1, 0.5, h);
  float neb = fbm3(d * 3.0 + 4.0);
  col += (vec3(0.02, 0.09, 0.1) * smoothstep(0.45, 0.8, neb) + vec3(0.07, 0.02, 0.06) * smoothstep(0.5, 0.85, fbm3(d * 2.2 - 3.0))) * up;
  vec3 g = d * 190.0; vec3 id = floor(g); vec3 r = hash33(id);
  float sd = length(fract(g) - 0.2 - r * 0.6);
  float star = (1.0 - smoothstep(0.0, 0.09, sd)) * step(0.82, r.x) * (0.5 + 0.5 * sin(uTime * (1.0 + r.y * 3.0) + r.z * 40.0));
  col += vec3(0.8, 0.9, 1.0) * star * 1.6 * smoothstep(0.08, 0.4, h);
  gl_FragColor = vec4(col, 1.0);
}`;

function skyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false,
  });
}

const PLANET_FRAG = /* glsl */ `
varying vec3 vN; varying vec3 vP; varying vec3 vW;
uniform float uTime;
${HAZE_GLSL}
${NOISE_GLSL}
void main(){
  vec3 n = normalize(vN);
  vec3 p = normalize(vP);
  vec3 view = normalize(cameraPosition - vW);
  float cont = fbm3(p * 2.4 + 3.0);
  float fine = fbm3(p * 9.0);
  vec3 rockA = vec3(0.075, 0.06, 0.055), rockB = vec3(0.26, 0.17, 0.11), ash = vec3(0.34, 0.31, 0.29);
  vec3 alb = mix(rockA, rockB, smoothstep(0.35, 0.7, cont));
  alb = mix(alb, ash, smoothstep(0.58, 0.8, fine) * 0.6);
  // tectonic cracks: two scales of cellular edges
  vec3 q = p + 0.08 * vec3(fbm3(p * 5.0), fbm3(p * 5.0 + 9.0), fbm3(p * 5.0 - 4.0));
  vec2 w1 = worley3(q * 3.2), w2 = worley3(q * 9.5 + 5.0);
  float e1 = w1.y - w1.x, e2 = w2.y - w2.x;
  float mask = smoothstep(0.3, 0.62, fbm3(p * 1.7 - 2.0 + uTime * 0.004));
  float vein = (1.0 - smoothstep(0.0, 0.05, e1)) + 0.5 * (1.0 - smoothstep(0.0, 0.035, e2)) * mask;
  float glow = (1.0 - smoothstep(0.0, 0.26, e1)) * 0.13 + (1.0 - smoothstep(0.0, 0.16, e2)) * 0.06 * mask;
  float pulse = 0.8 + 0.2 * sin(uTime * 0.6 + cont * 20.0);
  alb *= 0.25 + 0.75 * smoothstep(0.0, 0.16, e1);
  float nl = dot(n, SUN_DIR_W);
  float day = smoothstep(-0.12, 0.45, nl);
  vec3 col = alb * (vec3(1.5, 1.08, 0.72) * day * 2.2 + vec3(0.02, 0.05, 0.065));
  vec3 lava = vec3(4.2, 1.0, 0.12) * vein + vec3(2.0, 0.38, 0.05) * glow;
  col += lava * pulse * (1.0 - 0.6 * day);
  float fr = pow(1.0 - max(dot(n, view), 0.0), 3.0);
  col += fr * (vec3(1.0, 0.5, 0.2) * day * 1.6 + vec3(0.05, 0.22, 0.26) * 0.9);
  vec3 dir = normalize(vW - cameraPosition);
  col = mix(col, hazeColor(dir), 0.5 * (1.0 - smoothstep(0.02, 0.3, dir.y)));
  gl_FragColor = vec4(col, 1.0);
}`;

function ringSegment(r0, r1, a0, a1, t) {
  const sh = new THREE.Shape();
  sh.absarc(0, 0, r1, a0, a1, false);
  sh.absarc(0, 0, r0, a1, a0, true);
  const g = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: true, bevelSize: t * 0.25, bevelThickness: t * 0.25, bevelSegments: 2, curveSegments: Math.max(6, Math.ceil((a1 - a0) * 40)) });
  g.translate(0, 0, -t / 2);
  return g;
}

function buildSky(scene, tex) {
  const sky = new THREE.Group();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(15000, 48, 24), skyMaterial());
  dome.renderOrder = 10; dome.frustumCulled = false; // drawn after the opaque world: only sky pixels that survive the depth test get shaded
  sky.add(dome);

  // ---- cracked volcanic planet
  const D = 9500, PR = D * Math.tan(THREE.MathUtils.degToRad(11.5));
  const planetMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec3 vN; varying vec3 vP; varying vec3 vW; void main(){ vP = position; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: PLANET_FRAG, fog: false,
  });
  const planet = new THREE.Mesh(new THREE.SphereGeometry(PR, 96, 64), planetMat);
  planet.position.copy(PLANET_DIR).multiplyScalar(D);
  planet.rotation.set(0.4, 1.1, 0.2);
  sky.add(planet);

  // ---- shattered metallic orbital ring
  const R = mulberry(7);
  const ringGroup = new THREE.Group();
  const set = rep(tex.gunmetal, 1 / 520, 1 / 520);
  const ringMat = pbr(set, { fog: false, envMapIntensity: 1.3, roughness: 0.9, color: 0xb9c2cc });
  const segs = [];
  for (const [r0, r1, t] of [[1.5, 1.66, 0.045], [1.7, 1.8, 0.03], [1.86, 1.9, 0.02]]) {
    let a = R() * 0.3;
    while (a < Math.PI * 2 - 0.1) {
      const span = 0.1 + R() * 0.5, broken = (a > 3.7 && a < 4.75) || (a > 0.55 && a < 0.8);
      if (!broken || R() < 0.25) segs.push(ringSegment(PR * r0, PR * (r1 - (broken ? R() * 0.06 : 0)), a, Math.min(a + (broken ? span * 0.25 : span), Math.PI * 2), PR * t));
      a += span + 0.015 + R() * R() * 0.12;
    }
  }
  const ringMesh = new THREE.Mesh(merge(segs), ringMat);
  ringGroup.add(ringMesh);
  // glowing seams on the ring's inner edge (molten break points)
  const shardGeo = new THREE.DodecahedronGeometry(1, 0);
  const shards = new THREE.InstancedMesh(shardGeo, pbr(rep(tex.gunmetal, 1, 1), { fog: false, color: 0xaab4be, flatShading: true }), 520);
  const hot = new THREE.InstancedMesh(shardGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 1.3, 0.2), fog: false }), 70);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  let hc = 0;
  for (let i = 0; i < 520; i++) {
    const inGap = R() < 0.72;
    const a = inGap ? (R() < 0.8 ? 3.6 + R() * 1.3 : 0.5 + R() * 0.35) : R() * 6.283;
    const rr = PR * (1.46 + R() * 0.5), big = R() < 0.12;
    v.set(Math.cos(a) * rr, Math.sin(a) * rr, (R() - 0.5) * PR * (inGap ? 0.22 : 0.06));
    const s = PR * (big ? 0.02 + R() * 0.03 : 0.004 + R() * 0.012);
    sc.set(s * (0.5 + R()), s * (0.4 + R() * 0.6), s * (0.3 + R() * 0.5));
    q.setFromEuler(e.set(R() * 6, R() * 6, R() * 6));
    shards.setMatrixAt(i, m.compose(v, q, sc));
    if (inGap && hc < 70 && R() < 0.2) { sc.multiplyScalar(0.35); hot.setMatrixAt(hc++, m.compose(v, q, sc)); }
  }
  hot.count = hc;
  ringGroup.add(shards, hot);
  ringGroup.position.copy(planet.position);
  // tilt: ring plane tipped toward the viewer so it reads as a broad ellipse
  ringGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0.28, 0.9, 0.34).normalize());
  ringGroup.rotateZ(0.9);
  sky.add(ringGroup);

  // ---- asteroid field on the horizon
  const rockGeo = new THREE.IcosahedronGeometry(1, 2);
  const rp = rockGeo.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    v.fromBufferAttribute(rp, i);
    const n = 1 + 0.32 * Math.sin(v.x * 3.1 + v.y * 1.7) * Math.cos(v.z * 2.7 + v.x) + 0.14 * Math.sin(v.y * 7 + v.z * 5);
    rp.setXYZ(i, v.x * n, v.y * n * 0.8, v.z * n);
  }
  rockGeo.computeVertexNormals();
  const rocks = new THREE.InstancedMesh(rockGeo, pbr(tex.rock, { fog: false, metalness: 0.1, emissive: new THREE.Color(0.05, 0.12, 0.14), envMapIntensity: 1.6 }), 340);
  for (let i = 0; i < 340; i++) {
    // belt sweeping from the left horizon, under the sun, across to the planet
    const az = -2.2 + R() * 3.6 + (R() - 0.5) * 0.4, el = 0.035 + R() * R() * 0.34 + Math.max(0, az) * 0.06;
    const d = 2600 + R() * 7000, s = (6 + R() * R() * 46) * (d / 4000);
    v.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(d);
    q.setFromEuler(e.set(R() * 6, R() * 6, R() * 6));
    rocks.setMatrixAt(i, m.compose(v, q, sc.set(s * (0.7 + R() * 0.6), s * (0.6 + R() * 0.5), s * (0.7 + R() * 0.6))));
  }
  sky.add(rocks);
  for (const o of [planet, ringMesh, shards, hot, rocks]) { o.frustumCulled = false; o.matrixAutoUpdate = true; }
  scene.add(sky);
  return { sky, dome, planet, planetMat, ringGroup, rocks };
}

function mulberry(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- capital freighters -------------------------------------------------------------------
function buildFreighterPrototype(tex) {
  const hullT = resample([
    [-170, 2, 2, 2, 0], [-150, 14, 9, 8, 0], [-110, 24, 15, 13, 0], [-40, 28, 17, 15, 0],
    [60, 28, 17, 15, 0], [120, 25, 18, 14, 2], [150, 20, 15, 12, 2], [160, 15, 11, 9, 2],
  ], 26);
  const hull = [loft(hullT.map(([z, w, ht, hb, y]) => ring(z, w, ht, hb, y, 3.4, 24)), { capEnd: true, uRepeat: 6, vRepeat: 12 })];
  // dorsal spine, bridge tower, sensor mast
  hull.push(loft(resample([[-90, 5, 6, 2, 16], [-40, 7, 9, 2, 17], [80, 7, 9, 2, 17], [130, 5, 5, 2, 17]], 10).map(([z, w, ht, hb, y]) => ring(z, w, ht, hb, y, 3, 12)), { capStart: true, capEnd: true, uRepeat: 2, vRepeat: 8 }));
  hull.push(loft(resample([[96, 12, 18, 2, 20], [112, 14, 24, 2, 20], [134, 12, 20, 2, 20], [142, 8, 10, 2, 20]], 8).map(([z, w, ht, hb, y]) => ring(z, w, ht, hb, y, 3.5, 14)), { capStart: true, capEnd: true, uRepeat: 3, vRepeat: 2 }));
  hull.push(tf(new THREE.CylinderGeometry(0.4, 1.2, 34, 6), { p: [0, 58, 118] }));
  for (const sx of [-1, 1]) for (const y of [-4, 6]) hull.push(tf(nozzle(8.5, 16, 18), { p: [sx * 11, y, 156] }));
  const cargo = [];
  const R = mulberry(99);
  for (let i = 0; i < 9; i++) for (const sx of [-1, 1]) {
    if (R() < 0.12) continue;
    const h = 9 + R() * 9;
    const g = loft([ring(-9, 10.5, h, 0, 0, 5, 12, 0), ring(9, 10.5, h, 0, 0, 5, 12, 0)], { capStart: true, capEnd: true, uRepeat: 2, vRepeat: 1 });
    cargo.push(tf(g, { p: [sx * 16.5, 12, -112 + i * 22] }));
  }
  const glow = [];
  for (const sx of [-1, 1]) for (const y of [-4, 6]) glow.push(tf(new THREE.CircleGeometry(6.2, 20), { p: [sx * 11, y, 161] }));
  const lights = [];
  for (let i = 0; i < 12; i++) lights.push(tf(new THREE.SphereGeometry(1.1, 6, 4), { p: [(i % 2 ? 1 : -1) * 27, 3, -120 + i * 22] }));
  for (let i = 0; i < 7; i++) lights.push(tf(new THREE.BoxGeometry(16 - i, 1.2, 0.6), { p: [0, 26 + i * 2.2, 95.6] })); // bridge windows

  const g = new THREE.Group();
  const hm = new THREE.Mesh(merge(hull), pbr(tex.freighter, { envMapIntensity: 1 }));
  const cm = new THREE.Mesh(merge(cargo), pbr(rep(tex.wallB, 2, 1), { color: 0xb08a72, metalness: 0.6, emissive: 0xffffff, emissiveIntensity: 1.5 }));
  const gm = new THREE.Mesh(merge(glow), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.7, 2.1) }));
  const lm = new THREE.Mesh(merge(lights), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.6, 0.8) }));
  g.add(hm, cm, gm, lm);
  return g;
}

export class Freighters {
  constructor(scene, tex) {
    const proto = buildFreighterPrototype(tex);
    // [x, y, z, heading, scale] — composed for the opening frame
    const layout = [[-560, 300, -1250, 1.15, 1.3], [470, 210, -900, -1.25, 0.9], [150, 520, -2100, 1.5, 1.8], [-1300, 430, -600, 0.4, 1.3], [1100, 600, -2400, -0.9, 1.7], [-200, 700, 900, 2.6, 1.4]];
    this.ships = layout.map(([x, y, z, h, s], i) => {
      const o = i === 0 ? proto : proto.clone();
      o.position.set(x, y, z); o.rotation.y = h; o.scale.setScalar(s);
      o.userData = { speed: 16 + i * 5, heading: h };
      scene.add(o);
      return o;
    });
  }
  update(dt, hero) {
    for (const o of this.ships) {
      const h = o.userData.heading;
      o.position.x -= Math.sin(h) * o.userData.speed * dt; o.position.z -= Math.cos(h) * o.userData.speed * dt;
      const dx = o.position.x - hero.pos.x, dz = o.position.z - hero.pos.z;
      if (dx * dx + dz * dz > 3200 * 3200) { // recycle somewhere ahead of the player
        const a = hero.yaw + (Math.random() - 0.5) * 2.2, d = 2300 + Math.random() * 600;
        o.position.set(hero.pos.x - Math.sin(a) * d, 240 + Math.random() * 480, hero.pos.z - Math.cos(a) * d);
        o.userData.heading = o.rotation.y = Math.random() * 6.283;
      }
    }
  }
}

// ---- god rays: marched toward the sun in a half-resolution buffer (a quarter of the pixels), then
// upsampled by the final composite — shafts are soft by nature, so nothing is lost but cost.
class RaysPass extends Pass {
  constructor() {
    super();
    this.needsSwap = false;
    this.rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: false });
    this.material = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector2(0.2, 0.7) }, uTime: { value: 0 }, uAspect: { value: 16 / 9 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uTime, uAspect;
        ${NOISE_GLSL}
        void main(){
          const int N = 26;
          vec2 delta = (uSun - vUv) / float(N) * 0.92; vec2 p = vUv + delta * hash21(vUv * 913.0 + uTime); float decay = 1.0; vec3 rays = vec3(0.0);
          for (int i = 0; i < N; i++){
            p += delta;
            vec3 s = texture2D(tDiffuse, clamp(p, 0.001, 0.999)).rgb;
            vec2 sp = (p - uSun) * vec2(uAspect, 1.0);
            // skyline silhouettes carve the shafts: only genuinely bright sky feeds them
            rays += vec3(1.0, 0.72, 0.4) * smoothstep(1.6, 6.0, max(s.r, max(s.g, s.b))) * exp(-dot(sp, sp) * 14.0) * decay;
            decay *= 0.962;
          }
          gl_FragColor = vec4(rays / float(N), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }
  setSize(w, h) { this.rt.setSize(Math.max(2, Math.ceil(w / 2)), Math.max(2, Math.ceil(h / 2))); }
  render(renderer, writeBuffer, readBuffer) {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.rt); this.quad.render(renderer);
  }
}

// ---- final composite: lens (aberration, anamorphic streak, god rays), heat shimmer, boost blur, grade ----
const FinalShader = {
  uniforms: {
    tDiffuse: { value: null }, uSun: { value: new THREE.Vector2(0.2, 0.7) }, uSunVis: { value: 1 }, uBoost: { value: 0 },
    uHeatPos: { value: new THREE.Vector2(0.5, 0.4) }, uHeatAmt: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 16 / 9 }, uDamage: { value: 0 },
    uFlash: { value: 0 }, uGray: { value: 0 }, uCA: { value: 0 }, tRays: { value: null },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */ `
    varying vec2 vUv;
    uniform sampler2D tDiffuse, tRays; uniform vec2 uSun; uniform float uSunVis, uBoost, uHeatAmt, uTime, uAspect, uDamage, uFlash, uGray, uCA; uniform vec2 uHeatPos;
    ${NOISE_GLSL}
    void main(){
      vec2 uv = vUv;
      // exhaust heat shimmer
      vec2 hd = (uv - uHeatPos) * vec2(uAspect, 1.0);
      float hm = exp(-dot(hd, hd) * 120.0) * uHeatAmt;
      if (hm > 0.002) uv += hm * 0.007 * (vec2(vnoise(uv * 60.0 + vec2(0.0, uTime * 9.0)), vnoise(uv * 60.0 + vec2(7.0, -uTime * 11.0))) - 0.5);
      vec2 c = uv - 0.5; float r2 = dot(c, c);
      vec3 col = texture2D(tDiffuse, uv).rgb;
      // lens chromatic aberration: a whisper at the frame edge, a kick on impacts
      vec2 ca = c * r2 * (0.008 + uCA * 0.05);
      col.r = texture2D(tDiffuse, uv + ca).r; col.b = texture2D(tDiffuse, uv - ca).b;
      // boost: radial speed blur toward the frame edge
      if (uBoost > 0.01){
        vec3 acc = col; float k = r2 * uBoost * 0.11;
        for (int i = 1; i <= 6; i++) acc += texture2D(tDiffuse, uv - c * k * float(i) / 6.0).rgb;
        col = acc / 7.0;
      }
      if (uSunVis > 0.01){
        col += texture2D(tRays, vUv).rgb * 0.6 * uSunVis;
        vec2 sv = (vUv - uSun) * vec2(uAspect, 1.0);
        float sd = length(sv);
        col += vec3(1.0, 0.58, 0.24) * (exp(-sd * 3.2) * 0.045 + exp(-sd * 11.0) * 0.07) * uSunVis;
        // anamorphic streak: only while the disc itself is on screen and not hidden behind a tower or a hull
        float on = step(0.0, uSun.x) * step(uSun.x, 1.0) * step(0.0, uSun.y) * step(uSun.y, 1.0);
        vec3 disc = texture2D(tDiffuse, clamp(uSun, 0.002, 0.998)).rgb;
        float occ = smoothstep(2.0, 9.0, max(disc.r, max(disc.g, disc.b))) * on;
        col += vec3(0.42, 0.7, 1.0) * exp(-abs(sv.y) * 70.0) * exp(-abs(sv.x) * 2.4) * 0.34 * occ * uSunVis;
      }
      col *= 1.0 - r2 * 0.55;
      col = mix(col, vec3(1.2, 0.08, 0.04) * (0.4 + r2 * 2.0), uDamage * smoothstep(0.02, 0.4, r2) * 0.6);
      col += vec3(1.0, 0.9, 0.74) * uFlash * (0.3 + r2 * 1.4);
      // grade: a touch more chroma in play, drained toward steel when the pilot is down or the game is paused
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lum) * vec3(0.86, 1.0, 1.08), col, 1.05 - uGray);
      // fine film grain keeps the haze gradients from banding
      col *= 1.0 + (hash21(vUv * vec2(1711.0, 977.0) + fract(uTime) * 97.0) - 0.5) * 0.045;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
};

export function createStage(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.35, 22000);
  scene.add(camera);

  // metallic environment map from the sky itself
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMaterial()));
  const envRT = pmrem.fromScene(envScene, 0.02);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.85;
  pmrem.dispose();

  const sun = new THREE.DirectionalLight(new THREE.Color(1.0, 0.8, 0.55), 6.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = -380; sc.right = 380; sc.top = 380; sc.bottom = -380; sc.near = 50; sc.far = 2400;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.7;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(new THREE.Color(0.25, 0.6, 0.7), new THREE.Color(0.5, 0.22, 0.08), 1.1));

  const w = window.innerWidth * dpr, h = window.innerHeight * dpr;
  // at 2x pixel density the extra resolution already does most of the anti-aliasing; 2 samples there, 4 otherwise
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: dpr >= 1.75 ? 2 : 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  // Sun glints on very smooth glass can overflow the half-float target to inf, and one inf texel turns the whole
  // bloom chain to NaN — so non-finite and runaway values are clamped here, before anything blurs them.
  composer.addPass(new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 vUv; uniform sampler2D tDiffuse; void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; if (isnan(c.r) || isnan(c.g) || isnan(c.b) || isinf(c.r) || isinf(c.g) || isinf(c.b)) c = vec3(0.0); gl_FragColor = vec4(clamp(c, 0.0, 90.0), 1.0); }',
  }));
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.24, 0.5, 2.3);
  composer.addPass(bloom);
  const rays = new RaysPass();
  composer.addPass(rays);
  const final = new ShaderPass(FinalShader);
  final.uniforms.tRays.value = rays.rt.texture;
  composer.addPass(final);
  composer.addPass(new OutputPass());

  const stage = { renderer, scene, camera, composer, bloom, final, sun, dpr };

  stage.scale = 1;
  stage.resize = () => {
    const W = window.innerWidth, H = window.innerHeight;
    renderer.setSize(W, H);
    const bw = Math.round(W * dpr * stage.scale), bh = Math.round(H * dpr * stage.scale);
    composer.setSize(bw, bh);
    const bk = Math.min(1, 900 / bh); // bloom is low-frequency: no need to blur more than a 900p buffer
    bloom.setSize(Math.round(bw * bk), Math.round(bh * bk));
    camera.aspect = W / H; camera.updateProjectionMatrix();
    final.uniforms.uAspect.value = W / H; rays.material.uniforms.uAspect.value = W / H;
  };
  composer.setPixelRatio(1);
  stage.resize();
  // dynamic resolution: the 3D buffers shrink under load while the canvas (and the HUD) stay native
  stage.setScale = (k) => { if (Math.abs(k - stage.scale) > 0.01) { stage.scale = k; stage.resize(); } };

  const tmp = new THREE.Vector3(), fwd = new THREE.Vector3();
  stage.buildSky = (tex) => { stage.skyParts = buildSky(scene, tex); stage.freighters = new Freighters(scene, tex); };
  stage.update = (dt, time, hero) => {
    const s = stage.skyParts;
    s.sky.position.copy(camera.position);
    s.dome.material.uniforms.uTime.value = time; s.planetMat.uniforms.uTime.value = time;
    s.planet.rotation.y += dt * 0.004; s.ringGroup.rotateZ(dt * 0.0015); s.rocks.rotation.y += dt * 0.0006;
    stage.freighters.update(dt, hero);
    // shadow frustum follows the player (snapped to avoid shimmer)
    const snap = 8;
    sun.target.position.set(Math.round(hero.pos.x / snap) * snap, 0, Math.round(hero.pos.z / snap) * snap);
    sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 1100);
    // sun in screen space for the god-ray pass
    camera.getWorldDirection(fwd);
    const facing = fwd.dot(SUN_DIR);
    tmp.copy(camera.position).addScaledVector(SUN_DIR, 1000).project(camera);
    final.uniforms.uSun.value.set(tmp.x * 0.5 + 0.5, tmp.y * 0.5 + 0.5);
    final.uniforms.uSunVis.value = THREE.MathUtils.smoothstep(facing, 0.05, 0.45);
    final.uniforms.uTime.value = time;
    rays.enabled = final.uniforms.uSunVis.value > 0.01; rays.material.uniforms.uSun.value.copy(final.uniforms.uSun.value); rays.material.uniforms.uTime.value = time;
  };
  void worldUV; void glVec3;
  return stage;
}

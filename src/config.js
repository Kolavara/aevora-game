import * as THREE from 'three';

// World convention: North = -Z. The opening corridor runs north along x = 0.
export const SUN_DIR = new THREE.Vector3(-0.5, 0.235, -0.83).normalize(); // low, left-forward
export const PLANET_DIR = new THREE.Vector3(0.5, 0.3, -0.8).normalize(); // right-forward
export const FOG_COLOR = new THREE.Color(0.07, 0.215, 0.25);
export const FOG_DENSITY = 0.0007;
export const CELL = 80;
export const AVE_X = 8; // every 8th column is a north-south avenue
export const AVE_Z = 6; // every 6th row is an east-west avenue

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
export const mod = (a, n) => ((a % n) + n) % n;
export const smooth = (t) => t * t * (3 - 2 * t);

const f = (n) => n.toFixed(5);
export const glVec3 = (v) => `vec3(${f(v.x ?? v.r)},${f(v.y ?? v.g)},${f(v.z ?? v.b)})`;

// Shared atmospheric haze: teal everywhere, warming to gold toward the sun.
export const HAZE_GLSL = /* glsl */ `
const vec3 SUN_DIR_W = ${glVec3(SUN_DIR)};
const vec3 HAZE_COL = ${glVec3(FOG_COLOR)};
const vec3 SUN_HAZE = vec3(0.8, 0.4, 0.15);
vec3 hazeColor(vec3 dir){
  float s = max(dot(normalize(dir), SUN_DIR_W), 0.0);
  return mix(HAZE_COL, SUN_HAZE, 0.7 * pow(s, 5.0)) + SUN_HAZE * 0.3 * pow(s, 48.0);
}
float hazeAmount(float d){ float f = d * ${f(FOG_DENSITY)}; return 1.0 - exp(-f * f); }
`;

export const NOISE_GLSL = /* glsl */ `
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash31(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 hash33(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y); }
float vnoise3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash31(i), hash31(i + vec3(1, 0, 0)), f.x), mix(hash31(i + vec3(0, 1, 0)), hash31(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash31(i + vec3(0, 0, 1)), hash31(i + vec3(1, 0, 1)), f.x), mix(hash31(i + vec3(0, 1, 1)), hash31(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float fbm2(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float fbm3(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vnoise3(p); p = p * 2.02 + 11.7; a *= 0.5; } return s; }
vec2 worley3(vec3 p){ vec3 i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++){
    vec3 g = vec3(float(x), float(y), float(z)); vec3 r = g + hash33(i + g) - f; float d = dot(r, r);
    if (d < d1){ d2 = d1; d1 = d; } else if (d < d2){ d2 = d; } }
  return sqrt(vec2(d1, d2)); }
`;

export const TAU = Math.PI * 2;
export const params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');

// Small persisted settings / records store (silently no-ops when storage is unavailable).
export const store = {
  get(k, d) { try { const v = localStorage.getItem('aevora.' + k) ?? localStorage.getItem('scrapjaw.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('aevora.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

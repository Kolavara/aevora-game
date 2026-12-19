import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Skin a smooth surface through a list of rings (each an array of Vector3, equal length).
export function loft(rings, { capStart = false, capEnd = false, uRepeat = 1, vRepeat = 1 } = {}) {
  const M = rings.length, N = rings[0].length;
  const pos = [], uv = [], idx = [];
  const cents = rings.map((r) => { const c = V(0, 0, 0); r.forEach((p) => c.add(p)); return c.multiplyScalar(1 / N); });
  const len = [0];
  for (let i = 1; i < M; i++) len[i] = len[i - 1] + cents[i].distanceTo(cents[i - 1]);
  const tot = len[M - 1] || 1;
  for (let i = 0; i < M; i++) for (let j = 0; j <= N; j++) {
    const p = rings[i][j % N];
    pos.push(p.x, p.y, p.z); uv.push((j / N) * uRepeat, (len[i] / tot) * vRepeat);
  }
  for (let i = 0; i < M - 1; i++) for (let j = 0; j < N; j++) {
    const a = i * (N + 1) + j, b = a + 1, c = a + N + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const cap = (i, flip) => {
    const base = pos.length / 3;
    for (let j = 0; j < N; j++) { const p = rings[i][j]; pos.push(p.x, p.y, p.z); uv.push(0.5 + 0.5 * Math.cos((j / N) * 6.283), 0.5 + 0.5 * Math.sin((j / N) * 6.283)); }
    pos.push(cents[i].x, cents[i].y, cents[i].z); uv.push(0.5, 0.5);
    for (let j = 0; j < N; j++) {
      const a = base + j, b = base + ((j + 1) % N);
      if (flip) idx.push(base + N, b, a); else idx.push(base + N, a, b);
    }
  };
  if (capStart) cap(0, false);
  if (capEnd) cap(M - 1, true);

  // make sure the surface faces outward (signed volume about the centroid)
  const c = V(0, 0, 0); cents.forEach((p) => c.add(p)); c.multiplyScalar(1 / M);
  let vol = 0;
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k] * 3, b = idx[k + 1] * 3, d = idx[k + 2] * 3;
    const ax = pos[a] - c.x, ay = pos[a + 1] - c.y, az = pos[a + 2] - c.z;
    const bx = pos[b] - c.x, by = pos[b + 1] - c.y, bz = pos[b + 2] - c.z;
    const dx = pos[d] - c.x, dy = pos[d + 1] - c.y, dz = pos[d + 2] - c.z;
    vol += ax * (by * dz - bz * dy) + ay * (bz * dx - bx * dz) + az * (bx * dy - by * dx);
  }
  if (vol < 0) for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; }

  const g = new THREE.BufferGeometry();
  g.setIndex(idx);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  // weld the normals across the UV seam
  const n = g.attributes.normal;
  for (let i = 0; i < M; i++) {
    const a = i * (N + 1), b = a + N;
    const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}

const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

// Superellipse cross-section in the XY plane at depth z (separate top / bottom heights).
export function ring(z, w, hTop, hBot, y0 = 0, e = 2, N = 28, x0 = 0) {
  const pts = [];
  for (let j = 0; j < N; j++) {
    const a = (j / N) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    pts.push(V(x0 + w * spow(c, 2 / e), y0 + (s >= 0 ? hTop : hBot) * spow(s, 2 / e), z));
  }
  return pts;
}

// Airfoil cross-section in the YZ plane at span position x (leading edge toward -Z).
export function airfoil(x, chord, thick, zLE, y0 = 0, N = 22) {
  const pts = [];
  for (let j = 0; j < N; j++) {
    const a = (j / N) * Math.PI * 2, s = (1 - Math.cos(a)) / 2;
    const t = 2.6 * Math.sqrt(s) * (1 - s) + 0.04;
    pts.push(V(x, y0 + Math.sin(a) * 0.5 * thick * t, zLE + chord * s));
  }
  return pts;
}

// Catmull-Rom resample of a table of numeric rows -> n smooth rows.
export function resample(table, n) {
  const out = [], L = table.length - 1;
  for (let k = 0; k < n; k++) {
    const u = (k / (n - 1)) * L, i = Math.min(L - 1, Math.floor(u)), t = u - i;
    const p0 = table[Math.max(0, i - 1)], p1 = table[i], p2 = table[i + 1], p3 = table[Math.min(L, i + 2)];
    out.push(p1.map((_, c) => {
      const a = p0[c], b = p1[c], d = p2[c], e = p3[c];
      return 0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t);
    }));
  }
  return out;
}

export function sampleTable(table, z) {
  if (z <= table[0][0]) return table[0];
  for (let i = 0; i < table.length - 1; i++) {
    const a = table[i], b = table[i + 1];
    if (z <= b[0]) { const t = (z - a[0]) / (b[0] - a[0]); return a.map((v, c) => v + (b[c] - v) * t); }
  }
  return table[table.length - 1];
}

export function tf(geo, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
  const m = new THREE.Matrix4().compose(V(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), V(...s));
  geo.applyMatrix4(m);
  return geo;
}

export function merge(list) {
  const clean = list.map((g) => {
    const o = g.index ? g : g.clone();
    if (!o.index) o.setIndex([...Array(o.attributes.position.count).keys()]);
    for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'uv'].includes(k)) o.deleteAttribute(k);
    return o;
  });
  return mergeGeometries(clean, false);
}

// A straight strut between two points (used for lattice gantries).
export function strut(a, b, t = 0.6) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const g = new THREE.BoxGeometry(t, t, len);
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), d.normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5), q, V(1, 1, 1)));
  return g;
}

// Engine bell (lathe around Z, opening toward +Z).
export function nozzle(r, len, seg = 24) {
  const pr = [[0.86, 0], [1.0, 0.25], [0.95, 0.6], [0.8, 1.0], [0.72, 1.0], [0.8, 0.5], [0.62, 0.08]];
  const g = new THREE.LatheGeometry(pr.map(([x, y]) => new THREE.Vector2(x * r, y * len)), seg);
  g.rotateX(Math.PI / 2);
  return g;
}

// Slim missile body with four fins (nose toward -Z, ~3.2 units long).
export function missileGeometry() {
  const body = resample([[-1.7, 0.01], [-1.3, 0.11], [-0.7, 0.16], [1.1, 0.16], [1.45, 0.11]], 12);
  const parts = [loft(body.map(([z, r]) => ring(z, r, r, r, 0, 2, 10)), { capEnd: true })];
  for (let i = 0; i < 4; i++) {
    const fin = loft([[0.1, 0.9, 0.05, 0.5, 0], [0.48, 0.35, 0.02, 1.0, 0]].map(([x, c, t, z, y]) => airfoil(x, c, t, z, y, 8)), { capEnd: true });
    parts.push(tf(fin, { r: [0, 0, (i * Math.PI) / 2 + Math.PI / 4] }));
  }
  return merge(parts);
}

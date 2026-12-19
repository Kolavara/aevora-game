// Procedural 512x512 PBR texture sets (albedo / normal / roughness+metalness / emissive),
// painted with Canvas 2D and weathered per-pixel with tileable fBm noise.
import * as THREE from 'three';

const S = 512;
let ANISO = 8;

function mulberry(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function fbmField(seed, period = 4, oct = 5) {
  const out = new Float32Array(S * S);
  let amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++) {
    const P = Math.min(256, period << o), R = mulberry(seed * 977 + o * 101), g = new Float32Array(P * P);
    for (let i = 0; i < g.length; i++) g[i] = R();
    const sc = P / S;
    for (let y = 0; y < S; y++) {
      const fy = y * sc, y0 = fy | 0, ty = fy - y0, y1 = (y0 + 1) % P, sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < S; x++) {
        const fx = x * sc, x0 = fx | 0, tx = fx - x0, x1 = (x0 + 1) % P, sx = tx * tx * (3 - 2 * tx);
        const a = g[y0 * P + x0], b = g[y0 * P + x1], c = g[y1 * P + x0], d = g[y1 * P + x1];
        out[y * S + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
    tot += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

function layers(base = '#808080') {
  const mk = (fill) => {
    const c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = fill; x.fillRect(0, 0, S, S);
    return x;
  };
  return { a: mk(base), h: mk('#808080'), r: mk('#999999'), m: mk('#000000'), e: mk('#000000') };
}

const gray = (v) => { const g = Math.round(Math.max(0, Math.min(1, v)) * 255); return `rgb(${g},${g},${g})`; };

// groove / seam drawn on albedo + height
function groove(L, x0, y0, x1, y1, w = 2, depth = 0.25) {
  for (const [c, style, lw] of [[L.a, 'rgba(0,0,0,0.5)', w], [L.h, gray(depth), w + 1]]) {
    c.strokeStyle = style; c.lineWidth = lw; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
  }
  L.a.strokeStyle = 'rgba(255,255,255,0.10)'; L.a.lineWidth = 1;
  L.a.beginPath(); L.a.moveTo(x0 + 1.5, y0 + 1.5); L.a.lineTo(x1 + 1.5, y1 + 1.5); L.a.stroke();
}

function rivet(L, x, y, r = 2) {
  L.h.fillStyle = gray(0.85); L.h.beginPath(); L.h.arc(x, y, r, 0, 7); L.h.fill();
  L.a.fillStyle = 'rgba(0,0,0,0.28)'; L.a.beginPath(); L.a.arc(x + 0.6, y + 0.6, r, 0, 7); L.a.fill();
}

// Weathering pass: dirt streaks, chipped paint down to bare metal, roughness / metalness base.
function weather(L, seed, o = {}) {
  const { chip = 0.5, dirt = 0.3, rough = 0.5, metal = 0.2, chipCol = [150, 153, 160], roughVar = 0.3, rust = 0 } = o;
  const n1 = fbmField(seed, 4, 5), n2 = fbmField(seed + 31, 24, 3);
  const A = L.a.getImageData(0, 0, S, S), H = L.h.getImageData(0, 0, S, S), R = L.r.getImageData(0, 0, S, S), M = L.m.getImageData(0, 0, S, S);
  const a = A.data, h = H.data, r = R.data, m = M.data;
  const thr = chip > 0 ? 0.72 - chip * 0.2 : 9;
  for (let y = 0, i = 0, k = 0; y < S; y++) for (let x = 0; x < S; x++, i += 4, k++) {
    const v = n1[k] * 0.62 + n2[k] * 0.38;
    const streak = n2[(y >> 3) * S + x];
    if (v > thr) {
      const e = Math.min(1, (v - thr) * 14), s = 0.75 + n2[k] * 0.5;
      a[i] += (chipCol[0] * s - a[i]) * e; a[i + 1] += (chipCol[1] * s - a[i + 1]) * e; a[i + 2] += (chipCol[2] * s - a[i + 2]) * e;
      m[i] = m[i + 1] = m[i + 2] = metal * 255 + (255 - metal * 255) * e;
      r[i] = r[i + 1] = r[i + 2] = (rough + (0.3 - rough) * e) * 255;
      const hv = h[i] - 34 * e; h[i] = h[i + 1] = h[i + 2] = hv;
    } else {
      let d = 1 - dirt * (0.55 * streak + 0.45 * (1 - n1[k]));
      a[i] *= d; a[i + 1] *= d; a[i + 2] *= d;
      if (rust > 0) {
        const q = Math.max(0, n1[k] * 0.5 + streak * 0.5 - (0.62 - rust * 0.2)) * 5 * rust;
        const e = Math.min(0.85, q);
        a[i] += (128 - a[i]) * e; a[i + 1] += (62 - a[i + 1]) * e; a[i + 2] += (30 - a[i + 2]) * e;
      }
      m[i] = m[i + 1] = m[i + 2] = metal * 255;
      const rv = (rough + (n1[k] - 0.5) * roughVar + (streak - 0.5) * 0.12) * 255;
      r[i] = r[i + 1] = r[i + 2] = rv;
      const hv = h[i] + (n2[k] - 0.5) * 16; h[i] = h[i + 1] = h[i + 2] = hv;
    }
  }
  L.a.putImageData(A, 0, 0); L.h.putImageData(H, 0, 0); L.r.putImageData(R, 0, 0); L.m.putImageData(M, 0, 0);
}

function tex(canvas, srgb) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = ANISO;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function finish(L, { normal = 2.5, emissive = false } = {}) {
  const hd = L.h.getImageData(0, 0, S, S).data, rd = L.r.getImageData(0, 0, S, S).data, md = L.m.getImageData(0, 0, S, S).data;
  const nc = document.createElement('canvas'), oc = document.createElement('canvas');
  nc.width = nc.height = oc.width = oc.height = S;
  const nx = nc.getContext('2d'), ox = oc.getContext('2d');
  const ni = nx.createImageData(S, S), oi = ox.createImageData(S, S);
  const M = S - 1;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    const dx = ((hd[(y * S + ((x + 1) & M)) * 4] - hd[(y * S + ((x - 1) & M)) * 4]) / 255) * normal;
    const dy = ((hd[(((y + 1) & M) * S + x) * 4] - hd[(((y - 1) & M) * S + x) * 4]) / 255) * normal;
    const inv = 1 / Math.hypot(dx, dy, 1);
    ni.data[i] = (-dx * inv * 0.5 + 0.5) * 255; ni.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255; ni.data[i + 2] = (inv * 0.5 + 0.5) * 255; ni.data[i + 3] = 255;
    oi.data[i] = 255; oi.data[i + 1] = rd[i]; oi.data[i + 2] = md[i]; oi.data[i + 3] = 255;
  }
  nx.putImageData(ni, 0, 0); ox.putImageData(oi, 0, 0);
  const orm = tex(oc, false);
  const set = { map: tex(L.a.canvas, true), normalMap: tex(nc, false), roughnessMap: orm, metalnessMap: orm };
  if (emissive) set.emissiveMap = tex(L.e.canvas, true);
  return set;
}

// ---------------------------------------------------------------- painters

function panelGrid(L, R, cell = 128, riv = true) {
  for (let y = 0; y < S; y += cell) for (let x = 0; x < S; x += cell) {
    L.a.fillStyle = R() < 0.5 ? `rgba(255,255,255,${R() * 0.07})` : `rgba(0,0,0,${R() * 0.1})`;
    L.a.fillRect(x, y, cell, cell);
    if (R() < 0.45) { // sub-panel split
      if (R() < 0.5) groove(L, x + cell / 2, y, x + cell / 2, y + cell, 1.5, 0.32); else groove(L, x, y + cell / 2, x + cell, y + cell / 2, 1.5, 0.32);
    }
    if (R() < 0.3) { // access hatch
      const w = cell * 0.3, hx = x + cell * 0.15 + R() * cell * 0.4, hy = y + cell * 0.15 + R() * cell * 0.4;
      L.h.strokeStyle = gray(0.3); L.h.lineWidth = 2; L.h.strokeRect(hx, hy, w, w * 0.7);
      L.a.strokeStyle = 'rgba(0,0,0,0.4)'; L.a.lineWidth = 1.5; L.a.strokeRect(hx, hy, w, w * 0.7);
    }
  }
  for (let k = 0; k <= S; k += cell) {
    groove(L, k, 0, k, S, 2.5, 0.2); groove(L, 0, k, S, k, 2.5, 0.2);
    if (riv) for (let q = 16; q < S; q += 32) { rivet(L, k + 7, q); rivet(L, q, k + 7); }
  }
}

function paintedMetal(base, seed, o = {}) {
  const L = layers(base), R = mulberry(seed);
  panelGrid(L, R, o.cell || 128);
  weather(L, seed, { chip: 0.5, dirt: 0.35, rough: 0.46, metal: 0.3, ...o });
  return finish(L, { normal: 3 });
}

function gunmetal(seed) {
  const L = layers('#525a66'), R = mulberry(seed);
  for (let i = 0; i < 1400; i++) { // brushed streaks
    const y = R() * S, x = R() * S, w = 40 + R() * 260, l = R() < 0.5;
    L.a.fillStyle = l ? `rgba(255,255,255,${0.02 + R() * 0.05})` : `rgba(0,0,0,${0.03 + R() * 0.07})`;
    L.a.fillRect(x, y, w, 1); if (x + w > S) L.a.fillRect(x - S, y, w, 1);
    L.h.fillStyle = l ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'; L.h.fillRect(x, y, w, 1);
  }
  panelGrid(L, R, 256);
  weather(L, seed, { chip: 0, dirt: 0.28, rough: 0.34, metal: 1, roughVar: 0.22 });
  for (let i = 0; i < 500; i++) { L.r.fillStyle = `rgba(${R() < 0.5 ? '255,255,255' : '0,0,0'},0.1)`; L.r.fillRect(R() * S, R() * S, 60 + R() * 200, 1); }
  return finish(L, { normal: 2.2 });
}

function hazard(seed) {
  const L = layers('#17181b');
  L.a.save(); L.a.translate(S / 2, S / 2); L.a.rotate(-Math.PI / 4); L.a.fillStyle = '#e9b31d';
  const P = S / (4 * Math.SQRT2) * 2; // tileable diagonal period
  for (let x = -S * 1.5; x < S * 1.5; x += P) L.a.fillRect(x, -S * 1.5, P / 2, S * 3);
  L.a.restore();
  weather(L, seed, { chip: 0.55, dirt: 0.4, rough: 0.5, metal: 0.3 });
  return finish(L, { normal: 2 });
}

function vent(seed) {
  const L = layers('#101215');
  for (let y = 0; y < S; y += 32) {
    const g = L.e.createLinearGradient(0, y + 6, 0, y + 26);
    g.addColorStop(0, '#000'); g.addColorStop(0.5, '#ffb04a'); g.addColorStop(1, '#3a0d00');
    L.e.fillStyle = g; L.e.fillRect(10, y + 6, S - 20, 20);
    L.a.fillStyle = '#2b2f36'; L.a.fillRect(0, y, S, 9);
    L.h.fillStyle = gray(0.9); L.h.fillRect(0, y, S, 9);
    L.h.fillStyle = gray(0.2); L.h.fillRect(0, y + 9, S, 23);
  }
  for (let x = 0; x < S; x += 128) { L.a.fillStyle = '#2b2f36'; L.a.fillRect(x, 0, 10, S); L.e.fillStyle = '#000'; L.e.fillRect(x, 0, 10, S); L.h.fillStyle = gray(0.9); L.h.fillRect(x, 0, 10, S); }
  weather(L, seed, { chip: 0, dirt: 0.2, rough: 0.5, metal: 0.9 });
  return finish(L, { emissive: true, normal: 3 });
}

function deck(seed) {
  const L = layers('#6d6a66'), R = mulberry(seed);
  for (let y = 0; y < S; y += 128) for (let x = 0; x < S; x += 128) {
    const steel = R() < 0.16;
    if (steel) {
      L.a.fillStyle = '#5b6067'; L.a.fillRect(x, y, 128, 128);
      L.m.fillStyle = gray(0.85); L.m.fillRect(x, y, 128, 128);
      L.h.strokeStyle = gray(0.72); L.h.lineWidth = 2; // diamond tread
      for (let j = 8; j < 128; j += 16) for (let i = 8; i < 128; i += 16) {
        const f = ((i + j) / 16) % 2 ? 1 : -1;
        L.h.beginPath(); L.h.moveTo(x + i - 4, y + j - 4 * f); L.h.lineTo(x + i + 4, y + j + 4 * f); L.h.stroke();
      }
    } else {
      const v = 100 + R() * 12; L.a.fillStyle = `rgb(${v + 4},${v + 1},${v - 4})`; L.a.fillRect(x, y, 128, 128);
      if (R() < 0.3) { L.a.fillStyle = 'rgba(233,179,29,0.75)'; L.a.fillRect(x + 10, y + 10, 30, 5); L.a.fillRect(x + 10, y + 10, 5, 30); }
    }
  }
  for (let k = 0; k <= S; k += 128) { groove(L, k, 0, k, S, 4, 0.1); groove(L, 0, k, S, k, 4, 0.1); }
  for (let k = 64; k < S; k += 128) { groove(L, k, 0, k, S, 1.2, 0.38); }
  const A = L.a.getImageData(0, 0, S, S), M = L.m.getImageData(0, 0, S, S).data;
  weather(L, seed, { chip: 0, dirt: 0.5, rough: 0.78, metal: 0, roughVar: 0.3 });
  // restore steel plates' metalness / lower roughness after weathering
  const M2 = L.m.getImageData(0, 0, S, S), R2 = L.r.getImageData(0, 0, S, S);
  for (let i = 0; i < M.length; i += 4) if (M[i] > 100) { M2.data[i] = M2.data[i + 1] = M2.data[i + 2] = 215; R2.data[i] = R2.data[i + 1] = R2.data[i + 2] = R2.data[i] * 0.55; }
  L.m.putImageData(M2, 0, 0); L.r.putImageData(R2, 0, 0); void A;
  return finish(L, { normal: 3 });
}

// Office / habitat cladding with window rows (512px = 32 world units, 8 floors).
function wallWindows(seed) {
  const L = layers('#a59f93'), R = mulberry(seed);
  for (let y = 0; y < S; y += 64) groove(L, 0, y, S, y, 2, 0.25);
  for (let x = 0; x < S; x += 128) { L.a.fillStyle = 'rgba(255,255,255,0.08)'; L.a.fillRect(x, 0, 10, S); L.h.fillStyle = gray(0.72); L.h.fillRect(x, 0, 10, S); }
  weather(L, seed, { chip: 0.12, dirt: 0.45, rough: 0.62, metal: 0.1 });
  for (let y = 0; y < S; y += 64) for (let x = 0; x < S; x += 64) {
    const wx = x + 17, wy = y + 14, ww = 40, wh = 36;
    L.a.fillStyle = '#0b1217'; L.a.fillRect(wx, wy, ww, wh);
    L.a.strokeStyle = '#3c4148'; L.a.lineWidth = 2; L.a.strokeRect(wx, wy, ww, wh);
    L.h.fillStyle = gray(0.28); L.h.fillRect(wx, wy, ww, wh);
    L.r.fillStyle = gray(0.24); L.r.fillRect(wx, wy, ww, wh);
    L.m.fillStyle = gray(0.85); L.m.fillRect(wx, wy, ww, wh);
    const q = R();
    if (q < 0.2) {
      const cool = R() < 0.22;
      const g = L.e.createLinearGradient(0, wy, 0, wy + wh);
      g.addColorStop(0, cool ? '#9fe6ff' : '#ffd08a'); g.addColorStop(1, cool ? '#2a7f9c' : '#c9661c');
      L.e.fillStyle = g; L.e.globalAlpha = 0.55 + R() * 0.45; L.e.fillRect(wx + 2, wy + 2, ww - 4, wh - 4); L.e.globalAlpha = 1;
      if (R() < 0.5) { L.e.fillStyle = '#000'; L.e.fillRect(wx + 2, wy + 2, ww - 4, 6 + R() * 14); } // blinds
      L.e.fillStyle = '#000'; L.e.fillRect(wx + ww / 2 - 1, wy, 2, wh);
    }
  }
  return finish(L, { emissive: true, normal: 2.5 });
}

// Corrugated industrial shed wall with hazard skirt, doors and glowing radiator vents.
function wallIndustrial(seed) {
  const L = layers('#96989a'), R = mulberry(seed);
  for (let x = 0; x < S; x += 8) { L.h.fillStyle = gray(0.68); L.h.fillRect(x, 0, 4, S); L.a.fillStyle = 'rgba(0,0,0,0.07)'; L.a.fillRect(x + 4, 0, 4, S); }
  for (let y = 0; y < S; y += 128) groove(L, 0, y, S, y, 3, 0.15);
  for (let x = 0; x < S; x += 256) { L.a.fillStyle = '#5a6068'; L.a.fillRect(x, 0, 12, S); L.h.fillStyle = gray(0.9); L.h.fillRect(x, 0, 12, S); }
  // hazard skirt at ground level
  L.a.save(); L.a.beginPath(); L.a.rect(0, 488, S, 24); L.a.clip();
  for (let x = -32; x < S + 32; x += 32) { L.a.fillStyle = '#e9b31d'; L.a.beginPath(); L.a.moveTo(x, 512); L.a.lineTo(x + 16, 512); L.a.lineTo(x + 40, 488); L.a.lineTo(x + 24, 488); L.a.fill(); L.a.fillStyle = '#17181b'; L.a.beginPath(); L.a.moveTo(x + 16, 512); L.a.lineTo(x + 32, 512); L.a.lineTo(x + 56, 488); L.a.lineTo(x + 40, 488); L.a.fill(); }
  L.a.restore(); L.h.fillStyle = gray(0.5); L.h.fillRect(0, 488, S, 24);
  weather(L, seed, { chip: 0.2, dirt: 0.5, rough: 0.6, metal: 0.55, rust: 0.8 });
  for (const [vx, vy] of [[60, 330], [316, 200], [190, 80]]) { // radiator vents
    L.a.fillStyle = '#14161a'; L.a.fillRect(vx, vy, 84, 34); L.h.fillStyle = gray(0.2); L.h.fillRect(vx, vy, 84, 34);
    L.a.strokeStyle = '#30343b'; L.a.lineWidth = 3; L.a.strokeRect(vx, vy, 84, 34);
    for (let k = 0; k < 4; k++) {
      const g = L.e.createLinearGradient(0, vy + 4 + k * 7, 0, vy + 9 + k * 7);
      g.addColorStop(0, '#ffb65a'); g.addColorStop(1, '#a03505');
      L.e.fillStyle = g; L.e.fillRect(vx + 6, vy + 4 + k * 7, 72, 4);
    }
  }
  L.a.fillStyle = '#23262b'; L.a.fillRect(400, 396, 76, 92); L.h.fillStyle = gray(0.3); L.h.fillRect(400, 396, 76, 92); // door
  L.e.fillStyle = '#7fe6ff'; L.e.fillRect(404, 388, 68, 3);
  void R;
  return finish(L, { emissive: true, normal: 3 });
}

function roof(seed) {
  const L = layers('#3b3f45'), R = mulberry(seed);
  for (let k = 0; k <= S; k += 128) { groove(L, k, 0, k, S, 3, 0.2); groove(L, 0, k, S, k, 3, 0.2); }
  for (let i = 0; i < 14; i++) {
    const x = R() * 440, y = R() * 440, w = 20 + R() * 40;
    L.a.fillStyle = `rgba(${R() < 0.5 ? '120,126,134' : '20,22,26'},0.8)`; L.a.fillRect(x, y, w, w * 0.6);
    L.h.fillStyle = gray(0.85); L.h.fillRect(x, y, w, w * 0.6);
  }
  weather(L, seed, { chip: 0, dirt: 0.5, rough: 0.7, metal: 0.4 });
  return finish(L, { normal: 3 });
}

function checker(seed) {
  const L = layers('#e3dccb');
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if ((x + y) % 2) { L.a.fillStyle = '#b02a20'; L.a.fillRect(x * 64, y * 64, 64, 64); }
  for (let k = 0; k <= S; k += 64) { groove(L, k, 0, k, S, 1.5, 0.3); groove(L, 0, k, S, k, 1.5, 0.3); }
  weather(L, seed, { chip: 0.3, dirt: 0.35, rough: 0.42, metal: 0.25 });
  return finish(L, { normal: 2 });
}

function helipad(seed) {
  const L = layers('#3a3e44'), c = L.a;
  c.strokeStyle = '#e9b31d'; c.lineWidth = 20; c.setLineDash([42, 22]); c.beginPath(); c.arc(256, 256, 236, 0, 7); c.stroke(); c.setLineDash([]);
  c.strokeStyle = '#e8e4d8'; c.lineWidth = 12; c.beginPath(); c.arc(256, 256, 168, 0, 7); c.stroke();
  c.fillStyle = '#e8e4d8'; c.fillRect(186, 170, 34, 172); c.fillRect(292, 170, 34, 172); c.fillRect(186, 239, 140, 34);
  weather(L, seed, { chip: 0, dirt: 0.4, rough: 0.7, metal: 0.1 });
  for (let k = 0; k < 8; k++) { const a = (k / 8) * 6.283; L.e.fillStyle = '#6ff0ff'; L.e.beginPath(); L.e.arc(256 + Math.cos(a) * 205, 256 + Math.sin(a) * 205, 6, 0, 7); L.e.fill(); }
  return finish(L, { emissive: true, normal: 2 });
}

function towerConcrete(seed) {
  const L = layers('#b9b3a7');
  for (let y = 0; y < S; y += 32) groove(L, 0, y, S, y, 1.2, 0.38);
  for (let x = 0; x < S; x += 64) groove(L, x, 0, x, S, 1, 0.42);
  L.a.fillStyle = '#a5281e'; L.a.fillRect(0, 26, S, 34); L.a.fillStyle = '#e6e0d2'; L.a.fillRect(0, 60, S, 12);
  weather(L, seed, { chip: 0.1, dirt: 0.75, rough: 0.8, metal: 0 });
  const g = L.a.createLinearGradient(0, 0, 0, 120); g.addColorStop(0, 'rgba(10,8,6,0.7)'); g.addColorStop(1, 'rgba(10,8,6,0)');
  L.a.fillStyle = g; L.a.fillRect(0, 0, S, 120);
  return finish(L, { normal: 2 });
}

function stack(seed) {
  const L = layers('#e3dccb');
  for (let k = 0; k < 8; k += 2) { L.a.fillStyle = '#b02a20'; L.a.fillRect(0, k * 64, S, 64); }
  for (let y = 0; y < S; y += 64) groove(L, 0, y, S, y, 2, 0.3);
  weather(L, seed, { chip: 0.25, dirt: 0.6, rough: 0.55, metal: 0.3 });
  return finish(L, { normal: 2 });
}

function rock(seed) {
  const L = layers('#6a5f55');
  const n = fbmField(seed, 6, 6), n2 = fbmField(seed + 5, 3, 4);
  const A = L.a.getImageData(0, 0, S, S), H = L.h.getImageData(0, 0, S, S);
  for (let k = 0, i = 0; k < S * S; k++, i += 4) {
    const v = 0.35 + n[k] * 0.9, w = n2[k];
    A.data[i] = (92 + 40 * w) * v; A.data[i + 1] = (78 + 26 * w) * v; A.data[i + 2] = (66 + 10 * w) * v;
    H.data[i] = H.data[i + 1] = H.data[i + 2] = n[k] * 255;
  }
  L.a.putImageData(A, 0, 0); L.h.putImageData(H, 0, 0);
  L.r.fillStyle = gray(0.92); L.r.fillRect(0, 0, S, S);
  return finish(L, { normal: 6 });
}

// soft smoke / glow sprite
function puff() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function rep(set, rx, ry) {
  const out = {};
  for (const k in set) { const t = set[k].clone(); t.repeat.set(rx, ry); t.needsUpdate = true; out[k] = t; }
  out.metalnessMap = out.roughnessMap; // keep the packed texture shared
  return out;
}

// Holographic signage atlas: 8 tall banners (128x512) across the top half, 4 wide boards (512x256) below.
export const SIGN_TALL = 8, SIGN_WIDE = 4;
export function signRect(i) { // -> [u0, v0, uWidth, vHeight]
  if (i < SIGN_TALL) return [i / 8, 0.5, 1 / 8, 0.5];
  const k = i - SIGN_TALL;
  return [(k % 2) * 0.5, k < 2 ? 0.25 : 0, 0.5, 0.25];
}

function signAtlas() {
  const c = document.createElement('canvas'); c.width = c.height = 1024;
  const x = c.getContext('2d'), R = mulberry(4242), F = '"Bahnschrift","DIN Alternate","Segoe UI",sans-serif';
  const COLS = ['#5ff2ff', '#ff4fd8', '#ffb02e', '#9dff4f', '#ff5a3c', '#f4fbff'];
  const neon = (col, blur = 14) => { x.strokeStyle = x.fillStyle = col; x.shadowColor = col; x.shadowBlur = blur; };
  const panel = (px, py, w, h, col) => {
    x.shadowBlur = 0; x.fillStyle = 'rgba(3,9,13,0.8)'; x.beginPath(); x.roundRect(px + 8, py + 8, w - 16, h - 16, 10); x.fill();
    neon(col, 10); x.lineWidth = 3; x.stroke();
    x.globalAlpha = 0.35; x.lineWidth = 1.5; x.beginPath(); x.roundRect(px + 15, py + 15, w - 30, h - 30, 6); x.stroke(); x.globalAlpha = 1;
  };
  // invented angular script drawn on a 3x4 lattice
  const glyph = (gx, gy, s, col) => {
    neon(col); x.lineWidth = Math.max(2.5, s * 0.13); x.lineCap = 'square'; x.lineJoin = 'miter';
    let px = (R() * 3) | 0, py = (R() * 4) | 0;
    x.beginPath(); x.moveTo(gx + (px * s) / 2, gy + (py * s) / 3);
    const n = 3 + ((R() * 3) | 0);
    for (let i = 0; i < n; i++) {
      if (R() < 0.25) { px = (R() * 3) | 0; py = (R() * 4) | 0; x.moveTo(gx + (px * s) / 2, gy + (py * s) / 3); continue; }
      if (R() < 0.5) px = (px + 1 + ((R() * 2) | 0)) % 3; else py = (py + 1 + ((R() * 3) | 0)) % 4;
      x.lineTo(gx + (px * s) / 2, gy + (py * s) / 3);
    }
    x.stroke();
  };
  const icon = (kind, cx, cy, s, col) => {
    neon(col); x.lineWidth = s * 0.11; x.lineJoin = 'round'; x.lineCap = 'round';
    x.beginPath();
    if (kind === 0) { // hazard triangle
      x.moveTo(cx, cy - s); x.lineTo(cx + s, cy + s * 0.8); x.lineTo(cx - s, cy + s * 0.8); x.closePath(); x.stroke();
      x.beginPath(); x.moveTo(cx, cy - s * 0.35); x.lineTo(cx, cy + s * 0.2); x.moveTo(cx, cy + s * 0.48); x.lineTo(cx, cy + s * 0.5); x.stroke();
    } else if (kind === 1) { // gear
      for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283; x.moveTo(cx + Math.cos(a) * s * 0.7, cy + Math.sin(a) * s * 0.7); x.lineTo(cx + Math.cos(a) * s, cy + Math.sin(a) * s); }
      x.stroke(); x.beginPath(); x.arc(cx, cy, s * 0.62, 0, 7); x.stroke(); x.beginPath(); x.arc(cx, cy, s * 0.22, 0, 7); x.stroke();
    } else if (kind === 2) { // jaw: two rows of teeth
      for (const d of [-1, 1]) { x.moveTo(cx - s, cy + d * s * 0.75); for (let i = 0; i <= 6; i++) x.lineTo(cx - s + (i * s) / 3, cy + d * (i % 2 ? s * 0.12 : s * 0.75)); }
      x.stroke();
    } else { // chevrons
      for (let i = -1; i <= 1; i++) { x.moveTo(cx - s * 0.6, cy + i * s * 0.55 - s * 0.3); x.lineTo(cx, cy + i * s * 0.55 + s * 0.15); x.lineTo(cx + s * 0.6, cy + i * s * 0.55 - s * 0.3); }
      x.stroke();
    }
  };
  for (let i = 0; i < SIGN_TALL; i++) {
    const px = i * 128, col = COLS[i % COLS.length], col2 = COLS[(i + 3) % COLS.length];
    panel(px, 0, 128, 512, col);
    icon(i % 4, px + 64, 66, 26, col2);
    for (let g = 0; g < 5; g++) glyph(px + 36, 124 + g * 68, 56, col);
    neon(col2, 6); for (let b = 0; b < 9; b++) x.fillRect(px + 26 + b * 9, 472, R() < 0.5 ? 3 : 6, 16);
  }
  const wide = (k, col, draw) => { const px = (k % 2) * 512, py = 512 + ((k / 2) | 0) * 256; panel(px, py, 512, 256, col); x.save(); x.translate(px, py); draw(); x.restore(); };
  const text = (s, tx, ty, size, col, w = 400) => { neon(col, 16); x.font = `700 ${size}px ${F}`; x.textAlign = 'left'; x.textBaseline = 'alphabetic'; x.fillText(s, tx, ty, w); };
  wide(0, COLS[2], () => { icon(2, 96, 128, 52, COLS[2]); text('AEVORA', 176, 132, 70, '#fff1dc', 300); text('SALVAGE · REFIT · ARMS', 178, 176, 22, COLS[2], 300); });
  wide(1, COLS[0], () => { text('FOUNDRY 7', 40, 118, 82, COLS[0], 430); text('SLAG WORKS // SECTOR 12', 42, 166, 26, '#f4fbff', 430); for (let g = 0; g < 9; g++) glyph(44 + g * 48, 188, 30, COLS[0]); });
  wide(2, COLS[1], () => { text('BREAKER', 40, 112, 76, COLS[1], 300); text('YARD', 40, 196, 76, '#f4fbff', 220); icon(3, 410, 128, 64, COLS[1]); });
  wide(3, COLS[3], () => { icon(1, 92, 128, 50, COLS[3]); for (let g = 0; g < 5; g++) glyph(170 + g * 64, 60, 50, COLS[3]); text('COLD IRON CO.', 172, 198, 40, '#f4fbff', 300); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = ANISO;
  return t;
}

// Builds every texture set, yielding a frame between each so the loader can show real progress.
export async function buildTextures(renderer, onProgress = () => {}) {
  ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const jobs = [
    ['gunmetal', () => gunmetal(11)],
    ['crimson', () => paintedMetal('#8f1b1d', 23, { chip: 0.5, dirt: 0.4, rough: 0.42, metal: 0.35 })],
    ['pirate', () => paintedMetal('#2a2e36', 37, { chip: 0.6, dirt: 0.3, rough: 0.4, metal: 0.7, chipCol: [175, 170, 160] })],
    ['pirateAccent', () => paintedMetal('#d9601a', 41, { chip: 0.6, dirt: 0.4, rough: 0.5, metal: 0.3 })],
    ['pirateAce', () => paintedMetal('#d8d2c2', 43, { chip: 0.5, dirt: 0.45, rough: 0.45, metal: 0.35 })],
    ['craneYellow', () => paintedMetal('#d8a21b', 53, { chip: 0.45, dirt: 0.5, rough: 0.55, metal: 0.4, cell: 256 })],
    ['freighter', () => paintedMetal('#7c858c', 59, { chip: 0.35, dirt: 0.5, rough: 0.5, metal: 0.6 })],
    ['hazard', () => hazard(61)],
    ['vent', () => vent(67)],
    ['deck', () => deck(71)],
    ['wallA', () => wallWindows(79)],
    ['wallB', () => wallIndustrial(83)],
    ['roof', () => roof(89)],
    ['checker', () => checker(97)],
    ['helipad', () => helipad(101)],
    ['tower', () => towerConcrete(103)],
    ['stack', () => stack(107)],
    ['rock', () => rock(109)],
    ['puff', puff],
    ['signs', signAtlas],
  ];
  const out = {};
  for (let i = 0; i < jobs.length; i++) {
    out[jobs[i][0]] = jobs[i][1]();
    onProgress((i + 1) / jobs.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}

// Patch a standard material so UVs come from (instance-scaled) local position: constant texel
// density on every building regardless of how the unit geometry is stretched.
export function worldUV(mat, scale) {
  const s = scale.toFixed(6);
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', /* glsl */ `#include <uv_vertex>
    {
      vec3 wp = position; vec3 org = vec3(0.0);
      #ifdef USE_INSTANCING
        wp *= vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        org = instanceMatrix[3].xyz;
      #endif
      vec3 an = abs(normal);
      vec2 wuv = an.y > 0.6 ? wp.xz : (an.x > an.z ? wp.zy : wp.xy);
      wuv = wuv * ${s};
      if (an.y <= 0.6) wuv += vec2(fract((org.x + org.z) * 0.0137), org.y * ${s});
      #ifdef USE_MAP
        vMapUv = wuv;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv = wuv;
      #endif
      #ifdef USE_ROUGHNESSMAP
        vRoughnessMapUv = wuv;
      #endif
      #ifdef USE_METALNESSMAP
        vMetalnessMapUv = wuv;
      #endif
      #ifdef USE_EMISSIVEMAP
        vEmissiveMapUv = wuv;
      #endif
    }`);
  };
  mat.customProgramCacheKey = () => 'wuv' + s;
  return mat;
}

export function pbr(set, o = {}) {
  return new THREE.MeshStandardMaterial({ ...set, roughness: 1, metalness: 1, ...o });
}

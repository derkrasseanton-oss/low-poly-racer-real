// Selbst gebaute Landschaft: Höhenraster und Bodenfarben aus dem Editor.
// Ein festes Raster (3 m) um den Ursprung, gespeichert als Ausschnitt um die bearbeiteten Stellen.
import { CONFIG } from './config.js';

export const LG = { cell: 3, n: 241, x0: -357 };  // x = x0 + i * cell
export const LAND_BASE = CONFIG.BASE_Y - 0.25;     // ebener Boden im Modus „Selbst bauen“
export const LAND_WATER = CONFIG.BASE_Y - 1.8;     // Wasserspiegel im Modus „Selbst bauen“
export const H_MIN = -14, H_MAX = 30;

/** Bodenarten zum Malen (0 = nicht bemalt = Wiese) */
export const PAINTS = [
  null,
  { id: 1, key: 'meadow', label: 'Grass', color: 0x6fae4b, splat: [1, 0, 0, 0], cover: 1 },
  { id: 2, key: 'flowers', label: 'Flower meadow', color: 0x9cc25a, splat: [1, 0, 0, 0], cover: 1.1, flowers: 0.75 },
  { id: 3, key: 'lawn', label: 'Lawn', color: 0x7fc25c, splat: [1, 0, 0, 0], cover: 0 },
  { id: 4, key: 'dirt', label: 'Dirt', color: 0x7a5a3a, splat: [0, 1, 0, 0], cover: 0.06 },
  { id: 5, key: 'sand', label: 'Sand', color: 0xd8c48a, splat: [0, 0, 0, 1], cover: 0.03 },
  { id: 6, key: 'rock', label: 'Rock', color: 0x8a8680, splat: [0, 0, 1, 0], cover: 0 },
];

const N = LG.n;

// ------------------------------------------------------------ Kodierung (Ausschnitt + Base64)
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** dichte Raster -> kompakte Form { h: {i0,j0,w,d}, p: {...} } (null, wenn leer) */
export function encodeLand(H, P) {
  const box = (test) => {
    let i0 = N, j0 = N, i1 = -1, j1 = -1;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!test(j * N + i)) continue;
      if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j;
    }
    return i1 < 0 ? null : { i0, j0, w: i1 - i0 + 1, hh: j1 - j0 + 1 };
  };
  const out = {};
  const bh = H && box((k) => Math.abs(H[k]) >= 0.025);
  if (bh) {
    const a = new Int16Array(bh.w * bh.hh);
    for (let j = 0; j < bh.hh; j++) for (let i = 0; i < bh.w; i++) a[j * bh.w + i] = Math.round(H[(bh.j0 + j) * N + bh.i0 + i] * 20);
    out.h = { i0: bh.i0, j0: bh.j0, w: bh.w, d: b64(new Uint8Array(a.buffer)) };
  }
  const bp = P && box((k) => P[k] > 0);
  if (bp) {
    const a = new Uint8Array(bp.w * bp.hh);
    for (let j = 0; j < bp.hh; j++) for (let i = 0; i < bp.w; i++) a[j * bp.w + i] = P[(bp.j0 + j) * N + bp.i0 + i];
    out.p = { i0: bp.i0, j0: bp.j0, w: bp.w, d: b64(a) };
  }
  return out.h || out.p ? out : null;
}

/** kompakte Form -> dichte Raster */
export function decodeLand(L) {
  const H = new Float32Array(N * N), P = new Uint8Array(N * N);
  if (!L) return { H, P };
  try {
    if (L.h && L.h.d) {
      const raw = unb64(L.h.d);
      const a = new Int16Array(raw.buffer, 0, raw.length >> 1);
      const w = L.h.w | 0, i0 = L.h.i0 | 0, j0 = L.h.j0 | 0;
      for (let k = 0; k < a.length; k++) {
        const i = i0 + (k % w), j = j0 + Math.floor(k / w);
        if (i >= 0 && j >= 0 && i < N && j < N) H[j * N + i] = Math.max(H_MIN, Math.min(H_MAX, a[k] / 20));
      }
    }
    if (L.p && L.p.d) {
      const a = unb64(L.p.d);
      const w = L.p.w | 0, i0 = L.p.i0 | 0, j0 = L.p.j0 | 0;
      for (let k = 0; k < a.length; k++) {
        const i = i0 + (k % w), j = j0 + Math.floor(k / w);
        if (i >= 0 && j >= 0 && i < N && j < N) P[j * N + i] = a[k] < PAINTS.length ? a[k] : 0;
      }
    }
  } catch { /* defekte Daten ignorieren */ }
  return { H, P };
}

/** Prüft/kürzt die kompakte Form aus fremden Quellen */
export function sanitizeLand(L) {
  if (!L || typeof L !== 'object') return null;
  const part = (q, maxBytes) => {
    if (!q || typeof q.d !== 'string' || q.d.length > maxBytes * 1.4 || !/^[A-Za-z0-9+/=]*$/.test(q.d)) return undefined;
    const w = Math.max(1, Math.min(N, q.w | 0)), i0 = Math.max(0, Math.min(N - 1, q.i0 | 0)), j0 = Math.max(0, Math.min(N - 1, q.j0 | 0));
    return { i0, j0, w, d: q.d };
  };
  const out = { manual: !!L.manual };
  const h = part(L.h, N * N * 2), p = part(L.p, N * N);
  if (h) out.h = h;
  if (p) out.p = p;
  return out;
}

// ------------------------------------------------------------ Abtasten (Spiel)
export class LandField {
  constructor(L) {
    const { H, P } = decodeLand(L);
    this.H = H; this.P = P;
    this.manual = !!(L && L.manual);
    this.any = !!(L && (L.h || L.p));
    this.anyPaint = !!(L && L.p);
  }
  /** Höhenänderung an (x, z), bilinear */
  heightAt(x, z) {
    const fx = (x - LG.x0) / LG.cell, fz = (z - LG.x0) / LG.cell;
    if (fx < 0 || fz < 0 || fx >= N - 1 || fz >= N - 1) return 0;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const H = this.H, k = j * N + i;
    return (H[k] * (1 - u) + H[k + 1] * u) * (1 - v) + (H[k + N] * (1 - u) + H[k + N + 1] * u) * v;
  }
  /** gemalte Bodenart (0 = keine) am nächsten Rasterpunkt */
  paintAt(x, z) {
    const i = Math.round((x - LG.x0) / LG.cell), j = Math.round((z - LG.x0) / LG.cell);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    return this.P[j * N + i];
  }
  /** weiche Splat-Gewichte aus den 4 Nachbarn (Gras, Erde, Fels, Sand) */
  splatAt(x, z, out) {
    out[0] = out[1] = out[2] = out[3] = 0;
    const fx = (x - LG.x0) / LG.cell, fz = (z - LG.x0) / LG.cell;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const w4 = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v];
    const c4 = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]];
    for (let q = 0; q < 4; q++) {
      const [ii, jj] = c4[q];
      const p = ii >= 0 && jj >= 0 && ii < N && jj < N ? this.P[jj * N + ii] : 0;
      const s = (PAINTS[p] || PAINTS[1]).splat;
      for (let c = 0; c < 4; c++) out[c] += s[c] * w4[q];
    }
    return out;
  }
}

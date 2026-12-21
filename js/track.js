import * as THREE from 'three';
import { RNG, clamp, angleDiff } from './util.js';
import { CONFIG } from './config.js';
import { KENNEY } from './kenney.js';
import { ITEM_KINDS } from './props.js';
import { sanitizeLand } from './land.js';

// ------------------------------------------------------------
//  Strecken aus Kenney-Kacheln (wie die GridMap im "Starter Kit Racing")
//  Gerade, 90°-Kurve, Start/Ziel – auf einem Raster zu einem Rundkurs gelegt
// ------------------------------------------------------------

const WALL = CONFIG.WALL;
const HW = CONFIG.HW, TILE = CONFIG.TILE, TS = CONFIG.TS, BASE_Y = CONFIG.BASE_Y;
export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // 0:+x 1:+z 2:-x 3:-z
export const LEVEL_H = 2.0;   // Höhe einer Stufe
/** Beläge: 0 Asphalt, 1 Schlamm, 2 Sand, 3 Wasserdurchfahrt */
export const SURF = { ASPHALT: 0, MUD: 1, SAND: 2, WATER: 3 };
export const WATER_Y = 0.34; // Wassertiefe über der Fahrbahn
export const MAX_LEVEL = 4;
const smooth01 = (f) => (f <= 0 ? 0 : f >= 1 ? 1 : f * f * (3 - 2 * f));

/**
 * Höhenstufen je Kachel -> Stufe an jedem Kachel-Eingang.
 * Ändert sich die Stufe zwischen zwei Kacheln, steigt die Gerade davor (oder danach) an.
 * Kurven bleiben flach, pro Gerade höchstens eine Stufe, Start/Ziel flach.
 */
export function solveLift(tiles, levels) {
  const n = tiles.length;
  const L = (k) => (levels ? (levels[((k % n) + n) % n] | 0) : 0);
  const edges = new Array(n);
  for (let k = 0; k < n; k++) {
    const a = L(k - 1), b = L(k);
    edges[k] = a === b ? b : tiles[(k - 1 + n) % n].type === 'S' ? b : a;
  }
  for (let k = 0; k < n; k++) {
    const e0 = edges[k], e1 = edges[(k + 1) % n];
    if (e0 < 0 || e0 > MAX_LEVEL) return { edges, err: 'Höhe außerhalb des Bereichs.', errK: k };
    if (tiles[k].type === 'C' && e0 !== e1) return { edges, err: 'Kurven können nicht ansteigen – zwischen zwei Höhen braucht es eine Gerade.', errK: k };
    if (Math.abs(e0 - e1) > 1) return { edges, err: 'Zu steil: pro Gerade geht es nur eine Stufe hoch oder runter.', errK: k };
  }
  for (const k of [n - 1, 0]) if (edges[k] !== edges[(k + 1) % n]) return { edges, err: 'Start/Ziel und die Kachel davor müssen flach sein.', errK: k };
  return { edges, err: null };
}

/**
 * Kreuzungen: dieselbe Rasterzelle wird zweimal befahren (unten und oben auf einer Brücke).
 * Erlaubt nur für zwei gerade Kacheln quer zueinander, beide flach, mindestens eine Stufe Höhenunterschied.
 * Rückgabe: { list: [{ key, lo, hi }], err, errK }
 */
export function checkCrossings(tiles, edges) {
  const n = tiles.length;
  const byKey = new Map();
  tiles.forEach((t, k) => { const kk = ckey(t.i, t.j); (byKey.get(kk) || byKey.set(kk, []).get(kk)).push(k); });
  const list = [];
  for (const [kk, ks] of byKey) {
    if (ks.length === 1) continue;
    if (ks.length > 2) return { list, err: 'Eine Kachel darf höchstens zweimal befahren werden (unten und oben).', errK: ks[2] };
    const [a, b] = ks, A = tiles[a], B = tiles[b];
    if (A.type !== 'S' || B.type !== 'S') return { list, err: 'Kreuzungen gehen nur auf geraden Kacheln.', errK: b };
    if (A.dout % 2 === B.dout % 2) return { list, err: 'Die Strecke darf sich nur quer kreuzen, nicht längs überlappen.', errK: b };
    if (!edges) return { list, err: 'Für eine Kreuzung muss eine der beiden Fahrbahnen höher liegen (Brücke).', errK: b };
    const ya = edges[a], yb = edges[b];
    if (ya !== edges[(a + 1) % n] || yb !== edges[(b + 1) % n]) return { list, err: 'Brücke und Unterführung müssen flach sein (nicht auf einer Steigung).', errK: b };
    if (Math.abs(ya - yb) < 1) return { list, err: 'An einer Kreuzung muss eine Fahrbahn mindestens eine Stufe höher liegen.', errK: b };
    if (a === 0 || b === 0 || a === n - 1 || b === n - 1) return { list, err: 'Start/Ziel kann keine Kreuzung sein.', errK: b };
    list.push(ya < yb ? { key: kk, lo: a, hi: b } : { key: kk, lo: b, hi: a });
  }
  return { list, err: null };
}

/** Höhe der Fahrbahn auf Kachel k beim Anteil f (0 = Eingang, 1 = Ausgang) */
function liftAt(edges, k, f) {
  const n = edges.length;
  const e0 = edges[k], e1 = edges[(k + 1) % n];
  return BASE_Y + LEVEL_H * (e0 === e1 ? e0 : e0 + (e1 - e0) * smooth01(f));
}
const ckey = (i, j) => `${i},${j}`;

function dirOf(a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  if (dx === 1) return 0;
  if (dz === 1) return 1;
  if (dx === -1) return 2;
  return 3;
}

/**
 * Bestimmt für jede Zelle Kacheltyp und Drehung.
 * rot = Vielfache von 90° um Y (three.js), passend zu Kenneys Modellen:
 * Gerade verläuft entlang Z, Kurve verbindet die +Z- und die -X-Kante.
 */
export function analyzeCells(cells) {
  const n = cells.length;
  const out = [];
  for (let k = 0; k < n; k++) {
    const prev = cells[(k - 1 + n) % n], cur = cells[k], next = cells[(k + 1) % n];
    const din = dirOf(prev, cur), dout = dirOf(cur, next);
    let type, rot, turn = 0;
    if (din === dout) {
      type = 'S';
      rot = din % 2 === 0 ? 1 : 0;
    } else {
      type = 'C';
      const ein = (din + 2) % 4, eout = dout;
      const p = (eout - ein + 4) % 4 === 1 ? ein : eout;
      rot = (1 - p + 4) % 4;
      turn = (dout - din + 4) % 4 === 1 ? 1 : -1;
    }
    out.push({ k, i: cur[0], j: cur[1], cx: cur[0] * TILE, cz: cur[1] * TILE, din, dout, type, rot, turn });
  }
  return out;
}

/** Mittellinie einer Zelle (ohne Endpunkt) */
function cellPath(t, step) {
  const h = TILE / 2;
  const [dix, diz] = DIRS[t.din], [dox, doz] = DIRS[t.dout];
  const ax = t.cx - dix * h, az = t.cz - diz * h;
  const bx = t.cx + dox * h, bz = t.cz + doz * h;
  const pts = [];
  if (t.type === 'S') {
    const m = Math.ceil(TILE / step);
    for (let q = 0; q < m; q++) { const u = q / m; pts.push([ax + (bx - ax) * u, az + (bz - az) * u]); }
  } else {
    const ox = t.cx + (dox - dix) * h, oz = t.cz + (doz - diz) * h;
    const a0 = Math.atan2(az - oz, ax - ox), a1 = Math.atan2(bz - oz, bx - ox);
    let da = a1 - a0;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const m = Math.ceil((Math.PI / 2) * h / step);
    for (let q = 0; q < m; q++) { const a = a0 + (da * q) / m; pts.push([ox + Math.cos(a) * h, oz + Math.sin(a) * h]); }
  }
  return pts;
}

// ------------------------------------------------------------ Generator
function rectLoop(w, h) {
  const c = [];
  for (let i = 0; i < w; i++) c.push([i, 0]);
  for (let j = 1; j < h; j++) c.push([w - 1, j]);
  for (let i = w - 2; i >= 0; i--) c.push([i, h - 1]);
  for (let j = h - 2; j >= 1; j--) c.push([0, j]);
  return c;
}

/** Schiebt ein gerades Stück seitlich heraus (bleibt ein geschlossener Kurs ohne Kreuzungen) */
function bulge(cells, occ, rng, W, H) {
  const n = cells.length;
  const k = rng.int(0, n - 1);
  const m = rng.int(2, 5);
  if (m >= n - 2) return null;
  const A = [];
  for (let t = 0; t < m; t++) A.push(cells[(k + t) % n]);
  const ex = A[1][0] - A[0][0], ez = A[1][1] - A[0][1];
  for (let t = 2; t < m; t++) if (A[t][0] - A[t - 1][0] !== ex || A[t][1] - A[t - 1][1] !== ez) return null;
  const sg = rng.chance(0.5) ? 1 : -1;
  const dx = -ez * sg, dz = ex * sg;
  const B = A.map(([i, j]) => [i + dx, j + dz]);
  for (const [i, j] of B) {
    if (i < 0 || j < 0 || i >= W || j >= H) return null;
    if (occ.has(ckey(i, j))) return null;
  }
  const rot = cells.slice(k).concat(cells.slice(0, k));
  const out = [rot[0], ...B, ...rot.slice(m - 1)];
  for (let t = 1; t < m - 1; t++) occ.delete(ckey(A[t][0], A[t][1]));
  for (const [i, j] of B) occ.add(ckey(i, j));
  return out;
}

function straightRuns(tiles) {
  const n = tiles.length;
  let s0 = tiles.findIndex((t) => t.type === 'C');
  if (s0 < 0) return [];
  const runs = [];
  let cur = null;
  for (let q = 1; q <= n; q++) {
    const k = (s0 + q) % n;
    if (tiles[k].type === 'S') {
      if (!cur) cur = { start: k, len: 0 };
      cur.len++;
    } else if (cur) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  return runs;
}

function finalize(cells, seed) {
  const n = cells.length;
  if (n < 20 || n > 44) return null;
  const tiles = analyzeCells(cells);
  let maxC = 0, cur = 0, corners = 0;
  for (let q = 0; q < n * 2; q++) {
    if (tiles[q % n].type === 'C') { cur++; maxC = Math.max(maxC, cur); } else cur = 0;
  }
  if (maxC > 4) return null;
  for (const t of tiles) if (t.type === 'C') corners++;
  if (corners < 6 && n > 18) return null; // nur Rechteck ist zu langweilig
  const occ = new Set(cells.map((c) => ckey(c[0], c[1])));
  const runs = straightRuns(tiles).sort((a, b) => b.len - a.len);
  let fin = -1;
  for (const r of runs) {
    if (r.len < 3) break;
    const cand = [];
    for (let q = 2; q < r.len; q++) cand.push(q);
    cand.sort((a, b) => Math.abs(a - 3) - Math.abs(b - 3));
    for (const q of cand) {
      const t = tiles[(r.start + q) % n];
      const [fx, fz] = DIRS[t.dout];
      // Torbogen ragt seitlich über die Kachel -> Nachbarzellen müssen frei sein
      if (occ.has(ckey(t.i + fz, t.j - fx)) || occ.has(ckey(t.i - fz, t.j + fx))) continue;
      fin = t.k;
      break;
    }
    if (fin >= 0) break;
  }
  if (fin < 0) return null;
  let C = cells.slice(fin).concat(cells.slice(0, fin));
  // zentrieren
  let mi = Infinity, ma = -Infinity, mj = Infinity, mb = -Infinity;
  for (const [i, j] of C) { mi = Math.min(mi, i); ma = Math.max(ma, i); mj = Math.min(mj, j); mb = Math.max(mb, j); }
  const oi = Math.round((mi + ma) / 2), oj = Math.round((mj + mb) / 2);
  C = C.map(([i, j]) => [i - oi, j - oj]);
  return makeLayout(C, seed, new RNG((seed * 131 + 7) >>> 0));
}

/** Zusätze: Bodenwellen, Zelte, Tribünenseite */
function makeLayout(cells, seed, rng, preset = {}) {
  const tiles = analyzeCells(cells);
  const n = cells.length;
  const occ = new Set(cells.map((c) => ckey(c[0], c[1])));
  const t0 = tiles[0];
  const [fx, fz] = DIRS[t0.dout];
  const nx = fz, nz = -fx; // Normale nach links (wie bei den Streckenpunkten)
  // Tribüne: Seite, auf der neben Start/Ziel drei Zellen frei sind
  let stand = 0;
  for (const side of rng.chance(0.5) ? [1, -1] : [-1, 1]) {
    let ok = true;
    for (const k of [n - 1, 0, 1]) {
      const t = tiles[k];
      if (occ.has(ckey(t.i + nx * side, t.j + nz * side))) ok = false;
    }
    if (ok) { stand = side; break; }
  }
  const blocked = new Set(occ);
  for (const side of [1, -1]) blocked.add(ckey(t0.i + nx * side, t0.j + nz * side));
  if (stand) for (const k of [n - 1, 0, 1]) blocked.add(ckey(tiles[k].i + nx * stand, tiles[k].j + nz * stand));

  // Zelte (Kenney "decoration-tents") neben der Strecke, bevorzugt nahe Start/Ziel
  let deco = preset.deco || null;
  if (!deco) {
    deco = [];
    const want = rng.int(1, 3);
    const order = [];
    for (let q = 2; q < n - 1; q++) order.push(q);
    order.sort((a, b) => Math.min(a, n - a) - Math.min(b, n - b) + (rng.next() - 0.5) * 6);
    for (const q of order) {
      if (deco.length >= want) break;
      const t = tiles[q];
      const opts = [0, 1, 2, 3].map((d) => [t.i + DIRS[d][0], t.j + DIRS[d][1]]).filter(([i, j]) => !blocked.has(ckey(i, j)));
      if (!opts.length) continue;
      const [i, j] = rng.pick(opts);
      deco.push([i, j, rng.int(0, 3)]);
      blocked.add(ckey(i, j));
      for (const [di, dj] of DIRS) blocked.add(ckey(i + di, j + dj));
    }
  }
  // Höhe: ein oder zwei erhöhte Abschnitte mit Steigungen auf Geraden
  let lift = preset.lift || null;
  if (!lift && seed && n >= 14 && rng.chance(0.7)) lift = autoLift(tiles, rng);
  const slope = new Set();
  if (lift) { const sl = solveLift(tiles, lift); if (sl.err) lift = null; else for (let k = 0; k < n; k++) if (sl.edges[k] !== sl.edges[(k + 1) % n]) slope.add(k); }
  // Sprungschanze auf einer langen Geraden (Landung auf gerader Strecke)
  let ramps = preset.ramps || null;
  if (!ramps) {
    ramps = [];
    const cand = [];
    for (let k = 3; k < n - 3; k++) {
      if ([k - 1, k, k + 1, k + 2].every((q) => tiles[q % n].type === 'S' && !slope.has(q % n))) cand.push(k);
    }
    // bevorzugt mit langer Landezone
    const long = cand.filter((k) => tiles[(k + 2) % n].type === 'S');
    if (cand.length && rng.chance(0.7)) ramps.push([rng.pick(long.length ? long : cand)]);
  }
  const rampSet = new Set(ramps.map(([k]) => k));
  // Bodenwellen (Kenney "track-bump") auf einigen Geraden
  let bumps = preset.bumps || null;
  if (!bumps) {
    bumps = [];
    const cand = [];
    for (let k = 3; k < n - 3; k++) if (tiles[k].type === 'S' && !slope.has(k) && !rampSet.has(k) && !rampSet.has(k - 1)) cand.push(k);
    const nb = Math.min(cand.length, rng.int(0, 3));
    for (let b = 0; b < nb; b++) {
      const k = cand.splice(rng.int(0, cand.length - 1), 1)[0];
      bumps.push([k, Math.round(rng.range(1.5, 2.3) * (rng.chance(0.5) ? 1 : -1) * 10) / 10]);
    }
  }
  const out = { v: 2, seed, cells, bumps, deco, stand, ramps };
  if (lift) out.lift = lift;
  return out;
}

/** Zufällige erhöhte Abschnitte, die mit Geraden erreichbar sind */
function autoLift(tiles, rng) {
  const n = tiles.length;
  const levels = new Array(n).fill(0);
  let made = 0;
  const want = n > 30 && rng.chance(0.5) ? 2 : 1;
  for (let attempt = 0; attempt < 80 && made < want; attempt++) {
    const len = rng.int(3, Math.min(16, n - 9));
    const a = rng.int(3, n - 4 - len);
    const b = a + len - 1;
    if (levels.slice(Math.max(0, a - 2), Math.min(n, b + 3)).some((v) => v > 0)) continue;
    const trial = levels.slice();
    for (let k = a; k <= b; k++) trial[k] = 1;
    // bei langen Abschnitten in der Mitte noch eine Stufe höher
    if (len >= 9 && rng.chance(0.45)) for (let k = a + 3; k <= b - 3; k++) trial[k] = 2;
    if (solveLift(tiles, trial).err) continue;
    for (let k = 0; k < n; k++) levels[k] = trial[k];
    made++;
  }
  return made ? levels : null;
}

const PROP_KINDS = new Set(ITEM_KINDS);
const num = (v, lo, hi, d = 0) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; };

/**
 * Prüft ein (z. B. per Netzwerk oder Import erhaltenes) Layout und gibt eine bereinigte Kopie zurück – oder null.
 * Ein gültiger Kurs ist ein geschlossener Weg benachbarter Rasterzellen, der auf einer Geraden beginnt (Start/Ziel).
 */
export function sanitizeLayout(L) {
  if (!L || typeof L !== 'object' || !Array.isArray(L.cells)) return null;
  const n = L.cells.length;
  if (n < 6 || n > 400) return null;
  const cells = [];
  const seen = new Set();
  let twice = 0;
  for (const c of L.cells) {
    if (!Array.isArray(c) || !Number.isInteger(c[0]) || !Number.isInteger(c[1]) || Math.abs(c[0]) > 300 || Math.abs(c[1]) > 300) return null;
    const k = ckey(c[0], c[1]);
    if (seen.has(k)) twice++;
    seen.add(k);
    cells.push([c[0], c[1]]);
  }
  for (let k = 0; k < n; k++) {
    const a = cells[k], b = cells[(k + 1) % n];
    if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1) return null;
  }
  const tiles = analyzeCells(cells);
  if (tiles[0].type !== 'S') return null;
  const idx = (k) => Number.isInteger(k) && k >= 0 && k < n;
  const arr = (a, max) => (Array.isArray(a) ? a.slice(0, max) : []);
  const out = {
    v: 2, seed: 0, custom: true, name: String(L.name || 'Eigene Strecke').replace(/[<>]/g, '').slice(0, 24),
    cells,
    bumps: arr(L.bumps, 40).filter((b) => Array.isArray(b) && idx(b[0]) && tiles[b[0]].type === 'S').map((b) => [b[0], num(b[1], -2.6, 2.6)]),
    ramps: arr(L.ramps, 40).filter((b) => Array.isArray(b) && idx(b[0]) && tiles[b[0]].type === 'S' && b[0] !== 0).map((b) => [b[0]]),
    deco: arr(L.deco, 60).filter((d) => Array.isArray(d) && Number.isInteger(d[0]) && Number.isInteger(d[1]) && !seen.has(ckey(d[0], d[1]))).map((d) => [d[0], d[1], (d[2] | 0) & 3]),
    props: arr(L.props, 1500).filter((p) => Array.isArray(p) && PROP_KINDS.has(p[0])).map((p) => [p[0], num(p[1], -3000, 3000), num(p[2], -3000, 3000), num(p[3], -7, 7), num(p[4], 0.5, 4, 1)]),
    hills: arr(L.hills, 80).filter((h) => Array.isArray(h)).map((h) => [num(h[0], -3000, 3000), num(h[1], -3000, 3000), num(h[2], 3, 80, 12), num(h[3], -20, 30, 4)]),
    nature: num(L.nature, 0, 1.6, 1),
    hilly: num(L.hilly, 0, 2.5, 1),
    alley: num(L.alley, 0, 1, 1),
    stand: 0,
  };
  const land = sanitizeLand(L.land);
  if (land && (land.manual || land.h || land.p)) out.land = land;
  if (Array.isArray(L.surf) && L.surf.length === n) {
    const sf = L.surf.map((v) => Math.max(0, Math.min(3, Math.round(Number(v) || 0))));
    if (sf.some((v) => v > 0)) out.surf = sf;
  }
  if (Array.isArray(L.lift) && L.lift.length === n) {
    const lv = L.lift.map((v) => Math.max(0, Math.min(MAX_LEVEL, Math.round(Number(v) || 0))));
    if (lv.some((v) => v > 0) && !solveLift(tiles, lv).err) out.lift = lv;
  }
  if (twice) {
    // Kreuzungen (Brücken) prüfen; keine Schanzen, Bodenwellen, Boost-Felder oder Furten darauf
    const cr = checkCrossings(tiles, out.lift ? solveLift(tiles, out.lift).edges : null);
    if (cr.err) return null;
    const busy = new Set(cr.list.flatMap((c) => [c.lo, c.hi]));
    out.bumps = out.bumps.filter((b) => !busy.has(b[0]));
    out.ramps = out.ramps.filter((b) => !busy.has(b[0]));
    if (out.surf) out.surf = out.surf.map((v, k) => (busy.has(k) && v === SURF.WATER ? SURF.SAND : v));
  }
  if (L.cliffs) out.cliffs = 1;
  if (L.coastA != null && Number.isFinite(Number(L.coastA))) out.coastA = num(L.coastA, -7, 7);
  if (L.rail && Array.isArray(L.rail.pts) && L.rail.pts.length >= 2) {
    const pts = L.rail.pts.slice(0, 24).filter((p) => Array.isArray(p)).map((p) => [num(p[0], -3000, 3000), num(p[1], -3000, 3000)]);
    if (pts.length >= 2) out.rail = { pts, y: num(L.rail.y, -10, 40, 6) };
  }
  if (typeof L.mapId === 'string' && /^[a-z0-9-]{1,24}$/.test(L.mapId)) out.mapId = L.mapId;
  if (Array.isArray(L.pads)) out.pads = arr(L.pads, 40).filter((b) => Array.isArray(b) && idx(b[0]) && tiles[b[0]].type === 'S').map((b) => [b[0], num(b[1], -2.6, 2.6)]);
  if (twice && out.pads) { const cr = checkCrossings(tiles, out.lift ? solveLift(tiles, out.lift).edges : null); const busy = new Set(cr.list.flatMap((c) => [c.lo, c.hi])); out.pads = out.pads.filter((b) => !busy.has(b[0])); }
  return out;
}

const KENNEY_CELLS = [
  [0, 0], [0, 1], [0, 2], [-1, 2], [-2, 2], [-2, 1], [-2, 0], [-2, -1],
  [-3, -1], [-3, -2], [-3, -3], [-2, -3], [-1, -3], [0, -3], [0, -2], [0, -1],
];

/** Der Original-Kurs aus Kenneys Starter Kit */
export function kenneyLayout() {
  const cells = KENNEY_CELLS.map(([i, j]) => [i + 1, j]);
  return makeLayout(cells, 0, new RNG(5), { deco: [[-3, -2, 2], [0, -4, 3], [0, 1, 3]], bumps: [[11, 1.8]], ramps: [] });
}

export function generateLayout(seed) {
  seed = Math.floor(Number(seed) || 0) >>> 0;
  if (seed === 0) return kenneyLayout();
  const rng = new RNG((seed * 7919 + 13) >>> 0);
  for (let attempt = 0; attempt < 600; attempt++) {
    const W = rng.int(7, 11), H = rng.int(6, 9);
    const w0 = rng.int(4, Math.min(7, W - 1)), h0 = rng.int(3, Math.min(6, H - 1));
    const ox = rng.int(0, W - w0), oz = rng.int(0, H - h0);
    let cells = rectLoop(w0, h0).map(([i, j]) => [i + ox, j + oz]);
    const occ = new Set(cells.map((c) => ckey(c[0], c[1])));
    const moves = rng.int(4, 13);
    let made = 0;
    for (let t = 0; t < 120 && made < moves; t++) {
      const res = bulge(cells, occ, rng, W, H);
      if (res) { cells = res; made++; }
    }
    if (made < 2) continue;
    if (rng.chance(0.5)) cells.reverse();
    const lay = finalize(cells, seed);
    if (lay) { lay.attempt = attempt; return lay; }
  }
  const k = kenneyLayout();
  k.seed = seed;
  return k;
}

// ------------------------------------------------------------ Streckenpunkte
/** Dichte Punkte entlang der Mittellinie, s = 0 in der Mitte der Start/Ziel-Kachel */
export function buildSamples(layout, edges = null) {
  const tiles = analyzeCells(layout.cells);
  const P = [];
  const tileStart = [];
  tiles.forEach((t, k) => {
    const pts = cellPath(t, 0.1);
    tileStart.push(P.length);
    pts.forEach((p, q) => { p[2] = edges ? liftAt(edges, k, q / pts.length) : BASE_Y; p[3] = k; P.push(p); });
  });
  const m = P.length;
  const cum = new Float64Array(m + 1);
  for (let i = 1; i <= m; i++) {
    const a = P[i - 1], b = P[i % m];
    cum[i] = cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const L = cum[m];
  const n = Math.max(16, Math.round(L / CONFIG.SPACING));
  const sp = L / n;
  const px = new Float32Array(n), pz = new Float32Array(n), py = new Float32Array(n);
  const tileOf = new Int16Array(n);
  // Mitte jeder Kachel als Streckenposition s (s = 0 in der Mitte der Start/Ziel-Kachel)
  const tileMidS = tiles.map((t, k) => {
    const a = cum[tileStart[k]], b = k + 1 < tiles.length ? cum[tileStart[k + 1]] : L;
    return (((a + b) / 2 - TILE / 2) % L + L) % L;
  });
  const tx = new Float32Array(n), tz = new Float32Array(n), nx = new Float32Array(n), nz = new Float32Array(n);
  const s = new Float32Array(n), head = new Float32Array(n), curv = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const u = (TILE / 2 + k * sp) % L;
    let lo = 0, hi = m - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= u) lo = mid; else hi = mid - 1; }
    const a = P[lo], b = P[(lo + 1) % m];
    const seg = cum[lo + 1] - cum[lo];
    const f = seg > 0 ? (u - cum[lo]) / seg : 0;
    px[k] = a[0] + (b[0] - a[0]) * f;
    pz[k] = a[1] + (b[1] - a[1]) * f;
    py[k] = a[2] + ((lo + 1 === m ? P[0][2] : b[2]) - a[2]) * f;
    tileOf[k] = a[3];
    s[k] = k * sp;
  }
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const dx = px[b] - px[a], dz = pz[b] - pz[a];
    const d = Math.hypot(dx, dz) || 1;
    tx[i] = dx / d; tz[i] = dz / d;
    nx[i] = tz[i]; nz[i] = -tx[i];          // Normale nach links
    head[i] = Math.atan2(tx[i], tz[i]);
  }
  for (let i = 0; i < n; i++) curv[i] = angleDiff(head[(i - 2 + n) % n], head[(i + 2) % n]) / (4 * sp);
  return { n, px, pz, py, tx, tz, nx, nz, s, head, curv, length: L, tileOf, tileMidS };
}

// ------------------------------------------------------------
//  Strecke: Abfragen für Physik, KI und Deko
// ------------------------------------------------------------
export class Track {
  constructor(layout) {
    this.layout = layout;
    this.tiles = analyzeCells(layout.cells);
    const lift = Array.isArray(layout.lift) && layout.lift.length === this.tiles.length ? solveLift(this.tiles, layout.lift) : null;
    this.edges = lift && !lift.err ? lift.edges : new Array(this.tiles.length).fill(0);
    this.hasLift = this.edges.some((e) => e > 0);
    Object.assign(this, buildSamples(layout, this.edges));
    // Kreuzungen (Brücken): Zelle -> untere/obere Kachel; cellIndex zeigt auf die untere
    this.crossings = new Map();
    this.bridgeK = new Set();
    this.underK = new Set();
    if (this.tiles.length !== new Set(layout.cells.map((c) => ckey(c[0], c[1]))).size) {
      const cr = checkCrossings(this.tiles, this.edges);
      for (const c of cr.list) { this.crossings.set(c.key, c); this.bridgeK.add(c.hi); this.underK.add(c.lo); }
    }
    this.cellIndex = new Map();
    this.tiles.forEach((t, k) => { const kk = ckey(t.i, t.j); if (!this.cellIndex.has(kk) || this.underK.has(k)) this.cellIndex.set(kk, k); });
    // Beläge (Wasser nur auf flachen Kacheln am Boden)
    const sf = Array.isArray(layout.surf) && layout.surf.length === this.tiles.length ? layout.surf : null;
    this.surf = this.tiles.map((t, k) => {
      const v = sf ? sf[k] | 0 : 0;
      if (v === SURF.WATER && (this.edges[k] !== 0 || this.edges[(k + 1) % this.tiles.length] !== 0)) return SURF.SAND;
      return v;
    });
    this.hasSoft = this.surf.some((v) => v === SURF.MUD || v === SURF.SAND);
    this.hasWater = this.surf.some((v) => v === SURF.WATER);
    this.occ = new Set(layout.cells.map((c) => ckey(c[0], c[1])));
    this.hw = HW;
    this.curvS = smoothArr(this.curv, 2);
    this.curvWide = smoothArr(this.curv, 7);
    this.computeSafeSpeed();
    this.computeRacingLine();
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const t of this.tiles) {
      minX = Math.min(minX, t.cx - TILE / 2); maxX = Math.max(maxX, t.cx + TILE / 2);
      minZ = Math.min(minZ, t.cz - TILE / 2); maxZ = Math.max(maxZ, t.cz + TILE / 2);
    }
    this.bounds = { minX, maxX, minZ, maxZ };
    this.boostPads = [];
    this.standSide = layout.stand || 0;
    this.deco = (layout.deco || []).map(([i, j, r]) => ({ i, j, rot: r, cx: i * TILE, cz: j * TILE }));
    const tmp = {};
    this.ramps = (layout.ramps || []).filter(([k]) => this.tiles[k] && this.tiles[k].type === 'S').map(([k]) => {
      const t = this.tiles[k];
      const [fx, fz] = DIRS[t.dout];
      return { k, cx: t.cx, cz: t.cz, y: this.tileY(k, 0.5), fx, fz, a0: -2.1 * TS / 0.9, a1: 1.6 * TS / 0.9, h: 0.85, hw: HW - 0.15, s: this.tileMidS[k] };
    }).filter((r) => !this.isSlope(r.k) && this.surf[r.k] !== SURF.WATER);
    this.props = (layout.props || []).filter((p) => Array.isArray(p) && p.length >= 3);
    this.hills = (layout.hills || []).filter((p) => Array.isArray(p) && p.length >= 4);
    this.bumps = (layout.bumps || []).filter(([k]) => this.tiles[k]).map(([k, lat]) => {
      const t = this.tiles[k];
      const [fx, fz] = DIRS[t.dout];
      const x = t.cx + fz * lat, z = t.cz - fx * lat;
      return { k, x, z, y: this.tileY(k, 0.5), lat, s: this.tileMidS[k], r: 1.69 * TS, h: 0.587 * TS };
    }).filter((b) => !this.isSlope(b.k) && this.surf[b.k] !== SURF.WATER);
  }

  /** Kachel unter (x,z); an Kreuzungen die zum Streckenpunkt i passende (oder die zur Höhe y nächste) */
  tileAt(x, z, i = -1, y = null) {
    const kk = ckey(Math.round(x / TILE), Math.round(z / TILE));
    const k = this.cellIndex.get(kk);
    if (k == null || !this.crossings.size) return k;
    const c = this.crossings.get(kk);
    if (!c) return k;
    if (i >= 0) { const t = this.tileOf[i]; if (t === c.lo || t === c.hi) return t; }
    if (y != null) return Math.abs(y - this.tileY(c.hi, 0)) < Math.abs(y - this.tileY(c.lo, 0)) ? c.hi : c.lo;
    return c.lo;
  }

  /** Belag unter (x,z) */
  surfAt(x, z, i = -1) {
    const k = this.tileAt(x, z, i);
    return k == null ? 0 : this.surf[k];
  }

  /** Steigt die Kachel k an? */
  isSlope(k) { const n = this.edges.length; return this.edges[k] !== this.edges[(k + 1) % n]; }
  /** Fahrbahnhöhe der Kachel k beim Anteil f */
  tileY(k, f) { return liftAt(this.edges, k, f); }
  /** Höhe einer Kachel an einem Weltpunkt (auch außerhalb der Fahrbahn, z. B. Kurvenecke) */
  tileYAt(k, x, z) {
    const t = this.tiles[k];
    if (!this.isSlope(k)) return liftAt(this.edges, k, 0);
    const [dx, dz] = DIRS[t.dout];
    const f = ((x - t.cx) * dx + (z - t.cz) * dz) / TILE + 0.5;
    return liftAt(this.edges, k, f);
  }
  /** Bodenhöhe: auf einer Streckenkachel deren Höhe, sonst fallback */
  groundAt(x, z, fallback = BASE_Y, y = null) {
    const k = this.tileAt(x, z, -1, y);
    return k == null ? fallback : this.tileYAt(k, x, z);
  }

  /** liegt (x,z) auf einer Streckenkachel? */
  occAt(x, z) { return this.occ.has(ckey(Math.round(x / TILE), Math.round(z / TILE))); }
  cellFree(i, j) { return !this.occ.has(ckey(i, j)); }

  /** Höhe der Fahrbahn über BASE_Y durch Sprungschanzen */
  rampAt(x, z) {
    let h = 0;
    for (const r of this.ramps) {
      const dx = x - r.cx, dz = z - r.cz;
      const al = dx * r.fx + dz * r.fz;
      if (al < r.a0 || al > r.a1) continue;
      const lat = dx * r.fz - dz * r.fx;
      if (Math.abs(lat) > r.hw) continue;
      h = Math.max(h, r.h * (al - r.a0) / (r.a1 - r.a0));
    }
    return h;
  }

  /** Höhe einer Bodenwelle an (x,z) */
  bumpAt(x, z) {
    let h = 0;
    for (const b of this.bumps) {
      const dx = x - b.x, dz = z - b.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= b.r * b.r) continue;
      const d = Math.sqrt(d2) / b.r;
      const v = d < 0.36 ? 1 : 1 - (d - 0.36) / 0.64;
      h = Math.max(h, b.h * v * v * (3 - 2 * v));
    }
    return h;
  }

  computeSafeSpeed(aLat = 52, aBrake = 30, vCap = 26) {
    const n = this.n;
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let k = 0;
      for (let j = -2; j <= 4; j++) k = Math.max(k, Math.abs(this.curvS[(i + j + n) % n]));
      v[i] = Math.min(vCap, Math.sqrt(aLat / Math.max(k, 1e-4)));
    }
    for (let pass = 0; pass < 3; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const nxt = v[(i + 1) % n];
        v[i] = Math.min(v[i], Math.sqrt(nxt * nxt + 2 * aBrake * CONFIG.SPACING));
      }
    }
    this.safeSpeed = v;
  }

  /** Ideallinie: vor der Kurve außen, am Scheitel innen, danach wieder außen */
  computeRacingLine() {
    const n = this.n, c = this.curvWide;
    const D = 7;
    const off = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const now = c[i], pre = c[(i + D) % n], post = c[(i - D + n) % n];
      off[i] = clamp((now - 0.55 * (pre + post)) * 15, -1, 1) * (HW - 1.35);
    }
    this.racing = smoothArr(off, 3);
  }

  /**
   * Projiziert (x,z) auf die Strecke. hint = letzter bekannter Index (lokale Suche).
   * y = Höhe des Objekts: entscheidet bei der globalen Suche, ob Brücke oder Unterführung gemeint ist.
   */
  project(x, z, hint, out, y = null) {
    const n = this.n, px = this.px, pz = this.pz, py = this.py;
    let best = 0, bd = Infinity;
    if (hint != null && hint >= 0) {
      for (let k = -18; k <= 18; k++) {
        const i = (hint + k + n) % n;
        const dx = x - px[i], dz = z - pz[i];
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = i; }
      }
      // weit weg vom letzten Punkt (z. B. zurückgesetzt): global suchen
      if (bd > 64) hint = -1;
    }
    if (hint == null || hint < 0) {
      bd = Infinity;
      const wy = y != null && this.crossings.size ? 6 : 0;
      for (let i = 0; i < n; i++) {
        const dx = x - px[i], dz = z - pz[i];
        let d = dx * dx + dz * dz;
        if (wy) { const dy = py[i] - y; d += dy * dy * wy; }
        if (d < bd) { bd = d; best = i; }
      }
    }
    let i0 = best, i1 = (best + 1) % n;
    let ax = px[i1] - px[i0], az = pz[i1] - pz[i0];
    let t = ((x - px[i0]) * ax + (z - pz[i0]) * az) / (ax * ax + az * az || 1);
    if (t < 0) {
      i1 = i0; i0 = (best - 1 + n) % n;
      ax = px[i1] - px[i0]; az = pz[i1] - pz[i0];
      t = ((x - px[i0]) * ax + (z - pz[i0]) * az) / (ax * ax + az * az || 1);
    }
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = px[i0] + ax * t, cz = pz[i0] + az * t;
    let nnx = this.nx[i0] + (this.nx[i1] - this.nx[i0]) * t;
    let nnz = this.nz[i0] + (this.nz[i1] - this.nz[i0]) * t;
    const nl = Math.hypot(nnx, nnz) || 1;
    nnx /= nl; nnz /= nl;
    out.i = best; out.i0 = i0; out.t = t;
    out.lat = (x - cx) * nnx + (z - cz) * nnz;
    const s0 = this.s[i0], s1 = i1 === 0 ? this.length : this.s[i1];
    out.s = s0 + (s1 - s0) * t;
    out.y = this.py[i0] + (this.py[i1] - this.py[i0]) * t;
    out.slope = (this.py[i1] - this.py[i0]) / ((s1 - s0) || 1);
    out.nx = nnx; out.nz = nnz; out.tx = -nnz; out.tz = nnx;
    out.cx = cx; out.cz = cz;
    return out;
  }

  pointAt(s, out = {}) {
    const L = this.length, n = this.n;
    s = ((s % L) + L) % L;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.s[mid] <= s) lo = mid; else hi = mid - 1;
    }
    const i0 = lo, i1 = (lo + 1) % n;
    const s0 = this.s[i0], s1 = i1 === 0 ? L : this.s[i1];
    const t = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
    out.x = this.px[i0] + (this.px[i1] - this.px[i0]) * t;
    out.z = this.pz[i0] + (this.pz[i1] - this.pz[i0]) * t;
    out.y = this.py[i0] + (this.py[i1] - this.py[i0]) * t;
    let nnx = this.nx[i0] + (this.nx[i1] - this.nx[i0]) * t, nnz = this.nz[i0] + (this.nz[i1] - this.nz[i0]) * t;
    const nl = Math.hypot(nnx, nnz) || 1;
    out.nx = nnx / nl; out.nz = nnz / nl; out.tx = -out.nz; out.tz = out.nx;
    out.i = i0; out.t = t; out.s = s;
    out.h = Math.atan2(out.tx, out.tz);
    return out;
  }

  /** Startplatz k (0 = Pole Position) */
  gridSlot(k) {
    const row = Math.floor(k / 2), col = k % 2;
    const s = this.length - 5.2 - row * 4.4 - col * 1.5;
    const p = this.pointAt(s);
    const lat = col ? -1.6 : 1.6;
    return { x: p.x + p.nx * lat, z: p.z + p.nz * lat, y: p.y, h: p.h, s };
  }

  /** Distanzfeld: Abstand jedes Rasterpunkts zur nächsten Streckenmitte */
  buildField(margin, cell = 2, radius = 48) {
    const b = this.bounds;
    const x0 = b.minX - margin, z0 = b.minZ - margin;
    const w = Math.ceil((b.maxX - b.minX + 2 * margin) / cell) + 1;
    const h = Math.ceil((b.maxZ - b.minZ + 2 * margin) / cell) + 1;
    const dist = new Float32Array(w * h).fill(radius);
    const idx = new Int32Array(w * h).fill(-1);
    // niedrigste Fahrbahn im Bandbereich (Kreuzungen: Unterführung bleibt frei)
    const band = HW + WALL + 1.2, b2 = band * band;
    const lowY = new Float32Array(w * h).fill(1e9);
    const rc = Math.ceil(radius / cell), r2 = radius * radius;
    for (let i = 0; i < this.n; i++) {
      const py = this.py[i];
      const cx = Math.round((this.px[i] - x0) / cell), cz = Math.round((this.pz[i] - z0) / cell);
      const gz0 = Math.max(0, cz - rc), gz1 = Math.min(h - 1, cz + rc);
      const gx0 = Math.max(0, cx - rc), gx1 = Math.min(w - 1, cx + rc);
      for (let gz = gz0; gz <= gz1; gz++) {
        const dz = z0 + gz * cell - this.pz[i];
        const dz2 = dz * dz;
        if (dz2 > r2) continue;
        const row = gz * w;
        for (let gx = gx0; gx <= gx1; gx++) {
          const dx = x0 + gx * cell - this.px[i];
          const d2 = dx * dx + dz2;
          const k = row + gx;
          const cur = dist[k];
          if (d2 < cur * cur) { dist[k] = Math.sqrt(d2); idx[k] = i; }
          if (d2 < b2 && py < lowY[k]) lowY[k] = py;
        }
      }
    }
    this.field = { x0, z0, w, h, cell, dist, idx, radius, lowY, band };
  }

  /** Abstand zur Streckenmitte (interpoliert) + nächster Index */
  fieldAt(x, z, out) {
    const f = this.field;
    const fx = clamp((x - f.x0) / f.cell, 0, f.w - 1.001), fz = clamp((z - f.z0) / f.cell, 0, f.h - 1.001);
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const ax = fx - ix, az = fz - iz;
    const k = iz * f.w + ix;
    const d00 = f.dist[k], d10 = f.dist[k + 1], d01 = f.dist[k + f.w], d11 = f.dist[k + f.w + 1];
    out.d = (d00 + (d10 - d00) * ax) * (1 - az) + (d01 + (d11 - d01) * ax) * az;
    out.i = f.idx[Math.round(fz) * f.w + Math.round(fx)];
    if (out.i < 0) out.i = f.idx[k];
    const ly = f.lowY[Math.round(fz) * f.w + Math.round(fx)];
    out.lowY = ly < 1e8 ? ly : (out.i >= 0 ? this.py[out.i] : BASE_Y);
    return out;
  }

  /** Brute-Force-Abstand zur Strecke, Teile um exclude herum ausgenommen */
  distExcluding(x, z, exclude, range) {
    let bd = Infinity;
    for (let i = 0; i < this.n; i += 2) {
      let di = Math.abs(i - exclude); di = Math.min(di, this.n - di);
      if (di < range) continue;
      const dx = x - this.px[i], dz = z - this.pz[i];
      bd = Math.min(bd, dx * dx + dz * dz);
    }
    return Math.sqrt(bd);
  }
}

function smoothArr(a, r) {
  const n = a.length, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += a[(i + k + n) % n];
    out[i] = s / (2 * r + 1);
  }
  return out;
}

// ------------------------------------------------------------
//  Meshes: Kenney-Kacheln (instanziert), Bodenwellen, Zelte, Markierungen, Boost-Felder
// ------------------------------------------------------------
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

function instancedTiles(geo, mat, list, y = BASE_Y, scale = TS) {
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach((t, i) => {
    _q.setFromAxisAngle(_up, (t.rot || 0) * Math.PI / 2 + (t.extraRot || 0));
    _p.set(t.cx, t.y ?? y, t.cz);
    _s.setScalar(scale);
    _m4.compose(_p, _q, _s);
    im.setMatrixAt(i, _m4);
  });
  im.instanceMatrix.needsUpdate = true;
  im.computeBoundingSphere();
  im.castShadow = true;
  im.receiveShadow = true;
  return im;
}

/** Matrix einer Kachel wie in instancedTiles */
export function tileMatrix(t, y, out = new THREE.Matrix4()) {
  _q.setFromAxisAngle(_up, (t.rot || 0) * Math.PI / 2);
  _p.set(t.cx, y, t.cz);
  _s.setScalar(TS);
  return out.compose(_p, _q, _s);
}

/** Geometrie einer Kachel so verbiegen, dass sie der Steigung folgt (lokale y-Verschiebung) */
export function bendGeometry(geo, track, k) {
  const g = geo.clone();
  const t = track.tiles[k];
  const M = tileMatrix(t, BASE_Y);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(M);
    const dy = track.tileYAt(k, v.x, v.z) - BASE_Y;
    pos.setY(i, pos.getY(i) + dy / TS);
  }
  pos.needsUpdate = true;
  g.computeBoundingSphere();
  return g;
}

function slopeTileMesh(track, k, geo, mat) {
  const m = new THREE.Mesh(bendGeometry(geo, track, k), mat);
  tileMatrix(track.tiles[k], BASE_Y, m.matrix);
  m.matrix.decompose(m.position, m.quaternion, m.scale);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

/** Rechtecke der Wasserdurchfahrten (achsparallel): Kachel + seitlich etwas Uferwasser */
export function fordRects(track) {
  const out = [];
  track.tiles.forEach((t, k) => {
    if (track.surf[k] !== SURF.WATER) return;
    const [dx] = DIRS[t.dout];
    const along = TILE / 2, across = t.type === 'S' ? TILE * 1.25 : TILE * 0.75;
    const alongX = dx !== 0;
    out.push({ k, cx: t.cx, cz: t.cz, hx: alongX ? along : across, hz: alongX ? across : along });
  });
  return out;
}

function fordWater(track, mat) {
  const pos = [], uv = [], q = [], idx = [];
  const y = BASE_Y + WATER_Y;
  const SEG = 6;
  for (const r of fordRects(track)) {
    const t = track.tiles[r.k];
    // Art: 0 = längs x (quer = z), 1 = längs z (quer = x), 2 = Kurve
    const kind = t.type !== 'S' ? 2 : DIRS[t.dout][0] !== 0 ? 0 : 1;
    const b = pos.length / 3;
    for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
      const u = i / SEG * 2 - 1, v = j / SEG * 2 - 1;
      const x = r.cx + u * r.hx, z = r.cz + v * r.hz;
      pos.push(x, y, z); uv.push(x, z); q.push(u, v, kind);
    }
    for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
      const a = b + j * (SEG + 1) + i;
      idx.push(a, a + SEG + 1, a + 1, a + 1, a + SEG + 1, a + SEG + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((v, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aQ', new THREE.Float32BufferAttribute(q, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  m.renderOrder = 3;
  m.name = 'fordWater';
  return m;
}

/** Betonwände unter erhöhten Kacheln (bis in den Boden bzw. bis zur Nachbarkachel), Brücken über Kreuzungen */
export function supportWalls(track, mat) {
  const pos = [], nor = [], uv = [], idx = [];
  const h = TILE / 2, SEG = 6;
  const bridges = track.bridgeK || new Set();
  const lowAt = (i, j) => { const c = track.crossings && track.crossings.get(ckey(i, j)); return c ? c : null; };
  const quad = (x0, z0, x1, z1, b0, b1, t0, t1, dx, dz, ax, az) => {
    const b = pos.length / 3;
    pos.push(x0, b0, z0, x1, b1, z1, x0, t0, z0, x1, t1, z1);
    for (let r = 0; r < 4; r++) nor.push(dx, 0, dz);
    const ua = (x0 * ax + z0 * az) / 4, ub = (x1 * ax + z1 * az) / 4;
    uv.push(ua, b0 / 4, ub, b1 / 4, ua, t0 / 4, ub, t1 / 4);
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  };
  track.tiles.forEach((t, k) => {
    if (Math.max(track.tileY(k, 0), track.tileY(k, 1)) <= BASE_Y + 0.01) return;
    const bridge = bridges.has(k);
    for (let d = 0; d < 4; d++) {
      const pass = d === t.dout || d === (t.din + 2) % 4;
      const [dx, dz] = DIRS[d];
      const ex = t.cx + dx * h, ez = t.cz + dz * h, ax = -dz, az = dx;
      if (pass) {
        // Widerlager: Stirnwand zur Brücke hin, damit man von der Unterführung nicht unter die Fahrbahn sieht
        const c = lowAt(t.i + dx, t.j + dz);
        if (!c || bridge || !bridges.has(c.hi) || Math.abs(track.tileY(c.hi, 0) - track.tileYAt(k, ex, ez)) > 0.05) continue;
        const lo = BASE_Y - 0.6;
        for (let q = 0; q < SEG; q++) {
          const u0 = -h + (2 * h * q) / SEG, u1 = -h + (2 * h * (q + 1)) / SEG;
          const x0 = ex + ax * u0, z0 = ez + az * u0, x1 = ex + ax * u1, z1 = ez + az * u1;
          const t0 = track.tileYAt(k, x0 - dx * 0.05, z0 - dz * 0.05) - 0.01, t1 = track.tileYAt(k, x1 - dx * 0.05, z1 - dz * 0.05) - 0.01;
          quad(x0, z0, x1, z1, lo, lo, t0, t1, dx, dz, ax, az);
        }
        continue;
      }
      if (bridge) continue;   // unter der Brücke bleibt die Unterführung frei
      const nk = track.cellIndex.get(ckey(t.i + dx, t.j + dz));
      for (let q = 0; q < SEG; q++) {
        const u0 = -h + (2 * h * q) / SEG, u1 = -h + (2 * h * (q + 1)) / SEG;
        const x0 = ex + ax * u0, z0 = ez + az * u0, x1 = ex + ax * u1, z1 = ez + az * u1;
        const t0 = track.tileYAt(k, x0 - dx * 0.05, z0 - dz * 0.05) - 0.01, t1 = track.tileYAt(k, x1 - dx * 0.05, z1 - dz * 0.05) - 0.01;
        const b0 = nk != null ? track.tileYAt(nk, x0 + dx * 0.05, z0 + dz * 0.05) : BASE_Y - 0.6;
        const b1 = nk != null ? track.tileYAt(nk, x1 + dx * 0.05, z1 + dz * 0.05) : BASE_Y - 0.6;
        if (t0 <= b0 + 0.02 && t1 <= b1 + 0.02) continue;
        quad(x0, z0, x1, z1, b0, b1, t0, t1, dx, dz, ax, az);
      }
    }
  });
  // Brückenträger: Betonplatte unter der oberen Fahrbahn und seitliche Träger mit Kante
  for (const k of bridges) {
    const t = track.tiles[k];
    const y = track.tileY(k, 0);
    const [fx, fz] = DIRS[t.dout];
    const sx = fz, sz = -fx;            // quer zur Brücke
    const L2 = h, W2 = h, y0 = y - 0.05, y1 = y - 0.75;
    const P = (a, l, yy) => [t.cx + fx * a + sx * l, yy, t.cz + fz * a + sz * l];
    const face = (A, B, C, D, n) => {
      const b = pos.length / 3;
      pos.push(...A, ...B, ...C, ...D);
      for (let r = 0; r < 4; r++) nor.push(...n);
      uv.push(0, 0, 2, 0, 0, 0.4, 2, 0.4);
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    };
    // Unterseite
    face(P(-L2, -W2, y1), P(L2, -W2, y1), P(-L2, W2, y1), P(L2, W2, y1), [0, -1, 0]);
    // Seiten (Träger) bis knapp unter die Fahrbahnkante
    for (const sg of [-1, 1]) face(P(-L2, sg * W2, y1), P(L2, sg * W2, y1), P(-L2, sg * W2, y0), P(L2, sg * W2, y0), [sx * sg, 0, sz * sg]);
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(pos), N = new Float32Array(nor);
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(orientedTriangles(P, N, idx));
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true; m.receiveShadow = true;
  m.name = 'supportWalls';
  return m;
}

export function buildTrackMeshes(track, opts = {}) {
  const group = new THREE.Group();
  group.name = 'track';
  const G = KENNEY.geo;
  const bySurf = new Map();
  const matFor = (sv) => (opts.surfMats && opts.surfMats[sv]) || opts.tileMat;
  track.tiles.forEach((t, k) => {
    const sv = track.surf ? track.surf[k] : 0;
    if (track.isSlope(k)) { group.add(slopeTileMesh(track, k, G.straight, matFor(sv))); return; }
    if (!bySurf.has(sv)) bySurf.set(sv, { S: [], C: [], F: [] });
    const B = bySurf.get(sv);
    (k === 0 ? B.F : t.type === 'S' ? B.S : B.C).push({ ...t, y: track.tileY(k, 0) });
  });
  for (const [sv, B] of bySurf) {
    const mat = matFor(sv);
    if (B.S.length) group.add(instancedTiles(G.straight, mat, B.S));
    if (B.C.length) group.add(instancedTiles(G.corner, mat, B.C));
    if (B.F.length) group.add(instancedTiles(G.finish, mat, B.F));
  }
  if (track.hasWater && opts.waterMat) group.add(fordWater(track, opts.waterMat));
  if (track.hasLift && opts.wallMat) { const w = supportWalls(track, opts.wallMat); if (w) group.add(w); }
  if (track.bumps.length) {
    const bm = instancedTiles(G.bump, opts.propMat, track.bumps.map((b) => ({ cx: b.x, cz: b.z, rot: 0, y: (b.y ?? BASE_Y) + 0.005 })));
    bm.castShadow = false;
    group.add(bm);
  }
  if (track.deco.length) group.add(instancedTiles(G.tents, opts.propMat, track.deco.map((d) => ({ ...d, y: BASE_Y - 0.01 }))));
  for (const r of track.ramps) group.add(rampMesh(r, opts.rampMats));

  // ---- Startaufstellung (weiße Markierungen) ----
  {
    const quads = [];
    for (let k = 0; k < 8; k++) {
      const sl = track.gridSlot(k);
      const p = track.pointAt(sl.s + 1.35);
      const lat = k % 2 ? -1.6 : 1.6;
      const cx = p.x + p.nx * lat, cz = p.z + p.nz * lat;
      quads.push([cx, p.y + 0.025, cz, p.nx, p.nz, p.tx, p.tz, 0.85, 0.1]);
      const q = track.pointAt(sl.s + 0.45);
      const o = lat + (k % 2 ? -0.78 : 0.78);
      quads.push([q.x + q.nx * o, q.y + 0.025, q.z + q.nz * o, q.nx, q.nz, q.tx, q.tz, 0.07, 0.9]);
    }
    group.add(quadMesh(quads, opts.paintMat));
  }

  // ---- weiße Richtungspfeile auf Geraden vor Kurven ----
  if (opts.arrowMat) {
    const quads = [];
    const n = track.tiles.length;
    const busy = new Set([...track.ramps.map((r) => r.k), ...(track.layout.bumps || []).map((b) => b[0]), ...(track.layout.pads || []).map((p) => p[0]), 0, n - 1]);
    const tmp = {};
    for (let k = 2; k < n; k++) {
      const t = track.tiles[k], a = track.tiles[k - 1], b = track.tiles[k - 2];
      if (t.type !== 'C' || a.type !== 'S' || b.type !== 'S' || busy.has(k - 1) || track.isSlope(k - 1) || track.surf[k - 1] !== SURF.ASPHALT) continue;
      const p = track.pointAt(track.tileMidS[k - 1]);
      quads.push([p.x, p.y + 0.022, p.z, p.nx, p.nz, p.tx, p.tz, 1.15, 1.9]);
    }
    if (quads.length) { const m = quadMesh(quads, opts.arrowMat, true); m.renderOrder = 1; group.add(m); }
  }

  // ---- Boost-Felder auf Geraden (im Editor gesetzt oder automatisch) ----
  {
    const pads = [];
    const n = track.tiles.length;
    const tmp = {};
    const rampK = new Set(track.ramps.map((r) => r.k));
    if (Array.isArray(track.layout.pads)) {
      for (const [k, lat] of track.layout.pads) {
        const t = track.tiles[k];
        if (!t || t.type !== 'S' || track.isSlope(k) || track.surf[k] === SURF.WATER) continue;
        pads.push({ s: track.tileMidS[k], lat: clamp(Number(lat) || 0, -HW + 1.4, HW - 1.4), half: 2.2, halfW: 1.25 });
      }
    } else {
      const rng = new RNG(((track.layout.seed || 1) * 97 + 5) >>> 0);
      const cand = [];
      for (let k = 2; k < n - 3; k++) {
        const t = track.tiles[k];
        if (t.type !== 'S' || track.tiles[k + 1].type !== 'S' || track.isSlope(k) || track.isSlope(k + 1) || track.surf[k] !== SURF.ASPHALT || track.surf[k + 1] !== SURF.ASPHALT) continue;
        if (track.bridgeK.has(k) || track.underK.has(k)) continue;
        if ((track.layout.bumps || []).some(([b]) => b === k || b === k + 1)) continue;
        if (rampK.has(k) || rampK.has(k + 1) || rampK.has(k - 1)) continue;
        cand.push(k);
      }
      const want = Math.min(cand.length, n > 26 ? 2 : 1);
      for (let q = 0; q < want; q++) {
        const k = cand.splice(rng.int(0, cand.length - 1), 1)[0];
        const s = track.tileMidS[k];
        if (pads.some((p) => Math.abs(p.s - s) < TILE * 2)) continue;
        pads.push({ s, lat: Math.round(rng.range(-HW + 1.9, HW - 1.9) * 10) / 10, half: 2.2, halfW: 1.25 });
      }
    }
    track.boostPads = pads;
    const quads = pads.map((pd) => {
      const p = track.pointAt(pd.s);
      return [p.x + p.nx * pd.lat, p.y + 0.03 + (opts.padLift || 0), p.z + p.nz * pd.lat, p.nx, p.nz, p.tx, p.tz, pd.halfW, pd.half];
    });
    if (quads.length) {
      const m = quadMesh(quads, opts.boostMat, true);
      m.renderOrder = 2;
      group.add(m);
    }
  }
  return group;
}

/** Sprungschanze: Keil quer über die Fahrbahn (Oberseite, Seiten, Absprungkante) */
export function rampMesh(r, mats) {
  const { a0, a1, h, hw } = r;
  const pos = [], uv = [];
  const quad = (A, B, C, D, ua, ub) => { pos.push(...A, ...B, ...C, ...B, ...D, ...C); uv.push(...ua[0], ...ua[1], ...ua[2], ...ua[1], ...ua[3], ...ua[2]); };
  const g = new THREE.BufferGeometry();
  // Oberseite (Gruppe 0)
  quad([-hw, 0, a0], [hw, 0, a0], [-hw, h, a1], [hw, h, a1], [[0, 0], [1, 0], [0, 1], [1, 1]]);
  // Absprungkante (Gruppe 1)
  quad([hw, 0, a1], [-hw, 0, a1], [hw, h, a1], [-hw, h, a1], [[0, 0], [1, 0], [0, 1], [1, 1]]);
  // Seiten (Gruppe 2)
  pos.push(-hw, 0, a0, -hw, h, a1, -hw, 0, a1); uv.push(0, 0, 1, 1, 1, 0);
  pos.push(hw, 0, a0, hw, 0, a1, hw, h, a1); uv.push(0, 0, 1, 0, 1, 1);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.addGroup(0, 6, 0); g.addGroup(6, 6, 1); g.addGroup(12, 6, 2);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, [mats.top, mats.front, mats.side]);
  m.position.set(r.cx, (r.y ?? BASE_Y) + 0.004, r.cz);
  m.rotation.y = Math.atan2(r.fx, r.fz);
  m.castShadow = true; m.receiveShadow = true;
  m.updateMatrix();
  return m;
}

function orientedTriangles(pos, nor, tris) {
  const out = [];
  for (let k = 0; k < tris.length; k += 3) {
    const a = tris[k], b = tris[k + 1], c = tris[k + 2];
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const e1x = pos[b * 3] - ax, e1y = pos[b * 3 + 1] - ay, e1z = pos[b * 3 + 2] - az;
    const e2x = pos[c * 3] - ax, e2y = pos[c * 3 + 1] - ay, e2z = pos[c * 3 + 2] - az;
    const cx = e1y * e2z - e1z * e2y, cy = e1z * e2x - e1x * e2z, cz = e1x * e2y - e1y * e2x;
    const nx = nor[a * 3] + nor[b * 3] + nor[c * 3];
    const ny = nor[a * 3 + 1] + nor[b * 3 + 1] + nor[c * 3 + 1];
    const nz = nor[a * 3 + 2] + nor[b * 3 + 2] + nor[c * 3 + 2];
    if (cx * nx + cy * ny + cz * nz < 0) out.push(a, c, b); else out.push(a, b, c);
  }
  return out;
}

/** Erzeugt flache Rechtecke auf der Fahrbahn: [x,y,z, nx,nz, tx,tz, halbBreite, halbLänge] */
export function quadMesh(quads, mat, uvs = false) {
  const pos = [], nor = [], uv = [], idx = [];
  quads.forEach((q, i) => {
    const [x, y, z, nx, nz, tx, tz, hw, hl] = q;
    pos.push(
      x + nx * hw - tx * hl, y, z + nz * hw - tz * hl,
      x - nx * hw - tx * hl, y, z - nz * hw - tz * hl,
      x + nx * hw + tx * hl, y, z + nz * hw + tz * hl,
      x - nx * hw + tx * hl, y, z - nz * hw + tz * hl,
    );
    nor.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    uv.push(0, 0, 1, 0, 0, 1, 1, 1);
    const b = i * 4;
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  });
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(pos), N = new Float32Array(nor);
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  if (uvs) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(orientedTriangles(P, N, idx));
  g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

/** Zeichnet den Kurs als Kachelraster (Vorschau im Menü) */
export function drawLayoutPreview(ctx, layout, w, h) {
  const cells = layout.cells;
  let mi = Infinity, ma = -Infinity, mj = Infinity, mb = -Infinity;
  for (const [i, j] of cells) { mi = Math.min(mi, i); ma = Math.max(ma, i); mj = Math.min(mj, j); mb = Math.max(mb, j); }
  const cs = Math.min((w - 10) / (ma - mi + 1), (h - 10) / (mb - mj + 1));
  const ox = (w - (ma - mi + 1) * cs) / 2, oy = (h - (mb - mj + 1) * cs) / 2;
  const S = buildSamples(layout);
  const tx = (x) => ox + (x / TILE - mi + 0.5) * cs, ty = (z) => oy + (z / TILE - mj + 0.5) * cs;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (const [i, j] of cells) ctx.fillRect(ox + (i - mi) * cs + 0.5, oy + (j - mj) * cs + 0.5, cs - 1, cs - 1);
  ctx.beginPath();
  for (let k = 0; k < S.n; k += 2) {
    const x = tx(S.px[k]), y = ty(S.pz[k]);
    if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.lineWidth = Math.max(3, cs * 0.42); ctx.strokeStyle = '#3a3d46'; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.lineWidth = Math.max(1.2, cs * 0.12); ctx.strokeStyle = '#ffcf1a'; ctx.stroke();
  ctx.fillStyle = '#e8322e';
  ctx.beginPath(); ctx.arc(tx(S.px[0]), ty(S.pz[0]), Math.max(3, cs * 0.2), 0, Math.PI * 2); ctx.fill();
  return S;
}

/** Leichtes Höhenmodell (für den Editor): dieselben Abfragen wie Track */
export function liftModel(tiles, edges) {
  const m = Object.create(Track.prototype);
  m.tiles = tiles;
  m.edges = edges;
  m.hasLift = edges.some((e) => e > 0);
  m.crossings = new Map(); m.bridgeK = new Set(); m.underK = new Set();
  const cr = checkCrossings(tiles, edges);
  for (const c of cr.list) { m.crossings.set(c.key, c); m.bridgeK.add(c.hi); m.underK.add(c.lo); }
  m.cellIndex = new Map();
  tiles.forEach((t, k) => { const kk = ckey(t.i, t.j); if (!m.cellIndex.has(kk) || m.underK.has(k)) m.cellIndex.set(kk, k); });
  return m;
}

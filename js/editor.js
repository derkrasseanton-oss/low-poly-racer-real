// ------------------------------------------------------------
//  Strecken-Editor – Kachelraster wie Kenneys GridMap
//  Strecke zeichnen/umleiten, Teile (Rampe, Welle, Boost), Deko, Gelände, Welt
// ------------------------------------------------------------
import * as THREE from 'three';
import { CONFIG, BIOMES, TIMES, WEATHERS } from './config.js';
import { analyzeCells, DIRS, generateLayout, kenneyLayout, sanitizeLayout, rampMesh, drawLayoutPreview, solveLift, liftModel, bendGeometry, supportWalls, checkCrossings, LEVEL_H, MAX_LEVEL } from './track.js';
import { KENNEY } from './kenney.js';
import { canvasTexture, clamp, escapeHTML, smoothstep } from './util.js';
import { MAPS, mapLayout } from './maps.js';
import { ITEMS, ITEM_CATS, itemGeometry, itemThumb } from './props.js';
import { LG, LAND_BASE, LAND_WATER, PAINTS, encodeLand, decodeLand, sanitizeLand, H_MIN, H_MAX } from './land.js';

const TILE = CONFIG.TILE, TS = CONFIG.TS, BASE_Y = CONFIG.BASE_Y, HW = CONFIG.HW;
const ckey = (c) => `${c[0]},${c[1]}`;
const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
const adj = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1;
/** Schlüssel je Überfahrt: erste Überfahrt "i,j", zweite (Brücke/Unterführung) "i,j~" */
function visitKeys(path) {
  const seen = new Set();
  return path.map((c) => { const k = ckey(c); if (seen.has(k)) return k + '~'; seen.add(k); return k; });
}
const STORE = 'lowpolyracer-tracks-v1';
const WIP = 'lowpolyracer-editor-wip';
const $ = (id) => document.getElementById(id);

const GROUND = { meadow: 0x86b85c, beach: 0xd9c98f, autumn: 0xa9a054, winter: 0xe9eff6, canyon: 0xd69a5e, alpine: 0x7cb256 };

export const PROP_TOOLS = Object.fromEntries(Object.entries(ITEMS).map(([k, v]) => [k, { label: v.label }]));
const TERRAIN_TOOLS = {
  t_up: { label: 'Anheben', icon: '⬆' }, t_down: { label: 'Absenken', icon: '⬇' }, t_smooth: { label: 'Glätten', icon: '≈' },
  t_flat: { label: 'Ebnen', icon: '▭' }, t_water: { label: 'See graben', icon: '◒' },
};

const TABS = [
  { id: 'track', label: 'Strecke', n: 1 }, { id: 'parts', label: 'Teile', n: 2 }, { id: 'terrain', label: 'Gelände', n: 3 },
  { id: 'deco', label: 'Objekte', n: 4 }, { id: 'world', label: 'Welt', n: 5 },
];

const HINTS = {
  draw: 'Ziehen: Straße zeichnen · zurückziehen: wieder löschen · zum Anfang ziehen: Runde schließen · auf der fertigen Strecke ziehen: umleiten',
  erase: 'Antippen: Kachel entfernen (die Runde wird dort geöffnet)',
  finish: 'Antippen einer Geraden: Start/Ziel dorthin setzen',
  ramp: 'Gerade antippen: Sprungschanze setzen oder entfernen',
  bump: 'Gerade antippen: Bodenwelle setzen (links/Mitte/rechts je nach Stelle)',
  pad: 'Gerade antippen: Boost-Feld setzen (links/Mitte/rechts je nach Stelle)',
  piece_erase: 'Antippen: Teil auf dieser Kachel entfernen',
  surf0: 'Kachel antippen oder darüberziehen: Asphalt',
  surf1: 'Kachel antippen oder darüberziehen: Schlamm (rutschig, langsamer, macht das Auto dreckig)',
  surf2: 'Kachel antippen oder darüberziehen: Sand (etwas rutschig)',
  surf3: 'Kachel antippen oder darüberziehen: Wasserdurchfahrt (nur auf Bodenhöhe, bremst stark, wäscht das Auto)',
  raise: 'Kachel antippen oder darüberziehen: eine Stufe höher (Steigungen entstehen automatisch auf Geraden)',
  lower: 'Kachel antippen oder darüberziehen: eine Stufe tiefer',
  tents: 'Freie Kachel antippen: Zeltplatz setzen, nochmal antippen: drehen',
  deco_erase: 'Antippen: Objekt oder Zeltplatz in der Nähe entfernen',
  hill: 'Antippen: Hügel aufschütten (Größe unten einstellen)',
  valley: 'Antippen: Senke graben (mit Wasser, wenn sie tief genug ist)',
  hill_erase: 'Antippen: Hügel oder Senke entfernen',
};
for (const k in PROP_TOOLS) HINTS[k] = `Klicken: ${PROP_TOOLS[k].label} setzen · ziehen: mehrere setzen · R drehen · [ ] Größe`;
Object.assign(HINTS, {
  select: 'Objekt anklicken: auswählen · ziehen: verschieben · R drehen · Entf löschen · Strg+D duplizieren',
  obj_erase: 'Klicken oder ziehen: Objekte unter dem Pinsel löschen',
  t_up: 'Gedrückt halten: Gelände anheben · Pinselgröße mit [ und ]', t_down: 'Gedrückt halten: Gelände absenken',
  t_smooth: 'Gedrückt halten: Kanten und Spitzen glätten', t_flat: 'Gedrückt halten: auf die Höhe des Startpunkts ebnen',
  t_water: 'Gedrückt halten: Mulde bis unter den Wasserspiegel graben – es entsteht ein See',
});
for (const pd of PAINTS) if (pd) HINTS[`paint${pd.id}`] = `Malen: ${pd.label}`;
HINTS.paint0 = 'Malen: gemalte Bodenfarbe entfernen';

// ------------------------------------------------------------ Datenmodell
export function emptyData() {
  return {
    name: 'Meine Strecke', path: [], closed: false, finish: null, pieces: {}, levels: {}, surfs: {}, tents: [], props: [], hills: [],
    world: { biome: 'meadow', time: 'day', weather: 'clear' }, nature: 1, hilly: 1, land: { manual: true },
  };
}

export function loadSavedTracks() {
  try { const a = JSON.parse(localStorage.getItem(STORE) || '[]'); return Array.isArray(a) ? a.filter((t) => t && t.data) : []; } catch { return []; }
}
function storeTracks(list) {
  try { localStorage.setItem(STORE, JSON.stringify(list)); return true; } catch { return false; }
}

function dirOf(a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  return dx === 1 ? 0 : dz === 1 ? 1 : dx === -1 ? 2 : 3;
}
function tileOf(din, dout) {
  if (din === dout) return { type: 'S', rot: din % 2 === 0 ? 1 : 0 };
  const ein = (din + 2) % 4, eout = dout;
  const p = (eout - ein + 4) % 4 === 1 ? ein : eout;
  return { type: 'C', rot: (1 - p + 4) % 4 };
}

/** Kacheln eines (offenen oder geschlossenen) Wegs */
function pathTiles(path, closed) {
  const n = path.length;
  if (closed && n >= 4) return analyzeCells(path);
  return path.map((cur, k) => {
    const prev = k > 0 ? path[k - 1] : null, next = k < n - 1 ? path[k + 1] : null;
    let din, dout;
    if (prev && next) { din = dirOf(prev, cur); dout = dirOf(cur, next); }
    else if (next) din = dout = dirOf(cur, next);
    else if (prev) din = dout = dirOf(prev, cur);
    else din = dout = 1;
    return { k, i: cur[0], j: cur[1], cx: cur[0] * TILE, cz: cur[1] * TILE, din, dout, ...tileOf(din, dout) };
  });
}

function autoFinish(tiles) {
  const n = tiles.length;
  let best = -1, bestLen = 0;
  const cnt = new Map();
  for (const t of tiles) cnt.set(`${t.i},${t.j}`, (cnt.get(`${t.i},${t.j}`) || 0) + 1);
  for (let k = 0; k < n; k++) {
    if (tiles[k].type !== 'S' || cnt.get(`${tiles[k].i},${tiles[k].j}`) > 1) continue;
    const pk = tiles[(k - 1 + n) % n];
    if (cnt.get(`${pk.i},${pk.j}`) > 1) continue;
    let len = 0;
    for (let q = 1; q <= n && tiles[(k - q + n) % n].type === 'S'; q++) len++;
    if (len > bestLen || best < 0) { best = k; bestLen = len; }
  }
  return best;
}

/** Editor-Daten -> spielbares Layout (oder Fehlermeldung) */
export function dataToLayout(d) {
  if (!d.closed || d.path.length < 6) return { error: d.path.length && !d.closed ? 'Die Strecke ist noch nicht geschlossen – zeichne zurück zum Anfang.' : 'Zeichne zuerst eine Strecke (mindestens 6 Kacheln).' };
  const tiles = analyzeCells(d.path);
  let fi = d.finish ? d.path.findIndex((c) => same(c, d.finish)) : -1;
  if (fi < 0 || tiles[fi].type !== 'S') fi = autoFinish(tiles);
  if (fi < 0) return { error: 'Für Start/Ziel braucht die Strecke mindestens eine gerade Kachel.' };
  const cells = d.path.slice(fi).concat(d.path.slice(0, fi));
  const vk0 = visitKeys(d.path), vk = vk0.slice(fi).concat(vk0.slice(0, fi));
  const idx = new Map();
  cells.forEach((c, k) => { if (!idx.has(ckey(c))) idx.set(ckey(c), k); });
  const bumps = [], ramps = [], pads = [];
  for (const [kk, p] of Object.entries(d.pieces)) {
    const k = idx.get(kk);
    if (k == null) continue;
    if (p.type === 'ramp') ramps.push([k]);
    else if (p.type === 'bump') bumps.push([k, p.lat]);
    else if (p.type === 'pad') pads.push([k, p.lat]);
  }
  const lv = cells.map((c, k) => (d.levels && d.levels[vk[k]]) | 0);
  let lift = null, edges = null;
  if (lv.some((v) => v > 0)) {
    const res = solveLift(analyzeCells(cells), lv);
    if (res.err) return { error: `Höhe: ${res.err}` };
    lift = lv; edges = res.edges;
  }
  if (new Set(cells.map(ckey)).size !== cells.length) {
    const cr = checkCrossings(analyzeCells(cells), edges);
    if (cr.err) return { error: `Kreuzung: ${cr.err}` };
  }
  const sf = cells.map((c) => ((d.surfs && d.surfs[ckey(c)]) | 0));
  const L = sanitizeLayout({ name: d.name, cells, bumps, ramps, pads, lift, surf: sf.some((v) => v) ? sf : null, deco: d.tents, props: d.props, hills: d.hills, nature: d.nature, hilly: d.hilly, land: d.land || null });
  if (!L) return { error: 'Die Strecke ist ungültig.' };
  return { layout: L };
}

export function layoutToData(L, name) {
  const d = emptyData();
  d.name = name || L.name || 'Meine Strecke';
  d.path = L.cells.map((c) => [c[0], c[1]]);
  d.closed = true;
  d.finish = [L.cells[0][0], L.cells[0][1]];
  const at = (k) => (L.cells[k] ? ckey(L.cells[k]) : null);
  const vk = visitKeys(L.cells);
  for (const [k, lat] of L.bumps || []) if (at(k)) d.pieces[at(k)] = { type: 'bump', lat };
  for (const [k] of L.ramps || []) if (at(k)) d.pieces[at(k)] = { type: 'ramp', lat: 0 };
  for (const [k, lat] of L.pads || []) if (at(k)) d.pieces[at(k)] = { type: 'pad', lat };
  if (Array.isArray(L.lift)) L.lift.forEach((v, k) => { if (v > 0 && vk[k]) d.levels[vk[k]] = v; });
  if (Array.isArray(L.surf)) L.surf.forEach((v, k) => { if (v > 0 && at(k)) d.surfs[at(k)] = v; });
  d.tents = (L.deco || []).map((t) => [t[0], t[1], t[2] || 0]);
  d.props = (L.props || []).map((p) => p.slice());
  d.hills = (L.hills || []).map((p) => p.slice());
  d.nature = L.nature ?? 1; d.hilly = L.hilly ?? 1;
  d.land = L.land ? { ...L.land } : null;
  return d;
}

function encodeCode(obj) {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return 'LPR1-' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function decodeCode(text) {
  text = String(text || '').trim();
  if (text.startsWith('{')) return JSON.parse(text);
  const m = text.match(/LPR1-([A-Za-z0-9_-]+)/);
  if (!m) throw new Error('kein Strecken-Code');
  let b = m[1].replace(/-/g, '+').replace(/_/g, '/');
  while (b.length % 4) b += '=';
  const s = atob(b);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** Strecken-Code (zum Teilen) <-> Editor-Daten */
export function dataToCode(d) {
  return encodeCode({ n: d.name, p: d.path, c: d.closed ? 1 : 0, f: d.finish, pc: d.pieces, lv: d.levels, sf: d.surfs, t: d.tents, pr: d.props, h: d.hills, w: d.world, na: d.nature, hy: d.hilly, la: d.land || null });
}
export function codeToData(text) {
  const o = decodeCode(text);
  const d = emptyData();
  if (Array.isArray(o.cells)) { // ein Layout (JSON) wurde eingefügt
    const L = sanitizeLayout(o);
    if (!L) throw new Error('ungültig');
    return layoutToData(L, o.name);
  }
  d.name = String(o.n || 'Importierte Strecke').replace(/[<>]/g, '').slice(0, 24);
  d.path = (Array.isArray(o.p) ? o.p : []).filter((c) => Array.isArray(c) && Number.isInteger(c[0]) && Number.isInteger(c[1])).slice(0, 400).map((c) => [c[0], c[1]]);
  for (let k = 1; k < d.path.length; k++) if (!adj(d.path[k - 1], d.path[k])) { d.path = d.path.slice(0, k); break; }
  d.closed = !!o.c && d.path.length >= 4 && adj(d.path[0], d.path[d.path.length - 1]);
  d.finish = Array.isArray(o.f) ? [o.f[0] | 0, o.f[1] | 0] : null;
  if (o.pc && typeof o.pc === 'object') {
    for (const [k, p] of Object.entries(o.pc)) if (p && ['ramp', 'bump', 'pad'].includes(p.type)) d.pieces[k] = { type: p.type, lat: clamp(Number(p.lat) || 0, -2.6, 2.6) };
  }
  const fin = (v, a, z, def = 0) => { const x = Number(v); return Number.isFinite(x) ? clamp(x, a, z) : def; };
  if (o.sf && typeof o.sf === 'object') for (const [k, v] of Object.entries(o.sf)) if (/^-?\d+,-?\d+$/.test(k)) { const n = Math.round(fin(v, 0, 3)); if (n > 0) d.surfs[k] = n; }
  if (o.lv && typeof o.lv === 'object') for (const [k, v] of Object.entries(o.lv)) if (/^-?\d+,-?\d+~?$/.test(k)) { const n = Math.round(fin(v, 0, MAX_LEVEL)); if (n > 0) d.levels[k] = n; }
  d.tents = (Array.isArray(o.t) ? o.t : []).slice(0, 60).filter((t) => Array.isArray(t) && Number.isInteger(t[0]) && Number.isInteger(t[1])).map((t) => [t[0], t[1], (t[2] | 0) & 3]);
  d.props = (Array.isArray(o.pr) ? o.pr : []).slice(0, 1500).filter((p) => Array.isArray(p) && PROP_TOOLS[p[0]]).map((p) => [p[0], fin(p[1], -3000, 3000), fin(p[2], -3000, 3000), fin(p[3], -7, 7), fin(p[4], 0.5, 4, 1)]);
  d.hills = (Array.isArray(o.h) ? o.h : []).slice(0, 80).filter((h) => Array.isArray(h)).map((h) => [fin(h[0], -3000, 3000), fin(h[1], -3000, 3000), fin(h[2], 3, 80, 12), fin(h[3], -20, 30, 4)]);
  if (o.w && BIOMES[o.w.biome]) d.world = { biome: o.w.biome, time: TIMES[o.w.time] ? o.w.time : 'day', weather: WEATHERS[o.w.weather] ? o.w.weather : 'clear' };
  d.nature = clamp(Number(o.na ?? 1) || 0, 0, 1.6);
  d.hilly = clamp(Number(o.hy ?? 1) || 0, 0, 2.5);
  d.land = o.la ? sanitizeLand(o.la) : null;
  return d;
}

// ------------------------------------------------------------ Editor
export class Editor {
  constructor(game) {
    this.game = game;
    this.renderer = game.renderer;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xa9cbe9);
    this.camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.5, 3000);
    this.view = { tx: 0, tz: 0, dist: 110, yaw: Math.PI / 4, pitch: 0.95, top: false };
    this.data = emptyData();
    this.undoStack = []; this.redoStack = [];
    this.tab = 'track'; this.tool = 'draw';
    this.brush = { r: 16, h: 8 };
    this.pointers = new Map();
    this.gesture = null;
    this.hoverCell = null; this.hoverPoint = null;
    this.active = false;
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BASE_Y);
    this.buildScene();
    this.bindDom();
  }

  // ------------------------------------------------------------ Szene
  buildScene() {
    const sc = this.scene;
    sc.add(new THREE.HemisphereLight(0xffffff, 0x6f7a5a, 1.5));
    const sun = new THREE.DirectionalLight(0xfff3e0, 2.2);
    sun.position.set(60, 120, 40);
    sc.add(sun);
    // Gelände: Höhenraster mit Bodenfarben (wird beim Modellieren live verändert)
    const N = LG.n;
    const pos = new Float32Array(N * N * 3), col = new Float32Array(N * N * 3), nrm = new Float32Array(N * N * 3);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = (j * N + i) * 3;
      pos[k] = LG.x0 + i * LG.cell; pos[k + 1] = BASE_Y - 0.6; pos[k + 2] = LG.x0 + j * LG.cell;
      nrm[k + 1] = 1;
    }
    const idx = new Uint32Array((N - 1) * (N - 1) * 6);
    let o = 0;
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const a = j * N + i, b = a + 1, c = a + N, dd = c + 1;
      idx[o++] = a; idx[o++] = c; idx[o++] = b; idx[o++] = b; idx[o++] = c; idx[o++] = dd;
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    tg.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    tg.setIndex(new THREE.BufferAttribute(idx, 1));
    tg.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, BASE_Y, 0), 600);
    this.groundMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const g = new THREE.Mesh(tg, this.groundMat);
    g.frustumCulled = false;
    sc.add(g);
    this.ground = g;
    this.H = new Float32Array(N * N); this.P = new Uint8Array(N * N);
    this.trackDist = new Float32Array(N * N).fill(99);
    // Wasserspiegel
    const wg = new THREE.PlaneGeometry(N * LG.cell, N * LG.cell); wg.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(wg, new THREE.MeshLambertMaterial({ color: 0x3a92c4, transparent: true, opacity: 0.62, depthWrite: false }));
    this.water.position.set(LG.x0 + (N - 1) * LG.cell / 2, LAND_WATER, LG.x0 + (N - 1) * LG.cell / 2);
    this.water.renderOrder = 5;
    sc.add(this.water);
    // Kachel-Raster
    const gl = [];
    for (let k = -40; k <= 41; k++) {
      const v = (k - 0.5) * TILE;
      gl.push(v, 0, -40.5 * TILE, v, 0, 40.5 * TILE, -40.5 * TILE, 0, v, 40.5 * TILE, 0, v);
    }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(gl, 3));
    this.grid = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.14, depthWrite: false }));
    this.grid.position.y = BASE_Y + 0.03;
    sc.add(this.grid);
    this.showGrid = true;
    // Objekte, Geisterbild, Auswahl
    this.itemMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.ghostMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false });
    this.ghost = new THREE.Mesh(new THREE.BufferGeometry(), this.ghostMat);
    this.ghost.renderOrder = 12; this.ghost.visible = false;
    sc.add(this.ghost);
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffcf1a, transparent: true, opacity: 0.95, depthWrite: false, depthTest: false }));
    this.selRing.renderOrder = 13; this.selRing.visible = false;
    sc.add(this.selRing);
    this.sel = -1;
    this.item = 'tree';
    this.place = { rot: 0, size: 1, rndRot: true, rndSize: true };
    this.brush.k = 0.5; this.brush.r = 10;
    this.gTrack = new THREE.Group(); this.gParts = new THREE.Group(); this.gDeco = new THREE.Group(); this.gHills = new THREE.Group(); this.gMarks = new THREE.Group();
    sc.add(this.gTrack, this.gParts, this.gDeco, this.gHills, this.gMarks);
    // Markierungen
    this.hoverMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32, depthWrite: false });
    const hq = new THREE.PlaneGeometry(TILE * 0.96, TILE * 0.96); hq.rotateX(-Math.PI / 2);
    this.hoverQuad = new THREE.Mesh(hq, this.hoverMat);
    this.hoverQuad.renderOrder = 10;
    this.hoverRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false, depthTest: false }));
    this.hoverRing.renderOrder = 11;
    sc.add(this.hoverQuad, this.hoverRing);
    this.arrowTex = canvasTexture(64, 64, (ctx, w, h) => {
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath(); ctx.moveTo(w / 2, 6); ctx.lineTo(w - 10, h * 0.55); ctx.lineTo(w * 0.62, h * 0.55); ctx.lineTo(w * 0.62, h - 6); ctx.lineTo(w * 0.38, h - 6); ctx.lineTo(w * 0.38, h * 0.55); ctx.lineTo(10, h * 0.55); ctx.closePath(); ctx.fill();
    }, { clamp: true });
    this.arrowMat = new THREE.MeshBasicMaterial({ map: this.arrowTex, transparent: true, depthWrite: false, opacity: 0.75 });
    this.endMat = [new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.85, depthWrite: false }), new THREE.MeshBasicMaterial({ color: 0xffcf1a, transparent: true, opacity: 0.9, depthWrite: false })];
    this.ghostMat = new THREE.MeshBasicMaterial({ color: 0xffcf1a, transparent: true, opacity: 0.45, depthWrite: false });
    this.wallMat = new THREE.MeshLambertMaterial({ color: 0xa8a8a2 });
    this.padMat = new THREE.MeshBasicMaterial({ color: 0xff8a1a, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    this.rampMats = (() => {
      const mk = (c) => new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide });
      return { top: mk(0x45484f), front: mk(0xe2362b), side: mk(0xffc61a) };
    })();
    // einfache Deko-Formen
    const tree = new THREE.ConeGeometry(1.5, 3.2, 8); tree.translate(0, 3.0, 0);
    const bigCrown = new THREE.IcosahedronGeometry(4.2, 1); bigCrown.scale(1, 0.7, 1); bigCrown.translate(0, 6.2, 0);
    const bigTrunk = new THREE.CylinderGeometry(0.35, 0.55, 4.6, 7); bigTrunk.translate(0, 2.3, 0);
    const pine = new THREE.ConeGeometry(1.2, 4.4, 7); pine.translate(0, 3.0, 0);
    const trunk = new THREE.CylinderGeometry(0.2, 0.28, 1.6, 6); trunk.translate(0, 0.8, 0);
    const bush = new THREE.IcosahedronGeometry(0.9, 0); bush.translate(0, 0.6, 0);
    const rock = new THREE.DodecahedronGeometry(0.9, 0); rock.scale(1.2, 0.7, 1); rock.translate(0, 0.35, 0);
    const tires = new THREE.CylinderGeometry(0.42, 0.42, 0.9, 10); tires.translate(0, 0.45, 0);
    const person = new THREE.CapsuleGeometry(0.22, 0.6, 2, 6); person.translate(0, 0.55, 0);
    this.decoGeo = { bigtree: [bigCrown, bigTrunk], tree: [tree, trunk], pine: [pine, trunk], bush: [bush], rock: [rock], tires: [tires], people: [person] };
    this.decoMat = {
      bigtree: [new THREE.MeshLambertMaterial({ color: 0xe0782a, transparent: true, opacity: 0.85 }), new THREE.MeshLambertMaterial({ color: 0x6b4a2f })],
      tree: [new THREE.MeshLambertMaterial({ color: 0x3f8f3a }), new THREE.MeshLambertMaterial({ color: 0x6b4a2f })],
      pine: [new THREE.MeshLambertMaterial({ color: 0x2c6a3c }), new THREE.MeshLambertMaterial({ color: 0x6b4a2f })],
      bush: [new THREE.MeshLambertMaterial({ color: 0x4ea33a })], rock: [new THREE.MeshLambertMaterial({ color: 0x8b867d })],
      tires: [new THREE.MeshLambertMaterial({ color: 0x23252a })], people: [new THREE.MeshLambertMaterial({ color: 0x3b6ea5 })],
    };
  }

  clearGroup(g) {
    for (const o of [...g.children]) {
      g.remove(o);
      if (o.userData.ownGeo && o.geometry) o.geometry.dispose();
      if (o.userData.ownMat && o.material) o.material.dispose();
      if (o.isInstancedMesh) o.dispose();
    }
  }

  instanced(geo, mat, list, y, scale = TS, ownGeo = false) {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, (t.rot || 0) * Math.PI / 2 + (t.ry || 0));
      p.set(t.cx ?? t.x, t.y ?? y, t.cz ?? t.z);
      s.setScalar(t.s ?? scale);
      m4.compose(p, q, s);
      im.setMatrixAt(i, m4);
    });
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.userData.ownGeo = ownGeo;
    return im;
  }

  rebuild() {
    const d = this.data, G = KENNEY.geo;
    this.clearGroup(this.gTrack); this.clearGroup(this.gParts); this.clearGroup(this.gDeco); this.clearGroup(this.gHills); this.clearGroup(this.gMarks);
    // Gelände nachziehen (nach Rückgängig, Laden, neuer Strecke oder anderer Welt)
    if (d.land !== this._landRef) this.loadLand();
    const pkey = JSON.stringify(d.path);
    if (pkey !== this._pathKey) { this._pathKey = pkey; this.computeTrackDist(); this.terrainDirty = true; }
    const tkey = `${d.world.biome}${this.manual ? 'M' : 'A'}`;
    if (tkey !== this._terrKey) { this._terrKey = tkey; this.terrainDirty = true; }
    if (this.terrainDirty) { this.terrainDirty = false; this.updateTerrain(); }
    this.water.position.y = this.waterY();
    this.water.visible = this.minTerrainY < this.waterY() + 0.05;
    if (this.sel >= d.props.length) this.sel = -1;
    const tiles = pathTiles(d.path, d.closed);
    this.tiles = tiles;
    const fin = d.closed && d.finish ? tiles.find((t) => t.i === d.finish[0] && t.j === d.finish[1] && t.type === 'S') : null;
    // Höhen: bei geschlossener, gültiger Runde mit Steigungen, sonst jede Kachel flach auf ihrer Stufe
    const vkeys = visitKeys(d.path);
    this.vkeys = vkeys;
    const lv = tiles.map((t, k) => (d.levels[vkeys[k]] | 0));
    let model = null;
    this.liftErr = null;
    if (d.closed && tiles.length >= 4 && lv.some((v) => v > 0)) {
      const n = tiles.length;
      const fi = Math.max(0, fin ? tiles.indexOf(fin) : 0);
      const rot = (a) => a.slice(fi).concat(a.slice(0, fi));
      const res = solveLift(rot(tiles).map((t) => ({ ...t })), rot(lv));
      if (res.err) this.liftErr = res.err;
      else {
        const edges = new Array(n);
        res.edges.forEach((e, k) => { edges[(k + fi) % n] = e; });
        model = liftModel(tiles, edges);
      }
    }
    this.liftModel = model;
    const tileY = (k, f = 0) => (model ? model.tileY(k, f) : BASE_Y + lv[k] * LEVEL_H);
    this.tileYOf = tileY;
    const S = [], C = [], F = [];
    tiles.forEach((t, k) => {
      if (model && model.isSlope(k)) {
        const m = new THREE.Mesh(bendGeometry(G.straight, model, k), KENNEY.mats.base);
        m.position.set(t.cx, BASE_Y, t.cz); m.rotation.y = (t.rot || 0) * Math.PI / 2; m.scale.setScalar(TS);
        m.userData.ownGeo = true;
        this.gTrack.add(m);
        return;
      }
      (t === fin ? F : t.type === 'S' ? S : C).push({ ...t, y: tileY(k) });
    });
    const mat = KENNEY.mats.base;
    if (S.length) this.gTrack.add(this.instanced(G.straight, mat, S, BASE_Y));
    if (C.length) this.gTrack.add(this.instanced(G.corner, mat, C, BASE_Y));
    if (F.length) this.gTrack.add(this.instanced(G.finish, mat, F, BASE_Y));
    if (model && model.hasLift) { const w = supportWalls(model, this.wallMat); if (w) { w.userData.ownGeo = true; this.gTrack.add(w); } }
    else if (!model && lv.some((v) => v > 0)) {
      // ungültige/offene Höhen: einfache Sockel zeigen
      const box = new THREE.BoxGeometry(TILE, 1, TILE);
      const items = tiles.map((t, k) => ({ x: t.cx, z: t.cz, y: BASE_Y + lv[k] * LEVEL_H / 2 - 0.02, lv: lv[k] })).filter((o) => o.lv > 0);
      const im = new THREE.InstancedMesh(box, this.wallMat, items.length);
      const m4 = new THREE.Matrix4();
      items.forEach((o, q) => { m4.makeScale(1, o.lv * LEVEL_H, 1).setPosition(o.x, o.y, o.z); im.setMatrixAt(q, m4); });
      im.userData.ownGeo = true;
      this.gTrack.add(im);
    }
    // Fahrtrichtung
    if (tiles.length > 1) {
      const ag = new THREE.PlaneGeometry(2.2, 2.2); ag.rotateX(-Math.PI / 2);
      const arrows = tiles.map((t, k) => ({ x: t.cx, z: t.cz, y: tileY(k, 0.5) + 0.08, ry: Math.atan2(DIRS[t.dout][0], DIRS[t.dout][1]) + Math.PI, s: 1 }));
      const im = this.instanced(ag, this.arrowMat, arrows, BASE_Y + 0.08, 1, true);
      im.renderOrder = 5;
      this.gMarks.add(im);
    }
    // Enden einer offenen Strecke
    if (!d.closed && d.path.length) {
      const cg = new THREE.CircleGeometry(1.1, 24); cg.rotateX(-Math.PI / 2);
      const a = new THREE.Mesh(cg, this.endMat[0]); a.position.set(d.path[0][0] * TILE, tileY(0) + 0.12, d.path[0][1] * TILE); a.renderOrder = 6;
      this.gMarks.add(a);
      if (d.path.length > 1) {
        const b = new THREE.Mesh(cg.clone(), this.endMat[1]); b.userData.ownGeo = true;
        const L = d.path[d.path.length - 1];
        b.position.set(L[0] * TILE, tileY(d.path.length - 1) + 0.12, L[1] * TILE); b.renderOrder = 6;
        this.gMarks.add(b);
      }
      a.userData.ownGeo = true;
    }
    // Umleitungs-Vorschau
    const g = this.gesture;
    if (g && g.mode === 'reroute' && g.detour.length) {
      const qg = new THREE.PlaneGeometry(TILE * 0.8, TILE * 0.8); qg.rotateX(-Math.PI / 2);
      const im = this.instanced(qg, this.ghostMat, g.detour.map((c) => ({ x: c[0] * TILE, z: c[1] * TILE, s: 1 })), BASE_Y + 0.1, 1, true);
      im.renderOrder = 6;
      this.gMarks.add(im);
    }
    // Beläge als farbige Flächen
    const SC = [null, 0x6b4a2c, 0xe2cf98, 0x2fb5c2];
    for (let sv = 1; sv <= 3; sv++) {
      const list = tiles.map((t, k) => ({ t, k })).filter((o) => (d.surfs[`${o.t.i},${o.t.j}`] | 0) === sv);
      if (!list.length) continue;
      const qg = new THREE.PlaneGeometry(TILE * 0.995, TILE * 0.995); qg.rotateX(-Math.PI / 2);
      if (!this.surfMats) this.surfMats = {};
      if (!this.surfMats[sv]) this.surfMats[sv] = new THREE.MeshBasicMaterial({ color: SC[sv], transparent: true, opacity: sv === 3 ? 0.75 : 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const im = this.instanced(qg, this.surfMats[sv], list.map((o) => ({ x: o.t.cx, z: o.t.cz, y: tileY(o.k, 0.5) + (sv === 3 ? 0.3 : 0.03), s: 1 })), BASE_Y, 1, true);
      im.renderOrder = 2;
      this.gParts.add(im);
    }
    // Teile
    const tmap = new Map(tiles.map((t, k) => [`${t.i},${t.j}`, { ...t, k }]));
    const bumps = [], pads = [];
    for (const [k, p] of Object.entries(d.pieces)) {
      const t = tmap.get(k);
      if (!t) continue;
      const [fx, fz] = DIRS[t.dout];
      const nx = fz, nz = -fx;
      if (p.type === 'ramp') {
        const rm = rampMesh({ cx: t.cx, cz: t.cz, y: tileY(t.k, 0.5), fx, fz, a0: -2.1 * TS / 0.9, a1: 1.6 * TS / 0.9, h: 0.85, hw: HW - 0.15 }, this.rampMats);
        rm.userData.ownGeo = true;
        this.gParts.add(rm);
      }
      else if (p.type === 'bump') bumps.push({ x: t.cx + nx * p.lat, z: t.cz + nz * p.lat, y: tileY(t.k, 0.5) + 0.01 });
      else if (p.type === 'pad') pads.push({ x: t.cx + nx * p.lat, z: t.cz + nz * p.lat, y: tileY(t.k, 0.5) + 0.06, ry: Math.atan2(fx, fz), s: 1 });
    }
    if (bumps.length) this.gParts.add(this.instanced(G.bump, mat, bumps, BASE_Y + 0.01));
    if (pads.length) {
      const pg = new THREE.PlaneGeometry(2.5, 4.4); pg.rotateX(-Math.PI / 2);
      const im = this.instanced(pg, this.padMat, pads, BASE_Y + 0.06, 1, true);
      im.renderOrder = 4;
      this.gParts.add(im);
    }
    // Deko
    this.rebuildDeco();
    // Hügel
    for (const [x, z, r, h] of d.hills) {
      const geo = new THREE.SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: h > 0 ? 0x6f9a4a : 0x3f78b8, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }));
      m.scale.set(r * 0.62, h * 0.8, r * 0.62);
      m.position.set(x, BASE_Y, z);
      m.userData.ownGeo = true; m.userData.ownMat = true;
      m.renderOrder = 3;
      this.gHills.add(m);
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.25, r, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: h > 0 ? 0x8fd35a : 0x6ab0ff, transparent: true, opacity: 0.8, depthWrite: false }));
      ring.position.set(x, BASE_Y + 0.05, z);
      ring.userData.ownGeo = true; ring.userData.ownMat = true;
      this.gHills.add(ring);
    }
    this.updateStatus();
    this.autosave();
  }

  // ------------------------------------------------------------ Gelände
  get manual() { return !!(this.data.land && this.data.land.manual); }
  waterY() { return this.manual ? LAND_WATER : Math.min((BIOMES[this.data.world.biome] || {}).water ?? -5, BASE_Y - 2.2); }

  loadLand() {
    const { H, P } = decodeLand(this.data.land);
    this.H.set(H); this.P.set(P);
    this._landRef = this.data.land;
    this.terrainDirty = true;
  }

  storeLand() {
    const enc = encodeLand(this.H, this.P);
    const manual = this.manual;
    this.data.land = enc || manual ? { manual, ...(enc || {}) } : null;
    this._landRef = this.data.land;
  }

  /** Abstand jedes Rasterpunkts zur nächsten Streckenkachel (für den flachen Streckenrand) */
  computeTrackDist() {
    const N = LG.n, D = this.trackDist, half = TILE / 2, R = 26, c = LG.cell;
    D.fill(99);
    for (const [ti, tj] of this.data.path) {
      const cx = ti * TILE, cz = tj * TILE;
      const i0 = Math.max(0, Math.floor((cx - half - R - LG.x0) / c)), i1 = Math.min(N - 1, Math.ceil((cx + half + R - LG.x0) / c));
      const j0 = Math.max(0, Math.floor((cz - half - R - LG.x0) / c)), j1 = Math.min(N - 1, Math.ceil((cz + half + R - LG.x0) / c));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const dx = Math.max(0, Math.abs(LG.x0 + i * c - cx) - half), dz = Math.max(0, Math.abs(LG.x0 + j * c - cz) - half);
        const dd = Math.hypot(dx, dz), k = j * N + i;
        if (dd < D[k]) D[k] = dd;
      }
    }
  }

  /** Anzeige-Höhen, Normalen und Farben (ganz oder ein Ausschnitt) */
  updateTerrain(i0 = 0, i1 = LG.n - 1, j0 = 0, j1 = LG.n - 1) {
    const N = LG.n, c = LG.cell, geo = this.ground.geometry;
    const pos = geo.attributes.position.array, col = geo.attributes.color.array, nrm = geo.attributes.normal.array;
    const full = i0 === 0 && j0 === 0 && i1 === N - 1 && j1 === N - 1;
    const cBase = new THREE.Color(GROUND[this.data.world.biome] || GROUND.meadow);
    const cP = PAINTS.map((pp) => (pp ? new THREE.Color(pp.color) : null));
    const cDirt = new THREE.Color(0x8a6a48), cSand = new THREE.Color(0xcdbb86), cRock = new THREE.Color(0x8d8a84);
    const wy = this.waterY();
    const a0 = Math.max(0, i0 - 1), a1 = Math.min(N - 1, i1 + 1), b0 = Math.max(0, j0 - 1), b1 = Math.min(N - 1, j1 + 1);
    for (let j = b0; j <= b1; j++) for (let i = a0; i <= a1; i++) {
      const k = j * N + i, d = this.trackDist[k];
      const h = LAND_BASE + this.H[k];
      const w = d >= 98 ? 1 : smoothstep(0.7, 24, d);
      pos[k * 3 + 1] = (BASE_Y - 0.04) + (h - (BASE_Y - 0.04)) * w;
    }
    const tmp = new THREE.Color();
    let minY = full ? Infinity : this.minTerrainY;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * N + i;
      const y = pos[k * 3 + 1];
      const hl = pos[(j * N + Math.max(0, i - 1)) * 3 + 1], hr = pos[(j * N + Math.min(N - 1, i + 1)) * 3 + 1];
      const hd = pos[(Math.max(0, j - 1) * N + i) * 3 + 1], hu = pos[(Math.min(N - 1, j + 1) * N + i) * 3 + 1];
      let nx = hl - hr, ny = 2 * c, nz = hd - hu;
      const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      nrm[k * 3] = nx; nrm[k * 3 + 1] = ny; nrm[k * 3 + 2] = nz;
      const pk = this.P[k];
      tmp.copy(pk ? cP[pk] : cBase);
      if (!pk && ny < 0.8) tmp.lerp(cRock, smoothstep(0.8, 0.62, ny));
      if (y < wy + 1.2) tmp.lerp(cSand, smoothstep(wy + 1.2, wy + 0.2, y) * 0.8);
      const d = this.trackDist[k];
      if (d < 3) tmp.lerp(cDirt, (1 - d / 3) * 0.45);
      const sh = 0.86 + 0.14 * ((i * 7 + j * 13) % 5) / 4;
      col[k * 3] = tmp.r * sh; col[k * 3 + 1] = tmp.g * sh; col[k * 3 + 2] = tmp.b * sh;
      if (y < minY) minY = y;
    }
    this.minTerrainY = minY;
    for (const name of ['position', 'normal', 'color']) {
      const at = geo.attributes[name];
      at.clearUpdateRanges();
      if (!full) at.addUpdateRange(b0 * N * 3, (b1 - b0 + 1) * N * 3);
      at.needsUpdate = true;
    }
  }

  /** angezeigte Geländehöhe (bilinear) */
  terrainY(x, z) {
    const N = LG.n, fx = (x - LG.x0) / LG.cell, fz = (z - LG.x0) / LG.cell;
    if (fx < 0 || fz < 0 || fx >= N - 1 || fz >= N - 1) return BASE_Y - 0.6;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    const P = this.ground.geometry.attributes.position.array, k = j * N + i;
    return (P[k * 3 + 1] * (1 - u) + P[k * 3 + 4] * u) * (1 - v) + (P[(k + N) * 3 + 1] * (1 - u) + P[(k + N) * 3 + 4] * u) * v;
  }

  /** Strahl gegen das Gelände (schrittweise + Verfeinerung) */
  rayTerrain() {
    const o = this.ray.ray.origin, dv = this.ray.ray.direction;
    if (dv.y > -0.005) return null;
    let t = o.y > 50 ? (o.y - 50) / -dv.y : 0, prev = t;
    for (let it = 0; it < 1200; it++) {
      const y = o.y + dv.y * t;
      if (y <= this.terrainY(o.x + dv.x * t, o.z + dv.z * t)) {
        let lo = prev, hi = t;
        for (let b = 0; b < 10; b++) {
          const m = (lo + hi) / 2;
          if (o.y + dv.y * m <= this.terrainY(o.x + dv.x * m, o.z + dv.z * m)) hi = m; else lo = m;
        }
        return { x: o.x + dv.x * hi, y: o.y + dv.y * hi, z: o.z + dv.z * hi };
      }
      if (y < -40) break;
      prev = t; t += 0.5 + t * 0.004;
    }
    return null;
  }

  /** Höhen-Pinsel (pro Bild, solange gedrückt) */
  applyBrush(pt, dt) {
    const N = LG.n, c = LG.cell, t = this.tool, g = this.gesture;
    const rr = this.brush.r / c, k = this.brush.k;
    const ci = (pt.x - LG.x0) / c, cj = (pt.z - LG.x0) / c;
    const i0 = clamp(Math.floor(ci - rr), 1, N - 2), i1 = clamp(Math.ceil(ci + rr), 1, N - 2);
    const j0 = clamp(Math.floor(cj - rr), 1, N - 2), j1 = clamp(Math.ceil(cj + rr), 1, N - 2);
    if (i0 > i1 || j0 > j1) return;
    const H = this.H, src = t === 't_smooth' ? H.slice() : null;
    const tgtW = this.waterY() - LAND_BASE - 1.6;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dd = Math.hypot(i - ci, j - cj) / rr;
      if (dd >= 1) continue;
      const f = 0.5 + 0.5 * Math.cos(Math.PI * dd), q = j * N + i;
      if (t === 't_up') H[q] += f * k * dt * 7;
      else if (t === 't_down') H[q] -= f * k * dt * 7;
      else if (t === 't_smooth') {
        const avg = (src[q - N - 1] + src[q - N] + src[q - N + 1] + src[q - 1] + src[q] + src[q + 1] + src[q + N - 1] + src[q + N] + src[q + N + 1]) / 9;
        H[q] += (avg - H[q]) * Math.min(1, f * k * dt * 14);
      } else if (t === 't_flat') H[q] += (g.target - H[q]) * Math.min(1, f * k * dt * 10);
      else if (t === 't_water' && H[q] > tgtW) H[q] += (tgtW - H[q]) * Math.min(1, f * (0.3 + k) * dt * 5);
      H[q] = clamp(H[q], H_MIN, H_MAX);
    }
    g.changed = true;
    this.updateTerrain(i0, i1, j0, j1);
  }

  /** Bodenfarbe malen */
  paintBrush(pt) {
    const N = LG.n, c = LG.cell, v = Number(this.tool.slice(5)) | 0;
    const rr = this.brush.r / c;
    const ci = (pt.x - LG.x0) / c, cj = (pt.z - LG.x0) / c;
    const i0 = clamp(Math.floor(ci - rr), 0, N - 1), i1 = clamp(Math.ceil(ci + rr), 0, N - 1);
    const j0 = clamp(Math.floor(cj - rr), 0, N - 1), j1 = clamp(Math.ceil(cj + rr), 0, N - 1);
    let any = false;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (Math.hypot(i - ci, j - cj) > rr) continue;
      const q = j * N + i;
      if (this.P[q] !== v) { this.P[q] = v; any = true; }
    }
    if (any) { this.gesture.changed = true; this.updateTerrain(i0, i1, j0, j1); }
  }

  /** Höhe des Rasters (ohne Streckenrand) an einer Stelle */
  rawH(x, z) {
    const N = LG.n, i = clamp(Math.round((x - LG.x0) / LG.cell), 0, N - 1), j = clamp(Math.round((z - LG.x0) / LG.cell), 0, N - 1);
    return this.H[j * N + i];
  }

  // ------------------------------------------------------------ Öffnen / Schließen
  open(data) {
    if (data) this.data = data;
    else if (!this.loadedOnce) {
      try {
        const w = JSON.parse(localStorage.getItem(WIP) || 'null');
        if (w && Array.isArray(w.path)) { const base = emptyData(); if (!('land' in w)) base.land = null; this.data = Object.assign(base, w); }
      } catch { /* egal */ }
    }
    this.loadedOnce = true;
    this.active = true;
    $('editor').classList.remove('hidden');
    document.body.classList.add('editing');
    $('ed-name').value = this.data.name;
    this.renderPanel();
    this.rebuild();
    if (!this.viewSet) this.frame();
    this.resize();
  }

  hide() {
    this.active = false;
    this.cancelGesture();
    $('editor').classList.add('hidden');
    document.body.classList.remove('editing');
  }

  /** Kamera auf die Strecke ausrichten */
  frame() {
    const p = this.data.path;
    this.viewSet = true;
    if (!p.length) { this.view.tx = 0; this.view.tz = 0; this.view.dist = 110; return; }
    let a = Infinity, b = -Infinity, c = Infinity, e = -Infinity;
    for (const [i, j] of p) { a = Math.min(a, i); b = Math.max(b, i); c = Math.min(c, j); e = Math.max(e, j); }
    this.view.tx = ((a + b) / 2) * TILE; this.view.tz = ((c + e) / 2) * TILE;
    this.view.dist = clamp(Math.max(b - a + 3, e - c + 3) * TILE * 1.25, 45, 360);
  }

  resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
  }

  update(dt = 0) {
    const v = this.view;
    const pitch = v.top ? 1.5 : v.pitch;
    const c = Math.cos(pitch);
    this.camera.position.set(v.tx + Math.sin(v.yaw) * c * v.dist, BASE_Y + Math.sin(pitch) * v.dist, v.tz + Math.cos(v.yaw) * c * v.dist);
    this.camera.lookAt(v.tx, BASE_Y, v.tz);
    this.camera.updateMatrixWorld();
    const k = this.keysDown;
    if (dt && k && k.size) {
      const sp = v.dist * 0.9 / 60;
      const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
      if (k.has('up')) { v.tx += fx * sp; v.tz += fz * sp; }
      if (k.has('down')) { v.tx -= fx * sp; v.tz -= fz * sp; }
      if (k.has('left')) { v.tx += fz * sp; v.tz -= fx * sp; }
      if (k.has('right')) { v.tx -= fz * sp; v.tz += fx * sp; }
    }
    // Modellieren, solange gedrückt
    if (dt && this.gesture && this.gesture.mode === 'sculpt' && this.hoverPoint && this.pointers.size === 1) this.applyBrush(this.hoverPoint, Math.min(dt, 0.05));
    // Geisterbild des gewählten Objekts
    const ghostOn = !!PROP_TOOLS[this.tool] && !!this.hoverPoint && this.active && !this.modalOpen;
    this.ghost.visible = ghostOn;
    if (ghostOn) {
      const kind = this.tool, def = ITEMS[kind] || {};
      if (this.ghostKind !== kind) {
        this.ghostKind = kind;
        this.ghost.geometry = kind === 'tent' ? KENNEY.geo.tents : itemGeometry(kind);
        this.ghost.material = kind === 'tent' ? this.ghostMatK || (this.ghostMatK = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false })) : this.ghostMat;
      }
      const sc = this.place.size * (def.s || 1) * (kind === 'tent' ? TS : 1);
      const onTrack = this.hoverCell && this.indexOf(this.hoverCell) >= 0;
      this.ghost.material.opacity = onTrack ? 0.18 : 0.55;
      this.ghost.scale.setScalar(sc);
      this.ghost.rotation.y = (this.place.rot * Math.PI) / 180;
      this.ghost.position.set(this.hoverPoint.x, this.terrainY(this.hoverPoint.x, this.hoverPoint.z), this.hoverPoint.z);
    }
    this.grid.visible = this.showGrid && (this.tab === 'track' || this.tab === 'parts');
    this.updateSel();
    // Hover-Markierung
    const hc = this.hoverCell, tool = this.tool;
    const cellTool = ['draw', 'erase', 'finish', 'ramp', 'bump', 'pad', 'piece_erase', 'tents', 'raise', 'lower', 'surf0', 'surf1', 'surf2', 'surf3'].includes(tool);
    const brushTool = !!TERRAIN_TOOLS[tool] || /^paint\d$/.test(tool);
    const ringTool = brushTool || ['deco_erase', 'hill', 'valley', 'hill_erase', 'obj_erase'].includes(tool);
    this.hoverQuad.visible = !!hc && cellTool && this.active && !this.modalOpen;
    this.hoverRing.visible = !!this.hoverPoint && ringTool && this.active && !this.modalOpen;
    if (hc) {
      const k = this.indexOf(hc);
      this.hoverQuad.position.set(hc[0] * TILE, (k >= 0 && this.tileYOf ? this.tileYOf(k, 0.5) : BASE_Y) + 0.15, hc[1] * TILE);
    }
    if (this.hoverPoint) {
      const r = brushTool || tool === 'hill' || tool === 'valley' ? this.brush.r : tool === 'hill_erase' ? 3 : tool === 'obj_erase' ? 2.6 : tool.endsWith('erase') ? 2.2 : 1.2;
      this.hoverRing.scale.set(r, 1, r);
      this.hoverRing.position.set(this.hoverPoint.x, (this.hoverPoint.y ?? BASE_Y) + 0.2, this.hoverPoint.z);
    }
    if (hc) {
      const ok = this.canApply(hc);
      this.hoverMat.color.set(ok ? 0xffffff : 0xff5a4a);
    }
  }

  render() { this.renderer.render(this.scene, this.camera); }

  // ------------------------------------------------------------ Rückgängig
  snapshot() {
    this.undoStack.push(JSON.stringify(this.data));
    if (this.undoStack.length > 80) this.undoStack.shift();
    this.redoStack.length = 0;
  }
  dropSnapshot() { this.undoStack.pop(); }
  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(this.undoStack.pop());
    $('ed-name').value = this.data.name;
    this.rebuild();
    if (this.tab === 'world' || this.tab === 'deco' || this.tab === 'terrain') this.renderPanel();
  }
  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(this.redoStack.pop());
    $('ed-name').value = this.data.name;
    this.rebuild();
  }

  autosave() {
    try { localStorage.setItem(WIP, JSON.stringify(this.data)); } catch { /* egal */ }
  }

  // ------------------------------------------------------------ Werkzeuge
  indexOf(c) { return this.data.path.findIndex((p) => same(p, c)); }
  /** Höhen-Schlüssel der angeklickten Überfahrt (bei Kreuzungen die obere, wenn sie getroffen wurde) */
  levelKey(c) {
    const k = ckey(c);
    if (this.data.path.filter((p) => same(p, c)).length < 2) return k;
    return this.pickVisit === 1 ? k + '~' : k;
  }
  tileAt(c) { return (this.tiles || []).find((t) => t.i === c[0] && t.j === c[1]) || null; }
  tentAt(c) { return this.data.tents.findIndex((t) => t[0] === c[0] && t[1] === c[1]); }

  canApply(c) {
    const d = this.data, t = this.tool, k = this.indexOf(c);
    switch (t) {
      case 'draw':
        if (!d.path.length) return this.tentAt(c) < 0;
        if (d.closed) return k >= 0;
        return same(c, d.path[d.path.length - 1]) || same(c, d.path[0]);
      case 'erase': return k >= 0;
      case 'finish': { const tl = this.tileAt(c); return d.closed && tl && tl.type === 'S'; }
      case 'ramp': case 'bump': case 'pad': { const tl = this.tileAt(c); return !!tl && tl.type === 'S' && !(d.finish && same(c, d.finish)); }
      case 'piece_erase': return !!d.pieces[ckey(c)];
      case 'raise': return k >= 0 && (d.levels[this.levelKey(c)] | 0) < MAX_LEVEL;
      case 'surf0': case 'surf1': case 'surf2': case 'surf3': return k >= 0;
      case 'lower': return k >= 0 && (d.levels[this.levelKey(c)] | 0) > 0;
      case 'tents': return k < 0;
      default: return true;
    }
  }

  toolDown(cell, pt) {
    const d = this.data, t = this.tool;
    if (t === 'draw') return this.drawDown(cell);
    if (t === 'erase') return this.eraseCell(cell);
    if (t === 'finish') {
      const tl = this.tileAt(cell);
      if (!d.closed) return this.toast('Schließe zuerst die Runde.');
      if (!tl) return this.toast('Tippe auf eine Kachel der Strecke.');
      if (tl.type !== 'S') return this.toast('Start/Ziel geht nur auf einer Geraden.');
      this.snapshot(); d.finish = [cell[0], cell[1]];
      delete d.pieces[ckey(cell)];
      return this.rebuild();
    }
    if (t === 'ramp' || t === 'bump' || t === 'pad') {
      const tl = this.tileAt(cell);
      if (!tl) return this.toast('Teile kommen auf die Strecke – tippe auf eine Gerade.');
      if (tl.type !== 'S') return this.toast('Teile gehen nur auf geraden Kacheln.');
      if (d.finish && same(cell, d.finish)) return this.toast('Auf Start/Ziel ist kein Platz für Teile.');
      const [fx, fz] = DIRS[tl.dout];
      const lat0 = (pt.x - tl.cx) * fz + (pt.z - tl.cz) * -fx;
      const lat = t === 'ramp' ? 0 : Math.abs(lat0) < 1.1 ? 0 : Math.sign(lat0) * (t === 'bump' ? 2.0 : 1.9);
      const k = ckey(cell), cur = d.pieces[k];
      this.snapshot();
      if (cur && cur.type === t && Math.abs(cur.lat - lat) < 0.1) delete d.pieces[k];
      else d.pieces[k] = { type: t, lat };
      return this.rebuild();
    }
    if (/^surf\d$/.test(t)) {
      this.snapshot();
      this.gesture = { mode: 'surf', done: new Set(), changed: false };
      this.applySurf(cell);
      return;
    }
    if (t === 'raise' || t === 'lower') {
      this.snapshot();
      this.gesture = { mode: 'level', done: new Set(), changed: false };
      this.applyLevel(cell);
      return;
    }
    if (t === 'piece_erase') {
      const k = ckey(cell);
      if (!d.pieces[k]) return;
      this.snapshot(); delete d.pieces[k];
      return this.rebuild();
    }
    if (t === 'tents') {
      if (this.indexOf(cell) >= 0) return this.toast('Zelte kommen neben die Strecke.');
      this.snapshot();
      const i = this.tentAt(cell);
      if (i >= 0) d.tents[i][2] = (d.tents[i][2] + 1) & 3;
      else d.tents.push([cell[0], cell[1], 0]);
      return this.rebuild();
    }
    if (t === 'deco_erase') {
      let best = -1, bd = 2.4;
      d.props.forEach((p, i) => { const dd = Math.hypot(p[1] - pt.x, p[2] - pt.z); if (dd < bd) { bd = dd; best = i; } });
      const ti = this.tentAt(cell);
      if (best < 0 && ti < 0) return;
      this.snapshot();
      if (best >= 0) d.props.splice(best, 1); else d.tents.splice(ti, 1);
      this.gesture = { mode: 'erase-drag' };
      return this.rebuild();
    }
    if (TERRAIN_TOOLS[t]) {
      this.snapshot();
      this.gesture = { mode: 'sculpt', changed: false, target: this.rawH(pt.x, pt.z) };
      this.applyBrush(pt, 1 / 30);
      return;
    }
    if (/^paint\d$/.test(t)) {
      this.snapshot();
      this.gesture = { mode: 'paintland', changed: false };
      this.paintBrush(pt);
      return;
    }
    if (t === 'select') return this.selectDown(pt);
    if (t === 'obj_erase') {
      this.snapshot();
      this.gesture = { mode: 'objerase', changed: false };
      this.eraseItems(pt);
      return;
    }
    if (PROP_TOOLS[t]) {
      this.snapshot();
      this.gesture = { mode: 'paint', last: null, any: false };
      this.paintProp(pt);
      if (!this.gesture.any) { this.dropSnapshot(); this.gesture = null; }
      return;
    }
    if (t === 'hill' || t === 'valley') {
      this.snapshot();
      d.hills.push([Math.round(pt.x * 10) / 10, Math.round(pt.z * 10) / 10, this.brush.r, (t === 'hill' ? 1 : -1) * this.brush.h]);
      return this.rebuild();
    }
    if (t === 'hill_erase') {
      let best = -1, bd = Infinity;
      d.hills.forEach((h, i) => { const dd = Math.hypot(h[0] - pt.x, h[1] - pt.z); if (dd < h[2] && dd < bd) { bd = dd; best = i; } });
      if (best < 0) return;
      this.snapshot(); d.hills.splice(best, 1);
      return this.rebuild();
    }
  }

  applySurf(cell) {
    const g = this.gesture, d = this.data;
    const key = ckey(cell);
    if (!g || g.done.has(key) || this.indexOf(cell) < 0) return;
    g.done.add(key);
    const nv = Number(this.tool.slice(4));
    if (nv === 3 && (d.levels[key] | 0) > 0) { this.toast('Wasser geht nur auf Bodenhöhe.'); return; }
    const cur = d.surfs[key] | 0;
    if (cur === nv) return;
    if (nv) d.surfs[key] = nv; else delete d.surfs[key];
    g.changed = true;
    this.rebuild();
  }

  applyLevel(cell) {
    const g = this.gesture, d = this.data;
    const key = this.levelKey(cell);
    if (!g || g.done.has(key) || this.indexOf(cell) < 0) return;
    g.done.add(key);
    const cur = d.levels[key] | 0;
    const nv = clamp(cur + (this.tool === 'raise' ? 1 : -1), 0, MAX_LEVEL);
    if (nv === cur) return;
    if (nv) d.levels[key] = nv; else delete d.levels[key];
    this.rebuild();
    if (this.liftErr) {
      if (cur) d.levels[key] = cur; else delete d.levels[key];
      this.toast(this.liftErr);
      this.rebuild();
      return;
    }
    g.changed = true;
  }

  paintProp(pt) {
    const d = this.data, g = this.gesture, def = ITEMS[this.tool] || {};
    const spacing = (def.sp || 3) * Math.max(0.6, this.place.size);
    if (g.last && Math.hypot(pt.x - g.last.x, pt.z - g.last.z) < spacing) return;
    const c = [Math.round(pt.x / TILE), Math.round(pt.z / TILE)];
    if (this.indexOf(c) >= 0) { if (!g.last) this.toast('Objekte kommen neben die Strecke, nicht auf die Fahrbahn.'); return; }
    if (this.tentAt(c) >= 0) return;
    if (d.props.length >= 1500) { this.toast('Maximal 1500 Objekte.'); return; }
    const rot = this.place.rndRot ? Math.random() * Math.PI * 2 : (this.place.rot * Math.PI) / 180;
    const sc = clamp(this.place.size * (def.s || 1) * (this.place.rndSize ? 0.85 + Math.random() * 0.3 : 1), 0.5, 4);
    d.props.push([this.tool, Math.round(pt.x * 10) / 10, Math.round(pt.z * 10) / 10, Math.round(rot * 100) / 100, Math.round(sc * 100) / 100]);
    g.last = { x: pt.x, z: pt.z };
    g.any = true;
    this.rebuildDeco();
    this.updateStatus();
  }

  /** Objekte (Editor-Ansicht) neu aufbauen */
  rebuildDeco() {
    const d = this.data, G = KENNEY.geo, mat = KENNEY.mats.base;
    this.clearGroup(this.gDeco);
    if (d.tents.length) this.gDeco.add(this.instanced(G.tents, mat, d.tents.map(([i, j, r]) => ({ cx: i * TILE, cz: j * TILE, rot: r })), BASE_Y - 0.01));
    const byKind = {};
    d.props.forEach((p) => { (byKind[p[0]] ||= []).push({ x: p[1], z: p[2], y: this.terrainY(p[1], p[2]), ry: p[3] || 0, s: p[4] || 1 }); });
    for (const [kind, list] of Object.entries(byKind)) {
      if (kind === 'tent') { this.gDeco.add(this.instanced(G.tents, mat, list.map((t) => ({ ...t, s: t.s * TS })), BASE_Y, TS)); continue; }
      this.gDeco.add(this.instanced(itemGeometry(kind), this.itemMat, list, BASE_Y, 1));
    }
    this.updateSel();
    this.autosave();
  }

  itemAt(pt) {
    let best = -1, bd = Infinity;
    this.data.props.forEach((p, i) => {
      const r = Math.max(0.9, ((ITEMS[p[0]] || {}).r || 1) * (p[4] || 1) * 0.9);
      const dd = Math.hypot(p[1] - pt.x, p[2] - pt.z) / r;
      if (dd < 1 && dd < bd) { bd = dd; best = i; }
    });
    return best;
  }

  selectDown(pt) {
    const i = this.itemAt(pt);
    this.sel = i;
    if (i >= 0) {
      const p = this.data.props[i];
      this.gesture = { mode: 'move', sx: pt.x, sz: pt.z, ox: p[1], oz: p[2], snap: false };
    }
    this.updateSel();
    this.renderInspector();
  }

  eraseItems(pt) {
    const d = this.data, r = 2.6;
    const before = d.props.length;
    d.props = d.props.filter((p) => Math.hypot(p[1] - pt.x, p[2] - pt.z) > Math.max(r, ((ITEMS[p[0]] || {}).r || 1) * (p[4] || 1) * 0.6));
    if (d.props.length !== before) { this.gesture.changed = true; this.sel = -1; this.rebuildDeco(); this.updateStatus(); }
  }

  updateSel() {
    const p = this.sel >= 0 ? this.data.props[this.sel] : null;
    this.selRing.visible = !!p && this.active;
    if (p) {
      const r = Math.max(1, ((ITEMS[p[0]] || {}).r || 1) * (p[4] || 1));
      this.selRing.scale.set(r, 1, r);
      this.selRing.position.set(p[1], this.terrainY(p[1], p[2]) + 0.15, p[2]);
    }
  }

  /** ausgewähltes Objekt ändern (Drehung in Grad, Größe als Faktor) */
  editSel(fn) {
    const p = this.sel >= 0 ? this.data.props[this.sel] : null;
    if (!p) return false;
    this.snapshot();
    fn(p);
    p[3] = Math.round(((p[3] % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) * 100) / 100;
    p[4] = Math.round(clamp(p[4] || 1, 0.5, 4) * 100) / 100;
    this.rebuildDeco();
    this.renderInspector();
    return true;
  }
  rotateSel(deg) { return this.editSel((p) => { p[3] = (p[3] || 0) + (deg * Math.PI) / 180; }); }
  deleteSel() {
    if (this.sel < 0) return;
    this.snapshot();
    this.data.props.splice(this.sel, 1);
    this.sel = -1;
    this.rebuildDeco(); this.renderInspector(); this.updateStatus();
  }
  duplicateSel() {
    const p = this.sel >= 0 ? this.data.props[this.sel] : null;
    if (!p || this.data.props.length >= 1500) return;
    this.snapshot();
    const r = Math.max(1.5, ((ITEMS[p[0]] || {}).r || 1) * (p[4] || 1) * 1.6);
    this.data.props.push([p[0], Math.round((p[1] + r) * 10) / 10, Math.round((p[2] + r * 0.4) * 10) / 10, p[3], p[4]]);
    this.sel = this.data.props.length - 1;
    this.rebuildDeco(); this.renderInspector(); this.updateStatus();
  }

  toolMove(cell, pt) {
    const g = this.gesture;
    if (!g) return;
    if (g.mode === 'paint') return this.paintProp(pt);
    if (g.mode === 'paintland') return this.paintBrush(pt);
    if (g.mode === 'sculpt') return;
    if (g.mode === 'objerase') return this.eraseItems(pt);
    if (g.mode === 'move') {
      const p = this.data.props[this.sel];
      if (!p) return;
      if (!g.snap) { if (Math.hypot(pt.x - g.sx, pt.z - g.sz) < 0.3) return; this.snapshot(); g.snap = true; }
      p[1] = Math.round((g.ox + pt.x - g.sx) * 10) / 10; p[2] = Math.round((g.oz + pt.z - g.sz) * 10) / 10;
      this.rebuildDeco();
      return;
    }
    if (g.mode === 'level') return this.applyLevel(cell);
    if (g.mode === 'surf') return this.applySurf(cell);
    if (g.mode === 'erase-drag') {
      const d = this.data;
      const i = d.props.findIndex((p) => Math.hypot(p[1] - pt.x, p[2] - pt.z) < 2.4);
      if (i >= 0) { d.props.splice(i, 1); this.rebuild(); }
      return;
    }
    if (g.mode !== 'extend' && g.mode !== 'reroute') return;
    let cur = g.last;
    let guard = 0;
    while (!same(cur, cell) && guard++ < 60) {
      const dx = cell[0] - cur[0], dz = cell[1] - cur[1];
      const step = Math.abs(dx) >= Math.abs(dz) ? [cur[0] + Math.sign(dx), cur[1]] : [cur[0], cur[1] + Math.sign(dz)];
      if (!this.drawStep(step)) break;
      cur = step;
      if (!this.gesture || this.gesture.mode === 'done') break;
    }
    this.rebuild();
  }

  drawDown(cell) {
    const d = this.data;
    const k = this.indexOf(cell);
    if (!d.path.length) {
      if (this.tentAt(cell) >= 0) return this.toast('Dort steht ein Zeltplatz.');
      this.snapshot();
      d.path = [cell]; d.closed = false; d.finish = null;
      this.gesture = { mode: 'extend', last: cell, changed: true };
      return this.rebuild();
    }
    if (!d.closed) {
      if (same(cell, d.path[d.path.length - 1])) { this.snapshot(); this.gesture = { mode: 'extend', last: cell }; return; }
      if (same(cell, d.path[0])) {
        this.snapshot();
        d.path.reverse();
        this.flipPieces();
        this.gesture = { mode: 'extend', last: cell, changed: true };
        return this.rebuild();
      }
      return this.toast('Zeichne am Ende weiter (gelber Punkt) – oder „Neu“ für eine neue Strecke.');
    }
    if (k >= 0) {
      this.snapshot();
      this.gesture = { mode: 'reroute', a: k, detour: [], last: cell };
      return;
    }
    this.toast('Zum Umleiten auf der Strecke anfangen und zu einer anderen Stelle der Strecke ziehen.');
  }

  drawStep(c) {
    const g = this.gesture, d = this.data;
    if (g.mode === 'extend') {
      const n = d.path.length;
      if (n >= 2 && same(c, d.path[n - 2])) {
        const r = d.path.pop();
        if (this.indexOf(r) >= 0) { delete d.levels[ckey(r) + '~']; g.crossDir = null; }   // Kreuzung zurückgenommen
        else delete d.pieces[ckey(r)];
        g.last = c; g.changed = true;
        return true;
      }
      if (n >= 4 && same(c, d.path[0])) {
        d.closed = true;
        if (!d.finish || this.indexOf(d.finish) < 0) {
          const tiles = analyzeCells(d.path);
          const f = autoFinish(tiles);
          d.finish = f >= 0 ? [d.path[f][0], d.path[f][1]] : null;
        }
        this.gesture = { mode: 'done', changed: true };
        this.toast('Runde geschlossen! Mit „Testen“ kannst du sie fahren.');
        return false;
      }
      // nach einer Kreuzung geht es geradeaus weiter (die Kachel danach liegt auf Brückenhöhe)
      if (g.crossDir != null) {
        if (dirOf(d.path[n - 1], c) !== g.crossDir) { if (!g.warned) { this.toast('Nach einer Kreuzung geht es erst geradeaus weiter.'); g.warned = true; } return false; }
        if (this.indexOf(c) >= 0 || this.tentAt(c) >= 0) return false;
        d.path.push(c);
        if (g.crossLv) d.levels[visitKeys(d.path)[d.path.length - 1]] = g.crossLv;
        g.crossDir = null; g.last = c; g.changed = true;
        return true;
      }
      const kk = this.indexOf(c);
      if (kk >= 0) {
        // Kreuzung: quer über eine gerade Kachel der Strecke -> Brücke
        const dir = dirOf(d.path[n - 1], c);
        const cnt = d.path.filter((p) => same(p, c)).length;
        const straight = kk > 0 && kk < n - 1 && dirOf(d.path[kk - 1], c) === dirOf(c, d.path[kk + 1]);
        if (cnt !== 1 || !straight || dirOf(d.path[kk - 1], c) % 2 === dir % 2) {
          if (!g.warned) { this.toast('Kreuzen geht nur quer über eine gerade Kachel.'); g.warned = true; }
          return false;
        }
        d.path.push(c);
        const lo = d.levels[ckey(c)] | 0;
        const hi = Math.min(MAX_LEVEL, lo + 1);
        if (hi > lo) d.levels[ckey(c) + '~'] = hi; else { d.levels[ckey(c)] = 0; d.levels[ckey(c) + '~'] = 1; }
        g.crossDir = dir; g.crossLv = d.levels[ckey(c) + '~'];
        g.last = c; g.changed = true;
        this.toast('Brücke gebaut! Die Geraden davor und danach steigen an – dort keine Kurve direkt an die Brücke setzen.');
        return true;
      }
      if (this.tentAt(c) >= 0) { this.toast('Dort steht ein Zeltplatz.'); return false; }
      if (d.path.length >= 300) return false;
      d.path.push(c);
      g.last = c; g.changed = true;
      return true;
    }
    if (g.mode === 'reroute') {
      const det = g.detour;
      const back = det.length >= 2 ? det[det.length - 2] : det.length === 1 ? d.path[g.a] : null;
      if (back && same(c, back)) { det.pop(); g.last = c; return true; }
      const pos = this.indexOf(c);
      if (pos >= 0) {
        if (pos === g.a) { if (!det.length) { g.last = c; return true; } return false; }
        if (!det.length && !adj(d.path[g.a], c)) return false;
        this.applyReroute(g.a, pos, det.slice());
        this.gesture = { mode: 'done', changed: true };
        return false;
      }
      if (det.some((q) => same(q, c)) || this.tentAt(c) >= 0) return false;
      det.push(c); g.last = c;
      return true;
    }
    return false;
  }

  applyReroute(a, b, det) {
    const d = this.data, P = d.path, n = P.length;
    const f = (b - a - 1 + n) % n, bk = n - 2 - f;
    let res;
    if (f <= bk) {
      res = [P[a], ...det];
      for (let k = b; k !== a; k = (k + 1) % n) res.push(P[k]);
    } else {
      res = [];
      for (let k = a; ; k = (k + 1) % n) { res.push(P[k]); if (k === b) break; }
      res.push(...det.slice().reverse());
    }
    if (res.length < 4) { this.toast('So würde die Runde zu kurz.'); return; }
    const keep = new Set(res.map(ckey));
    for (const k of Object.keys(d.pieces)) if (!keep.has(k)) delete d.pieces[k];
    d.path = res;
    if (d.finish && !keep.has(ckey(d.finish))) d.finish = null;
    if (!d.finish) { const ti = analyzeCells(res); const fi = autoFinish(ti); d.finish = fi >= 0 ? [res[fi][0], res[fi][1]] : null; }
    this.toast('Strecke umgeleitet.');
  }

  eraseCell(cell) {
    const d = this.data, k = this.indexOf(cell);
    if (k < 0) return;
    this.snapshot();
    const P = d.path, n = P.length;
    if (d.closed) { d.path = P.slice(k + 1).concat(P.slice(0, k)); d.closed = false; }
    else if (k === 0) d.path.shift();
    else if (k === n - 1) d.path.pop();
    else { const A = P.slice(0, k), B = P.slice(k + 1); d.path = A.length >= B.length ? A : B; }
    const keep = new Set(d.path.map(ckey));
    for (const kk of Object.keys(d.pieces)) if (!keep.has(kk)) delete d.pieces[kk];
    if (d.finish && !keep.has(ckey(d.finish))) d.finish = null;
    this.gesture = { mode: 'erase-cells' };
    this.rebuild();
  }

  flipPieces() { for (const p of Object.values(this.data.pieces)) p.lat = -p.lat; }

  toolUp() {
    const g = this.gesture;
    if (g && (g.mode === 'sculpt' || g.mode === 'paintland')) {
      if (g.changed) { this.storeLand(); this.autosave(); } else this.dropSnapshot();
    }
    if (g && g.mode === 'objerase' && !g.changed) this.dropSnapshot();
    if (g && g.mode === 'move') { this.gesture = null; this.renderInspector(); this.updateStatus(); return; }
    if (g && g.mode === 'reroute') { if (g.detour.length) this.toast('Zum Umleiten musst du wieder auf der Strecke ankommen.'); this.dropSnapshot(); }
    else if (g && (g.mode === 'extend' || g.mode === 'level' || g.mode === 'surf') && !g.changed) this.dropSnapshot();
    this.gesture = null;
    this.rebuild();
  }

  cancelGesture() {
    clearTimeout(this.pendingT);
    this.pendingDown = null;
    const g = this.gesture;
    if (!g) return;
    if (g.mode === 'extend' || g.mode === 'reroute' || g.mode === 'paint' || g.mode === 'level' || g.mode === 'surf'
      || g.mode === 'sculpt' || g.mode === 'paintland' || g.mode === 'objerase' || (g.mode === 'move' && g.snap)) {
      const prev = this.undoStack.pop();
      if (prev && g.mode !== 'reroute') this.data = JSON.parse(prev);
    }
    this.gesture = null;
    this.rebuild();
  }

  // ------------------------------------------------------------ Eingabe
  pick(clientX, clientY) {
    this.update(0);
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    if (this.tab === 'terrain' || this.tab === 'deco') {
      const h = this.rayTerrain();
      if (h) return { x: h.x, y: h.y, z: h.z, cell: [Math.round(h.x / TILE), Math.round(h.z / TILE)] };
    }
    const p = new THREE.Vector3();
    // erhöhte Kacheln zuerst treffen (von oben nach unten)
    const lvs = [...new Set(Object.values(this.data.levels || {}))].filter((v) => v > 0).sort((a, b) => b - a);
    for (const lv of lvs) {
      this.plane.constant = -(BASE_Y + lv * LEVEL_H);
      if (!this.ray.ray.intersectPlane(this.plane, p)) continue;
      const cell = [Math.round(p.x / TILE), Math.round(p.z / TILE)];
      if (this.indexOf(cell) < 0) continue;
      if ((this.data.levels[ckey(cell) + '~'] | 0) === lv) { this.plane.constant = -BASE_Y; this.pickVisit = 1; return { x: p.x, z: p.z, cell }; }
      if ((this.data.levels[ckey(cell)] | 0) === lv) { this.plane.constant = -BASE_Y; this.pickVisit = 0; return { x: p.x, z: p.z, cell }; }
    }
    this.plane.constant = -BASE_Y;
    this.pickVisit = 0;
    if (!this.ray.ray.intersectPlane(this.plane, p)) return null;
    return { x: p.x, z: p.z, cell: [Math.round(p.x / TILE), Math.round(p.z / TILE)] };
  }

  bindDom() {
    const cv = this.renderer.domElement;
    cv.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('pointercancel', (e) => this.onUp(e, true));
    cv.addEventListener('wheel', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.zoomAt(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY);
    }, { passive: false });
    cv.addEventListener('contextmenu', (e) => { if (this.active) e.preventDefault(); });
    this.keysDown = new Set();
    const KM = { ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT');
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) this.redo(); else this.undo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); this.redo(); return; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); this.save(); return; }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyD') { e.preventDefault(); this.duplicateSel(); return; }
      if (e.code === 'Delete' || e.code === 'Backspace') { if (this.sel >= 0) { e.preventDefault(); this.deleteSel(); } return; }
      if (e.code === 'KeyR') {
        const deg = e.shiftKey ? -15 : 15;
        if (!this.rotateSel(deg)) { this.place.rot = (this.place.rot + deg + 360) % 360; this.place.rndRot = false; this.renderInspector(); }
        return;
      }
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
        const up = e.code === 'BracketRight';
        if (this.tab === 'terrain') this.brush.r = clamp(this.brush.r + (up ? 2 : -2), 2, 40);
        else if (this.sel >= 0) this.editSel((p) => { p[4] = (p[4] || 1) * (up ? 1.1 : 1 / 1.1); });
        else this.place.size = clamp(Math.round((this.place.size + (up ? 0.1 : -0.1)) * 10) / 10, 0.5, 2.5);
        this.renderInspector();
        return;
      }
      if (e.code === 'KeyG') { this.showGrid = !this.showGrid; return; }
      if (e.code === 'KeyV') { this.setTab('deco'); this.tool = 'select'; this.renderPanel(); this.updateStatus(); return; }
      if (KM[e.code]) { this.keysDown.add(KM[e.code]); e.preventDefault(); return; }
      if (e.code === 'KeyQ') this.rotateView(-1);
      else if (e.code === 'KeyE') this.rotateView(1);
      else if (e.code === 'KeyT') this.toggleTop();
      else if (e.code === 'Escape') { this.cancelGesture(); this.hideModal(); this.sel = -1; this.updateSel(); this.renderInspector(); }
      else if (/^Digit[1-5]$/.test(e.code)) this.setTab(TABS[Number(e.code.slice(5)) - 1].id);
    });
    window.addEventListener('keyup', (e) => { if (KM[e.code]) this.keysDown.delete(KM[e.code]); });
    window.addEventListener('resize', () => { this.resize(); if (this.active) this.renderPanel(); });

    // Oberfläche
    $('editor').addEventListener('click', (e) => {
      const b = e.target.closest('[data-ed]');
      if (!b) return;
      this.command(b.dataset.ed, b);
    });
    $('ed-name').addEventListener('input', (e) => { this.data.name = e.target.value.replace(/[<>]/g, '').slice(0, 24) || 'Meine Strecke'; this.autosave(); });
    $('ed-panel').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.tool) {
        this.tool = b.dataset.tool;
        if (ITEMS[this.tool]) { this.item = this.tool; const def = ITEMS[this.tool]; this.place.rndRot = !!def.rnd; }
        if (this.tool !== 'select') this.sel = -1;
        this.renderPanel(); this.updateStatus();
      }
      if (b.dataset.cat) { this.cat = b.dataset.cat; this.renderPanel(); }
      if (b.dataset.land) {
        this.snapshot();
        this.data.land = { ...(this.data.land || {}), manual: b.dataset.land === '1' };
        this._landRef = this.data.land;
        this.terrainDirty = true;
        this.renderPanel(); this.rebuild();
      }
      if (b.dataset.act) this.command(b.dataset.act, b);
      if (b.dataset.set) {
        const [k, v] = b.dataset.set.split(':');
        this.snapshot();
        this.data.world[k] = v;
        if (k === 'biome' && v === 'winter' && (this.data.world.weather === 'rain' || this.data.world.weather === 'storm')) this.data.world.weather = 'snow';
        this.renderPanel(); this.rebuild();
      }
    });
    $('ed-insp').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]');
      if (b) this.command(b.dataset.act, b);
    });
    const inspIn = (e, done) => { const el = e.target; if (el.dataset && (el.dataset.brush || el.dataset.pl || el.dataset.plc || el.dataset.sel)) this.onInspInput(el, done); };
    $('editor').addEventListener('input', (e) => inspIn(e, false));
    $('editor').addEventListener('change', (e) => { inspIn(e, true); this._selEditing = false; });
    $('ed-panel').addEventListener('input', (e) => {
      const el = e.target;
      if (el.dataset.field) { this.data[el.dataset.field] = Number(el.value) / 100; el.nextElementSibling.textContent = `${el.value} %`; this.autosave(); }
    });
    $('ed-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (b) this.setTab(b.dataset.tab);
    });
  }

  onDown(e) {
    if (!this.active || this.modalOpen) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType, button: e.button });
    try { this.renderer.domElement.setPointerCapture(e.pointerId); } catch { /* egal */ }
    if (this.pointers.size === 2) {
      // zwei Finger: verschieben + zoomen
      clearTimeout(this.pendingT); this.pendingDown = null;
      if (this.gesture) this.cancelGesture();
      this.pan = { mode: 'pinch', ...this.pinchInfo() };
      return;
    }
    if (e.button === 1 || e.button === 2 || (e.pointerType === 'mouse' && e.shiftKey && e.button === 0)) {
      this.pan = { mode: 'drag', x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    const p = this.pick(e.clientX, e.clientY);
    if (!p) return;
    this.hoverCell = p.cell; this.hoverPoint = p;
    // Touch: kurz warten, ob ein zweiter Finger kommt
    if (e.pointerType === 'touch') {
      this.pendingDown = { id: e.pointerId, p, t: performance.now() };
      clearTimeout(this.pendingT);
      this.pendingT = setTimeout(() => { const pd = this.pendingDown; this.pendingDown = null; if (pd && this.pointers.size === 1) this.toolDown(pd.p.cell, pd.p); }, 90);
      return;
    }
    this.toolDown(p.cell, p);
  }

  onMove(e) {
    if (!this.active) return;
    const ptr = this.pointers.get(e.pointerId);
    if (ptr) { ptr.x = e.clientX; ptr.y = e.clientY; }
    if (this.pan) {
      if (this.pan.mode === 'pinch' && this.pointers.size >= 2) {
        const now = this.pinchInfo();
        if (this.pan.d > 0) this.view.dist = clamp(this.view.dist * (this.pan.d / now.d), 25, 420);
        this.panBy(now.x - this.pan.x, now.y - this.pan.y);
        this.pan.x = now.x; this.pan.y = now.y; this.pan.d = now.d;
      } else if (this.pan.mode === 'drag') {
        this.panBy(e.clientX - this.pan.x, e.clientY - this.pan.y);
        this.pan.x = e.clientX; this.pan.y = e.clientY;
      }
      return;
    }
    if (e.target !== this.renderer.domElement && !ptr) { return; }
    const p = this.pick(e.clientX, e.clientY);
    if (!p) return;
    this.hoverCell = p.cell; this.hoverPoint = p;
    const ce = $('ed-coords'); if (ce) ce.textContent = `X ${p.x.toFixed(0)} · Z ${p.z.toFixed(0)} · Höhe ${((p.y ?? this.terrainY(p.x, p.z)) - BASE_Y).toFixed(1)} m`;
    if (this.pendingDown && this.pendingDown.id === e.pointerId) {
      clearTimeout(this.pendingT);
      const pd = this.pendingDown; this.pendingDown = null;
      this.toolDown(pd.p.cell, pd.p);
    }
    if (ptr && this.gesture) this.toolMove(p.cell, p);
  }

  onUp(e, cancel = false) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    if (this.pendingDown && this.pendingDown.id === e.pointerId) {
      clearTimeout(this.pendingT);
      const pd = this.pendingDown; this.pendingDown = null;
      if (!cancel) this.toolDown(pd.p.cell, pd.p);
    }
    if (this.pan) { if (this.pointers.size < 2 || this.pan.mode === 'drag') this.pan = null; return; }
    if (this.gesture) { if (cancel) this.cancelGesture(); else this.toolUp(); }
    if (e.pointerType === 'touch') { this.hoverCell = null; this.hoverPoint = null; }
  }

  pinchInfo() {
    const ps = [...this.pointers.values()].slice(0, 2);
    return { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2, d: Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) };
  }

  panBy(dx, dy) {
    const v = this.view;
    const k = (v.dist * 1.15) / window.innerHeight;
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
    const rx = -fz, rz = fx;
    v.tx -= (rx * dx - fx * dy * (v.top ? 1 : 1.3)) * k;
    v.tz -= (rz * dx - fz * dy * (v.top ? 1 : 1.3)) * k;
  }

  zoomAt(f, cx, cy) {
    const before = this.pick(cx, cy);
    this.view.dist = clamp(this.view.dist * f, 25, 420);
    this.update();
    const after = this.pick(cx, cy);
    if (before && after) { this.view.tx += before.x - after.x; this.view.tz += before.z - after.z; }
  }

  rotateView(dir) { this.view.yaw += (dir * Math.PI) / 2; }
  toggleTop() { this.view.top = !this.view.top; }

  // ------------------------------------------------------------ Oberfläche
  setTab(id) {
    this.tab = id;
    this.tool = { track: 'draw', parts: 'ramp', terrain: 't_up', deco: this.item || 'tree', world: 'none' }[id];
    if (id !== 'deco') this.sel = -1;
    this.renderPanel();
    this.updateStatus();
  }

  wideUI() { return window.innerWidth > 900 && window.innerHeight > 560; }

  renderPanel() {
    document.querySelectorAll('#ed-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === this.tab));
    const T = (id, label, icon = '') => `<button type="button" class="ed-tool${this.tool === id ? ' on' : ''}" data-tool="${id}" title="${escapeHTML(HINTS[id] || label)}">${icon ? `<i>${icon}</i>` : ''}<span>${escapeHTML(label)}</span></button>`;
    const A = (id, label, cls = '') => `<button type="button" class="ed-act ${cls}" data-act="${id}">${escapeHTML(label)}</button>`;
    const H = (t) => `<h3 class="ed-h">${escapeHTML(t)}</h3>`;
    let h = '';
    const d = this.data;
    if (this.tab === 'track') {
      h = `${H('Strecke zeichnen')}<div class="ed-tools">${T('draw', 'Zeichnen', '✎')}${T('erase', 'Löschen', '⌫')}${T('finish', 'Start/Ziel', '🏁')}</div>
        ${H('Vorlagen & Werkzeuge')}<div class="ed-acts">${A('template', 'Fertige Strecke laden')}${A('reverse', 'Richtung umkehren')}${A('random', 'Zufallsstrecke')}${A('original', 'Kenney-Original')}${A('clear', 'Alles leeren', 'danger')}</div>`;
    } else if (this.tab === 'parts') {
      h = `${H('Streckenteile')}<div class="ed-tools">${T('ramp', 'Rampe', '◢')}${T('bump', 'Bodenwelle', '〰')}${T('pad', 'Boost', '»')}${T('raise', 'Höher', '⬆')}${T('lower', 'Tiefer', '⬇')}${T('piece_erase', 'Entfernen', '⌫')}</div>
        ${H('Belag')}<div class="ed-tools">${T('surf0', 'Asphalt', '<b class="sw" style="background:#3d4048"></b>')}${T('surf1', 'Schlamm', '<b class="sw" style="background:#6b4a2c"></b>')}${T('surf2', 'Sand', '<b class="sw" style="background:#e2cf98"></b>')}${T('surf3', 'Wasser', '<b class="sw" style="background:#2fb5c2"></b>')}</div>
        <p class="ed-note">Teile kommen auf flache, gerade Kacheln. Mit Höher/Tiefer baust du Hochstraßen: Steigungen entstehen automatisch auf Geraden, Kurven bleiben flach.</p>`;
    } else if (this.tab === 'terrain') {
      const man = this.manual;
      const sw = (c) => `<b class="sw" style="background:#${c.toString(16).padStart(6, '0')}"></b>`;
      h = `${H('Landschaft')}<div class="ed-seg"><button type="button" class="${man ? 'on' : ''}" data-land="1">Selbst bauen</button><button type="button" class="${man ? '' : 'on'}" data-land="0">Automatisch</button></div>
        <p class="ed-note">${man ? 'Nur was du baust: kein Zufallsgelände, keine automatischen Bäume, Felsen, Zäune oder Zuschauer.' : 'Das Spiel ergänzt Hügel, Bäume und Deko zufällig. Deine Formen und Farben kommen dazu.'}</p>
        ${H('Formen')}<div class="ed-tools">${Object.entries(TERRAIN_TOOLS).map(([k, v]) => T(k, v.label, v.icon)).join('')}${T('hill', 'Hügel', '⛰')}${T('valley', 'Senke', '◡')}${T('hill_erase', 'Hügel weg', '⌫')}</div>
        ${H('Boden malen')}<div class="ed-tools">${PAINTS.filter(Boolean).map((pd) => T(`paint${pd.id}`, pd.label, sw(pd.color))).join('')}${T('paint0', 'Farbe weg', '⌫')}</div>
        ${man ? '' : `<label class="ed-slider">Automatische Natur <input type="range" min="0" max="160" step="10" value="${Math.round(d.nature * 100)}" data-field="nature"><b>${Math.round(d.nature * 100)} %</b></label>
        <label class="ed-slider">Hügelige Landschaft <input type="range" min="0" max="250" step="10" value="${Math.round(d.hilly * 100)}" data-field="hilly"><b>${Math.round(d.hilly * 100)} %</b></label>`}
        <div class="ed-acts">${A('land_reset', 'Gelände zurücksetzen', 'danger')}</div>`;
    } else if (this.tab === 'deco') {
      if (!this.cat) this.cat = 'nature';
      const thumb = (k) => {
        let extra = null;
        if (k === 'tent' && KENNEY.geo.tents) { extra = new THREE.Mesh(KENNEY.geo.tents, KENNEY.mats.base); extra.scale.setScalar(TS); }
        return itemThumb(this.renderer, k, extra) || '';
      };
      const items = Object.entries(ITEMS).filter(([, v]) => v.cat === this.cat && !v.hidden);
      h = `<div class="ed-tools two">${T('select', 'Auswählen', '⬚')}${T('obj_erase', 'Radierer', '⌫')}</div>
        <div class="ed-cats">${ITEM_CATS.map((c) => `<button type="button" class="${this.cat === c.id ? 'on' : ''}" data-cat="${c.id}">${escapeHTML(c.label)}</button>`).join('')}</div>
        <div class="ed-items">${items.map(([k, v]) => `<button type="button" class="ed-item${this.tool === k ? ' on' : ''}" data-tool="${k}" title="${escapeHTML(v.label)}"><img src="${thumb(k)}" alt=""><span>${escapeHTML(v.label)}</span></button>`).join('')}</div>`;
    } else if (this.tab === 'world') {
      const seg = (k, map) => `<div class="ed-seg">${Object.entries(map).map(([v, o]) => `<button type="button" class="${d.world[k] === v ? 'on' : ''}" data-set="${k}:${v}">${escapeHTML(o.label)}</button>`).join('')}</div>`;
      h = `${H('Welt')}${seg('biome', BIOMES)}${H('Tageszeit')}${seg('time', TIMES)}${H('Wetter')}${seg('weather', WEATHERS)}
        <p class="ed-note">So sieht die Welt beim Testen aus. Im Rennmenü kannst du Welt und Wetter trotzdem frei wählen.</p>`;
    }
    if (!this.wideUI()) h += '<div id="ed-insp-inline" class="ed-insp-inline"></div>';
    $('ed-panel').innerHTML = h;
    this.renderInspector();
  }

  /** Eigenschaften: Pinsel, Platzierung oder ausgewähltes Objekt */
  renderInspector() {
    const wide = this.wideUI();
    const box = wide ? $('ed-insp') : $('ed-insp-inline');
    if ($('ed-insp')) $('ed-insp').classList.toggle('hidden', !wide);
    if (!box) return;
    const t = this.tool, d = this.data;
    const R = (label, attr, min, max, val, unit = '', step = 1) => `<label class="ed-slider">${escapeHTML(label)} <input type="range" min="${min}" max="${max}" step="${step}" value="${val}" ${attr}><b>${val}${unit}</b></label>`;
    const C = (label, key, on) => `<label class="ed-check"><input type="checkbox" data-plc="${key}" ${on ? 'checked' : ''}><span>${escapeHTML(label)}</span></label>`;
    let h = '';
    if (TERRAIN_TOOLS[t] || /^paint\d$/.test(t) || t === 'hill' || t === 'valley') {
      h = `<h3 class="ed-h">Pinsel</h3>${R('Größe', 'data-brush="r"', 2, 40, this.brush.r, ' m')}`;
      if (!/^paint/.test(t)) h += t === 'hill' || t === 'valley' ? R('Höhe', 'data-brush="h"', 1, 16, this.brush.h, ' m') : R('Stärke', 'data-brush="k"', 5, 100, Math.round(this.brush.k * 100), ' %', 5);
      h += `<p class="ed-note">${escapeHTML(HINTS[t] || '')}</p><p class="ed-keys"><kbd>[</kbd> <kbd>]</kbd> Pinselgröße</p>`;
    } else if (PROP_TOOLS[t] && t !== 'tents') {
      const def = ITEMS[t];
      h = `<h3 class="ed-h">${escapeHTML(def.label)}</h3>
        ${R('Drehung', 'data-pl="rot"', 0, 345, this.place.rot, '°', 15)}${C('Zufällig drehen', 'rndRot', this.place.rndRot)}
        ${R('Größe', 'data-pl="size"', 50, 250, Math.round(this.place.size * 100), ' %', 5)}${C('Größe leicht variieren', 'rndSize', this.place.rndSize)}
        <p class="ed-keys"><kbd>R</kbd> drehen · <kbd>[</kbd> <kbd>]</kbd> Größe · Ziehen setzt mehrere</p>`;
    } else if (t === 'select') {
      const p = this.sel >= 0 ? d.props[this.sel] : null;
      if (p) {
        const def = ITEMS[p[0]] || { label: p[0] };
        const deg = Math.round((((p[3] || 0) * 180) / Math.PI + 360) % 360);
        h = `<h3 class="ed-h">${escapeHTML(def.label)}</h3>
          ${R('Drehung', 'data-sel="rot"', 0, 359, deg, '°')}${R('Größe', 'data-sel="size"', 50, 400, Math.round((p[4] || 1) * 100), ' %', 5)}
          <div class="ed-acts">${'<button type="button" class="ed-act" data-act="sel_rot">Drehen 90°</button><button type="button" class="ed-act" data-act="sel_dup">Duplizieren</button><button type="button" class="ed-act danger" data-act="sel_del">Löschen</button>'}</div>
          <p class="ed-keys"><kbd>R</kbd> drehen · <kbd>Entf</kbd> löschen · <kbd>Strg</kbd>+<kbd>D</kbd> duplizieren</p>`;
      } else h = '<h3 class="ed-h">Auswählen</h3><p class="ed-note">Klicke ein Objekt an, um es zu verschieben, zu drehen, zu vergrößern oder zu löschen.</p>';
    } else {
      const tiles = this.tiles || [];
      const corners = tiles.filter((x) => x.type === 'C').length;
      h = `<h3 class="ed-h">Übersicht</h3>
        <dl class="ed-facts"><dt>Kacheln</dt><dd>${d.path.length}</dd><dt>Kurven</dt><dd>${corners}</dd><dt>Länge</dt><dd>${Math.round(d.path.length * TILE)} m</dd>
        <dt>Objekte</dt><dd>${d.props.length}</dd><dt>Landschaft</dt><dd>${this.manual ? 'Selbst gebaut' : 'Automatisch'}</dd></dl>
        <h3 class="ed-h">Tasten</h3><p class="ed-keys"><kbd>1</kbd>–<kbd>5</kbd> Bereiche · <kbd>Q</kbd> <kbd>E</kbd> Ansicht drehen · <kbd>T</kbd> Draufsicht · <kbd>G</kbd> Raster · <kbd>V</kbd> Auswählen · <kbd>Strg</kbd>+<kbd>Z</kbd> rückgängig · <kbd>Strg</kbd>+<kbd>S</kbd> speichern · rechte Maustaste: verschieben</p>`;
    }
    box.innerHTML = h;
  }

  onInspInput(el, done = false) {
    const v = Number(el.value);
    if (el.dataset.brush) { this.brush[el.dataset.brush] = el.dataset.brush === 'k' ? v / 100 : v; }
    else if (el.dataset.pl === 'rot') { this.place.rot = v; this.place.rndRot = false; const cb = el.closest('.ed-insp, .ed-insp-inline').querySelector('[data-plc="rndRot"]'); if (cb) cb.checked = false; }
    else if (el.dataset.pl === 'size') this.place.size = v / 100;
    else if (el.dataset.plc) this.place[el.dataset.plc] = el.checked;
    else if (el.dataset.sel) {
      const p = this.data.props[this.sel];
      if (!p) return;
      if (!this._selEditing) { this.snapshot(); this._selEditing = true; }
      if (el.dataset.sel === 'rot') p[3] = Math.round(((v * Math.PI) / 180) * 100) / 100; else p[4] = v / 100;
      this.rebuildDeco();
      if (done) this._selEditing = false;
    }
    const b = el.nextElementSibling;
    if (b && b.tagName === 'B') b.textContent = `${el.value}${el.dataset.brush === 'r' || el.dataset.brush === 'h' ? ' m' : el.dataset.pl === 'rot' || el.dataset.sel === 'rot' ? '°' : ' %'}`;
  }

  updateStatus() {
    const d = this.data;
    let msg;
    if (!d.path.length) msg = 'Zeichne eine Strecke: Maus oder Finger gedrückt halten und über die Kacheln ziehen.';
    else if (!d.closed) msg = `Offen: ${d.path.length} Kacheln – zieh vom gelben Punkt zurück zum grünen Punkt, um die Runde zu schließen.`;
    else {
      const res = dataToLayout(d);
      const corners = (this.tiles || []).filter((t) => t.type === 'C').length;
      const np = Object.keys(d.pieces).length;
      msg = res.error ? res.error : this.liftErr ? `Höhe: ${this.liftErr}` : `✓ Runde fertig: ${d.path.length} Kacheln, ${corners} ${corners === 1 ? 'Kurve' : 'Kurven'}, ${np} ${np === 1 ? 'Teil' : 'Teile'}, ${d.props.length} Objekte – bereit zum Testen.`;
    }
    $('ed-status').innerHTML = `<b>${escapeHTML(msg)}</b><span>${escapeHTML(HINTS[this.tool] || '')}</span><em id="ed-coords"></em>`;
    $('ed-undo').disabled = !this.undoStack.length;
    $('ed-redo').disabled = !this.redoStack.length;
  }

  toast(text) { this.game.ui.toast(text, 2600); }

  command(cmd) {
    const d = this.data;
    switch (cmd) {
      case 'undo': return this.undo();
      case 'grid': this.showGrid = !this.showGrid; return;
      case 'sel_rot': return this.rotateSel(90);
      case 'sel_dup': return this.duplicateSel();
      case 'sel_del': return this.deleteSel();
      case 'land_reset':
        if (!(d.land && (d.land.h || d.land.p))) return;
        this.snapshot(); this.H.fill(0); this.P.fill(0); this.storeLand(); this.terrainDirty = true;
        return this.rebuild();
      case 'redo': return this.redo();
      case 'view': return this.rotateView(1);
      case 'top': return this.toggleTop();
      case 'fit': this.hideModal(); return this.frame();
      case 'zoomin': return this.zoomAt(0.8, window.innerWidth / 2, window.innerHeight / 2);
      case 'zoomout': return this.zoomAt(1.25, window.innerWidth / 2, window.innerHeight / 2);
      case 'reverse':
        if (d.path.length < 2) return;
        this.snapshot(); d.path.reverse(); this.flipPieces(); this.rebuild(); return this.toast('Fahrtrichtung umgekehrt.');
      case 'clear':
        if (!d.path.length && !d.props.length && !d.hills.length && !d.tents.length && !(d.land && (d.land.h || d.land.p))) return;
        this.snapshot();
        Object.assign(d, { path: [], closed: false, finish: null, pieces: {}, levels: {}, surfs: {}, tents: [], props: [], hills: [], land: { manual: true } });
        this.sel = -1;
        return this.rebuild();
      case 'random': {
        this.snapshot();
        const L = generateLayout(1 + Math.floor(Math.random() * 99998));
        const nd = layoutToData(L, d.name);
        nd.world = { ...d.world }; nd.land = d.land;
        this.data = nd; this.frame(); return this.rebuild();
      }
      case 'original': {
        this.snapshot();
        const nd = layoutToData(kenneyLayout(), d.name);
        nd.world = { ...d.world }; nd.land = d.land;
        this.data = nd; this.frame(); return this.rebuild();
      }
      case 'new':
        this.hideModal();
        this.snapshot();
        this.data = emptyData();
        this.data.world = { ...d.world };
        $('ed-name').value = this.data.name;
        this.currentId = null;
        this.frame(); this.renderPanel(); return this.rebuild();
      case 'save': this.hideModal(); return this.save();
      case 'template': return this.showTemplates();
      case 'menu': return this.showMenu();
      case 'open': return this.showOpen();
      case 'share': return this.showShare();
      case 'import': return this.showImport();
      case 'test': return this.test();
      case 'exit': this.hide(); return this.game.closeEditor();
      case 'close-modal': return this.hideModal();
      default: break;
    }
  }

  save(silent = false) {
    const list = loadSavedTracks();
    const id = this.currentId || `t${Date.now().toString(36)}`;
    if (!this.currentId && list.some((t) => t.name === this.data.name)) {
      const base = this.data.name.replace(/ \d+$/, '').slice(0, 21);
      let n = 2;
      while (list.some((t) => t.name === `${base} ${n}`)) n++;
      this.data.name = `${base} ${n}`;
      $('ed-name').value = this.data.name;
    }
    const entry = { id, name: this.data.name, data: this.data, updated: Date.now() };
    const i = list.findIndex((t) => t.id === id);
    if (i >= 0) list[i] = entry; else list.unshift(entry);
    if (!storeTracks(list.slice(0, 60))) { this.toast('Speichern nicht möglich (Speicher voll oder gesperrt).'); return false; }
    this.currentId = id;
    if (!silent) this.toast(`„${this.data.name}“ gespeichert.`);
    return true;
  }

  test() {
    const res = dataToLayout(this.data);
    if (res.error) return this.toast(res.error);
    this.save(true);
    this.hide();
    this.game.testTrack(res.layout, this.data.world, this.data.name);
  }

  // ------------------------------------------------------------ Dialoge
  showModal(html) {
    $('ed-modal-body').innerHTML = html;
    $('ed-modal').classList.remove('hidden');
    this.modalOpen = true;
  }
  hideModal() { $('ed-modal').classList.add('hidden'); this.modalOpen = false; }

  showTemplates() {
    this.showModal(`<h2>Fertige Strecke laden</h2>
      <p class="hint">Lädt eine fertige Strecke mit ihrer Deko. Du kannst sie danach frei verändern und unter neuem Namen speichern.</p>
      <div class="map-grid">${MAPS.map((m) => `<button type="button" class="map-b" data-tpl="${m.id}"><canvas width="192" height="120"></canvas><b>${escapeHTML(m.name)}</b><small>${escapeHTML(m.desc)}</small></button>`).join('')}</div>
      <div class="row"><button type="button" class="btn ghost" data-ed="close-modal">Schließen</button></div>`);
    const body = $('ed-modal-body');
    body.querySelectorAll('[data-tpl]').forEach((b) => {
      const L = mapLayout(b.dataset.tpl);
      if (L) { try { drawLayoutPreview(b.querySelector('canvas').getContext('2d'), L, 192, 120); } catch { /* egal */ } }
    });
    body.onclick = (e) => {
      const b = e.target.closest('[data-tpl]');
      if (!b) return;
      const M = MAPS.find((m) => m.id === b.dataset.tpl), L = mapLayout(b.dataset.tpl);
      if (!M || !L) return;
      this.snapshot();
      const nd = layoutToData(L, `${M.name} (eigene)`.slice(0, 24));
      nd.world = { ...M.world };
      this.data = nd; this.currentId = null;
      $('ed-name').value = nd.name;
      this.hideModal(); this.frame(); this.renderPanel(); this.rebuild();
      this.toast(`„${M.name}“ geladen.`);
    };
  }

  showMenu() {
    this.showModal(`<h2>Strecke</h2>
      <label class="ed-lab" for="ed-name2">Name</label><input id="ed-name2" maxlength="24" spellcheck="false" autocomplete="off" value="${escapeHTML(this.data.name)}">
      <div class="ed-acts"><button type="button" class="btn" data-ed="new">Neu</button><button type="button" class="btn" data-ed="open">Öffnen</button>
      <button type="button" class="btn primary" data-ed="save">Speichern</button><button type="button" class="btn" data-ed="share">Teilen</button>
      <button type="button" class="btn" data-ed="import">Import</button><button type="button" class="btn" data-ed="fit">Ganze Strecke</button></div>
      <p class="hint small">Tipp: Mit zwei Fingern verschieben und zoomen.</p>
      <div class="row"><button type="button" class="btn ghost" data-ed="close-modal">Schließen</button></div>`);
    const inp = $('ed-name2');
    inp.addEventListener('input', () => {
      this.data.name = inp.value.replace(/[<>]/g, '').slice(0, 24) || 'Meine Strecke';
      $('ed-name').value = this.data.name;
      this.autosave();
    });
    $('ed-modal-body').onclick = null;
  }

  showOpen() {
    const list = loadSavedTracks();
    const rows = list.map((t) => `<li><canvas width="96" height="64" data-prev="${escapeHTML(t.id)}"></canvas><span><b>${escapeHTML(t.name)}</b><small>${new Date(t.updated).toLocaleDateString('de-DE')} · ${t.data.path.length} Kacheln</small></span>
      <button type="button" class="btn small" data-load="${escapeHTML(t.id)}">Öffnen</button><button type="button" class="btn small ghost" data-del="${escapeHTML(t.id)}" aria-label="Löschen">🗑</button></li>`).join('');
    this.showModal(`<h2>Strecke öffnen</h2>${list.length ? `<ul class="ed-list">${rows}</ul>` : '<p class="hint">Noch keine gespeicherten Strecken.</p>'}
      <div class="row"><button type="button" class="btn" data-ed="close-modal">Schließen</button></div>`);
    const body = $('ed-modal-body');
    body.querySelectorAll('canvas[data-prev]').forEach((cv) => {
      const t = list.find((x) => x.id === cv.dataset.prev);
      const res = t && dataToLayout(t.data);
      if (res && res.layout) { try { drawLayoutPreview(cv.getContext('2d'), res.layout, cv.width, cv.height); } catch { /* egal */ } }
    });
    body.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.load) {
        const t = loadSavedTracks().find((x) => x.id === b.dataset.load);
        if (!t) return;
        this.snapshot();
        this.data = Object.assign(emptyData(), JSON.parse(JSON.stringify(t.data)));
        this.currentId = t.id;
        $('ed-name').value = this.data.name;
        this.hideModal(); this.frame(); this.renderPanel(); this.rebuild();
      } else if (b.dataset.del) {
        const l2 = loadSavedTracks().filter((x) => x.id !== b.dataset.del);
        storeTracks(l2);
        if (this.currentId === b.dataset.del) this.currentId = null;
        this.showOpen();
      }
    };
  }

  showShare() {
    const code = dataToCode(this.data);
    this.showModal(`<h2>Strecke teilen</h2>
      <p class="hint">Schick diesen Code an Freunde. Sie fügen ihn im Editor unter „Import“ ein.</p>
      <textarea class="ed-code" readonly>${escapeHTML(code)}</textarea>
      <div class="row"><button type="button" class="btn primary" data-share="copy">Code kopieren</button><button type="button" class="btn" data-share="file">Als Datei</button></div>
      <div class="row"><button type="button" class="btn ghost" data-ed="close-modal">Schließen</button></div>`);
    const body = $('ed-modal-body');
    body.onclick = (e) => {
      const b = e.target.closest('button[data-share]');
      if (!b) return;
      if (b.dataset.share === 'copy') {
        const ta = body.querySelector('textarea');
        ta.select();
        const ok = () => this.toast('Code kopiert!');
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(ok, () => { try { document.execCommand('copy'); ok(); } catch { /* egal */ } });
        else { try { document.execCommand('copy'); ok(); } catch { /* egal */ } }
      } else {
        const blob = new Blob([JSON.stringify({ format: 'low-poly-racer-track', version: 1, code }, null, 1)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${(this.data.name || 'strecke').replace(/[^\w\- äöüÄÖÜß]/g, '').trim() || 'strecke'}.json`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }
    };
  }

  showImport() {
    this.showModal(`<h2>Strecke importieren</h2>
      <p class="hint">Füge einen Strecken-Code ein oder wähle eine gespeicherte Strecken-Datei.</p>
      <textarea class="ed-code" placeholder="LPR1-…"></textarea>
      <div class="row"><button type="button" class="btn primary" data-imp="code">Laden</button><label class="btn file">Datei wählen<input type="file" accept=".json,application/json,text/plain" hidden></label></div>
      <div class="row"><button type="button" class="btn ghost" data-ed="close-modal">Schließen</button></div>`);
    const body = $('ed-modal-body');
    const load = (text) => {
      try {
        let t = text;
        try { const o = JSON.parse(text); if (o && o.code) t = o.code; } catch { /* kein JSON */ }
        const nd = codeToData(t);
        this.snapshot();
        this.data = nd; this.currentId = null;
        $('ed-name').value = nd.name;
        this.hideModal(); this.frame(); this.renderPanel(); this.rebuild();
        this.toast(`„${nd.name}“ importiert.`);
      } catch { this.toast('Das ist kein gültiger Strecken-Code.'); }
    };
    body.onclick = (e) => {
      const b = e.target.closest('button[data-imp]');
      if (b) load(body.querySelector('textarea').value);
    };
    body.querySelector('input[type=file]').onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f || f.size > 2e6) return;
      f.text().then(load);
    };
  }
}

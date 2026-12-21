// Objekt-Katalog für den Editor und das Spiel: Natur, Rennstrecke, Bauten & Leute.
// Gebaute Objekte haben eine gemeinsame Low-Poly-Geometrie (Editor = Spiel),
// Pflanzen/Felsen werden im Spiel mit den echten Vegetations-Modellen gezeichnet.
import * as THREE from 'three';
import { mergeGeometries } from '../lib/addons/utils/BufferGeometryUtils.js';

export const ITEM_CATS = [
  { id: 'nature', label: 'Natur' },
  { id: 'race', label: 'Rennstrecke' },
  { id: 'build', label: 'Bauten & Leute' },
];

// veg: Art im Spiel · s: Standardgröße · sp: Abstand beim Ziehen · r: Grundfläche (Radius) · rnd: zufällig drehen
export const ITEMS = {
  tree: { cat: 'nature', label: 'Laubbaum', veg: 'tree', sp: 3.2, r: 1.8, rnd: true },
  pine: { cat: 'nature', label: 'Nadelbaum', veg: 'pine', sp: 3, r: 1.6, rnd: true },
  palm: { cat: 'nature', label: 'Palme', veg: 'palm', sp: 3.5, r: 1.6, rnd: true },
  cactus: { cat: 'nature', label: 'Kaktus', veg: 'cactus', sp: 2.6, r: 1, rnd: true },
  bush: { cat: 'nature', label: 'Busch', veg: 'bush', sp: 2, r: 1, rnd: true },
  big_green: { cat: 'nature', label: 'Großer Baum', veg: 'bigGreen', sp: 7, r: 4, rnd: true },
  big_orange: { cat: 'nature', label: 'Herbstbaum orange', veg: 'bigOrange', sp: 7, r: 4, rnd: true },
  big_red: { cat: 'nature', label: 'Herbstbaum rot', veg: 'bigRed', sp: 7, r: 4, rnd: true },
  big_yellow: { cat: 'nature', label: 'Herbstbaum gelb', veg: 'bigYellow', sp: 7, r: 4, rnd: true },
  rock: { cat: 'nature', label: 'Fels', veg: 'rock', s: 1.4, sp: 2.4, r: 1.2, rnd: true },
  boulder: { cat: 'nature', label: 'Großer Fels', veg: 'rock', s: 3, sp: 5, r: 2.6, rnd: true },
  stones: { cat: 'nature', label: 'Steine', veg: 'stones', sp: 2.5, r: 1.4, rnd: true },
  mesa: { cat: 'nature', label: 'Tafelberg', veg: 'mesa', sp: 20, r: 10, rnd: true },
  flowers: { cat: 'nature', label: 'Blumen', veg: 'flowers', sp: 3, r: 2, rnd: true },
  cherry: { cat: 'nature', label: 'Kirschbaum', veg: 'bigPink', sp: 7, r: 4, rnd: true },
  cherry_small: { cat: 'nature', label: 'Kleiner Kirschbaum', veg: 'roundPink', sp: 3.2, r: 1.8, rnd: true },
  waterfall: { cat: 'nature', label: 'Wasserfall', sp: 16, r: 6 },
  mudpit: { cat: 'nature', label: 'Schlammgrube', sp: 10, r: 5, rnd: true },
  tires: { cat: 'race', label: 'Reifenstapel', sp: 1.1, r: 0.6, rnd: true },
  tirewall: { cat: 'race', label: 'Reifenwand', sp: 4.6, r: 2.4 },
  cone: { cat: 'race', label: 'Pylone', sp: 1.2, r: 0.4 },
  hay: { cat: 'race', label: 'Strohballen', sp: 1.6, r: 0.9 },
  barrier: { cat: 'race', label: 'Absperrgitter', sp: 2.6, r: 1.3 },
  fence: { cat: 'race', label: 'Holzzaun', sp: 3.1, r: 1.6 },
  sign: { cat: 'race', label: 'Kurvenschild', sp: 2.4, r: 1.2 },
  banner: { cat: 'race', label: 'Werbebanner', sp: 3.4, r: 1.7 },
  flag: { cat: 'race', label: 'Zielflagge', sp: 2, r: 0.8 },
  lamp: { cat: 'race', label: 'Laterne', sp: 6, r: 0.6 },
  arch: { cat: 'race', label: 'Torbogen', sp: 12, r: 5 },
  stonewall: { cat: 'race', label: 'Steinmauer', sp: 4.2, r: 2.1 },
  people: { cat: 'build', label: 'Zuschauer', sp: 4, r: 1.8, rnd: true },
  stand: { cat: 'build', label: 'Tribüne', sp: 10, r: 5 },
  tent: { cat: 'build', label: 'Zelt', sp: 8, r: 4 },
  hut: { cat: 'build', label: 'Holzhütte', sp: 7, r: 3 },
  pitbox: { cat: 'build', label: 'Boxengarage', sp: 8, r: 3.5 },
  tower: { cat: 'build', label: 'Turm', sp: 6, r: 2 },
  barrels: { cat: 'build', label: 'Fässer', sp: 2, r: 1, rnd: true },
  crates: { cat: 'build', label: 'Kisten', sp: 2.2, r: 1.1, rnd: true },
  canopy: { cat: 'build', label: 'Pavillon', sp: 6, r: 3 },
  rail: { cat: 'build', label: 'Bahngleis', sp: 9, r: 4.5 },
  train: { cat: 'build', label: 'Zug', sp: 16, r: 7 },
  // alte Strecken
  bigtree: { cat: 'nature', label: 'Großer Baum (passend)', veg: 'bigtree', sp: 7, r: 4, rnd: true, hidden: true },
};
export const ITEM_KINDS = Object.keys(ITEMS);

// ------------------------------------------------------------ Geometrie-Bausteine (mit Vertex-Farben)
const tmpC = new THREE.Color();
function colored(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  tmpC.set(color);
  for (let i = 0; i < n; i++) { a[i * 3] = tmpC.r; a[i * 3 + 1] = tmpC.g; a[i * 3 + 2] = tmpC.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
const box = (w, h, d, c, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx); if (rz) g.rotateZ(rz); if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return colored(g, c);
};
const cyl = (rt, rb, h, seg, c, x = 0, y = 0, z = 0, rz = 0, rx = 0) => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (rz) g.rotateZ(rz); if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return colored(g, c);
};
const cone = (r, h, seg, c, x = 0, y = 0, z = 0) => { const g = new THREE.ConeGeometry(r, h, seg); g.translate(x, y, z); return colored(g, c); };
const ico = (r, det, c, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => { const g = new THREE.IcosahedronGeometry(r, det); g.scale(sx, sy, sz); g.translate(x, y, z); return colored(g, c); };
const dode = (r, c, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => { const g = new THREE.DodecahedronGeometry(r, 0); g.scale(sx, sy, sz); g.translate(x, y, z); return colored(g, c); };
const merge = (parts) => { const g = mergeGeometries(parts.flat()); g.computeVertexNormals(); g.computeBoundingSphere(); g.computeBoundingBox(); return g; };

const WOOD = 0x8a5a34, WOOD2 = 0x6b4426, RED = 0xd8322a, WHITE = 0xf2f2ee, STEEL = 0x8c939b, DARK = 0x2a2d33, TIRE = 0x1f2125;

function tireStack(x = 0, z = 0, n = 3) {
  const out = [];
  for (let k = 0; k < n; k++) {
    out.push(cyl(0.42, 0.42, 0.26, 12, TIRE, x, 0.14 + k * 0.27, z));
    out.push(cyl(0.2, 0.2, 0.27, 8, 0x111214, x, 0.14 + k * 0.27, z));
  }
  return out;
}

const BUILDERS = {
  // ---- Pflanzen/Felsen: Vorschau-Formen (das Spiel nutzt die echten Modelle)
  tree: () => merge([cyl(0.18, 0.26, 1.8, 6, 0x6b4a2f, 0, 0.9, 0), ico(1.5, 0, 0x4f9a3c, 0, 2.9, 0, 1, 1.05, 1), ico(1.0, 0, 0x5fae45, 0.6, 3.6, 0.3)]),
  pine: () => merge([cyl(0.16, 0.24, 1.4, 6, 0x6b4a2f, 0, 0.7, 0), cone(1.4, 2.6, 7, 0x2f6e3e, 0, 2.3, 0), cone(1.05, 2.1, 7, 0x377a45, 0, 3.6, 0)]),
  palm: () => {
    const p = [];
    for (let k = 0; k < 6; k++) p.push(cyl(0.16 - k * 0.012, 0.18 - k * 0.012, 0.85, 6, k % 2 ? 0x9a7a52 : 0x8a6a44, k * 0.07, 0.42 + k * 0.82, 0));
    for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; p.push(box(2.2, 0.05, 0.5, 0x4f9a3c, 0.4 + Math.cos(a) * 1.0, 5.0, Math.sin(a) * 1.0, -a, 0, -0.35)); }
    return merge(p);
  },
  cactus: () => merge([cyl(0.28, 0.3, 2.6, 8, 0x4f8f4a, 0, 1.3, 0), cyl(0.18, 0.18, 0.9, 7, 0x4f8f4a, 0.5, 1.4, 0, Math.PI / 2), cyl(0.18, 0.18, 0.9, 7, 0x4f8f4a, 0.9, 1.85, 0),
    cyl(0.16, 0.16, 0.7, 7, 0x4f8f4a, -0.45, 1.0, 0, Math.PI / 2), cyl(0.16, 0.16, 0.7, 7, 0x4f8f4a, -0.75, 1.3, 0)]),
  bush: () => merge([ico(0.85, 0, 0x4ea33a, 0, 0.55, 0, 1.2, 0.8, 1), ico(0.6, 0, 0x5cb446, 0.5, 0.7, 0.2)]),
  big_green: () => bigTree(0x4f9a3c),
  big_orange: () => bigTree(0xe8681a),
  big_red: () => bigTree(0xc8261e),
  big_yellow: () => bigTree(0xe8c428),
  bigtree: () => bigTree(0xe0782a),
  cherry: () => bigTree(0xff5a9a),
  cherry_small: () => merge([cyl(0.18, 0.26, 1.8, 6, 0x6b4a2f, 0, 0.9, 0), ico(1.5, 0, 0xff5a9a, 0, 2.9, 0, 1, 1.05, 1), ico(1.0, 0, 0xff86bd, 0.6, 3.6, 0.3)]),
  waterfall: () => {
    const p = [dode(3.2, 0x7d786f, 0, 4.0, -2.2, 1.3, 1.45, 0.8), dode(2.0, 0x8b867d, -3.2, 1.8, -1.2, 1, 1.1, 1), dode(1.8, 0x857f76, 3.1, 1.6, -1.0, 1, 1.1, 1)];
    p.push(box(2.6, 7.2, 0.25, 0xd8f4f8, 0, 4.0, 0.25));
    const pool = new THREE.CylinderGeometry(3.6, 3.6, 0.12, 20); pool.translate(0, 0.08, 2.8);
    p.push(colored(pool, 0x46d6cc));
    return merge(p);
  },
  mudpit: () => {
    const g = new THREE.CylinderGeometry(4.2, 4.2, 0.08, 22); g.scale(1, 1, 0.75); g.translate(0, 0.04, 0);
    const p = [colored(g, 0x5a4330), ico(0.9, 0, 0x3a5f6a, 1.2, 0.02, 0.4, 1.4, 0.05, 1), ico(0.7, 0, 0x3a5f6a, -1.6, 0.02, -0.6, 1.4, 0.05, 1)];
    for (let k = 0; k < 9; k++) { const a = Math.PI * (0.15 + k * 0.09); p.push(...tireStack(Math.cos(a) * 4.6, -Math.sin(a) * 3.6, 2)); }
    return merge(p);
  },
  stonewall: () => {
    const p = [];
    const cols = [0x8f8a82, 0x7f7a73, 0x9c968d, 0x857f77];
    for (let row = 0; row < 4; row++) {
      const off = row % 2 ? 0.35 : 0;
      for (let i = 0; i < 6; i++) {
        const x = -1.75 + off + i * 0.7;
        if (x > 1.9) continue;
        p.push(box(0.66, 0.34, 0.62, cols[(row * 3 + i) % cols.length], x, 0.18 + row * 0.36, 0, ((row + i) % 3 - 1) * 0.03));
      }
    }
    p.push(box(4.1, 0.12, 0.7, 0x9a958c, 0, 1.5, 0));
    return merge(p);
  },
  canopy: () => {
    const p = [];
    for (const [x, z] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) p.push(cyl(0.06, 0.06, 2.6, 6, STEEL, x, 1.3, z));
    // gestreiftes Dach (rot/weiß) als flache Pyramide
    for (let i = 0; i < 8; i++) {
      const roof = new THREE.ConeGeometry(3.3, 1.0, 4, 1, true, (i / 8) * Math.PI * 2 + Math.PI / 4, Math.PI / 4);
      roof.translate(0, 3.1, 0);
      p.push(colored(roof, i % 2 ? WHITE : RED));
    }
    for (const [x, z, ry] of [[0, 2.33, 0], [0, -2.33, 0], [2.33, 0, Math.PI / 2], [-2.33, 0, Math.PI / 2]]) {
      for (let k = 0; k < 6; k++) p.push(box(0.78, 0.32, 0.04, k % 2 ? WHITE : RED, (ry ? 0 : -1.95 + k * 0.78) + x, 2.45, (ry ? -1.95 + k * 0.78 : 0) + z, ry));
    }
    p.push(box(1.6, 0.8, 0.7, 0xe8e6e1, 0, 0.4, 0.8), box(1.7, 0.06, 0.8, 0x9aa0a8, 0, 0.82, 0.8));
    return merge(p);
  },
  rail: () => railPiece(9),
  train: () => trainModel(),
  rock: () => merge([dode(0.9, 0x8b867d, 0, 0.3, 0, 1.2, 0.7, 1)]),
  boulder: () => merge([dode(0.9, 0x7d786f, 0, 0.3, 0, 1.2, 0.75, 1)]),
  stones: () => merge([dode(0.35, 0x8b867d, 0, 0.12, 0, 1.2, 0.7, 1), dode(0.28, 0x96918a, 0.6, 0.1, 0.3), dode(0.22, 0x7d786f, -0.5, 0.08, 0.4), dode(0.3, 0x8b867d, 0.2, 0.1, -0.6), dode(0.2, 0x96918a, -0.4, 0.07, -0.4)]),
  mesa: () => merge([cyl(9, 11, 14, 9, 0xb77a4e, 0, 7, 0), cyl(9.2, 9.2, 0.6, 9, 0xc98a5a, 0, 14.2, 0)]),
  flowers: () => {
    const p = [], cols = [0xe94b6a, 0xf2d43a, 0x6a8ff0, 0xf5f5f5, 0xb05ad8];
    for (let k = 0; k < 16; k++) {
      const a = k * 2.4, r = 0.3 + (k % 5) * 0.38;
      p.push(cyl(0.02, 0.02, 0.35, 3, 0x4f8a3a, Math.cos(a) * r, 0.17, Math.sin(a) * r));
      p.push(ico(0.12, 0, cols[k % cols.length], Math.cos(a) * r, 0.38, Math.sin(a) * r));
    }
    return merge(p);
  },
  // ---- Rennstrecke
  tires: () => merge(tireStack()),
  tirewall: () => merge([-1.8, -0.9, 0, 0.9, 1.8].map((x, i) => tireStack(x, 0, i % 2 ? 3 : 4))),
  cone: () => merge([box(0.46, 0.05, 0.46, DARK, 0, 0.025, 0), cone(0.2, 0.62, 12, 0xff6a12, 0, 0.36, 0), cyl(0.125, 0.155, 0.1, 12, WHITE, 0, 0.36, 0)]),
  hay: () => merge([cyl(0.55, 0.55, 1.3, 12, 0xd9b44a, 0, 0.55, 0, Math.PI / 2), cyl(0.5, 0.5, 1.32, 12, 0xc8a03c, 0, 0.55, 0, Math.PI / 2)]),
  barrier: () => {
    const p = [box(0.08, 1.0, 0.08, STEEL, -1.15, 0.5, 0), box(0.08, 1.0, 0.08, STEEL, 1.15, 0.5, 0), box(0.5, 0.06, 0.4, STEEL, -1.15, 0.03, 0), box(0.5, 0.06, 0.4, STEEL, 1.15, 0.03, 0)];
    for (let k = 0; k < 6; k++) p.push(box(0.38, 0.5, 0.05, k % 2 ? WHITE : RED, -0.95 + k * 0.38, 0.62, 0));
    p.push(box(2.3, 0.06, 0.06, STEEL, 0, 0.9, 0), box(2.3, 0.06, 0.06, STEEL, 0, 0.36, 0));
    return merge(p);
  },
  fence: () => {
    const p = [];
    for (const x of [-1.45, 0, 1.45]) p.push(box(0.14, 1.05, 0.14, WOOD2, x, 0.52, 0));
    p.push(box(3.0, 0.1, 0.06, WOOD, 0, 0.82, 0), box(3.0, 0.1, 0.06, WOOD, 0, 0.45, 0));
    return merge(p);
  },
  sign: () => {
    const p = [box(0.1, 1.2, 0.1, STEEL, -0.8, 0.6, 0), box(0.1, 1.2, 0.1, STEEL, 0.8, 0.6, 0), box(2.1, 0.7, 0.06, RED, 0, 1.25, 0)];
    for (let k = 0; k < 3; k++) {
      p.push(box(0.12, 0.42, 0.02, WHITE, -0.6 + k * 0.6 - 0.06, 1.25, 0.04, 0, 0, 0.55));
    }
    return merge(p);
  },
  banner: () => merge([box(0.12, 2.0, 0.12, STEEL, -1.55, 1.0, 0), box(0.12, 2.0, 0.12, STEEL, 1.55, 1.0, 0), box(3.0, 0.9, 0.05, 0xffcf1a, 0, 1.45, 0),
    box(2.7, 0.22, 0.06, RED, 0, 1.45, 0), box(0.5, 0.5, 0.07, DARK, -1.05, 1.45, 0)]),
  flag: () => {
    const p = [cyl(0.05, 0.06, 4.2, 6, 0xd8d8d8, 0, 2.1, 0)];
    for (let i = 0; i < 5; i++) for (let j = 0; j < 4; j++) p.push(box(0.3, 0.3, 0.03, (i + j) % 2 ? 0x15171a : WHITE, 0.2 + i * 0.3, 3.75 - j * 0.3, 0));
    return merge(p);
  },
  lamp: () => merge([cyl(0.09, 0.12, 5.2, 7, 0x5a5e63, 0, 2.6, 0), box(1.6, 0.1, 0.1, 0x5a5e63, 0.75, 5.1, 0), box(0.55, 0.14, 0.3, 0xfff2c0, 1.45, 5.0, 0)]),
  arch: () => {
    const p = [box(0.9, 5.2, 0.9, RED, -4.6, 2.6, 0), box(0.9, 5.2, 0.9, RED, 4.6, 2.6, 0), box(10.1, 1.0, 0.9, RED, 0, 5.6, 0)];
    for (let i = 0; i < 16; i++) p.push(box(0.55, 0.32, 0.05, i % 2 ? 0x15171a : WHITE, -4.1 + i * 0.55, 5.6 + (i % 2 ? 0.16 : -0.16), 0.46));
    p.push(box(0.9, 0.2, 0.9, WHITE, -4.6, 5.1, 0), box(0.9, 0.2, 0.9, WHITE, 4.6, 5.1, 0));
    return merge(p);
  },
  // ---- Bauten & Leute
  people: () => {
    const p = [], cols = [0xb5443a, 0x3b6ea5, 0xd9b44a, 0x4f8a5b, 0xe8e6e1, 0x6b5b95];
    for (let k = 0; k < 7; k++) {
      const a = k * 2.1, r = 0.4 + (k % 3) * 0.45, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const g = new THREE.CapsuleGeometry(0.17, 0.42, 2, 6); g.translate(x, 0.38, z);
      p.push(colored(g, cols[k % cols.length]), ico(0.13, 0, 0xf1c7a5, x, 0.86, z));
    }
    return merge(p);
  },
  stand: () => {
    const p = [];
    for (let k = 0; k < 4; k++) p.push(box(9, 0.45 * (k + 1), 1.1, k % 2 ? 0x9aa0a8 : 0x858b93, 0, 0.225 * (k + 1), 1.65 - k * 1.1));
    p.push(box(9.2, 3.4, 0.2, 0x6a7078, 0, 1.7, -2.75), box(0.2, 3.8, 0.2, STEEL, -4.5, 1.9, 2.2), box(0.2, 3.8, 0.2, STEEL, 4.5, 1.9, 2.2));
    p.push(box(9.6, 0.18, 5.3, RED, 0, 3.9, -0.2, 0, 0.08, 0));
    return merge(p);
  },
  hut: () => {
    const roofL = box(3.4, 0.14, 2.5, 0x9a3a2a, 0, 0, 0, 0, 0.62, 0); roofL.translate(0, 2.5, -0.95);
    const roofR = box(3.4, 0.14, 2.5, 0x9a3a2a, 0, 0, 0, 0, -0.62, 0); roofR.translate(0, 2.5, 0.95);
    return merge([box(3.0, 1.9, 3.0, WOOD, 0, 0.95, 0), roofL, roofR, box(0.8, 1.3, 0.06, WOOD2, 0, 0.65, 1.52), box(0.6, 0.5, 0.06, 0x9fd3ef, -0.9, 1.25, 1.52), box(0.6, 0.5, 0.06, 0x9fd3ef, 0.9, 1.25, 1.52),
      box(3.0, 1.0, 0.12, 0xa06e40, 0, 2.2, 1.45), box(3.0, 1.0, 0.12, 0xa06e40, 0, 2.2, -1.45)]);
  },
  pitbox: () => merge([box(6, 3, 5, 0xd9dde2, 0, 1.5, 0), box(4.6, 2.4, 0.08, 0x5a6068, 0, 1.25, 2.52), box(6.1, 0.35, 0.1, RED, 0, 2.75, 2.56), box(6.3, 0.2, 5.3, 0x8c939b, 0, 3.1, 0)]
    .concat(Array.from({ length: 6 }, (_, k) => box(4.6, 0.04, 0.1, 0x4a5058, 0, 0.3 + k * 0.38, 2.57)))),
  tower: () => {
    const p = [];
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) p.push(box(0.18, 5, 0.18, WOOD2, x, 2.5, z));
    p.push(box(2.6, 0.2, 2.6, WOOD, 0, 5.0, 0), box(2.6, 1.1, 0.1, WOOD, 0, 5.6, 1.25), box(2.6, 1.1, 0.1, WOOD, 0, 5.6, -1.25), box(0.1, 1.1, 2.6, WOOD, 1.25, 5.6, 0), box(0.1, 1.1, 2.6, WOOD, -1.25, 5.6, 0));
    p.push(cone(2.2, 1.3, 4, 0x9a3a2a, 0, 6.8, 0));
    p.push(box(2.2, 0.1, 0.1, WOOD2, 0, 1.6, 1, 0, 0, 0.9), box(2.2, 0.1, 0.1, WOOD2, 0, 3.2, -1, 0, 0, -0.9));
    return merge(p);
  },
  barrels: () => merge([cyl(0.32, 0.32, 0.95, 12, 0xc8322a, 0, 0.47, 0), cyl(0.33, 0.33, 0.06, 12, 0x8c939b, 0, 0.3, 0), cyl(0.33, 0.33, 0.06, 12, 0x8c939b, 0, 0.7, 0),
    cyl(0.32, 0.32, 0.95, 12, 0x2f6fb8, 0.68, 0.47, 0.15), cyl(0.33, 0.33, 0.06, 12, 0x8c939b, 0.68, 0.7, 0.15), cyl(0.32, 0.32, 0.95, 12, 0x3a9a4a, 0.3, 0.47, -0.6)]),
  crates: () => merge([box(0.9, 0.9, 0.9, 0xa8743e, 0, 0.45, 0), box(0.92, 0.1, 0.92, WOOD2, 0, 0.6, 0), box(0.75, 0.75, 0.75, 0xb8844a, 0.95, 0.375, 0.1, 0.3), box(0.7, 0.7, 0.7, 0xa8743e, 0.15, 1.25, 0.05, 0.5)]),
};
function railPiece(len) {
  const p = [];
  const g = new THREE.BoxGeometry(3.0, 0.3, len); g.translate(0, 0.15, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.2) pos.setX(i, pos.getX(i) * 0.8);   // Schotterbett schräg
  p.push(colored(g, 0x7d7a74));
  const n = Math.round(len / 0.75);
  for (let k = 0; k < n; k++) p.push(box(2.3, 0.12, 0.26, 0x5a3e2a, 0, 0.34, -len / 2 + (k + 0.5) * (len / n)));
  for (const x of [-0.72, 0.72]) { p.push(box(0.1, 0.14, len, 0x9aa2aa, x, 0.47, 0)); p.push(box(0.2, 0.04, len, 0x6a7076, x, 0.4, 0)); }
  return merge(p);
}
function trainModel() {
  const p = [];
  const wagon = (z, col, loco) => {
    p.push(box(2.3, 0.35, 5.6, DARK, 0, 0.75, z));
    for (const wz of [-1.9, 1.9]) for (const x of [-1.0, 1.0]) p.push(cyl(0.42, 0.42, 0.2, 10, 0x1d1f23, x, 0.5, z + wz, Math.PI / 2));
    if (loco) {
      p.push(box(2.4, 2.1, 3.2, col, 0, 2.0, z - 1.0), box(2.2, 1.5, 2.3, col, 0, 1.7, z + 1.6), box(2.42, 0.4, 3.22, WHITE, 0, 2.2, z - 1.0));
      p.push(box(2.0, 0.6, 0.05, 0x9fd3ef, 0, 2.55, z - 2.62), box(0.05, 0.6, 1.4, 0x9fd3ef, 1.21, 2.55, z - 1.0), box(0.05, 0.6, 1.4, 0x9fd3ef, -1.21, 2.55, z - 1.0));
      p.push(cyl(0.25, 0.3, 0.8, 8, DARK, 0, 2.8, z + 2.2), box(2.5, 0.16, 3.4, 0x3a3d44, 0, 3.12, z - 1.0));
      p.push(box(0.35, 0.2, 0.05, 0xfff2b0, -0.7, 1.3, z - 2.82), box(0.35, 0.2, 0.05, 0xfff2b0, 0.7, 1.3, z - 2.82));
    } else {
      p.push(box(2.4, 2.0, 5.2, col, 0, 1.95, z), box(2.42, 0.32, 5.22, WHITE, 0, 1.6, z), box(2.5, 0.14, 5.4, 0x5a5e66, 0, 3.0, z));
      for (let k = 0; k < 4; k++) for (const x of [-1.21, 1.21]) p.push(box(0.05, 0.6, 0.85, 0x9fd3ef, x, 2.3, z - 1.8 + k * 1.2));
    }
  };
  wagon(-6.0, 0xd8322a, true); wagon(0, 0x2f6fb8, false); wagon(6.0, 0x2f6fb8, false);
  return merge(p);
}
export { railPiece, trainModel };

function bigTree(c) {
  return merge([cyl(0.35, 0.55, 4.6, 7, 0x6b4a2f, 0, 2.3, 0), ico(4.0, 1, c, 0, 6.3, 0, 1, 0.7, 1), ico(2.4, 0, c, 2.2, 6.8, 1.0, 1, 0.8, 1)]);
}

const geoCache = new Map();
/** Low-Poly-Geometrie eines Objekts (Ursprung am Boden, Front +z) */
export function itemGeometry(kind) {
  if (!geoCache.has(kind)) geoCache.set(kind, (BUILDERS[kind] || BUILDERS.rock)());
  return geoCache.get(kind);
}

/** Objekte, die das Spiel mit dieser gemeinsamen Geometrie zeichnet */
export const BUILT = new Set(['cone', 'hay', 'barrier', 'fence', 'sign', 'banner', 'flag', 'lamp', 'arch', 'stand', 'hut', 'pitbox', 'tower', 'barrels', 'crates', 'stonewall', 'canopy', 'rail', 'train']);

/** Sitzplätze der Tribüne (lokal) für Zuschauer im Spiel */
export function standSeats() {
  const out = [];
  for (let k = 0; k < 4; k++) for (let i = 0; i < 12; i++) out.push([-4.1 + i * 0.75 + (k % 2) * 0.3, 0.45 * (k + 1), 1.65 - k * 1.1]);
  return out;
}

// ------------------------------------------------------------ Vorschaubilder
let thumbKit = null;
const thumbCache = new Map();
/** Kleines Bild eines Objekts (Data-URL) */
export function itemThumb(renderer, kind, extra = null) {
  if (thumbCache.has(kind)) return thumbCache.get(kind);
  const W = 96, H = 80;
  if (!thumbKit) {
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x707a88, 2.0));
    const d = new THREE.DirectionalLight(0xffffff, 2.2); d.position.set(4, 7, 5); scene.add(d);
    const cam = new THREE.PerspectiveCamera(32, W / H, 0.1, 400);
    const rt = new THREE.WebGLRenderTarget(W * 2, H * 2, { samples: 4 });
    thumbKit = { scene, cam, rt, buf: new Uint8Array(W * H * 16), mat: new THREE.MeshLambertMaterial({ vertexColors: true }) };
  }
  const K = thumbKit;
  const obj = extra || new THREE.Mesh(itemGeometry(kind), K.mat);
  obj.rotation.y = -0.6;
  K.scene.add(obj);
  const bx = new THREE.Box3().setFromObject(obj);
  const c = bx.getCenter(new THREE.Vector3());
  const R = Math.max(0.6, bx.getSize(new THREE.Vector3()).length() * 0.5);
  K.cam.position.set(c.x + R * 1.25, c.y + R * 0.95, c.z + R * 1.9);
  K.cam.lookAt(c.x, c.y - R * 0.05, c.z);
  const prev = renderer.getRenderTarget(), prevClear = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
  let url = null;
  try {
    renderer.setRenderTarget(K.rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(K.scene, K.cam);
    renderer.readRenderTargetPixels(K.rt, 0, 0, W * 2, H * 2, K.buf);
    const cv = document.createElement('canvas'); cv.width = W * 2; cv.height = H * 2;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(W * 2, H * 2);
    const enc = (x) => Math.round(255 * Math.min(1, Math.pow(x / 255, 1 / 2.2) * 1.05));
    const lut = new Uint8Array(256); for (let i = 0; i < 256; i++) lut[i] = enc(i);
    for (let y = 0; y < H * 2; y++) for (let x = 0; x < W * 2; x++) {
      const s = ((H * 2 - 1 - y) * W * 2 + x) * 4, t = (y * W * 2 + x) * 4;
      img.data[t] = lut[K.buf[s]]; img.data[t + 1] = lut[K.buf[s + 1]]; img.data[t + 2] = lut[K.buf[s + 2]]; img.data[t + 3] = K.buf[s + 3];
    }
    ctx.putImageData(img, 0, 0);
    url = cv.toDataURL('image/png');
  } catch { url = null; }
  renderer.setRenderTarget(prev);
  renderer.setClearColor(prevClear, prevAlpha);
  K.scene.remove(obj);
  thumbCache.set(kind, url);
  return url;
}

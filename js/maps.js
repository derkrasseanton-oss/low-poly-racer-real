// ------------------------------------------------------------
//  Fertige Strecken mit viel Deko
//  Jede Strecke ist ein Kachelweg (Züge wie "E3 S2 ...") plus Thema.
//  Die Deko wird daraus fest (mit eigenem Zufall) erzeugt, also bei allen
//  Spielern gleich.
// ------------------------------------------------------------
import { CONFIG } from './config.js';
import { analyzeCells, sanitizeLayout, solveLift, DIRS } from './track.js';
import { RNG, hashString } from './util.js';

const TILE = CONFIG.TILE;
const MV = { E: [1, 0], S: [0, 1], W: [-1, 0], N: [0, -1] };
const key = (i, j) => `${i},${j}`;

export const MAPS = [
  {
    id: 'herbstallee', name: 'Autumn Avenue', desc: 'Rain, wet leaves and huge autumn trees above the track',
    moves: 'E3 S2 E3 N2 E4 S5 W2 S2 W5 N2 W3 S3 W2 N8 E2',
    world: { biome: 'autumn', time: 'day', weather: 'rain' },
    ramps: [40], bumps: [[16, 1.8], [25, -1.8]], pads: [[12, 0], [44, 0]], lift: [[14, 26, 1], [16, 24, 2]],
    theme: { edge: 0.6, forest: 0.75, small: 0.35, crowds: 4, tents: 2, hills: 3, lake: 1, nature: 1.45, hilly: 1.1, people: 'mixed' },
  },
  {
    id: 'waldring', name: 'Forest Ring', desc: 'Summer forest with jump ramps and packed grandstands',
    moves: 'E7 S3 W2 S3 E4 S3 W12 N4 E2 N2 W2 N3 E3',
    world: { biome: 'meadow', time: 'day', weather: 'clear' },
    ramps: [25, 30], bumps: [[17, -2]], pads: [[4, 1.9], [35, 0]], lift: [[7, 22, 1], [10, 15, 2]],
    theme: { edge: 0.6, forest: 0.8, small: 0.45, crowds: 5, tents: 3, hills: 3, lake: 1, nature: 1.4, hilly: 1.2 },
  },
  {
    id: 'winterpass', name: 'Winter Pass', desc: 'Deep snow, pine forest and two jumps',
    moves: 'E3 S2 E3 N2 E4 S6 W3 N2 W2 S4 W6 N8 E1',
    world: { biome: 'winter', time: 'day', weather: 'snow' },
    ramps: [16, 39], bumps: [[33, 1.9]], pads: [[43, 0]], lift: [[20, 37, 1], [29, 32, 2]],
    theme: { edge: 0.35, forest: 0.85, small: 0.3, crowds: 3, tents: 2, hills: 5, lake: 1, nature: 1.5, hilly: 1.7, pines: true },
  },
  {
    id: 'strandkurs', name: 'Beach Run', desc: 'Sand track and a jump straight into the water – right through the lagoon',
    moves: 'E9 S2 W3 S2 E3 S3 W9 N2 E2 N2 W3 N3 E1',
    world: { biome: 'beach', time: 'day', weather: 'clear' },
    ramps: [4, 24], bumps: [[7, 2]], pads: [[15, 0]], lift: [[9, 22, 1]],
    surf: [[26, 29, 3], [30, 42, 2], [36, 37, 3]],
    theme: { edge: 0.2, forest: 0.55, small: 0.5, crowds: 5, tents: 3, hills: 2, lake: 0, nature: 1.3, hilly: 0.8, pines: true },
  },
  {
    id: 'schlammpiste', name: 'Mud Track', desc: 'Off-road in the rain: mud, puddles, bumps and a ford',
    moves: 'E3 S3 E2 N3 E4 S4 W2 S3 E3 S3 W7 N3 W2 S3 W2 N10 E1',
    world: { biome: 'meadow', time: 'day', weather: 'rain' },
    ramps: [50], bumps: [[9, -1.8], [22, 1.8], [38, -2], [43, 2], [54, 0]], pads: [],
    lift: [[13, 30, 1], [17, 25, 2]],
    surf: [[3, 55, 1], [33, 35, 3]],
    theme: { edge: 0.45, forest: 0.85, small: 0.4, crowds: 3, tents: 2, hills: 4, lake: 1, nature: 1.5, hilly: 1.3, tires: 0.45 },
  },
  {
    id: 'wuestenrallye', name: 'Desert Rally', desc: 'Sand, jumps over the dunes and an oasis to drive through',
    moves: 'E7 S2 E3 S5 W4 N2 W3 S4 W5 N9 E2',
    world: { biome: 'canyon', time: 'sunset', weather: 'clear' },
    ramps: [3, 14, 18, 38, 41], bumps: [[24, 1.8]], pads: [],
    lift: [[12, 26, 1]],
    surf: [[1, 44, 2], [32, 33, 3]],
    theme: { edge: 0, forest: 0.35, small: 0.65, crowds: 3, tents: 3, hills: 5, lake: 0, nature: 1.1, hilly: 1.7, rocks: true, tires: 0.3 },
  },
  {
    id: 'canyon', name: 'Canyon Jumps', desc: 'Four jumps between red rocks',
    moves: 'E8 S3 W3 S3 E5 S3 W11 N3 E2 N3 W3 N3 E2',
    world: { biome: 'canyon', time: 'day', weather: 'clear' },
    ramps: [3, 19, 28, 32], bumps: [[6, -2]], pads: [[44, 0]], lift: [[8, 17, 1], [36, 49, 1]],
    theme: { edge: 0, forest: 0.4, small: 0.6, crowds: 3, tents: 2, hills: 4, lake: 0, nature: 1.2, hilly: 1.6, rocks: true },
  },
  {
    id: 'nachtrennen', name: 'Night Race', desc: 'Thunderstorm at night, only headlights and street lamps',
    moves: 'E3 N2 E3 S2 E3 S4 W2 S2 W4 N2 W2 S2 W3 N6 E2',
    world: { biome: 'autumn', time: 'night', weather: 'storm' },
    ramps: [36], bumps: [[1, 1.9]], pads: [[15, 0], [23, 0]], lift: [[3, 13, 1], [25, 34, 1]],
    theme: { edge: 0.65, forest: 0.7, small: 0.35, crowds: 4, tents: 2, hills: 2, lake: 1, nature: 1.35, hilly: 1.0 },
  },
  {
    id: 'bergpass', name: 'Mountain Pass', desc: 'Hairpins up the mountain, a bridge over its own track, waterfall, railway and beach',
    moves: 'E5 S6 E2 N5 E1 S5 E1 N8 W7 S5 W3 N3 E1',
    world: { biome: 'alpine', time: 'day', weather: 'clear' },
    ramps: [28], bumps: [[7, 1.8]], pads: [[37, 0]],
    lift: [[14, 15, 1], [16, 19, 2], [20, 21, 3], [22, 34, 4], [35, 35, 3], [36, 43, 2], [44, 44, 1]],
    cliffs: true, coast: Math.PI / 2,
    hills: [[106, 10, 46, 27], [96, -34, 34, 18], [60, -58, 40, 22], [-46, -38, 34, 11], [22, -66, 30, 14], [-60, 30, 26, 7]],
    rail: { pts: [[-160, 86], [-40, 88], [60, 87], [180, 82]], y: 2.6 },
    // Objekte in Kachel-Koordinaten: [Art, i, j, Drehung, Größe]
    props: [
      ['waterfall', 11.0, 1.4, -1.5708, 1.6], ['cherry', 3.6, -1.0, 0, 1.15], ['cherry', 0.7, 1.6, 0, 1.0], ['cherry', 6.3, 3.4, 0, 1.1],
      ['cherry', -2.3, 1.6, 0, 1.2], ['cherry_small', 3.4, 4.3], ['cherry_small', 1.4, 4.6], ['cherry_small', 6.2, -0.6],
      ['cherry', 10.4, 6.9, 0, 1.1], ['mudpit', 3.7, 2.2, 0.4, 1.0], ['canopy', -0.2, -1.05, 0], ['canopy', 1.2, -1.05, 0],
      ['stonewall', 6.3, 1.4, 1.5708], ['stonewall', 6.3, 2.0, 1.5708], ['flowers', 3.2, 1.0], ['flowers', 0.4, 2.3], ['flowers', 6.0, 5.0],
    ],
    theme: { edge: 0.12, forest: 0.7, small: 0.4, crowds: 3, tents: 1, hills: 0, lake: 0, nature: 1.35, hilly: 0.7, pines: true, tires: 0.3, walls: 0.25, cherry: 0.3 },
  },
];

export const mapById = (id) => MAPS.find((m) => m.id === id) || null;

function cellsFromMoves(moves) {
  let x = 0, z = 0;
  const cells = [[0, 0]];
  for (const tok of moves.trim().split(/\s+/)) {
    const d = MV[tok[0]], n = Number(tok.slice(1));
    for (let i = 0; i < n; i++) { x += d[0]; z += d[1]; cells.push([x, z]); }
  }
  cells.pop(); // letzter Zug endet wieder am Start
  return cells;
}

const cache = new Map();

/** Spielbares Layout einer fertigen Strecke (mit Deko) */
export function mapLayout(id) {
  if (cache.has(id)) return cache.get(id);
  const M = mapById(id);
  if (!M) return null;
  const cells = cellsFromMoves(M.moves);
  const tiles = analyzeCells(cells);
  const T = M.theme;
  const rng = new RNG(hashString(M.id) * 31 + 7);
  const occ = new Set(cells.map((c) => key(c[0], c[1])));
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [i, j] of cells) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); z0 = Math.min(z0, j); z1 = Math.max(z1, j); }
  const PAD = 4;
  // Abstand jeder Zelle zur Strecke (in Zellen) und Innen/Außen
  const dist = new Map();
  const queue = [];
  for (const c of cells) { dist.set(key(c[0], c[1]), 0); queue.push(c); }
  for (let h = 0; h < queue.length; h++) {
    const [i, j] = queue[h];
    const d0 = dist.get(key(i, j));
    if (d0 >= PAD + 2) continue;
    for (const [dx, dz] of DIRS) {
      const k = key(i + dx, j + dz);
      if (!dist.has(k)) { dist.set(k, d0 + 1); queue.push([i + dx, j + dz]); }
    }
  }
  const outside = new Set();
  {
    const st = [[x0 - PAD, z0 - PAD]];
    outside.add(key(x0 - PAD, z0 - PAD));
    while (st.length) {
      const [i, j] = st.pop();
      for (const [dx, dz] of DIRS) {
        const a = i + dx, b = j + dz, k = key(a, b);
        if (a < x0 - PAD || a > x1 + PAD || b < z0 - PAD || b > z1 + PAD || outside.has(k) || occ.has(k)) continue;
        outside.add(k); st.push([a, b]);
      }
    }
  }
  const props = [];
  const r1 = (v) => Math.round(v * 10) / 10;
  const add = (kind, x, z, s = 1) => { if (props.length < 790) props.push([kind, r1(x), r1(z), r1(rng.range(0, 6.28)), Math.round(s * 100) / 100]); };
  const big = (x, z, s0 = 0.9, s1 = 1.2) => add(T.cherry && rng.chance(T.cherry) ? 'cherry' : 'bigtree', x, z, rng.range(s0, s1));
  const smallTree = (x, z) => add(T.pines && rng.chance(0.75) ? 'pine' : T.rocks ? 'tree' : rng.chance(0.5) ? 'tree' : 'pine', x, z, rng.range(0.85, 1.3));

  // Zeltplätze innen neben der Strecke
  const deco = [];
  const tentCand = [];
  for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
    const k = key(i, j);
    if (occ.has(k) || outside.has(k) || dist.get(k) !== 1) continue;
    tentCand.push([i, j]);
  }
  for (let t = 0; t < T.tents && tentCand.length; t++) {
    const c = tentCand.splice(rng.int(0, tentCand.length - 1), 1)[0];
    // nicht direkt neben einem anderen Zelt
    if (deco.some((d) => Math.abs(d[0] - c[0]) + Math.abs(d[1] - c[1]) <= 1)) { t--; if (!tentCand.length) break; continue; }
    deco.push([c[0], c[1], rng.int(0, 3)]);
  }
  const tentSet = new Set(deco.map((d) => key(d[0], d[1])));

  // Zuschauer an den Außenseiten einiger Kurven
  const corners = tiles.filter((t, k) => t.type === 'C' && k > 1);
  const crowdCells = new Set();
  for (let c = 0; c < T.crowds && corners.length; c++) {
    const t = corners.splice(rng.int(0, corners.length - 1), 1)[0];
    // Außenseite: die beiden Nachbarzellen, die nicht Ein- oder Ausgang sind
    for (const [dx, dz] of DIRS) {
      const k = key(t.i + dx, t.j + dz);
      if (occ.has(k) || tentSet.has(k) || !outside.has(k)) continue;
      crowdCells.add(k);
      const cx = (t.i + dx) * TILE, cz = (t.j + dz) * TILE;
      for (let p = 0; p < 14; p++) {
        // in Reihen hinter der Bande
        const row = p % 3, col = Math.floor(p / 3);
        const along = (col - 2) * 1.5 + rng.range(-0.3, 0.3), back = 4.5 - 1.6 - row * 1.1;
        const px = cx - dx * back + dz * along, pz = cz - dz * back - dx * along;
        add('people', px, pz, 1);
      }
      add('tires', cx - dx * 2 + dz * 3.5, cz - dz * 2 - dx * 3.5);
    }
  }

  // Bäume, Büsche, Felsen um die Strecke
  for (let j = z0 - PAD; j <= z1 + PAD; j++) for (let i = x0 - PAD; i <= x1 + PAD; i++) {
    const k = key(i, j);
    if (occ.has(k) || tentSet.has(k) || crowdCells.has(k)) continue;
    const d = dist.get(k) ?? 99;
    const cx = i * TILE, cz = j * TILE;
    if (d === 1) {
      // Kronen ragen über die Fahrbahn: Stamm dicht an der Bande
      const roads = DIRS.filter(([dx, dz]) => occ.has(key(i + dx, j + dz)));
      if (rng.chance(T.edge)) {
        const [dx, dz] = rng.pick(roads);
        const off = TILE / 2 - rng.range(2.2, 3.1), side = rng.range(-2.6, 2.6);
        if (T.edge > 0) big(cx + dx * off + dz * side, cz + dz * off - dx * side);
        if (rng.chance(T.edge * 0.3)) {
          const s2 = -side * 0.9;
          big(cx + dx * (off - 1) + dz * s2, cz + dz * (off - 1) - dx * s2);
        }
      } else if (T.walls && rng.chance(T.walls)) {
        // lange Steinmauer an der Bande
        const [dx, dz] = rng.pick(roads);
        for (let q = -1; q <= 1; q++) props.length < 790 && props.push(['stonewall', r1(cx + dx * 3.7 + dz * q * 4.1), r1(cz + dz * 3.7 - dx * q * 4.1), r1(Math.atan2(dx, dz)), 1]);
      } else if (T.tires && rng.chance(T.tires)) {
        // Reifenstapel als Wand an der Bande
        const [dx, dz] = rng.pick(roads);
        for (let q = -3; q <= 3; q++) add('tires', cx + dx * 3.6 + dz * q * 1.15, cz + dz * 3.6 - dx * q * 1.15, 1);
      } else if (rng.chance(T.small)) {
        const [dx, dz] = rng.pick(roads);
        for (let b = 0; b < 3; b++) add(T.rocks ? 'rock' : 'bush', cx + dx * 2.2 + dz * rng.range(-3.5, 3.5), cz + dz * 2.2 - dx * rng.range(-3.5, 3.5), rng.range(0.8, 1.3));
      }
    } else if (d <= 3) {
      if (rng.chance(T.forest)) {
        if (T.edge > 0.1 && rng.chance(0.65)) big(cx + rng.range(-2, 2), cz + rng.range(-2, 2));
        const n = rng.int(1, 3);
        for (let q = 0; q < n; q++) smallTree(cx + rng.range(-3.8, 3.8), cz + rng.range(-3.8, 3.8));
      } else if (rng.chance(T.small)) {
        add(T.rocks ? 'rock' : rng.chance(0.6) ? 'bush' : 'rock', cx + rng.range(-3, 3), cz + rng.range(-3, 3), rng.range(0.8, 1.6));
      }
    }
  }

  // Hügel und Seen weiter draußen
  const hills = [];
  const far = [];
  for (const [k, d] of dist) if (d >= 3 && outside.has(k)) far.push(k.split(',').map(Number));
  for (let h = 0; h < T.hills && far.length; h++) {
    const [i, j] = far[rng.int(0, far.length - 1)];
    hills.push([i * TILE, j * TILE, rng.range(18, 32), rng.range(5, 11)]);
  }
  for (const hl of M.hills || []) hills.push(hl.slice());
  for (let h = 0; h < (T.lake || 0) && far.length; h++) {
    const [i, j] = far[rng.int(0, far.length - 1)];
    hills.push([i * TILE, j * TILE, rng.range(20, 28), -12]);
  }

  // Höhenabschnitte
  let lift = null;
  if (M.lift) {
    lift = new Array(cells.length).fill(0);
    for (const [a, b, lv] of M.lift) for (let k = a; k <= b; k++) lift[k] = Math.max(lift[k], lv);
    const res = solveLift(tiles, lift);
    if (res.err) { console.warn('Invalid height in', M.id, res.err, res.errK); lift = null; }
  }
  let surf = null;
  if (M.surf) {
    surf = new Array(cells.length).fill(0);
    for (const [a, b, sv] of M.surf) for (let k = a; k <= b; k++) surf[k] = sv;
  }
  // fest gesetzte Objekte (Kachel-Koordinaten)
  for (const [kind, i, j, rot = 0, sc = 1] of M.props || []) props.unshift([kind, r1(i * TILE), r1(j * TILE), rot, sc]);
  const L = sanitizeLayout({
    name: M.name, cells, lift, surf,
    bumps: M.bumps || [], ramps: (M.ramps || []).map((k) => [k]), pads: M.pads || [],
    deco, props, hills, nature: T.nature, hilly: T.hilly,
    cliffs: !!M.cliffs, rail: M.rail || null, coastA: M.coast,
  });
  if (L) { L.mapId = M.id; L.alley = 0; }
  cache.set(id, L);
  return L;
}

import * as THREE from 'three';
import { Sky } from '../lib/addons/objects/Sky.js';
import { CONFIG, BIOMES, TIMES, QUALITY, WEATHERS } from './config.js';
import {
  RNG, makeNoise2D, fbm, clamp, lerp, smoothstep, nextFrame, disposeObject, canvasTexture, radialTexture, mergeGeometries, paint,
} from './util.js';
import { Track, buildTrackMeshes, quadMesh, DIRS, tileMatrix, bendGeometry, SURF, WATER_Y } from './track.js';
import { Mirror, addReflection, Debris, LeafCarpet, makeCloudCaster } from './hq.js';
import { TEX } from './assets.js';
import * as VEG from './vegetation.js';
import { Particles, SkidMarks, Glows, Puffs, TrackMask } from './effects.js';
import { WeatherFX } from './weather.js';
import { KENNEY } from './kenney.js';
import { BUILT, itemGeometry, standSeats } from './props.js';
import { LandField, LAND_BASE, LAND_WATER, PAINTS } from './land.js';
import { waterfallInfo, buildWaterfall, buildMudpit, buildRailway, petalItems, buildPetalCarpetFlat, buildKerbs, buildMarkings, petalTexture } from './scenery.js';

const HW = CONFIG.HW, WALL = CONFIG.WALL, TILE = CONFIG.TILE, BASE_Y = CONFIG.BASE_Y;
const TS = CONFIG.TS;

// feine Körnung + Flecken auf dunklen (Asphalt-)Flächen; WP wird ersetzt
const GRAIN_GLSL = `
{ float gl = dot(diffuseColor.rgb, vec3(0.333));
  float asph = 1.0 - smoothstep(0.18, 0.32, gl);
  float g1 = gvn(WP * 7.0), g2 = gvn(WP * 23.0), g3 = gvn(WP * 0.35);
  diffuseColor.rgb *= 1.0 + asph * ((g1 - 0.5) * 0.14 + (g2 - 0.5) * 0.1 + (g3 - 0.5) * 0.16); }`;

// Regentropfen-Ringe (Normalen-Störung), p in Weltkoordinaten
const RIPPLE_GLSL = `
vec2 rainRipple(vec2 p, float t) {
  vec2 acc = vec2(0.0);
  for (int k = 0; k < 3; k++) {
    vec2 q = p * 1.35 + vec2(float(k) * 0.37, float(k) * 0.71);
    vec2 c = floor(q);
    vec2 f = fract(q) - 0.5;
    float h = fract(sin(dot(c, vec2(127.1, 311.7)) + float(k) * 17.0) * 43758.5453);
    vec2 o = vec2(fract(h * 37.0), fract(h * 91.0)) - 0.5;
    vec2 d = f - o * 0.5;
    float tt = fract(t * 1.15 + h);
    float r = length(d);
    float x = (r - tt * 0.42) * 30.0;
    float w = exp(-x * x * 0.5) * (1.0 - tt) * (1.0 - tt);
    acc += d / max(r, 0.001) * sin(x * 1.3) * w;
  }
  return acc;
}`;
const MARGIN = 170;
const _v = new THREE.Vector3();

const FOG = {
  day: 0xbfd6e8, sunset: 0xe9b48c, night: 0x121a2c,
};

export class World {
  constructor(renderer, { settings, layout, quality, msaa }) {
    this.renderer = renderer;
    this.settings = settings;
    this.layout = layout;
    this.qname = quality;
    this.q = QUALITY[quality] || QUALITY.medium;
    this.msaa = !!msaa;
    this.biome = BIOMES[settings.biome] || BIOMES.meadow;
    this.biomeKey = BIOMES[settings.biome] ? settings.biome : 'meadow';
    this.tod = TIMES[settings.time] || TIMES.day;
    this.weather = WEATHERS[settings.weather] ? settings.weather : 'clear';
    this.W = WEATHERS[this.weather];
    this.rain = !!this.W.rain;
    this.storm = !!this.W.lightning;
    this.snow = !!this.W.snow;
    this.blizzard = this.weather === 'blizzard';
    this.mistW = !!this.W.mist;
    this.night = !!this.tod.night;
    this.lightsOn = this.night || this.storm || this.mistW || this.blizzard;
    // Grafikstufe „Hoch“: Spiegelungen, Schlammbrocken, Laubteppich, Wolkenschatten, Licht bei Regen
    this.hq = !!this.q.hq;
    this.carLights = this.hq && this.rain && !this.lightsOn;
    this.cold = !!this.biome.ice || this.snow;
    this.grip = (this.W.grip || 1) * (this.biome.ice ? 0.94 : 1);
    this.snowRoad = this.snow ? (this.blizzard ? 0.85 : 0.68) : (this.biome.ice ? 0.4 : 0);
    // dicke Schneedecke auf der Fahrbahn (echte Höhe, Reifen graben Furchen)
    this.deepSnow = this.snow || !!this.biome.ice;
    this.snowLift = this.deepSnow ? (this.blizzard ? 0.4 : this.snow ? 0.34 : 0.28) : 0;
    this.snowDust = this.snow && !this.biome.ice ? (this.blizzard ? 1.0 : 0.95) : 0;
    this.dustColor = this.biome.canyon ? [0.82, 0.63, 0.47] : this.biomeKey === 'beach' ? [0.92, 0.88, 0.78] : null;
    this.scene = new THREE.Scene();
    this.uniforms = { uTime: { value: 0 }, uWind: { value: this.W.wind || 1 }, uFrost: { value: this.snow ? 0.55 : (this.biome.ice ? 0.3 : 0) },
      uFocus: { value: new THREE.Vector3(0, -999, 0) }, uSee: { value: 5.4 } };
    this.time = 0;
    this.seed = (layout.seed || 1) >>> 0;
    this.lampLights = [];
    this.sceneryUpdaters = [];
    this.waterfalls = [];
    this.pinkTrees = [];
  }

  async build(progress = () => {}) {
    const t0 = performance.now();
    this.track = new Track(this.layout);
    this.track.buildField(MARGIN + 24, 2, 54);
    let minY = Infinity;
    for (let i = 0; i < this.track.n; i++) minY = Math.min(minY, this.track.py[i]);
    this.track.minY = minY;
    this.reflect = this.hq && (this.rain || this.track.hasWater || this.track.surf.includes(SURF.MUD));
    if (this.reflect) this.mirror = new Mirror(BASE_Y + 0.02);
    this.buildZones();
    this.rivers = this.track.hasWater ? this.planRivers() : [];
    this.noise = makeNoise2D(this.seed * 13 + 7);
    this.noise2 = makeNoise2D(this.seed * 31 + 3);
    this.noise3 = makeNoise2D(this.seed * 57 + 11);
    // selbst gebaute Landschaft aus dem Editor
    this.land = new LandField(this.layout.land);
    this.manual = this.land.manual;
    this.cliffs = !!this.layout.cliffs;
    this.waterLevel = this.manual ? Math.min(LAND_WATER, minY - 1.8) : Math.min(this.biome.water, minY - 2.2);
    progress(0.06); await nextFrame();
    this.setupCoast();
    this.computeHeights();
    progress(0.18); await nextFrame();
    this.mats = VEG.makeFoliageMaterials(this.uniforms, this.msaa);
    this.placeVegetation();
    progress(0.32); await nextFrame();
    this.buildTerrain();
    progress(0.45); await nextFrame();
    this.buildWater();
    this.buildLighting();
    progress(0.55); await nextFrame();
    this.buildTrack();
    this.buildRivers();
    this.buildVegetationMeshes();
    progress(0.75); await nextFrame();
    this.buildProps();
    progress(0.88); await nextFrame();
    this.buildEffects();
    if (this.mirror) this.mirror.hide = [...(this.grassMeshes || []), this.leafCarpet && this.leafCarpet.mesh, this.petalCarpet && this.petalCarpet.mesh, this.clumps && this.clumps.mesh, this.mudLayerMesh].filter(Boolean);
    progress(1);
    this.buildMs = Math.round(performance.now() - t0);
  }

  // ------------------------------------------------------------ flache Bereiche (Zelte, Tribüne)
  buildZones() {
    const tr = this.track, h = TILE / 2;
    this.zones = [];
    for (const d of tr.deco) this.zones.push({ x: d.cx, z: d.cz, hx: h, hz: h, kind: 'deco' });
    // Tribüne neben Start/Ziel: bevorzugt auf der Seite, die von der Kenney-Kamera abgewandt ist
    const n = tr.tiles.length;
    const [fx, fz] = DIRS[tr.tiles[0].dout];
    const nx = fz, nz = -fx;
    this.camSide = nx + nz > 0 ? 1 : -1;
    const decoSet = new Set(tr.deco.map((d) => `${d.i},${d.j}`));
    this.standSide = 0;
    // im Modus „Selbst bauen“ keine automatische Zieltribüne
    for (const side of this.layout.land && this.layout.land.manual ? [] : [-this.camSide, this.camSide]) {
      let ok = true;
      for (const k of [n - 1, 0, 1]) {
        const t = tr.tiles[k], i = t.i + nx * side, j = t.j + nz * side;
        if (!tr.cellFree(i, j) || decoSet.has(`${i},${j}`)) ok = false;
      }
      if (ok) { this.standSide = side; break; }
    }
    if (this.standSide) {
      for (const k of [n - 1, 0, 1]) {
        const t = tr.tiles[k];
        this.zones.push({ x: t.cx + nx * this.standSide * TILE * 1.15, z: t.cz + nz * this.standSide * TILE * 1.15, hx: h + 1, hz: h + 1, kind: 'stand' });
      }
    }
  }

  /** freizuhaltende Bereiche (Wasserfall, Schlammgrube, Pavillon, Gleise) */
  clearAt(x, z) {
    if (!this.clearList) {
      const R = { waterfall: 9, mudpit: 6, canopy: 3.5, rail: 4.5, train: 8, stonewall: 2.5 };
      this.clearList = this.track.props.filter((p) => R[p[0]]).map((p) => {
        let px = p[1], pz = p[2];
        if (p[0] === 'waterfall') { const inf = waterfallInfo(p[1], p[2], p[3] || 0, p[4] || 1); px = (p[1] + inf.px) / 2; pz = (p[2] + inf.pz) / 2; }
        return { x: px, z: pz, r: R[p[0]] * (p[0] === 'stonewall' ? 1 : (p[4] || 1)) };
      });
    }
    for (const c of this.clearList) if ((x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r) return true;
    return false;
  }

  /** Abstand außerhalb der flachen Bereiche (0 = innerhalb) */
  zoneDist(x, z) {
    let best = Infinity;
    for (const r of this.zones) {
      const dx = Math.max(Math.abs(x - r.x) - r.hx, 0), dz = Math.max(Math.abs(z - r.z) - r.hz, 0);
      const d = Math.hypot(dx, dz);
      if (d < best) best = d;
    }
    return best;
  }

  // ------------------------------------------------------------ Gelände
  setupCoast() {
    this.coast = null;
    if (!this.biome.coast || this.manual) return;
    const rng = new RNG(this.seed * 3 + 1);
    let a = rng.range(0, Math.PI * 2);
    if (this.layout.coastA != null) a = this.layout.coastA;
    const cx = Math.cos(a), cz = Math.sin(a);
    let maxP = -Infinity;
    const t = this.track;
    for (let i = 0; i < t.n; i++) maxP = Math.max(maxP, t.px[i] * cx + t.pz[i] * cz);
    this.coast = { cx, cz, shore: maxP + 36 };
  }

  naturalHeight(x, z) {
    const b = this.biome;
    if (this.manual) {
      // „Selbst bauen“: flacher Boden + modellierte Höhen + Hügel aus dem Editor
      let h = LAND_BASE + this.land.heightAt(x, z);
      for (const hl of this.track.hills) {
        const dx = x - hl[0], dz = z - hl[1], r = hl[2];
        const d2 = dx * dx + dz * dz;
        if (d2 < r * r) h += hl[3] * (0.5 + 0.5 * Math.cos(Math.PI * Math.sqrt(d2) / r));
      }
      return h;
    }
    const hill = b.hill * (this.layout.hilly ?? 1);
    let h = fbm(this.noise, x * 0.0042, z * 0.0042, 4) * hill + fbm(this.noise2, x * 0.017, z * 0.017, 3) * hill * 0.16 + 2.0;
    if (this.land.any) h += this.land.heightAt(x, z);
    // Hügel und Senken aus dem Editor
    for (const hl of this.track.hills) {
      const dx = x - hl[0], dz = z - hl[1], r = hl[2];
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r) h += hl[3] * (0.5 + 0.5 * Math.cos(Math.PI * Math.sqrt(d2) / r));
    }
    if (b.canyon) {
      const r = 1 - Math.abs(this.noise3(x * 0.0065, z * 0.0065));
      h += Math.pow(r, 4) * 10 - 2.5;
    }
    if (this.coast) {
      const p = x * this.coast.cx + z * this.coast.cz - this.coast.shore;
      const deep = this.waterLevel - 2.0 - Math.max(0, p) * 0.08;
      h = lerp(h, deep, smoothstep(-34, 26, p));
    }
    return h;
  }

  computeHeights() {
    const b = this.track.bounds, cell = this.q.cell;
    const x0 = b.minX - MARGIN, z0 = b.minZ - MARGIN;
    const nx = Math.ceil((b.maxX - b.minX + 2 * MARGIN) / cell), nz = Math.ceil((b.maxZ - b.minZ + 2 * MARGIN) / cell);
    const h = new Float32Array((nx + 1) * (nz + 1));
    const dist = new Float32Array((nx + 1) * (nz + 1));
    const f = {};
    const tr = this.track;
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const x = x0 + i * cell, z = z0 + j * cell;
        tr.fieldAt(x, z, f);
        const nat = this.naturalHeight(x, z);
        let hh = nat;
        if (f.i >= 0) {
          if (this.cliffs) {
            // Felsen-Modus: Gelände folgt der Fahrbahn (in den Berg gehauen oder Klippe darunter)
            const roadY = f.d < HW + WALL + 1.2 ? f.lowY : tr.py[f.i];
            let wN = smoothstep(HW + WALL + 0.5, HW + WALL + (nat > roadY ? 9 : 6), f.d);
            if (this.zones.length) wN = Math.min(wN, smoothstep(0.6, 14, this.zoneDist(x, z)));
            hh = lerp(roadY - 0.04, nat, wN);
          } else {
            let wN = smoothstep(HW + WALL + 0.7, HW + WALL + 24, f.d);
            if (this.zones.length) wN = Math.min(wN, smoothstep(0.6, 14, this.zoneDist(x, z)));
            hh = lerp(BASE_Y - 0.04, nat, wN);
          }
        }
        if (this.rivers.length) hh = this.riverCarve(hh, x, z);
        const k = j * (nx + 1) + i;
        h[k] = hh; dist[k] = f.d;
      }
    }
    this.hg = { x0, z0, cell, nx, nz, h, dist };
    // Becken unter Wasserfällen ausheben
    this.waterfallPool = new Map();
    for (const p of tr.props) {
      if (p[0] !== 'waterfall') continue;
      const inf = waterfallInfo(p[1], p[2], p[3] || 0, p[4] || 1);
      const poolY = this.heightAt(inf.px, inf.pz);
      this.waterfallPool.set(`${p[1]},${p[2]}`, poolY);
      const R = inf.pr, R2 = R + 2.6;
      const i0 = Math.max(0, Math.floor((inf.px - R2 - x0) / cell)), i1 = Math.min(nx, Math.ceil((inf.px + R2 - x0) / cell));
      const j0 = Math.max(0, Math.floor((inf.pz - R2 - z0) / cell)), j1 = Math.min(nz, Math.ceil((inf.pz + R2 - z0) / cell));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(x0 + i * cell - inf.px, z0 + j * cell - inf.pz);
        if (d > R2) continue;
        const k = j * (nx + 1) + i;
        const bowl = poolY - 0.75 * Math.max(0, 1 - (d / R) * (d / R)) - 0.12;
        const target = d < R ? bowl : lerp(poolY - 0.12, h[k], smoothstep(R, R2, d));
        if (dist[k] > HW + WALL + 1.0) h[k] = Math.min(h[k], target);
      }
    }
  }

  heightAt(x, z) {
    const g = this.hg;
    let fx = (x - g.x0) / g.cell, fz = (z - g.z0) / g.cell;
    fx = clamp(fx, 0, g.nx - 0.0001); fz = clamp(fz, 0, g.nz - 0.0001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const u = fx - i, v = fz - j;
    const W = g.nx + 1;
    const ha = g.h[j * W + i], hb = g.h[j * W + i + 1], hc = g.h[(j + 1) * W + i], hd = g.h[(j + 1) * W + i + 1];
    if (u + v <= 1) return ha + (hb - ha) * u + (hc - ha) * v;
    return hd + (hc - hd) * (1 - u) + (hb - hd) * (1 - v);
  }

  slopeAt(x, z) {
    const e = 1.2;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    return Math.hypot(dx, dz) / (2 * e);
  }

  // ------------------------------------------------------------ Vegetation (Positionen)
  placeVegetation() {
    const B = this.biome, q = this.q, tr = this.track;
    const rng = new RNG(this.seed * 101 + 9);
    const g = this.hg;
    const X0 = g.x0, Z0 = g.z0, X1 = g.x0 + g.nx * g.cell, Z1 = g.z0 + g.nz * g.cell;
    const f = {};
    const wl = this.waterLevel;
    const treeGrid = new Map();
    const gkey = (x, z) => `${Math.floor(x / 3.4)},${Math.floor(z / 3.4)}`;
    const trees = [];
    const area = (X1 - X0) * (Z1 - Z0);
    const nature = this.manual ? 1 : clamp(this.layout.nature ?? 1, 0, 1.6);
    const target = this.manual ? 0 : Math.round((area / 820) * q.trees * B.treeDensity * nature);
    const coastDist = (x, z) => (this.coast ? this.coast.shore - (x * this.coast.cx + z * this.coast.cz) : 999);
    for (let a = 0; a < target * 6 && trees.length < target; a++) {
      const x = rng.range(X0 + 4, X1 - 4), z = rng.range(Z0 + 4, Z1 - 4);
      tr.fieldAt(x, z, f);
      let species = rng.weighted(B.trees);
      if (this.coast && coastDist(x, z) < 45 && rng.chance(0.55)) species = B.alpine ? 'pine' : 'palm';
      const small = species.startsWith('bush') || species === 'cactus';
      if (f.d < HW + WALL + (small ? 1.8 : 4.2)) continue;
      if (this.zoneDist(x, z) < (small ? 1.5 : 3.5)) continue;
      if (this.clearAt(x, z)) continue;
      if (this.rivers.length && this.riverDist(x, z) < 2.5) continue;
      const h = this.heightAt(x, z);
      if (h < wl + 0.7) continue;
      if (this.slopeAt(x, z) > 0.55) continue;
      const forest = fbm(this.noise3, x * 0.011, z * 0.011, 3);
      let p = 0.1 + 0.9 * smoothstep(0.02, 0.38, forest);
      if (f.d < HW + 16) p *= small ? 0.8 : 0.3;
      if (!rng.chance(p)) continue;
      const k = gkey(x, z);
      if (treeGrid.has(k)) continue;
      treeGrid.set(k, 1);
      trees.push({ species, x, y: h - 0.08, z, ry: rng.range(0, 6.28), s: rng.range(0.8, 1.25), v: rng.int(0, 1), tint: rng.range(0.85, 1.1) });
    }
    // große Laubbäume nah an der Strecke, deren Kronen über die Fahrbahn ragen
    const bigList = [];
    const bigOk = (x, z, minD) => bigList.every((b) => Math.hypot(b.x - x, b.z - z) > minD);
    const bigSpecies = (x, z) => {
      const r = (Math.abs(Math.sin(x * 12.9898 + z * 78.233)) * 43758.5453) % 1;
      if (this.biomeKey === 'autumn') return r < 0.45 ? 'bigOrange' : r < 0.75 ? 'bigRed' : 'bigYellow';
      if (this.biomeKey === 'winter') return 'bigSnow';
      if (this.biomeKey === 'canyon') return 'bigDry';
      if (this.biomeKey === 'meadow') return r < 0.78 ? 'bigGreen' : r < 0.9 ? 'bigYellow' : 'bigRed';
      if (this.biomeKey === 'alpine') return r < 0.8 ? 'bigGreen' : 'bigPink';
      return 'bigGreen';
    };
    const alley = this.manual ? 0 : ({ meadow: 0.55, autumn: 0.85, beach: 0.12, winter: 0.25, canyon: 0, alpine: 0.2 }[this.biomeKey] ?? 0.3) * (this.layout.alley ?? 1);
    if (alley > 0) {
      const step = Math.max(1, Math.round(7 / (tr.length / tr.n)));
      for (let i = 0; i < tr.n; i += step) for (const side of [1, -1]) {
        if (!rng.chance(alley * 0.6 * Math.min(1, q.trees + 0.2) * Math.min(1.3, nature))) continue;
        const d = HW + WALL + rng.range(1.7, 3.8);
        const x = tr.px[i] + tr.nx[i] * d * side, z = tr.pz[i] + tr.nz[i] * d * side;
        tr.fieldAt(x, z, f);
        if (f.d < HW + WALL + 1.5) continue;
        if (this.zoneDist(x, z) < 4) continue;
        if (this.rivers.length && this.riverDist(x, z) < 3) continue;
        const h = this.heightAt(x, z);
        if (h < wl + 0.7 || this.slopeAt(x, z) > 0.5) continue;
        if (!bigOk(x, z, 7.5)) continue;
        const t = { species: bigSpecies(x, z), x, y: h - 0.1, z, ry: rng.range(0, 6.28), s: rng.range(0.85, 1.2), v: rng.int(0, 1), tint: rng.range(0.9, 1.1) };
        bigList.push(t); trees.push(t);
      }
    }
    // Bäume und Büsche aus dem Editor
    const kindSpecies = {
      tree: B.trees.map((t) => t[0]).find((sp) => !sp.startsWith('pine') && !sp.startsWith('bush')) || 'round',
      pine: this.biomeKey === 'winter' ? 'pineSnow' : this.biomeKey === 'beach' || this.biomeKey === 'canyon' ? 'palm' : 'pine',
      bush: B.canyon ? 'bushDry' : 'bush',
    };
    // Objekte aus dem Editor -> Pflanzenarten
    const VEGMAP = {
      tree: kindSpecies.tree, pine: this.biomeKey === 'winter' ? 'pineSnow' : 'pine', palm: 'palm', cactus: 'cactus', bush: kindSpecies.bush,
      big_green: 'bigGreen', big_orange: 'bigOrange', big_red: 'bigRed', big_yellow: 'bigYellow',
      cherry: 'bigPink', cherry_small: 'roundPink',
    };
    this.placedMesas = []; this.placedFlowers = []; this.placedRocks = [];
    for (const [kind, x, z, rot, sc] of tr.props) {
      if (this.rivers.length && this.riverDist(x, z) < 1.5) continue;
      if (kind === 'mesa') { this.placedMesas.push({ x, z, y: this.heightAt(x, z) - 1.5, r: 10 * (sc || 1), h: 15 * (sc || 1), ry: rot || 0 }); continue; }
      if (kind === 'flowers') { this.placedFlowers.push({ x, z, s: sc || 1 }); continue; }
      if (kind === 'stones') {
        for (let q2 = 0; q2 < 5; q2++) {
          const a = (rot || 0) + q2 * 1.3, r = q2 ? 0.45 + (q2 % 2) * 0.35 : 0;
          const px = x + Math.cos(a) * r * (sc || 1), pz = z + Math.sin(a) * r * (sc || 1), s2 = (0.32 + (q2 % 3) * 0.1) * (sc || 1);
          this.placedRocks.push({ x: px, y: this.heightAt(px, pz) - s2 * 0.25, z: pz, ry: a * 2, s: s2, v: q2 % 3 });
        }
        continue;
      }
      if (kind === 'bigtree') {
        const t = { species: bigSpecies(x, z), x, y: this.heightAt(x, z) - 0.1, z, ry: rot || 0, s: clamp(sc || 1, 0.5, 2), v: (Math.abs(Math.round(x * 7 + z * 3)) % 2), tint: 1 };
        bigList.push(t); trees.push(t);
        continue;
      }
      const sp = VEGMAP[kind];
      if (!sp) continue;
      trees.push({ species: sp, x, y: this.heightAt(x, z) - 0.08, z, ry: rot || 0, s: clamp(sc || 1, 0.5, 2), v: (Math.abs(Math.round(x * 7 + z * 3)) % 2), tint: 1 });
    }
    this.trees = trees;

    // Felsen
    const rocks = [];
    const rockN = this.manual ? 0 : Math.round((area / 3200) * B.rocks * (0.6 + 0.4 * q.trees));
    for (let a = 0; a < rockN * 5 && rocks.length < rockN; a++) {
      const x = rng.range(X0, X1), z = rng.range(Z0, Z1);
      tr.fieldAt(x, z, f);
      if (f.d < HW + WALL + 2.5) continue;
      if (this.zoneDist(x, z) < 2.5) continue;
      if (this.rivers.length && this.riverDist(x, z) < 1.5) continue;
      const h = this.heightAt(x, z);
      const sl = this.slopeAt(x, z);
      if (h < wl - 1) continue;
      if (!rng.chance(0.25 + sl * 1.5)) continue;
      const s = rng.range(0.5, 2.2) * (rng.chance(0.15) ? 2 : 1);
      rocks.push({ x, y: h - s * 0.25, z, ry: rng.range(0, 6.28), s, v: rng.int(0, 2) });
    }
    rocks.push(...this.placedRocks);
    for (const [kind, x, z, rot, sc] of tr.props) {
      if (kind !== 'rock' && kind !== 'boulder') continue;
      if (this.rivers.length && this.riverDist(x, z) < 1) continue;
      const s = clamp(sc || 1.4, 0.5, 4);
      rocks.push({ x, y: this.heightAt(x, z) - s * 0.25, z, ry: rot || 0, s, v: Math.abs(Math.round(x + z)) % 3 });
    }
    this.rocks = rocks;
    this.mesas = [...this.placedMesas];
    if (B.mesas && !this.manual) {
      for (let a = 0; a < 200 && this.mesas.length < 9; a++) {
        const x = rng.range(X0 + 30, X1 - 30), z = rng.range(Z0 + 30, Z1 - 30);
        tr.fieldAt(x, z, f);
        if (f.d < 46) continue;
        const r = rng.range(9, 22);
        if (this.mesas.some((m) => Math.hypot(m.x - x, m.z - z) < m.r + r + 10)) continue;
        this.mesas.push({ x, z, y: this.heightAt(x, z) - 1.5, r, h: rng.range(10, 26), ry: rng.range(0, 6.28) });
      }
    }

    // Bodendecker (Gras/Blumen) – dichter an der Strecke
    const ground = [];
    // im Schnee liegt eine geschlossene Decke: kaum Gras, das herausschaut
    const gTarget = Math.round(82000 * q.grass * B.grassDensity * Math.min(1.25, 0.35 + 0.65 * nature) * (this.deepSnow ? 0 : 1));
    const flowerPal = B.flowers || [];
    const biomeKey = this.biomeKey;
    for (let a = 0; a < gTarget * 3 && ground.length < gTarget; a++) {
      let x, z;
      if (!this.manual && rng.chance(0.72)) {
        const i = rng.int(0, tr.n - 1);
        const side = rng.chance(0.5) ? 1 : -1;
        const off = HW + WALL + 0.45 + Math.abs(gauss(rng)) * 15;
        x = tr.px[i] + tr.nx[i] * side * off + rng.range(-1, 1);
        z = tr.pz[i] + tr.nz[i] * side * off + rng.range(-1, 1);
      } else {
        x = rng.range(X0, X1); z = rng.range(Z0, Z1);
      }
      tr.fieldAt(x, z, f);
      if (f.d < HW + WALL + 0.35) continue;
      if (tr.occAt(x, z) && f.d < HW + WALL + 0.9) continue;
      if (this.zoneDist(x, z) < 0.4) continue;
      if (this.rivers.length && this.riverDist(x, z) < 0.6) continue;
      if (this.clearList && this.clearList.length && this.clearAt(x, z) && rng.chance(0.85)) continue;
      const h = this.heightAt(x, z);
      if (h < wl + 0.35) continue;
      const nearShore = h < wl + 2.0;
      if (this.slopeAt(x, z) > 0.62) continue;
      // gemalte Bodenart: Rasen, Erde, Sand und Fels bleiben (fast) kahl
      let pk = 0;
      if (this.manual || this.land.anyPaint) {
        pk = this.land.paintAt(x, z);
        const pd = PAINTS[pk] || PAINTS[1];
        if (rng.next() > pd.cover) continue;
      }
      const patch = fbm(this.noise2, x * 0.024, z * 0.024, 2);
      let cell = VEG.CELL.grass, tint = [1.08, 1.08, 1.0], hs = rng.range(0.5, 1.0), ws = rng.range(1.0, 1.6);
      const r = rng.next();
      if (biomeKey === 'alpine') {
        // Blumenfelder in großen Gruppen: gelb und weiß, dazwischen saftiges Gras
        if (nearShore) { if (r > 0.3) continue; cell = VEG.CELL.grassDry; tint = [1.05, 1.02, 0.9]; }
        else if (patch > 0.22 && r < 0.86) { cell = VEG.CELL.flowerYellow; hs *= 1.35; ws *= 1.1; }
        else if (patch < -0.26 && r < 0.8) { cell = VEG.CELL.flowerWhite; hs *= 1.3; }
        else if (r < 0.03) { cell = VEG.CELL.flowerPink; hs *= 1.2; }
        else if (r < 0.09) { cell = VEG.CELL.fern; hs *= 1.1; ws *= 1.2; }
      } else if (biomeKey === 'meadow') {
        if (patch > 0.28 && r < 0.72) { cell = VEG.CELL.flowerBlue; hs *= 1.35; }
        else if (patch < -0.3 && r < 0.65) { cell = VEG.CELL.flowerWhite; hs *= 1.3; }
        else if (r < 0.05) { cell = VEG.CELL.flowerYellow; hs *= 1.25; }
        else if (r < 0.08) { cell = VEG.CELL.fern; hs *= 1.1; ws *= 1.2; }
      } else if (biomeKey === 'beach') {
        if (nearShore) { if (r > 0.25) continue; cell = VEG.CELL.grassDry; tint = [1.05, 1.02, 0.9]; }
        else if (r < 0.07) { cell = VEG.CELL.flowerPink; hs *= 1.25; }
        else if (r < 0.12) { cell = VEG.CELL.flowerYellow; hs *= 1.2; }
        else tint = [1.06, 1.05, 0.9];
      } else if (biomeKey === 'autumn') {
        if (r < 0.38) { cell = VEG.CELL.grassDry; tint = [1.0, 0.92, 0.82]; }
        else if (r < 0.46) { cell = VEG.CELL.flowerYellow; hs *= 1.2; }
        else if (r < 0.54) { cell = VEG.CELL.fern; tint = [1.25, 1.0, 0.55]; ws *= 1.2; }
        else tint = [1.12, 1.0, 0.7];
      } else if (biomeKey === 'winter') {
        cell = VEG.CELL.grassDry; tint = [0.9, 0.92, 0.96]; hs *= 0.8;
      } else if (biomeKey === 'canyon') {
        cell = r < 0.88 ? VEG.CELL.grassDry : VEG.CELL.flowerYellow; tint = [1.08, 0.95, 0.8];
      }
      if (pk === 2 && rng.chance(0.75)) {
        cell = [VEG.CELL.flowerBlue, VEG.CELL.flowerWhite, VEG.CELL.flowerYellow, VEG.CELL.flowerPink][rng.int(0, 3)] || VEG.CELL.flowerYellow;
        hs = rng.range(0.6, 1.0) * 1.3; tint = [1.05, 1.05, 1.0];
      }
      const br = rng.range(0.82, 1.1);
      ground.push({ x, y: h - 0.04, z, ry: rng.range(0, 6.28), ws, hs, cell, r: tint[0] * br, g: tint[1] * br, b: tint[2] * br });
      void flowerPal;
    }
    // Blumenbeete aus dem Editor
    const fcells = [VEG.CELL.flowerBlue, VEG.CELL.flowerWhite, VEG.CELL.flowerYellow, VEG.CELL.flowerPink].filter(Boolean);
    for (const fl of this.placedFlowers) {
      for (let q2 = 0; q2 < 34; q2++) {
        const a = rng.range(0, 6.28), r = Math.sqrt(rng.next()) * 2.2 * fl.s;
        const x = fl.x + Math.cos(a) * r, z = fl.z + Math.sin(a) * r;
        ground.push({ x, y: this.heightAt(x, z) - 0.04, z, ry: rng.range(0, 6.28), ws: rng.range(1.0, 1.4), hs: rng.range(0.7, 1.1) * 1.3, cell: rng.chance(0.8) ? fcells[rng.int(0, fcells.length - 1)] : VEG.CELL.grass, r: 1.05, g: 1.05, b: 1.0 });
      }
    }
    this.ground = ground;
  }

  // ------------------------------------------------------------ Gelände-Mesh
  buildTerrain() {
    const g = this.hg, B = this.biome, tr = this.track;
    const W = g.nx + 1, Hn = g.nz + 1, N = W * Hn;
    const pos = new Float32Array(N * 3), splat = new Float32Array(N * 4), col = new Float32Array(N * 3);
    for (let j = 0; j < Hn; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i;
      pos[k * 3] = g.x0 + i * g.cell; pos[k * 3 + 1] = g.h[k]; pos[k * 3 + 2] = g.z0 + j * g.cell;
    }
    const idx = new Uint32Array(g.nx * g.nz * 6);
    let o = 0;
    for (let j = 0; j < g.nz; j++) for (let i = 0; i < g.nx; i++) {
      const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
      idx[o++] = a; idx[o++] = c; idx[o++] = b;
      idx[o++] = b; idx[o++] = c; idx[o++] = d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal.array;
    // Baum-Schatten (AO) vormerken
    const ao = new Float32Array(N).fill(1);
    const aoMin = this.deepSnow ? 0.84 : 0.55;
    for (const t of this.trees) {
      const R = t.species.startsWith('bush') || t.species === 'cactus' ? 1.6 : t.species.startsWith('big') ? 5.6 * t.s : 3.4;
      const ci = Math.round((t.x - g.x0) / g.cell), cj = Math.round((t.z - g.z0) / g.cell);
      const rc = Math.ceil(R / g.cell);
      for (let jj = cj - rc; jj <= cj + rc; jj++) for (let ii = ci - rc; ii <= ci + rc; ii++) {
        if (ii < 0 || jj < 0 || ii >= W || jj >= Hn) continue;
        const dx = g.x0 + ii * g.cell - t.x, dz = g.z0 + jj * g.cell - t.z;
        const d = Math.hypot(dx, dz) / R;
        if (d < 1) ao[jj * W + ii] = Math.min(ao[jj * W + ii], aoMin + (1 - aoMin) * d * d);
      }
    }
    const wl = this.waterLevel;
    const shoulder0 = HW + WALL - 0.3, shoulder1 = HW + WALL + 3.0;
    for (let k = 0; k < N; k++) {
      const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2];
      const ny = nrm[k * 3 + 1];
      const d = g.dist[k];
      let rock = B.canyon ? smoothstep(0.93, 0.78, ny) : smoothstep(0.86, 0.7, ny);
      let sand = 0;
      if (this.manual) sand = smoothstep(wl + 1.1, wl + 0.25, y);
      else if (this.coast || y < wl + 3) sand = smoothstep(wl + 2.3, wl + 0.8, y);
      if (B.canyon) sand = Math.max(sand, 0.35 + 0.65 * smoothstep(-0.25, 0.35, this.noise3(x * 0.02, z * 0.02)));
      let dirt = 0;
      if (d < shoulder1) dirt += (this.cold ? 0.12 : 0.85) * (1 - smoothstep(shoulder0 + 0.8, shoulder1, d));
      dirt += smoothstep(0.45, 0.75, fbm(this.noise2, x * 0.03, z * 0.03, 2)) * 0.8;
      dirt += (1 - ao[k]) * 1.2;
      if (this.zones.length) { const zd = this.zoneDist(x, z); if (zd < 2.5) dirt = Math.max(dirt, 0.95 * (1 - zd / 2.5)); }
      dirt = Math.min(1, dirt);
      const rem = 1 - rock, rem2 = rem * (1 - sand);
      splat[k * 4] = rem2 * (1 - dirt);
      splat[k * 4 + 1] = rem2 * dirt;
      splat[k * 4 + 2] = rock;
      splat[k * 4 + 3] = rem * sand;
      if (this.manual || (this.land.anyPaint && this.land.paintAt(x, z) > 0)) {
        // gemalte Bodenart; steile Hänge bleiben Fels, Ufer sandig, Wegrand etwas Erde
        const sw = this.land.splatAt(x, z, this._sw || (this._sw = [0, 0, 0, 0]));
        const sh = (this.cold ? 0.12 : 0.6) * (1 - smoothstep(shoulder0 + 0.8, shoulder1, d));
        let w0 = sw[0], w1 = Math.max(sw[1], sh), w2 = Math.max(sw[2], rock * 0.85), w3 = Math.max(sw[3], sand);
        const tot = w0 + w1 + w2 + w3 || 1;
        splat[k * 4] = w0 / tot; splat[k * 4 + 1] = w1 / tot; splat[k * 4 + 2] = w2 / tot; splat[k * 4 + 3] = w3 / tot;
      }
      let m = 0.86 + 0.26 * (fbm(this.noise, x * 0.02, z * 0.02, 3) * 0.5 + 0.5);
      m *= ao[k];
      if (d < HW + WALL + 1.4) m *= 0.62 + 0.38 * smoothstep(HW + WALL - 0.2, HW + WALL + 1.4, d);
      const hue = this.noise3(x * 0.008, z * 0.008) * 0.06;
      col[k * 3] = m * (1 + hue); col[k * 3 + 1] = m; col[k * 3 + 2] = m * (1 - hue);
    }
    geo.setAttribute('splat', new THREE.BufferAttribute(splat, 4));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    const mat = this.makeTerrainMaterial();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
    this.terrain = mesh;
  }

  makeTerrainMaterial() {
    const key = this.biomeKey;
    const slots = {
      meadow: [TEX.grass, TEX.dirt, TEX.rock, TEX.sand],
      beach: [TEX.grass, TEX.dirt, TEX.rock, TEX.sand],
      alpine: [TEX.grass, TEX.dirt, TEX.rock, TEX.sand],
      autumn: [TEX.grass, TEX.dirt, TEX.rock, TEX.sand],
      winter: [TEX.snow, TEX.dirt, TEX.rock, TEX.snow],
      canyon: [TEX.sand, TEX.dirt, TEX.rock, TEX.sand],
    }[key];
    const tints = {
      meadow: [[0.86, 0.9, 0.8], [1, 1, 1], [1, 1, 1], [1, 1, 1]],
      beach: [[1.08, 1.06, 0.88], [1.15, 1.05, 0.9], [1.05, 1.0, 0.95], [1, 1, 1]],
      alpine: [[0.84, 0.95, 0.76], [1, 0.98, 0.95], [0.92, 0.93, 0.95], [1.05, 1.03, 0.95]],
      autumn: [[1.18, 1.0, 0.68], [1, 0.95, 0.9], [1, 1, 1], [1, 1, 1]],
      winter: [[1, 1, 1], [0.8, 0.82, 0.86], [0.92, 0.96, 1.05], [1, 1, 1]],
      canyon: [[1.12, 0.78, 0.58], [1.45, 0.82, 0.6], [1.5, 0.86, 0.62], [1.05, 0.86, 0.66]],
    }[key];
    const scales = [1 / 7, 1 / 5, 1 / 9, 1 / 6];
    const U = {
      tS0: { value: slots[0] }, tS1: { value: slots[1] }, tS2: { value: slots[2] }, tS3: { value: slots[3] },
      uScale: { value: new THREE.Vector4(...scales) },
      uTint0: { value: new THREE.Vector3(...tints[0]) }, uTint1: { value: new THREE.Vector3(...tints[1]) },
      uTint2: { value: new THREE.Vector3(...tints[2]) }, uTint3: { value: new THREE.Vector3(...tints[3]) },
      tSnow: { value: TEX.snow }, uSnowAmt: { value: this.snowDust }, uWet: { value: this.rain ? (this.storm ? 1 : 0.8) : 0 },
    };
    const useStd = this.qname !== 'low';
    const mat = useStd
      ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: this.rain ? 0.6 : 0.96, metalness: 0 })
      : new THREE.MeshLambertMaterial({ vertexColors: true });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
attribute vec4 splat;
varying vec4 vSplat;
varying vec3 vWPos;
varying vec3 vWNrm;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vSplat = splat;
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWNrm = normalize(mat3(modelMatrix) * objectNormal);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D tS0; uniform sampler2D tS1; uniform sampler2D tS2; uniform sampler2D tS3;
uniform vec4 uScale; uniform vec3 uTint0; uniform vec3 uTint1; uniform vec3 uTint2; uniform vec3 uTint3;
uniform sampler2D tSnow; uniform float uSnowAmt; uniform float uWet;
varying vec4 vSplat; varying vec3 vWPos; varying vec3 vWNrm;`)
        .replace('#include <map_fragment>', `
{
  vec2 wp = vWPos.xz;
  vec3 c0 = texture2D(tS0, wp * uScale.x).rgb;
  vec3 c0b = texture2D(tS0, wp * uScale.x * 0.29 + vec2(0.37, 0.71)).rgb;
  c0 = mix(c0, c0b, 0.38) * uTint0;
  vec3 c1 = mix(texture2D(tS1, wp * uScale.y).rgb, texture2D(tS1, wp * uScale.y * 0.33 + 0.5).rgb, 0.35) * uTint1;
  vec3 bw = pow(abs(normalize(vWNrm)), vec3(4.0));
  bw /= (bw.x + bw.y + bw.z);
  vec3 c2 = (texture2D(tS2, vWPos.zy * uScale.z).rgb * bw.x + texture2D(tS2, wp * uScale.z).rgb * bw.y + texture2D(tS2, vWPos.xy * uScale.z).rgb * bw.z) * uTint2;
  vec3 c3 = texture2D(tS3, wp * uScale.w).rgb * uTint3;
  vec4 hb = vec4(dot(c0, vec3(0.333)), dot(c1, vec3(0.333)), dot(c2, vec3(0.333)), dot(c3, vec3(0.333)));
  vec4 w = vSplat * (0.55 + hb);
  w = pow(max(w, vec4(1e-5)), vec4(1.8));
  w /= max(w.x + w.y + w.z + w.w, 1e-4);
  vec3 tcol = c0 * w.x + c1 * w.y + c2 * w.z + c3 * w.w;
  if (uSnowAmt > 0.0) {
    float up = smoothstep(0.5 - uSnowAmt * 0.3, 0.86 - uSnowAmt * 0.3, normalize(vWNrm).y);
    float nn = texture2D(tS1, wp * 0.043).r;
    float sm = uSnowAmt * up * smoothstep(0.2, 0.6, nn + uSnowAmt * 0.45);
    tcol = mix(tcol, texture2D(tSnow, wp * 0.125).rgb, sm);
  }
  tcol *= 1.0 - uWet * 0.26;
  diffuseColor.rgb *= tcol;
}`);
    };
    mat.customProgramCacheKey = () => 'terrain' + (useStd ? 'S' : 'L');
    return mat;
  }

  // ------------------------------------------------------------ Wasser
  buildWater() {
    const g = this.hg, wl = this.waterLevel;
    let any = !!this.coast;
    if (!any) for (let k = 0; k < g.h.length; k++) if (g.h[k] < wl - 0.2) { any = true; break; }
    if (!any) return;
    const ext = this.coast ? 520 : 0;
    const X0 = g.x0 - ext, Z0 = g.z0 - ext, X1 = g.x0 + g.nx * g.cell + ext, Z1 = g.z0 + g.nz * g.cell + ext;
    const cell = 6;
    const nx = Math.ceil((X1 - X0) / cell), nz = Math.ceil((Z1 - Z0) / cell);
    const W = nx + 1;
    const pos = [], depth = [], uv = [], idx = [];
    const vmap = new Int32Array(W * (nz + 1)).fill(-1);
    const inTerrain = (x, z) => x >= g.x0 && z >= g.z0 && x <= g.x0 + g.nx * g.cell && z <= g.z0 + g.nz * g.cell;
    const terrainH = (x, z) => {
      if (inTerrain(x, z)) return this.heightAt(x, z);
      return this.coast ? this.naturalHeight(x, z) : this.heightAt(x, z);
    };
    const D = new Float32Array(W * (nz + 1));
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) D[j * W + i] = wl - terrainH(X0 + i * cell, Z0 + j * cell);
    const vert = (i, j) => {
      const k = j * W + i;
      if (vmap[k] < 0) {
        vmap[k] = pos.length / 3;
        const x = X0 + i * cell, z = Z0 + j * cell;
        pos.push(x, wl, z);
        depth.push(D[k]);
        uv.push(x / 16, z / 16);
      }
      return vmap[k];
    };
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const mx = Math.max(D[j * W + i], D[j * W + i + 1], D[(j + 1) * W + i], D[(j + 1) * W + i + 1]);
      if (mx < -1.5) continue;
      const a = vert(i, j), b = vert(i + 1, j), c = vert(i, j + 1), d = vert(i + 1, j + 1);
      idx.push(a, c, b, b, c, d);
    }
    if (!idx.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1));
    const nr = new Float32Array(pos.length);
    for (let i = 1; i < nr.length; i += 3) nr[i] = 1;
    geo.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const B = this.biome, ice = !!B.ice;
    const U = {
      uShallow: { value: new THREE.Color(B.waterShallow) }, uDeep: { value: new THREE.Color(B.waterDeep) },
      uFoam: { value: new THREE.Color(B.foam) }, uOff1: { value: new THREE.Vector2() }, uOff2: { value: new THREE.Vector2() },
      uFoamAmt: { value: ice ? 0.0 : 1.0 }, uIce: { value: ice ? 1 : 0 },
    };
    this.waterU = U;
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: ice ? 0.22 : 0.05, metalness: 0.0, transparent: true,
      normalMap: TEX.waterN, normalScale: new THREE.Vector2(ice ? 0.12 : 0.45, ice ? 0.12 : 0.45),
    });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aDepth;\nvarying float vDepth;\nvarying vec3 vWP;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDepth = aDepth;\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform vec3 uShallow; uniform vec3 uDeep; uniform vec3 uFoam; uniform vec2 uOff1; uniform vec2 uOff2; uniform float uFoamAmt; uniform float uIce;
varying float vDepth; varying vec3 vWP;
vec4 waterNrm(sampler2D nm, vec2 uv) {
  vec3 a = texture2D(nm, uv + uOff1).xyz * 2.0 - 1.0;
  vec3 b = texture2D(nm, uv * 1.7 + uOff2).xyz * 2.0 - 1.0;
  return vec4(normalize(vec3(a.xy + b.xy, a.z * b.z)) * 0.5 + 0.5, 1.0);
}`)
        .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv )', 'waterNrm( normalMap, vNormalMapUv )'))
        .replace('#include <color_fragment>', `#include <color_fragment>
{
  float d = max(vDepth, 0.0);
  vec3 wc = mix(uShallow, uDeep, smoothstep(0.0, 7.0, d));
  // Lichtmuster (Kaustik) auf dem Grund im flachen Wasser
  if (uIce < 0.5) {
    float c1 = texture2D(normalMap, vWP.xz * 0.11 + uOff1 * 3.0).r;
    float c2 = texture2D(normalMap, vWP.xz * 0.137 - uOff2 * 3.3 + 0.37).g;
    float cau = pow(clamp(1.0 - abs(c1 - c2) * 3.2, 0.0, 1.0), 5.0);
    float shl = 1.0 - smoothstep(0.25, 3.8, d);
    wc += vec3(0.55, 0.75, 0.7) * cau * shl * 0.55;
    wc = mix(wc, wc * vec3(0.92, 1.08, 1.06), shl * 0.6);
  }
  float fn = texture2D(normalMap, vWP.xz * 0.09 + uOff2 * 2.0).r;
  float edge = 1.0 - smoothstep(0.0, 1.1, d);
  float foam = edge * smoothstep(0.42, 0.62, fn + edge * 0.45);
  foam += (1.0 - smoothstep(0.0, 0.22, d)) * 0.7;
  float band = smoothstep(0.0, 0.15, sin(d * 7.0 - uOff1.x * 60.0) - 0.75) * (1.0 - smoothstep(0.3, 1.6, d));
  foam = clamp(foam + band * 0.5, 0.0, 1.0) * uFoamAmt;
  diffuseColor.rgb = mix(wc, uFoam, foam);
  diffuseColor.a = mix(mix(0.5, 0.94, smoothstep(0.0, 3.0, d)), 0.95, uIce);
  diffuseColor.a = max(diffuseColor.a, foam);
}`);
    };
    mat.customProgramCacheKey = () => 'water';
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
    this.water = mesh;
    this.waterIce = ice;
  }

  // ------------------------------------------------------------ Licht, Himmel, Nebel, Umgebung
  buildLighting() {
    const T = this.tod, B = this.biome, q = this.q;
    const dim = this.W.sun ?? 1;
    this.sunDir = new THREE.Vector3(...T.sun).normalize();
    const sun = new THREE.DirectionalLight(T.sunColor, T.sunI * dim);
    sun.position.copy(this.sunDir).multiplyScalar(150);
    if (q.shadows) {
      sun.castShadow = true;
      sun.shadow.mapSize.set(q.shadowSize, q.shadowSize);
      const c = sun.shadow.camera;
      c.left = -56; c.right = 56; c.top = 56; c.bottom = -56; c.near = 5; c.far = 420;
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.035;
    }
    this.scene.add(sun, sun.target);
    this.sun = sun;
    // wandernde Wolkenschatten bei Sonne (nur „Hoch“)
    if (this.hq && q.shadows && !this.night && !this.rain && !this.mistW && !this.blizzard && (this.W.overcast || 0) < 0.6) {
      const rngC = new RNG(this.seed * 5 + 1);
      const wa = rngC.range(0, Math.PI * 2);
      this.cloudCaster = makeCloudCaster(this.uniforms.uTime, { cover: this.snow ? 0.5 : 0.54, wind: [Math.cos(wa) * 1.8, Math.sin(wa) * 1.8] });
      sun.shadow.camera.layers.enable(3);
      this.scene.add(this.cloudCaster);
    }
    const hemiSky = new THREE.Color(T.hemiSky);
    if (this.rain || this.mistW) hemiSky.lerp(new THREE.Color(0x9aa6b4), this.storm ? 0.75 : 0.6);
    const hemiGround = new THREE.Color(B.hemiGround);
    if (this.deepSnow && !this.night) { hemiSky.lerp(new THREE.Color(0xcfdcf0), 0.5); hemiGround.lerp(new THREE.Color(0xe8eef6), 0.8); }
    this.hemi = new THREE.HemisphereLight(hemiSky, hemiGround, T.hemiI * (this.storm ? 0.85 : 0.95 + (this.rain ? 0 : 0.05)) * (this.deepSnow && !this.night ? 1.25 : 1));
    this.scene.add(this.hemi);

    let fog = new THREE.Color(FOG[this.settings.time] ?? FOG.day);
    if (!this.night) fog.lerp(new THREE.Color(B.fogTint), 0.35);
    if (this.rain) fog.lerp(new THREE.Color(this.night ? 0x0e1420 : (this.storm ? 0x6f7a86 : 0x8e99a5)), 0.75);
    if (this.snow) fog.lerp(new THREE.Color(this.night ? 0x1a2233 : 0xe4ebf2), 0.7);
    if (this.mistW) fog.lerp(new THREE.Color(this.night ? 0x1c2433 : 0xc9cfd6), 0.8);
    this.fogColor = fog;
    this.scene.fog = new THREE.FogExp2(fog, T.fogD * (this.W.fog || 1));

    // Himmel
    if (this.night) this.buildNightSky();
    else {
      const sky = new Sky();
      sky.scale.setScalar(4200);
      const u = sky.material.uniforms;
      const sunset = this.settings.time === 'sunset';
      const overcast = (this.W.overcast || 0) > 0.6;
      u.turbidity.value = overcast ? 14 : sunset ? 6 : 3.2;
      u.rayleigh.value = overcast ? 0.35 : sunset ? 2.4 : 1.3;
      u.mieCoefficient.value = overcast ? 0.02 : 0.004;
      u.mieDirectionalG.value = overcast ? 0.6 : 0.84;
      u.sunPosition.value.copy(this.sunDir);
      u.uSkyGain = { value: this.W.gain ?? 0.62 };
      u.uOvercast = { value: this.W.overcast ?? 0.0 };
      sky.material.fragmentShader = sky.material.fragmentShader
        .replace('uniform vec3 up;', 'uniform vec3 up;\nuniform float uSkyGain;\nuniform float uOvercast;')
        .replace('gl_FragColor = vec4( retColor, 1.0 );', 'retColor = mix(retColor, vec3(dot(retColor, vec3(0.3, 0.59, 0.11))) * 0.85, uOvercast);\n\t\t\tgl_FragColor = vec4( retColor * uSkyGain, 1.0 );');
      sky.frustumCulled = false;
      this.scene.add(sky);
      this.sky = sky;
    }
    this.buildEnvironment();
    this.matchFogToSky();
    this.renderer.toneMappingExposure = T.exposure * (this.rain ? 0.95 : 1);
  }

  /** Nebelfarbe = Himmelsfarbe am Horizont (nahtloser Übergang) */
  matchFogToSky() {
    if (this.night) {
      const c = this.sky.material.uniforms.uHor.value.clone();
      this.scene.fog.color.copy(c);
      this.fogColor = c;
      return;
    }
    const r = this.renderer;
    let rt;
    try { rt = new THREE.WebGLRenderTarget(32, 16, { type: THREE.FloatType }); } catch { return; }
    const cam = new THREE.PerspectiveCamera(50, 2, 1, 20000);
    const sc = new THREE.Scene();
    const parent = this.sky.parent;
    sc.add(this.sky);
    const buf = new Float32Array(32 * 16 * 4);
    let R = 0, G = 0, B = 0, n = 0;
    const prev = r.getRenderTarget();
    try {
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + 0.4;
        cam.position.set(0, 0, 0);
        cam.lookAt(Math.sin(a), 0.035, Math.cos(a));
        r.setRenderTarget(rt);
        r.render(sc, cam);
        r.readRenderTargetPixels(rt, 0, 6, 32, 4, buf);
        for (let i = 0; i < 32 * 4; i++) { R += buf[i * 4]; G += buf[i * 4 + 1]; B += buf[i * 4 + 2]; n++; }
      }
    } catch { n = 0; }
    r.setRenderTarget(prev);
    parent.add(this.sky);
    rt.dispose();
    if (n && isFinite(R + G + B) && R + G + B > 0) {
      const c = new THREE.Color(R / n, G / n, B / n);
      const mx = Math.max(c.r, c.g, c.b);
      if (mx > 1.6) c.multiplyScalar(1.6 / mx);
      this.scene.fog.color.copy(c);
      this.fogColor = c;
    }
  }

  buildNightSky() {
    const geo = new THREE.SphereGeometry(3000, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x030713) }, uHor: { value: new THREE.Color(this.rain || this.mistW ? 0x0e141f : 0x1a2645) },
        uMoon: { value: this.sunDir.clone() },
      },
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
      fragmentShader: `uniform vec3 uTop; uniform vec3 uHor; uniform vec3 uMoon; varying vec3 vD;
        void main(){ float h = max(vD.y, 0.0); vec3 c = mix(uHor, uTop, pow(h, 0.45));
          float m = max(dot(normalize(vD), normalize(uMoon)), 0.0);
          c += vec3(0.75, 0.82, 1.0) * (smoothstep(0.9993, 0.9996, m) * 1.6 + pow(m, 60.0) * 0.12);
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.frustumCulled = false;
    this.scene.add(sky);
    this.sky = sky;
    if (!this.rain && !this.mistW && !this.snow) {
      const n = 1600, p = new Float32Array(n * 3);
      const rng = new RNG(77);
      for (let i = 0; i < n; i++) {
        const u = rng.next(), v = rng.range(0.04, 1);
        const a = u * Math.PI * 2, r = Math.sqrt(1 - v * v);
        p.set([Math.cos(a) * r * 2800, v * 2800, Math.sin(a) * r * 2800], i * 3);
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(p, 3));
      const sm = new THREE.PointsMaterial({ color: 0xdfe8ff, size: 2.2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false });
      const stars = new THREE.Points(sg, sm);
      stars.frustumCulled = false;
      this.scene.add(stars);
      this.stars = stars;
    }
  }

  buildEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const parent = this.sky.parent;
    envScene.add(this.sky);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(5000, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(this.biome.hemiGround).multiplyScalar(this.night ? 0.15 : 0.55) }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -60;
    envScene.add(ground);
    const rt = pmrem.fromScene(envScene, 0.03, 1, 20000);
    parent.add(this.sky);
    ground.geometry.dispose(); ground.material.dispose();
    pmrem.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = this.tod.env * (this.rain ? 0.8 : this.mistW ? 0.85 : 1);
  }

  // ------------------------------------------------------------ Strecke (Kenney-Kacheln)
  makeTileMaterial(edgeSnow) {
    const m = KENNEY.mats.base.clone();
    if (this.rain) { m.roughness = this.storm ? 0.2 : 0.25; m.color.setScalar(0.78); m.envMapIntensity = 1.6; }
    if (this.mistW || this.snow) m.roughness = Math.min(m.roughness, 0.6);
    if (this.snowRoad > 0) {
      const M = this.trackMask;
      const SU = {
        uSnowRoad: { value: this.snowRoad }, uCover: { value: M ? 1 : 0 },
        tMask: M ? M.uniform.tMask : { value: null }, uMaskO: M ? M.uniform.uMaskO : { value: new THREE.Vector3(0, 0, 0) },
      };
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, SU);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', `#include <common>
${edgeSnow ? 'attribute float aEdge;' : ''}
varying vec2 vWP2; varying float vEdge; varying float vNY;`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec4 wp4 = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  wp4 = instanceMatrix * wp4;
  #endif
  vWP2 = (modelMatrix * wp4).xz;
  vEdge = ${edgeSnow ? 'aEdge' : '1.0'};
  vNY = normalize(objectNormal).y;
}`);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
uniform float uSnowRoad; uniform float uCover; ${M ? 'uniform sampler2D tMask;' : ''} uniform vec3 uMaskO;
varying vec2 vWP2; varying float vEdge; varying float vNY;
float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }`)
          .replace('#include <map_fragment>', `#include <map_fragment>
{
  float n1 = vn(vWP2 * 0.2) * 0.65 + vn(vWP2 * 1.1) * 0.35;
  float up = smoothstep(0.45, 0.9, vNY);
  ${M ? `
  // geschlossene Schneedecke, Reifen graben Spuren hinein
  float carve = texture2D(tMask, (vWP2 - uMaskO.xy) * uMaskO.z).r;
  float c = clamp(carve * 1.3, 0.0, 1.0);
  vec3 snowCol = vec3(0.93, 0.95, 0.99) * (0.9 + 0.1 * n1);
  vec3 packedC = vec3(0.6, 0.63, 0.69) * (0.95 + 0.05 * n1);
  vec3 col = mix(snowCol, packedC, smoothstep(0.04, 0.55, c));
  col = mix(col, diffuseColor.rgb * 0.8 + vec3(0.03, 0.035, 0.05), smoothstep(0.5, 1.0, c) * 0.8);
  diffuseColor.rgb = mix(diffuseColor.rgb, col, uSnowRoad * up);
  // verschneite Banden und Ränder: auch die Seiten weiß
  float wallS = ${edgeSnow ? 'smoothstep(0.82, 0.95, vEdge)' : '0.0'} * (1.0 - up);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96) * (0.9 + 0.1 * n1), wallS * 0.85);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.97, 1.0), up * ${edgeSnow ? 'smoothstep(0.8, 0.95, vEdge)' : '0.0'} * 0.9);
  ` : `
  float lanes = smoothstep(0.12, 0.0, abs(vEdge - 0.38));
  float sn = smoothstep(0.62, 1.0, vEdge + (n1 - 0.5) * 0.5);
  sn = max(sn, smoothstep(0.6, 0.82, n1) * 0.7 * (1.0 - lanes));
  sn *= uSnowRoad * up;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.98), sn);
  `}
}`);
      };
      m.customProgramCacheKey = () => 'ktileSnow' + (edgeSnow ? 'E' : '') + (M ? 'M' : '');
    } else if (this.rain) {
      // nasse Fahrbahn: Regentropfen-Ringe auf allen nach oben zeigenden Flächen
      const RU = { uTime: this.uniforms.uTime, uRipple: { value: this.storm ? 0.55 : 0.42 } };
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, RU);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float aEdge;\nvarying vec2 vWPr; varying float vNYr; varying float vEdgeR;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec4 w4 = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  w4 = instanceMatrix * w4;
  #endif
  vWPr = (modelMatrix * w4).xz; vNYr = normalize(objectNormal).y; vEdgeR = ${edgeSnow ? 'aEdge' : '0.0'}; }`);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
uniform float uTime; uniform float uRipple;
varying vec2 vWPr; varying float vNYr; varying float vEdgeR;
float gh21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gh21(i), gh21(i + vec2(1.0, 0.0)), f.x), mix(gh21(i + vec2(0.0, 1.0)), gh21(i + vec2(1.0, 1.0)), f.x), f.y); }
${RIPPLE_GLSL}`)
          .replace('#include <map_fragment>', `#include <map_fragment>
${GRAIN_GLSL.replace(/WP/g, 'vWPr')}
diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.9, 0.995, vEdgeR) * (1.0 - smoothstep(0.995, 1.01, vEdgeR)) * smoothstep(0.6, 0.95, vNYr);`)
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ vec2 rp = rainRipple(vWPr, uTime) * uRipple * smoothstep(0.6, 0.95, vNYr);
  normal = normalize(normal + (viewMatrix * vec4(rp.x, 0.0, rp.y, 0.0)).xyz); }`);
      };
      m.customProgramCacheKey = () => 'ktileRain2' + (edgeSnow ? 'E' : '');
    } else if (edgeSnow) {
      // trockene Fahrbahn: feine Asphaltkörnung und leichte Abnutzung
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float aEdge;\nvarying vec2 vWPg; varying float vEdgeG; varying float vNYg;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec4 w4 = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  w4 = instanceMatrix * w4;
  #endif
  vWPg = (modelMatrix * w4).xz; vEdgeG = aEdge; vNYg = normalize(objectNormal).y; }`);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
varying vec2 vWPg; varying float vEdgeG; varying float vNYg;
float gh21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gh21(i), gh21(i + vec2(1.0, 0.0)), f.x), mix(gh21(i + vec2(0.0, 1.0)), gh21(i + vec2(1.0, 1.0)), f.x), f.y); }`)
          .replace('#include <map_fragment>', `#include <map_fragment>
${GRAIN_GLSL.replace(/WP/g, 'vWPg')}
diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.9, 0.995, vEdgeG) * (1.0 - smoothstep(0.995, 1.01, vEdgeG)) * smoothstep(0.6, 0.95, vNYg);`);
      };
      m.customProgramCacheKey = () => 'ktileDry2';
    }
    return m;
  }

  /** Schneehauben auf Reifenstapeln, Zäunen, Laternen */
  frostPlain(mat) {
    const amt = this.snow ? 0.95 : 0.6;
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vNY2; varying vec3 vWP3;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vNY2 = normalize(objectNormal).y;
{ vec4 w4 = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  w4 = instanceMatrix * w4;
  #endif
  vWP3 = (modelMatrix * w4).xyz; }`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vNY2; varying vec3 vWP3;')
        .replace('#include <color_fragment>', `#include <color_fragment>
{ float nz = fract(sin(dot(floor(vWP3.xz * 6.0), vec2(12.9898, 78.233))) * 43758.5453);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 1.0), ${amt.toFixed(2)} * smoothstep(0.25, 0.75, vNY2 + nz * 0.2)); }`);
    };
    mat.customProgramCacheKey = () => 'plainFrost';
  }

  makeRampMats(aniso) {
    const top = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#3b3e47'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f2f2ee'; ctx.fillRect(0, 0, 10, h); ctx.fillRect(w - 10, 0, 10, h);
      ctx.strokeStyle = '#ffcc1a'; ctx.lineWidth = 22; ctx.lineJoin = 'miter';
      for (let k = 0; k < 3; k++) {
        const y = h * (0.2 + k * 0.3);
        ctx.beginPath(); ctx.moveTo(w * 0.22, y); ctx.lineTo(w / 2, y + h * 0.13); ctx.lineTo(w * 0.78, y); ctx.stroke();
      }
    }, { aniso });
    const front = canvasTexture(256, 32, (ctx, w, h) => {
      for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? '#f4f4f0' : '#e2362b'; ctx.fillRect(i * w / 8, 0, w / 8 + 1, h); }
    });
    const side = canvasTexture(64, 64, (ctx, w, h) => {
      ctx.fillStyle = '#ffc61a'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#26282d';
      for (let i = -2; i < 4; i++) { ctx.beginPath(); ctx.moveTo(i * 24, h); ctx.lineTo(i * 24 + 12, h); ctx.lineTo(i * 24 + 12 + h, 0); ctx.lineTo(i * 24 + h, 0); ctx.fill(); }
    });
    const wet = this.rain ? 0.35 : 0.8;
    const mk = (map) => new THREE.MeshStandardMaterial({ map, roughness: wet, metalness: 0, side: THREE.DoubleSide });
    return { top: mk(top), front: mk(front), side: mk(side) };
  }

  buildTrack() {
    const aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    if (this.deepSnow || this.track.hasSoft) this.trackMask = new TrackMask(this.renderer, this.track.bounds, this.qname);
    if (this.cold && this.mats && this.mats.plain) this.frostPlain(this.mats.plain);
    const tileMat = this.makeTileMaterial(true);
    if (this.mirror && this.rain) addReflection(tileMat, this.mirror, { strength: 0.26, distort: 0.07, key: 'tile' });
    const propMat = this.makeTileMaterial(false);
    this.propMat = propMat;
    const paintMat = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.boostTex = canvasTexture(128, 256, (ctx, w, h) => {
      ctx.fillStyle = 'rgba(255,120,0,0.55)'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,1)'; ctx.lineWidth = 16; ctx.lineJoin = 'miter';
      for (let k = 0; k < 2; k++) {
        const y = k * h / 2 + h * 0.36;
        ctx.beginPath(); ctx.moveTo(w * 0.14, y + h * 0.12); ctx.lineTo(w / 2, y - h * 0.06); ctx.lineTo(w * 0.86, y + h * 0.12); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,200,40,1)'; ctx.fillRect(0, 0, 8, h); ctx.fillRect(w - 8, 0, 8, h);
    }, { aniso });
    const boostMat = new THREE.MeshBasicMaterial({ map: this.boostTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const arrowTex = canvasTexture(64, 128, (ctx, w, h) => {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(w / 2, 4); ctx.lineTo(w - 4, h * 0.42); ctx.lineTo(w * 0.66, h * 0.42); ctx.lineTo(w * 0.66, h - 4);
      ctx.lineTo(w * 0.34, h - 4); ctx.lineTo(w * 0.34, h * 0.42); ctx.lineTo(4, h * 0.42); ctx.closePath(); ctx.fill();
    }, { clamp: true, aniso });
    const arrowMat = new THREE.MeshStandardMaterial({ map: arrowTex, transparent: true, depthWrite: false, roughness: this.rain ? 0.3 : 0.7, color: 0xeeeeea,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.arrowTex = arrowTex;
    const wallMat = this.track.hasLift ? this.makeWallMat(aniso) : null;
    const surfMats = {};
    for (const sv of new Set(this.track.surf)) if (sv !== SURF.ASPHALT) surfMats[sv] = this.makeSurfaceMat(sv);
    const waterMat = null;
    const group = buildTrackMeshes(this.track, { tileMat, propMat, paintMat, boostMat, arrowMat, wallMat, surfMats, waterMat, rampMats: this.makeRampMats(aniso), padLift: this.snowLift });
    const kerbs = buildKerbs(this.track);
    if (kerbs) group.add(kerbs);
    for (const m of buildMarkings(this.track, quadMesh, aniso)) group.add(m);
    if (this.trackMask && this.deepSnow) group.add(this.buildSnowLayer());
    if (this.hq && this.trackMask && !this.deepSnow && this.track.surf.includes(SURF.MUD)) group.add(this.buildMudLayer());
    group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    this.scene.add(group);
    this.trackGroup = group;
    this.roadMat = tileMat;
  }

  /** Schlamm, Sand oder Flussbett statt Asphalt (Banden bleiben, werden aber dreckig) */
  makeSurfaceMat(sv) {
    const m = KENNEY.mats.base.clone();
    const M = this.trackMask;
    const mud = sv === SURF.MUD, sand = sv === SURF.SAND;
    const wet = this.rain || this.snow;
    const tint = mud ? (wet ? [0.5, 0.39, 0.29] : [0.64, 0.5, 0.37])
      : sand ? (this.biome.canyon ? [1.08, 0.82, 0.62] : this.cold ? [0.95, 0.95, 0.97] : [1.08, 1.0, 0.86])
      : [0.62, 0.56, 0.46];
    const U = {
      tGround: { value: mud ? TEX.dirt : TEX.sand }, uTint: { value: new THREE.Vector3(...tint) },
      uPud: { value: mud ? (wet ? 0.95 : 0.55) : 0 }, uRut: { value: mud ? 0.5 : sand ? 0.34 : 0 },
      uBarDirt: { value: mud ? 0.9 : sand ? 0.5 : 0.3 },
      uRutN: { value: mud ? 0.09 : sand ? 0.13 : 0 }, uRipple: { value: sand ? 0.12 : 0 }, uGrain: { value: sand ? 0.26 : mud ? 0.14 : 0.1 },
      uTime: this.uniforms.uTime, uRainR: { value: mud && this.rain ? 1.0 : 0.0 },
      tMask: M ? M.uniform.tMask : { value: null }, uMaskO: M ? M.uniform.uMaskO : { value: new THREE.Vector3() },
    };
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aEdge;\nvarying vec2 vWPs; varying float vEdgeS; varying float vNYs;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec4 w4 = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  w4 = instanceMatrix * w4;
  #endif
  vWPs = (modelMatrix * w4).xz; vEdgeS = aEdge; vNYs = normalize(objectNormal).y; }`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D tGround; uniform vec3 uTint; uniform float uPud, uRut, uBarDirt, uRutN, uRipple, uGrain, uTime, uRainR;
${RIPPLE_GLSL}
${M ? 'uniform sampler2D tMask;' : ''} uniform vec3 uMaskO;
varying vec2 vWPs; varying float vEdgeS; varying float vNYs;
float gh21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gh21(i), gh21(i + vec2(1.0, 0.0)), f.x), mix(gh21(i + vec2(0.0, 1.0)), gh21(i + vec2(1.0, 1.0)), f.x), f.y); }`)
        .replace('#include <map_fragment>', `#include <map_fragment>
float sfRoad = (1.0 - smoothstep(0.965, 0.995, vEdgeS)) * mix(1.0, smoothstep(0.55, 0.9, vNYs), smoothstep(0.93, 0.965, vEdgeS));
vec3 sfG = texture2D(tGround, vWPs * 0.18).rgb * uTint;
float sfN = gvn(vWPs * 0.5) * 0.6 + gvn(vWPs * 2.1) * 0.4;
sfG *= 0.8 + 0.35 * sfN;
// Korn und dunkle Körnchen
sfG *= 1.0 + uGrain * ((gvn(vWPs * 7.0) - 0.5) * 0.9 + (gvn(vWPs * 17.0) - 0.5) * 0.8);
sfG *= 1.0 - uGrain * 0.7 * smoothstep(0.8, 0.88, gvn(vWPs * 13.0 + 5.0));
${M ? `vec2 sfUV = (vWPs - uMaskO.xy) * uMaskO.z; float sfR = 0.34 * uMaskO.z;
float sfM = texture2D(tMask, sfUV).r * 1.7;
float sfMB = (texture2D(tMask, sfUV + vec2(sfR, 0.0)).r + texture2D(tMask, sfUV - vec2(sfR, 0.0)).r
  + texture2D(tMask, sfUV + vec2(0.0, sfR)).r + texture2D(tMask, sfUV - vec2(0.0, sfR)).r) * 0.425;` : 'float sfM = 0.0, sfMB = 0.0;'}
float sfRut = smoothstep(0.08, 0.6, sfM);
// festgefahrener Sand in der Rille: dunkler, etwas brauner, krümelig
sfG *= 1.0 - uRut * sfRut * (0.85 + 0.4 * smoothstep(0.45, 0.8, gvn(vWPs * 9.0)));
sfG = mix(sfG, sfG * vec3(0.93, 0.87, 0.8), sfRut * min(1.0, uRut * 2.5));
// aufgeworfener, hellerer Wall neben den Rillen
sfG *= 1.0 + uRutN * 1.5 * clamp((sfMB - sfM) * 2.5, 0.0, 1.0) * (1.0 - sfRut);
float sfPud = uPud * smoothstep(0.37, 0.29, gvn(vWPs * 0.27 + 11.0));
sfPud = max(sfPud, uPud * 0.55 * sfRut);
sfG = mix(sfG, uTint * 0.32 + vec3(0.02, 0.025, 0.02), sfPud * 0.85);
diffuseColor.rgb = mix(diffuseColor.rgb, sfG, sfRoad);
// Kontaktschatten an der Bande + dreckige Banden
diffuseColor.rgb *= 1.0 - 0.3 * smoothstep(0.78, 0.97, vEdgeS) * sfRoad;
float sfBar = smoothstep(0.97, 1.0, vEdgeS) * (1.0 - smoothstep(0.5, 0.95, vNYs) * 0.5);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * uTint * 1.25, sfBar * uBarDirt * smoothstep(0.35, 0.8, gvn(vWPs * 2.7 + 3.0)));`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.95, sfRoad);
roughnessFactor = mix(roughnessFactor, 0.08, sfRoad * sfPud);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ // Reifenrillen als echte Vertiefungen (aus der Spurmaske) und Windrippel im Sand
  vec3 pw = vec3(0.0);
  ${M ? `float se = 0.12;
  vec2 suv = (vWPs - uMaskO.xy) * uMaskO.z, sdu = vec2(se * uMaskO.z, 0.0);
  float gx = texture2D(tMask, suv + sdu.xy).r - texture2D(tMask, suv - sdu.xy).r;
  float gz = texture2D(tMask, suv + sdu.yx).r - texture2D(tMask, suv - sdu.yx).r;
  pw += vec3(gx, 0.0, gz) / (2.0 * se) * uRutN;` : ''}
  float rp = sin(dot(vWPs, vec2(0.83, 0.55)) * 5.2 + gvn(vWPs * 0.6) * 7.0);
  pw.xz += vec2(0.83, 0.55) * rp * uRipple * (1.0 - sfRut);
  if (uRainR > 0.0) pw.xz += (rainRipple(vWPs, uTime) * 1.1 + rainRipple(vWPs * 1.7 + 3.1, uTime * 1.3) * 0.6) * sfPud * uRainR;
  normal = normalize(normal + (viewMatrix * vec4(pw * sfRoad, 0.0)).xyz);
}`);
    };
    m.customProgramCacheKey = () => `ksurf4${sv}${M ? 'M' : ''}`;
    if (this.mirror && mud) addReflection(m, this.mirror, { strength: 0.8, tint: 'vec3(0.74, 0.77, 0.8)', mask: `(sfPud * 0.92 + ${this.rain ? '0.05' : '0.0'}) * sfRoad`, distort: 0.05, key: 'mud' });
    return m;
  }

  // ------------------------------------------------------------ Flüsse/Lagunen an den Wasserdurchfahrten
  /** Für jede Folge von Wasserkacheln ein Flusslauf quer zur Strecke */
  planRivers() {
    const tr = this.track, n = tr.tiles.length;
    const isW = (k) => tr.surf[((k % n) + n) % n] === SURF.WATER;
    const runs = [];
    for (let k = 0; k < n; k++) {
      if (!isW(k) || isW(k - 1)) continue;
      let e = k;
      while (isW(e + 1) && e - k < n) e++;
      runs.push([k, e]);
    }
    const rng = new RNG(this.seed * 17 + 5);
    return runs.map(([a, b]) => {
      const A = tr.tiles[a % n], B = tr.tiles[b % n];
      let dx = B.cx - A.cx, dz = B.cz - A.cz;
      if (Math.hypot(dx, dz) < 1) [dx, dz] = DIRS[A.dout];
      const l = Math.hypot(dx, dz); dx /= l; dz /= l;
      let cx = 0, cz = 0;
      for (let k = a; k <= b; k++) { cx += tr.tiles[k % n].cx; cz += tr.tiles[k % n].cz; }
      cx /= b - a + 1; cz /= b - a + 1;
      const runHalf = ((b - a + 1) * TILE) / 2;
      const r = {
        cx, cz, ax: -dz, az: dx, dx, dz, runHalf,
        hlP: rng.range(36, 48), hlN: rng.range(36, 48), w0: runHalf + rng.range(2, 4.5),
        p1: rng.range(0, 6.28), p2: rng.range(0, 6.28), p3: rng.range(0, 6.28), y: BASE_Y + WATER_Y,
      };
      // der Fluss endet vor anderen Streckenteilen, Zeltplätzen und der Tribüne
      const own = new Set();
      for (let k = a; k <= b; k++) own.add(`${tr.tiles[k % n].i},${tr.tiles[k % n].j}`);
      const tents = new Set(tr.deco.map((d) => `${d.i},${d.j}`));
      const blocked = (x, z) => {
        const key = `${Math.round(x / TILE)},${Math.round(z / TILE)}`;
        if (own.has(key)) return false;
        return tr.occ.has(key) || tents.has(key) || this.zoneDist(x, z) < 2;
      };
      for (const sg of [1, -1]) {
        let lim = sg > 0 ? r.hlP : r.hlN;
        for (let u = 6; u <= lim; u += 1) {
          const m = this.riverM(r, sg * u);
          let hit = false;
          for (let v = -r.w0 - 3; v <= r.w0 + 3 && !hit; v += 1.5) {
            const x = r.cx + r.ax * sg * u + r.dx * (v + m), z = r.cz + r.az * sg * u + r.dz * (v + m);
            if (blocked(x, z)) hit = true;
          }
          if (hit) { lim = Math.max(7, u - 4); break; }
        }
        if (sg > 0) r.hlP = lim; else r.hlN = lim;
      }
      return r;
    });
  }

  /** halbe Breite und Schlängeln des Flusses an der Stelle u (gleiche Formel im Shader) */
  riverW(r, u) {
    const au = Math.abs(u);
    const hl = u > 0 ? r.hlP : r.hlN;
    let w = (r.w0 + 1.6 * Math.sin(u * 0.13 + r.p1) + Math.sin(u * 0.29 + r.p2)) * (1 - smoothstep(hl - Math.min(14, hl * 0.6), hl, au));
    if (au < 5.5) w = r.runHalf;
    else if (au < 12) w = lerp(r.runHalf, w, smoothstep(5.5, 12, au));
    return w;
  }
  riverM(r, u) { return 3.5 * Math.sin(u * 0.06 + r.p3) * smoothstep(6, 18, Math.abs(u)); }

  /** Abstand zum Ufer eines Flusses (negativ = im Wasser) */
  riverDistOne(r, x, z) {
    const px = x - r.cx, pz = z - r.cz;
    const u = px * r.ax + pz * r.az;
    if ((u > 0 ? u > r.hlP + 2 : -u > r.hlN + 2)) return 99;
    const v = px * r.dx + pz * r.dz - this.riverM(r, u);
    return Math.abs(v) - this.riverW(r, u);
  }
  riverDist(x, z) {
    let best = 99;
    for (const r of this.rivers) best = Math.min(best, this.riverDistOne(r, x, z));
    return best;
  }

  /** Gelände: Flussbett eingraben, Ufer knapp über dem Wasser */
  riverCarve(hh, x, z) {
    for (const r of this.rivers) {
      const dd = this.riverDistOne(r, x, z);
      if (dd > 8) continue;
      if (dd < 0) {
        const px = x - r.cx, pz = z - r.cz, u = px * r.ax + pz * r.az;
        const w = Math.max(1.5, this.riverW(r, u));
        hh = Math.min(hh, lerp(r.y - 0.12, r.y - 1.85, smoothstep(0, w * 0.75, -dd)));
      } else {
        // flaches Ufer: nur absenken, nie über die Fahrbahn heben
        hh = Math.min(hh, lerp(r.y + 0.04, hh + 0.5, smoothstep(0, 6, dd)));
      }
    }
    return hh;
  }

  buildRivers() {
    if (!this.rivers.length) return;
    const pal = this.biomeKey === 'beach' || this.biomeKey === 'alpine' ? [0x5fdccb, 0x0d6a88] : this.biome.canyon ? [0x58c6bb, 0x156f7e]
      : this.cold ? [0x93c0d2, 0x2a5672] : [0x76ad9c, 0x1c4c56];
    const cars = [];
    for (let i = 0; i < 8; i++) cars.push(new THREE.Vector4(0, 0, -1, 0));
    this.waterCars = cars;
    this.riverMeshes = [];
    for (const r of this.rivers) {
      const U = {
        uTime: this.uniforms.uTime, uCars: { value: cars },
        uR0: { value: new THREE.Vector4(r.w0, r.hlP, r.runHalf, r.hlN) }, uRP: { value: new THREE.Vector2(r.p1, r.p2) },
        uAx: { value: new THREE.Vector2(r.ax, r.az) },
        uShallow: { value: new THREE.Color(pal[0]) }, uDeep: { value: new THREE.Color(pal[1]) },
      };
      // Gitter im Flusskoordinatensystem (u längs, v quer), folgt dem Schlängeln
      const pos = [], rv = [], idx = [];
      const NU = Math.ceil((r.hlP + r.hlN + 4) / 1.5), NV = 10;
      const vMax = r.w0 + 3.2;
      for (let j = 0; j <= NU; j++) {
        const u = -r.hlN - 2 + (j / NU) * (r.hlP + r.hlN + 4);
        const m = this.riverM(r, u);
        for (let i = 0; i <= NV; i++) {
          const v = -vMax + (i / NV) * vMax * 2;
          pos.push(r.cx + r.ax * u + r.dx * (v + m), r.y, r.cz + r.az * u + r.dz * (v + m));
          rv.push(u, v);
        }
      }
      for (let j = 0; j < NU; j++) for (let i = 0; i < NV; i++) {
        const a = j * (NV + 1) + i;
        idx.push(a, a + 1, a + NV + 1, a + 1, a + NV + 2, a + NV + 1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, q) => (q % 3 === 1 ? 1 : 0)), 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(rv.map((v) => v * 0.1), 2));
      g.setAttribute('aRV', new THREE.Float32BufferAttribute(rv, 2));
      g.setIndex(idx);
      // Dreiecke nach oben ausrichten
      const P = g.attributes.position.array;
      const I = g.index.array;
      for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
        const ny = (P[c] - P[a]) * (P[b + 2] - P[a + 2]) - (P[c + 2] - P[a + 2]) * (P[b] - P[a]);
        if (ny < 0) { const tmp = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = tmp; }
      }
      g.computeBoundingSphere();
      const m = new THREE.MeshStandardMaterial({
        color: 0xffffff, roughness: 0.04, metalness: 0.05, transparent: true, depthWrite: false,
        normalMap: TEX.waterN, normalScale: new THREE.Vector2(0.4, 0.4), envMapIntensity: 1.5,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      });
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, U);
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec2 aRV;\nvarying vec2 vWPw; varying vec2 vRV;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPw = (modelMatrix * vec4(transformed, 1.0)).xz; vRV = aRV;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', `#include <common>
uniform float uTime; uniform vec4 uCars[8]; uniform vec4 uR0; uniform vec2 uRP; uniform vec2 uAx; uniform vec3 uShallow; uniform vec3 uDeep;
varying vec2 vWPw; varying vec2 vRV;
float wh21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wh21(i), wh21(i + vec2(1.0, 0.0)), f.x), mix(wh21(i + vec2(0.0, 1.0)), wh21(i + vec2(1.0, 1.0)), f.x), f.y); }
float riverW(float u) {
  float au = abs(u);
  float hl = u > 0.0 ? uR0.y : uR0.w;
  float w = (uR0.x + 1.6 * sin(u * 0.13 + uRP.x) + sin(u * 0.29 + uRP.y)) * (1.0 - smoothstep(hl - min(14.0, hl * 0.6), hl, au));
  if (au < 5.5) w = uR0.z;
  else if (au < 12.0) w = mix(uR0.z, w, smoothstep(5.5, 12.0, au));
  return w;
}
${RIPPLE_GLSL}`)
          .replace('#include <normal_fragment_maps>', `{
  vec2 flow = uAx * uTime * 0.22;
  vec3 na = texture2D(normalMap, vWPw * 0.11 + flow + vec2(uTime * 0.012, 0.0)).xyz * 2.0 - 1.0;
  vec3 nb = texture2D(normalMap, vWPw * 0.2 + flow * 1.6 - vec2(0.0, uTime * 0.015)).xyz * 2.0 - 1.0;
  vec3 mapN = normalize(vec3((na.xy + nb.xy) * 0.45, 1.0));
  normal = normalize(tbn * mapN);
}`)
          .replace('#include <color_fragment>', `#include <color_fragment>
float wW = riverW(vRV.x);
float wDist = abs(vRV.y) - wW;
float wDepth = clamp(-wDist / max(1.5, wW * 0.75), 0.0, 1.0);
if (abs(vRV.x) < 4.6) wDepth *= 0.22;
vec3 wCol = mix(uShallow, uDeep, smoothstep(0.0, 1.0, wDepth));
float foam = 0.0;
for (int i = 0; i < 8; i++) {
  vec4 c = uCars[i];
  if (c.z < 0.0) continue;
  vec2 d = vWPw - c.xy;
  float r = length(d);
  float sp = min(1.0, c.z / 14.0);
  foam += smoothstep(1.7 + sp, 0.9, r) * (0.35 + 0.65 * sp);
  vec2 dir = vec2(sin(c.w), cos(c.w));
  float al = dot(d, dir), la = abs(d.x * dir.y - d.y * dir.x);
  if (al < 0.0 && al > -9.0 * sp) foam += smoothstep(0.7, 0.0, abs(la - (-al) * 0.45 - 0.6)) * sp * (1.0 + al / (9.0 * sp + 0.01)) * 0.9;
}
foam *= smoothstep(0.2, 0.7, wvn(vWPw * 3.2 + vec2(uTime * 0.9, -uTime * 0.7)) + 0.25);
// Schaum an der Uferlinie, der leicht wandert
float shoreF = smoothstep(-1.7, -0.45, wDist) * (1.0 - smoothstep(-0.05, 0.4, wDist));
shoreF *= smoothstep(0.3, 0.75, wvn(vWPw * 2.4 + vec2(uTime * 0.5, uTime * 0.2)) + 0.15);
foam = clamp(max(foam, shoreF * 0.85), 0.0, 1.0);
diffuseColor.rgb = mix(wCol, vec3(0.95, 0.98, 1.0), foam);
diffuseColor.a = max(mix(0.5, 0.88, wDepth), foam * 0.95) * (1.0 - smoothstep(0.0, 0.5, wDist));`);
      };
      m.customProgramCacheKey = () => 'riverWater';
      if (this.mirror) addReflection(m, this.mirror, { strength: 0.72, mask: 'clamp(1.0 - foam * 1.6, 0.0, 1.0)', distort: 0.05, key: 'river' });
      const mesh = new THREE.Mesh(g, m);
      mesh.receiveShadow = true;
      mesh.renderOrder = 3;
      mesh.name = 'river';
      this.scene.add(mesh);
      this.riverMeshes.push(mesh);
    }
  }

  /** Positionen der Autos für den Schaum im Wasser */
  updateWaterCars(cars) {
    if (!this.waterCars) return;
    const A = this.waterCars;
    for (let i = 0; i < 8; i++) {
      const c = cars[i];
      if (c && c.surf === SURF.WATER) A[i].set(c.x, c.z, c.speed || 0, c.h || 0);
      else A[i].set(0, 0, -1, 0);
    }
  }

  /** Beton für die Stützmauern erhöhter Abschnitte */
  makeWallMat(aniso) {
    const tex = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.fillStyle = '#a3a39d'; ctx.fillRect(0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h), d = img.data;
      for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * 22; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
      ctx.putImageData(img, 0, 0);
      // Schalungsfugen
      ctx.fillStyle = 'rgba(40,40,40,0.28)';
      for (let y = 0; y < h; y += 64) ctx.fillRect(0, y, w, 3);
      for (let r = 0; r < 4; r++) for (let x = (r % 2) * 64; x < w; x += 128) ctx.fillRect(x, r * 64, 3, 64);
      // Ankerlöcher
      ctx.fillStyle = 'rgba(30,30,30,0.35)';
      for (let y = 32; y < h; y += 64) for (let x = 32; x < w; x += 64) { ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill(); }
      // Schmutzschlieren von oben
      for (let k = 0; k < 18; k++) {
        const x = Math.random() * w, len = 40 + Math.random() * 160;
        const g = ctx.createLinearGradient(0, 0, 0, len);
        g.addColorStop(0, 'rgba(50,48,42,0.22)'); g.addColorStop(1, 'rgba(50,48,42,0)');
        ctx.fillStyle = g; ctx.fillRect(x, 0, 4 + Math.random() * 8, len);
      }
    }, { aniso });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    this.wallTex = tex;
    const m = new THREE.MeshStandardMaterial({ map: tex, roughness: this.rain ? 0.55 : 0.92, metalness: 0, color: this.night ? 0x9aa0a8 : 0xffffff });
    if (this.cold) this.frostPlain(m);
    return m;
  }

  /** Dicke Schneeschicht über den Fahrbahnkacheln: echtes 3D-Netz, das die Reifenmaske nach unten drückt */
  buildSnowLayer() {
    const N = this.qname === 'high' ? 64 : this.qname === 'low' ? 28 : 44;
    const geo = new THREE.PlaneGeometry(10, 10, N, N);
    geo.rotateX(-Math.PI / 2);
    geo.deleteAttribute('uv');
    const tr = this.track;
    const tiles = tr.tiles.map((t, k) => ({ t, k })).filter((o) => !tr.isSlope(o.k) && tr.surf[o.k] !== SURF.WATER);
    const slopes = tr.tiles.map((t, k) => ({ t, k })).filter((o) => tr.isSlope(o.k));
    const corner = new Float32Array(tiles.length);
    tiles.forEach((o, q) => { corner[q] = o.t.type === 'C' ? 1 : 0; });
    geo.setAttribute('aCorner', new THREE.InstancedBufferAttribute(corner, 1));
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78, metalness: 0 });
    const M = this.trackMask;
    const U = {
      tMask: M.uniform.tMask, uMaskO: M.uniform.uMaskO,
      uT: { value: this.snowLift / TS }, uR: { value: 4.45 }, uE: { value: 10 / N },
    };
    this.snowLayerU = U;
    const noise = `
float sh21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float svn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sh21(i), sh21(i + vec2(1.0, 0.0)), f.x), mix(sh21(i + vec2(0.0, 1.0)), sh21(i + vec2(1.0, 1.0)), f.x), f.y); }`;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
attribute float aCorner;
uniform sampler2D tMask; uniform vec3 uMaskO; uniform float uT; uniform float uR; uniform float uE;
varying float vRoadD; varying vec2 vSW; varying float vSH;
${noise}
float roadD(vec2 lp) { return aCorner > 0.5 ? abs(length(lp - vec2(-5.0, 5.0)) - 5.0) : abs(lp.x); }
vec2 snowW(vec2 lp) {
  vec4 w = vec4(lp.x, 0.0, lp.y, 1.0);
  #ifdef USE_INSTANCING
  w = instanceMatrix * w;
  #endif
  return (modelMatrix * w).xz;
}
float snowH(vec2 lp) {
  vec2 wp = snowW(lp);
  float d = roadD(lp);
  float m = clamp(textureLod(tMask, (wp - uMaskO.xy) * uMaskO.z, 0.0).r * 1.7, 0.0, 1.0);
  float n = svn(wp * 0.45) * 0.65 + svn(wp * 1.5) * 0.35;
  float drift = smoothstep(uR - 2.0, uR - 0.05, d);
  float base = uT * (0.84 + 0.3 * n) + uT * 0.85 * drift * drift;
  float dig = 1.0 - 0.9 * smoothstep(0.02, 0.78, m);
  return max(0.035, base * dig);
}`)
        .replace('#include <beginnormal_vertex>', `
vec2 sLp = position.xz;
float sH0 = snowH(sLp);
float sHx = snowH(sLp + vec2(uE, 0.0)) - snowH(sLp - vec2(uE, 0.0));
float sHz = snowH(sLp + vec2(0.0, uE)) - snowH(sLp - vec2(0.0, uE));
vec3 objectNormal = normalize(vec3(-sHx / (2.0 * uE), 1.0, -sHz / (2.0 * uE)));
#ifdef USE_TANGENT
vec3 objectTangent = vec3(1.0, 0.0, 0.0);
#endif`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vRoadD = roadD(sLp);
vSW = snowW(sLp);
vSH = sH0 / max(uT, 0.001);
transformed.y = position.y + (vRoadD > uR + 0.3 ? -0.3 : sH0);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D tMask; uniform vec3 uMaskO; uniform float uR;
varying float vRoadD; varying vec2 vSW; varying float vSH;
${noise}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
if (vRoadD > uR) discard;
float sm = clamp(texture2D(tMask, (vSW - uMaskO.xy) * uMaskO.z).r * 2.0, 0.0, 1.0);
float sn = svn(vSW * 1.7) * 0.6 + svn(vSW * 6.0) * 0.4;
vec3 sFresh = vec3(0.95, 0.97, 1.0) * (0.95 + 0.05 * sn);
vec3 sPacked = vec3(0.72, 0.77, 0.86) * (0.93 + 0.07 * sn);
vec3 sSlush = vec3(0.47, 0.5, 0.57);
vec3 sCol = mix(sFresh, sPacked, smoothstep(0.12, 0.6, sm));
sCol = mix(sCol, sSlush, smoothstep(0.7, 1.0, sm) * 0.5);
sCol *= 0.86 + 0.14 * smoothstep(0.1, 0.9, vSH);
diffuseColor.rgb = sCol;`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ // feine Furchenkanten aus der Maske (schärfer als das Gitter)
  float se = 0.07;
  vec2 suv = (vSW - uMaskO.xy) * uMaskO.z, sdu = vec2(se * uMaskO.z, 0.0);
  float gx = texture2D(tMask, suv + sdu.xy).r - texture2D(tMask, suv - sdu.xy).r;
  float gz = texture2D(tMask, suv + sdu.yx).r - texture2D(tMask, suv - sdu.yx).r;
  vec3 sPw = vec3(gx, 0.0, gz) / (2.0 * se) * 0.09;
  normal = normalize(normal + (viewMatrix * vec4(sPw, 0.0)).xyz);
}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ float gl = step(0.9975, sh21(floor(vSW * 24.0))) * (1.0 - smoothstep(0.05, 0.3, sm));
  totalEmissiveRadiance += vec3(0.55, 0.6, 0.7) * gl; }`);
    };
    mat.customProgramCacheKey = () => 'snowLayer' + N;
    const im = new THREE.InstancedMesh(geo, mat, tiles.length);
    const m4 = new THREE.Matrix4();
    tiles.forEach((o, q) => im.setMatrixAt(q, tileMatrix(o.t, tr.tileY(o.k, 0), m4)));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.boundingSphere.radius += 2;
    im.receiveShadow = true;
    im.castShadow = false;
    im.renderOrder = 1;
    im.name = 'snowLayer';
    this.snowLayer = im;
    if (!slopes.length) return im;
    const grp = new THREE.Group();
    grp.add(im);
    for (const o of slopes) {
      const g2 = new THREE.PlaneGeometry(10, 10, N, N);
      g2.rotateX(-Math.PI / 2);
      g2.deleteAttribute('uv');
      const bent = bendGeometry(g2, tr, o.k);
      g2.dispose();
      bent.setAttribute('aCorner', new THREE.InstancedBufferAttribute(new Float32Array([0]), 1));
      const sm = new THREE.InstancedMesh(bent, mat, 1);
      sm.setMatrixAt(0, tileMatrix(o.t, BASE_Y, m4));
      sm.instanceMatrix.needsUpdate = true;
      sm.computeBoundingSphere();
      sm.boundingSphere.radius += 3;
      sm.receiveShadow = true; sm.renderOrder = 1;
      grp.add(sm);
    }
    return grp;
  }

  /** dicke, verformbare Schlammschicht (nur „Hoch“): Reifen graben tiefe Rillen, darin steht Wasser */
  buildMudLayer() {
    const N = 48;
    const geo = new THREE.PlaneGeometry(10, 10, N, N);
    geo.rotateX(-Math.PI / 2);
    geo.deleteAttribute('uv');
    const tr = this.track;
    const tiles = tr.tiles.map((t, k) => ({ t, k })).filter((o) => !tr.isSlope(o.k) && tr.surf[o.k] === SURF.MUD);
    const corner = new Float32Array(tiles.length);
    tiles.forEach((o, q) => { corner[q] = o.t.type === 'C' ? 1 : 0; });
    geo.setAttribute('aCorner', new THREE.InstancedBufferAttribute(corner, 1));
    const wet = this.rain || this.snow;
    const tint = wet ? [0.5, 0.39, 0.29] : [0.64, 0.5, 0.37];
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: wet ? 0.42 : 0.82, metalness: 0, envMapIntensity: wet ? 1.15 : 0.6 });
    const M = this.trackMask;
    const U = {
      tMask: M.uniform.tMask, uMaskO: M.uniform.uMaskO, tGround: { value: TEX.dirt },
      uT: { value: 0.16 / TS }, uR: { value: 4.45 }, uE: { value: 10 / N }, uTint: { value: new THREE.Vector3(...tint) },
      uWet: { value: wet ? 1 : 0 },
    };
    const noise = `
float mh21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mh21(i), mh21(i + vec2(1.0, 0.0)), f.x), mix(mh21(i + vec2(0.0, 1.0)), mh21(i + vec2(1.0, 1.0)), f.x), f.y); }`;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
attribute float aCorner;
uniform sampler2D tMask; uniform vec3 uMaskO; uniform float uT; uniform float uR; uniform float uE;
varying float vRoadD; varying vec2 vMW; varying float vMH;
${noise}
float roadD(vec2 lp) { return aCorner > 0.5 ? abs(length(lp - vec2(-5.0, 5.0)) - 5.0) : abs(lp.x); }
vec2 mudW(vec2 lp) {
  vec4 w = vec4(lp.x, 0.0, lp.y, 1.0);
  #ifdef USE_INSTANCING
  w = instanceMatrix * w;
  #endif
  return (modelMatrix * w).xz;
}
float mudH(vec2 lp) {
  vec2 wp = mudW(lp);
  float d = roadD(lp);
  float m = clamp(textureLod(tMask, (wp - uMaskO.xy) * uMaskO.z, 0.0).r * 1.7, 0.0, 1.0);
  float n = mvn(wp * 0.5) * 0.6 + mvn(wp * 1.9) * 0.4;
  float edge = smoothstep(uR - 1.7, uR - 0.05, d);
  float pud = smoothstep(0.37, 0.29, mvn(wp * 0.27 + 11.0)) * (1.0 - edge);
  float base = uT * (0.5 + 0.65 * n + 0.15 * mvn(wp * 4.3)) + uT * 0.9 * edge * edge;
  base *= 1.0 - 0.97 * pud;
  return max(-0.06, base * (1.0 - 1.3 * smoothstep(0.03, 0.7, m)));
}`)
        .replace('#include <beginnormal_vertex>', `
vec2 mLp = position.xz;
float mH0 = mudH(mLp);
float mHx = mudH(mLp + vec2(uE, 0.0)) - mudH(mLp - vec2(uE, 0.0));
float mHz = mudH(mLp + vec2(0.0, uE)) - mudH(mLp - vec2(0.0, uE));
vec3 objectNormal = normalize(vec3(-mHx / (2.0 * uE), 1.0, -mHz / (2.0 * uE)));
#ifdef USE_TANGENT
vec3 objectTangent = vec3(1.0, 0.0, 0.0);
#endif`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
vRoadD = roadD(mLp);
vMW = mudW(mLp);
vMH = mH0 / max(uT, 0.001);
transformed.y = position.y + (vRoadD > uR + 0.3 ? -0.3 : mH0);`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D tMask; uniform vec3 uMaskO; uniform float uR; uniform sampler2D tGround; uniform vec3 uTint; uniform float uWet;
varying float vRoadD; varying vec2 vMW; varying float vMH;
${noise}`)
        .replace('#include <map_fragment>', `#include <map_fragment>
if (vRoadD > uR || vMH < -0.02) discard;
float mm = clamp(texture2D(tMask, (vMW - uMaskO.xy) * uMaskO.z).r * 2.0, 0.0, 1.0);
vec3 mG = texture2D(tGround, vMW * 0.18).rgb * uTint;
float mn = mvn(vMW * 0.5) * 0.6 + mvn(vMW * 2.1) * 0.4;
mG *= 0.8 + 0.35 * mn;
mG *= 1.0 + 0.16 * ((mvn(vMW * 7.0) - 0.5) * 0.9 + (mvn(vMW * 17.0) - 0.5) * 0.8);
mG *= 1.0 - 0.32 * smoothstep(0.08, 0.8, mm);
float mLow = 1.0 - smoothstep(0.0, 0.7, vMH);
mG *= 1.0 - 0.3 * mLow * (0.5 + 0.5 * uWet);
diffuseColor.rgb = mG;`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.45, max(mLow, smoothstep(0.2, 0.9, mm)) * (0.4 + 0.6 * uWet));`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ // scharfe Rillenkanten aus der Maske + Klumpen
  float se = 0.06;
  vec2 suv = (vMW - uMaskO.xy) * uMaskO.z, sdu = vec2(se * uMaskO.z, 0.0);
  float gx = texture2D(tMask, suv + sdu.xy).r - texture2D(tMask, suv - sdu.xy).r;
  float gz = texture2D(tMask, suv + sdu.yx).r - texture2D(tMask, suv - sdu.yx).r;
  vec3 mPw = vec3(gx, 0.0, gz) / (2.0 * se) * 0.12;
  float e = 0.05;
  float lx = mvn((vMW + vec2(e, 0.0)) * 6.0) - mvn((vMW - vec2(e, 0.0)) * 6.0);
  float lz = mvn((vMW + vec2(0.0, e)) * 6.0) - mvn((vMW - vec2(0.0, e)) * 6.0);
  mPw.xz -= vec2(lx, lz) * 0.35;
  normal = normalize(normal + (viewMatrix * vec4(mPw, 0.0)).xyz);
}`);
    };
    mat.customProgramCacheKey = () => 'mudLayer' + N;
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, tiles.length));
    im.count = tiles.length;
    const m4 = new THREE.Matrix4();
    tiles.forEach((o, q) => im.setMatrixAt(q, tileMatrix(o.t, tr.tileY(o.k, 0), m4)));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    if (im.boundingSphere) im.boundingSphere.radius += 2;
    im.receiveShadow = true;
    im.castShadow = false;
    im.renderOrder = 1;
    im.name = 'mudLayer';
    this.mudLayerMesh = im;
    return im;
  }

  // ------------------------------------------------------------ Vegetation (Meshes)
  instanced(geo, mat, items, opts = {}) {
    const chunk = opts.chunk || 100;
    const groups = new Map();
    for (const it of items) {
      const k = `${Math.floor(it.x / chunk)},${Math.floor(it.z / chunk)}`;
      let a = groups.get(k);
      if (!a) groups.set(k, (a = []));
      a.push(it);
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler();
    const col = new THREE.Color();
    const out = [];
    for (const list of groups.values()) {
      let g = geo;
      if (opts.cellAttr) {
        g = new THREE.BufferGeometry();
        for (const name in geo.attributes) g.setAttribute(name, geo.attributes[name]);
        g.setIndex(geo.index);
        const cells = new Float32Array(list.length);
        list.forEach((it, i) => { cells[i] = it.cell; });
        g.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 1));
        g.boundingSphere = geo.boundingSphere;
      }
      const mesh = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((it, i) => {
        e.set(it.rx || 0, it.ry || 0, it.rz || 0);
        q.setFromEuler(e);
        const sx = it.sx ?? it.ws ?? it.s ?? 1, sy = it.sy ?? it.hs ?? it.s ?? 1, sz = it.sz ?? it.ws ?? it.s ?? 1;
        s.set(sx, sy, sz);
        p.set(it.x, it.y, it.z);
        m4.compose(p, q, s);
        mesh.setMatrixAt(i, m4);
        if (opts.color) {
          opts.color(it, col);
          mesh.setColorAt(i, col);
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = !!opts.cast;
      mesh.receiveShadow = opts.receive !== false;
      mesh.matrixAutoUpdate = false;
      this.scene.add(mesh);
      out.push(mesh);
    }
    return out;
  }

  buildVegetationMeshes() {
    const B = this.biome, M = this.mats;
    const rng = new RNG(this.seed * 7 + 3);
    const rf = () => rng.next();
    // Bodendecker
    const grassGeo = VEG.makeGrassCardGeometry();
    this.grassMeshes = this.instanced(grassGeo, M.grass, this.ground, {
      chunk: 70, cellAttr: true, receive: true,
      color: (it, c) => c.setRGB(it.r, it.g, it.b),
    });
    // Bäume nach Art
    const bySpecies = {};
    for (const t of this.trees) (bySpecies[t.species] ||= []).push(t);
    const leafColors = (list) => (it, c) => { c.set(rng.pick(list)).multiplyScalar(it.tint); };
    for (const sp in bySpecies) {
      const items = bySpecies[sp];
      const variants = [0, 1].map((v) => items.filter((t) => t.v === v));
      for (let v = 0; v < 2; v++) {
        const list = variants[v];
        if (!list.length) continue;
        let geos, leafMat = M.leaves, colorFn, cast = this.q.shadows;
        if (sp === 'pine' || sp === 'pineSnow') {
          geos = VEG.makePine(rf, { snow: sp === 'pineSnow' });
          leafMat = M.pine;
          colorFn = sp === 'pineSnow' ? (it, c) => c.setRGB(0.78, 0.86, 0.84).multiplyScalar(it.tint)
            : (it, c) => c.set(rng.pick(B.pine)).multiplyScalar(2.6 * it.tint);
        } else if (sp === 'palm') {
          geos = VEG.makePalm(rf);
          colorFn = (it, c) => c.setRGB(1.0, 1.0, 0.95).multiplyScalar(it.tint);
        } else if (sp === 'roundSnow') {
          geos = VEG.makeBroadleaf(rf, { cell: VEG.CELL.twigs, cards: 30 });
          colorFn = (it, c) => c.setRGB(0.85, 0.85, 0.85).multiplyScalar(it.tint);
        } else if (sp === 'bush') {
          geos = { trunk: null, leaves: VEG.makeBush(rf) };
          colorFn = (it, c) => c.set(rng.pick(B.hedge)).multiplyScalar(1.7 * it.tint);
        } else if (sp === 'bushDry') {
          geos = { trunk: null, leaves: VEG.makeCrossCards(VEG.CELL.twigs, 2.4, 2.0) };
          leafMat = M.low;
          colorFn = (it, c) => c.setRGB(1.0, 0.92, 0.8).multiplyScalar(it.tint);
        } else if (sp === 'cactus') {
          geos = { trunk: VEG.makeCactus(rf), leaves: null, trunkMat: M.cactus };
        } else if (sp.startsWith('big')) {
          const pal = {
            bigOrange: [0xe8681a, 0xf08a28, 0xd9541c, 0xf29a30], bigRed: [0xd42a1c, 0xc41f28, 0xe2402a, 0xb81a1a],
            bigYellow: [0xe8c428, 0xd9d23a, 0xf0b028, 0xc8d23a], bigGreen: B.leaves, bigDry: [0x9a9a3a, 0xa8a040, 0x8a8a35],
            bigSnow: [0xf4f8fc, 0xe8eef6, 0xdfe7f0], bigPink: B.pink || [0xff4f93, 0xff6fae, 0xf03a80, 0xff86bd],
          }[sp] || B.leaves;
          const lo = this.qname === 'low';
          geos = VEG.makeBigTree(rf, { cardsPer: (lo ? 10 : this.qname === 'high' ? 24 : 16) * (sp === 'bigSnow' ? 0.6 : 1) | 0, cell: sp === 'bigSnow' ? VEG.CELL.twigs : VEG.CELL.leaves, bare: sp === 'bigSnow' });
          leafMat = M.bigLeaves;
          const lc = leafColors(pal);
          colorFn = (it, c) => { lc(it, c); c.multiplyScalar(sp === 'bigSnow' ? 1.7 : 1.65); };
        } else {
          let list2 = B.leaves;
          if (sp === 'roundRed') list2 = B.red || B.leaves;
          if (sp === 'roundOrange') list2 = B.leaves;
          if (sp === 'roundYellow') list2 = B.yellow || B.leaves;
          if (sp === 'roundPink') list2 = B.pink || [0xff4f93, 0xff6fae, 0xf03a80];
          geos = VEG.makeBroadleaf(rf);
          const lc = leafColors(list2);
          colorFn = (it, c) => { lc(it, c); c.multiplyScalar(1.6); };
        }
        if (geos.trunk) {
          this.instanced(geos.trunk, geos.trunkMat || M.bark, list, {
            chunk: 120, cast,
            color: geos.trunkMat ? null : (sp === 'palm' ? (it, c) => c.setRGB(1.45, 1.3, 1.1) : (it, c) => c.setRGB(1, 1, 1)),
          });
        }
        if (geos.leaves) this.instanced(geos.leaves, leafMat, list, { chunk: 120, cast, color: colorFn });
      }
    }
    // Felsen
    if (this.rocks.length) {
      const variants = [0, 1, 2].map((v) => VEG.makeRock(rf, this.noise, { sy: 0.55 + v * 0.15, detail: this.qname === 'low' ? 2 : 3 }));
      const rockTint = new THREE.Color(B.rockColor);
      const base = new THREE.Color(0x8b867d);
      const tr = rockTint.r / base.r, tg = rockTint.g / base.g, tb = rockTint.b / base.b;
      for (let v = 0; v < 3; v++) {
        const list = this.rocks.filter((r) => r.v === v);
        if (list.length) {
          this.instanced(variants[v], this.mats.rock, list.map((r) => ({ ...r, rx: (r.s * 13) % 0.5 })), {
            chunk: 150, cast: this.q.shadows, color: (it, c) => c.setRGB(tr, tg, tb).multiplyScalar(0.9 + (it.s % 0.2)),
          });
        }
      }
    }
    if (this.mesas.length) {
      const geo = VEG.makeMesa(rf, this.noise);
      this.instanced(geo, this.mats.rock, this.mesas.map((m) => ({ x: m.x, y: m.y, z: m.z, ry: m.ry, sx: m.r, sy: m.h, sz: m.r })), {
        chunk: 400, cast: this.q.shadows, color: (it, c) => c.setRGB(1.55, 0.88, 0.62),
      });
    }
  }

  // ------------------------------------------------------------ Requisiten
  /** Punkt neben der Strecke nur, wenn dort keine andere Kachel/Zone liegt */
  freeSpot(x, z, margin = 1.2) {
    const tr = this.track, f = {};
    tr.fieldAt(x, z, f);
    if (f.d < HW + WALL + 0.3) return false;
    if (tr.occAt(x, z)) {
      // eigene Kurvenkachel (äußere Ecke) ist erlaubt, fremde Kacheln nicht
      if (f.d < HW + WALL + margin) return false;
    }
    return this.zoneDist(x, z) > margin;
  }

  buildProps() {
    const tr = this.track, B = this.biome, M = this.mats;
    const rng = new RNG(this.seed * 17 + 5);
    const rf = () => rng.next();
    const n = tr.n;
    const h = TILE / 2;
    // Reifenstapel in der äußeren Ecke jeder Kurvenkachel (dort stand bei Kenney Deko)
    const tires = [];
    for (const t of tr.tiles) {
      if (t.type !== 'C' || this.manual) continue;
      const [dix, diz] = DIRS[t.din], [dox, doz] = DIRS[t.dout];
      const ox = t.cx + (dox - dix) * h, oz = t.cz + (doz - diz) * h;
      const a0 = Math.atan2(t.cz - dix * h - oz, t.cx - dix * h - ox);
      const a1 = Math.atan2(t.cz + doz * h - oz, t.cx + dox * h - ox);
      let da = a1 - a0; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
      const R = TILE + 0.55;
      for (const u of [0.22, 0.5, 0.78]) {
        const a = a0 + da * u;
        const x = ox + Math.cos(a) * R, z = oz + Math.sin(a) * R;
        tires.push({ x, y: tr.groundAt(x, z) - 0.05, z, ry: rng.range(0, 6.28), s: 0.9 });
        if (u === 0.5 && rng.chance(0.6)) { const x2 = ox + Math.cos(a) * (R + 0.95), z2 = oz + Math.sin(a) * (R + 0.95); tires.push({ x: x2, y: tr.groundAt(x2, z2) - 0.05, z: z2, ry: rng.range(0, 6.28), s: 0.9 }); }
      }
    }
    for (const [kind, x, z, rot, sc] of tr.props) {
      if (this.rivers.length && this.riverDist(x, z) < 1) continue;
      if (kind === 'tires') tires.push({ x, y: this.heightAt(x, z) - 0.05, z, ry: rot || 0, s: 0.9 * (sc || 1) });
      if (kind === 'tirewall') {
        const c = Math.cos(rot || 0), sn = Math.sin(rot || 0);
        for (const lx of [-1.8, -0.9, 0, 0.9, 1.8]) {
          const px = x + lx * c * (sc || 1), pz = z - lx * sn * (sc || 1);
          tires.push({ x: px, y: this.heightAt(px, pz) - 0.05, z: pz, ry: lx * 3.1, s: 0.9 * (sc || 1) });
        }
      }
    }
    if (tires.length) this.instanced(VEG.makeTireStack(), M.plain, tires, { chunk: 200, cast: this.q.shadows });

    // Hecken entlang einiger Geraden
    if (!B.canyon && !this.manual) {
      const hedges = [];
      const sections = 4 + rng.int(0, 4);
      for (let k = 0; k < sections; k++) {
        const start = rng.int(0, n - 1), len = rng.int(10, 30), side = rng.chance(0.5) ? 1 : -1;
        for (let s = 0; s < len; s += 1.2) {
          const i = (start + Math.round(s)) % n;
          if (Math.abs(tr.curvS[i]) > 1 / 30) continue;
          const off = HW + WALL + 1.3 + rng.range(0, 0.4);
          const x = tr.px[i] + tr.nx[i] * side * off, z = tr.pz[i] + tr.nz[i] * side * off;
          if (!this.freeSpot(x, z, 1.3)) continue;
          hedges.push({ x, y: this.heightAt(x, z) - 0.15, z, ry: rng.range(0, 6.28), s: rng.range(0.8, 1.15), sy: rng.range(0.9, 1.3) });
        }
      }
      if (hedges.length) {
        const geo = VEG.makeBush(rf, { cards: 14, R: [1.0, 0.8, 1.0], h: 0.7, cell: B.ice ? VEG.CELL.twigs : VEG.CELL.leaves });
        this.instanced(geo, this.mats.leaves, hedges, {
          chunk: 150, cast: this.q.shadows,
          color: (it, c) => c.set(rng.pick(B.hedge)).multiplyScalar(B.ice ? 1.0 : 1.75),
        });
      }
    }

    // Laternen an den Geraden (leuchten nachts)
    const lampPos = [], lamps = [];
    let side = 1;
    for (let k = 2; k < tr.tiles.length - 2; k++) {
      const t = tr.tiles[k];
      if (this.manual) break;
      if (t.type !== 'S' || (k % 2 && tr.tiles.length > 20)) continue;
      side = -side;
      const p = {};
      tr.project(t.cx, t.cz, -1, p);
      const off = HW + WALL + 0.75;
      const x = t.cx + p.nx * side * off, z = t.cz + p.nz * side * off;
      if (!this.freeSpot(x, z, 0.8)) continue;
      const y = BASE_Y - 0.1;
      lamps.push({ x, y, z, ry: Math.atan2(-p.nx * side, -p.nz * side) - Math.PI / 2, s: 1 });
      lampPos.push(x - p.nx * side * 1.55, y + 5.05, z - p.nz * side * 1.55);
    }
    if (lamps.length) {
      const pole = new THREE.CylinderGeometry(0.07, 0.11, 5.3, 7); pole.translate(0, 2.65, 0);
      const arm = new THREE.BoxGeometry(1.7, 0.08, 0.08); arm.translate(0.8, 5.2, 0);
      const head = new THREE.BoxGeometry(0.55, 0.12, 0.28); head.translate(1.55, 5.13, 0);
      const colr = (g, c) => { const nn = g.toNonIndexed(); const a = new Float32Array(nn.attributes.position.count * 3); const cc = new THREE.Color(c); for (let i = 0; i < a.length; i += 3) { a[i] = cc.r; a[i + 1] = cc.g; a[i + 2] = cc.b; } nn.setAttribute('color', new THREE.BufferAttribute(a, 3)); return nn; };
      const lampGeo = mergeGeometries([colr(pole, 0x5a5e63), colr(arm, 0x5a5e63), colr(head, this.lightsOn ? 0xfff2c0 : 0x9aa0a6)]);
      this.instanced(lampGeo, M.plain, lamps, { chunk: 300, cast: this.q.shadows });
      if (this.lightsOn) {
        this.glows = new Glows(this.scene, lampPos, 0xffd9a0, this.mistW || this.blizzard ? 7 : this.night ? 3.6 : 4.5);
        const pools = [];
        for (let i = 0; i < lampPos.length; i += 3) {
          const x = lampPos[i], z = lampPos[i + 2];
          const p = {}; tr.project(x, z, -1, p);
          pools.push([x, p.y + 0.06, z, p.nx, p.nz, p.tx, p.tz, this.rain ? 3.0 : 4.6, this.rain ? 8.5 : 4.6]);
        }
        const poolTex = radialTexture(128, this.rain ? 'rgba(255,214,150,0.5)' : 'rgba(255,214,150,0.32)', 'rgba(255,214,150,0)', 0.05);
        const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
        const pm = quadMesh(pools, poolMat, true);
        pm.renderOrder = 3;
        this.scene.add(pm);
      }
    }

    // Objekte aus dem Editor
    this.buildPlacedItems(rng);
    // Startampel unter Kenneys Zielbogen
    this.buildStartLights();
    // Tribüne mit Zuschauern
    this.buildGrandstand(rng);
    // Laub auf der Straße, Holzzäune, Zuschauer
    this.buildDetails(rng);
    // Kirschblüten unter rosa Bäumen (auf „Hoch“ wirbeln Autos sie auf)
    {
      const pet = petalItems(this, rng);
      if (pet.length && this.hq) this.petalCarpet = new LeafCarpet(this.scene, pet, { ground: (x, z) => this.groundY(x, z), wet: this.rain, tex: petalTexture(), size: 0.3 });
      else if (pet.length) buildPetalCarpetFlat(this, pet);
    }
    // Bahnstrecke mit Zug
    if (this.layout.rail) buildRailway(this, this.layout.rail);
    // vorhandene Bremsspuren in Kurven
    this.buildOldSkids(rng);
    // Pfützen bei Regen
    if (this.rain) this.buildPuddles(rng);
  }

  buildDetails(rng) {
    const tr = this.track, B = this.biome, M = this.mats, h = TILE / 2;
    // ---- Laub auf der Fahrbahn (Herbst) ----
    if (this.biomeKey === 'autumn') {
      const tex = canvasTexture(64, 64, (ctx, w, hh) => {
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.moveTo(w / 2, 2); ctx.quadraticCurveTo(w - 4, hh * 0.35, w / 2, hh - 6); ctx.quadraticCurveTo(4, hh * 0.35, w / 2, 2); ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(w / 2, 4); ctx.lineTo(w / 2, hh - 2); ctx.stroke();
      }, { clamp: true });
      const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, roughness: this.rain ? 0.35 : 0.85, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const geo = new THREE.PlaneGeometry(0.34, 0.4); geo.rotateX(-Math.PI / 2);
      const cols = [...(B.leaves || []), ...(B.red || []), ...(B.yellow || [])];
      if (this.hq) {
        // dicker Laubteppich mit Haufen, den die Autos aufwirbeln
        const it2 = [];
        const red = [...(B.red || []), ...(B.red || []), ...(B.leaves || []), ...(B.yellow || [])].map((c) => new THREE.Color(c));
        const pick = () => red[Math.floor(rng.next() * red.length)];
        const n1 = Math.round(tr.length * 8);
        for (let i = 0; i < n1; i++) {
          const p = tr.pointAt(rng.range(0, tr.length));
          const side = rng.chance(0.5) ? 1 : -1;
          const lat = side * (HW - 0.2 - Math.pow(rng.next(), 2.0) * HW * 1.8);
          const x = p.x + p.nx * lat + rng.range(-0.4, 0.4), z = p.z + p.nz * lat + rng.range(-0.4, 0.4);
          it2.push({ x, z, y: this.groundY(x, z) + 0.012 + rng.next() * 0.02, c: pick() });
        }
        const piles = Math.round(tr.length / 10);
        for (let k = 0; k < piles; k++) {
          const p = tr.pointAt(rng.range(40, tr.length - 10));
          const lat = rng.range(-HW + 1.2, HW - 1.2);
          const cx = p.x + p.nx * lat, cz = p.z + p.nz * lat;
          const rA = rng.range(1.2, 2.6), rB = rng.range(0.9, 1.8);
          const m = rng.int(90, 200);
          for (let q2 = 0; q2 < m; q2++) {
            const a2 = rng.range(0, 6.28), rr = Math.sqrt(rng.next());
            const lx = Math.cos(a2) * rr * rA, lz = Math.sin(a2) * rr * rB;
            const x = cx + p.tx * lx + p.nx * lz, z = cz + p.tz * lx + p.nz * lz;
            it2.push({ x, z, y: this.groundY(x, z) + 0.012 + (1 - rr) * 0.05 + rng.next() * 0.02, c: pick() });
          }
        }
        this.leafCarpet = new LeafCarpet(this.scene, it2, { ground: (x, z) => this.groundY(x, z), wet: this.rain });
        this.leafColors = cols.map((c) => new THREE.Color(c));
      }
      const items = [];
      const count = this.hq ? 0 : Math.round(tr.length * (this.q.grass > 0.4 ? 5 : 2.5));
      for (let i = 0; i < count; i++) {
        const p = tr.pointAt(rng.range(0, tr.length));
        // zum Rand hin dichter (dort weht es hin)
        const side = rng.chance(0.5) ? 1 : -1;
        const lat = side * (HW - 0.2 - Math.pow(rng.next(), 2.2) * HW * 1.7);
        items.push({ x: p.x + p.nx * lat + rng.range(-0.5, 0.5), y: p.y + 0.012, z: p.z + p.nz * lat + rng.range(-0.5, 0.5), ry: rng.range(0, 6.28), s: rng.range(0.7, 1.3), c: rng.pick(cols) });
      }
      if (items.length) this.instanced(geo, mat, items, { chunk: 80, cast: false, color: (it, c) => c.set(it.c).multiplyScalar(rng.range(0.8, 1.15)) });
      this.leafColors = cols.map((c) => new THREE.Color(c));
    }
    // ---- Holzzäune entlang einiger Geraden ----
    if (!B.canyon && !this.manual) {
      const posts = [], rails = [];
      const sections = 3 + rng.int(0, 4);
      for (let k = 0; k < sections; k++) {
        const start = rng.int(0, tr.n - 1), len = rng.int(14, 34), side = rng.chance(0.5) ? 1 : -1;
        let prev = null;
        for (let s = 0; s <= len; s += 2.2) {
          const i = (start + Math.round(s)) % tr.n;
          if (Math.abs(tr.curvS[i]) > 1 / 25) { prev = null; continue; }
          const off = HW + WALL + 2.1;
          const x = tr.px[i] + tr.nx[i] * side * off, z = tr.pz[i] + tr.nz[i] * side * off;
          if (!this.freeSpot(x, z, 1.4)) { prev = null; continue; }
          const y = this.heightAt(x, z);
          posts.push({ x, y: y - 0.05, z, ry: rng.range(-0.1, 0.1), s: 1 });
          if (prev) {
            const dx = x - prev.x, dz = z - prev.z, L = Math.hypot(dx, dz);
            for (const ry of [0.42, 0.78]) rails.push({ x: (x + prev.x) / 2, y: (y + prev.y) / 2 + ry, z: (z + prev.z) / 2, ry: Math.atan2(dx, dz), sx: 1, sy: 1, sz: L + 0.1, rz: (Math.random() - 0.5) * 0.04 });
          }
          prev = { x, y, z };
        }
      }
      const wood = this.biomeKey === 'beach' ? 0x9a7650 : 0x6e4c30;
      if (posts.length) {
        const pg = new THREE.BoxGeometry(0.13, 1.05, 0.13); pg.translate(0, 0.52, 0);
        this.instanced(paint(pg, wood), M.plain, posts, { chunk: 150, cast: this.q.shadows });
        const rg = new THREE.BoxGeometry(0.07, 0.11, 1); 
        this.instanced(paint(rg, new THREE.Color(wood).multiplyScalar(1.12)), M.plain, rails, { chunk: 150, cast: this.q.shadows });
      }
    }
    // ---- Zuschauer an den Kurven ----
    {
      const people = [];
      for (const [kind, x, z] of tr.props) {
        if (kind !== 'people') continue;
        if (this.rivers.length && this.riverDist(x, z) < 2) continue;
        for (let q = 0; q < 7; q++) {
          const px = x + rng.range(-1.6, 1.6), pz = z + rng.range(-1.6, 1.6);
          const pr = {}; tr.project(px, pz, -1, pr);
          people.push({ x: px, y: tr.groundAt(px, pz, this.heightAt(px, pz)) - 0.02, z: pz, ry: Math.atan2(pr.cx - px, pr.cz - pz) + rng.range(-0.5, 0.5), s: rng.range(0.9, 1.1) });
        }
      }
      const corners = this.manual ? [] : tr.tiles.filter((t) => t.type === 'C');
      for (const t of corners) {
        if (!rng.chance(0.38)) continue;
        const [dix, diz] = DIRS[t.din], [dox, doz] = DIRS[t.dout];
        const ox = t.cx + (dox - dix) * h, oz = t.cz + (doz - diz) * h;
        const a0 = Math.atan2(t.cz - diz * h - oz, t.cx - dix * h - ox);
        const a1 = Math.atan2(t.cz + doz * h - oz, t.cx + dox * h - ox);
        let da = a1 - a0; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
        const n = rng.int(5, 12);
        for (let q = 0; q < n; q++) {
          const a = a0 + da * rng.range(0.15, 0.85), R = TILE + rng.range(1.7, 3.4);
          const x = ox + Math.cos(a) * R, z = oz + Math.sin(a) * R;
          if (!this.freeSpot(x, z, 0.6)) continue;
          people.push({ x, y: tr.groundAt(x, z, this.heightAt(x, z)) - 0.02, z, ry: Math.atan2(ox - x, oz - z) + rng.range(-0.6, 0.6), s: rng.range(0.9, 1.1) });
        }
      }
      if (people.length) {
        const cols = [0xb5443a, 0x3b6ea5, 0xd9b44a, 0x4f8a5b, 0xe8e6e1, 0x6b5b95, 0xc7783a, 0x2f3b4c, 0x8c8c8c, 0x2a2a2a, 0x9e2f2f, 0xe86fa0];
        const skins = [0xf1c7a5, 0xd9a47e, 0xa8714f, 0x7a4b33, 0xf5d5bd];
        const body = new THREE.CapsuleGeometry(0.17, 0.42, 2, 7); body.translate(0, 0.38, 0);
        const head = new THREE.SphereGeometry(0.13, 8, 6); head.translate(0, 0.86, 0);
        const warm = this.cold;
        if (warm) { const hat = new THREE.ConeGeometry(0.13, 0.2, 7); hat.translate(0, 1.02, 0); this.instanced(paint(hat, 0xc8322a), M.plain, people, { chunk: 200, cast: false }); }
        this.instanced(paint(body, 0xffffff), M.plain, people, { chunk: 200, cast: this.q.shadows, color: (it, c) => c.set(rng.pick(cols)) });
        this.instanced(paint(head, 0xffffff), M.plain, people, { chunk: 200, cast: false, color: (it, c) => c.set(rng.pick(skins)) });
      }
    }
  }

  buildStartLights() {
    const tr = this.track, p = tr.pointAt(0);
    const grp = new THREE.Group();
    grp.position.set(p.x, BASE_Y, p.z);
    grp.rotation.y = Math.atan2(p.tx, p.tz);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.45, metalness: 0.5 });
    const y = 5.6 * CONFIG.TS;
    const rod = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), metal);
    rod.position.set(0, y + 0.75, 0);
    grp.add(rod);
    this.startLights = [];
    const housing = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.66, 0.3), metal);
    housing.position.set(0, y, -0.1);
    grp.add(housing);
    for (let k = 0; k < 3; k++) {
      const m = new THREE.MeshStandardMaterial({ color: 0x220606, emissive: 0x000000, roughness: 0.3 });
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.2, 14, 10), m);
      l.position.set((k - 1) * 0.62, y, -0.28);
      grp.add(l);
      this.startLights.push(m);
    }
    grp.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.scene.add(grp);
  }

  setStartLights(state) { // 0..3 rot, 4 = grün, -1 aus
    if (!this.startLights) return;
    this.startLights.forEach((m, k) => {
      if (state === 4) { m.color.set(0x0a3d12); m.emissive.set(0x22ff55); m.emissiveIntensity = 3; }
      else if (state > k) { m.color.set(0x3d0a0a); m.emissive.set(0xff2a1a); m.emissiveIntensity = 3; }
      else { m.color.set(0x220606); m.emissive.set(0x000000); }
    });
  }

  /** gebaute Objekte aus dem Editor: Pylonen, Banner, Hütten, Tribünen, Zelte, Laternen … */
  buildPlacedItems(rng) {
    const tr = this.track, M = this.mats;
    const by = {};
    for (const [kind, x, z, rot, sc] of tr.props) {
      if (this.rivers.length && this.riverDist(x, z) < 1) continue;
      (by[kind] ||= []).push({ x, y: this.heightAt(x, z) - 0.03, z, ry: rot || 0, s: sc || 1 });
    }
    for (const kind of Object.keys(by)) {
      if (!BUILT.has(kind)) continue;
      this.instanced(itemGeometry(kind), M.plain, by[kind], { chunk: 200, cast: this.q.shadows });
    }
    for (const it of by.waterfall || []) buildWaterfall(this, { ...it, key: `${it.x},${it.z}` }, rng);
    for (const it of by.mudpit || []) buildMudpit(this, it, rng);
    if (by.tent && KENNEY.geo.tents) {
      this.instanced(KENNEY.geo.tents, this.propMat || M.plain, by.tent.map((t) => ({ ...t, y: t.y + 0.02, s: t.s * TS })), { chunk: 100, cast: this.q.shadows });
    }
    // Laternen leuchten nachts
    if (by.lamp && this.lightsOn) {
      const pos = [];
      for (const t of by.lamp) pos.push(t.x + Math.cos(t.ry) * 1.45 * t.s, t.y + 5.0 * t.s, t.z - Math.sin(t.ry) * 1.45 * t.s);
      this.placedGlows = new Glows(this.scene, pos, 0xffd9a0, this.mistW || this.blizzard ? 7 : this.night ? 3.6 : 4.5);
    }
    // Zuschauer auf den Tribünen
    if (by.stand) {
      const people = [];
      const seats = standSeats();
      for (const t of by.stand) {
        const c = Math.cos(t.ry), sn = Math.sin(t.ry);
        for (const [lx, ly, lz] of seats) {
          if (!rng.chance(0.82)) continue;
          const sx = lx * t.s, sz = lz * t.s;
          people.push({ x: t.x + sx * c + sz * sn, y: t.y + ly * t.s, z: t.z - sx * sn + sz * c, ry: t.ry + rng.range(-0.4, 0.4), s: rng.range(0.9, 1.1) });
        }
      }
      if (people.length) {
        const cols = [0xb5443a, 0x3b6ea5, 0xd9b44a, 0x4f8a5b, 0xe8e6e1, 0x6b5b95, 0xc7783a, 0x2f3b4c, 0x9e2f2f, 0xe86fa0];
        const skins = [0xf1c7a5, 0xd9a47e, 0xa8714f, 0x7a4b33, 0xf5d5bd];
        const body = new THREE.CapsuleGeometry(0.17, 0.42, 2, 7); body.translate(0, 0.38, 0);
        const head = new THREE.SphereGeometry(0.13, 8, 6); head.translate(0, 0.86, 0);
        this.instanced(paint(body, 0xffffff), M.plain, people, { chunk: 200, cast: false, color: (it, cc) => cc.set(rng.pick(cols)) });
        this.instanced(paint(head, 0xffffff), M.plain, people, { chunk: 200, cast: false, color: (it, cc) => cc.set(rng.pick(skins)) });
      }
    }
  }

  buildGrandstand(rng) {
    const tr = this.track;
    for (const side of this.standSide ? [this.standSide] : []) {
      const p = tr.pointAt(0);
      const grp = new THREE.Group();
      const off = HW + WALL + 6.0;
      grp.position.set(p.x + p.nx * side * off, BASE_Y - 0.25, p.z + p.nz * side * off);
      grp.rotation.y = Math.atan2(p.tx, p.tz) + (side > 0 ? 0 : Math.PI);
      const conc = new THREE.MeshStandardMaterial({ color: 0x8e9398, roughness: 0.9, map: TEX.rock });
      const roofM = new THREE.MeshStandardMaterial({ color: 0xd23b2f, roughness: 0.5, metalness: 0.2 });
      const L = 26;
      for (let r = 0; r < 5; r++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.7 + r * 0.7, L), conc);
        step.position.set(-2.8 + r * 1.4, (0.7 + r * 0.7) / 2, 0);
        step.castShadow = true; step.receiveShadow = true;
        grp.add(step);
      }
      // Dach nur, wenn es der Kenney-Kamera nicht die Sicht nimmt
      if (side !== this.camSide) {
        const roof = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.25, L + 1), roofM);
        roof.position.set(0, 7.2, 0); roof.rotation.z = 0.12; roof.castShadow = true;
        grp.add(roof);
        for (const z of [-L / 2 + 0.5, 0, L / 2 - 0.5]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 7.4, 0.25), conc);
          post.position.set(3.6, 3.6, z); grp.add(post);
        }
      }
      // Zuschauer
      const crowd = [];
      const cols = [0xb5443a, 0x3b6ea5, 0xd9b44a, 0x4f8a5b, 0xe8e6e1, 0x6b5b95, 0xc7783a, 0x2f3b4c, 0x8c8c8c, 0x2a2a2a, 0x9e2f2f];
      for (let r = 0; r < 5; r++) for (let z = -L / 2 + 0.8; z < L / 2 - 0.5; z += 0.75) {
        if (rng.chance(0.18)) continue;
        crowd.push({ x: -2.8 + r * 1.4 + rng.range(-0.2, 0.2), y: 0.7 + r * 0.7, z: z + rng.range(-0.15, 0.15), c: rng.pick(cols) });
      }
      const body = new THREE.CapsuleGeometry(0.16, 0.36, 2, 6); body.translate(0, 0.38, 0);
      const head = new THREE.SphereGeometry(0.12, 8, 6); head.translate(0, 0.8, 0);
      const cm = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ roughness: 0.85 }), crowd.length);
      const hm = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ roughness: 0.7 }), crowd.length);
      const skins = [0xf1c7a5, 0xd9a47e, 0xa8714f, 0x7a4b33, 0xf5d5bd];
      const m4 = new THREE.Matrix4(), c = new THREE.Color();
      crowd.forEach((it, i) => {
        m4.makeTranslation(it.x, it.y, it.z);
        cm.setMatrixAt(i, m4); cm.setColorAt(i, c.set(it.c));
        hm.setMatrixAt(i, m4); hm.setColorAt(i, c.set(skins[i % skins.length]));
      });
      cm.castShadow = true;
      grp.add(cm, hm);
      this.scene.add(grp);
      this.crowd = cm;
      break;
    }
  }

  buildOldSkids(rng) {
    const tr = this.track;
    const sk = new SkidMarks(this.scene, 2600, 0.33);
    const n = tr.n;
    for (let i = 0; i < n; i += 1) {
      if (Math.abs(tr.curvS[i]) < 1 / 40) continue;
      if (!rng.chance(0.07)) continue;
      const len = rng.int(14, 36);
      const lat0 = tr.racing[i] + rng.range(-1.6, 1.6);
      const wob = rng.range(0.3, 1.2), ph = rng.range(0, 6);
      for (const w of [-0.46, 0.46]) {
        let prev = null;
        for (let s = 0; s <= len; s++) {
          const k = (i + s) % n;
          const lat = clamp(lat0 + w + Math.sin(s * 0.18 + ph) * wob, -HW + 0.4, HW - 0.4);
          const x = tr.px[k] + tr.nx[k] * lat, z = tr.pz[k] + tr.nz[k] * lat, y = tr.py[k] + 0.035;
          const al = 0.35 + 0.65 * Math.sin((s / len) * Math.PI);
          if (prev) {
            if (this.trackMask) this.trackMask.add(prev[0], prev[2], x, z, 0.5, 0.26 * al);
            else sk.add(prev[0], prev[1], prev[2], x, y, z, tr.nx[k], tr.nz[k], 0.24, al);
          }
          prev = [x, y, z];
        }
      }
    }
    if (this.trackMask) {
      // im Schnee: schon ein paar ausgefahrene Rillen entlang der Ideallinie
      for (let pass = 0; pass < 3; pass++) {
        const off = rng.range(-1.3, 1.3), ph = rng.range(0, 6);
        for (const w of [-0.6, 0.6]) {
          let prev = null;
          for (let i = 0; i <= n; i += 1) {
            const k = i % n;
            const lat = clamp(tr.racing[k] * 0.8 + off + w + Math.sin(i * 0.05 + ph) * 0.5, -HW + 0.5, HW - 0.5);
            const x = tr.px[k] + tr.nx[k] * lat, z = tr.pz[k] + tr.nz[k] * lat;
            if (prev) this.trackMask.add(prev[0], prev[1], x, z, 0.5, 0.24);
            prev = [x, z];
            if (this.trackMask.n >= this.trackMask.max - 2) this.trackMask.flush(0);
          }
        }
      }
    }
    sk.update();
    if (this.trackMask) this.trackMask.flush(0);
    this.oldSkids = sk;
  }

  buildPuddles(rng) {
    const tr = this.track;
    const quads = [];
    const puddles = [];
    const count = this.storm ? 72 : 54;
    for (let k = 0; k < count; k++) {
      const s = rng.range(70, tr.length - 20);
      const p = tr.pointAt(s);
      if (Math.abs(tr.pointAt(s - 3.5).y - tr.pointAt(s + 3.5).y) > 0.01) continue;
      const lat = rng.range(-HW + 1, HW - 1);
      const hw = rng.range(0.8, 2.2), hl = rng.range(1.2, 3.6);
      quads.push([p.x + p.nx * lat, p.y + 0.03, p.z + p.nz * lat, p.nx, p.nz, p.tx, p.tz, hw, hl]);
      puddles.push({ s, lat, halfW: hw * 0.75, half: hl * 0.75 });
    }
    // große Wasserflächen, die fast die ganze Fahrbahn bedecken (Himmel und Bäume spiegeln sich)
    const sheets = this.storm ? 16 : 11;
    for (let k = 0; k < sheets; k++) {
      const s = rng.range(60, tr.length - 25);
      const p = tr.pointAt(s);
      if (Math.abs(tr.pointAt(s - 8).y - tr.pointAt(s + 8).y) > 0.01) continue;
      if (puddles.some((q) => Math.abs(q.s - s) < 10 && q.halfW > 2)) continue;
      const lat = rng.range(-1.1, 1.1);
      const hw = rng.range(2.5, 3.4), hl = rng.range(4.5, 8.5);
      quads.push([p.x + p.nx * lat, p.y + 0.031, p.z + p.nz * lat, p.nx, p.nz, p.tx, p.tz, hw, hl]);
      puddles.push({ s, lat, halfW: hw * 0.7, half: hl * 0.75 });
    }
    tr.puddles = puddles;
    const tex = canvasTexture(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.65, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath();
      for (let a = 0; a <= 24; a++) { const t = (a / 24) * Math.PI * 2, r = w * (0.38 + 0.1 * Math.sin(t * 3) + 0.05 * Math.cos(t * 5)); ctx.lineTo(w / 2 + Math.cos(t) * r, h / 2 + Math.sin(t) * r); }
      ctx.fill();
    }, { clamp: true });
    this.puddleU = { uOff1: { value: new THREE.Vector2() }, uOff2: { value: new THREE.Vector2() } };
    const mat = new THREE.MeshStandardMaterial({
      color: this.night ? 0x5a6a80 : 0x9db0c6, roughness: 0.05, metalness: 0.92, alphaMap: tex, transparent: true, depthWrite: false,
      normalMap: TEX.waterN, normalScale: new THREE.Vector2(0.35, 0.35),
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, envMapIntensity: 1.7,
    });
    this.puddleU.uTime = this.uniforms.uTime;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.puddleU);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWPp;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPp = (modelMatrix * vec4(transformed, 1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform vec2 uOff1; uniform vec2 uOff2; uniform float uTime;
varying vec2 vWPp;
${RIPPLE_GLSL}
vec4 puddleNrm(sampler2D nm, vec2 uv) {
  vec3 a = texture2D(nm, uv * 2.5 + uOff1).xyz * 2.0 - 1.0;
  vec3 b = texture2D(nm, uv * 4.1 + uOff2).xyz * 2.0 - 1.0;
  return vec4(normalize(vec3(a.xy + b.xy, a.z * b.z)) * 0.5 + 0.5, 1.0);
}`)
        .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv )', 'puddleNrm( normalMap, vNormalMapUv )') + `
{ vec2 rp = rainRipple(vWPp, uTime) * 1.1 + rainRipple(vWPp * 1.7 + 3.1, uTime * 1.3) * 0.6;
  normal = normalize(normal + (viewMatrix * vec4(rp.x, 0.0, rp.y, 0.0)).xyz); }`);
    };
    mat.customProgramCacheKey = () => 'puddleR';
    if (this.mirror) addReflection(mat, this.mirror, { strength: 0.92, distort: 0.05, key: 'pud' });
    const m = quadMesh(quads, mat, true);
    m.renderOrder = 2;
    this.scene.add(m);
  }

  // ------------------------------------------------------------ Effekte
  buildEffects() {
    const hi = this.qname === 'high', lo = this.qname === 'low';
    this.smoke = new Particles(this.scene, hi ? 1100 : lo ? 340 : 600, { drag: 1.5, emissive: this.night ? 0x1c1f26 : 0x5c5c5c });
    this.sparks = new Particles(this.scene, 200, { geometry: new THREE.BoxGeometry(0.05, 0.05, 0.3), basic: true, additive: true, gravity: 16, drag: 0.5, toneMapped: false });
    this.flames = new Particles(this.scene, 160, { geometry: new THREE.OctahedronGeometry(0.2, 0), basic: true, additive: true, drag: 3.2, toneMapped: false });
    this.confetti = new Particles(this.scene, 300, { geometry: new THREE.PlaneGeometry(0.18, 0.1), basic: true, gravity: 2.4, drag: 0.9 });
    this.confetti.mesh.material.side = THREE.DoubleSide;
    this.skids = new SkidMarks(this.scene, hi ? 16000 : lo ? 5000 : 9000, 0.5);   // Bremsspuren bleiben lange liegen
    if (this.rain) this.drops = new Particles(this.scene, hi ? 500 : 250, { geometry: new THREE.OctahedronGeometry(0.045, 0), basic: true, gravity: 15, drag: 0.5 });
    if (this.snowRoad > 0 && !this.trackMask) this.tracks = new SkidMarks(this.scene, hi ? 6000 : 3000, 0.2);
    // Kenney-Rauchwolken (Reifenqualm beim Driften)
    this.puffs = new Puffs(this.scene, hi ? 1600 : lo ? 420 : 900, KENNEY.smokeTex);
    const tod = this.settings.time;
    const pk = this.night ? 0.2 : tod === 'sunset' ? 0.58 : 0.9;
    const wk = this.rain ? (this.storm ? 0.62 : 0.7) : this.mistW ? 0.82 : 1;
    this.puffColor = this.cold ? [0.95 * pk, 0.97 * pk, pk] : [0.86 * pk * wk, 0.86 * pk * wk, 0.9 * pk * wk];
    // Belagseffekte: Schlammbrocken, Wassertropfen, Farben der Wolken je Belag
    const tr = this.track;
    if (tr.hasSoft || tr.hasWater) {
      this.clumps = this.hq && tr.surf.includes(SURF.MUD)
        ? new Debris(this.scene, 1500, { ground: (x, z) => this.groundY(x, z, true), wet: this.rain, keep: 32 })
        : new Particles(this.scene, hi ? 420 : 240, { geometry: new THREE.BoxGeometry(0.13, 0.09, 0.11), gravity: 15, drag: 0.4 });
      this.droplets = new Particles(this.scene, hi ? 520 : 280, { geometry: new THREE.OctahedronGeometry(0.06, 0), basic: true, gravity: 14, drag: 0.35 });
    }
    const mudC = this.rain ? [0.27, 0.2, 0.14] : [0.36, 0.27, 0.19];
    const sandC = this.biome.canyon ? [0.9, 0.66, 0.48] : this.cold ? [0.94, 0.96, 1.0] : [0.92, 0.84, 0.68];
    this.surfPuff = [null, mudC.map((v) => v * pk / 0.9), sandC.map((v) => v * pk / 0.9), [0.94 * pk / 0.9, 0.97 * pk / 0.9, pk / 0.9]];
    this.mudColor = mudC;
    this.puffRate = lo ? 0.45 : hi ? 1 : 0.7;
    this.fx = new WeatherFX(this);
    this.shadowFocus = new THREE.Vector3();
  }

  // ------------------------------------------------------------ pro Frame
  update(dt, focus, focusS = null, camera = null, pixelRatio = 1) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    if (focus) this.uniforms.uFocus.value.set(focus.x, (focus.y ?? 0) + 0.6, focus.z);
    if (this.waterU && !this.waterIce) {
      this.waterU.uOff1.value.set(this.time * 0.011, this.time * 0.007);
      this.waterU.uOff2.value.set(-this.time * 0.008, this.time * 0.012);
    }
    if (this.puddleU) {
      this.puddleU.uOff1.value.set(this.time * 0.05, this.time * 0.03);
      this.puddleU.uOff2.value.set(-this.time * 0.04, this.time * 0.06);
    }
    if (this.boostTex) this.boostTex.offset.y = -((this.time * 1.4) % 1);
    for (const fn of this.sceneryUpdaters) fn(dt, this.time);
    if (focus) this.updateShadow(focus);
    if (this.cloudCaster && focus) this.cloudCaster.position.set(focus.x, BASE_Y + 26, focus.z);
    this.smoke.update(dt);
    this.sparks.update(dt);
    this.flames.update(dt);
    this.confetti.update(dt);
    if (this.clumps) this.clumps.update(dt);
    if (this.droplets) this.droplets.update(dt);
    this.puffs.update(dt);
    if (this.drops) this.drops.update(dt);
    this.skids.update();
    if (this.tracks) this.tracks.update();
    if (this.trackMask) this.trackMask.flush(dt, this.snow ? (this.blizzard ? 0.05 : 0.018) : 0);
    if (this.fx && focus) this.fx.update(dt, focus, focusS, camera, pixelRatio);
  }

  /** Effekte von „Hoch“, die die Autos brauchen (Laub aufwirbeln) */
  updateHQ(dt, cars) {
    for (const lc of [this.leafCarpet, this.petalCarpet]) {
      if (!lc) continue;
      if (dt > 0) lc.kick(cars);
      lc.update(dt, this.time);
    }
  }

  /** Bodenhöhe für Brocken und Blätter: Fahrbahn innerhalb der Banden, sonst Gelände */
  groundY(x, z, soft = false) {
    const tr = this.track;
    const f = this._gf || (this._gf = {});
    tr.fieldAt(x, z, f);
    if (f.d > HW + WALL * 0.5) return this.heightAt(x, z);
    let y = tr.groundAt(x, z, this.heightAt(x, z));
    if (soft && this.mudLayerMesh && tr.surfAt(x, z) === SURF.MUD) y += 0.09;
    return y;
  }

  updateShadow(focus) {
    const sun = this.sun;
    const dir = this.sunDir;
    if (!sun.castShadow) {
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(dir, 150);
      return;
    }
    // in Lichtraum einrasten -> kein Flimmern
    const texel = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x;
    if (!this._lm) {
      this._lm = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir.clone().negate(), new THREE.Vector3(0, 1, 0));
      this._lmi = this._lm.clone().invert();
    }
    _v.copy(focus).applyMatrix4(this._lmi);
    _v.x = Math.round(_v.x / texel) * texel;
    _v.y = Math.round(_v.y / texel) * texel;
    _v.applyMatrix4(this._lm);
    sun.target.position.copy(_v);
    sun.position.copy(_v).addScaledVector(dir, 150);
    sun.target.updateMatrixWorld();
  }

  dispose() {
    if (this.trackMask) this.trackMask.dispose();
    if (this.mirror) this.mirror.dispose();
    disposeObject(this.scene);
    if (this.envRT) this.envRT.dispose();
    this.scene.environment = null;
  }
}

function gauss(rng) {
  let u = 0, v = 0;
  while (u === 0) u = rng.next();
  while (v === 0) v = rng.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

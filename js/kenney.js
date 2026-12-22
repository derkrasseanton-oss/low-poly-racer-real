// ------------------------------------------------------------
//  Assets aus Kenneys "Starter Kit Racing" (CC0, https://kenney.nl)
//  Streckenkacheln, Fahrzeuge, Rauch-Sprite und Sounds
// ------------------------------------------------------------
import * as THREE from 'three';
import { GLTFLoader } from '../lib/addons/loaders/GLTFLoader.js';
import { CAR_TYPES, CONFIG } from './config.js';

const BASE = 'kenney/';
const MODELS = [
  'track-straight', 'track-corner', 'track-finish', 'track-bump', 'decoration-tents',
  'vehicle-truck-yellow', 'vehicle-truck-red', 'vehicle-truck-green', 'vehicle-truck-purple', 'vehicle-motorcycle',
];
const SOUNDS = { engine: 'engine.mp3', engineMoto: 'engine-motorcycle.mp3', skid: 'skid.mp3', impact: 'impact.mp3' };

export const KENNEY = { ready: false, geo: {}, vehicles: {}, audio: {}, mats: {} };

let DATA = null;
function embedded() {
  if (!DATA) DATA = import('../kenney/kenney-data.js').catch(() => null);
  return DATA;
}
function b64ToBuf(b64) {
  const str = atob(b64);
  const u = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) u[i] = str.charCodeAt(i);
  return u.buffer;
}
async function modelBuffer(name) {
  try {
    const r = await fetch(`${BASE}models/${name}.glb`);
    if (r.ok) {
      const ab = await r.arrayBuffer();
      if (ab.byteLength > 20 && new DataView(ab).getUint32(0, true) === 0x46546C67) return ab;
    }
  } catch { /* gesperrt oder nicht vorhanden -> eingebettete Daten */ }
  const D = await embedded();
  if (D && D.MODELS && D.MODELS[name]) return b64ToBuf(D.MODELS[name]);
  throw new Error('Model missing: ' + name);
}

function loadTexture(url, srgb) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url, (t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.userData.shared = true;
      resolve(t);
    }, undefined, () => reject(new Error('File missing: ' + url)));
  });
}

/** Alle Meshes eines Modells zu einer Geometrie (Modell-Einheiten) zusammenfassen */
function bakeGeometry(scene) {
  scene.updateMatrixWorld(true);
  const parts = [];
  scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    parts.push(g.index ? g.toNonIndexed() : g);
  });
  let total = 0;
  for (const g of parts) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of parts) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array.subarray(0, n * 3), o * 3);
    nor.set(g.attributes.normal.array.subarray(0, n * 3), o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array.subarray(0, n * 2), o * 2);
    o += n;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

/** Dreiecke entfernen, deren Mittelpunkt die Bedingung nicht erfüllt (nicht indizierte Geometrie) */
function filterTriangles(geo, keep) {
  const P = geo.attributes.position.array, N = geo.attributes.normal.array, U = geo.attributes.uv.array;
  const tri = P.length / 9;
  const pos = [], nor = [], uv = [];
  for (let t = 0; t < tri; t++) {
    const b = t * 9;
    const cx = (P[b] + P[b + 3] + P[b + 6]) / 3, cy = (P[b + 1] + P[b + 4] + P[b + 7]) / 3, cz = (P[b + 2] + P[b + 5] + P[b + 8]) / 3;
    if (!keep(cx, cy, cz)) continue;
    for (let k = 0; k < 9; k++) { pos.push(P[b + k]); nor.push(N[b + k]); }
    for (let k = 0; k < 6; k++) uv.push(U[t * 6 + k]);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.dispose();
  return out;
}

/** aEdge: 0 = Fahrbahnmitte, 1 = Bande (für Schnee am Rand) */
function addEdgeAttribute(geo, corner) {
  const P = geo.attributes.position.array;
  const n = P.length / 3;
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = P[i * 3], z = P[i * 3 + 2];
    e[i] = corner ? Math.abs(Math.hypot(x + 5, z - 5) - 5) / 4.5 : Math.abs(x) / 4.5;
  }
  geo.setAttribute('aEdge', new THREE.BufferAttribute(e, 1));
}

export async function loadKenney(onProgress) {
  const loader = new GLTFLoader();
  const total = MODELS.length + 2;
  let done = 0;
  const tick = () => { done++; if (onProgress) onProgress(done / total); };
  const scenes = {};
  const colormapP = loadTexture(BASE + 'models/Textures/colormap.png', true).then((t) => { tick(); return t; });
  const smokeP = loadTexture(BASE + 'sprites/smoke.png', true).then((t) => { tick(); return t; });
  // .glb = Kenneys Originaldateien. Wo Dateien nicht direkt geladen werden dürfen (z. B. eingebettete Vorschau),
  // kommen die Modelle aus kenney/kenney-data.js (dieselben Daten als Base64 in einem Skript).
  await Promise.all(MODELS.map(async (name) => {
    const buf = await modelBuffer(name);
    await new Promise((resolve, reject) => loader.parse(buf, `${BASE}models/`, (g) => { scenes[name] = g.scene; tick(); resolve(); },
      () => reject(new Error('Model missing: ' + name))));
  }));
  const colormap = await colormapP;
  colormap.flipY = false;
  colormap.anisotropy = 4;
  KENNEY.smokeTex = await smokeP;
  KENNEY.smokeTex.wrapS = KENNEY.smokeTex.wrapT = THREE.ClampToEdgeWrapping;

  // ein gemeinsames Material für alle Kacheln (statt zehn Kopien der Textur)
  let src = null;
  scenes['track-straight'].traverse((o) => { if (o.isMesh && !src) src = o.material; });
  const base = new THREE.MeshStandardMaterial({
    map: colormap, roughness: src && src.roughness != null ? Math.max(0.55, src.roughness) : 0.8, metalness: 0,
  });
  base.userData.shared = true;
  KENNEY.colormap = colormap;
  KENNEY.mats.base = base;
  // GLB-eigene Texturen verwerfen (werden nie hochgeladen)
  for (const name of MODELS) {
    scenes[name].traverse((o) => {
      if (o.isMesh && o.material) {
        if (o.material.map && o.material.map !== colormap) o.material.map.dispose();
        o.material.dispose();
        o.material = base;
      }
    });
  }

  // ---- Kacheln (Geometrie in Modell-Einheiten, Kachel = 10 x 10) ----
  const straight = bakeGeometry(scenes['track-straight']);
  addEdgeAttribute(straight, false);
  const finish = bakeGeometry(scenes['track-finish']);
  addEdgeAttribute(finish, false);
  // Kurve: Deko außerhalb der äußeren Bande entfernen -> dort wächst die realistische Natur
  let corner = bakeGeometry(scenes['track-corner']);
  corner = filterTriangles(corner, (x, y, z) => Math.hypot(x + 5, z - 5) < 10.03);
  addEdgeAttribute(corner, true);
  const bump = bakeGeometry(scenes['track-bump']);
  const tents = bakeGeometry(scenes['decoration-tents']);
  for (const g of [straight, finish, corner, bump, tents]) {
    g.computeBoundingSphere();
    g.userData.shared = true;
  }
  KENNEY.geo = { straight, finish, corner, bump, tents };

  // ---- Fahrzeuge ----
  for (const name of MODELS) if (name.startsWith('vehicle-')) KENNEY.vehicles[name] = scenes[name];

  KENNEY.ready = true;
  return KENNEY;
}

/** Sounds als ArrayBuffer laden (Dekodieren passiert erst nach dem ersten Antippen) */
export function fetchKenneySounds() {
  if (KENNEY.soundsP) return KENNEY.soundsP;
  KENNEY.soundsP = Promise.all(Object.entries(SOUNDS).map(([k, file]) =>
    fetch(BASE + 'audio/' + file).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null).then(async (b) => {
      if (!b) {
        const D = await embedded();
        if (D && D.AUDIO && D.AUDIO[k]) b = b64ToBuf(D.AUDIO[k]);
      }
      KENNEY.audio[k] = b;
    })));
  return KENNEY.soundsP;
}

// ------------------------------------------------------------ Fahrzeug-Material mit Umfärbung
const LUMA = new THREE.Vector3(0.2126, 0.7152, 0.0722);
const refCache = new Map();

/** mittlere Helligkeit eines Farbfelds der colormap (linear) */
function cellLuma(col, row) {
  const k = `${col},${row}`;
  if (refCache.has(k)) return refCache.get(k);
  let v = 0.25;
  try {
    const img = KENNEY.colormap.image;
    const cv = document.createElement('canvas');
    cv.width = 32; cv.height = 128;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, col * 32 * img.width / 512, row * 128 * img.height / 512, 32 * img.width / 512, 128 * img.height / 512, 0, 0, 32, 128);
    const d = cx.getImageData(0, 0, 32, 128).data;
    let s = 0, n = 0;
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    for (let i = 0; i < d.length; i += 16) { s += lin(d[i]) * LUMA.x + lin(d[i + 1]) * LUMA.y + lin(d[i + 2]) * LUMA.z; n++; }
    if (n && s > 0) v = s / n;
  } catch { /* Canvas nicht lesbar -> Schätzwert */ }
  refCache.set(k, v);
  return v;
}

// ------------------------------------------------------------ Lackierung & Schaden
export const PATTERNS = ['Solid', 'Racing stripes', 'Side stripe', 'Two-tone', 'Checkers', 'Flames'];
export const FINISHES = [
  { label: 'Gloss', r: 0.3, m: 0.08 }, { label: 'Metallic', r: 0.2, m: 0.6 }, { label: 'Matte', r: 0.8, m: 0.0 }, { label: 'Chrome', r: 0.06, m: 1.0 },
];
export const DEFAULT_LIVERY = { color2: '#ffffff', pattern: 1, finish: 0, number: 7 };
const HEX = /^#[0-9a-f]{6}$/i;
export function cleanLivery(l) {
  const d = DEFAULT_LIVERY;
  if (!l || typeof l !== 'object') return { ...d };
  return {
    color2: HEX.test(l.color2) ? l.color2 : d.color2,
    pattern: Math.max(0, Math.min(PATTERNS.length - 1, l.pattern | 0)),
    finish: Math.max(0, Math.min(FINISHES.length - 1, l.finish | 0)),
    number: Math.max(0, Math.min(99, l.number | 0)),
  };
}

const numTex = new Map();
function numberTexture(n) {
  if (numTex.has(n)) return numTex.get(n);
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#000';
  ctx.font = `900 ${n > 9 ? 66 : 80}px "Russo One", "Arial Black", sans-serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(n), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;  // wird in einer Verzweigung gelesen: keine Mipmaps
  t.anisotropy = 4;
  numTex.set(n, t);
  return t;
}

/** gemeinsame Werte für Karosserie- und Rad-Material eines Fahrzeugs */
function carUniforms(typeKey, color, livery) {
  const T = CAR_TYPES[typeKey] || CAR_TYPES.pickup;
  const L = cleanLivery(livery);
  const [c, r] = T.body;
  const dentP = [], dentD = [];
  for (let i = 0; i < 8; i++) { dentP.push(new THREE.Vector4()); dentD.push(new THREE.Vector4(0, 0, 0, 1)); }
  return {
    uRect: { value: new THREE.Vector4(c / 16, r / 4, (c + 1) / 16, (r + 1) / 4) },
    uCol: { value: new THREE.Color(color || T.color) },
    uRef: { value: cellLuma(c, r) },
    uDirt: { value: 0 }, uGround: { value: 0 }, uDirtCol: { value: new THREE.Color(0.36, 0.27, 0.19) },
    uCol2: { value: new THREE.Color(L.color2) }, uPat: { value: L.pattern },
    uNum: { value: L.number ? numberTexture(L.number) : null }, uNumOn: { value: L.number ? 1 : 0 },
    uBMin: { value: new THREE.Vector3(-1, 0, -1) }, uBMax: { value: new THREE.Vector3(1, 1, 1) },
    uCarInv: { value: new THREE.Matrix4() }, uCarW: { value: new THREE.Matrix4() },
    uDentP: { value: dentP }, uDentD: { value: dentD }, uDentN: { value: 0 },
  };
}

/**
 * Material eines Fahrzeugs. body=true: Muster, Startnummer und (dents) eindrückbare Karosserie.
 */
export function makeCarMaterial(typeKey, color, opts = {}) {
  const U = opts.U || carUniforms(typeKey, color, opts.livery);
  const body = opts.body !== false, dents = !!opts.dents && body;
  const fin = FINISHES[cleanLivery(opts.livery).finish] || FINISHES[0];
  const m = new THREE.MeshStandardMaterial({ map: KENNEY.colormap, roughness: body ? fin.r : 0.3, metalness: body ? fin.m : 0.08, envMapIntensity: body && fin.m > 0.5 ? 1.6 : 1.25, flatShading: dents });
  m.userData.recolor = U;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying float vCarH; varying vec3 vCarL; varying vec3 vCarN; varying float vDmg;
uniform mat4 uCarInv; uniform mat4 uCarW; uniform vec4 uDentP[8]; uniform vec4 uDentD[8]; uniform float uDentN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vCarL = position; vCarN = normal; vDmg = 0.0;
${dents ? `if (uDentN > 0.5) {
  vec3 cp = (uCarInv * (modelMatrix * vec4(transformed, 1.0))).xyz;
  vec3 disp = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (float(i) >= uDentN) break;
    vec4 P = uDentP[i], D = uDentD[i];
    float k = P.w * pow(max(0.0, 1.0 - distance(cp, P.xyz) / D.w), 1.5);
    // weiches Knautschen (stetig, damit die Fläche nicht aufreißt)
    float jit = sin(cp.x * 9.0 + cp.y * 6.0 + float(i)) * sin(cp.z * 8.0 - cp.y * 5.0) * 0.5;
    float jit2 = sin(cp.z * 13.0 + cp.x * 4.0) * 0.5;
    disp += D.xyz * k * (1.0 + jit * 0.6) + vec3(jit2, -0.25 - 0.25 * jit, jit) * k * 0.22;
    vDmg += k;
  }
  transformed += inverse(mat3(modelMatrix)) * (mat3(uCarW) * disp);
}` : ''}
{ vec4 cw = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  cw = instanceMatrix * cw;
  #endif
  vCarH = (modelMatrix * cw).y; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec4 uRect; uniform vec3 uCol; uniform float uRef; uniform float uDirt, uGround; uniform vec3 uDirtCol;
uniform vec3 uCol2; uniform float uPat; uniform sampler2D uNum; uniform float uNumOn; uniform vec3 uBMin; uniform vec3 uBMax;
varying float vCarH; varying vec3 vCarL; varying vec3 vCarN; varying float vDmg;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (vDmg > 0.01) {
  // Kratzer, blankes Blech und dunkle Knicke an den Dellen
  float a = clamp(vDmg * 4.0, 0.0, 1.0);
  float sc = fract(sin(dot(floor(vCarL * vec3(60.0, 18.0, 60.0)), vec3(1.7, 9.2, 3.1))) * 4375.85);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.63, 0.66) * (0.7 + 0.3 * sc), a * 0.6 * step(0.55, sc));
  diffuseColor.rgb *= 1.0 - a * 0.28;
}
if (uDirt > 0.01) {
  float dn = fract(sin(dot(floor(vCarL * 9.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float dm = uDirt * (smoothstep(0.9, 0.15, vCarH - uGround) * 0.85 + 0.2) * smoothstep(0.3, 0.8, dn + uDirt * 0.45);
  diffuseColor.rgb = mix(diffuseColor.rgb, uDirtCol * (0.8 + 0.4 * dn), clamp(dm, 0.0, 0.9));
}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
if (vMapUv.x > uRect.x && vMapUv.x < uRect.z && vMapUv.y > uRect.y && vMapUv.y < uRect.w) {
  float l = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  vec3 bc = uCol;
  ${body ? `vec3 nb = clamp((vCarL - uBMin) / max(uBMax - uBMin, vec3(0.001)), 0.0, 1.0);
  vec3 nn = normalize(vCarN);
  float side = step(0.55, abs(nn.x));
  if (uPat > 0.5 && uPat < 1.5) { float sx = abs(nb.x - 0.5); if (side < 0.5 && sx > 0.05 && sx < 0.15) bc = uCol2; }
  else if (uPat > 1.5 && uPat < 2.5) { if (side > 0.5 && nb.y > 0.34 && nb.y < 0.5) bc = uCol2; }
  else if (uPat > 2.5 && uPat < 3.5) { if (nb.y < 0.44) bc = uCol2; }
  else if (uPat > 3.5 && uPat < 4.5) { if (mod(floor(nb.z * 9.0) + floor(nb.y * 5.0) + floor(nb.x * 5.0), 2.0) > 0.5) bc = uCol2; }
  else if (uPat > 4.5) {
    float tongue = 0.5 + 0.5 * sin(nb.z * 40.0 + nb.x * 5.0);
    float lim = mix(0.08, 0.8, pow(nb.z, 1.5)) * (0.6 + 0.4 * tongue);
    float fh = side > 0.5 ? nb.y : (nn.y > 0.4 ? abs(nb.x - 0.5) * 1.7 : (nn.z > 0.4 ? nb.y * 0.8 : 1.0));
    if (fh < lim) bc = mix(vec3(1.0, 0.86, 0.2), mix(vec3(1.0, 0.4, 0.05), uCol2, 0.45), smoothstep(0.0, lim, fh));
  }
  if (uNumOn > 0.5 && side > 0.5) {
    vec2 cc = vec2(mix(uBMin.z, uBMax.z, 0.5), mix(uBMin.y, uBMax.y, 0.29));
    float R = (uBMax.y - uBMin.y) * 0.15;
    vec2 q = (vec2(vCarL.z, vCarL.y) - cc) / R;
    if (nn.x > 0.0) q.x = -q.x;
    if (dot(q, q) < 1.0) bc = mix(vec3(0.04), vec3(0.97), textureLod(uNum, q * 0.5 + 0.5, 0.0).r);
  }` : ''}
  diffuseColor.rgb = bc * clamp(l / uRef, 0.45, 1.55);
}
#endif`);
  };
  m.customProgramCacheKey = () => `kcar${body ? 'B' : 'W'}${dents ? 'D' : ''}`;
  return m;
}

/**
 * Baut ein Fahrzeugmodell. Vorne = +Z (wie im Kit).
 * Rückgabe: { root, body, wheels:[{node, front}], fork, mat, bike }
 */
export function buildVehicle(typeKey, color, livery = null, damage = false) {
  const T = CAR_TYPES[typeKey] || CAR_TYPES.pickup;
  const tpl = KENNEY.vehicles[T.model];
  const model = tpl.clone(true);
  const U = carUniforms(typeKey, color, livery);
  const mat = makeCarMaterial(typeKey, color, { U, livery, dents: damage });
  const wmat = makeCarMaterial(typeKey, color, { U, livery, body: false });
  const out = { root: new THREE.Group(), body: null, wheels: [], fork: null, mat, wmat, bike: !!T.bike, model, U };
  model.traverse((o) => {
    const n = o.name || '';
    if (n === 'body') out.body = o;
    else if (n.startsWith('wheel-')) {
      o.rotation.order = 'YXZ';
      out.wheels.push({ node: o, front: n.includes('front'), baseY: o.position.y });
    } else if (n === 'fork') { out.fork = o; o.rotation.order = 'YXZ'; }
  });
  model.traverse((o) => {
    if (!o.isMesh) return;
    let inWheel = false;
    for (let p = o; p; p = p.parent) if ((p.name || '').startsWith('wheel-')) { inWheel = true; break; }
    if (damage && !inWheel) o.geometry = denseGeometry(o.geometry);
    inWheel = false;
    for (let p = o; p; p = p.parent) if ((p.name || '').startsWith('wheel-')) { inWheel = true; break; }
    o.material = inWheel ? wmat : mat;
    o.castShadow = true; o.receiveShadow = true;
  });
  // Ausmaße der Karosserie (für Muster und Startnummer)
  const bm = out.body && (out.body.isMesh ? out.body : out.body.children.find((c) => c.isMesh));
  if (bm && bm.geometry) {
    bm.geometry.computeBoundingBox();
    U.uBMin.value.copy(bm.geometry.boundingBox.min); U.uBMax.value.copy(bm.geometry.boundingBox.max);
  }
  if (out.body) out.body.userData.baseY = out.body.position.y;
  model.scale.setScalar(CONFIG.CS);
  out.lean = new THREE.Group();     // Neigung (Motorrad) um die Bodenlinie
  out.lean.add(model);
  out.root.add(out.lean);
  return out;
}

// ------------------------------------------------------------ Vorschaubilder für die Garage
const thumbKits = new Map();
const dense = new Map();
/** Karosserie fein unterteilen, damit Dellen die Fläche wirklich eindrücken können (Low-Poly hat zu wenige Punkte) */
export function denseGeometry(geo, maxLen = 0.13) {
  if (dense.has(geo.uuid)) return dense.get(geo.uuid);
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  const names = Object.keys(g.attributes);
  let tris = [];
  const n = g.attributes.position.count / 3;
  for (let t = 0; t < n; t++) {
    const v = [];
    for (let k = 0; k < 3; k++) {
      const o = {};
      for (const nm of names) { const a = g.attributes[nm]; o[nm] = Array.from({ length: a.itemSize }, (_, c) => a.array[(t * 3 + k) * a.itemSize + c]); }
      v.push(o);
    }
    tris.push(v);
  }
  const mid = (a, b) => { const o = {}; for (const nm of names) o[nm] = a[nm].map((x, i) => (x + b[nm][i]) / 2); return o; };
  const len = (a, b) => Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1], a.position[2] - b.position[2]);
  for (let pass = 0; pass < 9; pass++) {
    const out = []; let split = false;
    for (const [a, b, c] of tris) {
      const l0 = len(a, b), l1 = len(b, c), l2 = len(c, a), m = Math.max(l0, l1, l2);
      if (m <= maxLen || out.length > 60000) { out.push([a, b, c]); continue; }
      split = true;
      if (m === l0) { const d = mid(a, b); out.push([a, d, c], [d, b, c]); }
      else if (m === l1) { const d = mid(b, c); out.push([a, b, d], [a, d, c]); }
      else { const d = mid(c, a); out.push([a, b, d], [d, b, c]); }
    }
    tris = out;
    if (!split) break;
  }
  const res = new THREE.BufferGeometry();
  for (const nm of names) {
    const sz = g.attributes[nm].itemSize, arr = new Float32Array(tris.length * 3 * sz);
    let i = 0;
    for (const t of tris) for (const v of t) for (const x of v[nm]) arr[i++] = x;
    res.setAttribute(nm, new THREE.BufferAttribute(arr, sz));
  }
  res.computeBoundingBox(); res.computeBoundingSphere();
  dense.set(geo.uuid, res);
  return res;
}

let studio = null;
/** helle Studio-Umgebung, damit Metallic und Chrom in der Garage etwas spiegeln */
function studioEnv(renderer) {
  if (studio) return studio;
  const sc = new THREE.Scene();
  const g = new THREE.SphereGeometry(10, 32, 16);
  const col = [];
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i) / 10, a = Math.atan2(p.getZ(i), p.getX(i));
    let v = y > 0 ? 0.55 + 0.45 * y : 0.12 + 0.2 * (1 + y);
    if (y > 0.15 && y < 0.55 && Math.cos(a * 2) > 0.7) v = 2.4;        // Softboxen
    if (y > -0.05 && y < 0.06) v = 1.1;                                // Horizont
    col.push(v, v * 0.98, v * 0.95);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  sc.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const pm = new THREE.PMREMGenerator(renderer);
  studio = pm.fromScene(sc, 0.02).texture;
  pm.dispose(); g.dispose();
  return studio;
}

export function renderCarThumb(renderer, typeKey, color, w = 168, h = 104, yaw = -0.65, livery = null) {
  if (!KENNEY.ready) return null;
  let thumbKit = thumbKits.get(`${w}x${h}`);
  if (!thumbKit) {
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a90a0, 2.1));
    const d = new THREE.DirectionalLight(0xffffff, 2.4);
    d.position.set(3, 6, 4);
    scene.add(d);
    scene.environment = studioEnv(renderer);
    scene.environmentIntensity = 0.9;
    const cam = new THREE.PerspectiveCamera(30, w / h, 0.1, 50);
    const rt = new THREE.WebGLRenderTarget(w * 2, h * 2, { samples: 4 });
    thumbKit = { scene, cam, rt, buf: new Uint8Array(w * h * 16), w, h };
    thumbKits.set(`${w}x${h}`, thumbKit);
  }
  const K = thumbKit;
  const v = buildVehicle(typeKey, color, livery);
  v.root.rotation.y = yaw;
  K.scene.add(v.root);
  const box = new THREE.Box3().setFromObject(v.root);
  const c = box.getCenter(new THREE.Vector3());
  const R = box.getSize(new THREE.Vector3()).length() * 0.5;
  K.cam.position.set(c.x + R * 1.05, c.y + R * 0.8, c.z + R * 1.78);
  K.cam.lookAt(c.x, c.y - R * 0.05, c.z);
  const prev = renderer.getRenderTarget();
  const prevTM = renderer.toneMapping;
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  let url = null;
  try {
    renderer.setRenderTarget(K.rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(K.scene, K.cam);
    renderer.readRenderTargetPixels(K.rt, 0, 0, K.w * 2, K.h * 2, K.buf);
    const cv = document.createElement('canvas');
    cv.width = K.w * 2; cv.height = K.h * 2;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(K.w * 2, K.h * 2);
    const W = K.w * 2, H = K.h * 2;
    const enc = (x) => { x = x / 255; x = x / (1 + x * 0.15); return Math.round(255 * Math.min(1, x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055)); };
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) lut[i] = enc(i);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const s = ((H - 1 - y) * W + x) * 4, t = (y * W + x) * 4;
        img.data[t] = lut[K.buf[s]]; img.data[t + 1] = lut[K.buf[s + 1]]; img.data[t + 2] = lut[K.buf[s + 2]]; img.data[t + 3] = K.buf[s + 3];
      }
    }
    ctx.putImageData(img, 0, 0);
    url = cv.toDataURL('image/png');
  } catch { url = null; }
  renderer.setRenderTarget(prev);
  renderer.toneMapping = prevTM;
  renderer.setClearColor(prevClear, prevAlpha);
  K.scene.remove(v.root);
  v.mat.dispose(); v.wmat.dispose();
  return url;
}

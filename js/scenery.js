// ------------------------------------------------------------
//  Landschafts-Bausteine: Wasserfall, Schlammgrube, Bahnstrecke mit Zug,
//  Kirschblüten (Blütenteppich + fallende Blüten)
// ------------------------------------------------------------
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { canvasTexture, radialTexture, RNG, clamp, smoothstep, mergeGeometries } from './util.js';
import * as VEG from './vegetation.js';
import { itemGeometry, railPiece, trainModel } from './props.js';

const HW = CONFIG.HW, WALL = CONFIG.WALL, BASE_Y = CONFIG.BASE_Y;

/** lokale Richtung eines Objekts: vorne = +z, gedreht um ry */
const fwd = (ry) => [Math.sin(ry), Math.cos(ry)];
const right = (ry) => [Math.cos(ry), -Math.sin(ry)];

// ------------------------------------------------------------ Wasserfall
/** Becken-Mittelpunkt und Größe eines Wasserfalls (auch für das Gelände) */
export function waterfallInfo(x, z, ry, s) {
  const [fx, fz] = fwd(ry);
  const S = clamp(s || 1, 0.5, 3);
  return { x, z, ry, s: S, px: x + fx * 3.0 * S, pz: z + fz * 3.0 * S, pr: 3.4 * S, H: 7.5 * S, W: 2.6 * S };
}

let streakTex = null, foamTex = null;
function waterTextures() {
  if (!streakTex) {
    streakTex = canvasTexture(128, 256, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < 70; i++) {
        const x = Math.random() * w, len = 30 + Math.random() * 140, y = Math.random() * h;
        const a = 0.25 + Math.random() * 0.6, lw = 2 + Math.random() * 7;
        const g = ctx.createLinearGradient(0, y, 0, y + len);
        g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, lw, len);
        if (y + len > h) ctx.fillRect(x, y - h, lw, len);
      }
    });
    streakTex.wrapS = streakTex.wrapT = THREE.RepeatWrapping;
    foamTex = canvasTexture(256, 256, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < 380; i++) {
        const a = Math.random() * Math.PI * 2, r = Math.pow(Math.random(), 1.6) * w * 0.48;
        const x = w / 2 + Math.cos(a) * r, y = h / 2 + Math.sin(a) * r * 0.9;
        const al = (1 - r / (w * 0.5)) * (0.25 + Math.random() * 0.5);
        ctx.fillStyle = `rgba(255,255,255,${al})`;
        ctx.beginPath(); ctx.arc(x, y, 2 + Math.random() * 9 * (1 - r / w), 0, Math.PI * 2); ctx.fill();
      }
    }, { clamp: true });
  }
  return { streakTex, foamTex };
}

export function buildWaterfall(w, it, rng) {
  const info = waterfallInfo(it.x, it.z, it.ry, it.s);
  const { H, W: Wd, s } = info;
  const y0 = (w.waterfallPool && w.waterfallPool.get(it.key)) ?? w.heightAt(info.px, info.pz);
  const [fx, fz] = fwd(it.ry), [rx, rz] = right(it.ry);
  const at = (lx, ly, lz) => [it.x + rx * lx + fx * lz, y0 + ly, it.z + rz * lx + fz * lz];
  const group = new THREE.Group();
  group.name = 'waterfall';
  // Felsen: hohe Wand hinten, zwei seitliche Blöcke, Steine am Becken
  const rocks = [];
  const add = (lx, ly, lz, sx, sy, sz, ry = 0) => { const p = at(lx, ly, lz); rocks.push({ x: p[0], y: p[1], z: p[2], ry: it.ry + ry, sx, sy, sz }); };
  add(0, H * 0.42, -2.0 * s, Wd * 1.25, H * 0.78, 2.6 * s);
  add(-(Wd * 0.85 + 1.4 * s), H * 0.25, -1.0 * s, 2.1 * s, H * 0.5, 2.0 * s, 0.6);
  add(Wd * 0.85 + 1.4 * s, H * 0.22, -1.1 * s, 2.0 * s, H * 0.46, 2.1 * s, -0.4);
  add(-(Wd + 0.8 * s), H * 0.62, -1.8 * s, 1.6 * s, H * 0.34, 1.6 * s, 1.1);
  add(Wd + 0.7 * s, H * 0.58, -1.9 * s, 1.5 * s, H * 0.3, 1.6 * s, 2.0);
  for (let k = 0; k < 9; k++) {
    const a = Math.PI * (0.15 + 0.7 * (k / 8)) + rng.range(-0.1, 0.1);
    const r = info.pr * rng.range(0.95, 1.12);
    add(Math.cos(a) * r, 0.05, 3.0 * s + Math.sin(a) * r, rng.range(0.4, 0.85) * s, rng.range(0.3, 0.55) * s, rng.range(0.4, 0.8) * s, rng.range(0, 6));
  }
  const rockGeo = VEG.makeRock(() => rng.next(), w.noise, { sy: 0.9, detail: w.qname === 'low' ? 2 : 3 });
  const tint = new THREE.Color(w.biome.rockColor || 0x8b867d);
  const base = new THREE.Color(0x8b867d);
  w.instanced(rockGeo, w.mats.rock, rocks, { chunk: 400, cast: w.q.shadows, color: (r, c) => c.setRGB(tint.r / base.r, tint.g / base.g, tint.b / base.b).multiplyScalar(0.85 + (Math.abs(r.x * 7) % 0.2)) });

  // fallendes Wasser: gebogener Streifen, Textur läuft nach unten
  const { streakTex: st, foamTex: ft } = waterTextures();
  const SEG = 14;
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= SEG; j++) {
    const t = j / SEG;
    const ly = H * 0.98 * (1 - t) + 0.15;
    const lz = -0.75 * s + 1.15 * s * (1 - Math.pow(1 - t, 2.2)) + 0.6 * s * t;
    const wd = Wd * (0.42 + 0.12 * t);
    for (const sx of [-1, 1]) {
      const p = at(sx * wd, ly, lz);
      pos.push(...p); uv.push(sx < 0 ? 0 : 1, (1 - t) * H / 6);
    }
    if (j < SEG) { const a = j * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const sheetGeo = new THREE.BufferGeometry();
  sheetGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  sheetGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  sheetGeo.setIndex(idx);
  sheetGeo.computeVertexNormals();
  const mk = (op, sp) => {
    const tex = st.clone(); tex.needsUpdate = true; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(1.4, 1);
    const m = new THREE.MeshStandardMaterial({ color: 0xbfeff2, map: tex, alphaMap: tex, transparent: true, opacity: op, roughness: 0.15, metalness: 0,
      emissive: 0x5aa8b0, emissiveIntensity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    m.userData.speed = sp;
    return m;
  };
  const base1 = new THREE.MeshStandardMaterial({ color: 0x46b9c4, transparent: true, opacity: 0.72, roughness: 0.1, emissive: 0x1d6f78, emissiveIntensity: 0.35, side: THREE.DoubleSide, depthWrite: false });
  const sheets = [new THREE.Mesh(sheetGeo, base1), new THREE.Mesh(sheetGeo, mk(0.95, 1.9)), new THREE.Mesh(sheetGeo, mk(0.7, 1.25))];
  sheets.forEach((m, i) => { m.renderOrder = 5 + i; group.add(m); });

  // Becken mit Schaum
  const pr = info.pr;
  const poolGeo = new THREE.CircleGeometry(pr, 32); poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshStandardMaterial({ color: w.biome.waterShallow || 0x46d6cc, transparent: true, opacity: 0.86, roughness: 0.06, metalness: 0.05, emissive: 0x0d4b52, emissiveIntensity: 0.25, depthWrite: false });
  const pool = new THREE.Mesh(poolGeo, poolMat);
  const pc = at(0, 0, 3.0 * s);
  pool.position.set(pc[0], y0 - 0.05, pc[2]);
  pool.renderOrder = 4;
  group.add(pool);
  const foamMat = new THREE.MeshBasicMaterial({ map: ft, transparent: true, depthWrite: false, opacity: 0.9 });
  const foam = new THREE.Mesh(new THREE.CircleGeometry(pr * 0.7, 24).rotateX(-Math.PI / 2), foamMat);
  const fc = at(0, 0, 1.3 * s);
  foam.position.set(fc[0], y0 - 0.02, fc[2]);
  foam.renderOrder = 6;
  group.add(foam);
  // Gischt-Nebel
  const mistMat = new THREE.SpriteMaterial({ map: radialTexture(64, 'rgba(255,255,255,0.55)', 'rgba(255,255,255,0)', 0.0), transparent: true, depthWrite: false, opacity: 0.6 });
  const mists = [];
  for (let k = 0; k < 6; k++) {
    const sp = new THREE.Sprite(mistMat);
    const p = at(rng.range(-Wd * 0.6, Wd * 0.6), rng.range(0.6, 2.4) * s, rng.range(0.8, 2.2) * s);
    sp.position.set(...p);
    sp.userData = { base: p[1], ph: rng.range(0, 6), sc: rng.range(2.4, 4.2) * s };
    group.add(sp); mists.push(sp);
  }
  w.scene.add(group);
  const mats = sheets.slice(1).map((m) => m.material);
  w.sceneryUpdaters.push((dt, time) => {
    for (const m of mats) m.map.offset.y = (m.map.offset.y + dt * m.userData.speed) % 1;
    foam.rotation.y += dt * 0.25;
    for (const sp of mists) {
      const u = sp.userData, k = 0.85 + 0.15 * Math.sin(time * 1.7 + u.ph);
      sp.scale.setScalar(u.sc * k);
      sp.position.y = u.base + Math.sin(time * 0.9 + u.ph) * 0.25;
    }
  });
  w.waterfalls.push({ x: pc[0], y: y0, z: pc[2] });
}

// ------------------------------------------------------------ Schlammgrube
let mudTex = null;
function mudTextures() {
  if (mudTex) return mudTex;
  const draw = (rough) => (ctx, w, h) => {
    ctx.fillStyle = rough ? '#e6e6e6' : '#5b4330'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const x = Math.random() * w, y = Math.random() * h, r = 2 + Math.random() * 10;
      const v = Math.random();
      ctx.fillStyle = rough ? `rgba(${200 + v * 55 | 0},${200 + v * 55 | 0},${200 + v * 55 | 0},0.4)` : `rgba(${60 + v * 50 | 0},${44 + v * 34 | 0},${28 + v * 22 | 0},0.5)`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    // Reifenfurchen
    ctx.lineCap = 'round';
    for (let k = 0; k < 7; k++) {
      ctx.strokeStyle = rough ? 'rgba(120,120,120,0.6)' : 'rgba(40,28,18,0.55)';
      ctx.lineWidth = 9 + Math.random() * 6;
      ctx.beginPath();
      const y = Math.random() * h;
      ctx.moveTo(0, y); ctx.bezierCurveTo(w * 0.3, y + (Math.random() - 0.5) * 120, w * 0.7, y + (Math.random() - 0.5) * 120, w, y + (Math.random() - 0.5) * 60);
      ctx.stroke();
    }
    // Wasserlachen: dunkel und glatt
    for (let k = 0; k < 9; k++) {
      const x = Math.random() * w, y = Math.random() * h, rx = 18 + Math.random() * 50, ry = 10 + Math.random() * 28;
      ctx.fillStyle = rough ? 'rgba(12,12,12,0.95)' : 'rgba(46,52,50,0.85)';
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, Math.random() * 3, 0, Math.PI * 2); ctx.fill();
    }
  };
  mudTex = { map: canvasTexture(256, 256, draw(false)), rough: canvasTexture(256, 256, draw(true)) };
  return mudTex;
}

export function buildMudpit(w, it, rng) {
  const s = clamp(it.s || 1, 0.5, 3);
  const RX = 4.2 * s, RZ = 3.2 * s;
  const [fx, fz] = fwd(it.ry), [rx, rz] = right(it.ry);
  const SEG = 18;
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= SEG; j++) for (let i = 0; i <= SEG; i++) {
    const u = i / SEG * 2 - 1, v = j / SEG * 2 - 1;
    const r = Math.hypot(u, v), k = r > 1 ? 1 / r : 1;
    const lx = u * k * RX, lz = v * k * RZ;
    const x = it.x + rx * lx + fx * lz, z = it.z + rz * lx + fz * lz;
    pos.push(x, w.heightAt(x, z) + 0.05, z);
    uv.push((u * k + 1) / 2, (v * k + 1) / 2);
  }
  for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
    const a = j * (SEG + 1) + i;
    idx.push(a, a + SEG + 1, a + 1, a + 1, a + SEG + 1, a + SEG + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const T = mudTextures();
  const mat = new THREE.MeshStandardMaterial({ map: T.map, roughnessMap: T.rough, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    alphaMap: radialTexture(64, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)', 0.72), transparent: true, depthWrite: false });
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  m.renderOrder = 1;
  w.scene.add(m);
  // Einfassung: Reifenstapel auf der einen, Steinmauer auf der anderen Seite
  const tires = [], walls = [];
  for (let k = 0; k <= 10; k++) {
    const a = Math.PI * (0.05 + 0.9 * k / 10);
    const lx = Math.cos(a) * (RX + 0.7), lz = -Math.sin(a) * (RZ + 0.7);
    const x = it.x + rx * lx + fx * lz, z = it.z + rz * lx + fz * lz;
    tires.push({ x, y: w.heightAt(x, z) - 0.04, z, ry: rng.range(0, 6.28), s: 1 });
  }
  for (const lx of [-RX * 0.45, RX * 0.45]) {
    const lz = RZ + 0.9;
    const x = it.x + rx * lx + fx * lz, z = it.z + rz * lx + fz * lz;
    walls.push({ x, y: w.heightAt(x, z) - 0.06, z, ry: it.ry, s: Math.min(1.2, s) });
  }
  w.instanced(itemGeometry('tires'), w.mats.plain, tires, { chunk: 300, cast: w.q.shadows });
  w.instanced(itemGeometry('stonewall'), w.mats.plain, walls, { chunk: 300, cast: w.q.shadows });
}

// ------------------------------------------------------------ Bahnstrecke mit Zug
export function buildRailway(w, rail) {
  const pts = rail.pts;
  const deckY = BASE_Y + (rail.y ?? 6);
  const tr = w.track, f = {};
  const pieceMat = w.mats.plain;
  const group = new THREE.Group();
  group.name = 'railway';
  const steel = new THREE.MeshStandardMaterial({ color: 0x5e6670, roughness: 0.55, metalness: 0.5 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0xa8a49c, roughness: 0.9 });
  const segs = [];
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 1) continue;
    segs.push({ ax, az, bx, bz, L, s0: total, dx: (bx - ax) / L, dz: (bz - az) / L });
    total += L;
  }
  if (!segs.length) return;
  const pillars = [];
  const steelParts = [], concParts = [], trackParts = [];
  const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), P3 = new THREE.Vector3(), S3 = new THREE.Vector3(1, 1, 1);
  const put = (list, geo, x, y, z, ry) => { Q.setFromAxisAngle(UP, ry); P3.set(x, y, z); M4.compose(P3, Q, S3); list.push(geo.applyMatrix4(M4)); };
  for (const sg of segs) {
    const ry = Math.atan2(sg.dx, sg.dz);
    const mx = (sg.ax + sg.bx) / 2, mz = (sg.az + sg.bz) / 2;
    // Gleis (mit Vertex-Farben)
    put(trackParts, railPiece(sg.L).clone(), mx, deckY, mz, ry);
    // Stahlträger und Geländer beidseitig
    for (const side of [-1, 1]) {
      const ox = Math.cos(ry) * 1.65 * side, oz = -Math.sin(ry) * 1.65 * side;
      put(steelParts, new THREE.BoxGeometry(0.28, 1.0, sg.L), mx + ox, deckY - 0.35, mz + oz, ry);
      put(steelParts, new THREE.BoxGeometry(0.08, 0.08, sg.L), mx + ox, deckY + 1.0, mz + oz, ry);
      const nPost = Math.max(2, Math.round(sg.L / 2.2));
      for (let k = 0; k <= nPost; k++) {
        const u = k / nPost;
        put(steelParts, new THREE.BoxGeometry(0.07, 1.0, 0.07), sg.ax + (sg.bx - sg.ax) * u + ox, deckY + 0.5, sg.az + (sg.bz - sg.az) * u + oz, ry);
      }
    }
    // Pfeiler alle 9 m – nicht auf der Rennstrecke
    const n = Math.max(1, Math.round(sg.L / 9));
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const x = sg.ax + (sg.bx - sg.ax) * u, z = sg.az + (sg.bz - sg.az) * u;
      tr.fieldAt(x, z, f);
      if (f.d < HW + WALL + 1.6) continue;
      const gy = Math.min(w.heightAt(x, z), w.waterLevel + 0.2);
      if (deckY - 0.85 - gy < 0.4) continue;
      pillars.push({ x, z, gy, ry });
    }
  }
  for (const p of pillars) {
    const h = deckY - 0.85 - p.gy + 0.5;
    put(concParts, new THREE.BoxGeometry(1.0, h, 1.0), p.x, p.gy - 0.5 + h / 2, p.z, p.ry);
    put(concParts, new THREE.BoxGeometry(3.6, 0.35, 1.2), p.x, deckY - 0.75, p.z, p.ry);
  }
  const strip = (g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; };
  const addMerged = (parts, mat) => {
    if (!parts.length) return;
    const g = mergeGeometries(parts.map(strip));
    const m = new THREE.Mesh(g, mat);
    m.castShadow = w.q.shadows; m.receiveShadow = true;
    group.add(m);
  };
  addMerged(trackParts, pieceMat);
  addMerged(steelParts, steel);
  addMerged(concParts, concrete);
  group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  w.scene.add(group);
  // Zug fährt hin und her
  const train = new THREE.Mesh(trainModel(), pieceMat);
  train.castShadow = w.q.shadows;
  w.scene.add(train);
  const half = 9.2, speed = 11;
  const st = { u: half, dir: 1, wait: 2 };
  const place = (u) => {
    let sg = segs[0];
    for (const q of segs) if (u >= q.s0) sg = q;
    const t = clamp((u - sg.s0) / sg.L, 0, 1);
    return { x: sg.ax + (sg.bx - sg.ax) * t, z: sg.az + (sg.bz - sg.az) * t, dx: sg.dx, dz: sg.dz };
  };
  const front = new THREE.Vector3(), back = new THREE.Vector3();
  w.sceneryUpdaters.push((dt) => {
    if (total < 2 * half + 2) return;
    if (st.wait > 0) st.wait -= dt;
    else {
      st.u += st.dir * speed * dt;
      if (st.u > total - half) { st.u = total - half; st.dir = -1; st.wait = 3; }
      if (st.u < half) { st.u = half; st.dir = 1; st.wait = 3; }
    }
    // Ausrichtung über zwei Punkte (auch in Knicken weich)
    const a = place(st.u + 6 * st.dir), b = place(st.u - 6 * st.dir);
    front.set(a.x, 0, a.z); back.set(b.x, 0, b.z);
    const c = place(st.u);
    train.position.set(c.x, deckY + 0.42, c.z);
    train.rotation.y = Math.atan2(-(front.x - back.x), -(front.z - back.z));
  });
  w.railTrain = train;
}

// ------------------------------------------------------------ Kirschblüten
/** Blüten unter rosa Bäumen (für den Laubteppich bzw. flach) */
export function petalItems(w, rng) {
  const out = [];
  const pink = (w.biome.pink || [0xff4f93, 0xff6fae, 0xf03a80, 0xff86bd]).map((c) => new THREE.Color(c));
  const trees = (w.trees || []).filter((t) => t.species === 'bigPink' || t.species === 'roundPink');
  w.pinkTrees = trees;
  const tr = w.track, f = {};
  for (const t of trees) {
    const R = (t.species === 'bigPink' ? 6.5 : 3.2) * (t.s || 1);
    const n = Math.round((t.species === 'bigPink' ? 260 : 90) * (w.hq ? 1 : 0.6));
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, Math.PI * 2), r = Math.pow(rng.next(), 0.7) * R;
      // Wind: Blüten wehen etwas mehr in eine Richtung (auch auf die Fahrbahn)
      const x = t.x + Math.cos(a) * r + 1.2, z = t.z + Math.sin(a) * r + 0.8;
      tr.fieldAt(x, z, f);
      const onRoad = f.d < HW;
      if (!onRoad && f.d < HW + WALL + 0.3) continue;
      out.push({ x, z, y: w.groundY(x, z) + 0.014 + rng.next() * 0.015, c: pink[Math.floor(rng.next() * pink.length)] });
    }
  }
  return out;
}

/** einfache flache Blüten (ohne Hoch-Grafik) */
export function buildPetalCarpetFlat(w, items) {
  if (!items.length) return;
  const geo = new THREE.PlaneGeometry(0.2, 0.16); geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ map: petalTexture(), alphaTest: 0.5, roughness: 0.8, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  w.instanced(geo, mat, items.map((it, i) => ({ x: it.x, y: it.y, z: it.z, ry: (i * 2.39) % 6.28, s: 0.8 + ((i * 7) % 5) * 0.1, c: it.c })), {
    chunk: 120, cast: false, color: (it, c) => c.copy(it.c),
  });
}

let petalTex = null;
export function petalTexture() {
  if (!petalTex) {
    petalTex = canvasTexture(32, 32, (ctx, w, h) => {
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.moveTo(w / 2, 2); ctx.bezierCurveTo(w - 2, h * 0.25, w - 4, h * 0.8, w / 2, h - 3); ctx.bezierCurveTo(4, h * 0.8, 2, h * 0.25, w / 2, 2); ctx.fill();
    }, { clamp: true });
  }
  return petalTex;
}

/** Kurven-Randsteine (rot-weiß, leicht erhaben) an der Innen- und Außenseite jeder Kurve */
export function buildKerbs(track) {
  const pos = [], col = [], idx = [];
  const red = new THREE.Color(0xd8322a), white = new THREE.Color(0xf2f2ee);
  const n = track.n;
  const inCorner = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (track.tiles[track.tileOf[i]].type === 'C') inCorner[i] = 1;
  // etwas in die Geraden hinein verlängern
  const ext = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (inCorner[i]) for (let k = -3; k <= 3; k++) ext[(i + k + n) % n] = 1;
  const W = 0.62, H = 0.035;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (!ext[i] || !ext[j]) continue;
    const k = track.tileOf[i];
    if (track.isSlope(k) || track.surf[k] !== 0) continue;
    const stripe = Math.floor(track.s[i] / 1.0) % 2 ? red : white;
    for (const side of [1, -1]) {
      // Innenseite der Kurve ist sehr eng: dort nur ein kurzer Randstein
      const lat0 = side * (HW - W / 2 - 0.02);
      const p = (q, lat) => [track.px[q] + track.nx[q] * lat, track.py[q] + 0.012, track.pz[q] + track.nz[q] * lat];
      const b = pos.length / 3;
      const a0 = p(i, lat0 - side * W / 2), a1 = p(i, lat0), a2 = p(i, lat0 + side * W / 2);
      const b0 = p(j, lat0 - side * W / 2), b1 = p(j, lat0), b2 = p(j, lat0 + side * W / 2);
      a1[1] += H; b1[1] += H;
      pos.push(...a0, ...a1, ...a2, ...b0, ...b1, ...b2);
      for (let r = 0; r < 6; r++) col.push(stripe.r, stripe.g, stripe.b);
      idx.push(b, b + 3, b + 1, b + 1, b + 3, b + 4, b + 1, b + 4, b + 2, b + 2, b + 4, b + 5);
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  // nach oben zeigende Dreiecke
  const P = g.attributes.position.array, I = g.index.array;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const e1x = P[b] - P[a], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2z = P[c + 2] - P[a + 2];
    if (e1z * e2x - e1x * e2z < 0) { const tmp = I[t + 1]; I[t + 1] = I[t + 2]; I[t + 2] = tmp; }
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  m.receiveShadow = true;
  m.name = 'kerbs';
  return m;
}

/** Fahrbahn-Schriften: SLOW vor Haarnadeln und Kurvenkombinationen, Pfeil-Chevrons am Anfang langer Geraden */
export function buildMarkings(track, quadMesh, aniso) {
  const slowTex = canvasTexture(256, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    ctx.font = '900 104px "Russo One", "Arial Black", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('SLOW', w / 2, h / 2 + 6);
  }, { clamp: true, aniso });
  const chevTex = canvasTexture(128, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 22; ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
    for (let k = 0; k < 3; k++) {
      const y = h * (0.18 + k * 0.29);
      ctx.beginPath(); ctx.moveTo(w * 0.12, y + h * 0.13); ctx.lineTo(w / 2, y); ctx.lineTo(w * 0.88, y + h * 0.13); ctx.stroke();
    }
  }, { clamp: true, aniso });
  const mk = (map) => new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.6, color: 0xeeeeea, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const n = track.tiles.length;
  const busy = new Set([...track.ramps.map((r) => r.k), ...(track.layout.bumps || []).map((b) => b[0]), ...(track.layout.pads || []).map((p) => p[0]), 0, n - 1, 1]);
  const okS = (k) => { const t = track.tiles[(k + n) % n]; return t.type === 'S' && !busy.has((k + n) % n) && !track.isSlope((k + n) % n) && track.surf[(k + n) % n] === 0; };
  const slow = [], chev = [];
  const used = new Set();
  for (let k = 2; k < n; k++) {
    const a = track.tiles[k], b = track.tiles[(k + 1) % n];
    // Haarnadel (zwei Kurven in dieselbe Richtung) oder schnelle Kurvenkombination
    if (a.type === 'C' && b.type === 'C' && okS(k - 1) && okS(k - 2) && !used.has(k - 2)) {
      const p = track.pointAt(track.tileMidS[k - 2]);
      slow.push([p.x, p.y + 0.022, p.z, p.nx, p.nz, p.tx, p.tz, 2.6, 1.3]);
      used.add(k - 2);
    }
  }
  // Chevrons am Anfang langer Geraden
  for (let k = 2; k < n - 3; k++) {
    if (track.tiles[k - 1].type !== 'C') continue;
    if (![k, k + 1, k + 2, k + 3].every((q) => okS(q))) continue;
    if (used.has(k)) continue;
    const p = track.pointAt(track.tileMidS[k] + 1.5);
    chev.push([p.x, p.y + 0.022, p.z, p.nx, p.nz, p.tx, p.tz, 1.3, 2.3]);
    used.add(k);
  }
  const out = [];
  if (slow.length) {
    // quadMesh: u quer (von links), v in Fahrtrichtung -> Schrift für den Fahrer lesbar
    const m = quadMesh(slow, mk(slowTex), true);
    m.renderOrder = 1; out.push(m);
  }
  if (chev.length) { const m = quadMesh(chev, mk(chevTex), true); m.renderOrder = 1; out.push(m); }
  return out;
}

void smoothstep; void RNG;

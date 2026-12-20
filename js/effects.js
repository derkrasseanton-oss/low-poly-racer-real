import * as THREE from 'three';
import { radialTexture } from './util.js';

// ------------------------------------------------------------ Partikel (instanziert, mit Alpha pro Partikel)
export class Particles {
  constructor(scene, max, opts = {}) {
    this.max = max;
    const geo = opts.geometry || new THREE.IcosahedronGeometry(0.5, 1);
    this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
    this.alpha.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', this.alpha);
    const MatType = opts.basic ? THREE.MeshBasicMaterial : THREE.MeshLambertMaterial;
    const mat = new MatType({
      color: 0xffffff, transparent: true, depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    if (opts.basic) mat.toneMapped = opts.toneMapped ?? true;
    if (!opts.basic && opts.emissive != null) mat.emissive = new THREE.Color(opts.emissive);
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vAlpha;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlpha = aAlpha;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vAlpha;');
    };
    mat.customProgramCacheKey = () => 'particles' + (opts.basic ? 'B' : 'L') + (opts.additive ? 'A' : '');
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.renderOrder ?? 5;
    scene.add(this.mesh);
    this.p = [];
    this.gravity = opts.gravity ?? 0;
    this.drag = opts.drag ?? 1.2;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._v = new THREE.Vector3();
  }

  spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a0 = 1, spin = 0, wob = 0, blink = 0) {
    if (this.p.length >= this.max) this.p.shift();
    this.p.push({ x, y, z, vx, vy, vz, life, age: 0, s0, s1, r, g, b, a0, rot: Math.random() * 6.28, spin, wob, blink, seed: Math.random() * 100 });
  }

  update(dt) {
    const arr = this.p;
    let w = 0;
    for (let i = 0; i < arr.length; i++) {
      const q = arr[i];
      q.age += dt;
      if (q.age >= q.life) continue;
      const k = Math.exp(-this.drag * dt);
      q.vx *= k; q.vz *= k; q.vy = q.vy * k - this.gravity * dt;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      if (q.wob) {
        q.x += Math.sin(q.age * 1.7 + q.seed) * q.wob * dt;
        q.z += Math.cos(q.age * 1.3 + q.seed * 1.3) * q.wob * dt;
      }
      q.rot += q.spin * dt;
      arr[w++] = q;
    }
    arr.length = w;
    const m = this._m;
    for (let i = 0; i < w; i++) {
      const q = arr[i];
      const t = q.age / q.life;
      const s = q.s0 + (q.s1 - q.s0) * Math.sqrt(t);
      this._e.set(q.rot * 0.7, q.rot, q.rot * 0.3);
      this._q.setFromEuler(this._e);
      this._s.set(s, s, s);
      this._v.set(q.x, q.y, q.z);
      m.compose(this._v, this._q, this._s);
      this.mesh.setMatrixAt(i, m);
      this.mesh.instanceColor.setXYZ(i, q.r, q.g, q.b);
      let fade = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      if (q.blink) fade *= Math.max(0, Math.sin(q.age * q.blink + q.seed)) ** 2;
      this.alpha.setX(i, q.a0 * Math.max(0, fade));
    }
    this.mesh.count = w;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
    this.alpha.needsUpdate = true;
  }

  clear() { this.p.length = 0; this.mesh.count = 0; }
}

// ------------------------------------------------------------ Rauchwolken (Kenney-Sprite, zur Kamera gedreht)
export class Puffs {
  constructor(scene, max, tex) {
    this.max = max;
    const geo = new THREE.PlaneGeometry(1, 1);
    this.alpha = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
    this.rot = new THREE.InstancedBufferAttribute(new Float32Array(max), 1);
    this.alpha.setUsage(THREE.DynamicDrawUsage);
    this.rot.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAlpha', this.alpha);
    geo.setAttribute('aRot', this.rot);
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff, transparent: true, depthWrite: false, fog: true });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nattribute float aRot;\nvarying float vAlpha;')
        .replace('#include <project_vertex>', `
vAlpha = aAlpha;
vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
float sc = length(instanceMatrix[0].xyz);
float cr = cos(aRot), sr = sin(aRot);
mvPosition.xy += vec2(position.x * cr - position.y * sr, position.x * sr + position.y * cr) * sc;
gl_Position = projectionMatrix * mvPosition;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vAlpha;');
    };
    mat.customProgramCacheKey = () => 'puffs';
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    scene.add(this.mesh);
    this.p = [];
    this._m = new THREE.Matrix4();
  }

  spawn(x, y, z, vx, vy, vz, life, size, r, g, b, a0 = 1) {
    if (this.p.length >= this.max) this.p.shift();
    this.p.push({ x, y, z, vx, vy, vz, life, age: 0, size, r, g, b, a0, rot: Math.random() * 6.28 });
  }

  update(dt) {
    const arr = this.p;
    let w = 0;
    const k = Math.exp(-1.0 * dt);
    for (let i = 0; i < arr.length; i++) {
      const q = arr[i];
      q.age += dt;
      if (q.age >= q.life) continue;
      q.vx *= k; q.vy *= k; q.vz *= k;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      arr[w++] = q;
    }
    arr.length = w;
    const m = this._m;
    for (let i = 0; i < w; i++) {
      const q = arr[i];
      const t = q.age / q.life;
      // Kurven wie im Kit: Größe 0.5 -> 1 -> 0.2, Deckkraft 0 -> 1 -> 0
      const s = q.size * (t < 0.5 ? 0.5 + t : 1 - (t - 0.5) * 1.6);
      m.makeScale(s, s, s);
      m.setPosition(q.x, q.y, q.z);
      this.mesh.setMatrixAt(i, m);
      this.mesh.instanceColor.setXYZ(i, q.r, q.g, q.b);
      this.alpha.setX(i, q.a0 * (t < 0.3 ? t / 0.3 : 1 - (t - 0.3) / 0.7));
      this.rot.setX(i, q.rot);
    }
    this.mesh.count = w;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
    this.alpha.needsUpdate = true;
    this.rot.needsUpdate = true;
  }

  clear() { this.p.length = 0; this.mesh.count = 0; }
}

// ------------------------------------------------------------ Reifenspuren
export class SkidMarks {
  constructor(scene, max = 4000, opacity = 0.5) {
    this.max = max;
    this.pos = new Float32Array(max * 4 * 3);
    this.col = new Float32Array(max * 4 * 4);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) {
      const b = i * 4;
      idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6);
    }
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 4);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('color', this.colAttr);
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.MeshBasicMaterial({
      color: 0x0a0a0a, vertexColors: true, transparent: true, opacity, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
    this.head = 0;
    this.count = 0;
    this.dirtyFrom = Infinity; this.dirtyTo = -1;
  }

  /** Segment von (ax,ay,az) nach (bx,by,bz); (rx,rz) = Querrichtung */
  add(ax, ay, az, bx, by, bz, rx, rz, w, alpha = 1) {
    const i = this.head;
    const o = i * 12;
    const hw = w / 2;
    this.pos[o] = ax + rx * hw; this.pos[o + 1] = ay; this.pos[o + 2] = az + rz * hw;
    this.pos[o + 3] = ax - rx * hw; this.pos[o + 4] = ay; this.pos[o + 5] = az - rz * hw;
    this.pos[o + 6] = bx + rx * hw; this.pos[o + 7] = by; this.pos[o + 8] = bz + rz * hw;
    this.pos[o + 9] = bx - rx * hw; this.pos[o + 10] = by; this.pos[o + 11] = bz - rz * hw;
    const c = i * 16;
    for (let k = 0; k < 4; k++) { this.col[c + k * 4] = 1; this.col[c + k * 4 + 1] = 1; this.col[c + k * 4 + 2] = 1; this.col[c + k * 4 + 3] = alpha; }
    this.dirtyFrom = Math.min(this.dirtyFrom, i); this.dirtyTo = Math.max(this.dirtyTo, i);
    this.head = (this.head + 1) % this.max;
    this.count = Math.min(this.max, this.count + 1);
  }

  update() {
    if (this.dirtyTo < 0) return;
    const from = this.dirtyFrom, to = this.dirtyTo;
    this.posAttr.clearUpdateRanges();
    this.colAttr.clearUpdateRanges();
    this.posAttr.addUpdateRange(from * 12, (to - from + 1) * 12);
    this.colAttr.addUpdateRange(from * 16, (to - from + 1) * 16);
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.geo.setDrawRange(0, this.count * 6);
    this.dirtyFrom = Infinity; this.dirtyTo = -1;
  }
}

// ------------------------------------------------------------ Lichtpunkte (Laternen, Lampen) als Glow-Sprites
export class Glows {
  constructor(scene, positions, color, size) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const tex = radialTexture(64, 'rgba(255,255,255,1)', 'rgba(255,255,255,0)', 0.15);
    this.mat = new THREE.PointsMaterial({
      map: tex, color, size, sizeAttenuation: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.mesh = new THREE.Points(g, this.mat);
    this.mesh.renderOrder = 9;
    scene.add(this.mesh);
  }
}

// ------------------------------------------------------------ Spuren im Schnee (Maske, die von den Reifen "freigegraben" wird)
export class TrackMask {
  constructor(renderer, bounds, quality = 'medium') {
    const pad = 8;
    this.renderer = renderer;
    this.x0 = bounds.minX - pad; this.z0 = bounds.minZ - pad;
    this.size = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) + pad * 2;
    const res = quality === 'high' ? 2048 : quality === 'low' ? 768 : 1024;
    this.rt = new THREE.WebGLRenderTarget(res, res, { depthBuffer: false, stencilBuffer: false });
    this.rt.texture.generateMipmaps = false;
    this.rt.texture.minFilter = THREE.LinearFilter;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(0, this.size, this.size, 0, -10, 10);
    this.cam.position.set(0, 0, 5);
    // Pinsel: quer zur Spur weich auslaufend, längs gleichmäßig (durchgehende Rillen statt Perlenketten)
    const bc = document.createElement('canvas');
    bc.width = 64; bc.height = 4;
    const bx = bc.getContext('2d');
    const img = bx.createImageData(64, 4);
    for (let x = 0; x < 64; x++) {
      const u = Math.abs((x + 0.5) / 32 - 1);
      const a = Math.round(255 * Math.pow(Math.cos(Math.min(1, u) * Math.PI / 2), 1.6));
      for (let y = 0; y < 4; y++) { const i = (y * 64 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = a; }
    }
    bx.putImageData(img, 0, 0);
    const brushTex = new THREE.CanvasTexture(bc);
    brushTex.wrapS = brushTex.wrapT = THREE.ClampToEdgeWrapping;
    brushTex.userData.shared = false;
    this.max = 256;
    this.brush = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: brushTex, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, color: 0xffffff,
    }), this.max);
    this.brush.frustumCulled = false;
    this.brush.count = 0;
    this.brush.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.max * 3), 3);
    this.scene.add(this.brush);
    // Zuschneien: ganzes Bild leicht abdunkeln
    this.fade = new THREE.Mesh(new THREE.PlaneGeometry(this.size, this.size), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.02, depthTest: false, depthWrite: false }));
    this.fade.position.set(this.size / 2, this.size / 2, 0);
    this.fadeScene = new THREE.Scene();
    this.fadeScene.add(this.fade);
    this.n = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(); this._z = new THREE.Vector3(0, 0, 1);
    this.fadeT = 0;
    this.clear();
    this.uniform = { tMask: { value: this.rt.texture }, uMaskO: { value: new THREE.Vector3(this.x0, this.z0, 1 / this.size) } };
  }

  clear() {
    const r = this.renderer, prev = r.getRenderTarget();
    const cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    r.setRenderTarget(this.rt); r.setClearColor(0x000000, 1); r.clear(true, false, false);
    r.setRenderTarget(prev); r.setClearColor(cc, ca);
  }

  /** Reifenspur von a nach b (Weltkoordinaten) */
  add(ax, az, bx, bz, w, strength) {
    if (this.n >= this.max) return;
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) return;
    this._p.set((ax + bx) / 2 - this.x0, (az + bz) / 2 - this.z0, 0);
    this._q.setFromAxisAngle(this._z, Math.atan2(dz, dx) - Math.PI / 2);
    this._s.set(w, len + 0.04, 1);
    this._m.compose(this._p, this._q, this._s);
    this.brush.setMatrixAt(this.n, this._m);
    this.brush.instanceColor.setXYZ(this.n, strength, strength, strength);
    this.n++;
  }

  flush(dt, fadeRate = 0) {
    const r = this.renderer;
    this.fadeT += dt;
    const doFade = fadeRate > 0 && this.fadeT > 0.5;
    if (!this.n && !doFade) return;
    const prev = r.getRenderTarget(), auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.rt);
    if (doFade) { this.fade.material.opacity = fadeRate * this.fadeT; this.fadeT = 0; r.render(this.fadeScene, this.cam); }
    if (this.n) {
      this.brush.count = this.n;
      this.brush.instanceMatrix.needsUpdate = true;
      this.brush.instanceColor.needsUpdate = true;
      r.render(this.scene, this.cam);
      this.n = 0;
      this.brush.count = 0;
    }
    r.setRenderTarget(prev);
    r.autoClear = auto;
  }

  dispose() {
    this.rt.dispose();
    this.brush.geometry.dispose(); this.brush.material.map.dispose(); this.brush.material.dispose();
    this.fade.geometry.dispose(); this.fade.material.dispose();
  }
}

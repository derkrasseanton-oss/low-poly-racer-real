// Effekte nur für die Grafikstufe „Hoch“:
// Umgebungsverdeckung (SSAO), weiche Kontaktschatten (PCSS), Spiegelungen auf Streckenhöhe,
// 3D-Schlammbrocken und ein Laubteppich, den die Autos aufwirbeln.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from '../lib/addons/postprocessing/Pass.js';

// ------------------------------------------------------------ weiche Schatten (PCSS)
// ersetzt den einfachen PCF-Zweig: auf „Hoch“ läuft die Schattenkarte als PCFShadowMap,
// die anderen Stufen nutzen PCFSoftShadowMap und bleiben unverändert.
let pcssDone = false;
export function patchSoftShadows({ depthRange = 415, texelWorld = 112 / 4096, soft = 0.05 } = {}) {
  if (pcssDone) return;
  pcssDone = true;
  const C = THREE.ShaderChunk;
  const fn = `
#if defined( SHADOWMAP_TYPE_PCF )
const vec2 PCSS_D[16] = vec2[16](
  vec2(-0.94201624, -0.39906216), vec2(0.94558609, -0.76890725), vec2(-0.094184101, -0.92938870), vec2(0.34495938, 0.29387760),
  vec2(-0.91588581, 0.45771432), vec2(-0.81544232, -0.87912464), vec2(-0.38277543, 0.27676845), vec2(0.97484398, 0.75648379),
  vec2(0.44323325, -0.97511554), vec2(0.53742981, -0.47373420), vec2(-0.26496911, -0.41893023), vec2(0.79197514, 0.19090188),
  vec2(-0.24188840, 0.99706507), vec2(-0.81409955, 0.91437590), vec2(0.19984126, 0.78641367), vec2(0.14383161, -0.14100790));
float pcssIGN(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float pcssShadow(sampler2D sm, vec2 size, vec2 uv, float z) {
  vec2 texel = 1.0 / size;
  float a = pcssIGN(gl_FragCoord.xy) * 6.2831853;
  float ca = cos(a), sa = sin(a);
  mat2 R = mat2(ca, sa, -sa, ca);
  float bSum = 0.0, bN = 0.0;
  for (int i = 0; i < 12; i++) {
    float d = unpackRGBAToDepth(texture2D(sm, uv + R * PCSS_D[i] * 22.0 * texel));
    if (d < z) { bSum += d; bN += 1.0; }
  }
  if (bN < 0.5) return 1.0;
  float zb = bSum / bN;
  // Abstand Verdecker -> Empfänger in Welt-Einheiten, daraus der Halbschatten in Texeln
  float fr = clamp((z - zb) * ${depthRange.toFixed(1)} * ${soft.toFixed(4)} / ${texelWorld.toFixed(5)}, 1.0, 24.0);
  float s = 0.0;
  for (int i = 0; i < 16; i++) s += step(z, unpackRGBAToDepth(texture2D(sm, uv + R * PCSS_D[i] * fr * texel)));
  return s / 16.0;
}
#endif
	float getShadow( sampler2D shadowMap,`;
  let s = C.shadowmap_pars_fragment;
  const a = s.indexOf('\tfloat getShadow( sampler2D shadowMap,');
  const b0 = s.indexOf('#if defined( SHADOWMAP_TYPE_PCF )', a);
  const b1 = s.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', b0);
  if (a < 0 || b0 < 0 || b1 < 0) { console.warn('PCSS: Shader-Baustein nicht gefunden'); return; }
  s = s.slice(0, a) + fn + s.slice(a + '\tfloat getShadow( sampler2D shadowMap,'.length, b0)
    + '#if defined( SHADOWMAP_TYPE_PCF )\n\t\t\tshadow = pcssShadow( shadowMap, shadowMapSize, shadowCoord.xy, shadowCoord.z );\n\t\t'
    + s.slice(b1);
  C.shadowmap_pars_fragment = s;
}

// ------------------------------------------------------------ Umgebungsverdeckung (SSAO)
const AO_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
export class AOPass extends Pass {
  constructor(camera) {
    super();
    this.camera = camera;
    this.needsSwap = true;
    this.strength = 0.85;
    const rtOpts = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.aoRT = new THREE.WebGLRenderTarget(4, 4, rtOpts);
    this.blurRT = new THREE.WebGLRenderTarget(4, 4, rtOpts);
    this.aoMat = new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null }, uPInv: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() },
        uR: { value: 1.1 }, uProjS: { value: 1 }, uAspect: { value: 1 }, uInt: { value: 1.6 }, uDbgN: { value: new URLSearchParams(location.search).get('aodbg') === '2' ? 1 : 0 },
      },
      vertexShader: AO_VERT,
      fragmentShader: `
uniform highp sampler2D tDepth; uniform mat4 uPInv; uniform vec2 uTexel; uniform float uR, uProjS, uAspect, uInt, uDbgN;
varying vec2 vUv;
vec3 vpos(vec2 uv) {
  uv = (floor(uv / uTexel) + 0.5) * uTexel; // genau auf die Pixelmitte, sonst passen Tiefe und Ort nicht zusammen
  float d = textureLod(tDepth, uv, 0.0).x;
  vec4 c = uPInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return c.xyz / c.w;
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec2 uv0 = (floor(vUv / uTexel) + 0.5) * uTexel;
  float d = textureLod(tDepth, uv0, 0.0).x;
  if (d >= 0.99999) { gl_FragColor = vec4(1.0, 60000.0, 0.0, 1.0); return; }
  vec3 P = vpos(uv0);
  vec3 pr = vpos(uv0 + vec2(uTexel.x, 0.0)), pl = vpos(uv0 - vec2(uTexel.x, 0.0));
  vec3 pu = vpos(uv0 + vec2(0.0, uTexel.y)), pd = vpos(uv0 - vec2(0.0, uTexel.y));
  vec3 dx = abs(pr.z - P.z) < abs(P.z - pl.z) ? pr - P : P - pl;
  vec3 dy = abs(pu.z - P.z) < abs(P.z - pd.z) ? pu - P : P - pd;
  vec3 N = normalize(cross(dx, dy));
  if (uDbgN > 0.5) { gl_FragColor = vec4(N * 0.5 + 0.5, 1.0); return; }
  float rs = min(uR * uProjS / max(-P.z, 0.1), 0.15);
  float a0 = ign(gl_FragCoord.xy) * 6.2831853;
  float occ = 0.0;
  for (int i = 0; i < 12; i++) {
    float t = (float(i) + 0.5) / 12.0;
    float ang = a0 + float(i) * 2.3999632;
    vec2 o = vec2(cos(ang) / uAspect, sin(ang)) * rs * (0.15 + 0.85 * sqrt(t));
    vec3 v = vpos(uv0 + o) - P;
    float vv = dot(v, v);
    float fall = 1.0 - smoothstep(uR * uR * 0.6, uR * uR * 2.2, vv);
    // Abstandsabhängige Toleranz gegen Restfehler der Tiefe
    occ += max(0.0, dot(v, N) - 0.0012 * -P.z) / (vv + 0.05 * uR * uR) * fall;
  }
  float ao = clamp(1.0 - occ * uR * uInt / 12.0, 0.0, 1.0);
  gl_FragColor = vec4(ao * ao, -P.z, 0.0, 1.0);
}`,
      depthTest: false, depthWrite: false,
    });
    this.blurMat = new THREE.ShaderMaterial({
      uniforms: { tAO: { value: null }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: AO_VERT,
      fragmentShader: `
uniform sampler2D tAO; uniform vec2 uTexel; varying vec2 vUv;
void main() {
  vec2 c = texture2D(tAO, vUv).rg;
  float s = 0.0, w = 0.0;
  for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
    vec2 q = texture2D(tAO, vUv + (vec2(float(x), float(y)) + 0.5) * uTexel).rg;
    float k = 1.0 / (1.0 + abs(q.g - c.g) / (0.04 * c.g + 0.02) * 4.0);
    s += q.r * k; w += k;
  }
  gl_FragColor = vec4(s / max(w, 0.0001), c.g, 0.0, 1.0);
}`,
      depthTest: false, depthWrite: false,
    });
    this.compMat = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tAO: { value: null }, uStr: { value: 1 }, uDbg: { value: new URLSearchParams(location.search).get('aodbg') ? 1 : 0 } },
      vertexShader: AO_VERT,
      fragmentShader: `
uniform sampler2D tDiffuse; uniform sampler2D tAO; uniform float uStr; uniform float uDbg; varying vec2 vUv;
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  float ao = texture2D(tAO, vUv).r;
  if (uDbg > 0.5) { vec3 t = texture2D(tAO, vUv).rgb; gl_FragColor = vec4(t.g > 2.0 ? vec3(t.r) : t, 1.0); return; }
  gl_FragColor = vec4(c.rgb * mix(1.0, max(ao, 0.3), uStr), c.a);
}`,
      depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(null);
  }

  setSize(w, h) {
    const hw = Math.max(1, Math.round(w / 2)), hh = Math.max(1, Math.round(h / 2));
    this.aoRT.setSize(hw, hh);
    this.blurRT.setSize(hw, hh);
    this.aoMat.uniforms.uTexel.value.set(1 / w, 1 / h);
    this.blurMat.uniforms.uTexel.value.set(1 / hw, 1 / hh);
    this.aoMat.uniforms.uAspect.value = w / h;
  }

  render(renderer, writeBuffer, readBuffer) {
    const depth = readBuffer.depthTexture;
    if (!depth || !this.enabledAO) {
      this.compMat.uniforms.uStr.value = 0;
    } else {
      const cam = this.camera;
      const U = this.aoMat.uniforms;
      U.tDepth.value = depth;
      U.uPInv.value.copy(cam.projectionMatrixInverse);
      U.uProjS.value = cam.projectionMatrix.elements[5] * 0.5;
      this.quad.material = this.aoMat;
      renderer.setRenderTarget(this.aoRT);
      this.quad.render(renderer);
      this.blurMat.uniforms.tAO.value = this.aoRT.texture;
      this.quad.material = this.blurMat;
      renderer.setRenderTarget(this.blurRT);
      this.quad.render(renderer);
      this.compMat.uniforms.uStr.value = this.strength;
    }
    this.compMat.uniforms.tDiffuse.value = readBuffer.texture;
    this.compMat.uniforms.tAO.value = this.aoMat.uniforms.uDbgN.value > 0.5 ? this.aoRT.texture : this.blurRT.texture;
    this.quad.material = this.compMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose() {
    this.aoRT.dispose(); this.blurRT.dispose();
    this.aoMat.dispose(); this.blurMat.dispose(); this.compMat.dispose();
    this.quad.dispose();
  }
}

// ------------------------------------------------------------ Spiegelung auf Streckenhöhe
// Eine gespiegelte Kamera rendert die Welt einmal pro Bild in halber Auflösung.
// Pfützen, nasser Asphalt, Wasser in Rillen und Flüsse lesen daraus.
export const REFL_GLSL = `
uniform sampler2D tRefl; uniform mat4 uReflM; uniform float uReflOn; uniform float uReflY;
vec3 planarRefl(vec3 wp, vec2 dist) {
  vec4 c = uReflM * vec4(wp.x, uReflY, wp.z, 1.0);
  c.xy += dist * c.w;
  return texture2DProj(tRefl, c).rgb;
}
float reflK(vec3 wp) { return uReflOn * (1.0 - smoothstep(0.35, 0.9, abs(wp.y - uReflY))); }`;

export class Mirror {
  constructor(y) {
    this.y = y;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 0 });
    this.rt.texture.generateMipmaps = false;
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.black.needsUpdate = true;
    this.cam = new THREE.PerspectiveCamera();
    this.cam.matrixAutoUpdate = true;
    this.uniforms = {
      tRefl: { value: this.black }, uReflM: { value: new THREE.Matrix4() }, uReflOn: { value: 0 }, uReflY: { value: y },
    };
    this.hide = [];
    this.scale = 0.55;
    this._v = new THREE.Vector3(); this._n = new THREE.Vector3(0, 1, 0); this._c = new THREE.Vector3();
    this._t = new THREE.Vector3(); this._l = new THREE.Vector3(); this._r = new THREE.Matrix4();
    this._p = new THREE.Plane(); this._q = new THREE.Vector4(); this._cp = new THREE.Vector4();
    this.size = new THREE.Vector2();
  }

  render(renderer, scene, camera) {
    const U = this.uniforms;
    const W = Math.max(64, Math.round(window.innerWidth * this.scale)), H = Math.max(64, Math.round(window.innerHeight * this.scale));
    if (this.size.x !== W || this.size.y !== H) { this.rt.setSize(W, H); this.size.set(W, H); }
    const P = this._v.set(camera.position.x, this.y, camera.position.z);
    const C = this._c.setFromMatrixPosition(camera.matrixWorld);
    const n = this._n;
    const view = this._t.subVectors(P, C);
    if (view.dot(n) > 0) { U.uReflOn.value = 0; return; }
    view.reflect(n).negate().add(P);
    this._r.extractRotation(camera.matrixWorld);
    const look = this._l.set(0, 0, -1).applyMatrix4(this._r).add(C);
    const target = look.sub(P).reflect(n).negate().add(P);
    const vc = this.cam;
    vc.position.copy(view);
    vc.up.set(0, 1, 0).applyMatrix4(this._r).reflect(n);
    vc.lookAt(target);
    vc.far = camera.far; vc.near = camera.near;
    vc.layers.mask = camera.layers.mask;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    vc.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    const M = U.uReflM.value;
    M.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    M.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // schräge Clip-Ebene: nur was über dem Wasser liegt
    // Schnittebene etwas über dem Wasser: flache Aufkleber (Lichtkegel, Pfeile, Spuren) nicht doppelt spiegeln
    this._p.setFromNormalAndCoplanarPoint(n, this._l.set(P.x, P.y + 0.1, P.z)).applyMatrix4(vc.matrixWorldInverse);
    const cp = this._cp.set(this._p.normal.x, this._p.normal.y, this._p.normal.z, this._p.constant);
    const pm = vc.projectionMatrix;
    const q = this._q;
    q.x = (Math.sign(cp.x) + pm.elements[8]) / pm.elements[0];
    q.y = (Math.sign(cp.y) + pm.elements[9]) / pm.elements[5];
    q.z = -1.0;
    q.w = (1.0 + pm.elements[10]) / pm.elements[14];
    cp.multiplyScalar(2.0 / cp.dot(q));
    pm.elements[2] = cp.x; pm.elements[6] = cp.y; pm.elements[10] = cp.z + 1.0 - 0.003; pm.elements[14] = cp.w;

    // rendern: spiegelnde Flächen bekommen solange eine schwarze Textur (keine Rückkopplung)
    const prevTex = U.tRefl.value;
    U.tRefl.value = this.black;
    const hidden = [];
    for (const o of this.hide) if (o && o.visible) { o.visible = false; hidden.push(o); }
    const prevRT = renderer.getRenderTarget();
    const prevShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.rt);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear();
    renderer.render(scene, vc);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevShadow;
    for (const o of hidden) o.visible = true;
    U.tRefl.value = this.rt.texture;
    U.uReflOn.value = 1;
    if (prevTex === this.black) U.tRefl.value = this.rt.texture;
  }

  dispose() { this.rt.dispose(); this.black.dispose(); }
}

/** Spiegelung in ein MeshStandardMaterial einbauen (nach der Beleuchtung, vor dem Ausgang) */
export function addReflection(mat, mirror, { strength = 0.8, fresnel = true, distort = 0.03, tint = '1.0', mask = '1.0', key = '' } = {}) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    Object.assign(sh.uniforms, mirror.uniforms);
    if (!sh.vertexShader.includes('varying vec3 vWPhq;')) {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPhq;')
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
{ vec4 wphq = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  wphq = instanceMatrix * wphq;
  #endif
  vWPhq = (modelMatrix * wphq).xyz; }`);
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPhq;\n${REFL_GLSL}`)
      .replace('#include <opaque_fragment>', `{
  vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  float rk = reflK(vWPhq) * float(${strength.toFixed(3)}) * (${mask}) * smoothstep(0.7, 0.95, nW.y);
  if (rk > 0.001) {
    vec3 vd = normalize(cameraPosition - vWPhq);
    float fr = ${fresnel ? 'mix(0.35, 1.0, pow(1.0 - clamp(dot(vd, vec3(0.0, 1.0, 0.0)), 0.0, 1.0), 3.0))' : '1.0'};
    vec3 rc = planarRefl(vWPhq, nW.xz * ${distort.toFixed(3)});
    outgoingLight = mix(outgoingLight, rc * (${tint}), clamp(rk * fr, 0.0, 1.0));
  }
}
#include <opaque_fragment>`);
  };
  const pk = mat.customProgramCacheKey ? mat.customProgramCacheKey.bind(mat) : () => '';
  mat.customProgramCacheKey = () => pk() + 'R' + key + strength;
  mat.needsUpdate = true;
  return mat;
}

// ------------------------------------------------------------ 3D-Schlammbrocken
export class Debris {
  constructor(scene, max, { ground, wet = false, keep = 28 } = {}) {
    this.max = max;
    this.ground = ground;
    this.keep = keep;
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const k = 0.75 + 0.5 * Math.abs(Math.sin(x * 7.1 + y * 3.3 + z * 5.7));
      pos.setXYZ(i, x * k, y * k * 0.7, z * k);
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: wet ? 0.5 : 0.88, metalness: 0, envMapIntensity: wet ? 0.55 : 0.35 });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.name = 'debris';
    scene.add(this.mesh);
    const F = (n) => new Float32Array(max * n);
    this.p = F(3); this.v = F(3); this.r = F(3); this.w = F(3); this.s = F(3); this.age = F(1); this.st = new Uint8Array(max);
    this.next = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3(); this._x = new THREE.Vector3();
    this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  // gleiche Signatur wie Particles.spawn
  spawn(x, y, z, vx, vy, vz, life, s0, s1, r, g, b) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    if (this.mesh.count < this.max) this.mesh.count = Math.max(this.mesh.count, i + 1);
    const R = Math.random;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.r[i * 3] = R() * 6.28; this.r[i * 3 + 1] = R() * 6.28; this.r[i * 3 + 2] = R() * 6.28;
    this.w[i * 3] = (R() - 0.5) * 16; this.w[i * 3 + 1] = (R() - 0.5) * 16; this.w[i * 3 + 2] = (R() - 0.5) * 16;
    const sc = 0.045 + Math.pow(R(), 2.2) * 0.11;
    this.s[i * 3] = sc * (0.8 + R() * 0.5); this.s[i * 3 + 1] = sc * (0.7 + R() * 0.4); this.s[i * 3 + 2] = sc * (0.8 + R() * 0.5);
    this.age[i] = 0;
    this.st[i] = 1;
    const k = 0.42 + R() * 0.38;
    this.mesh.instanceColor.setXYZ(i, r * k, g * k * 0.95, b * k * 0.85);
    this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    const { p, v, r, w, s, age, st } = this;
    const M = this.mesh;
    let dirty = false;
    for (let i = 0; i < M.count; i++) {
      if (!st[i]) continue;
      const i3 = i * 3;
      age[i] += dt;
      if (st[i] === 1) {
        // fliegt
        v[i3 + 1] -= 16 * dt;
        const k = Math.exp(-0.25 * dt);
        v[i3] *= k; v[i3 + 2] *= k;
        p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt;
        r[i3] += w[i3] * dt; r[i3 + 1] += w[i3 + 1] * dt; r[i3 + 2] += w[i3 + 2] * dt;
        const gy = this.ground(p[i3], p[i3 + 2]) + s[i3 + 1] * 0.35;
        if (p[i3 + 1] < gy) {
          p[i3 + 1] = gy;
          if (v[i3 + 1] < -2.2 && age[i] < 3) {
            v[i3 + 1] *= -0.22; v[i3] *= 0.5; v[i3 + 2] *= 0.5;
            w[i3] *= 0.4; w[i3 + 1] *= 0.4; w[i3 + 2] *= 0.4;
          } else {
            st[i] = 2; age[i] = 0;
            s[i3 + 1] *= 0.6; // plattgedrückt
            r[i3] *= 0.15; r[i3 + 2] *= 0.15;
          }
        }
      } else if (age[i] > this.keep) {
        // langsam im Boden versinken
        p[i3 + 1] -= dt * 0.03;
        if (age[i] > this.keep + 4) { st[i] = 0; M.setMatrixAt(i, this.zero); dirty = true; continue; }
      } else continue;
      this._e.set(r[i3], r[i3 + 1], r[i3 + 2]);
      this._q.setFromEuler(this._e);
      this._m.compose(this._x.set(p[i3], p[i3 + 1], p[i3 + 2]), this._q, this._s.set(s[i3], s[i3 + 1], s[i3 + 2]));
      M.setMatrixAt(i, this._m);
      dirty = true;
    }
    if (dirty) M.instanceMatrix.needsUpdate = true;
  }
}

// ------------------------------------------------------------ Laubteppich
function mapleTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const cx = 64, cy = 70;
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  // fünf Spitzen (Ahorn)
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const t = (i / 60) * Math.PI * 2;
    const a = t - Math.PI / 2;
    const lobe = Math.pow(Math.abs(Math.cos(t * 2.5)), 0.6);
    const teeth = 0.06 * Math.abs(Math.sin(t * 15));
    let R = 22 + 34 * lobe + 50 * teeth;
    if (Math.abs(Math.sin(t / 2)) < 0.16) R *= 0.55; // Stiel-Kerbe unten
    pts.push([cx + Math.cos(a) * R * 0.95, cy + Math.sin(a) * R]);
  }
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const [x, y] of pts) ctx.lineTo(x, y);
  ctx.fill();
  // Stiel
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, 126); ctx.stroke();
  // Blattadern (dunkler)
  ctx.strokeStyle = 'rgba(0,0,0,0.28)'; ctx.lineWidth = 2;
  for (let k = 0; k < 5; k++) {
    const a = -Math.PI / 2 + (k - 2) * 0.75;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * 44, cy + Math.sin(a) * 46); ctx.stroke();
  }
  // etwas Farbspiel innen
  const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 60);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export class LeafCarpet {
  /** items: [{x, z, y, c: THREE.Color}] */
  constructor(scene, items, { ground, wet = false, tex = null, size = 0.52 } = {}) {
    const n = items.length;
    this.n = n;
    this.ground = ground;
    const geo = new THREE.PlaneGeometry(size, size, 2, 2);
    geo.rotateX(-Math.PI / 2);
    // leicht gewölbt, damit das Licht auf den Blättern spielt
    const pa = geo.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i), z = pa.getZ(i);
      pa.setY(i, (x * x + z * z * 0.5) * 0.45);
    }
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      map: tex || mapleTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: wet ? 0.32 : 0.78, metalness: 0,
      envMapIntensity: wet ? 1.1 : 0.5,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'leafCarpet';
    const F = (k) => new Float32Array(n * k);
    this.p = F(3); this.v = F(3); this.a = F(4); this.sc = F(1); this.fly = new Uint8Array(n); this.seed = F(1);
    const col = new THREE.Color();
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    this.grid = new Map();
    this.cell = 2;
    for (let i = 0; i < n; i++) {
      const it = items[i];
      this.p[i * 3] = it.x; this.p[i * 3 + 1] = it.y; this.p[i * 3 + 2] = it.z;
      this.a[i * 4] = Math.random() * 6.28; // Drehung
      this.a[i * 4 + 1] = (Math.random() - 0.5) * 0.35; // Neigung
      this.a[i * 4 + 2] = (Math.random() - 0.5) * 0.35;
      this.a[i * 4 + 3] = (Math.random() - 0.5) * 9; // Drehrate im Flug
      this.sc[i] = 0.7 + Math.random() * 0.6;
      this.seed[i] = Math.random() * 100;
      col.copy(it.c).multiplyScalar(0.75 + Math.random() * 0.4);
      this.mesh.instanceColor.setXYZ(i, col.r, col.g, col.b);
      this.write(i);
      this.addGrid(i);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.flying = [];
    scene.add(this.mesh);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3(); this._x = new THREE.Vector3();
  }

  key(x, z) { return (Math.floor(x / this.cell) * 73856093) ^ (Math.floor(z / this.cell) * 19349663); }
  addGrid(i) {
    const k = this.key(this.p[i * 3], this.p[i * 3 + 2]);
    let a = this.grid.get(k);
    if (!a) { a = []; this.grid.set(k, a); }
    a.push(i);
  }

  write(i) {
    const m = this._m || (this._m = new THREE.Matrix4());
    const e = this._e || (this._e = new THREE.Euler());
    const q = this._q || (this._q = new THREE.Quaternion());
    const s = this._s || (this._s = new THREE.Vector3());
    const x = this._x || (this._x = new THREE.Vector3());
    e.set(this.a[i * 4 + 1], this.a[i * 4], this.a[i * 4 + 2], 'YXZ');
    q.setFromEuler(e);
    const sc = this.sc[i];
    m.compose(x.set(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]), q, s.set(sc, sc, sc));
    this.mesh.setMatrixAt(i, m);
  }

  /** Autos wirbeln Blätter auf */
  kick(cars) {
    const c = this.cell;
    for (const car of cars) {
      if (!car || car.speed < 3) continue;
      const sp = car.speed;
      const fx = Math.sin(car.h), fz = Math.cos(car.h), rx = fz, rz = -fx;
      const R = 0.95 + Math.min(0.9, sp * 0.03);
      const k = Math.min(1.3, 0.3 + sp / 22);
      for (let gx = Math.floor((car.x - R) / c); gx <= Math.floor((car.x + R) / c); gx++) {
        for (let gz = Math.floor((car.z - R) / c); gz <= Math.floor((car.z + R) / c); gz++) {
          const key = (gx * 73856093) ^ (gz * 19349663);
          const a = this.grid.get(key);
          if (!a || !a.length) continue;
          for (let j = a.length - 1; j >= 0; j--) {
            const i = a[j];
            const dx = this.p[i * 3] - car.x, dz = this.p[i * 3 + 2] - car.z;
            const along = dx * fx + dz * fz, lat = dx * rx + dz * rz;
            if (Math.abs(along) > 1.25 || Math.abs(lat) > R * 0.85) continue;
            if (Math.random() > 0.55 + k * 0.35) continue;
            const side = lat >= 0 ? 1 : -1;
            const r1 = Math.random(), r2 = Math.random();
            this.v[i * 3] = (car.vx || fx * sp) * (0.25 + r1 * 0.3) + rx * side * (0.8 + r2 * 2.4) * k;
            this.v[i * 3 + 1] = (1.4 + Math.random() * 3.2) * k;
            this.v[i * 3 + 2] = (car.vz || fz * sp) * (0.25 + r1 * 0.3) + rz * side * (0.8 + r2 * 2.4) * k;
            this.a[i * 4 + 3] = (Math.random() - 0.5) * 18;
            this.p[i * 3 + 1] += 0.05;
            a[j] = a[a.length - 1]; a.pop();
            if (!this.fly[i]) { this.fly[i] = 1; this.flying.push(i); }
          }
        }
      }
    }
  }

  update(dt, time) {
    const F = this.flying;
    if (!F.length) return;
    let lo = Infinity, hi = -1;
    for (let j = F.length - 1; j >= 0; j--) {
      const i = F[j];
      const i3 = i * 3, i4 = i * 4;
      const sd = this.seed[i];
      this.v[i3 + 1] -= 6.5 * dt;
      const kd = Math.exp(-1.6 * dt);
      this.v[i3] *= kd; this.v[i3 + 2] *= kd;
      if (this.v[i3 + 1] < -1.5) this.v[i3 + 1] = -1.5; // Blätter segeln
      this.p[i3] += (this.v[i3] + Math.sin(time * 5.3 + sd) * 0.7) * dt;
      this.p[i3 + 1] += this.v[i3 + 1] * dt;
      this.p[i3 + 2] += (this.v[i3 + 2] + Math.cos(time * 4.1 + sd) * 0.7) * dt;
      this.a[i4] += this.a[i4 + 3] * dt;
      this.a[i4 + 1] = Math.sin(time * 6.0 + sd) * 0.9;
      this.a[i4 + 2] = Math.cos(time * 4.7 + sd * 1.3) * 0.9;
      const gy = this.ground(this.p[i3], this.p[i3 + 2]) + 0.012 + Math.random() * 0.012;
      if (this.p[i3 + 1] <= gy && this.v[i3 + 1] < 0) {
        this.p[i3 + 1] = gy;
        this.a[i4 + 1] = (Math.random() - 0.5) * 0.35;
        this.a[i4 + 2] = (Math.random() - 0.5) * 0.35;
        this.fly[i] = 0;
        F[j] = F[F.length - 1]; F.pop();
        this.addGrid(i);
      }
      this.write(i);
      if (i < lo) lo = i;
      if (i > hi) hi = i;
    }
    if (hi >= 0) {
      const A = this.mesh.instanceMatrix;
      A.clearUpdateRanges();
      A.addUpdateRange(lo * 16, (hi - lo + 1) * 16);
      A.needsUpdate = true;
    }
  }
}

// ------------------------------------------------------------ Wolkenschatten
// unsichtbare Wolkenebene, die nur in die Schattenkarte zeichnet (Ebene 3 sieht nur die Sonne)
export function makeCloudCaster(uTime, { cover = 0.52, wind = [1.6, 0.7] } = {}) {
  const geo = new THREE.PlaneGeometry(300, 300, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.layers.set(3);
  mesh.name = 'cloudShadows';
  const U = { uTime, uCover: { value: cover }, uWindC: { value: new THREE.Vector2(...wind) } };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  depth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCW = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime; uniform float uCover; uniform vec2 uWindC; varying vec2 vCW;
float ch21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ch21(i), ch21(i + vec2(1.0, 0.0)), f.x), mix(ch21(i + vec2(0.0, 1.0)), ch21(i + vec2(1.0, 1.0)), f.x), f.y); }`)
      .replace('void main() {', `void main() {
  vec2 cp = (vCW + uWindC * uTime) * 0.022;
  float cn = cvn(cp) * 0.55 + cvn(cp * 2.3 + 7.1) * 0.3 + cvn(cp * 5.1 + 3.3) * 0.15;
  float dith = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (cn < uCover + (dith - 0.5) * 0.09) discard;`);
  };
  depth.customProgramCacheKey = () => 'cloudDepth';
  mesh.customDepthMaterial = depth;
  return mesh;
}

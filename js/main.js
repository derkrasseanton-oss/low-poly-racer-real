import * as THREE from 'three';
import { EffectComposer } from '../lib/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../lib/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../lib/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../lib/addons/postprocessing/OutputPass.js';
import { ShaderPass } from '../lib/addons/postprocessing/ShaderPass.js';
import { AOPass, patchSoftShadows } from './hq.js';

// Feinschliff nach dem Tonemapping: Miniatur-Unschärfe oben/unten (Tilt-Shift) + Farbabstimmung
const FinishShader = {
  uniforms: {
    tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uFocus: { value: 0.5 },
    uTilt: { value: 3.2 }, uSat: { value: 1.12 }, uContrast: { value: 1.05 }, uWarm: { value: 0.025 },
    uSharp: { value: 0.32 }, uVig: { value: 0.26 }, uCA: { value: 0.012 }, uGrain: { value: 0.016 }, uTime: { value: 0 }, uFx: { value: 1 },
  },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uFocus, uTilt, uSat, uContrast, uWarm, uSharp, uVig, uCA, uGrain, uTime, uFx;
varying vec2 vUv;
const vec2 PD[12] = vec2[12](vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621), vec2(0.962, -0.195), vec2(0.473, -0.480),
  vec2(0.519, 0.767), vec2(0.185, -0.893), vec2(0.507, 0.064), vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));
void main() {
  vec3 col = texture2D(tDiffuse, vUv).rgb;
  vec2 dc = vUv - 0.5;
  float r2 = dot(dc, dc);
  // leichte Farbsäume zum Rand hin (Linse)
  if (uFx > 0.5 && uCA > 0.0) {
    vec2 co = dc * r2 * uCA * 4.0;
    col.r = texture2D(tDiffuse, vUv - co * 0.25).r;
    col.b = texture2D(tDiffuse, vUv + co * 0.25).b;
  }
  float band = abs(vUv.y - uFocus);
  float b = smoothstep(0.18, 0.55, band) * uTilt;
  // Nachschärfen im scharfen Bereich
  if (uSharp > 0.0) {
    vec2 px = 1.0 / uRes;
    vec3 nb = texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb
      + texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb;
    vec3 hp = col - nb * 0.25;
    col += clamp(hp, -0.12, 0.12) * uSharp * 2.0 * (1.0 - smoothstep(0.05, 0.6, b));
  }
  if (b > 0.05) {
    vec3 acc = col;
    for (int i = 0; i < 12; i++) acc += texture2D(tDiffuse, vUv + PD[i] * b / uRes).rgb;
    col = acc / 13.0;
  }
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col = (col - 0.5) * uContrast + 0.5;
  col += vec3(uWarm, uWarm * 0.4, -uWarm * 0.6) * smoothstep(0.35, 1.0, l);
  if (uFx > 0.5) {
    col *= 1.0 - uVig * smoothstep(0.3, 1.05, r2 * 2.0);
    float gn = fract(sin(dot(floor(vUv * uRes) + fract(uTime * 7.31) * 113.0, vec2(12.9898, 78.233))) * 43758.5453);
    col += (gn - 0.5) * uGrain;
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`,
};
import { Game, loadSettings, resolveQuality } from './game.js';
import { loadAssets } from './assets.js';
import { loadKenney, fetchKenneySounds } from './kenney.js';
import { QUALITY } from './config.js';
import { isTouchDevice } from './util.js';
import { IS_POKI } from './platform.js';
import { Poki } from './poki.js';

// Poki: the game runs in an iframe – wheel scrolling must not scroll the Poki page,
// except inside our own scrollable menus.
if (IS_POKI) {
  window.addEventListener('wheel', (e) => {
    for (let el = e.target; el && el.nodeType === 1 && el !== document.body; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return;
    }
    e.preventDefault();
  }, { passive: false });
}

function showError(text) {
  const el = document.getElementById('err');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden');
}

window.addEventListener('error', (e) => {
  console.error(e.error || e.message);
  if (!window.__lprBooted) showError(`Startup error: ${e.message}`);
});
window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  if (!window.__lprBooted) showError(`Startup error: ${(e.reason && e.reason.message) || e.reason}`);
});

function webgl2() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

function makePost(renderer) {
  const size = renderer.getSize(new THREE.Vector2());
  const sp = new URLSearchParams(location.search).get('samples');
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
    type: THREE.HalfFloatType, samples: sp != null ? Number(sp) : 4, depthTexture: new THREE.DepthTexture(size.x, size.y),
  });
  const composer = new EffectComposer(renderer, rt);
  const rp = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  // Umgebungsverdeckung aus dem Tiefenbild (Ecken, Spalten, unter Autos und Bäumen)
  const ao = new AOPass(rp.camera);
  ao.enabledAO = new URLSearchParams(location.search).get('ao') !== '0';
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.26, 0.55, 1.0);
  // NaN/Inf aus dem HDR-Bild fernhalten, sonst verschmiert der Bloom sie über das Bild
  const hp = bloom.materialHighPassFilter;
  hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );',
    'vec4 texel = texture2D( tDiffuse, vUv );\n\t\t\tif (any(isnan(texel)) || any(isinf(texel))) texel = vec4(0.0);\n\t\t\ttexel = min(texel, vec4(30.0));');
  hp.needsUpdate = true;
  composer.addPass(rp);
  composer.addPass(ao);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const finish = new ShaderPass(FinishShader);
  composer.addPass(finish);
  const fu = finish.uniforms;
  const res = () => { const v = renderer.getDrawingBufferSize(new THREE.Vector2()); fu.uRes.value.copy(v); fu.uTilt.value = 3.2 * Math.max(1, v.y / 900); };
  res();
  return {
    composer, bloom, finish, ao,
    setScene(scene, cam) { rp.scene = scene; rp.camera = cam; ao.camera = cam; },
    setSize(w, h) { composer.setSize(w, h); res(); },
    setPixelRatio(pr) { composer.setPixelRatio(pr); res(); },
    setFocus(y) { fu.uFocus.value = y; },
    setTilt(on) { finish.enabled = true; fu.uTilt.value = on ? 3.2 * Math.max(1, fu.uRes.value.y / 900) : 0; fu.uFx.value = on ? 1 : 0; },
    setTime(t) { fu.uTime.value = t; },
    render() { composer.render(); },
  };
}

async function boot() {
  if (!webgl2()) {
    showError('Your browser does not support WebGL2. Please use a current version of Chrome, Edge, Firefox or Safari.');
    document.getElementById('loading').classList.remove('show');
    return;
  }
  const params = new URLSearchParams(location.search);
  const testMode = params.has('test');
  const pokiReady = Poki.init();
  const settings = loadSettings();
  let qname = resolveQuality(params.get('q') || settings.quality, isTouchDevice());
  const q = QUALITY[qname];
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: q.aa && !q.post, powerPreference: 'high-performance', stencil: false,
    preserveDrawingBuffer: testMode,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.type = q.hq ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  // weiche Kontaktschatten nur für „Hoch“ (läuft über den PCF-Zweig)
  patchSoftShadows({ depthRange: 415, texelWorld: 112 / (QUALITY.high.shadowSize || 4096), soft: 0.05 });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  const post = q.post ? makePost(renderer) : null;
  const game = new Game(renderer, { msaa: q.aa, post });
  if (params.get('q')) { game.quality = qname; game.applyRendererQuality(); }
  window.__game = game;
  try {
    const hot = window.claude && window.claude.hot;
    if (hot && hot.snapshot) hot.snapshot(() => ({ settings: game.settings }));
  } catch { /* egal */ }

  game.ui.showLoading('Loading textures …');
  fetchKenneySounds();
  await Promise.all([
    loadAssets(renderer, (p) => game.ui.setLoading(p * 0.2, 'Loading textures …')),
    loadKenney((p) => game.ui.setLoading(0.2 + p * 0.1, 'Loading Kenney models …')),
  ]);
  game.ui.renderGarage();
  await pokiReady;
  // invite links: ?room=CODE (on Poki the SDK reads the parameter of the Poki page)
  const room = (Poki.getURLParam('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (room) game.pendingRoom = room;
  window.__lprBooted = true;

  if (testMode) {
    window.__lpr = {
      game,
      step(sec, fps = 60) { const dt = 1 / fps; const n = Math.round(sec * fps); game.skipRender = true; for (let i = 0; i < n; i++) game.tick(dt); game.skipRender = false; },
      render() { game.render(); },
    };
    await game.startAttract();
    Poki.loadingFinished();
    window.__lprReady = true;
    return;
  }

  await game.startAttract();
  Poki.loadingFinished();
  let last = performance.now();
  const frame = (now) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    try { game.tick(dt); } catch (e) { console.error(e); }
  };
  requestAnimationFrame(frame);
}

boot().catch((e) => { console.error(e); showError(`Startup failed: ${e.message || e}`); });
